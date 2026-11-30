"use strict";

// Free AI Leak Scan maths (no AI). Screenshots don't show emotions, but they
// show what emotions do to the P&L. Three patterns, each trade counted once:
//
//   revenge    the next trade after a loss on the same day, same pair, sized
//              well above the usual size for that pair, that also lost
//              (needs times — only when the trades carry them)
//   overtrade  losing trades after the Nth trade of one day (needs dates)
//   held_loser a loss far bigger than the usual (median) loss — only the part
//              above the usual loss counts, since some loss was planned
//
// Thresholds come from config/entitlements.js LEAK_SCAN.

const LEAK_LABELS = Object.freeze({
  revenge: "Revenge trades after a loss",
  overtrade: "Overtrading (too many trades in a day)",
  held_loser: "Held losing trades too long",
});
const LEAK_ORDER = Object.freeze(["revenge", "overtrade", "held_loser"]);
const MAX_TRADES_PER_LEAK = 10;

const round2 = (n) => Math.round(n * 100) / 100;

function median(values) {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const finite = (v) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);

// "2026.11.03 14:22", "2026-11-03", "03/11/2026 09:15" or a Date.
function parseTradeDate(value) {
  if (!value) return { date: null, hasTime: false };
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? { date: null, hasTime: false } : { date: value, hasTime: true };
  const text = String(value).trim();
  let m = /^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(text);
  let y, mo, d, h, mi, se;
  if (m) [, y, mo, d, h, mi, se] = m;
  else {
    m = /^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(text);
    if (!m) return { date: null, hasTime: false };
    [, d, mo, y, h, mi, se] = m;
  }
  const date = new Date(Date.UTC(+y, +mo - 1, +d, +(h || 0), +(mi || 0), +(se || 0)));
  if (Number.isNaN(date.getTime()) || +mo < 1 || +mo > 12 || +d < 1 || +d > 31) return { date: null, hasTime: false };
  return { date, hasTime: h !== undefined };
}

/**
 * Normalise one extracted or journal trade.
 * Input: { pair|stockSymbol, profit, quantity|sharesQty, tradeDate, source, order }
 */
function normaliseTrade(raw, source = "screenshot", order = 0) {
  const profit = finite(raw?.profit);
  if (profit === null) return null;
  const { date, hasTime } = parseTradeDate(raw.tradeDate);
  return {
    pair: String(raw.pair || raw.stockSymbol || "").trim().toUpperCase() || null,
    profit,
    size: finite(raw.quantity ?? raw.sharesQty ?? raw.lotSize),
    date,
    hasTime,
    source,
    order,
  };
}

const dayKey = (t) => (t.date ? t.date.toISOString().slice(0, 10) : null);

/**
 * Merge trades from several sources (each screenshot, the journal), dropping
 * a trade that another source already has (same pair, P&L and day). Trades
 * inside one source are never merged — two identical scalps are two trades.
 */
function mergeTrades(lists) {
  const seen = new Map(); // key -> source
  const out = [];
  for (const list of lists) {
    for (const t of list) {
      if (!t) continue;
      const key = `${t.pair || "?"}|${t.profit.toFixed(2)}|${dayKey(t) || "-"}`;
      const owner = seen.get(key);
      if (owner !== undefined && owner !== t.source) continue;
      seen.set(key, t.source);
      out.push(t);
    }
  }
  return out;
}

function brief(t) {
  return { pair: t.pair, profit: round2(t.profit), date: t.date ? t.date.toISOString() : null };
}

/**
 * @param {Array} trades normalised trades (normaliseTrade / mergeTrades)
 * @param {object} rules LEAK_SCAN from config/entitlements.js
 * @returns {{ tradesRead, losingTrades, totalLoss, totalCost, leaks, hasDates, enoughTrades }}
 */
function computeLeakScan(trades, rules) {
  const list = (trades || []).filter(Boolean);
  const losses = list.filter((t) => t.profit < 0);
  const totalLoss = losses.reduce((s, t) => s + -t.profit, 0);
  const hits = new Map(); // trade -> { kind, cost }

  // Revenge: needs times. Sorted by time inside each day.
  const timed = list.filter((t) => t.date && t.hasTime).sort((a, b) => a.date - b.date || a.order - b.order);
  const sizesByPair = new Map();
  for (const t of list) {
    if (t.pair && t.size > 0) sizesByPair.set(t.pair, [...(sizesByPair.get(t.pair) || []), t.size]);
  }
  for (let i = 1; i < timed.length; i += 1) {
    const prev = timed[i - 1];
    const cur = timed[i];
    if (prev.profit >= 0 || cur.profit >= 0) continue;
    if (dayKey(prev) !== dayKey(cur) || !cur.pair || cur.pair !== prev.pair || !(cur.size > 0)) continue;
    const sizes = sizesByPair.get(cur.pair) || [];
    if (sizes.length < rules.sizeMinHistory) continue;
    const usual = median(sizes);
    if (usual > 0 && cur.size >= rules.revengeSizeMultiple * usual) hits.set(cur, { kind: "revenge", cost: -cur.profit });
  }

  // Overtrading: needs dates. Trades past the Nth of one day that lost.
  const byDay = new Map();
  for (const t of list.filter((x) => x.date)) {
    const k = dayKey(t);
    byDay.set(k, [...(byDay.get(k) || []), t]);
  }
  for (const day of byDay.values()) {
    day.sort((a, b) => a.date - b.date || a.order - b.order);
    day.slice(rules.overtradeAfter).forEach((t) => {
      if (t.profit < 0 && !hits.has(t)) hits.set(t, { kind: "overtrade", cost: -t.profit });
    });
  }

  // Held a loser: only the part above the usual loss. Needs a few losses to
  // know what "usual" is.
  const usualLoss = losses.length >= 3 ? median(losses.map((t) => -t.profit)) : null;
  if (usualLoss > 0) {
    for (const t of losses) {
      if (hits.has(t)) continue;
      if (-t.profit >= rules.bigLossMultiple * usualLoss) hits.set(t, { kind: "held_loser", cost: -t.profit - usualLoss });
    }
  }

  const leaks = LEAK_ORDER.map((kind) => {
    const mine = [...hits.entries()].filter(([, h]) => h.kind === kind);
    if (mine.length === 0) return null;
    const cost = mine.reduce((s, [, h]) => s + h.cost, 0);
    return {
      kind,
      label: LEAK_LABELS[kind],
      count: mine.length,
      cost: round2(cost),
      trades: mine.sort((a, b) => b[1].cost - a[1].cost).slice(0, MAX_TRADES_PER_LEAK).map(([t]) => brief(t)),
    };
  }).filter(Boolean).sort((a, b) => b.cost - a.cost);

  return {
    tradesRead: list.length,
    losingTrades: losses.length,
    totalLoss: round2(totalLoss),
    totalCost: round2(leaks.reduce((s, l) => s + l.cost, 0)),
    leaks,
    hasDates: list.some((t) => t.date),
    enoughTrades: list.length >= rules.minTrades,
  };
}

module.exports = { LEAK_LABELS, computeLeakScan, median, mergeTrades, normaliseTrade, parseTradeDate };
