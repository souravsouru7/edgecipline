"use strict";

// Execution report (Phase 3, T11). Deterministic — no AI. The complete report
// is computed once from one market's trades; the response is then shaped to
// the user's `executionReport` entitlement level:
//
//   basic     (Free / Starter)  trade-quality distribution, average R:R,
//                               breakeven rate, cost drag
//   advanced  (Pro)             + execution by setup and by session,
//                               stop-loss and take-profit adherence
//   detailed  (Elite)           + trade-by-trade execution table
//
// Reused calculations (no new formulas for these):
//   P&L / fees per market   utils/metricEngine  getTradePnLBreakdown,
//                           calculatePerformanceMetrics (wins, breakEven =
//                           stored P&L of exactly 0, gross / fees / net),
//                           calculateCostBreakdown
//   planned R:R             utils/riskReward    getPlannedRiskReward
//                           (direction-checked price plan, else the trader's
//                           selected ratio)
//   quality rating          the trade's own tradeQuality (Great / Average /
//                           Poor) — the self-rating the trade-quality analysis
//                           already uses

const {
  calculateCostBreakdown,
  calculatePerformanceMetrics,
  getTradePnLBreakdown,
  percent,
  round,
} = require("./metricEngine");
const { getPlannedRiskReward } = require("./riskReward");
const { requiredTierFor } = require("../services/entitlementService");

const LEVELS = ["basic", "advanced", "detailed"];
const QUALITY_BUCKETS = ["Great", "Average", "Poor"];
const MAX_TABLE_ROWS = 500;
const MAX_GROUPS = 20;
// Exit within 10% of the stop distance still counts as honouring the stop
// (slippage); within 5% of the target distance counts as reaching it.
const STOP_TOLERANCE = 0.1;
const TARGET_TOLERANCE = 0.05;
// Forex rows still being processed / failed OCR are not executed trades.
const NON_EXECUTED_STATUS = new Set(["pending", "processing", "failed"]);

const ADVANCED_SECTIONS = Object.freeze(["bySetup", "bySession", "stopLoss", "takeProfit"]);
const DETAILED_SECTIONS = Object.freeze(["trades"]);

function num(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function hasRecordedProfit(trade) {
  return num(trade?.profit) !== null;
}

function direction(trade) {
  if (trade?.type === "BUY") return 1;
  if (trade?.type === "SELL") return -1;
  return null;
}

// Per-trade execution facts, all derived from stored fields.
function analyseTrade(trade, marketType) {
  const dir = direction(trade);
  const entry = num(trade.entryPrice);
  const exit = num(trade.exitPrice);
  const stop = num(trade.stopLoss);
  const target = num(trade.takeProfit);
  const recorded = hasRecordedProfit(trade);
  const pnl = recorded ? getTradePnLBreakdown(trade, marketType) : null;
  const planned = getPlannedRiskReward(trade);

  const slSet = stop !== null && stop > 0;
  const tpSet = target !== null && target > 0;
  // The stop sits on the losing side of entry / the target on the winning side.
  const stopCoherent = dir !== null && entry !== null && slSet && (entry - stop) * dir > 0;
  const targetCoherent = dir !== null && entry !== null && tpSet && (target - entry) * dir > 0;
  const risk = stopCoherent ? Math.abs(entry - stop) : null;
  const reward = targetCoherent ? Math.abs(target - entry) : null;
  const moved = dir !== null && entry !== null && exit !== null ? (exit - entry) * dir : null;

  const isLoss = recorded && Number(trade.profit) < 0;
  const isWin = recorded && Number(trade.profit) > 0;

  let slRespected = null;
  if (isLoss && risk && moved !== null) slRespected = moved >= -risk * (1 + STOP_TOLERANCE);
  let tpReached = null;
  let targetCapturedPct = null;
  if (isWin && reward && moved !== null) {
    tpReached = moved >= reward * (1 - TARGET_TOLERANCE);
    targetCapturedPct = Math.max(0, Math.min(200, Math.round((moved / reward) * 100)));
  }

  return {
    trade,
    recorded,
    pnl,
    isWin,
    isLoss,
    isBreakeven: recorded && Number(trade.profit) === 0,
    plannedRR: planned ? round(planned.rr, 2) : null,
    plannedRRSource: planned ? planned.source : null,
    realisedR: risk && moved !== null ? round(moved / risk, 2) : null,
    slSet,
    slRespected,
    tpSet,
    tpReached,
    targetCapturedPct,
    quality: QUALITY_BUCKETS.includes(trade.tradeQuality) ? trade.tradeQuality : null,
  };
}

function average(values) {
  const list = values.filter((v) => v !== null && Number.isFinite(v));
  return list.length ? round(list.reduce((s, v) => s + v, 0) / list.length, 2) : null;
}

function qualityDistribution(rows) {
  const total = rows.length;
  const out = {};
  for (const bucket of QUALITY_BUCKETS) {
    const inBucket = rows.filter((r) => r.quality === bucket);
    const closed = inBucket.filter((r) => r.recorded);
    out[bucket] = {
      count: inBucket.length,
      pct: percent(inBucket.length, total),
      winRate: closed.length ? percent(closed.filter((r) => r.isWin).length, closed.length) : null,
      netPnL: round(closed.reduce((s, r) => s + r.pnl.net, 0)),
    };
  }
  const unrated = rows.filter((r) => r.quality === null).length;
  out.unrated = { count: unrated, pct: percent(unrated, total) };
  return out;
}

function riskRewardBlock(rows) {
  const planned = rows.map((r) => r.plannedRR).filter((v) => v !== null);
  const realised = rows.map((r) => r.realisedR).filter((v) => v !== null);
  return {
    avgPlannedRR: average(planned),
    plannedCount: planned.length,
    avgRealisedR: average(realised),
    realisedCount: realised.length,
  };
}

function costDragBlock(perf, closedTrades, marketType) {
  const fees = perf.fees;
  const gross = perf.grossPnL;
  return {
    totalFees: fees,
    grossPnL: gross,
    netPnL: perf.netPnL,
    feesPerTrade: perf.totalTrades ? round(fees / perf.totalTrades) : 0,
    // Share of gross P&L consumed by costs; null when gross is 0.
    dragPctOfGross: gross ? round((fees / Math.abs(gross)) * 100, 1) : null,
    breakdown: calculateCostBreakdown(closedTrades, marketType),
  };
}

function groupBlock(rows, keyOf) {
  const groups = new Map();
  for (const r of rows) {
    const key = String(keyOf(r.trade) || "").trim() || "Untagged";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  return [...groups.entries()]
    .map(([name, list]) => {
      const closed = list.filter((r) => r.recorded);
      const evaluatedStops = list.filter((r) => r.slRespected !== null);
      return {
        name,
        trades: list.length,
        winRate: closed.length ? percent(closed.filter((r) => r.isWin).length, closed.length) : null,
        netPnL: round(closed.reduce((s, r) => s + r.pnl.net, 0)),
        breakevenRate: closed.length ? percent(closed.filter((r) => r.isBreakeven).length, closed.length) : null,
        avgPlannedRR: average(list.map((r) => r.plannedRR)),
        avgRealisedR: average(list.map((r) => r.realisedR)),
        stopLossSetRate: percent(list.filter((r) => r.slSet).length, list.length),
        stopRespectedRate: evaluatedStops.length ? percent(evaluatedStops.filter((r) => r.slRespected).length, evaluatedStops.length) : null,
      };
    })
    .sort((a, b) => b.trades - a.trades || a.name.localeCompare(b.name))
    .slice(0, MAX_GROUPS);
}

function stopLossBlock(rows) {
  const evaluated = rows.filter((r) => r.slRespected !== null);
  const respected = evaluated.filter((r) => r.slRespected).length;
  return {
    setCount: rows.filter((r) => r.slSet).length,
    setRate: percent(rows.filter((r) => r.slSet).length, rows.length),
    evaluatedLosses: evaluated.length,
    respected,
    respectedRate: evaluated.length ? percent(respected, evaluated.length) : null,
    overshoots: evaluated.length - respected,
  };
}

function takeProfitBlock(rows) {
  const evaluated = rows.filter((r) => r.tpReached !== null);
  const reached = evaluated.filter((r) => r.tpReached).length;
  return {
    setCount: rows.filter((r) => r.tpSet).length,
    setRate: percent(rows.filter((r) => r.tpSet).length, rows.length),
    evaluatedWins: evaluated.length,
    reached,
    reachedRate: evaluated.length ? percent(reached, evaluated.length) : null,
    closedEarly: evaluated.length - reached,
    avgTargetCapturedPct: average(evaluated.map((r) => r.targetCapturedPct)),
  };
}

function tradeRow(r) {
  const t = r.trade;
  return {
    id: t._id ? String(t._id) : null,
    date: t.effectiveTradeDate || t.tradeDate || t.createdAt || null,
    symbol: t.pair || t.stockSymbol || null,
    side: t.type || null,
    session: t.session || null,
    setup: t.strategy || null,
    quality: r.quality,
    entry: num(t.entryPrice),
    exit: num(t.exitPrice),
    stopLoss: num(t.stopLoss),
    takeProfit: num(t.takeProfit),
    plannedRR: r.plannedRR,
    realisedR: r.realisedR,
    stopLossSet: r.slSet,
    stopRespected: r.slRespected,
    takeProfitSet: r.tpSet,
    targetReached: r.tpReached,
    targetCapturedPct: r.targetCapturedPct,
    grossPnL: r.pnl ? round(r.pnl.gross) : null,
    fees: r.pnl ? round(r.pnl.fees) : null,
    netPnL: r.pnl ? round(r.pnl.net) : null,
  };
}

/**
 * The complete (detailed) report. `trades` must already be one user's trades
 * for one market and period (analyticsSnapshotService.loadTrades).
 */
function computeExecutionReport(trades = [], { marketType = "Forex", period = null, range = null } = {}) {
  const executed = (Array.isArray(trades) ? trades : []).filter((t) => t && !NON_EXECUTED_STATUS.has(t.status));
  const rows = executed.map((t) => analyseTrade(t, marketType));
  const closedTrades = executed.filter(hasRecordedProfit);
  const perf = calculatePerformanceMetrics(closedTrades, marketType);

  const newestFirst = [...rows].sort((a, b) => {
    const at = new Date(a.trade.effectiveTradeDate || a.trade.tradeDate || a.trade.createdAt || 0).getTime();
    const bt = new Date(b.trade.effectiveTradeDate || b.trade.tradeDate || b.trade.createdAt || 0).getTime();
    return bt - at;
  });

  return {
    marketType,
    period,
    range,
    sample: {
      totalTrades: rows.length,
      closedTrades: closedTrades.length,
      openOrUnrecorded: rows.length - closedTrades.length,
    },
    qualityDistribution: qualityDistribution(rows),
    riskReward: riskRewardBlock(rows),
    breakeven: {
      count: perf.breakEven,
      rate: percent(perf.breakEven, perf.totalTrades),
      closedTrades: perf.totalTrades,
    },
    costDrag: costDragBlock(perf, closedTrades, marketType),
    bySetup: groupBlock(rows, (t) => t.strategy),
    bySession: groupBlock(rows, (t) => t.session),
    stopLoss: stopLossBlock(rows),
    takeProfit: takeProfitBlock(rows),
    trades: newestFirst.slice(0, MAX_TABLE_ROWS).map(tradeRow),
    tradesTruncated: rows.length > MAX_TABLE_ROWS,
  };
}

function normalizeLevel(level) {
  return LEVELS.includes(level) ? level : "basic";
}

// Same keys at every level (null when not included) so clients never meet a
// missing key, plus a tierLimits block saying what the next tier adds.
function shapeExecutionReport(report, level) {
  const lvl = normalizeLevel(level);
  const nextLevel = LEVELS[LEVELS.indexOf(lvl) + 1] || null;
  const hidden = lvl === "basic" ? [...ADVANCED_SECTIONS, ...DETAILED_SECTIONS] : lvl === "advanced" ? [...DETAILED_SECTIONS] : [];
  const shaped = { ...report, level: lvl };
  for (const key of hidden) shaped[key] = null;
  if (hidden.includes("trades")) shaped.tradesTruncated = null;
  shaped.tierLimits = {
    feature: "executionReport",
    level: lvl,
    nextLevel,
    upgradeTier: nextLevel ? requiredTierFor("executionReport", nextLevel) : null,
    hidden,
    unlocks: nextLevel === "advanced"
      ? ["Execution by setup", "Execution by session", "Stop-loss adherence", "Take-profit adherence"]
      : nextLevel === "detailed"
      ? ["Trade-by-trade execution table"]
      : [],
  };
  return shaped;
}

module.exports = {
  LEVELS,
  MAX_TABLE_ROWS,
  analyseTrade,
  computeExecutionReport,
  shapeExecutionReport,
};
