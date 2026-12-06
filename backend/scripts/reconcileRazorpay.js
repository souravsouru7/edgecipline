"use strict";

// Historical Razorpay reconciliation (Step 2, Task 2).
//
// WHY. Until the webhook fix, every real Razorpay webhook was rejected, so
//   - captured payments whose client /verify never arrived were never
//     activated, and
//   - processed refunds never reduced anyone's access.
// This script finds both from Razorpay's own records and, after human review,
// applies them through the same validated, idempotent code paths production
// uses.
//
// SAFETY
//   - READ-ONLY towards Razorpay: it lists and fetches; it never creates
//     orders, captures, refunds or charges anything.
//   - DRY-RUN by default: writes CSVs, touches no database rows.
//   - --apply only acts on rows present in a reviewed CSV (--input), re-checks
//     each row against live state first, and is idempotent (unique payment
//     indexes; refund keys).
//
// USAGE
//   node scripts/reconcileRazorpay.js --since=2026-01-01 [--until=2026-11-30] [--mode=all|payments|refunds] [--out=dir]
//   node scripts/reconcileRazorpay.js --apply --mode=payments --input=payments-reviewed.csv
//   node scripts/reconcileRazorpay.js --apply --mode=refunds  --input=refunds-reviewed.csv
//
// BUSINESS RULES RECORDED (Step 2 plan)
//   - Backfilled activations start from the run date (the activation path's
//     normal stacking from "now"): the customer never received the service.
//   - Refund rows whose paid period was already fully used are flagged
//     `consumed_period=yes` for manual review before applying.

require("dotenv").config();

const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");

const PAGE_SIZE = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

const PAYMENT_COLUMNS = [
  "razorpayPaymentId", "razorpayOrderId", "bucket", "userId", "planType", "amount",
  "capturedAt", "currentExpiry", "playExpiry", "appStoreExpiry", "error",
];
const REFUND_COLUMNS = [
  "refundId", "razorpayPaymentId", "bucket", "userId", "paymentStatus", "refundAmount",
  "fullyRefunded", "consumedPeriod", "currentExpiry", "projectedLedgerExpiry", "playExpiry",
  "appStoreExpiry", "error",
];

function csvEscape(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function toCsv(columns, rows) {
  return [columns.join(","), ...rows.map((r) => columns.map((c) => csvEscape(r[c])).join(","))].join("\n") + "\n";
}
function parseCsv(text) {
  const lines = String(text).split(/\r?\n/).filter(Boolean);
  const header = lines.shift().split(",");
  return lines.map((line) => {
    const cells = [];
    let cur = "";
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; } else if (ch === '"') quoted = false; else cur += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ",") { cells.push(cur); cur = ""; } else cur += ch;
    }
    cells.push(cur);
    return Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ""]));
  });
}
function parseArgs(argv) {
  const flags = new Set(argv.filter((a) => a.startsWith("--") && !a.includes("=")));
  const kv = Object.fromEntries(argv.filter((a) => a.startsWith("--") && a.includes("=")).map((a) => {
    const [k, ...rest] = a.replace(/^--/, "").split("=");
    return [k, rest.join("=")];
  }));
  return { apply: flags.has("--apply"), mode: kv.mode || "all", ...kv };
}
const iso = (d) => (d ? new Date(d).toISOString() : "");

// Pages through a Razorpay collection endpoint (payments.all / refunds.all).
async function* paginate(listFn, { from, to }) {
  let skip = 0;
  for (;;) {
    const page = await listFn({ from, to, count: PAGE_SIZE, skip });
    const items = Array.isArray(page?.items) ? page.items : [];
    for (const item of items) yield item;
    if (items.length < PAGE_SIZE) return;
    skip += PAGE_SIZE;
  }
}

async function userSnapshot(User, userId) {
  if (!userId) return {};
  const user = await User.findById(userId)
    .select("subscriptionExpiry playEntitlementExpiry appStoreEntitlementExpiry")
    .lean();
  return {
    currentExpiry: iso(user?.subscriptionExpiry),
    playExpiry: iso(user?.playEntitlementExpiry),
    appStoreExpiry: iso(user?.appStoreEntitlementExpiry),
  };
}

/** Payments pass: captured at Razorpay, never recorded here. */
async function scanPayments({ razorpay, Payment, User, fetchAndValidateRazorpayPayment, from, to }) {
  const rows = [];
  for await (const p of paginate((q) => razorpay.payments.all(q), { from, to })) {
    if (p.status !== "captured") continue;
    if (await Payment.exists({ razorpayPaymentId: p.id })) continue;
    const row = {
      razorpayPaymentId: p.id,
      razorpayOrderId: p.order_id || "",
      capturedAt: p.created_at ? new Date(p.created_at * 1000).toISOString() : "",
    };
    if (!p.order_id) {
      rows.push({ ...row, bucket: "no_order" });
      continue;
    }
    try {
      const verified = await fetchAndValidateRazorpayPayment({ orderId: p.order_id, paymentId: p.id });
      rows.push({
        ...row,
        bucket: "missing_activation",
        userId: String(verified.userId),
        planType: verified.planType,
        amount: verified.amount,
        ...(await userSnapshot(User, verified.userId)),
      });
    } catch (error) {
      // Typically an order from another product on the same Razorpay account
      // (no Edgecipline notes) or an integrity mismatch. Never auto-applied.
      rows.push({ ...row, bucket: "not_ours_or_invalid", error: error?.errorCode || error?.message });
    }
  }
  return rows;
}

/** Refunds pass: processed at Razorpay, not applied here. */
async function scanRefunds({ razorpay, Payment, User, resolveRefund, computeRazorpayExpiry, loadLedger, from, to, now = new Date() }) {
  const rows = [];
  for await (const r of paginate((q) => razorpay.refunds.all(q), { from, to })) {
    if (r.status !== "processed") continue;
    const payment = await Payment.findOne({ razorpayPaymentId: r.payment_id })
      .select("_id user status razorpayRefundIds subscriptionDays planType grantedAt createdAt")
      .lean();
    const base = { refundId: r.id, razorpayPaymentId: r.payment_id, refundAmount: (r.amount || 0) / 100 };
    if (!payment) {
      rows.push({ ...base, bucket: "refund_for_unrecorded_payment" });
      continue;
    }
    if ((payment.razorpayRefundIds || []).includes(r.id)) continue; // already applied
    try {
      const resolved = await resolveRefund({ payload: { refund: { entity: r } } });
      const userId = String(payment.user);
      const days = Number(payment.subscriptionDays) || 0;
      const startedAt = new Date(payment.grantedAt || payment.createdAt);
      const consumed = days > 0 && startedAt.getTime() + days * DAY_MS < now.getTime();
      let projected = "";
      if (resolved.fullyRefunded) {
        const ledger = await loadLedger(userId, {});
        const remaining = ledger.grants.filter((g) => g.ref !== `payment:${payment._id}`);
        projected = iso(computeRazorpayExpiry({ grants: remaining }));
      }
      rows.push({
        ...base,
        bucket: "unapplied_refund",
        userId,
        paymentStatus: payment.status,
        fullyRefunded: resolved.fullyRefunded ? "yes" : "no",
        consumedPeriod: consumed ? "yes" : "no",
        projectedLedgerExpiry: projected,
        ...(await userSnapshot(User, userId)),
      });
    } catch (error) {
      rows.push({ ...base, bucket: "refund_unverifiable", userId: String(payment.user), error: error?.errorCode || error?.message });
    }
  }
  return rows;
}

async function applyPayments({ input, Payment, fetchAndValidateRazorpayPayment, activateRazorpaySubscriptionPayment }) {
  const rows = parseCsv(fs.readFileSync(input, "utf8")).filter((r) => r.bucket === "missing_activation");
  const result = { activated: 0, alreadyRecorded: 0, failed: 0 };
  for (const row of rows) {
    try {
      if (await Payment.exists({ razorpayPaymentId: row.razorpayPaymentId })) {
        result.alreadyRecorded += 1;
        continue;
      }
      const verified = await fetchAndValidateRazorpayPayment({ orderId: row.razorpayOrderId, paymentId: row.razorpayPaymentId });
      if (String(verified.userId) !== String(row.userId)) throw new Error("user changed since review");
      const outcome = await activateRazorpaySubscriptionPayment({ ...verified, source: "reconcile_backfill" });
      if (outcome?.idempotent) result.alreadyRecorded += 1;
      else result.activated += 1;
      console.log("[reconcile-razorpay] activated", row.razorpayPaymentId, "user", row.userId);
    } catch (error) {
      result.failed += 1;
      console.error("[reconcile-razorpay] activation failed", row.razorpayPaymentId, error?.errorCode || error?.message);
    }
  }
  return result;
}

async function applyRefunds({ input, razorpay, resolveRefund, applyVerifiedRazorpayRefund }) {
  const rows = parseCsv(fs.readFileSync(input, "utf8")).filter((r) => r.bucket === "unapplied_refund");
  const result = { applied: 0, alreadyApplied: 0, failed: 0 };
  for (const row of rows) {
    try {
      const refund = await razorpay.refunds.fetch(row.refundId);
      const resolved = await resolveRefund({ payload: { refund: { entity: refund } } });
      const outcome = await applyVerifiedRazorpayRefund(resolved);
      if (outcome?.idempotent) result.alreadyApplied += 1;
      else result.applied += 1;
      console.log("[reconcile-razorpay] refund applied", row.refundId, "user", row.userId);
    } catch (error) {
      result.failed += 1;
      console.error("[reconcile-razorpay] refund failed", row.refundId, error?.errorCode || error?.message);
    }
  }
  return result;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const connectDB = require("../config/db");
  const Payment = require("../models/Payment");
  const User = require("../models/Users");
  const {
    activateRazorpaySubscriptionPayment,
    applyVerifiedRazorpayRefund,
    fetchAndValidateRazorpayPayment,
    getRazorpayClient,
  } = require("../services/paymentService");
  const { resolveRefund } = require("../services/razorpayWebhookService");
  const { computeRazorpayExpiry, loadLedger } = require("../services/entitlementLedgerService");

  await connectDB();
  try {
    const razorpay = getRazorpayClient();
    if (args.apply) {
      if (!args.input) throw new Error("--apply requires --input=<reviewed csv>");
      if (args.mode === "payments") {
        console.log("[reconcile-razorpay] APPLY payments:", JSON.stringify(await applyPayments({ input: args.input, Payment, fetchAndValidateRazorpayPayment, activateRazorpaySubscriptionPayment })));
      } else if (args.mode === "refunds") {
        console.log("[reconcile-razorpay] APPLY refunds:", JSON.stringify(await applyRefunds({ input: args.input, razorpay, resolveRefund, applyVerifiedRazorpayRefund })));
      } else {
        throw new Error("--apply needs --mode=payments or --mode=refunds (one reviewed CSV at a time)");
      }
      return;
    }

    if (!args.since) throw new Error("--since=YYYY-MM-DD is required for a dry run");
    const from = Math.floor(new Date(args.since).getTime() / 1000);
    const to = Math.floor((args.until ? new Date(args.until) : new Date()).getTime() / 1000);
    const outDir = args.out || process.cwd();
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    console.log("[reconcile-razorpay] DRY-RUN — read-only; no database writes");

    if (args.mode === "all" || args.mode === "payments") {
      const rows = await scanPayments({ razorpay, Payment, User, fetchAndValidateRazorpayPayment, from, to });
      const file = path.join(outDir, `razorpay-payments-${stamp}.csv`);
      fs.writeFileSync(file, toCsv(PAYMENT_COLUMNS, rows));
      console.log("[reconcile-razorpay] unrecorded captured payments:", rows.length, "→", file);
    }
    if (args.mode === "all" || args.mode === "refunds") {
      const rows = await scanRefunds({ razorpay, Payment, User, resolveRefund, computeRazorpayExpiry, loadLedger, from, to });
      const file = path.join(outDir, `razorpay-refunds-${stamp}.csv`);
      fs.writeFileSync(file, toCsv(REFUND_COLUMNS, rows));
      console.log("[reconcile-razorpay] unapplied processed refunds:", rows.length, "→", file);
    }
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error("[reconcile-razorpay] failed:", error?.message || error);
    process.exit(1);
  });
}

module.exports = {
  PAYMENT_COLUMNS,
  REFUND_COLUMNS,
  applyPayments,
  applyRefunds,
  paginate,
  parseArgs,
  parseCsv,
  scanPayments,
  scanRefunds,
  toCsv,
};
