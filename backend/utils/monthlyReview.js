"use strict";

// Elite Monthly Review — deterministic part (Phase 3, T12). Every number is
// computed here from the month's own data with existing engines; the AI only
// writes prose about this snapshot (services/monthlyReviewService).
//
// Reused engines:
//   performance          utils/metricEngine  calculatePerformanceMetrics
//   execution quality    utils/executionReport (T11)
//   psychology cost      utils/psychologyCost (on net-P&L rows, withNetPnL)
//   psychology score     utils/metricEngine  calculatePsychologyScore
//   behaviour patterns   utils/patternDetection (on net-P&L rows)

const { calculatePerformanceMetrics, calculatePsychologyScore, round, withNetPnL } = require("./metricEngine");
const { computeExecutionReport } = require("./executionReport");
const { computePsychologyCost } = require("./psychologyCost");
const { computePatternDetection } = require("./patternDetection");

const MONTHLY_REVIEW_VERSION = 1;
const MONTHLY_PROMPT_VERSION = "monthly-v1";
const MIN_TRADES_FOR_REVIEW = 3;
const NON_EXECUTED_STATUS = new Set(["pending", "processing", "failed"]);

const finiteOr = (v, fallback = null) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

function executed(trades) {
  return (Array.isArray(trades) ? trades : []).filter((t) => t && !NON_EXECUTED_STATUS.has(t.status));
}

function closed(trades) {
  return trades.filter((t) => t.profit !== null && t.profit !== undefined && t.profit !== "" && Number.isFinite(Number(t.profit)));
}

function performanceBlock(perf) {
  return {
    trades: perf.totalTrades,
    wins: perf.wins,
    losses: perf.losses,
    winRate: perf.winRate,
    grossPnL: perf.grossPnL,
    fees: perf.fees,
    netPnL: perf.netPnL,
    avgWin: perf.avgWin,
    avgLoss: perf.avgLoss,
    profitFactor: perf.profitFactor === Infinity ? null : perf.profitFactor,
    expectancy: perf.expectancy,
    bestTrade: perf.bestTrade ? { pair: perf.bestTrade.pair, profit: round(perf.bestTrade.profit) } : null,
    worstTrade: perf.worstTrade ? { pair: perf.worstTrade.pair, profit: round(perf.worstTrade.profit) } : null,
  };
}

function reflectionBlock(reflections = []) {
  const submitted = reflections.filter((r) => !r.skipped);
  const planDays = submitted.filter((r) => ["yes", "partly", "no"].includes(r.followedPlan));
  const moods = submitted.map((r) => Number(r.mood)).filter(Number.isFinite);
  return {
    submittedDays: submitted.length,
    skippedDays: reflections.length - submitted.length,
    planAdherencePct: planDays.length ? round((planDays.filter((r) => r.followedPlan === "yes").length / planDays.length) * 100, 1) : null,
    avgMood: moods.length ? round(moods.reduce((s, m) => s + m, 0) / moods.length, 1) : null,
  };
}

function missionBlock(missions = []) {
  return {
    completed: missions.length,
    names: missions.slice(0, 5).map((m) => m.missionSnapshot?.name).filter(Boolean),
  };
}

// Deterministic, data-backed recommendations (at most 5), worst first.
function buildRecommendations(s) {
  const out = [];
  const leak = s.psychology?.topLeaks?.[0];
  if (leak && finiteOr(leak.cost ?? leak.netPnL) !== null && (leak.cost ?? leak.netPnL) < 0) {
    out.push({ area: "psychology", title: `Reduce "${leak.label || leak.name}" trades`, evidence: `It cost ${Math.abs(round(leak.cost ?? leak.netPnL))} this month.` });
  }
  const sl = s.execution?.stopLoss;
  if (sl && sl.evaluatedLosses >= 2 && sl.respectedRate !== null && sl.respectedRate < 80) {
    out.push({ area: "execution", title: "Honour your stop loss", evidence: `Only ${sl.respectedRate}% of evaluated losing trades exited at or near the stop.` });
  }
  if (sl && sl.setRate < 80 && s.sample.trades >= MIN_TRADES_FOR_REVIEW) {
    out.push({ area: "execution", title: "Set a stop on every trade", evidence: `${sl.setRate}% of trades had a stop loss.` });
  }
  const tp = s.execution?.takeProfit;
  if (tp && tp.evaluatedWins >= 2 && tp.reachedRate !== null && tp.reachedRate < 50) {
    out.push({ area: "execution", title: "Let planned winners reach the target", evidence: `${tp.reachedRate}% of evaluated winners reached the target (average ${tp.avgTargetCapturedPct}% captured).` });
  }
  const worstSetup = (s.execution?.bySetup || []).filter((g) => g.trades >= 3 && g.netPnL < 0).sort((a, b) => a.netPnL - b.netPnL)[0];
  if (worstSetup) {
    out.push({ area: "strategy", title: `Review the ${worstSetup.name} setup`, evidence: `${worstSetup.trades} trades, ${worstSetup.winRate}% win rate, net ${worstSetup.netPnL}.` });
  }
  const drag = s.execution?.costDrag?.dragPctOfGross;
  if (finiteOr(drag) !== null && drag > 30) {
    out.push({ area: "costs", title: "Cut cost drag", evidence: `Costs took ${drag}% of gross P&L.` });
  }
  const plan = s.reflections?.planAdherencePct;
  if (finiteOr(plan) !== null && plan < 60) {
    out.push({ area: "discipline", title: "Follow the plan more often", evidence: `You reported following your plan on ${plan}% of reflected days.` });
  }
  return out.slice(0, 5);
}

/**
 * The full deterministic snapshot for one user, market and month.
 * `trades` / `previousTrades`: analyticsSnapshotService.loadTrades output.
 */
function buildMonthlySnapshot({ month, marketType, range, trades = [], previousTrades = [], reflections = [], missions = [] }) {
  const rows = executed(trades);
  const closedRows = closed(rows);
  const netRows = withNetPnL(rows, marketType);
  const perf = calculatePerformanceMetrics(closedRows, marketType);
  const prevPerf = calculatePerformanceMetrics(closed(executed(previousTrades)), marketType);
  const exec = computeExecutionReport(rows, { marketType, period: month, range });
  const tradingDays = new Set(rows.map((t) => new Date(t.effectiveTradeDate || t.tradeDate || t.createdAt || 0).toISOString().slice(0, 10))).size;

  const sufficient = closedRows.length >= MIN_TRADES_FOR_REVIEW;
  const psychologyCost = sufficient ? computePsychologyCost(netRows) : null;
  const patterns = sufficient ? computePatternDetection(netRows, marketType) : null;

  const snapshot = {
    month,
    marketType,
    range,
    sample: { trades: rows.length, closedTrades: closedRows.length, tradingDays },
    sufficientData: sufficient,
    minTradesForReview: MIN_TRADES_FOR_REVIEW,
    performance: performanceBlock(perf),
    vsPreviousMonth: {
      trades: prevPerf.totalTrades,
      netPnL: prevPerf.netPnL,
      winRate: prevPerf.winRate,
      deltas: {
        trades: perf.totalTrades - prevPerf.totalTrades,
        netPnL: round(perf.netPnL - prevPerf.netPnL),
        winRate: round(perf.winRate - prevPerf.winRate, 1),
      },
    },
    execution: {
      qualityDistribution: exec.qualityDistribution,
      riskReward: exec.riskReward,
      breakeven: exec.breakeven,
      costDrag: exec.costDrag,
      stopLoss: exec.stopLoss,
      takeProfit: exec.takeProfit,
      bySetup: exec.bySetup.slice(0, 5),
      bySession: exec.bySession.slice(0, 5),
    },
    psychology: psychologyCost
      ? {
          psychologyScore: calculatePsychologyScore(netRows),
          psychologyCostScore: psychologyCost.psychologyCostScore,
          totalPsychologyCost: psychologyCost.totalPsychologyCost,
          topLeaks: (psychologyCost.topLeaks || []).slice(0, 3),
          trackedTrades: psychologyCost.trackedTrades,
        }
      : null,
    patterns: patterns && !patterns.insufficient
      ? {
          topPositive: patterns.summary?.topPositivePattern || null,
          topNegative: patterns.summary?.topNegativePattern || null,
        }
      : null,
    reflections: reflectionBlock(reflections),
    missions: missionBlock(missions),
  };
  snapshot.recommendations = buildRecommendations(snapshot);
  return snapshot;
}

// Used when the AI is unavailable, fails, or its answer is unusable, and when
// the month has too little data for a review.
function buildFallbackSummary(snapshot) {
  const p = snapshot.performance;
  const d = snapshot.vsPreviousMonth?.deltas || {};
  if (!snapshot.sufficientData) {
    return {
      headline: "Not enough trades for a monthly review",
      narrative: `${snapshot.sample.closedTrades} closed trade${snapshot.sample.closedTrades === 1 ? "" : "s"} in ${snapshot.month}. A review needs at least ${snapshot.minTradesForReview}.`,
      wins: [],
      focusAreas: [],
      nextMonthPlan: ["Log every trade, including stop, target and exit", "Complete your evening reflection on trading days"],
    };
  }
  const direction = d.netPnL > 0 ? "up" : d.netPnL < 0 ? "down" : "flat";
  const wins = [];
  if (p.netPnL > 0) wins.push(`Net P&L of ${p.netPnL} across ${p.trades} trades.`);
  const best = snapshot.patterns?.topPositive;
  if (best?.description) wins.push(`What worked: ${best.description}.`);
  if (snapshot.execution?.stopLoss?.respectedRate >= 80) wins.push(`Stops honoured on ${snapshot.execution.stopLoss.respectedRate}% of evaluated losses.`);
  return {
    headline: `${snapshot.month}: ${p.trades} trades, ${p.winRate}% win rate, net ${p.netPnL}`,
    narrative: `Net P&L was ${p.netPnL} (${direction} ${Math.abs(d.netPnL || 0)} on the previous month) with a ${p.winRate}% win rate and costs of ${p.fees}.`,
    wins: wins.slice(0, 3),
    focusAreas: snapshot.recommendations.slice(0, 3).map((r) => ({ title: r.title, evidence: r.evidence, action: r.title })),
    nextMonthPlan: snapshot.recommendations.slice(0, 3).map((r) => r.title),
  };
}

module.exports = {
  MIN_TRADES_FOR_REVIEW,
  MONTHLY_PROMPT_VERSION,
  MONTHLY_REVIEW_VERSION,
  buildFallbackSummary,
  buildMonthlySnapshot,
  buildRecommendations,
};
