"use strict";

// Tilt Guard maths (build-plan job 23, no AI).
//
// Given a user's trades in one market, oldest first: if the newest trades are
// a losing streak of at least `streakLosses`, look back at every earlier time
// the user reached `streakLosses` losses in a row and see what their NEXT
// trade did. The last `sampleSize` of those times give the average.
//
//   enough history and those next trades lost on average -> data-backed warning
//   not enough history yet                               -> general warning
//   history says the next trade usually wins             -> nothing (no nagging)

function money(amount, currency) {
  const v = Math.round(Math.abs(Number(amount) || 0));
  return `${currency}${v.toLocaleString(currency === "₹" ? "en-IN" : "en-US")}`;
}

function currentStreak(list) {
  let streak = 0;
  for (let i = list.length - 1; i >= 0 && list[i] < 0; i -= 1) streak += 1;
  return streak;
}

/**
 * @param {Array<number|{profit:number}>} trades oldest first
 * @param {object} rules TILT_GUARD from config/entitlements.js
 * @param {string} currency "₹" | "$"
 * @returns {null | { streak, title, text, samples, lostCount, avgNext, dataBacked, currency }}
 */
function computeTiltGuard(trades, rules, currency = "₹") {
  const list = (trades || [])
    .map((t) => (typeof t === "number" ? t : Number(t?.profit)))
    .filter((p) => Number.isFinite(p));
  const streak = currentStreak(list);
  if (streak < rules.streakLosses) return null;

  // Past times the user hit exactly `streakLosses` in a row, before the
  // current streak began, and what the next trade did.
  const currentStart = list.length - streak;
  const nexts = [];
  let run = 0;
  for (let i = 0; i < currentStart; i += 1) {
    run = list[i] < 0 ? run + 1 : 0;
    if (run === rules.streakLosses && i + 1 < list.length) nexts.push(list[i + 1]);
  }
  const sample = nexts.slice(-rules.sampleSize);
  const title = `${streak} losses in a row.`;

  if (sample.length < rules.minSamples) {
    return {
      streak,
      title,
      text: "Traders often chase losses right here. Take a 15-minute break before your next trade.",
      samples: sample.length,
      lostCount: null,
      avgNext: null,
      dataBacked: false,
      currency,
    };
  }

  const avgNext = sample.reduce((s, p) => s + p, 0) / sample.length;
  if (avgNext >= 0) return null;
  const lostCount = sample.filter((p) => p < 0).length;
  return {
    streak,
    title,
    text: `Last ${sample.length} times, your next trade lost ${money(avgNext, currency)} avg. Take a break.`,
    samples: sample.length,
    lostCount,
    avgNext: Math.round(avgNext * 100) / 100,
    dataBacked: true,
    currency,
  };
}

module.exports = { computeTiltGuard, currentStreak, money };
