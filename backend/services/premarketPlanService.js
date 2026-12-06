"use strict";

// AI Pre-market Plan (build-plan job 25, Pro and up).
//
// The numbers come from code (utils/premarketStats): the trader's danger time
// window, weekday, trade count or instrument over the last 60 days. The AI
// only writes three short plan lines around them, and any line carrying a
// number that is not in the facts is dropped. One AI plan per user, market
// and local day (unique row = the cost cap); a fallback (no AI) is shown but
// not saved, so the AI tries again on the next visit.

const { GoogleGenerativeAI } = require("@google/generative-ai");
const ApiError = require("../utils/ApiError");
const { appConfig } = require("../config");
const { PREMARKET_PLAN } = require("../config/entitlements");
const { hasFeatureLevel, requiredTierFor } = require("./entitlementService");
const usageCounter = require("./usageCounterService");
const PremarketPlan = require("../models/PremarketPlan");
const { guardedCall } = require("../utils/geminiCircuit");
const { applyFeatureThinking, maxOutputFor, modelFor } = require("../utils/geminiConfig");
const { getLocalDateKey, getUserNotificationTimezone } = require("../utils/timezone");
const { computePremarketStats, factsFor, fallbackBullets, numbersAreFromFacts } = require("../utils/premarketStats");
const { logger } = require("../utils/logger");

const DAY_MS = 24 * 60 * 60 * 1000;
const LOCK_MS = 60 * 1000;
const MAX_BULLET = 110;
const CURRENCY = Object.freeze({ Forex: "$", Indian_Market: "₹" });
const MARKETS = Object.freeze(["Forex", "Indian_Market"]);

function resolveMarket(value) {
  const market = String(value || "Forex");
  if (!MARKETS.includes(market)) throw new ApiError(400, "market must be Forex or Indian_Market", "INVALID_MARKET", null, true);
  return market;
}

async function loadTrades(userId, market, now) {
  const Model = market === "Indian_Market" ? require("../models/IndianTrade") : require("../models/Trade");
  const filter = {
    user: userId,
    deletedAt: null,
    profit: { $ne: null },
    effectiveTradeDate: { $gte: new Date(now.getTime() - PREMARKET_PLAN.lookbackDays * DAY_MS), $lte: now },
  };
  if (market !== "Indian_Market") filter.marketType = "Forex";
  return Model.find(filter)
    .select({ profit: 1, effectiveTradeDate: 1, tradeDate: 1, pair: 1, stockSymbol: 1 })
    .sort({ effectiveTradeDate: 1 })
    .limit(2000)
    .lean()
    .then((rows) => rows.map((r) => ({ profit: r.profit, at: r.tradeDate || r.effectiveTradeDate, pair: r.pair || r.stockSymbol })));
}

function clip(text) {
  const clean = String(text || "").replace(/\s+/g, " ").replace(/^[-•*\d.)\s"']+/, "").replace(/["']+$/, "").trim();
  return clean.length <= MAX_BULLET ? clean : `${clean.slice(0, MAX_BULLET - 1).trim()}…`;
}

function buildPrompt(headline, facts) {
  return `You are a calm trading coach writing a trader's plan for TODAY, before the market opens.
Headline (already shown to the trader, do not repeat it): ${headline}

Facts from the trader's own last ${PREMARKET_PLAN.lookbackDays} days (JSON):
${JSON.stringify(facts)}

Write exactly 3 short plan lines for today:
- Each at most ${MAX_BULLET} characters, plain sentence, starts with an action verb, no emojis.
- Use ONLY numbers that appear in the facts. Never invent numbers or history.
- Turn the facts into concrete rules for today (when to stop, what to skip, how much size).
- No market predictions, no buy/sell signals, nothing about specific price levels.

Return ONLY valid JSON: {"bullets": [string, string, string]}`;
}

function parseBullets(text) {
  const cleaned = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  let parsed = null;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const m = cleaned.match(/\{[\s\S]*\}/);
    if (m) {
      try { parsed = JSON.parse(m[0]); } catch { parsed = null; }
    }
  }
  return Array.isArray(parsed?.bullets) ? parsed.bullets.map(clip).filter(Boolean) : [];
}

async function callGemini(prompt, userId) {
  if (!appConfig.ai.geminiApiKey) return null;
  const modelName = modelFor("premarket_plan");
  const model = new GoogleGenerativeAI(appConfig.ai.geminiApiKey).getGenerativeModel({ model: modelName });
  const result = await guardedCall({
    feature: "premarket_plan",
    userId,
    model: modelName,
    call: () => model.generateContent({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: applyFeatureThinking("premarket_plan", modelName, { temperature: 0.4, maxOutputTokens: maxOutputFor("premarket_plan", 400), responseMimeType: "application/json" }, "off"),
    }),
  });
  const cand = result?.response?.candidates?.[0];
  const text = cand?.content?.parts ? cand.content.parts.map((p) => p.text || "").join("") : result?.response?.text?.() || "";
  return { bullets: parseBullets(text), model: modelName };
}

const shape = (plan, extra = {}) => ({
  status: "ready",
  market: plan.market,
  dateKey: plan.dateKey,
  headline: plan.headline,
  bullets: plan.bullets,
  tradesRead: plan.tradesRead,
  ...extra,
});

/**
 * Today's plan for the user and market.
 * @returns {{ status: "ready"|"locked"|"not_enough"|"pending", ... }}
 */
async function getTodayPlan({ user, market: rawMarket, now = new Date() }) {
  const market = resolveMarket(rawMarket);
  if (!hasFeatureLevel(user, "premarketPlan", true)) {
    return { status: "locked", upgradeTier: requiredTierFor("premarketPlan", true) };
  }
  const timezone = getUserNotificationTimezone(user);
  const dateKey = getLocalDateKey(now, timezone);

  const saved = await PremarketPlan.findOne({ user: user._id, market, dateKey }).lean();
  if (saved) return shape(saved, { fallback: false });

  const currency = CURRENCY[market];
  const stats = computePremarketStats(await loadTrades(user._id, market, now), { timezone, now, rules: PREMARKET_PLAN, currency });
  if (!stats.enough) return { status: "not_enough", tradesNeeded: stats.tradesNeeded, tradesRead: stats.tradesRead, market };
  if (!stats.headline) return { status: "no_pattern", tradesRead: stats.tradesRead, market };

  const fallback = { market, dateKey, headline: stats.headline, bullets: fallbackBullets(stats.patterns), tradesRead: stats.tradesRead };
  const lockKey = `premarket_plan:lock:${market}:${dateKey}`;
  const lock = await usageCounter.tryLock(user._id, lockKey, LOCK_MS);
  if (!lock) return shape(fallback, { fallback: true });
  try {
    const again = await PremarketPlan.findOne({ user: user._id, market, dateKey }).lean();
    if (again) return shape(again, { fallback: false });

    const { facts, allowed } = factsFor(stats.patterns, currency);
    let ai = null;
    try {
      ai = await callGemini(buildPrompt(stats.headline, facts), user._id);
    } catch (error) {
      logger.warn("PREMARKET_PLAN_AI_FAILED", { error: error?.message });
    }
    const checked = (ai?.bullets || []).filter((b) => numbersAreFromFacts(b, allowed)).slice(0, 3);
    if (checked.length < 2) return shape(fallback, { fallback: true });

    const plan = {
      user: user._id,
      market,
      dateKey,
      headline: stats.headline,
      bullets: checked,
      patterns: stats.patterns.map(({ score, ...p }) => p),
      tradesRead: stats.tradesRead,
      model: ai.model,
      expiresAt: new Date(now.getTime() + PremarketPlan.RETENTION_DAYS * DAY_MS),
    };
    try {
      await PremarketPlan.create(plan);
    } catch (error) {
      if (error?.code !== 11000) throw error; // another request saved today's plan first
      const winner = await PremarketPlan.findOne({ user: user._id, market, dateKey }).lean();
      if (winner) return shape(winner, { fallback: false });
    }
    return shape(plan, { fallback: false });
  } finally {
    await usageCounter.unlock(user._id, lockKey, lock).catch(() => {});
  }
}

module.exports = { getTodayPlan, parseBullets };
