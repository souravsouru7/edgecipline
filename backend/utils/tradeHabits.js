"use strict";

// One way to read a trade's habits (no AI, no database). Mission progress, the
// nightly day check and the mission picks all use these, so a pick and the
// mission behind it always count the same thing.
//
// Every reader answers true / false (or a number) when the trade says so, and
// null when the trader never filled that part in. null is "not known": it is
// never treated as a bad trade.

const { getPlannedRiskReward } = require("./riskReward");

const finite = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const text = (v) => String(v ?? "").trim();
const same = (a, b) => text(a).toLowerCase() === b;

// Words on a trade -> the 1-5 scale the daily reflection uses.
const CONFIDENCE_SCALE = Object.freeze({ low: 2, medium: 3, high: 4, overconfident: 5 });
const APLUS_SCORE = 80; // same edge as setupScoreBuckets "strong"
const MIN_LESSON_LENGTH = 5;

const isQuickLog = (trade = {}) => trade.logMode === "quick";
const isLoss = (trade = {}) => finite(trade.profit) !== null && Number(trade.profit) < 0;

// A quick log never asks for a stop or a checklist, so it can't miss them.
function stopLossSet(trade = {}) {
  const stop = finite(trade.stopLoss);
  if (stop) return true;
  return isQuickLog(trade) ? null : false;
}

function checklistUsed(trade = {}) {
  if (Array.isArray(trade.setupRules) && trade.setupRules.length > 0) return true;
  return isQuickLog(trade) ? null : false;
}

const setupScoreOf = (trade = {}) => finite(trade.setupScore);

const usable = (reflection) => (reflection && !reflection.skipped ? reflection : null);

// The trade's own answer first, then how it was entered, then that day's reflection.
function planFollowed(trade = {}, reflection = null) {
  if (trade.followedPlan === "yes") return true;
  if (trade.followedPlan === "no") return false;
  if (trade.entryBasis === "Plan") return true;
  if (trade.entryBasis === "Emotion" || trade.entryBasis === "Impulsive") return false;
  const day = usable(reflection)?.followedPlan;
  if (day === "yes") return true;
  if (day === "no" || day === "partly") return false;
  return null;
}

function confidenceOf(trade = {}, reflection = null) {
  const own = CONFIDENCE_SCALE[text(trade.confidence).toLowerCase()] ?? finite(trade.confidence);
  if (own > 0) return own;
  const day = finite(usable(reflection)?.confidence);
  return day > 0 ? day : null;
}

function moodOf(trade = {}, reflection = null) {
  const own = finite(trade.mood);
  if (own > 0) return own;
  const day = finite(usable(reflection)?.mood);
  return day > 0 ? day : null;
}

const riskRewardOf = (trade = {}) => getPlannedRiskReward(trade)?.rr ?? null;

const hasTag = (trade, tag) => Array.isArray(trade.emotionalTags) && trade.emotionalTags.some((t) => same(t, tag));

const isFomo = (trade = {}) => hasTag(trade, "fomo") || /\bfomo\b/i.test(text(trade.notes));

const isTaggedRevenge = (trade = {}) =>
  hasTag(trade, "revenge") || /^revenge( trade)?$/i.test(text(trade.mistakeTag));

// Only a losing trade can miss its lesson. Lesson box or notes both count.
function lessonWritten(trade = {}) {
  if (!isLoss(trade)) return null;
  return text(trade.lesson).length > MIN_LESSON_LENGTH || text(trade.notes).length > MIN_LESSON_LENGTH;
}

// Money at risk = what one point was worth on this trade x the stop distance.
// Needs a closed trade whose stop sits on the losing side of the entry.
function riskMoneyOf(trade = {}) {
  const profit = finite(trade.profit);
  if (!profit) return null;
  const r = finite(trade.rMultiple);
  if (r) return Math.abs(profit / r);
  const entry = finite(trade.entryPrice);
  const exit = finite(trade.exitPrice);
  const stop = finite(trade.stopLoss);
  if (!entry || !exit || !stop || entry === exit || entry === stop) return null;
  const side = trade.type === "SELL" ? -1 : 1;
  if ((entry - stop) * side <= 0) return null;
  // P&L pointing the other way means the prices don't describe this trade.
  if ((exit - entry) * side * profit <= 0) return null;
  return (Math.abs(profit) / Math.abs(exit - entry)) * Math.abs(entry - stop);
}

function riskPercentOf(trade = {}, accountSize = null) {
  const account = finite(accountSize) > 0 ? finite(accountSize) : finite(trade.balance);
  const risk = riskMoneyOf(trade);
  if (!(account > 0) || risk === null) return null;
  return Math.round((risk / account) * 10000) / 100;
}

const instrumentOf = (t) => text(t.stockSymbol || t.pair || t.underlying).toUpperCase();
const sizeOf = (t) => finite(t.sharesQty) || finite(t.quantity) || finite(t.lotSize);

/**
 * Trades that were revenge: tagged so by the trader, or the next trade that
 * day on the same instrument after a loss, with a bigger size.
 *
 * Trade dates carry no time (saved at noon), so "next" is the order they were
 * logged. That only means something when they were logged on the day itself and
 * one by one: a bulk import, or trades typed in later, count by tag alone.
 *
 * @param {Array} trades one market's trades
 * @param {(date) => string} dayKey calendar day in the trader's timezone
 * @returns {Set} the revenge trades (same object references)
 */
function findRevengeTrades(trades, dayKey) {
  const list = (trades || []).filter(Boolean);
  const out = new Set(list.filter(isTaggedRevenge));
  const byDay = new Map();
  for (const t of list) {
    if (!t.createdAt) continue;
    const day = dayKey(t.tradeDate || t.createdAt);
    if (!day || day !== dayKey(t.createdAt)) continue;
    byDay.set(day, [...(byDay.get(day) || []), t]);
  }
  const at = (t) => new Date(t.createdAt).getTime();
  for (const day of byDay.values()) {
    day.sort((a, b) => at(a) - at(b));
    for (let i = 1; i < day.length; i += 1) {
      const prev = day[i - 1];
      const cur = day[i];
      if (!isLoss(prev) || at(cur) - at(prev) < 5000) continue;
      if (!instrumentOf(cur) || instrumentOf(cur) !== instrumentOf(prev)) continue;
      if (sizeOf(prev) > 0 && sizeOf(cur) > sizeOf(prev)) out.add(cur);
    }
  }
  return out;
}

// Fields the readers above need, for `.select()`.
const HABIT_FIELDS = [
  "pair", "type", "stockSymbol", "underlying", "quantity", "lotSize", "sharesQty", "balance",
  "entryPrice", "exitPrice", "stopLoss", "takeProfit", "profit", "rMultiple",
  "riskRewardRatio", "riskRewardCustom", "setupRules", "setupScore", "logMode",
  "followedPlan", "entryBasis", "mood", "confidence", "emotionalTags", "mistakeTag",
  "lesson", "notes", "tradeDate", "createdAt",
].join(" ");

module.exports = {
  APLUS_SCORE,
  HABIT_FIELDS,
  checklistUsed,
  confidenceOf,
  findRevengeTrades,
  isFomo,
  isLoss,
  isQuickLog,
  isTaggedRevenge,
  lessonWritten,
  moodOf,
  planFollowed,
  riskMoneyOf,
  riskPercentOf,
  riskRewardOf,
  setupScoreOf,
  stopLossSet,
};
