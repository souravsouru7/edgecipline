"use strict";

// GET /api/reports/report-card?month=YYYY-MM&marketType=Forex|Indian_Market
// Monthly Report Card (Strategy PDF Section 3, Starter and up). No AI.
// month: default the previous month; the current month is allowed and marked
// inProgress ("so far"); future months are refused.

const asyncHandler = require("../utils/asyncHandler");
const { assertFeatureLevel } = require("../services/entitlementService");
const { resolveReportMarket, resolveReportMonth } = require("../utils/reportQuery");
const { getReportCard } = require("../services/reportCardService");

exports.getReportCard = asyncHandler(async (req, res) => {
  assertFeatureLevel(req.user, "monthlyReportCard", true);
  const marketType = resolveReportMarket(req.query);
  const now = new Date();
  const range = resolveReportMonth(req.query, { now });
  const card = await getReportCard({ userId: req.user._id, marketType, range, now });
  res.json(card);
});
