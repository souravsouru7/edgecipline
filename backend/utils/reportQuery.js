"use strict";

// Query parsing shared by the Phase 3 reports (execution, monthly). Uses the
// existing conventions only:
//   marketType  Forex | Indian_Market (Trading DNA / weekly reports); `market`
//               accepted as an alias with the analytics values ("forex",
//               "indian", "Indian_Market"), case-insensitive.
//   month       YYYY-MM (calendar month, UTC boundaries).

const ApiError = require("./ApiError");

function resolveReportMarket(source = {}) {
  const raw = source.marketType ?? source.market ?? "Forex";
  if (Array.isArray(raw) || typeof raw !== "string") {
    throw new ApiError(400, "marketType must be Forex or Indian_Market", "VALIDATION_ERROR");
  }
  const value = raw.trim();
  if (value === "Forex" || value.toLowerCase() === "forex") return "Forex";
  if (value === "Indian_Market" || ["indian", "indian_market"].includes(value.toLowerCase())) return "Indian_Market";
  throw new ApiError(400, "marketType must be Forex or Indian_Market", "VALIDATION_ERROR");
}

function monthKeyOf(date) {
  return date.toISOString().slice(0, 7);
}

function previousMonthKey(now = new Date()) {
  return monthKeyOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));
}

// { month, start, end } for a YYYY-MM key; end is exclusive (first instant of
// the next month).
function monthRange(month) {
  const [y, m] = month.split("-").map(Number);
  return { month, start: new Date(Date.UTC(y, m - 1, 1)), end: new Date(Date.UTC(y, m, 1)) };
}

/**
 * Validates `month` (default: the previous complete month). With
 * `completedOnly`, the current and future months are rejected — a monthly
 * review is written once, for a finished month.
 */
function resolveReportMonth(source = {}, { now = new Date(), completedOnly = false } = {}) {
  const raw = source.month ?? previousMonthKey(now);
  if (typeof raw !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) {
    throw new ApiError(400, "month must be YYYY-MM", "VALIDATION_ERROR");
  }
  const current = monthKeyOf(now);
  if (raw > current) throw new ApiError(400, "month cannot be in the future", "VALIDATION_ERROR");
  if (raw < "2000-01") throw new ApiError(400, "month is out of range", "VALIDATION_ERROR");
  if (completedOnly && raw === current) {
    throw new ApiError(400, "The monthly review is available once the month has ended", "MONTH_NOT_COMPLETE");
  }
  return monthRange(raw);
}

module.exports = { monthRange, previousMonthKey, resolveReportMarket, resolveReportMonth };
