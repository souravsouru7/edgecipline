"use strict";

// AI Pre-market Plan maths (build-plan job 25). No AI: every number the plan
// shows is computed here. The AI only phrases these facts.
//
// Patterns (each compares a slice's share of the LOSS AMOUNT with its share
// of the TRADES — a slice "hurts" when it loses far more than its size):
//   time_after  trades at/after local hour H (only trades with a real time)
//   weekday     today's weekday
//   overtrade   trades after the Nth of a day
//   instrument  one pair / symbol

const { getTimeZoneParts } = require("./timezone");

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function money(amount, currency) {
  const v = Math.round(Math.abs(Number(amount) || 0));
  return `${currency}${v.toLocaleString(currency === "₹" ? "en-IN" : "en-US")}`;
}

function hourLabel(h) {
  const suffix = h >= 12 ? "PM" : "AM";
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return `${twelve} ${suffix}`;
}

function ordinal(n) {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" })[n % 10] || "th"}`;
}

const pct = (x) => Math.round(x * 100);

/** A date stored at exactly UTC midnight came from a date-only source. */
function hasRealTime(date) {
  const d = new Date(date);
  return !Number.isNaN(d.getTime()) && (d.getUTCHours() || d.getUTCMinutes() || d.getUTCSeconds());
}

function normalise(trades, timezone) {
  return (trades || [])
    .map((t) => {
      const profit = Number(t?.profit);
      const at = new Date(t?.at || t?.effectiveTradeDate || t?.tradeDate);
      if (!Number.isFinite(profit) || Number.isNaN(at.getTime())) return null;
      const p = getTimeZoneParts(at, timezone);
      const timed = t?.hasTime !== undefined ? Boolean(t.hasTime) : Boolean(hasRealTime(at));
      return {
        profit,
        at,
        pair: String(t?.pair || t?.stockSymbol || "").trim().toUpperCase() || null,
        timed,
        hour: timed ? p.hour : null,
        dayKey: `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`,
        weekday: new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay(),
      };
    })
    .filter(Boolean);
}

// Slice vs the whole: { trades, lossAmount, lossShare, tradeShare, score }.
function measure(slice, base) {
  const baseLoss = base.reduce((s, t) => s + (t.profit < 0 ? -t.profit : 0), 0);
  const lossAmount = slice.reduce((s, t) => s + (t.profit < 0 ? -t.profit : 0), 0);
  if (!(baseLoss > 0) || base.length === 0) return null;
  const lossShare = lossAmount / baseLoss;
  const tradeShare = slice.length / base.length;
  return { trades: slice.length, lossAmount, lossShare, tradeShare, score: lossShare - tradeShare };
}

function accepted(m, rules) {
  return m && m.trades >= rules.minPatternTrades && m.lossShare >= rules.minLossShare && m.score >= rules.minExcess;
}

function timePattern(list, rules) {
  const timed = list.filter((t) => t.timed);
  if (timed.length < rules.minPatternTrades * 2) return null;
  let best = null;
  for (const h of rules.cutoffHours) {
    const m = measure(timed.filter((t) => t.hour >= h), timed);
    // Equal scores: keep the LATER hour — the tightest window that is true.
    if (accepted(m, rules) && (!best || m.score >= best.score)) best = { kind: "time_after", hour: h, ...m };
  }
  return best;
}

function weekdayPattern(list, rules, todayWeekday) {
  const m = measure(list.filter((t) => t.weekday === todayWeekday), list);
  return accepted(m, rules) ? { kind: "weekday", weekday: todayWeekday, ...m } : null;
}

function overtradePattern(list, rules) {
  const byDay = new Map();
  for (const t of list) byDay.set(t.dayKey, [...(byDay.get(t.dayKey) || []), t]);
  let best = null;
  for (const n of rules.overtradeAfter) {
    const slice = [];
    for (const day of byDay.values()) slice.push(...[...day].sort((a, b) => a.at - b.at).slice(n));
    const m = measure(slice, list);
    if (accepted(m, rules) && (!best || m.score > best.score)) best = { kind: "overtrade", after: n, ...m };
  }
  return best;
}

function instrumentPattern(list, rules) {
  const byPair = new Map();
  for (const t of list) if (t.pair) byPair.set(t.pair, [...(byPair.get(t.pair) || []), t]);
  let best = null;
  for (const [pair, slice] of byPair) {
    const m = measure(slice, list);
    if (accepted(m, rules) && (!best || m.score > best.score)) best = { kind: "instrument", pair, ...m };
  }
  return best;
}

/** The plan's headline, written by code with the exact numbers. */
function headlineFor(p) {
  const share = `${pct(p.lossShare)}%`;
  switch (p.kind) {
    case "time_after":
      return `Today avoid trading after ${hourLabel(p.hour)}: ${share} of your losses are there.`;
    case "weekday":
      return `${DAYS[p.weekday]}s cost you most: ${share} of your losses come on ${DAYS[p.weekday]}s. Trade smaller today.`;
    case "overtrade":
      return `Today stop after ${p.after} trades: ${share} of your losses come after your ${ordinal(p.after)} trade of the day.`;
    case "instrument":
      return `Today go easy on ${p.pair}: ${share} of your losses are there.`;
    default:
      return "";
  }
}

/** Plain lines (no AI) for the same patterns. */
function fallbackBullets(patterns) {
  const lines = patterns.map((p) => {
    switch (p.kind) {
      case "time_after": return `No new trades after ${hourLabel(p.hour)} — set an alarm now.`;
      case "weekday": return `It's ${DAYS[p.weekday]}: trade half your usual size today.`;
      case "overtrade": return `Max ${p.after} trades today. After trade ${p.after}, you're done.`;
      case "instrument": return `Skip ${p.pair} today, or trade it at half size.`;
      default: return null;
    }
  }).filter(Boolean);
  for (const extra of ["Tick your checklist before every entry.", "Two losses in a row? Take a 15-minute break."]) {
    if (lines.length < 3) lines.push(extra);
  }
  return lines.slice(0, 3);
}

/** Facts for the model + the numbers it is allowed to use. */
function factsFor(patterns, currency) {
  const facts = patterns.map((p) => ({
    pattern: p.kind,
    ...(p.kind === "time_after" ? { afterHour: hourLabel(p.hour) } : {}),
    ...(p.kind === "weekday" ? { day: DAYS[p.weekday] } : {}),
    ...(p.kind === "overtrade" ? { afterTrades: p.after } : {}),
    ...(p.kind === "instrument" ? { instrument: p.pair } : {}),
    shareOfLosses: `${pct(p.lossShare)}%`,
    shareOfTrades: `${pct(p.tradeShare)}%`,
    trades: p.trades,
    lostAmount: money(p.lossAmount, currency),
  }));
  const allowed = new Set();
  const add = (v) => String(v).match(/\d+(?:[.,]\d+)*/g)?.forEach((n) => allowed.add(n.replace(/,/g, "")));
  facts.forEach((f) => Object.values(f).forEach(add));
  patterns.forEach((p) => p.kind === "time_after" && add(p.hour));
  [15, 2, 3, 1].forEach(add); // "15-minute break", "2 losses", small counts
  return { facts, allowed };
}

/** True when every number in `line` comes from the facts. */
function numbersAreFromFacts(line, allowed) {
  const nums = String(line).match(/\d+(?:[.,]\d+)*/g) || [];
  return nums.every((n) => allowed.has(n.replace(/,/g, "")));
}

/**
 * @param {Array} trades { profit, at|effectiveTradeDate|tradeDate, pair?, hasTime? }
 * @param {{ timezone, now, rules, currency }} opts
 * @returns {{ enough, tradesNeeded, tradesRead, patterns, headline }}
 */
function computePremarketStats(trades, { timezone = "Asia/Kolkata", now = new Date(), rules, currency = "₹" }) {
  const list = normalise(trades, timezone);
  if (list.length < rules.minTrades) {
    return { enough: false, tradesNeeded: rules.minTrades - list.length, tradesRead: list.length, patterns: [], headline: null };
  }
  const nowParts = getTimeZoneParts(now, timezone);
  const todayWeekday = new Date(Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day)).getUTCDay();
  const patterns = [timePattern(list, rules), weekdayPattern(list, rules, todayWeekday), overtradePattern(list, rules), instrumentPattern(list, rules)]
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
  return {
    enough: true,
    tradesNeeded: 0,
    tradesRead: list.length,
    patterns,
    headline: patterns.length ? headlineFor(patterns[0]) : null,
    currency,
  };
}

module.exports = {
  computePremarketStats,
  factsFor,
  fallbackBullets,
  hasRealTime,
  headlineFor,
  hourLabel,
  numbersAreFromFacts,
  ordinal,
};
