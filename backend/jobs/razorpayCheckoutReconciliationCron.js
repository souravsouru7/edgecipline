"use strict";

// Checkout reconciliation (Step 2, Task 4).
//
// A Razorpay payment can be captured while neither primary activation path
// runs: the client's POST /payments/verify never arrives (tab closed, app
// killed, network drop) or activation threw after capture (the 202 "still
// activating" path), and the webhook did not activate it either. Before this
// job nothing ever re-checked such an order, so the customer paid and never
// got Pro.
//
// Every run re-checks recent, unpaid CheckoutSessions with Razorpay. A session
// is checked with exponential backoff (15m, 30m, 1h, ... up to maxAttempts)
// and claimed atomically, so concurrent instances never double-process it.
// A paid order is validated through fetchAndValidateRazorpayPayment (the same
// integrity checks as verify) and activated through the normal idempotent
// activation path. A payment that is already recorded is NOT replayed — only
// the session is marked paid — so this job can never re-apply stale expiry.
//
// Orders without a CheckoutSession (the non-coupon session write is
// best-effort) are covered by the webhook and scripts/reconcileRazorpay.js.

const cron = require("node-cron");
const CheckoutSession = require("../models/CheckoutSession");
const Payment = require("../models/Payment");
const { appConfig } = require("../config");
const { logger } = require("../utils/logger");
const { recordCronRun } = require("../utils/cronMetrics");
const { withCronLock } = require("../utils/distributedLock");
const { captureOperationalError } = require("../config/sentry");

const CRON_NAME = "razorpayCheckoutReconciliationCron";
const LOCK_NAME = "razorpay-checkout-reconciliation";
const LOCK_TTL_SECONDS = 10 * 60;
const BASE_BACKOFF_MS = 15 * 60 * 1000;
const RECONCILABLE_STATUSES = ["open", "expired", "superseded"];

let isRunning = false;

function settings() {
  const cfg = appConfig.checkoutReconciliation || {};
  return {
    batchSize: Math.max(1, Number(cfg.batchSize) || 50),
    minAgeMs: Math.max(0, Number(cfg.minAgeMs) || 10 * 60 * 1000),
    maxAgeMs: Math.max(1, Number(cfg.maxAgeMs) || 72 * 60 * 60 * 1000),
    maxAttempts: Math.max(1, Number(cfg.maxAttempts) || 8),
  };
}

function tickKey(date = new Date()) {
  const minute = Math.floor(date.getUTCMinutes() / 15) * 15;
  return `${date.toISOString().slice(0, 13)}:${String(minute).padStart(2, "0")}`;
}

// Next check is due BASE * 2^(attempts-1) after the previous one.
function isDue(session, now) {
  const attempts = Number(session.reconcileAttempts) || 0;
  if (!session.lastReconciledAt || attempts === 0) return true;
  const waitMs = BASE_BACKOFF_MS * 2 ** Math.max(0, attempts - 1);
  return now.getTime() - new Date(session.lastReconciledAt).getTime() >= waitMs;
}

function razorpayConfigured() {
  return Boolean(String(appConfig.razorpay?.keyId || "").trim() && String(appConfig.razorpay?.keySecret || "").trim());
}

async function findCandidates(now) {
  const { batchSize, minAgeMs, maxAgeMs, maxAttempts } = settings();
  const rows = await CheckoutSession.find({
    status: { $in: RECONCILABLE_STATUSES },
    createdAt: {
      $gte: new Date(now.getTime() - maxAgeMs),
      $lte: new Date(now.getTime() - minAgeMs),
    },
    reconcileAttempts: { $lt: maxAttempts },
  })
    .select("_id user razorpayOrderId reconcileAttempts lastReconciledAt status")
    .sort({ createdAt: 1 })
    .limit(batchSize * 4)
    .lean();
  return rows.filter((row) => isDue(row, now)).slice(0, batchSize);
}

// Optimistic claim on the attempt counter we read: exactly one instance wins.
async function claim(session, now) {
  const attempts = Number(session.reconcileAttempts) || 0;
  const claimed = await CheckoutSession.findOneAndUpdate(
    { _id: session._id, status: { $in: RECONCILABLE_STATUSES }, reconcileAttempts: attempts },
    { $inc: { reconcileAttempts: 1 }, $set: { lastReconciledAt: now } },
    { returnDocument: "after" }
  ).lean();
  return claimed;
}

// Activation's own markCheckoutPaid only closes open/superseded sessions; an
// expired session whose order was paid late must be closed too, or it would be
// re-checked until its attempts run out.
async function closeSession(session) {
  await CheckoutSession.updateOne(
    { _id: session._id, status: { $in: RECONCILABLE_STATUSES } },
    { $set: { status: "paid" } }
  );
}

async function reconcileOne(session, now) {
  // Lazy: paymentService pulls in Razorpay and the promotion stack.
  const {
    activateRazorpaySubscriptionPayment,
    fetchAndValidateRazorpayPayment,
    getRazorpayClient,
  } = require("../services/paymentService");

  if (!(await claim(session, now))) return "skipped";

  const razorpay = getRazorpayClient();
  const order = await razorpay.orders.fetch(session.razorpayOrderId);
  if (!order || order.status !== "paid") return "not_paid";

  const result = await razorpay.orders.fetchPayments(session.razorpayOrderId);
  const items = Array.isArray(result?.items) ? result.items : [];
  const captured = items.find((item) => item.status === "captured" && item.captured === true);
  if (!captured) return "not_paid";

  // Already recorded by verify or the webhook: just close the session.
  if (await Payment.exists({ razorpayPaymentId: captured.id })) {
    await closeSession(session);
    return "already_recorded";
  }

  const verified = await fetchAndValidateRazorpayPayment({
    orderId: session.razorpayOrderId,
    paymentId: captured.id,
  });
  if (String(verified.userId) !== String(session.user)) {
    // The order notes and the session disagree about the buyer. Never guess.
    throw Object.assign(new Error("Checkout session user does not match the Razorpay order"), {
      errorCode: "CHECKOUT_RECONCILE_USER_MISMATCH",
    });
  }

  const activation = await activateRazorpaySubscriptionPayment({
    ...verified,
    source: "checkout_reconcile",
  });
  await closeSession(session);
  if (activation?.idempotent) return "already_recorded";

  // A primary path (verify / webhook) failed for a paying customer. Visible,
  // even though this job fixed it.
  logger.warn("CHECKOUT_RECONCILE_ACTIVATED", {
    userId: String(session.user),
    razorpayOrderId: session.razorpayOrderId,
    razorpayPaymentId: captured.id,
  });
  captureOperationalError(new Error("Captured Razorpay payment activated by checkout reconciliation"), {
    level: "warning",
    subsystem: "razorpay",
    tags: { operation: "checkout_reconciliation" },
    extra: { razorpayOrderId: session.razorpayOrderId, razorpayPaymentId: captured.id },
  });
  return "activated";
}

async function reconcileCheckoutSessions(now = new Date()) {
  if (!razorpayConfigured()) {
    return { scanned: 0, activated: 0, alreadyRecorded: 0, notPaid: 0, failed: 0, skipped: 0, disabled: "razorpay_unconfigured" };
  }
  const candidates = await findCandidates(now);
  const totals = { scanned: candidates.length, activated: 0, alreadyRecorded: 0, notPaid: 0, failed: 0, skipped: 0 };

  // Sequential: each step calls Razorpay's API and may write a subscription.
  for (const session of candidates) {
    try {
      const outcome = await reconcileOne(session, now);
      if (outcome === "activated") totals.activated += 1;
      else if (outcome === "already_recorded") totals.alreadyRecorded += 1;
      else if (outcome === "not_paid") totals.notPaid += 1;
      else totals.skipped += 1;
    } catch (error) {
      totals.failed += 1;
      logger.warn("[CheckoutReconciliation] session failed", {
        razorpayOrderId: session.razorpayOrderId,
        error: error?.message,
        errorCode: error?.errorCode,
      });
    }
  }
  return totals;
}

async function runCheckoutReconciliationJob(now = new Date()) {
  if (isRunning) {
    logger.warn(`[${CRON_NAME}] previous run still in progress; skipping`);
    return recordCronRun(CRON_NAME, { startedAt: now, durationMs: 0, skipped: 1 });
  }
  isRunning = true;
  const startedAt = new Date();
  const startMs = Date.now();
  try {
    const lockResult = await withCronLock(
      { name: LOCK_NAME, lockSuffix: tickKey(now), ttlSeconds: LOCK_TTL_SECONDS },
      async () => {
        const result = await reconcileCheckoutSessions(now);
        if (result.scanned > 0 || result.activated > 0) {
          logger.info(`[${CRON_NAME}] completed`, result);
        }
        return recordCronRun(CRON_NAME, {
          startedAt,
          durationMs: Date.now() - startMs,
          totalItems: result.scanned,
          success: result.activated + result.alreadyRecorded,
          failure: result.failed,
          skipped: result.skipped,
        });
      }
    );
    if (lockResult.skipped) {
      return recordCronRun(CRON_NAME, { startedAt, durationMs: Date.now() - startMs, skipped: 1 });
    }
    return lockResult.result;
  } catch (error) {
    logger.error(`[${CRON_NAME}] job error`, { error: error?.message, stack: error?.stack });
    captureOperationalError(error, { subsystem: "razorpay", tags: { operation: "checkout_reconciliation_job" } });
    return recordCronRun(CRON_NAME, {
      startedAt,
      durationMs: Date.now() - startMs,
      error: error?.message || "Unknown checkout reconciliation error",
      failure: 1,
    });
  } finally {
    isRunning = false;
  }
}

function startCheckoutReconciliationCron() {
  if (!appConfig.checkoutReconciliation?.enabled) {
    logger.info(`[${CRON_NAME}] disabled by ENABLE_CHECKOUT_RECONCILE_CRON`);
    return;
  }
  const schedule = appConfig.checkoutReconciliation?.schedule || "*/15 * * * *";
  if (!cron.validate(schedule)) {
    logger.warn(`[${CRON_NAME}] invalid cron schedule, skipping`, { schedule });
    return;
  }
  cron.schedule(schedule, () => {
    runCheckoutReconciliationJob().catch((error) => {
      logger.error(`[${CRON_NAME}] unhandled job error`, { error: error?.message, stack: error?.stack });
    });
  });
  logger.info(`[${CRON_NAME}] scheduled`, { schedule, ...settings() });
}

module.exports = {
  BASE_BACKOFF_MS,
  isDue,
  reconcileCheckoutSessions,
  runCheckoutReconciliationJob,
  startCheckoutReconciliationCron,
};
