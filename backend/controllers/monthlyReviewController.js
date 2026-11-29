"use strict";

// /api/reports/monthly (Phase 3, T12) — Elite Monthly Review.
//   GET  ?marketType&month   one stored review (any tier may read their own
//                            saved reviews; a missing month needs Elite)
//   GET  ?marketType         history list (no month given)
//   POST {marketType, month} generate (Elite; completed months only; default
//                            month = the previous calendar month)
// market / month conventions: utils/reportQuery.

const asyncHandler = require("../utils/asyncHandler");
const monthlyReviewService = require("../services/monthlyReviewService");
const { resolveReportMarket, resolveReportMonth } = require("../utils/reportQuery");

exports.getMonthlyReview = asyncHandler(async (req, res) => {
  const marketType = resolveReportMarket(req.query);
  if (req.query.month === undefined) {
    const list = await monthlyReviewService.listMonthlyReviews({ user: req.user, marketType, limit: req.query.limit });
    return res.json(list);
  }
  const { month } = resolveReportMonth(req.query);
  const review = await monthlyReviewService.getMonthlyReview({ user: req.user, marketType, month });
  return res.json(review);
});

exports.generateMonthlyReview = asyncHandler(async (req, res) => {
  // Gemini can take a while; extend the global request timeout as the weekly
  // report does.
  req.timeoutConfig?.extendTimeout?.(120_000);
  const source = { ...(req.query || {}), ...(req.body || {}) };
  const marketType = resolveReportMarket(source);
  const { month } = resolveReportMonth(source, { completedOnly: true });
  const { review, generated } = await monthlyReviewService.generateMonthlyReview({ user: req.user, marketType, month });
  res.status(generated ? 201 : 200).json(review);
});
