"use strict";

// "4th trade this week where you followed your plan" — the one discipline
// line on the post-save reward sheet. Counts discipline, never outcome:
// a trade counts when the trader said they followed their plan, or ticked
// at least 80% of their setup rules. Both markets, this ISO week (Monday
// 00:00 UTC onwards), by when the trade was logged.

const Trade = require("../models/Trade");
const IndianTrade = require("../models/IndianTrade");
const { logger } = require("../utils/logger");

const RULES_A_PLUS = 80;
const TIMEOUT_MS = 800;

function isoWeekStart(now = new Date()) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const day = d.getUTCDay() || 7; // Sunday = 7
  d.setUTCDate(d.getUTCDate() - (day - 1));
  return d;
}

function followedPlanQuery(userId, since) {
  return {
    user: userId,
    deletedAt: null,
    createdAt: { $gte: since },
    $or: [{ followedPlan: "yes" }, { setupScore: { $gte: RULES_A_PLUS } }],
  };
}

/** Did this saved trade count as "followed the plan"? */
function tradeFollowedPlan(trade) {
  if (!trade) return false;
  return trade.followedPlan === "yes" || Number(trade.setupScore) >= RULES_A_PLUS;
}

async function planFollowedThisWeek(userId, now = new Date()) {
  const q = followedPlanQuery(userId, isoWeekStart(now));
  const [forex, indian] = await Promise.all([Trade.countDocuments(q), IndianTrade.countDocuments(q)]);
  return forex + indian;
}

/**
 * Discipline summary for the reward sheet, or null if it can't be had fast.
 * Never throws and never holds the save response for long.
 */
async function disciplineBounded({ user, trade }) {
  let timer;
  try {
    const count = await Promise.race([
      planFollowedThisWeek(user._id),
      new Promise((resolve) => { timer = setTimeout(() => resolve(null), TIMEOUT_MS); }),
    ]);
    if (count === null) return null;
    return { followedPlan: tradeFollowedPlan(trade), planFollowedThisWeek: count };
  } catch (err) {
    logger.warn("DISCIPLINE_COUNT_FAILED", { error: err?.message });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { disciplineBounded, planFollowedThisWeek, tradeFollowedPlan, isoWeekStart, RULES_A_PLUS };
