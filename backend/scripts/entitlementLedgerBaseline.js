"use strict";

// One-time baseline for the entitlement ledger (Step 2, Task 3b).
//
// WHY. Razorpay/manual expiry is moving from a mutable date to a value derived
// from the Payment + EntitlementAdjustment ledger. Past admin extensions and
// pre-ledger edits left no record, so for some users the stored expiry is
// later than anything the ledger can explain. Before the ledger is enforced,
// that unexplained surplus must become a `legacy_baseline` adjustment or those
// users would lose time they legitimately hold.
//
// WHAT IT DOES (per user with a stored expiry or any ledger entry):
//   equal              stored ≈ ledger                      → nothing
//   surplus_active     stored > ledger and stored in future → propose a
//                      legacy_baseline adjustment that makes ledger == stored
//   surplus_expired    stored > ledger but both in the past → nothing (no
//                      entitlement impact); reported
//   deficit            stored < ledger                      → MANUAL REVIEW;
//                      never changed automatically (could be a refund the old
//                      logic applied differently, or an admin revocation)
//   unlimited_null_expiry  active, plan ≠ free, expiry null → MANUAL REVIEW;
//                      enforcing the ledger would end their access
//
// MODES
//   node scripts/entitlementLedgerBaseline.js                       dry-run → CSV
//   node scripts/entitlementLedgerBaseline.js --apply --input=<csv> apply the
//        reviewed CSV: only `surplus_active` rows, and only if the user's
//        stored expiry still equals the CSV value (no drift since review)
//
// Options: --out=<path>  --limit=<n>  --user=<id> (single user)
// Idempotent: a user who already has a legacy_baseline adjustment is skipped.
// Never touches Play/App Store fields. Never calls a payment provider.

require("dotenv").config();

const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");

const DAY_MS = 24 * 60 * 60 * 1000;
const TOLERANCE_MS = 60 * 1000;
const CSV_COLUMNS = [
  "userId", "bucket", "currentExpiry", "ledgerExpiry", "currentStatus", "plan",
  "payments", "adjustments", "proposedDays",
];

function toMs(value) {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Pure classification. Returns { bucket, proposedDays }. proposedDays is set
 * only for surplus_active: the size of the legacy_baseline adjustment that,
 * effective at `now`, makes the ledger expiry equal the stored expiry.
 */
function classifyUser({ currentExpiry, ledgerExpiry, currentStatus, plan, now = new Date() }) {
  const nowMs = toMs(now);
  const currentMs = toMs(currentExpiry);
  const ledgerMs = toMs(ledgerExpiry);

  if (currentMs === null && currentStatus === "active" && plan && plan !== "free") {
    return { bucket: "unlimited_null_expiry", proposedDays: null };
  }
  if (currentMs === null && ledgerMs === null) return { bucket: "equal", proposedDays: null };
  if (currentMs !== null && ledgerMs !== null && Math.abs(currentMs - ledgerMs) <= TOLERANCE_MS) {
    return { bucket: "equal", proposedDays: null };
  }
  if (currentMs !== null && (ledgerMs === null || currentMs > ledgerMs)) {
    if (currentMs <= nowMs) return { bucket: "surplus_expired", proposedDays: null };
    // An adjustment at `now` starts from max(now, ledger expiry).
    const startMs = Math.max(nowMs, ledgerMs ?? nowMs);
    const proposedDays = (currentMs - startMs) / DAY_MS;
    return { bucket: "surplus_active", proposedDays };
  }
  return { bucket: "deficit", proposedDays: null };
}

function csvEscape(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(rows) {
  return [CSV_COLUMNS.join(","), ...rows.map((row) => CSV_COLUMNS.map((c) => csvEscape(row[c])).join(","))].join("\n") + "\n";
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
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; }
        else if (ch === '"') quoted = false;
        else cur += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ",") { cells.push(cur); cur = ""; }
      else cur += ch;
    }
    cells.push(cur);
    return Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ""]));
  });
}

function parseArgs(argv) {
  const flags = new Set(argv.filter((a) => a.startsWith("--") && !a.includes("=")));
  const kv = Object.fromEntries(
    argv.filter((a) => a.startsWith("--") && a.includes("=")).map((a) => {
      const [k, ...rest] = a.replace(/^--/, "").split("=");
      return [k, rest.join("=")];
    })
  );
  return { apply: flags.has("--apply"), ...kv };
}

async function candidateUserIds({ User, Payment, EntitlementAdjustment, onlyUser, limit }) {
  if (onlyUser) return [String(onlyUser)];
  const [withExpiry, withPayments, withAdjustments] = await Promise.all([
    User.distinct("_id", { $or: [{ subscriptionExpiry: { $ne: null } }, { subscriptionStatus: "active" }] }),
    Payment.distinct("user", { paymentMethod: { $in: ["razorpay", "manual"] } }),
    EntitlementAdjustment.distinct("user", {}),
  ]);
  const ids = [...new Set([...withExpiry, ...withPayments, ...withAdjustments].map(String))];
  return limit ? ids.slice(0, Number(limit)) : ids;
}

async function dryRun({ out, limit, user: onlyUser }) {
  const User = require("../models/Users");
  const Payment = require("../models/Payment");
  const EntitlementAdjustment = require("../models/EntitlementAdjustment");
  const { computeLedgerStateForUser } = require("../services/entitlementLedgerService");

  const now = new Date();
  const ids = await candidateUserIds({ User, Payment, EntitlementAdjustment, onlyUser, limit });
  const rows = [];
  const counts = {};
  for (const userId of ids) {
    const userDoc = await User.findById(userId)
      .select("subscriptionExpiry subscriptionStatus subscriptionPlan trial")
      .lean();
    if (!userDoc) continue;
    const state = await computeLedgerStateForUser(userId, { now, user: userDoc });
    const { bucket, proposedDays } = classifyUser({
      currentExpiry: userDoc.subscriptionExpiry,
      ledgerExpiry: state.expiry,
      currentStatus: userDoc.subscriptionStatus,
      plan: userDoc.subscriptionPlan,
      now,
    });
    counts[bucket] = (counts[bucket] || 0) + 1;
    rows.push({
      userId,
      bucket,
      currentExpiry: userDoc.subscriptionExpiry ? new Date(userDoc.subscriptionExpiry).toISOString() : "",
      ledgerExpiry: state.expiry ? state.expiry.toISOString() : "",
      currentStatus: userDoc.subscriptionStatus || "",
      plan: userDoc.subscriptionPlan || "",
      payments: state.ledger.paymentCount,
      adjustments: state.ledger.adjustmentCount,
      proposedDays: proposedDays === null ? "" : proposedDays.toFixed(6),
    });
  }
  const outPath = out || path.resolve(process.cwd(), `entitlement-baseline-${now.toISOString().replace(/[:.]/g, "-")}.csv`);
  fs.writeFileSync(outPath, toCsv(rows));
  console.log("[entitlement-baseline] DRY-RUN — nothing written to the database");
  console.log("[entitlement-baseline] users examined:", rows.length);
  console.log("[entitlement-baseline] buckets:", JSON.stringify(counts));
  console.log("[entitlement-baseline] CSV:", outPath);
  console.log("[entitlement-baseline] Review deficit and unlimited_null_expiry rows manually. Apply with --apply --input=<csv>.");
  return { rows, counts, outPath };
}

async function applyReviewed({ input }) {
  if (!input) throw new Error("--apply requires --input=<reviewed csv>");
  const User = require("../models/Users");
  const EntitlementAdjustment = require("../models/EntitlementAdjustment");
  const { computeLedgerStateForUser } = require("../services/entitlementLedgerService");
  const runId = `baseline-${new Date().toISOString()}`;

  const rows = parseCsv(fs.readFileSync(input, "utf8")).filter((r) => r.bucket === "surplus_active");
  const result = { applied: 0, skippedDrift: 0, skippedExisting: 0, failedVerify: 0 };
  for (const row of rows) {
    const userDoc = await User.findById(row.userId).select("subscriptionExpiry trial").lean();
    if (!userDoc || toMs(userDoc.subscriptionExpiry) !== toMs(row.currentExpiry)) {
      result.skippedDrift += 1;
      console.warn("[entitlement-baseline] drift since review, skipped", row.userId);
      continue;
    }
    if (await EntitlementAdjustment.exists({ user: row.userId, source: "legacy_baseline" })) {
      result.skippedExisting += 1;
      continue;
    }
    const now = new Date();
    const state = await computeLedgerStateForUser(row.userId, { now, user: userDoc });
    const { bucket, proposedDays } = classifyUser({
      currentExpiry: userDoc.subscriptionExpiry, ledgerExpiry: state.expiry, now,
    });
    if (bucket !== "surplus_active" || !(proposedDays > 0)) {
      result.skippedDrift += 1;
      continue;
    }
    await EntitlementAdjustment.create({
      user: row.userId,
      days: proposedDays,
      effectiveAt: now,
      source: "legacy_baseline",
      reason: runId,
    });
    const after = await computeLedgerStateForUser(row.userId, { now, user: userDoc });
    if (Math.abs((toMs(after.expiry) ?? 0) - toMs(userDoc.subscriptionExpiry)) > TOLERANCE_MS) {
      result.failedVerify += 1;
      console.error("[entitlement-baseline] VERIFY FAILED", row.userId, after.expiry, userDoc.subscriptionExpiry);
    } else {
      result.applied += 1;
    }
  }
  console.log("[entitlement-baseline] APPLY result:", JSON.stringify(result), "run:", runId);
  return result;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const connectDB = require("../config/db");
  await connectDB();
  try {
    if (args.apply) await applyReviewed(args);
    else await dryRun(args);
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error("[entitlement-baseline] failed:", error);
    process.exit(1);
  });
}

module.exports = { classifyUser, parseArgs, parseCsv, toCsv, CSV_COLUMNS };
