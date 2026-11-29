"use strict";

// GET /api/reports/execution (Phase 3, T11) — deterministic execution report,
// shaped to the user's `executionReport` entitlement level.
//
// Query conventions are the existing ones:
//   marketType  Forex | Indian_Market (Trading DNA / weekly reports). `market`
//               is accepted as an alias, case-insensitive, with the same
//               values the analytics layer already accepts ("forex",
//               "indian", "Indian_Market").
//   period      30d | 90d | 365d (Trading DNA), default 30d.
//   instrumentType  OPTION | EQUITY, Indian only, optional (as analytics).

const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const { loadTrades } = require("../services/analyticsSnapshotService");
const { featureLevel } = require("../services/entitlementService");
const { computeExecutionReport, shapeExecutionReport } = require("../utils/executionReport");

const PERIOD_DAYS = Object.freeze({ "30d": 30, "90d": 90, "365d": 365 });
const DEFAULT_PERIOD = "30d";
const INDIAN_INSTRUMENTS = new Set(["OPTION", "EQUITY"]);

function resolveMarket(query = {}) {
  const raw = query.marketType ?? query.market ?? "Forex";
  if (Array.isArray(raw) || typeof raw !== "string") {
    throw new ApiError(400, "marketType must be Forex or Indian_Market", "VALIDATION_ERROR");
  }
  const value = raw.trim();
  if (value === "Forex" || value.toLowerCase() === "forex") return "Forex";
  if (value === "Indian_Market" || ["indian", "indian_market"].includes(value.toLowerCase())) return "Indian_Market";
  throw new ApiError(400, "marketType must be Forex or Indian_Market", "VALIDATION_ERROR");
}

function resolvePeriod(query = {}) {
  const raw = query.period ?? DEFAULT_PERIOD;
  if (typeof raw !== "string" || !PERIOD_DAYS[raw]) {
    throw new ApiError(400, "period must be 30d, 90d, or 365d", "VALIDATION_ERROR");
  }
  return raw;
}

function resolveInstrument(query = {}, marketType) {
  if (query.instrumentType === undefined) return undefined;
  const value = typeof query.instrumentType === "string" ? query.instrumentType.toUpperCase() : "";
  if (marketType !== "Indian_Market" || !INDIAN_INSTRUMENTS.has(value)) {
    throw new ApiError(400, "instrumentType must be OPTION or EQUITY (Indian market only)", "VALIDATION_ERROR");
  }
  return value;
}

exports.getExecutionReport = asyncHandler(async (req, res) => {
  const marketType = resolveMarket(req.query);
  const period = resolvePeriod(req.query);
  const instrumentType = resolveInstrument(req.query, marketType);
  const to = new Date();
  const from = new Date(to.getTime() - PERIOD_DAYS[period] * 24 * 60 * 60 * 1000);

  // One query, scoped to this user and this market only.
  const trades = await loadTrades({ userId: req.user._id, market: marketType, instrumentType, dateRange: { from } });
  const report = computeExecutionReport(trades, {
    marketType,
    period,
    range: { from: from.toISOString(), to: to.toISOString() },
  });
  const level = featureLevel(req.user, "executionReport");
  res.json({ ...shapeExecutionReport(report, level), ...(instrumentType ? { instrumentType } : {}) });
});

exports._internals = { resolveMarket, resolvePeriod, resolveInstrument, PERIOD_DAYS };
