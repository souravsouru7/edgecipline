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

/**
 * Pure fold. `grants` is [{ at: Date|number, days: number }]; negative days
 * remove time. Entries are applied in time order (stable for ties).
 *
 * A positive grant at time t starts from the latest of: t, the running
 * expiry (if still in the future at t), and the trial end (if still in the
 * future at t) — exactly the stacking rule activateRazorpaySubscriptionPayment
 * has always used. Returns a Date or null when nothing was ever granted.
 */
function computeRazorpayExpiry({ grants = [], trialEndsAt = null } = {}) {
  const trialEndMs = toMs(trialEndsAt);
  const ordered = grants
    .map((grant, index) => ({ at: toMs(grant?.at), days: Number(grant?.days), index }))
    .filter((grant) => grant.at !== null && Number.isFinite(grant.days) && grant.days !== 0)
    .sort((a, b) => (a.at - b.at) || (a.index - b.index));

  let expiryMs = null;
  for (const grant of ordered) {
    const durationMs = grant.days * DAY_MS;
    if (durationMs > 0) {
      let base = grant.at;
      if (expiryMs !== null && expiryMs > base) base = expiryMs;
      if (trialEndMs !== null && trialEndMs > base) base = trialEndMs;
      expiryMs = base + durationMs;
    } else {
      // A removal with nothing granted yet has nothing to remove.
      if (expiryMs === null) continue;
      expiryMs += durationMs;
    }
  }
  return expiryMs === null ? null : new Date(expiryMs);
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
      }).select("_id grantedAt createdAt subscriptionDays planType status").lean(),
      session
    ),
    withSession(
      EntitlementAdjustment.find({ user: userId }).select("_id days effectiveAt source").lean(),
      session
    ),
  ]);

  const grants = [
    ...(payments || []).map((payment) => ({
      at: payment.grantedAt || payment.createdAt,
      days: paymentDays(payment),
      ref: `payment:${payment._id}`,
    })),
    ...(adjustments || []).map((adjustment) => ({
      at: adjustment.effectiveAt,
      days: Number(adjustment.days),
      ref: `adjustment:${adjustment._id}`,
    })),
  ];
  return { grants, paymentCount: (payments || []).length, adjustmentCount: (adjustments || []).length };
}

async function computeLedgerStateForUser(userId, { session, now = new Date(), user = null } = {}) {
  const userDoc = user || await withSession(
    User.findById(userId).select("subscriptionExpiry subscriptionStatus trial").lean(),
    session
  );
  const ledger = await loadLedger(userId, { session });
  const expiry = computeRazorpayExpiry({ grants: ledger.grants, trialEndsAt: userDoc?.trial?.endsAt || null });
  return {
    expiry,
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

  if (mode === "enforce") {
    const state = await computeLedgerStateForUser(userId, { session, now });
    const set = { subscriptionExpiry: state.expiry, subscriptionStatus: state.status };
    await User.updateOne({ _id: userId }, { $set: set }, session ? { session } : {});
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
  diverges,
  getMode,
  loadLedger,
  statusForExpiry,
  syncRazorpayEntitlement,
};
