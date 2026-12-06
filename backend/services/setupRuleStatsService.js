"use strict";

// GET /api/setups/rule-stats: what each setup rule earned over the last
// LOOKBACK_DAYS (Pro and up). Plain maths in utils/setupRuleStats.js.

const Trade = require("../models/Trade");
const IndianTrade = require("../models/IndianTrade");
const setupService = require("./setup.service");
const { hasFeatureLevel, requiredTierFor } = require("./entitlementService");
const { computeRuleStats, MIN_TRADES } = require("../utils/setupRuleStats");

const LOOKBACK_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

async function getRuleStats(user, rawMarket, now = new Date()) {
  const market = rawMarket === "Indian_Market" ? "Indian_Market" : "Forex";
  if (!hasFeatureLevel(user, "setupRuleStats", true)) {
    return { status: "locked", upgradeTier: requiredTierFor("setupRuleStats", true) };
  }

  const since = new Date(now.getTime() - LOOKBACK_DAYS * DAY_MS);
  const filter = { user: user._id, deletedAt: null, effectiveTradeDate: { $gte: since }, "setupRules.0": { $exists: true } };
  const Model = market === "Indian_Market" ? IndianTrade : Trade;
  if (market === "Forex") filter.marketType = "Forex";

  const [setups, trades] = await Promise.all([
    setupService.getSetups(user._id, market),
    Model.find(filter).select({ strategy: 1, setupRules: 1, profit: 1 }).lean(),
  ]);

  return {
    status: "ready",
    lookbackDays: LOOKBACK_DAYS,
    minTrades: MIN_TRADES,
    currency: market === "Indian_Market" ? "₹" : "$",
    setups: computeRuleStats(trades, setups),
  };
}

module.exports = { LOOKBACK_DAYS, getRuleStats };
