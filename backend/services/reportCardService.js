"use strict";

// Loads one month for the Monthly Report Card (Starter+) and hands it to the
// pure builder in utils/reportCard. Trades are per market; the Mind Score is
// per user (it is not split by market).

const MindScoreDaily = require("../models/MindScoreDaily");
const { loadTrades } = require("./analyticsSnapshotService");
const { buildReportCard } = require("../utils/reportCard");

async function lastScoreBefore(userId, dayExclusive, dayFromInclusive = null) {
  const day = dayFromInclusive ? { $gte: dayFromInclusive, $lt: dayExclusive } : { $lt: dayExclusive };
  const row = await MindScoreDaily.findOne({ user: userId, day, score: { $ne: null } })
    .sort({ day: -1 })
    .select({ score: 1, day: 1 })
    .lean();
  return row ? row.score : null;
}

async function getReportCard({ userId, marketType, range, now = new Date() }) {
  const startDay = range.start.toISOString().slice(0, 10);
  const endDay = range.end.toISOString().slice(0, 10);
  const [trades, mindScore, previousMindScore] = await Promise.all([
    loadTrades({ userId, market: marketType, dateRange: { from: range.start, to: new Date(range.end.getTime() - 1) } }),
    lastScoreBefore(userId, endDay, startDay),
    lastScoreBefore(userId, startDay),
  ]);
  return buildReportCard({ month: range.month, marketType, trades, mindScore, previousMindScore, now });
}

module.exports = { getReportCard };
