"use strict";

// Elite Monthly Review (Phase 3, T12).
//
//   generateMonthlyReview  POST — Elite only. Builds the deterministic snapshot
//                          and writes ONE AI summary per month (same model and
//                          thinking budget as the weekly report). Once a month
//                          has a successful AI summary it is returned as is —
//                          no further model calls. A fallback / insufficient-data
//                          summary may be retried (bounded attempts).
//   getMonthlyReview       GET — a stored review is readable by its owner at any
//                          tier (kept as generated after a downgrade); a month
//                          with no review needs Elite.
//   listMonthlyReviews     GET without month — the owner's history.

const { GoogleGenerativeAI } = require("@google/generative-ai");
const MonthlyReview = require("../models/MonthlyReview");
const DailyReflection = require("../models/DailyReflection");
const MissionAssignment = require("../models/MissionAssignment");
const ApiError = require("../utils/ApiError");
const { appConfig } = require("../config");
const { logger } = require("../utils/logger");
const { guardedCall } = require("../utils/geminiCircuit");
const { applyFeatureThinking, maxOutputFor, modelFor, thinkingFor } = require("../utils/geminiConfig");
const { withTimeout } = require("../utils/withTimeout");
const { getTradeCacheVersion } = require("../utils/cacheUtils");
const { loadTrades } = require("./analyticsSnapshotService");
const usageCounterService = require("./usageCounterService");
const { assertFeatureLevel, getUserTier, hasFeatureLevel } = require("./entitlementService");
const { containsProhibitedFinancialAdvice } = require("./geminiService");
const { monthRange } = require("../utils/reportQuery");
const {
  MONTHLY_PROMPT_VERSION,
  MONTHLY_REVIEW_VERSION,
  buildFallbackSummary,
  buildMonthlySnapshot,
} = require("../utils/monthlyReview");

// Same model / thinking configuration as the weekly report: one quality bar.
const MODEL_FEATURE = "weekly_report";
const AI_TIMEOUT_MS = 75 * 1000;
const GENERATION_LEASE_MS = 2 * 60 * 1000;
// Model calls per user, market and UTC day for monthly reviews. Provider
// failures are refunded; only answered (paid) calls count.
const MAX_AI_ATTEMPTS_PER_DAY = 3;

function prevMonthKey(month) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
}

async function loadMonthData(userId, marketType, month) {
  const range = monthRange(month);
  const prev = monthRange(prevMonthKey(month));
  const startDay = month + "-01";
  const endDay = range.end.toISOString().slice(0, 10);
  const [trades, previousTrades, reflections, missions] = await Promise.all([
    loadTrades({ userId, market: marketType, dateRange: { from: range.start, to: new Date(range.end.getTime() - 1) } }),
    loadTrades({ userId, market: marketType, dateRange: { from: prev.start, to: new Date(prev.end.getTime() - 1) } }),
    // Reflections and missions are per user (not per market) by design.
    DailyReflection.find({ user: userId, day: { $gte: startDay, $lt: endDay } })
      .select({ day: 1, followedPlan: 1, mood: 1, skipped: 1 }).lean(),
    MissionAssignment.find({ user: userId, status: "completed", completedAt: { $gte: range.start, $lt: range.end } })
      .select({ "missionSnapshot.name": 1, completedAt: 1 }).lean(),
  ]);
  return {
    range: { from: range.start.toISOString(), to: range.end.toISOString() },
    trades,
    previousTrades,
    reflections,
    missions,
  };
}

// ── AI summary ───────────────────────────────────────────────────────────────

function buildPrompt(snapshot) {
  return `You are a senior trading performance coach writing a trader's monthly review.

STRICT DATA RULES:
1. Use ONLY the numbers and facts in the Snapshot JSON. Never invent trades, statistics or patterns.
2. Every evidence field must quote at least one exact number from the snapshot.
3. No buy/sell signals, price predictions, price targets or financial advice.
4. Discipline and process over profit. Be specific, calm and direct.
5. Money amounts are in ${snapshot?.marketType === "Indian_Market" ? "rupees: write them like −₹14,130" : "dollars: write them like −$1,413"}, with commas and no decimals. Say "P&L", never "net PnL".

Write:
- headline: one sentence summing up the month.
- narrative: 2–3 short paragraphs covering performance vs the previous month, execution quality (risk:reward, stop and target adherence, cost drag) and psychology (leaks, plan adherence).
- wins: up to 3 things that went well, each grounded in the data.
- focusAreas: up to 3 objects {"title", "evidence", "action"} — start from snapshot.recommendations when present.
- nextMonthPlan: exactly 3 measurable process goals for next month.

Return ONLY valid JSON:
{"headline": string, "narrative": string, "wins": [string], "focusAreas": [{"title": string, "evidence": string, "action": string}], "nextMonthPlan": [string]}

Snapshot JSON:
${JSON.stringify(snapshot)}`;
}

function parseJson(text) {
  const cleaned = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
}

function normalizeSummary(raw) {
  if (!raw || typeof raw !== "object") return null;
  const strings = (list, n) => (Array.isArray(list) ? list.filter((x) => typeof x === "string" && x.trim()).slice(0, n) : []);
  const summary = {
    headline: typeof raw.headline === "string" ? raw.headline.trim().slice(0, 300) : "",
    narrative: typeof raw.narrative === "string" ? raw.narrative.trim().slice(0, 4000) : "",
    wins: strings(raw.wins, 3),
    focusAreas: (Array.isArray(raw.focusAreas) ? raw.focusAreas : [])
      .filter((f) => f && typeof f === "object" && typeof f.title === "string")
      .slice(0, 3)
      .map((f) => ({ title: f.title, evidence: String(f.evidence || ""), action: String(f.action || "") })),
    nextMonthPlan: strings(raw.nextMonthPlan, 3),
  };
  if (!summary.headline || !summary.narrative) return null;
  return summary;
}

function summaryHasProhibitedAdvice(summary) {
  const texts = [
    summary.headline, summary.narrative, ...summary.wins, ...summary.nextMonthPlan,
    ...summary.focusAreas.flatMap((f) => [f.title, f.evidence, f.action]),
  ];
  return texts.some((t) => containsProhibitedFinancialAdvice(t));
}

// Returns { summary, model, ok } — ok:false means a usable AI summary was not
// produced (the caller falls back). `errored` marks provider failures (refund).
async function generateAiSummary({ snapshot, userId }) {
  if (!appConfig.ai.geminiApiKey) return { ok: false, errored: true, model: "unavailable" };
  const modelName = modelFor(MODEL_FEATURE);
  try {
    const genAI = new GoogleGenerativeAI(appConfig.ai.geminiApiKey);
    const model = genAI.getGenerativeModel({ model: modelName }, { timeout: AI_TIMEOUT_MS });
    const result = await withTimeout(guardedCall({
      feature: "monthly_review",
      userId,
      model: modelName,
      call: () => model.generateContent({
        contents: [{ role: "user", parts: [{ text: buildPrompt(snapshot) }] }],
        // Own setting (GEMINI_THINKING_MONTHLY_REVIEW); unset = the weekly
        // report's, as before.
        generationConfig: applyFeatureThinking("monthly_review", modelName, {
          temperature: 0.2,
          maxOutputTokens: maxOutputFor("monthly_review", 4096),
          responseMimeType: "application/json",
        }, thinkingFor(MODEL_FEATURE)),
      }),
    }), "monthlyReviewAi", AI_TIMEOUT_MS + 5000);

    const cand = result?.response?.candidates?.[0];
    const text = cand?.content?.parts ? cand.content.parts.map((p) => p.text || "").join("") : (result?.response?.text?.() || "");
    const summary = normalizeSummary(parseJson(text));
    if (!summary) {
      logger.warn("[MonthlyReview] AI summary unusable; using fallback", { model: modelName, length: String(text || "").length });
      return { ok: false, model: `${modelName}-fallback` };
    }
    if (summaryHasProhibitedAdvice(summary)) {
      logger.warn("[MonthlyReview] AI summary contained prohibited advice; using fallback", { model: modelName });
      return { ok: false, model: `${modelName}-blocked` };
    }
    return { ok: true, summary, model: modelName };
  } catch (error) {
    logger.warn("[MonthlyReview] AI summary failed; using fallback", { error: error?.message });
    return { ok: false, errored: true, model: "unavailable" };
  }
}

// ── Public API ───────────────────────────────────────────────────────────────

function present(doc, { currentVersion = null } = {}) {
  if (!doc) return null;
  const { __v, ...rest } = doc;
  return {
    ...rest,
    // Trades for that month were added / edited after the review was written.
    stale: currentVersion !== null && Boolean(doc.dataVersion) && String(doc.dataVersion) !== String(currentVersion),
  };
}

async function reserveAttempt(userId, marketType) {
  const key = `monthly-ai:${marketType}:${new Date().toISOString().slice(0, 10)}`;
  const expiresAt = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
  const { ok } = await usageCounterService.tryIncrement(userId, key, MAX_AI_ATTEMPTS_PER_DAY, expiresAt);
  return ok ? key : null;
}

async function generateMonthlyReview({ user, marketType, month }) {
  assertFeatureLevel(user, "monthlyReview", true);
  const userId = user._id;
  const leaseKey = `monthly-review:${marketType}:${month}`;
  const lease = await usageCounterService.tryLock(userId, leaseKey, GENERATION_LEASE_MS);
  if (!lease) {
    throw new ApiError(409, "Your monthly review is already being generated.", "GENERATION_IN_PROGRESS");
  }
  try {
    const existing = await MonthlyReview.findOne({ user: userId, marketType, month }).lean();
    const currentVersion = String(await getTradeCacheVersion(userId));
    // One AI summary per month: a month that has one is never regenerated.
    if (existing?.summarySource === "ai") return { review: present(existing, { currentVersion }), generated: false };

    const data = await loadMonthData(userId, marketType, month);
    const snapshot = buildMonthlySnapshot({ month, marketType, ...data });

    let summary = buildFallbackSummary(snapshot);
    let summarySource = snapshot.sufficientData ? "fallback" : "insufficient_data";
    let aiModel = "";
    let aiGeneratedAt = null;

    if (snapshot.sufficientData) {
      // An unchanged fallback is not retried within the same data version
      // unless an attempt is available; attempts are capped per day.
      const attemptKey = await reserveAttempt(userId, marketType);
      if (attemptKey) {
        const ai = await generateAiSummary({ snapshot, userId });
        if (ai.errored) await usageCounterService.decrement(userId, attemptKey).catch(() => {});
        aiModel = ai.model || "";
        if (ai.ok) {
          summary = ai.summary;
          summarySource = "ai";
          aiGeneratedAt = new Date();
        }
      } else {
        aiModel = "attempt-cap";
      }
    }

    const range = monthRange(month);
    const saved = await MonthlyReview.findOneAndUpdate(
      // Never overwrite a successful AI summary (it can only appear here if a
      // lease expired mid-generation; the filter makes that write a no-op).
      { user: userId, marketType, month, summarySource: { $ne: "ai" } },
      {
        $set: {
          periodStart: range.start,
          periodEnd: range.end,
          snapshot,
          summary,
          summarySource,
          aiModel,
          aiGeneratedAt,
          tier: getUserTier(user),
          reportVersion: MONTHLY_REVIEW_VERSION,
          promptVersion: MONTHLY_PROMPT_VERSION,
          dataVersion: currentVersion,
        },
        $setOnInsert: { user: userId, marketType, month },
      },
      { upsert: true, returnDocument: "after" }
    ).lean().catch(async (error) => {
      if (error?.code === 11000) return MonthlyReview.findOne({ user: userId, marketType, month }).lean();
      throw error;
    });
    return { review: present(saved, { currentVersion }), generated: true };
  } finally {
    await usageCounterService.unlock(userId, leaseKey, lease).catch(() => {});
  }
}

async function getMonthlyReview({ user, marketType, month }) {
  const doc = await MonthlyReview.findOne({ user: user._id, marketType, month }).lean();
  if (doc) {
    const currentVersion = String(await getTradeCacheVersion(user._id));
    return present(doc, { currentVersion });
  }
  // No stored review: generating one is Elite-only.
  if (!hasFeatureLevel(user, "monthlyReview", true)) assertFeatureLevel(user, "monthlyReview", true);
  throw new ApiError(404, "No monthly review for this month yet. Generate it first.", "MONTHLY_REVIEW_NOT_FOUND", { month, marketType });
}

async function listMonthlyReviews({ user, marketType, limit = 12 }) {
  const items = await MonthlyReview.find({ user: user._id, marketType })
    .sort({ month: -1 })
    .limit(Math.min(Math.max(Number(limit) || 12, 1), 36))
    .select({ month: 1, marketType: 1, summarySource: 1, "summary.headline": 1, "snapshot.performance": 1, "snapshot.sample": 1, tier: 1, reportVersion: 1, createdAt: 1, updatedAt: 1 })
    .lean();
  return { items, eligible: hasFeatureLevel(user, "monthlyReview", true) };
}

module.exports = {
  MAX_AI_ATTEMPTS_PER_DAY,
  generateMonthlyReview,
  getMonthlyReview,
  listMonthlyReviews,
  _internals: { buildPrompt, normalizeSummary, generateAiSummary, loadMonthData },
};
