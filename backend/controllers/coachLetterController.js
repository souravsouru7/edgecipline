"use strict";

// GET /api/reports/coach-letter?marketType=&month=  (build-plan job 28, Elite)
// month: a finished month, default the previous one (utils/reportQuery).

const asyncHandler = require("../utils/asyncHandler");
const { resolveReportMarket, resolveReportMonth } = require("../utils/reportQuery");
const { getLetter } = require("../services/coachLetterService");

exports.getCoachLetter = asyncHandler(async (req, res) => {
  // The first read of a month may make one Gemini call.
  req.timeoutConfig?.extendTimeout?.(60_000);
  const marketType = resolveReportMarket(req.query);
  const { month } = resolveReportMonth(req.query, { completedOnly: true });
  res.json(await getLetter({ user: req.user, marketType, month }));
});
