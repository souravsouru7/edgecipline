#!/usr/bin/env node
"use strict";

/**
 * AI cost report (read-only). Measures real Gemini spend from AiUsage rows so
 * cost cuts and plan caps are based on numbers, not guesses.
 *
 * Only runs find/aggregate. Reads from a secondary when one is available.
 *
 *   cd backend
 *   REPORT_MONGO_URI="<prod uri>" node scripts/aiCostReport.js --days 14
 *
 * Options (defaults in brackets):
 *   --days   look-back window for per-call numbers [14]
 *   --usage-days  window for per-user usage per plan [30]
 *   --in     what-if: one USD per 1M input rate for every model [off]
 *   --out    what-if: one USD per 1M output + thinking rate [off]
 *   --cached share of the input rate charged for cached tokens [0.1]
 *   --fx     INR per USD [90]
 *
 * By default every call is costed at the real price of the model that
 * served it, as recorded on the row (config/aiPricing.js, dated rows, so the
 * 2027 price change applies by itself). Pass --in and --out together to see
 * a flat what-if rate instead; "Stored ₹" always shows the real price.
 *
 * Output: bench-data/cost/report-<timestamp>.{md,json} (git-ignored).
 */

const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const { appConfig } = require("../config");

function parseArgs(argv = process.argv.slice(2)) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i].replace(/^--/, "");
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) { out[key] = next; i += 1; } else out[key] = true;
  }
  return out;
}

const args = parseArgs();
const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
const DAYS = num(args.days, 14);
const USAGE_DAYS = num(args["usage-days"], 30);
const FLAT = args.in !== undefined && args.out !== undefined;
const RATE_IN = num(args.in, 0);
const RATE_OUT = num(args.out, 0);
const CACHED_SHARE = Number.isFinite(Number(args.cached)) ? Number(args.cached) : 0.1;
const FX = num(args.fx, 90);
const DAY_MS = 864e5;

const EXTRACTION = ["trade_vision", "trade_vision_escalation", "trade_text", "trade_text_openai", "ocr_vision"];

// Cost of one row in USD: the real per-model cost stored on the row, or the
// flat what-if rate. Unit-priced rows (Cloud Vision) always use their stored
// cost.
const COST_USD = !FLAT ? { $ifNull: ["$costUsd", 0] } : {
  $cond: [
    { $eq: ["$costSource", "unit"] },
    { $ifNull: ["$costUsd", 0] },
    {
      $divide: [
        {
          $add: [
            { $multiply: [{ $max: [0, { $subtract: [{ $ifNull: ["$inputTokens", 0] }, { $ifNull: ["$cachedTokens", 0] }] }] }, RATE_IN] },
            { $multiply: [{ $ifNull: ["$cachedTokens", 0] }, RATE_IN * CACHED_SHARE] },
            { $multiply: [{ $add: [{ $ifNull: ["$outputTokens", 0] }, { $ifNull: ["$thinkingTokens", 0] }] }, RATE_OUT] },
          ],
        },
        1e6,
      ],
    },
  ],
};

const inr = (usd) => usd * FX;
const r = (n, p = 2) => (Number.isFinite(n) ? Math.round(n * 10 ** p) / 10 ** p : 0);
const pctl = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : 0);
const maskEmail = (e) => {
  const [name, domain] = String(e || "").split("@");
  if (!domain) return "(no email)";
  return `${name.slice(0, 2)}***@${domain}`;
};

// Rows written before cost tracking carry tokens but no price: price them
// here from their tokens at the real rate of their model on their day.
async function legacyCostByFeature(db, since) {
  const { estimateCost } = require("../config/aiPricing");
  const rows = await db.collection("aiusages").find(
    { createdAt: { $gte: since }, costUsd: { $exists: false } },
    { projection: { feature: 1, model: 1, servedModel: 1, inputTokens: 1, outputTokens: 1, thinkingTokens: 1, cachedTokens: 1, createdAt: 1 } }
  ).toArray();
  const out = {};
  for (const r of rows) {
    const cost = estimateCost({
      model: r.servedModel || r.model,
      inputTokens: r.inputTokens || 0,
      outputTokens: r.outputTokens || 0,
      thinkingTokens: r.thinkingTokens || 0,
      cachedTokens: r.cachedTokens || 0,
      at: r.createdAt,
    });
    out[r.feature] = (out[r.feature] || 0) + cost.usd;
  }
  return out;
}

async function byFeature(db, since) {
  const legacy = FLAT ? {} : await legacyCostByFeature(db, since);
  const rows = await db.collection("aiusages").aggregate([
    { $match: { createdAt: { $gte: since } } },
    { $addFields: { reportUsd: COST_USD } },
    {
      $group: {
        _id: "$feature",
        calls: { $sum: 1 },
        users: { $addToSet: "$user" },
        inputTokens: { $avg: "$inputTokens" },
        outputTokens: { $avg: "$outputTokens" },
        thinkingTokens: { $avg: "$thinkingTokens" },
        cachedTokens: { $avg: { $ifNull: ["$cachedTokens", 0] } },
        maxInputTokens: { $max: "$inputTokens" },
        reportUsd: { $sum: "$reportUsd" },
        storedUsd: { $sum: { $ifNull: ["$costUsd", 0] } },
        failures: { $sum: { $cond: [{ $and: [{ $eq: ["$ok", false] }, { $ne: ["$aborted", true] }] }, 1, 0] } },
        estimatedRows: { $sum: { $cond: [{ $eq: ["$costSource", "estimated"] }, 1, 0] } },
        // Written before cost tracking (2026-11-28): tokens but no price.
        unpricedRows: { $sum: { $cond: [{ $eq: [{ $type: "$costUsd" }, "missing"] }, 1, 0] } },
        models: { $addToSet: { $cond: [{ $gt: ["$servedModel", ""] }, "$servedModel", "$model"] } },
      },
    },
    { $sort: { reportUsd: -1 } },
  ]).toArray();
  for (const row of rows) row.reportUsd += legacy[row._id] || 0;
  return rows.sort((a, b) => b.reportUsd - a.reportUsd);
}

// One user action (a coach reply, an upload) can be several rows: retries,
// the hedge backup, the Indian escalation, the OCR unit.
async function perOperation(db, since, features) {
  const [row] = await db.collection("aiusages").aggregate([
    { $match: { createdAt: { $gte: since }, feature: { $in: features }, operationId: { $gt: "" } } },
    { $addFields: { reportUsd: COST_USD } },
    {
      $group: {
        _id: "$operationId",
        usd: { $sum: "$reportUsd" },
        rows: { $sum: 1 },
        backup: { $max: { $cond: [{ $and: [{ $gt: ["$attempt", 1] }, { $ne: ["$feature", "trade_vision_escalation"] }] }, 1, 0] } },
        backupAborted: { $max: { $cond: [{ $and: [{ $gt: ["$attempt", 1] }, { $eq: ["$aborted", true] }] }, 1, 0] } },
        firstAborted: { $max: { $cond: [{ $and: [{ $eq: ["$attempt", 1] }, { $eq: ["$aborted", true] }] }, 1, 0] } },
        escalated: { $max: { $cond: [{ $eq: ["$feature", "trade_vision_escalation"] }, 1, 0] } },
        vision: { $max: { $cond: [{ $eq: ["$feature", "trade_vision"] }, 1, 0] } },
        latency: { $max: "$latencyMs" },
      },
    },
    {
      $group: {
        _id: null,
        ops: { $sum: 1 },
        usd: { $sum: "$usd" },
        rows: { $sum: "$rows" },
        withBackup: { $sum: "$backup" },
        backupLost: { $sum: "$backupAborted" },
        backupWon: { $sum: "$firstAborted" },
        escalated: { $sum: "$escalated" },
        visionOps: { $sum: "$vision" },
        latencies: { $push: "$latency" },
      },
    },
  ]).toArray();
  if (!row) return { ops: 0 };
  const lat = row.latencies.filter((n) => n > 0).sort((a, b) => a - b);
  return {
    ops: row.ops,
    avgInr: inr(row.usd / row.ops),
    avgRows: row.rows / row.ops,
    backupRate: row.withBackup / row.ops,
    backupWon: row.backupWon,
    backupLost: row.backupLost,
    escalated: row.escalated,
    visionOps: row.visionOps,
    latencyP50: pctl(lat, 50),
    latencyP90: pctl(lat, 90),
  };
}

// The saved contextDigest has no byte size, so the prompt size comes from
// the provider's own input token count on metered coach rows (snapshot +
// system prompt + history + question).
async function coachSnapshotSizes(db, since) {
  const [usage, messages] = await Promise.all([
    db.collection("aiusages").find(
      { feature: "coach", createdAt: { $gte: since }, costSource: "metered", inputTokens: { $gt: 0 } },
      { projection: { inputTokens: 1 } }
    ).toArray(),
    db.collection("coachmessages").find(
      { role: "assistant", createdAt: { $gte: since }, "contextDigest.tradeCount": { $gte: 0 } },
      { projection: { "contextDigest.tradeCount": 1 } }
    ).toArray(),
  ]);
  const input = usage.map((u) => u.inputTokens).sort((a, b) => a - b);
  const trades = messages.map((m) => m.contextDigest.tradeCount || 0).sort((a, b) => a - b);
  return {
    replies: input.length,
    inputP50: pctl(input, 50), inputP90: pctl(input, 90), inputMax: input[input.length - 1] || 0,
    over3k: input.length ? input.filter((n) => n > 3000).length / input.length : 0,
    tradesP50: pctl(trades, 50), tradesP90: pctl(trades, 90),
  };
}

async function tierIndex() {
  // Same rules the admin dashboard uses to decide a user's current plan.
  const { paidTierIndex } = require("../services/adminTierService");
  return paidTierIndex(new Date());
}

async function topUsers(db, since, tiers) {
  const rows = await db.collection("aiusages").aggregate([
    { $match: { createdAt: { $gte: since }, user: { $ne: null } } },
    { $addFields: { reportUsd: COST_USD } },
    { $group: { _id: { user: "$user", feature: "$feature" }, calls: { $sum: 1 }, usd: { $sum: "$reportUsd" } } },
    { $group: { _id: "$_id.user", calls: { $sum: "$calls" }, usd: { $sum: "$usd" }, features: { $push: { f: "$_id.feature", calls: "$calls", usd: "$usd" } } } },
    { $sort: { usd: -1 } },
    { $limit: 20 },
    { $lookup: { from: "users", localField: "_id", foreignField: "_id", as: "u", pipeline: [{ $project: { email: 1, role: 1 } }] } },
  ]).toArray();
  return rows.map((row) => {
    const top = row.features.sort((a, b) => b.usd - a.usd).slice(0, 2).map((f) => `${f.f} ×${f.calls}`).join(", ");
    return {
      user: maskEmail(row.u?.[0]?.email),
      role: row.u?.[0]?.role || "",
      plan: tiers.get(String(row._id))?.tier || "free",
      calls: row.calls,
      costInr: inr(row.usd),
      topFeatures: top,
    };
  });
}

// Calls per user per feature over the usage window, by current plan. Counts
// first attempts only, so a retry or hedge backup is not a second "use".
async function usageByPlan(db, since, tiers) {
  const rows = await db.collection("aiusages").aggregate([
    { $match: { createdAt: { $gte: since }, user: { $ne: null }, attempt: { $not: { $gt: 1 } }, feature: { $ne: "ocr_vision" } } },
    { $addFields: { reportUsd: COST_USD } },
    { $group: { _id: { user: "$user", feature: "$feature" }, calls: { $sum: 1 } } },
  ]).toArray();
  const costRows = await db.collection("aiusages").aggregate([
    { $match: { createdAt: { $gte: since }, user: { $ne: null } } },
    { $addFields: { reportUsd: COST_USD } },
    { $group: { _id: "$user", usd: { $sum: "$reportUsd" } } },
  ]).toArray();

  const planOf = (id) => tiers.get(String(id))?.tier || "free";
  const calls = {}; // plan -> feature -> [counts]
  for (const row of rows) {
    const plan = planOf(row._id.user);
    calls[plan] ??= {};
    (calls[plan][row._id.feature] ??= []).push(row.calls);
  }
  const cost = {}; // plan -> [inr per user]
  for (const row of costRows) (cost[planOf(row._id)] ??= []).push(inr(row.usd));

  const out = {};
  for (const plan of Object.keys({ ...calls, ...cost })) {
    const costs = (cost[plan] || []).sort((a, b) => a - b);
    out[plan] = {
      users: costs.length,
      costInr: { p50: pctl(costs, 50), p90: pctl(costs, 90), max: costs[costs.length - 1] || 0 },
      features: Object.fromEntries(Object.entries(calls[plan] || {}).map(([f, list]) => {
        const s = list.sort((a, b) => a - b);
        return [f, { users: s.length, p50: pctl(s, 50), p90: pctl(s, 90), max: s[s.length - 1] }];
      })),
    };
  }
  return out;
}

function toMarkdown(data) {
  const L = [];
  L.push(`# AI cost report`, "");
  L.push(`Generated ${data.generatedAt}. Per-call window: last ${DAYS} days. Usage window: last ${USAGE_DAYS} days.`);
  L.push(FLAT
    ? `What-if rates for every model: input $${RATE_IN}/1M, output + thinking $${RATE_OUT}/1M, cached input ${CACHED_SHARE * 100}% of input, $1 = ₹${FX}.`
    : `Each call at the real price of the model that served it (config/aiPricing.js), $1 = ₹${FX}.`);
  L.push(`"Stored ₹" is what the app recorded with config/aiPricing.js rates.`, "");

  L.push(`## Cost per call, by feature`, "");
  L.push(`| Feature | Calls | Users | Avg in | Avg out | Avg think | Avg cached | Max in | ₹/call | Stored ₹/call | Total ₹ | Fail | Est. rows | Models |`);
  L.push(`|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|`);
  for (const f of data.byFeature) {
    L.push(`| ${f.feature} | ${f.calls} | ${f.users} | ${r(f.inputTokens, 0)} | ${r(f.outputTokens, 0)} | ${r(f.thinkingTokens, 0)} | ${r(f.cachedTokens, 0)} | ${f.maxInputTokens} | ${r(f.inrPerCall, 3)} | ${r(f.storedInrPerCall, 3)} | ${r(f.totalInr)} | ${f.failures} | ${f.estimatedRows} | ${f.models.join(", ")} |`);
  }
  L.push("", `Total: ₹${r(data.totalInr)} at report rates (stored ₹${r(data.totalStoredInr)}).`);
  const unpriced = data.byFeature.filter((f) => f.unpricedRows > 0);
  if (unpriced.length) L.push(`Rows from before cost tracking, priced here from their tokens (per-action and per-user tables count them as ₹0): ${unpriced.map((f) => `${f.feature} ${f.unpricedRows}`).join(", ")}.`);
  L.push("");

  const u = data.uploads;
  L.push(`## Per user action`, "");
  L.push(`- Coach reply (incl. retries): ${data.coachOps.ops || 0} replies, ₹${r(data.coachOps.avgInr || 0, 3)} each, ${r(data.coachOps.avgRows || 0)} requests each.`);
  L.push(`- Upload (incl. backup, escalation, OCR): ${u.ops || 0} uploads, ₹${r(u.avgInr || 0, 3)} each, ${r(u.avgRows || 0)} rows each.`);
  L.push(`- Hedge backup sent on ${r((u.backupRate || 0) * 100, 1)}% of uploads (backup won ${u.backupWon || 0}, backup lost ${u.backupLost || 0}).`);
  L.push(`- Indian escalation: ${u.escalated || 0} of ${u.visionOps || 0} vision uploads (${r(u.visionOps ? (u.escalated / u.visionOps) * 100 : 0, 1)}%, Forex included in the base).`);
  L.push(`- Upload latency: p50 ${u.latencyP50 || 0} ms, p90 ${u.latencyP90 || 0} ms.`, "");

  const s = data.coachSnapshot;
  L.push(`## Coach prompt size (real)`, "");
  L.push(`${s.replies} metered coach calls. Input tokens p50 ${s.inputP50}, p90 ${s.inputP90}, max ${s.inputMax}. Over 3,000 tokens: ${r(s.over3k * 100, 1)}%. Trades in snapshot p50 ${s.tradesP50}, p90 ${s.tradesP90}.`, "");

  L.push(`## Top 20 users by AI cost (last ${DAYS} days)`, "");
  L.push(`| # | User | Plan | Calls | ₹ | Biggest features |`, `|---:|---|---|---:|---:|---|`);
  data.topUsers.forEach((t, i) => L.push(`| ${i + 1} | ${t.user}${t.role === "admin" ? " (admin)" : ""} | ${t.plan} | ${t.calls} | ${r(t.costInr)} | ${t.topFeatures} |`));
  L.push("");

  L.push(`## Usage per plan (last ${USAGE_DAYS} days, per user)`, "");
  for (const [plan, p] of Object.entries(data.usageByPlan)) {
    L.push(`### ${plan}: ${p.users} users, ₹ per user p50 ${r(p.costInr.p50)}, p90 ${r(p.costInr.p90)}, max ${r(p.costInr.max)}`, "");
    L.push(`| Feature | Users | p50 calls | p90 calls | Max calls |`, `|---|---:|---:|---:|---:|`);
    for (const [f, v] of Object.entries(p.features).sort((a, b) => b[1].p90 - a[1].p90)) {
      L.push(`| ${f} | ${v.users} | ${v.p50} | ${v.p90} | ${v.max} |`);
    }
    L.push("");
  }
  return L.join("\n");
}

async function main() {
  const uri = process.env.REPORT_MONGO_URI || appConfig.mongoUri;
  // Same fix as config/db.js: some networks refuse the SRV lookup for Atlas.
  const dnsServers = String(process.env.REPORT_DNS_SERVERS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (dnsServers.length) require("dns").setServers(dnsServers);
  await mongoose.connect(uri, { readPreference: "secondaryPreferred", serverSelectionTimeoutMS: 15_000 });
  const db = mongoose.connection.db;
  const now = Date.now();
  const since = new Date(now - DAYS * DAY_MS);
  const usageSince = new Date(now - USAGE_DAYS * DAY_MS);

  const tiers = await tierIndex();
  const [features, coachOps, uploads, coachSnapshot, top, usage] = await Promise.all([
    byFeature(db, since),
    perOperation(db, since, ["coach"]),
    perOperation(db, since, EXTRACTION),
    coachSnapshotSizes(db, since),
    topUsers(db, since, tiers),
    usageByPlan(db, usageSince, tiers),
  ]);

  const data = {
    generatedAt: new Date(now).toISOString(),
    database: mongoose.connection.name,
    rates: FLAT ? { inputPer1M: RATE_IN, outputPer1M: RATE_OUT, cachedShare: CACHED_SHARE, usdInr: FX } : { perModel: true, usdInr: FX },
    byFeature: features.map((f) => ({
      feature: f._id,
      calls: f.calls,
      users: f.users.filter(Boolean).length,
      inputTokens: f.inputTokens,
      outputTokens: f.outputTokens,
      thinkingTokens: f.thinkingTokens,
      cachedTokens: f.cachedTokens,
      maxInputTokens: f.maxInputTokens || 0,
      inrPerCall: inr(f.reportUsd / f.calls),
      storedInrPerCall: inr(f.storedUsd / f.calls),
      totalInr: inr(f.reportUsd),
      failures: f.failures,
      estimatedRows: f.estimatedRows,
      unpricedRows: f.unpricedRows || 0,
      models: f.models.filter(Boolean),
    })),
    coachOps,
    uploads,
    coachSnapshot,
    topUsers: top,
    usageByPlan: usage,
  };
  data.totalInr = data.byFeature.reduce((s, f) => s + f.totalInr, 0);
  data.totalStoredInr = data.byFeature.reduce((s, f) => s + f.storedInrPerCall * f.calls, 0);

  const dir = path.resolve(__dirname, "../bench-data/cost");
  fs.mkdirSync(dir, { recursive: true });
  const stamp = data.generatedAt.replace(/[:.]/g, "-");
  const md = toMarkdown(data);
  fs.writeFileSync(path.join(dir, `report-${stamp}.json`), JSON.stringify(data, null, 2));
  fs.writeFileSync(path.join(dir, `report-${stamp}.md`), md);
  console.log(md);
  console.log(`\nSaved: ${path.join(dir, `report-${stamp}.md`)}`);
}

main()
  .catch((error) => {
    console.error("AI cost report failed:", error.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
