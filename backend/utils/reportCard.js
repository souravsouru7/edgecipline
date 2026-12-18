"use strict";

// Monthly Report Card (Strategy PDF Section 3, Starter): a shareable summary
// of one month — Mind Score, discipline %, "Emotions cost you ₹8,400". Pure:
// the service loads trades and Mind Score rows, this turns them into the card.
// No AI. Deliberately carries no net P&L: the card is made to be posted
// publicly, and the money figure on it is what emotions cost, not the account.

const { computePsychologyCost } = require("./psychologyCost");
const { computeChecklistCompliance } = require("./disciplineAnalytics");

const MIN_TRADES = 3;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];

const CURRENCY = Object.freeze({ Forex: "$", Indian_Market: "₹" });

function monthLabel(month) {
  const [y, m] = month.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

function formatMoney(amount, currency) {
  const v = Math.round(Math.abs(Number(amount) || 0));
  const locale = currency === "₹" ? "en-IN" : "en-US";
  return `${currency}${v.toLocaleString(locale)}`;
}

function winRateOf(trades) {
  const decided = trades.filter((t) => (t.profit || 0) !== 0);
  if (!decided.length) return null;
  return Math.round((decided.filter((t) => t.profit > 0).length / decided.length) * 100);
}

/**
 * @param {object} p
 * @param {string} p.month           YYYY-MM
 * @param {string} p.marketType      Forex | Indian_Market
 * @param {Array}  p.trades          this month's trades (this market)
 * @param {number|null} p.mindScore  Mind Score on the month's last scored day
 * @param {number|null} p.previousMindScore  last score before the month
 * @param {Date}   p.now
 */
function buildReportCard({ month, marketType, trades = [], mindScore = null, previousMindScore = null, now = new Date() }) {
  const currency = CURRENCY[marketType] || "$";
  const list = Array.isArray(trades) ? trades : [];
  const psych = computePsychologyCost(list);
  const compliance = computeChecklistCompliance(list);

  // totalEmotionCost is the (negative) net of negative-emotion trades that lost.
  const emotionsCost = Math.round(Math.abs(Math.min(0, psych.totalEmotionCost || 0)));
  const worstEmotion = (psych.emotionalCosts || []).find((e) => e.isNegativeBehavior && e.netPnL < 0) || null;

  const score = Number.isFinite(mindScore) ? Math.round(mindScore) : null;
  const prev = Number.isFinite(previousMindScore) ? Math.round(previousMindScore) : null;

  const inProgress = month === now.toISOString().slice(0, 7);
  const insufficient = list.length < MIN_TRADES;

  return {
    month,
    monthLabel: monthLabel(month),
    inProgress,
    marketType,
    currency,
    insufficient,
    trades: list.length,
    winRate: winRateOf(list),
    mindScore: score,
    mindScoreChange: score !== null && prev !== null ? score - prev : null,
    disciplinePct: compliance.compliancePct === null ? null : Math.round(compliance.compliancePct),
    rulesChecked: compliance.totalRulesEvaluated,
    emotionsCost,
    topEmotion: worstEmotion
      ? { tag: worstEmotion.tag, cost: Math.round(Math.abs(worstEmotion.netPnL)), trades: worstEmotion.count }
      : null,
    // "Didn't cost you money" is a claim; with too few trades there is
    // nothing behind it, so say so instead.
    headline: emotionsCost > 0
      ? `Emotions cost you ${formatMoney(emotionsCost, currency)}`
      : list.length === 0
        ? "No trades logged this month"
        : insufficient
          ? "Log a few more trades to see what emotions cost you"
          : "Your emotions didn't cost you money",
  };
}

module.exports = { MIN_TRADES, buildReportCard, formatMoney, monthLabel };
