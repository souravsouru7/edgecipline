"use strict";

// Tilt Guard (build-plan job 23, Pro and up, no AI). Runs right after a trade
// save, next to the upgrade prompt: when the save makes losses in a row, the
// response carries `tiltGuard` and the app shows "Take a break".
//
// Never throws — a warning must never break or slow a save (the caller also
// bounds it with a time budget). Rules: config/entitlements.js TILT_GUARD.

const { TILT_GUARD } = require("../config/entitlements");
const { hasFeatureLevel } = require("./entitlementService");
const usageCounterService = require("./usageCounterService");
const { computeTiltGuard } = require("../utils/tiltGuard");
const { logger } = require("../utils/logger");

const CURRENCY = Object.freeze({ Forex: "$", Indian_Market: "₹" });
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

function modelFor(market) {
  return market === "Indian_Market" ? require("../models/IndianTrade") : require("../models/Trade");
}

async function loadRecentTrades(userId, market) {
  const filter = { user: userId, deletedAt: null, profit: { $ne: null } };
  if (market !== "Indian_Market") filter.marketType = "Forex";
  const rows = await modelFor(market)
    .find(filter)
    .sort({ effectiveTradeDate: -1, _id: -1 })
    .limit(TILT_GUARD.lookbackTrades)
    .select({ profit: 1, effectiveTradeDate: 1 })
    .lean();
  return rows.reverse();
}

async function forSavedTrades({ user, market, trades, now = new Date() }) {
  try {
    if (!user?._id || !Array.isArray(trades) || trades.length === 0) return null;
    if (!hasFeatureLevel(user, "tiltGuard", true)) return null;
    if (!trades.some((t) => Number(t?.profit) < 0)) return null;

    const recent = await loadRecentTrades(user._id, market);
    const newest = recent[recent.length - 1];
    if (!newest) return null;
    // Only when one of THESE saves is the newest trade, dated recently: an
    // old trade typed in later is not a tilt moment.
    const savedIds = new Set(trades.map((t) => String(t?._id || "")));
    if (!savedIds.has(String(newest._id))) return null;
    const newestAt = new Date(newest.effectiveTradeDate).getTime();
    if (!Number.isFinite(newestAt) || now.getTime() - newestAt > TILT_GUARD.freshHours * HOUR_MS) return null;

    const warning = computeTiltGuard(recent, TILT_GUARD, CURRENCY[market] || "$");
    if (!warning) return null;

    const day = now.toISOString().slice(0, 10);
    const { ok } = await usageCounterService.tryIncrement(
      user._id,
      `tilt_guard:${market}:${day}`,
      TILT_GUARD.perDay,
      new Date(now.getTime() + 2 * DAY_MS)
    );
    return ok ? { ...warning, market } : null;
  } catch (error) {
    logger.warn("[tiltGuard] skipped", { error: error?.message });
    return null;
  }
}

module.exports = { forSavedTrades };
