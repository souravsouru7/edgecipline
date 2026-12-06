"use strict";

// AI Loss Debrief (build-plan job 24, Pro and up). Two lines after a losing
// trade: why it happened and what to do next.
//
//   - made once per trade and saved on it (reopening costs nothing)
//   - one Gemini call through guardedCall (feature "loss_debrief"), so cost
//     tracking and the outage circuit are the existing ones
//   - daily + monthly caps per tier (config/entitlements.js limits.lossDebrief),
//     taken atomically BEFORE the call and given back if the AI fails
//   - a short lock per trade so the after-save run and the user opening the
//     trade at the same moment never pay twice
//   - the fallback (no AI) is shown but not saved, so the AI tries again later

const { GoogleGenerativeAI } = require("@google/generative-ai");
const ApiError = require("../utils/ApiError");
const { appConfig } = require("../config");
const { getEntitlements, hasFeatureLevel, requiredTierFor } = require("./entitlementService");
const usageCounter = require("./usageCounterService");
const { guardedCall } = require("../utils/geminiCircuit");
const { applyFeatureThinking, maxOutputFor, modelFor } = require("../utils/geminiConfig");
const { buildContext, buildFacts, buildPrompt, fallbackDebrief, parseDebrief } = require("../utils/lossDebrief");
const { logger } = require("../utils/logger");

const DAY_MS = 24 * 60 * 60 * 1000;
const LOCK_MS = 60 * 1000;
const CONTEXT_TRADES = 60;
const MAX_AFTER_SAVE = 5;

function tradeModelFor(market) {
  return market === "Indian_Market" ? require("../models/IndianTrade") : require("../models/Trade");
}

function keysFor(now) {
  const day = now.toISOString().slice(0, 10);
  const month = now.toISOString().slice(0, 7);
  const monthStart = new Date(`${month}-01T00:00:00.000Z`);
  const nextMonth = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 1));
  return {
    dayKey: `loss_debrief:day:${day}`,
    monthKey: `loss_debrief:month:${month}`,
    dayExpires: new Date(new Date(`${day}T00:00:00.000Z`).getTime() + 2 * DAY_MS),
    monthExpires: new Date(nextMonth.getTime() + DAY_MS),
  };
}

async function reserve(user, now) {
  const limits = getEntitlements(user).limits.lossDebrief;
  if (!limits) return null;
  const k = keysFor(now);
  const day = await usageCounter.tryIncrement(user._id, k.dayKey, limits.daily, k.dayExpires);
  if (!day.ok) return null;
  const month = await usageCounter.tryIncrement(user._id, k.monthKey, limits.monthly, k.monthExpires);
  if (!month.ok) {
    await usageCounter.decrement(user._id, k.dayKey);
    return null;
  }
  return k;
}

async function release(userId, k) {
  if (!k) return;
  await usageCounter.decrement(userId, k.dayKey).catch(() => {});
  await usageCounter.decrement(userId, k.monthKey).catch(() => {});
}

async function loadEarlier(Model, trade, market) {
  const at = trade.effectiveTradeDate || trade.tradeDate || trade.createdAt || new Date();
  const filter = {
    user: trade.user,
    deletedAt: null,
    _id: { $ne: trade._id },
    profit: { $ne: null },
    effectiveTradeDate: { $lte: at },
  };
  if (market !== "Indian_Market") filter.marketType = "Forex";
  const rows = await Model.find(filter)
    .sort({ effectiveTradeDate: -1, _id: -1 })
    .limit(CONTEXT_TRADES)
    .select({ profit: 1, effectiveTradeDate: 1, tradeDate: 1 })
    .lean();
  return rows.reverse();
}

async function callGemini({ prompt, userId }) {
  if (!appConfig.ai.geminiApiKey) return null;
  const modelName = modelFor("loss_debrief");
  const genAI = new GoogleGenerativeAI(appConfig.ai.geminiApiKey);
  const model = genAI.getGenerativeModel({ model: modelName });
  const result = await guardedCall({
    feature: "loss_debrief",
    userId,
    model: modelName,
    call: () => model.generateContent({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: applyFeatureThinking("loss_debrief", modelName, { temperature: 0.3, maxOutputTokens: maxOutputFor("loss_debrief", 300), responseMimeType: "application/json" }, "off"),
    }),
  });
  const cand = result?.response?.candidates?.[0];
  const text = cand?.content?.parts ? cand.content.parts.map((p) => p.text || "").join("") : result?.response?.text?.() || "";
  const parsed = parseDebrief(text);
  return parsed ? { ...parsed, model: modelName } : null;
}

/**
 * The debrief for one of the user's trades.
 * @returns {{status: "ready"|"none"|"locked"|"limit"|"pending", why?, next?, fallback?, upgradeTier?}}
 */
async function ensureDebrief({ user, market, tradeId, now = new Date() }) {
  const Model = tradeModelFor(market);
  const trade = await Model.findOne({ _id: tradeId, user: user._id, deletedAt: null }).lean();
  if (!trade) throw new ApiError(404, "Trade not found", "TRADE_NOT_FOUND", null, true);
  if (!(Number(trade.profit) < 0)) return { status: "none" };
  if (!hasFeatureLevel(user, "lossDebrief", true)) {
    return { status: "locked", upgradeTier: requiredTierFor("lossDebrief", true) };
  }
  if (trade.lossDebrief?.why) {
    return { status: "ready", why: trade.lossDebrief.why, next: trade.lossDebrief.next, fallback: false };
  }

  const lockKey = `loss_debrief:lock:${trade._id}`;
  const lock = await usageCounter.tryLock(user._id, lockKey, LOCK_MS);
  if (!lock) return { status: "pending" };
  try {
    // Someone may have finished it while we waited for the lock.
    const fresh = await Model.findById(trade._id).select("lossDebrief").lean();
    if (fresh?.lossDebrief?.why) return { status: "ready", why: fresh.lossDebrief.why, next: fresh.lossDebrief.next, fallback: false };

    const earlier = await loadEarlier(Model, trade, market);
    const facts = buildFacts(trade, market);
    const context = buildContext(trade, earlier);

    const slot = await reserve(user, now);
    if (!slot) return { status: "limit", ...fallbackDebrief(facts, context), fallback: true };

    let ai = null;
    try {
      ai = await callGemini({ prompt: buildPrompt(facts, context), userId: user._id });
    } catch (error) {
      logger.warn("LOSS_DEBRIEF_AI_FAILED", { tradeId: String(trade._id), error: error?.message });
    }
    if (!ai) {
      await release(user._id, slot);
      return { status: "ready", ...fallbackDebrief(facts, context), fallback: true };
    }

    const lossDebrief = { why: ai.why, next: ai.next, model: ai.model, createdAt: now };
    await Model.updateOne({ _id: trade._id, user: user._id }, { $set: { lossDebrief } });
    return { status: "ready", why: ai.why, next: ai.next, fallback: false };
  } finally {
    await usageCounter.unlock(user._id, lockKey, lock).catch(() => {});
  }
}

/**
 * After a save (runs after the response): debrief each new losing trade,
 * one at a time, at most MAX_AFTER_SAVE. Never throws.
 */
async function debriefSavedTrades({ user, market, trades }) {
  try {
    if (!user?._id || !Array.isArray(trades) || !hasFeatureLevel(user, "lossDebrief", true)) return 0;
    const losers = trades.filter((t) => t?._id && Number(t.profit) < 0).slice(0, MAX_AFTER_SAVE);
    let made = 0;
    for (const t of losers) {
      const out = await ensureDebrief({ user, market, tradeId: t._id }).catch((error) => {
        logger.warn("LOSS_DEBRIEF_AFTER_SAVE_FAILED", { error: error?.message });
        return null;
      });
      if (out?.status === "ready" && !out.fallback) made += 1;
      if (out?.status === "limit") break;
    }
    return made;
  } catch (error) {
    logger.warn("LOSS_DEBRIEF_AFTER_SAVE_FAILED", { error: error?.message });
    return 0;
  }
}

module.exports = { debriefSavedTrades, ensureDebrief, keysFor };
