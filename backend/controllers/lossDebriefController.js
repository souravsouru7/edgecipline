"use strict";

// AI Loss Debrief (build-plan job 24).
//   GET /api/trades/:id/debrief         (Forex)
//   GET /api/indian/trades/:id/debrief  (Indian market)
// -> { status: "ready" | "none" | "locked" | "limit" | "pending", why?, next?, fallback?, upgradeTier? }

const asyncHandler = require("../utils/asyncHandler");
const { ensureDebrief } = require("../services/lossDebriefService");

// The debrief may make one Gemini call inside the request.
const DEBRIEF_TIMEOUT_MS = 30000;

function handlerFor(market) {
  return asyncHandler(async (req, res) => {
    req.timeoutConfig?.extendTimeout?.(DEBRIEF_TIMEOUT_MS);
    res.json(await ensureDebrief({ user: req.user, market, tradeId: req.params.id }));
  });
}

exports.getForexLossDebrief = handlerFor("Forex");
exports.getIndianLossDebrief = handlerFor("Indian_Market");
