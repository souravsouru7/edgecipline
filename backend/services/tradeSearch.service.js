"use strict";

// In-app search of the trader's own trades (GET /api/search/trades).
//
// Contains-match, case-insensitive, over the short text fields a trader
// remembers a trade by: symbol, setup/strategy, mistake and emotion tags
// (Indian also stock, underlying and sector). Notes are not searched: they are
// long free text and private, and searching them would make every query a
// full scan of large documents.
//
// There is no text index, so the scan is bounded instead: always one user's
// live trades (the user + deletedAt index), newest first, a handful of
// results and a hard 2-second server limit.

const Trade = require("../models/Trade");
const IndianTrade = require("../models/IndianTrade");
const { escapeRegex } = require("../utils/escapeRegex");
const { getNetPnL } = require("../utils/metricEngine");
const { parseSearchDay, visibleForexQuery } = require("../repositories/trade.repository");

const MAX_TIME_MS = 2000;
const DAY_MS = 24 * 60 * 60 * 1000;

const FIELDS = Object.freeze({
  Forex: ["pair", "strategy", "setup", "mistakeTag", "emotionalTags"],
  Indian_Market: ["pair", "stockSymbol", "underlying", "strategy", "setup", "sector", "mistakeTag", "emotionalTags"],
});

const PROJECTION = Object.freeze({
  Forex: { pair: 1, type: 1, profit: 1, strategy: 1, setup: 1, mistakeTag: 1, emotionalTags: 1, tradeDate: 1, effectiveTradeDate: 1, createdAt: 1 },
  Indian_Market: {
    pair: 1, stockSymbol: 1, underlying: 1, sector: 1, type: 1, profit: 1, brokerage: 1, sttTaxes: 1,
    strategy: 1, setup: 1, mistakeTag: 1, emotionalTags: 1, tradeDate: 1, effectiveTradeDate: 1, createdAt: 1,
  },
});

function normaliseMarket(market) {
  return market === "Indian_Market" ? "Indian_Market" : "Forex";
}

// The Mongo filter for one search. Exported for tests.
function buildTradeSearchQuery(userId, { q, market }) {
  const resolved = normaliseMarket(market);
  const term = String(q || "").trim();
  const base = resolved === "Forex"
    ? visibleForexQuery(userId)
    : { user: userId, deletedAt: null };

  const day = parseSearchDay(term);
  if (day) {
    return { ...base, effectiveTradeDate: { $gte: day, $lt: new Date(day.getTime() + DAY_MS) } };
  }

  const pattern = { $regex: escapeRegex(term), $options: "i" };
  return { ...base, $or: FIELDS[resolved].map((field) => ({ [field]: pattern })) };
}

// Which field matched, so the result can say "Setup: Breakout" rather than
// leave the trader guessing why a trade showed up.
function matchedOn(trade, term, market) {
  const needle = term.toLowerCase();
  for (const field of FIELDS[market]) {
    const value = trade[field];
    const values = Array.isArray(value) ? value : [value];
    const hit = values.find((v) => typeof v === "string" && v.toLowerCase().includes(needle));
    if (hit) return { field, value: hit };
  }
  return null;
}

function toResult(trade, term, market) {
  const date = trade.effectiveTradeDate || trade.tradeDate || trade.createdAt || null;
  const profit = trade.profit == null || !Number.isFinite(Number(trade.profit))
    ? null
    : Number(getNetPnL(trade, market).toFixed(2));
  return {
    id: String(trade._id),
    market,
    symbol: (market === "Indian_Market" ? trade.pair || trade.stockSymbol : trade.pair) || "",
    side: trade.type || null,
    date: date ? new Date(date).toISOString() : null,
    profit,
    setup: trade.setup || trade.strategy || null,
    matchedOn: parseSearchDay(term) ? { field: "date", value: term } : matchedOn(trade, term, market),
  };
}

async function searchTrades(userId, { q, market, limit = 5 }) {
  const resolved = normaliseMarket(market);
  const term = String(q || "").trim();
  if (term.length < 2) return { items: [], hasMore: false };
  const Model = resolved === "Indian_Market" ? IndianTrade : Trade;

  const rows = await Model.find(buildTradeSearchQuery(userId, { q: term, market: resolved }))
    .sort({ effectiveTradeDate: -1, _id: -1 })
    .limit(limit + 1)
    .select(PROJECTION[resolved])
    .maxTimeMS(MAX_TIME_MS)
    .lean();

  return {
    items: rows.slice(0, limit).map((trade) => toResult(trade, term, resolved)),
    hasMore: rows.length > limit,
  };
}

module.exports = { FIELDS, buildTradeSearchQuery, searchTrades };
