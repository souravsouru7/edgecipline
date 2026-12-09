"use strict";

// Tier-aware screenshot (OCR) allowance for PAID tiers (Phase 3, T5).
//
// Starter 20/day + 300/month, Pro 50/750, Elite 75/1,100
// (config/entitlements.js). A slot is RESERVED atomically when an upload is
// accepted (usageCounterService) and stamped on the OCR job, and GIVEN BACK
// when the job fails for a reason that is ours (failureKind "system": queue
// down, worker crash, stalled, provider outage) or the user cancels before
// the extraction completes. The give-back is claimed atomically on the job,
// so a job failed by both the worker and the stalled-job reaper is refunded
// exactly once.
//
// Free users: a lifetime allowance of AI screenshot reads in EACH market
// (ocr.perMarket, default 2), reserved and given back the same way. Typing a
// trade in is never limited. The daily-budget pause and the observe-mode
// caps stay in upload.service assertFreeUploadAllowance.

const ApiError = require("../utils/ApiError");
const { OCRJob } = require("../models/OCRJob");
const { getEntitlements } = require("./entitlementService");
const usageCounter = require("./usageCounterService");
const { logger } = require("../utils/logger");

const DAY_MS = 24 * 60 * 60 * 1000;
// Free reads never reset; the row just needs an expiry for the TTL index.
const FREE_COUNTER_EXPIRES = new Date("2100-01-01T00:00:00.000Z");
const INDIAN = "Indian_Market";

function normaliseMarket(market) {
  return String(market || "").trim() === INDIAN ? INDIAN : "Forex";
}

function marketLabel(market) {
  return market === INDIAN ? "Indian market" : "Forex";
}

function freeKeyFor(market) {
  return `ocr:free:${normaliseMarket(market)}`;
}

// The counter is new, so a user who already read screenshots before it
// existed starts from that number, not from zero. Counted once per market from
// the trades their past screenshots made (deleted trades included; one
// screenshot = one read however many trades it held). Safe to race: the
// unique {user, key} index lets only one seed row in.
async function seedFreeCounter(userId, market) {
  const UsageCounter = require("../models/UsageCounter");
  const key = freeKeyFor(market);
  if (await UsageCounter.exists({ user: userId, key })) return;
  const Model = market === INDIAN ? require("../models/IndianTrade") : require("../models/Trade");
  const jobIds = await Model.distinct("ocrJobId", { user: userId, ocrJobId: { $ne: null } });
  const past = jobIds.filter(Boolean).length;
  try {
    await UsageCounter.create({ user: userId, key, count: past, expiresAt: FREE_COUNTER_EXPIRES });
  } catch (error) {
    if (error?.code !== 11000) throw error;
  }
}

function freeLimitError(market, limit, used) {
  return new ApiError(
    429,
    `You've used your ${limit} free screenshot reads for ${marketLabel(market)}. You can still type trades in, or unlock more with Starter.`,
    "UPLOAD_DAILY_LIMIT",
    { limit, used, reason: "free_market", market },
    true
  );
}

async function reserveFreeUpload(user, market) {
  const ent = getEntitlements(user);
  const limit = Number(ent.limits.ocr?.perMarket) || 0;
  if (limit <= 0) return null;
  const resolved = normaliseMarket(market);
  await seedFreeCounter(user._id, resolved);
  const key = freeKeyFor(resolved);
  const taken = await usageCounter.tryIncrement(user._id, key, limit, FREE_COUNTER_EXPIRES);
  if (!taken.ok) throw freeLimitError(resolved, limit, taken.count ?? limit);
  // Same shape as a paid reservation so refundUploadForJob gives it back.
  return { dayKey: key, monthKey: null, tier: "free" };
}

function keysFor(now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  const month = now.toISOString().slice(0, 7);
  const dayStart = new Date(`${day}T00:00:00.000Z`);
  const monthStart = new Date(`${month}-01T00:00:00.000Z`);
  const nextMonth = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 1));
  return {
    dayKey: `ocr:day:${day}`,
    monthKey: `ocr:month:${month}`,
    dayResetsAt: new Date(dayStart.getTime() + DAY_MS),
    monthResetsAt: nextMonth,
  };
}

function limitError(reason, limit, used, tierLabel) {
  const message = reason === "daily"
    ? `You've reached today's limit of ${limit} screenshot uploads on your ${tierLabel} plan. You can still add trades manually, and uploads reset at 00:00 UTC.`
    : `You've reached this month's limit of ${limit} screenshot uploads on your ${tierLabel} plan. You can still add trades manually, or upgrade for more.`;
  // Same 429 code shipped apps already receive for the old premium cap.
  return new ApiError(429, message, "UPLOAD_DAILY_LIMIT", { limit, used, reason }, true);
}

/**
 * Reserve one upload for a paid user. Returns the reservation to stamp on
 * the OCR job, or null for Free users (their allowance is checked elsewhere).
 * Throws 429 UPLOAD_DAILY_LIMIT (reason daily|monthly) when a cap is reached.
 */
async function reserveUpload(user, now = new Date(), market = "Forex") {
  const ent = getEntitlements(user);
  if (ent.tier === "free") return reserveFreeUpload(user, market);
  const { daily, monthly } = ent.limits.ocr;
  const { dayKey, monthKey, dayResetsAt, monthResetsAt } = keysFor(now);
  // Rows outlive their period by a day so a reset never races a read.
  const day = await usageCounter.tryIncrement(user._id, dayKey, daily, new Date(dayResetsAt.getTime() + DAY_MS));
  if (!day.ok) throw limitError("daily", daily, day.count, ent.tierLabel);
  const month = await usageCounter.tryIncrement(user._id, monthKey, monthly, new Date(monthResetsAt.getTime() + DAY_MS));
  if (!month.ok) {
    await usageCounter.decrement(user._id, dayKey);
    throw limitError("monthly", monthly, month.count, ent.tierLabel);
  }
  return { dayKey, monthKey, tier: ent.tier };
}

/** Give back a reservation that never became an OCR job. */
async function releaseReservation(userId, reservation) {
  if (!reservation) return;
  if (reservation.dayKey) await usageCounter.decrement(userId, reservation.dayKey);
  if (reservation.monthKey && reservation.monthKey !== reservation.dayKey) {
    await usageCounter.decrement(userId, reservation.monthKey);
  }
}

/**
 * Refund a job's reservation exactly once (idempotent across the worker, the
 * reaper and cancel). Never throws — a failed refund must not mask the
 * job's own outcome.
 */
async function refundUploadForJob(jobId) {
  try {
    const claimed = await OCRJob.findOneAndUpdate(
      { _id: jobId, "quotaReservation.dayKey": { $exists: true }, quotaRefundedAt: null },
      { $set: { quotaRefundedAt: new Date() } },
      { new: true }
    ).lean();
    if (!claimed) return false;
    await releaseReservation(claimed.user, claimed.quotaReservation);
    return true;
  } catch (error) {
    logger.warn("UPLOAD_QUOTA_REFUND_FAILED", { jobId: String(jobId), error: error?.message });
    return false;
  }
}

/** Current usage for indicators (GET /upload/quota). */
async function getUploadQuota(user, now = new Date(), market = "Forex") {
  const ent = getEntitlements(user);
  const { daily, monthly, unsaved, mode, perMarket } = ent.limits.ocr;
  if (ent.tier === "free") {
    const resolved = normaliseMarket(market);
    const limit = Number(perMarket) || 0;
    let free = null;
    if (limit > 0) {
      await seedFreeCounter(user._id, resolved);
      const key = freeKeyFor(resolved);
      const used = Math.min(limit, (await usageCounter.read(user._id, [key]))[key]);
      free = { market: resolved, limit, used, remaining: Math.max(0, limit - used) };
    }
    return { tier: ent.tier, tierLabel: ent.tierLabel, daily: { limit: daily }, monthly: null, unsaved: { limit: unsaved }, mode, free };
  }
  const { dayKey, monthKey, dayResetsAt, monthResetsAt } = keysFor(now);
  const used = await usageCounter.read(user._id, [dayKey, monthKey]);
  return {
    tier: ent.tier,
    tierLabel: ent.tierLabel,
    daily: { limit: daily, used: used[dayKey], remaining: Math.max(0, daily - used[dayKey]), resetsAt: dayResetsAt.toISOString() },
    monthly: { limit: monthly, used: used[monthKey], remaining: Math.max(0, monthly - used[monthKey]), resetsAt: monthResetsAt.toISOString() },
    unsaved: null,
    mode: "enforce",
  };
}

module.exports = { freeKeyFor, getUploadQuota, keysFor, refundUploadForJob, releaseReservation, reserveUpload, seedFreeCounter };
