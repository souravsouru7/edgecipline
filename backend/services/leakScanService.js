"use strict";

// Free AI Leak Scan (Strategy PDF Section 5, build-plan job 13).
//
// A signed-up user uploads last month's P&L / order-history screenshots. Each
// screenshot goes through the existing vision extraction (one AI call each,
// logged as feature "leak_scan"); the trades are merged with their saved
// journal trades from the same period (no AI) and utils/leakScan works out
// what emotion-driven patterns cost. Nothing is stored except the computed
// result: no images, no trades.
//
// AI cost control (config/entitlements.js LEAK_SCAN): at most `maxImages`
// screenshots per scan and the tier's `limits.leakScan.scans` per
// `windowDays` (read at request time, so an upgrade opens more scans at once
// and a downgrade never goes below zero left). The slot is taken atomically before any AI call and given back when the scan could
// not produce a result (nothing readable, too few trades, AI down).
//
// Tier shaping: everyone sees the total and which leaks were found. The ₹/$
// per leak and the trades behind it are sent only with `leakScanDetails`
// (Pro and up) — lower tiers never receive those numbers.

const ApiError = require("../utils/ApiError");
const { ENTITLEMENT_MATRIX, LEAK_SCAN } = require("../config/entitlements");
const { getEntitlements, hasFeatureLevel, requiredTierFor } = require("./entitlementService");
const usageCounter = require("./usageCounterService");
const { isPremium } = require("../utils/premium");
const aiExtraction = require("./aiExtractionService");
const LeakScan = require("../models/LeakScan");
const UsageCounter = require("../models/UsageCounter");
const Trade = require("../models/Trade");
const IndianTrade = require("../models/IndianTrade");
const { computeLeakScan, mergeTrades, normaliseTrade } = require("../utils/leakScan");
const { TIER_LABELS, TIER_PRICES_INR, TIERS, tierRank } = require("../constants/plans");
const { logger } = require("../utils/logger");

const DAY_MS = 24 * 60 * 60 * 1000;
const COUNTER_KEY = "leakscan:window";
// One scan at a time per user: two tabs, or a retry after a timeout while the
// first scan is still running, must not use two scans. The lease outlives the
// slowest scan and frees itself if the server dies mid-scan.
const LOCK_KEY = "leakscan:running";
const LOCK_MS = 5 * 60 * 1000;
const MARKETS = Object.freeze({ Forex: "USD", Indian_Market: "INR" });
const EXTRACT_CONCURRENCY = 3;
const JOURNAL_LIMIT = 1000;

function resolveMarket(value) {
  const market = String(value || "").trim();
  if (!MARKETS[market]) {
    throw new ApiError(400, "Choose a market: Forex or Indian_Market.", "INVALID_MARKET", null, true);
  }
  return market;
}

// "free scan" on Free, plain "scan" for paying users.
const scanWord = (user) => (getEntitlements(user).tier === TIERS.FREE ? "free scan" : "scan");

// The next tier up that gets more scans, or null (Elite).
function moreScansFor(tier) {
  const mine = ENTITLEMENT_MATRIX[tier].limits.leakScan.scans;
  const next = [TIERS.STARTER, TIERS.PRO, TIERS.ELITE]
    .find((t) => tierRank(t) > tierRank(tier) && ENTITLEMENT_MATRIX[t].limits.leakScan.scans > mine);
  return next ? { tier: next, tierLabel: TIER_LABELS[next], scans: ENTITLEMENT_MATRIX[next].limits.leakScan.scans } : null;
}

async function getQuota(user, now = new Date()) {
  const { tier, tierLabel, source, limits } = getEntitlements(user, now.getTime());
  const limit = limits.leakScan.scans;
  const row = await UsageCounter.findOne({ user: user._id, key: COUNTER_KEY }).select("count expiresAt").lean();
  const active = row && row.expiresAt > now;
  const used = active ? row.count : 0;
  const remaining = Math.max(0, limit - used);
  return {
    tier,
    tierLabel,
    // Starter on the 7-day Pro taste: Pro's scans, but not a Pro plan.
    proTaste: source === "pro_taste",
    limit,
    windowDays: LEAK_SCAN.windowDays,
    maxImages: LEAK_SCAN.maxImages,
    used,
    remaining,
    nextScanAt: remaining === 0 && active ? row.expiresAt.toISOString() : null,
    moreScans: moreScansFor(tier),
  };
}

async function reserveScan(user, now) {
  // Mongo deletes ended windows only about once a minute, and a scan that was
  // given back leaves a zero row that still carries the old end date. Clear
  // both, so an ended window never refuses a scan and the days count from the
  // first scan really used.
  await UsageCounter.deleteOne({
    user: user._id,
    key: COUNTER_KEY,
    $or: [{ expiresAt: { $lte: now } }, { count: { $lte: 0 } }],
  });
  const res = await usageCounter.tryIncrement(
    user._id,
    COUNTER_KEY,
    getEntitlements(user, now.getTime()).limits.leakScan.scans,
    new Date(now.getTime() + LEAK_SCAN.windowDays * DAY_MS)
  );
  if (!res.ok) {
    const quota = await getQuota(user, now);
    const used = quota.tier === TIERS.FREE
      ? "You've used your free Leak Scan."
      : `You've used all ${quota.limit} Leak Scans for now.`;
    throw new ApiError(
      429,
      `${used} You can run the next one after ${quota.nextScanAt ? quota.nextScanAt.slice(0, 10) : "the window resets"}.`,
      "LEAK_SCAN_LIMIT",
      quota,
      true
    );
  }
}

// Run `fn` over `items`, at most `limit` at a time, keeping order.
async function mapLimited(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next;
      next += 1;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// The date and the time are read as two fields; the revenge check needs both.
const withTime = (row) => (row?.tradeDate && row?.tradeTime ? { ...row, tradeDate: `${row.tradeDate} ${row.tradeTime}` } : row);

async function readScreenshot(image, index, { userId, marketType, operationId }) {
  try {
    const parsed = await aiExtraction.extractTradeWithGeminiVision(null, {
      imageBuffer: image.buffer,
      imageMimeType: image.mimeType,
      marketType,
      userId,
      operationId: `${operationId}:${index}`,
      aiFeature: "leak_scan",
      readTradeTime: true,
    });
    if (!parsed) return { ok: false, reason: "unreadable", trades: [] };
    const rows = Array.isArray(parsed.trades) && parsed.trades.length > 0 ? parsed.trades : [parsed];
    const trades = rows.map((row, order) => normaliseTrade(withTime(row), `img${index}`, order)).filter(Boolean);
    return { ok: trades.length > 0, reason: trades.length ? null : "no_trades", trades };
  } catch (error) {
    if (error?.code === "WRONG_MARKET_TYPE") return { ok: false, reason: "wrong_market", message: error.message, trades: [] };
    logger.warn("LEAK_SCAN_IMAGE_FAILED", { userId: String(userId), error: error?.message });
    return { ok: false, reason: "unreadable", trades: [] };
  }
}

async function journalTrades(userId, marketType, now) {
  const since = new Date(now.getTime() - LEAK_SCAN.journalLookbackDays * DAY_MS);
  const filter = { user: userId, deletedAt: null, effectiveTradeDate: { $gte: since, $lte: now }, profit: { $ne: null } };
  const Model = marketType === "Indian_Market" ? IndianTrade : Trade;
  if (marketType === "Forex") filter.marketType = "Forex";
  const rows = await Model.find(filter)
    .select("pair profit quantity lotSize tradeDate effectiveTradeDate")
    .sort({ effectiveTradeDate: 1 })
    .limit(JOURNAL_LIMIT)
    .lean();
  return rows
    .map((t, order) => normaliseTrade({ ...t, tradeDate: t.tradeDate || t.effectiveTradeDate }, "journal", order))
    .filter(Boolean);
}

// The plan price shown next to a locked scan's total, so the user can weigh
// the price against what their leaks cost. INR only: a $ scan is never put
// next to a ₹ price. Read from the real price, never typed in.
function upgradeOfferFor(tier, currency) {
  const amount = Number(TIER_PRICES_INR[tier]);
  if (currency !== "INR" || !(amount > 0)) return null;
  return { tier, amount, perDay: Math.floor(amount / 30) };
}

/** Shape a stored scan for this user's tier. */
function shapeScan(user, scan) {
  const result = scan.result || {};
  const detailed = hasFeatureLevel(user, "leakScanDetails", true);
  const base = {
    id: String(scan._id),
    marketType: scan.marketType,
    currency: scan.currency,
    createdAt: scan.createdAt instanceof Date ? scan.createdAt.toISOString() : scan.createdAt,
    imagesRead: scan.imagesRead,
    tradesRead: result.tradesRead,
    tradesFromScreenshots: scan.tradesFromScreenshots,
    tradesFromJournal: scan.tradesFromJournal,
    losingTrades: result.losingTrades,
    totalCost: result.totalCost,
    hasDates: Boolean(result.hasDates),
  };
  if (detailed) {
    return { ...base, detailsLocked: false, totalLoss: result.totalLoss, leaks: result.leaks || [] };
  }
  const upgradeTier = requiredTierFor("leakScanDetails", true);
  return {
    ...base,
    detailsLocked: true,
    upgradeTier,
    upgradeOffer: upgradeOfferFor(upgradeTier, scan.currency),
    // Names and counts only — never the amounts or trades.
    leaks: (result.leaks || []).map(({ kind, label, count }) => ({ kind, label, count })),
  };
}

/**
 * Run one scan. `images`: [{ buffer, mimeType }] (already size/type checked).
 */
async function runLeakScan({ user, marketType, images, now = new Date() }) {
  const market = resolveMarket(marketType);
  const list = Array.isArray(images) ? images : [];
  if (list.length === 0) throw new ApiError(400, "Add at least one screenshot.", "NO_IMAGES", null, true);
  if (list.length > LEAK_SCAN.maxImages) {
    throw new ApiError(400, `You can add up to ${LEAK_SCAN.maxImages} screenshots.`, "TOO_MANY_IMAGES", { max: LEAK_SCAN.maxImages }, true);
  }

  // Over the day's AI budget, the Free Leak Scan pauses before a scan is
  // used up. Paying users are never paused.
  if (!isPremium(user) && await require("../utils/aiUsage").isOverDailyBudget()) {
    throw new ApiError(
      429,
      "Leak Scan is busy right now and paused for today. Your scan wasn't used — please try again tomorrow.",
      "LEAK_SCAN_LIMIT",
      await getQuota(user, now),
      true
    );
  }

  const lock = await usageCounter.tryLock(user._id, LOCK_KEY, LOCK_MS);
  if (!lock) {
    throw new ApiError(
      409,
      "A scan is already running. Give it a few minutes, then open this page again to see the result.",
      "LEAK_SCAN_RUNNING",
      null,
      true
    );
  }

  let reserved = false;
  let kept = false;
  try {
    await reserveScan(user, now);
    reserved = true;
    const operationId = `leakscan:${user._id}:${now.getTime()}`;
    const reads = await mapLimited(list, EXTRACT_CONCURRENCY, (img, i) => readScreenshot(img, i, { userId: user._id, marketType: market, operationId }));
    const readOk = reads.filter((r) => r.ok);

    if (readOk.length === 0) {
      const wrong = reads.find((r) => r.reason === "wrong_market");
      if (wrong) throw new ApiError(422, wrong.message, "WRONG_MARKET_TYPE", null, true);
      throw new ApiError(
        422,
        `We couldn't read any trades from these screenshots. Upload your broker's P&L or order-history list and try again — your ${scanWord(user)} was not used.`,
        "LEAK_SCAN_UNREADABLE",
        null,
        true
      );
    }

    const fromJournal = await journalTrades(user._id, market, now);
    const fromScreens = readOk.flatMap((r) => r.trades);
    const merged = mergeTrades([...readOk.map((r) => r.trades), fromJournal]);
    const result = computeLeakScan(merged, LEAK_SCAN);

    if (!result.enoughTrades) {
      throw new ApiError(
        422,
        `We found only ${result.tradesRead} trades. Add more screenshots (at least ${LEAK_SCAN.minTrades} trades) — your ${scanWord(user)} was not used.`,
        "LEAK_SCAN_TOO_FEW_TRADES",
        { tradesRead: result.tradesRead, minTrades: LEAK_SCAN.minTrades },
        true
      );
    }

    const scan = await LeakScan.create({
      user: user._id,
      marketType: market,
      currency: MARKETS[market],
      imagesRead: readOk.length,
      tradesFromScreenshots: fromScreens.length,
      tradesFromJournal: fromJournal.length,
      result,
      expiresAt: new Date(now.getTime() + LeakScan.RETENTION_DAYS * DAY_MS),
    });
    kept = true;
    return { scan: shapeScan(user, scan.toObject()), quota: await getQuota(user, now), imagesSkipped: list.length - readOk.length };
  } finally {
    if (reserved && !kept) await usageCounter.decrement(user._id, COUNTER_KEY).catch(() => {});
    await usageCounter.unlock(user._id, LOCK_KEY, lock).catch(() => {});
  }
}

/**
 * For the page on load: the latest scan in each market (shaped) + quota.
 * `scan` is the newest of them — what shipped apps read.
 */
async function getLatest(user, now = new Date()) {
  const [quota, ...rows] = await Promise.all([
    getQuota(user, now),
    ...Object.keys(MARKETS).map((marketType) => LeakScan.findOne({ user: user._id, marketType }).sort({ createdAt: -1 }).lean()),
  ]);
  const found = rows.filter(Boolean);
  const newest = found.reduce((best, row) => (!best || row.createdAt > best.createdAt ? row : best), null);
  return {
    scan: newest ? shapeScan(user, newest) : null,
    scans: Object.fromEntries(found.map((row) => [row.marketType, shapeScan(user, row)])),
    quota,
  };
}

module.exports = { COUNTER_KEY, LOCK_KEY, getLatest, getQuota, mapLimited, runLeakScan, shapeScan, upgradeOfferFor };
