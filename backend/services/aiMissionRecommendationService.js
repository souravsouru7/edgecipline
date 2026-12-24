"use strict";

/**
 * Mission picks: up to 3 missions chosen from the trader's own trades.
 *
 * Rule-based, no AI call. This file only loads and saves; the choosing lives in
 * utils/missionPicks.js (pure, unit-tested).
 *
 * Plans: Free and Starter pick from the basic set, Pro from every mission,
 * Elite also gets a personal target that follows how often the habit slips.
 */

const IndianTrade = require("../models/IndianTrade");
const Trade = require("../models/Trade");
const User = require("../models/Users");
const DailyReflection = require("../models/DailyReflection");
const WeeklyReport = require("../models/WeeklyReport");
const MissionTemplate = require("../models/MissionTemplate");
const MissionAssignment = require("../models/MissionAssignment");
const { assignMission, resolveMissionLevel } = require("./missionService");
const { dayKeyInTz, getUserTimezone } = require("./streak.service");
const { visibleForexQuery } = require("../repositories/trade.repository");
const { canUseLevel, personalisedCoachLine, personalisedTarget, templateLevel } = require("../utils/missionTiers");
const { habitOf, pickMissions } = require("../utils/missionPicks");
const { HABIT_FIELDS } = require("../utils/tradeHabits");
const { logger } = require("../utils/logger");

const DEFAULT_LOOKBACK_DAYS = 30;
const MAX_TRADES = 2000; // newest first; far above any real 30-day journal
const DAY_MS = 24 * 60 * 60 * 1000;
const OPEN = ["available", "accepted", "active"];

/** The trader's recent record, by the day each trade happened. */
async function loadRecord(userId, lookbackDays, now = new Date()) {
  const since = new Date(now.getTime() - lookbackDays * DAY_MS);
  // An old trade imported today is not a recent trade. No date: when it was saved.
  const recent = { $or: [{ tradeDate: { $gte: since } }, { tradeDate: null, createdAt: { $gte: since } }] };
  const load = (Model, query) => Model.find(query).select(HABIT_FIELDS).sort({ tradeDate: -1, createdAt: -1 }).limit(MAX_TRADES).lean();
  const tz = await getUserTimezone(userId);
  const [forex, indian, reflections, reports, user] = await Promise.all([
    load(Trade, visibleForexQuery(userId, recent)),
    load(IndianTrade, { user: userId, deletedAt: null, ...recent }),
    DailyReflection.find({ user: userId, day: { $gte: dayKeyInTz(since, tz) }, skipped: { $ne: true } })
      .select("day mood confidence followedPlan").lean(),
    WeeklyReport.find({ user: userId, createdAt: { $gte: since } }).select("weekEnd").lean(),
    User.findById(userId).select("riskLimits").lean(),
  ]);

  const all = [...forex, ...indian];
  const first = Math.min(...all.map((t) => new Date(t.tradeDate || t.createdAt).getTime()));
  // A trader who started 10 days ago has had one week to review, not four.
  const expected = all.length ? Math.floor((now.getTime() - first) / (7 * DAY_MS)) : 0;
  // Forex and Indian reports of one week are one review.
  const done = new Set(reports.map((r) => Math.floor((now.getTime() - new Date(r.weekEnd).getTime()) / (7 * DAY_MS)))).size;

  return {
    trades: { Forex: forex, Indian_Market: indian },
    ctx: {
      now, lookbackDays,
      dayKey: (date) => dayKeyInTz(date, tz),
      reflections: new Map(reflections.map((r) => [r.day, r])),
      limits: user?.riskLimits || {},
      weekly: { expected, done: Math.min(done, expected) },
    },
  };
}

/**
 * Pick and save up to `maxRecommendations` missions. Earlier picks the trader
 * never started are replaced; running missions and their own are left alone.
 *
 * @returns {{ assigned, profile: { tradeCount, insufficient, needed }, foundWeakSpot, reason }}
 */
async function recommendMissions(userId, { maxRecommendations = 3, lookbackDays = DEFAULT_LOOKBACK_DAYS, user = null, now = new Date() } = {}) {
  const { level } = await resolveMissionLevel(userId, user);
  const [{ trades, ctx }, allTemplates, past] = await Promise.all([
    loadRecord(userId, lookbackDays, now),
    MissionTemplate.find({ isActive: true, ownerUser: null }).lean(),
    MissionAssignment.find({ user: userId })
      .select("template status isCustom recommendedBy missionSnapshot completedAt archivedAt").lean(),
  ]);

  // Picks waiting from last time: they don't block a new pick, they get replaced.
  const isOldPick = (a) => a.status === "available" && a.recommendedBy === "ai" && !a.isCustom;
  const oldPicks = past.filter(isOldPick);
  const history = past.filter((a) => !isOldPick(a)).map((a) => ({
    mission: a.missionSnapshot,
    templateId: a.template,
    status: OPEN.includes(a.status) ? "open" : a.status,
    at: a.completedAt || a.archivedAt || null,
  }));
  const templates = allTemplates.filter((t) => canUseLevel(level, templateLevel(t)));
  const result = pickMissions({ templates, trades, history, ctx, max: maxRecommendations });
  const profile = { tradeCount: result.tradeCount, insufficient: result.insufficient, needed: result.needed };

  if (result.insufficient) {
    return { assigned: [], profile, foundWeakSpot: false, reason: "Not enough trade data for personalized recommendations. Log more trades first." };
  }

  if (oldPicks.length) {
    await MissionAssignment.deleteMany({ _id: { $in: oldPicks.map((a) => a._id) }, user: userId, status: "available" });
  }

  const assigned = [];
  for (const [index, pick] of result.picks.entries()) {
    const { template, reason, rate } = pick;
    let personal = {};
    if (level === "custom") {
      // The more often it slips, the shorter the first target; no slip, a stretch.
      const target = personalisedTarget(template, result.foundWeakSpot ? Math.max(0.1, rate * 2) : 0.05);
      personal = {
        personalisation: { metric: habitOf(template)?.key || null, value: Math.round(rate * 1000) / 1000, baseTarget: template.target, target },
        snapshotOverrides: { target, coachMessage: personalisedCoachLine(template, reason, target) },
      };
    }
    try {
      assigned.push(await assignMission(userId, template._id, {
        recommendedBy: "ai", recommendationReason: reason, pickRank: index + 1, ...personal,
      }));
    } catch (err) {
      logger.warn("[Mission] Pick could not be saved", { userId, templateId: template._id, err: err.message });
    }
  }

  logger.info("[Mission] Picks updated", { userId, count: assigned.length, foundWeakSpot: result.foundWeakSpot });
  return { assigned, profile, foundWeakSpot: result.foundWeakSpot, reason: null };
}

/** What the picks would be based on right now, without saving anything. */
async function getUserBehaviorProfile(userId, lookbackDays = DEFAULT_LOOKBACK_DAYS) {
  const [{ trades, ctx }, templates] = await Promise.all([
    loadRecord(userId, lookbackDays),
    MissionTemplate.find({ isActive: true, ownerUser: null }).lean(),
  ]);
  const { tradeCount, insufficient, needed, foundWeakSpot, picks } = pickMissions({ templates, trades, ctx, max: templates.length });
  return {
    tradeCount, insufficient, needed,
    weakSpots: foundWeakSpot ? picks.map(({ habit, market, slips, known, rate, cost, reason }) => ({ habit, market, slips, known, rate, cost, reason })) : [],
  };
}

module.exports = { recommendMissions, getUserBehaviorProfile };
