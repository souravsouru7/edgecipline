"use strict";

/**
 * Ledger-derived Razorpay/manual entitlement.
 *
 * User.subscriptionExpiry used to be a mutable date that several writers
 * nudged incrementally — activation stacked days, refunds subtracted days,
 * replays took a $max against a stale Payment.expiryDate, admin "extend"
 * added days with no record. Those increments do not compose: a replay after
 * a refund restored the refunded days.
 *
 * Here the expiry is a pure function of a ledger:
 *   - Payment rows (razorpay | manual) with status completed or
 *     partially_refunded grant `subscriptionDays` at `grantedAt` (falling back
 *     to createdAt). Fully refunded rows grant nothing. Partial refunds keep
 *     the grant — unchanged policy.
 *   - EntitlementAdjustment rows add or remove days at `effectiveAt`.
 *
 * Only the Razorpay/manual source is covered. Play and App Store expiries
 * live in their own fields and are never touched here.
 *
 * Modes (appConfig.entitlementLedger.mode, code default "shadow"):
 *   off      do nothing
 *   shadow   compute and log ENTITLEMENT_LEDGER_DIVERGENCE; never write
 *   enforce  write subscriptionExpiry/subscriptionStatus from the ledger
 */

const Payment = require("../models/Payment");
const User = require("../models/Users");
const EntitlementAdjustment = require("../models/EntitlementAdjustment");
const { appConfig } = require("../config");
const { LEGACY_PAID_TIER, TIER_PRICES_INR, normalizeTier, tierRank } = require("../constants/plans");
const { logger } = require("../utils/logger");

const DAY_MS = 24 * 60 * 60 * 1000;
const LEDGER_PAYMENT_STATUSES = ["completed", "partially_refunded"];
const LEDGER_PAYMENT_METHODS = ["razorpay", "manual"];
// Below this the two computations are considered equal. Writers stamp `now`
// at slightly different instants than the ledger's grantedAt.
const DIVERGENCE_TOLERANCE_MS = 60 * 1000;
const MODES = new Set(["off", "shadow", "enforce"]);

function getMode() {
  const mode = String(appConfig.entitlementLedger?.mode || "shadow").trim().toLowerCase();
  return MODES.has(mode) ? mode : "shadow";
}

function toMs(value) {
  if (value === null || value === undefined) return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

// Tier-aware ledger fold (Phase 3). Grants are applied in time order (stable
// for ties). For a single tier this is exactly the pre-tier stacking rule: a
// positive grant at time t starts from the latest of t, the running expiry
// (if still in the future at t) and a still-running trial. Tiers only matter
// when they differ:
//   same tier           days stack onto the running expiry
//   higher tier, active the new tier starts NOW; every remaining day of the
//                       lower tier(s) converts at the price ratio
//                       (remaining x lowerPrice / higherPrice) and is added
//   lower tier, active  queued after the running expiry (orders for a lower
//                       tier are refused while a higher one is active, so
//                       this only arises from admin/manual grants)
//   inactive            starts at the grant (or after a still-running trial)
// A grant without a tier continues the current tier (legacy rows, admin
// time without a tier), or PRO when nothing is running.

const tierPrice = (tier) => TIER_PRICES_INR[tier] || TIER_PRICES_INR[LEGACY_PAID_TIER];

/**
 * Apply one grant to a running state. Pure: returns a new state.
 * state = { expiryMs: number|null, windows: [{ tier, startsAt, expiresAt, ref }] } (ms)
 * grant = { at: ms, days, tier?, ref? }
 */
function applyGrant(state, grant, trialEndMs = null) {
  let expiryMs = state.expiryMs;
  let windows = state.windows.map((w) => ({ ...w }));
  const durationMs = Number(grant.days) * DAY_MS;
  const at = grant.at;
  const grantTier = normalizeTier(grant.tier);
  if (!Number.isFinite(durationMs) || durationMs === 0) return { expiryMs, windows };

  if (durationMs < 0) {
    // A removal with nothing granted yet has nothing to remove.
    if (expiryMs === null) return { expiryMs, windows };
    expiryMs += durationMs;
    windows = windows
      .filter((w) => w.startsAt < expiryMs)
      .map((w) => (w.expiresAt > expiryMs ? { ...w, expiresAt: expiryMs } : w));
    return { expiryMs, windows };
  }

  const active = expiryMs !== null && expiryMs > at;
  if (!active) {
    let base = at;
    if (trialEndMs !== null && trialEndMs > base) base = trialEndMs;
    windows.push({ tier: grantTier || LEGACY_PAID_TIER, startsAt: base, expiresAt: base + durationMs, ref: grant.ref || null });
    return { expiryMs: base + durationMs, windows };
  }

  const covering = windows.find((w) => w.startsAt <= at && w.expiresAt > at);
  const currentTier = covering?.tier || windows[windows.length - 1]?.tier || LEGACY_PAID_TIER;
  const tier = grantTier || currentTier;

  if (tierRank(tier) > tierRank(currentTier)) {
    // Upgrade: convert the value of everything still to run.
    let creditMs = 0;
    for (const w of windows) {
      const overlap = Math.max(0, w.expiresAt - Math.max(w.startsAt, at));
      creditMs += (overlap * tierPrice(w.tier)) / tierPrice(tier);
    }
    // A running state that has no windows (legacy) is valued at PRO.
    if (!windows.length) creditMs = ((expiryMs - at) * tierPrice(LEGACY_PAID_TIER)) / tierPrice(tier);
    windows = windows
      .filter((w) => w.startsAt < at)
      .map((w) => (w.expiresAt > at ? { ...w, expiresAt: at } : w));
    const endMs = at + durationMs + Math.floor(creditMs);
    windows.push({ tier, startsAt: at, expiresAt: endMs, ref: grant.ref || null });
    return { expiryMs: endMs, windows };
  }

  // Same or lower tier: after the running expiry (or after a trial that
  // outlasts it, preserving the pre-tier stacking rule).
  let base = expiryMs;
  if (trialEndMs !== null && trialEndMs > base) base = trialEndMs;
  const last = windows[windows.length - 1];
  if (last && last.tier === tier && last.expiresAt === base) {
    last.expiresAt = base + durationMs;
  } else {
    windows.push({ tier, startsAt: base, expiresAt: base + durationMs, ref: grant.ref || null });
  }
  return { expiryMs: base + durationMs, windows };
}

function finalizeState(state) {
  return {
    expiry: state.expiryMs === null ? null : new Date(state.expiryMs),
    windows: state.windows
      .filter((w) => w.expiresAt > w.startsAt)
      .map((w) => ({ tier: w.tier, startsAt: new Date(w.startsAt), expiresAt: new Date(w.expiresAt), ref: w.ref || null })),
  };
}

// Returns { expiry, windows: [{ tier, startsAt, expiresAt, ref }] }.
function computeRazorpayState({ grants = [], trialEndsAt = null } = {}) {
  const trialEndMs = toMs(trialEndsAt);
  const ordered = grants
    .map((grant, index) => ({
      at: toMs(grant?.at),
      days: Number(grant?.days),
      tier: grant?.tier,
      ref: grant?.ref || null,
      index,
    }))
    .filter((grant) => grant.at !== null && Number.isFinite(grant.days) && grant.days !== 0)
    .sort((a, b) => (a.at - b.at) || (a.index - b.index));

  let state = { expiryMs: null, windows: [] };
  for (const grant of ordered) state = applyGrant(state, grant, trialEndMs);
  return finalizeState(state);
}

/**
 * The state after one new grant, starting from what a user record holds now
 * (used at purchase time, where the stored expiry is the basis — it may hold
 * pre-ledger time the ledger cannot see). Windows outside the record's active
 * period are ignored; an active record with no windows is legacy PRO.
 */
function nextRazorpayStateForUser(user, { at, days, tier, ref = null }) {
  const atMs = toMs(at);
  const expiryMs = toMs(user?.subscriptionExpiry);
  const active = user?.subscriptionStatus === "active" && expiryMs !== null && expiryMs > atMs;
  const windows = active
    ? (Array.isArray(user?.entitlements) ? user.entitlements : [])
      .filter((w) => w?.source === "razorpay" && toMs(w.expiresAt) > atMs)
      .map((w) => ({
        tier: normalizeTier(w.tier) || LEGACY_PAID_TIER,
        startsAt: toMs(w.startsAt) ?? atMs,
        expiresAt: Math.min(toMs(w.expiresAt), expiryMs),
        ref: w.ref || null,
      }))
      .filter((w) => w.expiresAt > w.startsAt)
      .sort((a, b) => a.startsAt - b.startsAt)
    : [];
  if (active && !windows.length) {
    windows.push({ tier: LEGACY_PAID_TIER, startsAt: atMs, expiresAt: expiryMs, ref: null });
  }
  const start = { expiryMs: active ? expiryMs : null, windows };
  return finalizeState(applyGrant(start, { at: atMs, days, tier, ref }, toMs(user?.trial?.endsAt)));
}

/**
 * Pure fold. `grants` is [{ at, days, tier? }]; negative days remove time.
 * Returns a Date or null when nothing was ever granted. Kept as the expiry
 * view of computeRazorpayState.
 */
function computeRazorpayExpiry({ grants = [], trialEndsAt = null } = {}) {
  return computeRazorpayState({ grants, trialEndsAt }).expiry;
}

function statusForExpiry(expiry, now = new Date()) {
  if (!expiry) return "inactive";
  return expiry.getTime() > now.getTime() ? "active" : "expired";
}

function paymentDays(payment) {
  const days = Number(payment?.subscriptionDays);
  if (Number.isFinite(days) && days > 0) return days;
  // Lazy: paymentService requires this module.
  const { getPlanConfig } = require("./paymentService");
  const planDays = Number(getPlanConfig(payment?.planType)?.days);
  return Number.isFinite(planDays) && planDays > 0 ? planDays : 0;
}

// Tier of a payment: stored on the row since Phase 3; earlier rows take it
// from their plan type (every pre-tier plan maps to PRO).
function paymentTier(payment) {
  if (normalizeTier(payment?.tier)) return normalizeTier(payment.tier);
  const { getPlanConfig } = require("./paymentService");
  return normalizeTier(getPlanConfig(payment?.planType)?.tier) || LEGACY_PAID_TIER;
}

function withSession(query, session) {
  return session ? query.session(session) : query;
}

async function loadLedger(userId, { session } = {}) {
  const [payments, adjustments] = await Promise.all([
    withSession(
      Payment.find({
        user: userId,
        status: { $in: LEDGER_PAYMENT_STATUSES },
        paymentMethod: { $in: LEDGER_PAYMENT_METHODS },
      }).select("_id grantedAt createdAt subscriptionDays planType status tier").lean(),
      session
    ),
    withSession(
      EntitlementAdjustment.find({ user: userId }).select("_id days effectiveAt source tier").lean(),
      session
    ),
  ]);

  const grants = [
    ...(payments || []).map((payment) => ({
      at: payment.grantedAt || payment.createdAt,
      days: paymentDays(payment),
      tier: paymentTier(payment),
      ref: `payment:${payment._id}`,
    })),
    ...(adjustments || []).map((adjustment) => ({
      at: adjustment.effectiveAt,
      days: Number(adjustment.days),
      tier: adjustment.tier || null,
      ref: `adjustment:${adjustment._id}`,
    })),
  ];
  return { grants, paymentCount: (payments || []).length, adjustmentCount: (adjustments || []).length };
}

async function computeLedgerStateForUser(userId, { session, now = new Date(), user = null } = {}) {
  const userDoc = user || await withSession(
    User.findById(userId).select("subscriptionExpiry subscriptionStatus trial entitlements").lean(),
    session
  );
  const ledger = await loadLedger(userId, { session });
  const { expiry, windows } = computeRazorpayState({ grants: ledger.grants, trialEndsAt: userDoc?.trial?.endsAt || null });
  return {
    expiry,
    windows,
    status: statusForExpiry(expiry, now),
    current: {
      expiry: userDoc?.subscriptionExpiry ? new Date(userDoc.subscriptionExpiry) : null,
      status: userDoc?.subscriptionStatus || null,
    },
    ledger,
  };
}

function diverges(a, b) {
  const aMs = toMs(a);
  const bMs = toMs(b);
  if (aMs === null && bMs === null) return false;
  if (aMs === null || bMs === null) return true;
  return Math.abs(aMs - bMs) > DIVERGENCE_TOLERANCE_MS;
}

/**
 * Call after any write that changes a user's Razorpay/manual entitlement,
 * inside the same session when there is one.
 *
 * shadow: compares the stored expiry with the ledger and logs divergence.
 * enforce: overwrites subscriptionExpiry/subscriptionStatus with the ledger.
 *
 * Never throws in shadow mode — observation must not break a payment write.
 * In enforce mode a failure propagates so the surrounding transaction aborts.
 */
async function syncRazorpayEntitlement(userId, { session, source = "unknown", now = new Date() } = {}) {
  const mode = getMode();
  if (mode === "off" || !userId) return { mode, skipped: true };
  const { sourceWindowsStage } = require("./entitlementService");

  if (mode === "enforce") {
    const state = await computeLedgerStateForUser(userId, { session, now });
    await User.updateOne(
      { _id: userId },
      [
        { $set: { subscriptionExpiry: state.expiry, subscriptionStatus: state.status } },
        sourceWindowsStage("razorpay", state.windows),
      ],
      { ...(session ? { session } : {}), updatePipeline: true }
    );
    // First Starter purchase on any store: 7 days of Pro (once per account).
    await require("./proTasteService").maybeGrantProTaste(userId, "razorpay", { session, now });
    if (diverges(state.current.expiry, state.expiry)) {
      logger.info("ENTITLEMENT_LEDGER_APPLIED", {
        userId: String(userId),
        source,
        previousExpiry: state.current.expiry,
        ledgerExpiry: state.expiry,
      });
    }
    return { mode, expiry: state.expiry, status: state.status };
  }

  try {
    const state = await computeLedgerStateForUser(userId, { session, now });
    // Tier windows are new data with nothing to protect, so they are written
    // in shadow mode too; only the EXPIRY waits for enforce.
    await User.updateOne(
      { _id: userId },
      [sourceWindowsStage("razorpay", state.windows)],
      { ...(session ? { session } : {}), updatePipeline: true }
    );
    await require("./proTasteService").maybeGrantProTaste(userId, "razorpay", { session, now });
    const divergent = diverges(state.current.expiry, state.expiry);
    if (divergent) {
      logger.warn("ENTITLEMENT_LEDGER_DIVERGENCE", {
        userId: String(userId),
        source,
        currentExpiry: state.current.expiry,
        ledgerExpiry: state.expiry,
        diffMs: (toMs(state.current.expiry) ?? 0) - (toMs(state.expiry) ?? 0),
        payments: state.ledger.paymentCount,
        adjustments: state.ledger.adjustmentCount,
      });
    }
    return { mode, divergent, expiry: state.expiry };
  } catch (error) {
    logger.warn("ENTITLEMENT_LEDGER_SHADOW_FAILED", {
      userId: String(userId),
      source,
      error: error?.message,
    });
    return { mode, error: error?.message };
  }
}

module.exports = {
  DAY_MS,
  DIVERGENCE_TOLERANCE_MS,
  LEDGER_PAYMENT_METHODS,
  LEDGER_PAYMENT_STATUSES,
  computeLedgerStateForUser,
  computeRazorpayExpiry,
  applyGrant,
  computeRazorpayState,
  nextRazorpayStateForUser,
  paymentTier,
  diverges,
  getMode,
  loadLedger,
  statusForExpiry,
  syncRazorpayEntitlement,
};
