"use strict";

// AI Pre-market Plan (build-plan job 25).
//   GET /api/premarket-plan?market=Forex|Indian_Market
//   -> { status: "ready", headline, bullets, dateKey, fallback }
//    | { status: "locked", upgradeTier } | { status: "not_enough", tradesNeeded }
//    | { status: "no_pattern" }

const asyncHandler = require("../utils/asyncHandler");
const { getTodayPlan } = require("../services/premarketPlanService");

// The first view of the day may make one Gemini call inside the request.
const PLAN_TIMEOUT_MS = 30000;

exports.getPremarketPlan = asyncHandler(async (req, res) => {
  req.timeoutConfig?.extendTimeout?.(PLAN_TIMEOUT_MS);
  res.json(await getTodayPlan({ user: req.user, market: req.query?.market }));
});
