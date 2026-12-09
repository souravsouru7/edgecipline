"use strict";

// "Is this screenshot row already in the journal?" Traders screenshot the
// same Positions screen several times a day; without this the second upload
// saves every trade again. Same day + same instrument + same P&L (to ₹1) is
// treated as the same trade. It only warns — the trader decides.

const IndianTrade = require("../models/IndianTrade");

const PNL_TOLERANCE = 1;
const MAX_ROWS = 100;
const HALF_DAY_MS = 12 * 60 * 60 * 1000;

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const upper = (v) => String(v ?? "").trim().toUpperCase().replace(/\s+/g, " ");
const toNum = (v) => {
  if (v == null || String(v).trim() === "") return null;
  const n = Number(String(v).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};

// Date-only values are saved at local noon (utils/dateUtils), so the day is
// noon ± 12h. Same rule here keeps the window on the right calendar day.
function dayWindow(value) {
  const m = String(value ?? "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const noon = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
  if (Number.isNaN(noon.getTime()) || noon.getDate() !== Number(m[3])) return null;
  return { from: new Date(noon.getTime() - HALF_DAY_MS), to: new Date(noon.getTime() + HALF_DAY_MS) };
}

function underlyingOfPair(pair) {
  return upper(pair).replace(/\s*\d+(\.\d+)?\s*(CE|PE)$/, "").trim();
}

/**
 * Turn a review row into what we compare on, or null when it can't be
 * matched safely (no date, no P&L, no instrument).
 */
function matchKeyOf(row) {
  if (!row || typeof row !== "object") return null;
  const window = dayWindow(row.tradeDate);
  const profit = toNum(row.profit);
  if (!window || profit == null) return null;

  if (upper(row.instrumentType) === "EQUITY") {
    const symbol = upper(row.stockSymbol || row.pair);
    return symbol ? { kind: "EQUITY", symbol, profit, window } : null;
  }

  const strike = toNum(row.strikePrice);
  const optionType = upper(row.optionType);
  const underlying = upper(row.underlying) || underlyingOfPair(row.pair);
  if (!strike || (optionType !== "CE" && optionType !== "PE") || !underlying) return null;
  return { kind: "OPTION", underlying, strike, optionType, profit, window };
}

function sameTrade(key, saved) {
  if (!isNum(saved.profit) || Math.abs(saved.profit - key.profit) > PNL_TOLERANCE) return false;
  const when = saved.tradeDate || saved.effectiveTradeDate;
  if (!when) return false;
  const t = new Date(when).getTime();
  if (t < key.window.from.getTime() || t >= key.window.to.getTime()) return false;

  const savedKind = upper(saved.instrumentType) === "EQUITY" ? "EQUITY" : "OPTION";
  if (savedKind !== key.kind) return false;

  if (key.kind === "EQUITY") {
    return upper(saved.stockSymbol || saved.pair) === key.symbol;
  }
  const savedUnderlying = upper(saved.underlying) || underlyingOfPair(saved.pair);
  return (
    Number(saved.strikePrice) === key.strike &&
    upper(saved.optionType) === key.optionType &&
    savedUnderlying === key.underlying
  );
}

/**
 * @param {string} userId
 * @param {object[]} rows  review rows (tradeDate YYYY-MM-DD, profit, instrument fields)
 * @returns {Promise<{ index: number, tradeId: string }[]>}
 */
async function findJournalDuplicates(userId, rows) {
  const keys = (Array.isArray(rows) ? rows : []).slice(0, MAX_ROWS).map(matchKeyOf);
  const usable = keys.filter(Boolean);
  if (usable.length === 0) return [];

  const from = new Date(Math.min(...usable.map((k) => k.window.from.getTime())));
  const to = new Date(Math.max(...usable.map((k) => k.window.to.getTime())));
  const saved = await IndianTrade.find({
    user: userId,
    deletedAt: null,
    tradeDate: { $gte: from, $lt: to },
  })
    .select("_id pair underlying strikePrice optionType instrumentType stockSymbol profit tradeDate effectiveTradeDate")
    .limit(500)
    .lean();

  const out = [];
  const used = new Set();
  keys.forEach((key, index) => {
    if (!key) return;
    // One saved trade answers for one row: two identical rows on a fresh
    // screenshot against one saved trade flags only the first.
    const hit = saved.find((s) => !used.has(String(s._id)) && sameTrade(key, s));
    if (!hit) return;
    used.add(String(hit._id));
    out.push({ index, tradeId: String(hit._id) });
  });
  return out;
}

module.exports = { findJournalDuplicates, matchKeyOf, sameTrade, dayWindow };
