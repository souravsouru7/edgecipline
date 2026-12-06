"use strict";

// Upgrade prompts at the pain moment (Strategy PDF Section 5 #3, Section 6).
// No AI. Rules live in config/entitlements.js (UPGRADE_PROMPTS).
//
//   forSavedTrades   after a trade save: "This cost ₹2,300. Pro shows how to
//                    stop it." (revenge) or a big-loss prompt. Returns one
//                    prompt or null, capped per kind per day, and never
//                    throws — a prompt must never break or slow a save path.
//   coachUpgradeFor  when the AI Coach limit is hit: the next tier with a
//                    higher limit.

const mongoose = require("mongoose");
const { ENTITLEMENT_MATRIX, UPGRADE_PROMPTS } = require("../config/entitlements");
const { TIER_LABELS, tierRank } = require("../constants/plans");
const { getUserTier, hasFeatureLevel, requiredTierFor } = require("./entitlementService");
const usageCounterService = require("./usageCounterService");
const { logger } = require("../utils/logger");

const CURRENCY = Object.freeze({ Forex: "$", Indian_Market: "₹" });
const DAY_MS = 24 * 60 * 60 * 1000;

function money(amount, currency) {
  const v = Math.round(Math.abs(Number(amount) || 0));
  return `${currency}${v.toLocaleString(currency === "₹" ? "en-IN" : "en-US")}`;
}

function isRevenge(trade) {
  const tags = Array.isArray(trade?.emotionalTags) ? trade.emotionalTags : [];
  return tags.some((t) => String(t).toLowerCase() === "revenge") || /revenge/i.test(String(trade?.mistakeTag || ""));
}

function isLoss(trade) {
  return Number.isFinite(Number(trade?.profit)) && Number(trade.profit) < 0;
}

/**
 * Pure: which prompt (if any) these saved trades earn.
 * @param {object} p
 * @param {Array}  p.trades        the trades just saved
 * @param {Array<number>} p.recentLosses  the user's earlier losses (negative numbers)
 * @param {string} p.currency
 * @param {string} p.upgradeTier
 */
function pickPrompt({ trades = [], recentLosses = [], currency = "$", upgradeTier = "pro" }) {
  const losses = (trades || []).filter(isLoss);
  if (!losses.length) return null;
  const tierLabel = TIER_LABELS[upgradeTier] || "Pro";

  const revenge = losses.filter(isRevenge);
  if (revenge.length) {
    const cost = revenge.reduce((s, t) => s + Number(t.profit), 0);
    return {
      kind: "revenge",
      upgradeTier,
      amount: Math.round(Math.abs(cost)),
      currency,
      title: `This cost ${money(cost, currency)}.`,
      text: `${tierLabel} shows how to stop it.`,
      cta: `See ${tierLabel}`,
    };
  }

  const history = (recentLosses || []).filter((p) => Number.isFinite(p) && p < 0);
  if (history.length < UPGRADE_PROMPTS.bigLossMinHistory) return null;
  const avgLoss = Math.abs(history.reduce((s, p) => s + p, 0) / history.length);
  const worst = losses.reduce((a, t) => (Number(t.profit) < Number(a.profit) ? t : a));
  const multiple = Math.abs(Number(worst.profit)) / avgLoss;
  if (!(avgLoss > 0) || multiple < UPGRADE_PROMPTS.bigLossMultiple) return null;
  return {
    kind: "big_loss",
    upgradeTier,
    amount: Math.round(Math.abs(Number(worst.profit))),
    multiple: Math.round(multiple * 10) / 10,
    currency,
    title: `Big loss: ${money(worst.profit, currency)} — about ${Math.round(multiple)}× your usual loss.`,
    text: `${tierLabel} shows which habits cause your biggest losses.`,
    cta: `See ${tierLabel}`,
  };
}

/**
 * Pure: a prompt from the user's own Leak Scan, for a loss saved when there
 * is no revenge / big-loss prompt (users with only a few trades never have
 * the history for one). Only a scan in the same market that found a cost.
 */
function pickLeakScanPrompt({ scan, market, upgradeTier = "pro" }) {
  if (!scan || scan.marketType !== market) return null;
  const cost = Number(scan.result?.totalCost);
  if (!(cost > 0)) return null;
  const tierLabel = TIER_LABELS[upgradeTier] || "Pro";
  const currency = scan.currency === "INR" ? "₹" : "$";
  return {
    kind: "leak_scan",
    upgradeTier,
    amount: Math.round(cost),
    currency,
    title: `Your Leak Scan found ${money(cost, currency)} in leaks.`,
    text: `${tierLabel}'s Tilt Guard warns you before the next one.`,
    cta: `See ${tierLabel}`,
  };
}

async function loadLeakScan({ userId, market, now }) {
  const LeakScan = require("../models/LeakScan");
  return LeakScan.findOne({ user: userId, marketType: market, expiresAt: { $gt: now } })
    .sort({ createdAt: -1 })
    .select({ marketType: 1, currency: 1, "result.totalCost": 1 })
    .lean();
}

function shouldPrompt(user) {
  return !hasFeatureLevel(user, UPGRADE_PROMPTS.targetFeature, true);
}

async function loadRecentLosses({ userId, market, excludeIds }) {
  const Model = market === "Indian_Market"
    ? require("../models/IndianTrade")
    : require("../models/Trade");
  const filter = {
    user: userId,
    deletedAt: null,
    profit: { $lt: 0 },
    _id: { $nin: excludeIds },
  };
  if (market !== "Indian_Market") filter.marketType = "Forex";
  const rows = await Model.find(filter)
    .sort({ effectiveTradeDate: -1, _id: -1 })
    .limit(UPGRADE_PROMPTS.bigLossLookback)
    .select({ profit: 1 })
    .lean();
  return rows.map((r) => Number(r.profit));
}

async function forSavedTrades({ user, market, trades, now = new Date() }) {
  try {
    if (!user?._id || !Array.isArray(trades) || !trades.length) return null;
    if (!shouldPrompt(user)) return null;
    if (!trades.some(isLoss)) return null;

    const upgradeTier = requiredTierFor(UPGRADE_PROMPTS.targetFeature, true);
    const currency = CURRENCY[market] || "$";
    const savedIds = trades.map((t) => t._id).filter(Boolean).map((id) => new mongoose.Types.ObjectId(String(id)));

    // Revenge needs no history; only load it when a big-loss check is needed.
    let prompt = pickPrompt({ trades, recentLosses: [], currency, upgradeTier });
    if (!prompt) {
      const recentLosses = await loadRecentLosses({ userId: user._id, market, excludeIds: savedIds });
      prompt = pickPrompt({ trades, recentLosses, currency, upgradeTier });
    }
    if (!prompt) {
      const scan = await loadLeakScan({ userId: user._id, market, now });
      prompt = pickLeakScanPrompt({ scan, market, upgradeTier: requiredTierFor("tiltGuard", true) });
    }
    if (!prompt) return null;

    const day = now.toISOString().slice(0, 10);
    const { ok } = await usageCounterService.tryIncrement(
      user._id,
      `upgrade_prompt:${prompt.kind}:${day}`,
      UPGRADE_PROMPTS.perKindPerDay,
      new Date(now.getTime() + 2 * DAY_MS)
    );
    return ok ? prompt : null;
  } catch (error) {
    logger.warn("[upgradePrompt] skipped", { error: error?.message });
    return null;
  }
}

// The next tier whose AI Coach allowance is bigger than the user's. Free is
// counted per week, paid tiers per day, so any paid tier beats Free.
function coachUpgradeFor(user) {
  const current = getUserTier(user);
  for (const tier of ["starter", "pro", "elite"]) {
    if (tierRank(tier) <= tierRank(current)) continue;
    const coach = ENTITLEMENT_MATRIX[tier].limits.coach;
    const cur = ENTITLEMENT_MATRIX[current]?.limits?.coach || {};
    const better = current === "free" || (Number(coach.daily) > Number(cur.daily || 0));
    if (better) {
      return { tier, tierLabel: TIER_LABELS[tier], daily: coach.daily, monthly: coach.monthly };
    }
  }
  return null;
}

module.exports = { coachUpgradeFor, forSavedTrades, isRevenge, pickLeakScanPrompt, pickPrompt, shouldPrompt };
