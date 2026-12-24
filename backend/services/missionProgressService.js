"use strict";

/**
 * Mission Progress Service
 *
 * Updates MissionAssignment.currentProgress whenever a trade is saved,
 * updated, or deleted. Also handles day-based and reflection-based missions.
 *
 * Integration hooks:
 *   - onTradeSaved(userId, trade, { market }) — new trades and edits
 *   - onTradeDeleted(userId, trade)
 *   - onReflectionSaved(userId, reflection, tradingDayKey)
 *   - onWeeklyReportSaved(userId, weekKey)
 *   - evaluateDayBasedMissions(userId, dayKey) — called by cron
 */

const MissionAssignment = require("../models/MissionAssignment");
const DailyReflection = require("../models/DailyReflection");
const { completeMission } = require("./missionService");
const { sendMissionNotification } = require("./missionNotificationService");
const { dayKeyInTz, getUserTimezone } = require("./streak.service");
const { logger } = require("../utils/logger");
const habits = require("../utils/tradeHabits");
const { setupScoreMinFor } = require("../utils/missionTiers");
const { getDayRange, zonedTimeToUtc } = require("../utils/timezone");

// Cap on stored progress events per assignment
const MAX_PROGRESS_EVENTS = 200;

// ─── 30-Day Discipline Programme guards ──────────────────────────────────────
// Open the programme's due weeks before counting, so a trade or reflection on
// the day a week opens counts even if the trader never visited Missions.
// Lazy require: disciplineProgrammeService loads missionService too.
async function advanceProgramme(userId) {
  await require("./disciplineProgrammeService").advanceForUser(userId);
}

// A programme week counts only what happened on or after the day it opened:
// a back-dated trade or an old reflection re-saved later never counts.
// (Other missions keep their existing behaviour.)
function beforeWeekOpened(assignment, when, tz) {
  if (assignment.recommendedBy !== "programme" || !assignment.startedAt) return false;
  const day = typeof when === "string" ? when : dayKeyInTz(when, tz);
  return Boolean(day) && day < dayKeyInTz(assignment.startedAt, tz);
}
// Elite lapsed mid-programme: the programme pauses. Its weeks keep their
// progress but count nothing until the plan is back.
async function programmeAllowed(userId) {
  const user = await require("../models/Users").findById(userId).lean();
  return Boolean(user) && require("./entitlementService").hasFeatureLevel(user, "disciplineProgramme", true);
}

// One check per hook call: returns skip(assignment, when) for programme weeks
// (paused, or the trade/day is from before the week opened). Other missions
// are never skipped. Loads the timezone and plan only when a week is present.
async function programmeGuard(userId, assignments) {
  if (!assignments.some((a) => a.recommendedBy === "programme")) return () => false;
  const [tz, allowed] = await Promise.all([getUserTimezone(userId), programmeAllowed(userId)]);
  return (assignment, when) => assignment.recommendedBy === "programme" && (!allowed || beforeWeekOpened(assignment, when, tz));
}
const tradeMoment = (trade) => trade.tradeDate || trade.effectiveTradeDate || trade.createdAt || new Date();

// ─── Optimistic-concurrency retry ────────────────────────────────────────────
// Mongoose's `optimisticConcurrency: true` on the schema throws a VersionError
// when two concurrent saves race on the same document. Rather than merging stale
// state, we reload and re-run the entire mutation function on the fresh document.
const MAX_SAVE_RETRIES = 3;

function isVersionConflict(err) {
  return (
    err.name === "VersionError" ||
    (err.name === "MongoServerError" && err.code === 112)
  );
}

/**
 * Run `mutateFn(assignment)` then save, retrying on VersionError by reloading
 * the document and re-running the mutation from scratch.
 *
 * @param {mongoose.Document} assignment   - Live Mongoose document to mutate
 * @param {Function}          mutateFn     - async (doc) => void; modifies doc in place
 */
async function retryOnConflict(assignment, mutateFn) {
  for (let attempt = 0; attempt < MAX_SAVE_RETRIES; attempt++) {
    try {
      await mutateFn(assignment);
      await assignment.save();
      return;
    } catch (err) {
      if (!isVersionConflict(err) || attempt === MAX_SAVE_RETRIES - 1) throw err;

      logger.debug("[MissionProgress] Version conflict — reloading and retrying", {
        assignmentId: assignment._id,
        attempt: attempt + 1,
      });

      const fresh = await MissionAssignment.findById(assignment._id);
      if (!fresh) return; // deleted mid-flight
      // Replace the local document reference with the fresh one for next loop
      Object.assign(assignment, fresh.toObject());
      assignment.__v = fresh.__v;
    }
  }
}

// ─── Validation functions (per validationType) ────────────────────────────────

/**
 * Returns { passed, reason } for one trade against a mission's snapshot.
 * passed is true / false, or null when the trade says nothing about this habit
 * ("not known"): a null neither adds to a streak nor breaks it.
 *
 * ctx: { reflection, accountSize } for the trade's day and market (optional).
 */
function validateTradeForMission(trade, snapshot, { reflection = null, accountSize = null } = {}) {
  const { validationType } = snapshot;
  const validationConfig = snapshot.validationConfig || {};

  switch (validationType) {
    case "risk_per_trade": {
      const rp = habits.riskPercentOf(trade, accountSize);
      const max = validationConfig.riskPercentMax ?? 1.0;
      if (rp === null) {
        return { passed: null, reason: accountSize ? "Stop or exit missing, risk not known" : "Account size not set, risk not known" };
      }
      // A hair of slack: P&L and prices are rounded, so 1.00% can read 1.02%.
      return rp <= max + 0.05
        ? { passed: true, reason: `Risk ${rp.toFixed(2)}% ≤ ${max}%` }
        : { passed: false, reason: `Risk ${rp.toFixed(2)}% exceeds ${max}%` };
    }

    case "stop_loss_required": {
      const set = habits.stopLossSet(trade);
      if (set === null) return { passed: null, reason: "Quick log, stop loss not known" };
      return set
        ? { passed: true, reason: "Stop loss placed" }
        : { passed: false, reason: "No stop loss" };
    }

    case "risk_reward_minimum": {
      const rr = habits.riskRewardOf(trade);
      const min = validationConfig.rrMin ?? 1.5;
      if (rr === null) return { passed: null, reason: "R:R not recorded" };
      return rr >= min
        ? { passed: true, reason: `R:R ${rr.toFixed(2)} ≥ ${min}` }
        : { passed: false, reason: `R:R ${rr.toFixed(2)} < ${min}` };
    }

    case "checklist_every_trade": {
      const min = setupScoreMinFor(snapshot);
      if (min !== null) {
        const score = habits.setupScoreOf(trade);
        if (score === null) return { passed: null, reason: "No setup score on this trade" };
        return score >= min
          ? { passed: true, reason: `Setup score ${Math.round(score)}% ≥ ${min}%` }
          : { passed: false, reason: `Setup score ${Math.round(score)}% < ${min}%` };
      }
      const used = habits.checklistUsed(trade);
      if (used === null) return { passed: null, reason: "Quick log, checklist not known" };
      return used
        ? { passed: true, reason: "Checklist completed" }
        : { passed: false, reason: "No checklist used" };
    }

    case "lesson_on_loss": {
      const written = habits.lessonWritten(trade);
      if (written === null) return { passed: null, reason: "Not a losing trade" };
      return written
        ? { passed: true, reason: "Lesson note added" }
        : { passed: false, reason: "No lesson note on losing trade" };
    }

    // Empty fields are exactly what this one checks, so empty is a fail. Filling
    // them in later (on the trade or in the day's reflection) turns it around.
    case "psychology_fields_complete": {
      const complete = habits.moodOf(trade, reflection) !== null && habits.confidenceOf(trade, reflection) !== null;
      return complete
        ? { passed: true, reason: "Mood and confidence filled in" }
        : { passed: false, reason: "Mood or confidence is empty" };
    }

    case "plan_adherence": {
      const followed = habits.planFollowed(trade, reflection);
      if (followed === null) return { passed: null, reason: "Plan not recorded" };
      return followed
        ? { passed: true, reason: "Plan followed" }
        : { passed: false, reason: "Plan not followed" };
    }

    case "high_confidence_only": {
      const confidence = habits.confidenceOf(trade, reflection);
      const min = validationConfig.confidenceMin ?? 4;
      if (confidence === null) return { passed: null, reason: "Confidence not recorded" };
      return confidence >= min
        ? { passed: true, reason: `Confidence ${confidence}/5` }
        : { passed: false, reason: `Confidence ${confidence}/5, below ${min}` };
    }

    case "calm_mood_percentage": {
      const mood = habits.moodOf(trade, reflection);
      if (mood === null) return { passed: null, reason: "Mood not recorded" };
      return { passed: mood >= (validationConfig.moodMin ?? 4), reason: `Mood ${mood}/5` };
    }

    default:
      return { passed: null, reason: "Not a trade-level mission" };
  }
}

// ─── What a trade-level mission may need besides the trade ───────────────────

const TRADE_MODES = ["consecutive_trades", "total_trades", "percentage"];
const DAY_MODES = ["consecutive_days", "total_days"];
// Trade missions that read the day's reflection when the trade itself is silent.
const REFLECTION_TYPES = ["plan_adherence", "high_confidence_only", "calm_mood_percentage", "psychology_fields_complete"];
const typeOf = (a) => a.missionSnapshot?.validationType;
const isTradeMode = (a) => TRADE_MODES.includes(a.missionSnapshot?.progressMode);

async function accountSizeOf(userId, market) {
  const user = await require("../models/Users").findById(userId).select("riskLimits").lean();
  const size = Number(user?.riskLimits?.[market]?.accountSize);
  return size > 0 ? size : null;
}

// Loads only what the running missions actually use.
async function tradeContext(userId, trade, market, assignments) {
  const types = new Set(assignments.map(typeOf));
  const [reflection, accountSize] = await Promise.all([
    REFLECTION_TYPES.some((t) => types.has(t))
      ? getUserTimezone(userId).then((tz) => DailyReflection.findOne({ user: userId, day: dayKeyInTz(tradeMoment(trade), tz) }).lean())
      : null,
    types.has("risk_per_trade") ? accountSizeOf(userId, market) : null,
  ]);
  return { reflection, accountSize };
}

// ─── Progress writer ──────────────────────────────────────────────────────────

async function pushProgressEvent(assignment, event) {
  const events = assignment.progressEvents || [];
  events.push(event);
  // Evict oldest events beyond cap
  if (events.length > MAX_PROGRESS_EVENTS) {
    events.splice(0, events.length - MAX_PROGRESS_EVENTS);
  }
  assignment.progressEvents = events;
}

const isGraded = (e) => e.eventType !== "rollback";

function currentRun(events) {
  let run = 0;
  for (const e of events || []) {
    if (!isGraded(e)) continue;
    run = e.passed !== false ? run + 1 : 0;
  }
  return run;
}

// Move the counters when one trade's grade changes. `from` / `to` are
// true / false, or null for "not counted".
function shiftCounters(assignment, from, to) {
  const mode = assignment.missionSnapshot.progressMode;
  if (mode === "consecutive_trades") {
    assignment.consecutiveCount = currentRun(assignment.progressEvents);
    assignment.currentProgress = assignment.consecutiveCount;
  } else if (mode === "total_trades") {
    assignment.currentProgress = Math.max(0, assignment.currentProgress + (to === true) - (from === true));
  } else if (mode === "percentage") {
    assignment.percentDenominator = Math.max(0, assignment.percentDenominator + (to !== null) - (from !== null));
    assignment.percentNumerator = Math.max(0, assignment.percentNumerator + (to === true) - (from === true));
    // Progress = trades evaluated so far
    assignment.currentProgress = assignment.percentDenominator;
  }
}

/**
 * Grade one trade on one mission. Safe to call again for the same trade: an
 * edit (or a reflection written later) changes that trade's own place in the
 * record instead of adding a second one. Returns true when anything changed.
 */
async function applyTradeProgress(assignment, trade, validation) {
  const { passed, reason } = validation;
  const id = String(trade._id);
  const events = assignment.progressEvents || [];
  const index = events.findIndex((e) => isGraded(e) && String(e.referenceId) === id);
  const seen = assignment.processedTradeIds.some((x) => String(x) === id);

  if (index >= 0) {
    const before = events[index].passed !== false;
    if (passed === null) {
      // The edit removed the answer: this trade no longer counts either way.
      events.splice(index, 1);
      assignment.processedTradeIds = assignment.processedTradeIds.filter((x) => String(x) !== id);
    } else if (passed === before) {
      return false;
    } else {
      events[index].passed = passed;
      events[index].eventType = passed ? "trade_pass" : "trade_fail";
      events[index].delta = passed ? 1 : 0;
      events[index].reason = reason;
    }
    assignment.progressEvents = events;
    shiftCounters(assignment, before, passed);
    if (passed !== null) events[index].progressAfter = assignment.currentProgress;
    return true;
  }

  if (passed === null) return false;
  if (seen) {
    // Counted before but its record is gone. "Total" missions used to keep no
    // record of a failed trade, so an edit that fixes one can still count it.
    // In a full log it may be an old pass that was dropped: leave it alone.
    const wasFail = assignment.missionSnapshot.progressMode === "total_trades" && events.length < MAX_PROGRESS_EVENTS;
    if (!wasFail || !passed) return false;
  } else {
    // A trade logged before the mission began is not part of it.
    if (trade.createdAt && assignment.startedAt && new Date(trade.createdAt) < new Date(assignment.startedAt)) return false;
    assignment.processedTradeIds.push(trade._id);
  }

  await pushProgressEvent(assignment, {
    eventType: passed ? "trade_pass" : "trade_fail",
    referenceId: trade._id,
    delta: passed ? 1 : 0,
    progressAfter: 0,
    passed,
    reason,
  });
  const run = assignment.consecutiveCount || 0;
  shiftCounters(assignment, null, passed);
  if (assignment.missionSnapshot.progressMode === "consecutive_trades") {
    // Plain step, not a recount: a long run can be older than the event log.
    assignment.consecutiveCount = passed ? run + 1 : 0;
    assignment.currentProgress = assignment.consecutiveCount;
  }
  assignment.progressEvents[assignment.progressEvents.length - 1].progressAfter = assignment.currentProgress;
  return true;
}

// Grade one trade on one mission, save, and finish the mission if that did it.
async function gradeTrade(userId, assignment, trade, ctx) {
  let completed = false;
  let pctAfter = 0;

  await retryOnConflict(assignment, async (doc) => {
    completed = false;
    pctAfter = 0;
    if (doc.status && doc.status !== "active") return;
    const snap = doc.missionSnapshot;
    const changed = await applyTradeProgress(doc, trade, validateTradeForMission(trade, snap, ctx));
    if (!changed) return;
    doc.markModified?.("progressEvents");
    pctAfter = Math.round((doc.currentProgress / snap.target) * 100);
    completed = isMissionComplete(doc);
  });

  if (completed) {
    await completeMission(String(userId), String(assignment._id));
    assignment.status = "completed";
    sendMissionNotification(userId, assignment, "completed").catch(() => {});
    logger.info("[Mission] Completed via trade", { userId, missionId: assignment._id });
  } else if (pctAfter === 50) {
    sendMissionNotification(userId, assignment, "halfway").catch(() => {});
  }
}

// ─── Hook: Trade Saved (new or edited) ───────────────────────────────────────

async function onTradeSaved(userId, trade, { market = "Forex" } = {}) {
  if (!userId || !trade) return;

  await advanceProgramme(userId);
  const activeMissions = await MissionAssignment.find({
    user: userId,
    status: "active",
    "missionSnapshot.progressMode": { $in: TRADE_MODES },
  });
  if (!activeMissions.length) return;
  const [skipProgramme, ctx] = await Promise.all([
    programmeGuard(userId, activeMissions),
    tradeContext(userId, trade, market, activeMissions),
  ]);

  for (const assignment of activeMissions) {
    if (skipProgramme(assignment, tradeMoment(trade))) continue;
    await gradeTrade(userId, assignment, trade, ctx);
  }
}

// ─── Hook: Trade Deleted ──────────────────────────────────────────────────────

async function onTradeDeleted(userId, trade) {
  if (!userId || !trade) return;

  const tradeIdStr = String(trade._id);

  const affectedMissions = await MissionAssignment.find({
    user: userId,
    status: { $in: ["active", "completed"] },
    processedTradeIds: trade._id,
  });

  for (const assignment of affectedMissions) {
    await retryOnConflict(assignment, async (doc) => {
      doc.processedTradeIds = doc.processedTradeIds.filter(
        id => String(id) !== tradeIdStr
      );

      const eventIndex = (doc.progressEvents || []).findIndex(
        e => isGraded(e) && String(e.referenceId) === tradeIdStr
      );
      if (eventIndex === -1) return;

      const [event] = doc.progressEvents.splice(eventIndex, 1);
      const wasPass = event.passed !== false;

      shiftCounters(doc, wasPass, null);

      if (doc.status === "completed" && !isMissionComplete(doc)) {
        doc.status = "active";
        doc.completedAt = null;
        doc.reward = null;
        doc.rewardGrantedAt = null;
      }

      await pushProgressEvent(doc, {
        eventType: "rollback",
        referenceId: trade._id,
        delta: wasPass ? -1 : 0,
        progressAfter: doc.currentProgress,
        passed: false,
        reason: "Trade deleted",
      });
    });

    logger.info("[Mission] Progress rolled back after trade delete", {
      userId, missionId: assignment._id, tradeId: tradeIdStr,
    });
  }
}

// ─── Hook: Reflection Saved ───────────────────────────────────────────────────

// That calendar day's trades in both markets, in the order they were logged.
async function tradesOnDay(userId, dayKey) {
  const [year, month, day] = String(dayKey).split("-").map(Number);
  if (!year || !month || !day) return [];
  const tz = await getUserTimezone(userId);
  const { start, end } = getDayRange(zonedTimeToUtc({ year, month, day, hour: 12, minute: 0, second: 0 }, tz), tz);
  const tradeDate = { $gte: start, $lt: end };
  const { visibleForexQuery } = require("../repositories/trade.repository");
  const [forex, indian] = await Promise.all([
    require("../models/Trade").find(visibleForexQuery(userId, { tradeDate })).select(habits.HABIT_FIELDS).lean(),
    require("../models/IndianTrade").find({ user: userId, deletedAt: null, tradeDate }).select(habits.HABIT_FIELDS).lean(),
  ]);
  return [...forex, ...indian].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
}

async function onReflectionSaved(userId, reflection) {
  if (!userId || !reflection) return;

  await advanceProgramme(userId);
  const activeMissions = await MissionAssignment.find({
    user: userId,
    status: "active",
    "missionSnapshot.validationType": { $in: [
      "daily_reflection",
      "plan_adherence",
      "high_confidence_only",
      "calm_mood_percentage",
      "psychology_fields_complete",
    ]},
  });

  const dayKey = reflection.day || reflection.date || new Date().toISOString().slice(0, 10);
  const skipProgramme = await programmeGuard(userId, activeMissions);

  // Trade missions: the reflection may answer what that day's trades left open.
  const perTrade = activeMissions.filter((a) => isTradeMode(a) && !skipProgramme(a, dayKey));
  if (perTrade.length) {
    for (const trade of await tradesOnDay(userId, dayKey)) {
      for (const assignment of perTrade) {
        if (assignment.status === "active") await gradeTrade(userId, assignment, trade, { reflection });
      }
    }
  }

  for (const assignment of activeMissions) {
    if (isTradeMode(assignment) || skipProgramme(assignment, dayKey)) continue;
    // A day without trades says nothing about following the plan.
    if (typeOf(assignment) === "plan_adherence" && !["yes", "partly", "no"].includes(reflection.followedPlan)) continue;
    let completed = false;

    await retryOnConflict(assignment, async (doc) => {
      // Re-check on every retry — a parallel save may have already marked the day
      if (doc.processedDays.includes(dayKey)) return;

      const snap = doc.missionSnapshot;
      const vType = snap.validationType;
      const mode = snap.progressMode;
      let passed = false;
      let reason = "";

      switch (vType) {
        case "daily_reflection":
          passed = true;
          reason = "Daily reflection completed";
          break;
        case "plan_adherence":
          passed = reflection.followedPlan === "yes";
          reason = passed ? "Plan followed" : `Plan not fully followed (${reflection.followedPlan})`;
          break;
        case "high_confidence_only": {
          const min = snap.validationConfig?.confidenceMin ?? 4;
          passed = Number.isFinite(reflection.confidence) && reflection.confidence >= min;
          reason = passed ? `Confidence ${reflection.confidence}/${min}` : `Confidence ${reflection.confidence} < ${min}`;
          break;
        }
        case "calm_mood_percentage": {
          const min = snap.validationConfig?.moodMin ?? 4;
          passed = Number.isFinite(reflection.mood) && reflection.mood >= min;
          reason = `Mood ${reflection.mood}/${min}`;
          break;
        }
        case "psychology_fields_complete":
          passed = reflection.mood > 0 && reflection.confidence > 0;
          reason = passed ? "Psychology fields complete" : "Psychology fields incomplete";
          break;
      }

      doc.processedDays.push(dayKey);

      if (mode === "consecutive_days") {
        if (passed) {
          doc.consecutiveCount += 1;
          doc.currentProgress = doc.consecutiveCount;
        } else {
          doc.consecutiveCount = 0;
          doc.currentProgress = 0;
        }
      } else if (mode === "total_days" && passed) {
        doc.currentProgress += 1;
      }

      await pushProgressEvent(doc, {
        eventType: passed ? "day_pass" : "day_fail",
        referenceDate: dayKey,
        delta: passed ? 1 : 0,
        progressAfter: doc.currentProgress,
        passed,
        reason,
      });

      completed = isMissionComplete(doc);
    });

    if (completed) {
      await completeMission(String(userId), String(assignment._id));
      sendMissionNotification(userId, assignment, "completed").catch(() => {});
    }
  }
}

// ─── Hook: Weekly Report Saved ────────────────────────────────────────────────

async function onWeeklyReportSaved(userId, weekKey) {
  if (!userId) return;

  const missions = await MissionAssignment.find({
    user: userId,
    status: "active",
    "missionSnapshot.validationType": "weekly_review_completed",
  });

  for (const assignment of missions) {
    let completed = false;

    await retryOnConflict(assignment, async (doc) => {
      // Re-check on every retry — a parallel save may have already marked the week
      if (doc.processedDays.includes(weekKey)) return;

      const mode = doc.missionSnapshot.progressMode;
      doc.processedDays.push(weekKey);

      if (mode === "consecutive_days") {
        doc.consecutiveCount += 1;
        doc.currentProgress = doc.consecutiveCount;
      } else {
        doc.currentProgress += 1;
      }

      await pushProgressEvent(doc, {
        eventType: "week_pass",
        referenceDate: weekKey,
        delta: 1,
        progressAfter: doc.currentProgress,
        passed: true,
        reason: "Weekly review completed",
      });

      completed = isMissionComplete(doc);
    });

    if (completed) {
      await completeMission(String(userId), String(assignment._id));
      sendMissionNotification(userId, assignment, "completed").catch(() => {});
    }
  }
}

// ─── Day-based evaluation (called by cron for no_revenge_trade, daily_loss_limit, etc.) ──

function isWeekendDayKey(dayKey) {
  const day = new Date(`${dayKey}T12:00:00.000Z`).getUTCDay();
  return day === 0 || day === 6;
}

async function evaluateDayBasedMissions(userId, dayKey, dayData) {
  // dayData: { hasRevengeTrade, hasFomoTrade, dailyPnl, dailyLossLimit, tradeCount }
  if (!userId) return;

  const missions = await MissionAssignment.find({
    user: userId,
    status: "active",
    "missionSnapshot.validationType": { $in: [
      "no_revenge_trade",
      "no_fomo_trade",
      "trade_logged",
      "daily_loss_limit",
      "checklist_every_trade",
    ]},
    "missionSnapshot.progressMode": { $in: DAY_MODES },
  });

  const weekendDay = isWeekendDayKey(dayKey);
  const skipProgramme = await programmeGuard(userId, missions);

  for (const assignment of missions) {
    // A programme week is graded from the day it opened, never the day before.
    if (skipProgramme(assignment, dayKey)) continue;
    let completed = false;
    // Only a day THIS run actually graded and failed, on a consecutive-days
    // mission that had progress to lose, is a "reset". Previously dayPassed
    // stayed false whenever the day was already processed (re-run, second
    // instance), and every such no-op sent "Mission Reset".
    let resetHappened = false;

    await retryOnConflict(assignment, async (doc) => {
      // Re-check on every retry — a parallel cron run may have already marked the day
      if (doc.processedDays.includes(dayKey)) return;

      const snap = doc.missionSnapshot;
      const vType = snap.validationType;
      const mode = snap.progressMode;
      let passed = false;
      let reason = "";

      // Markets are shut at the weekend: "log a trade today" can neither pass
      // nor fail on Saturday/Sunday. Mark the day seen and move on.
      if (vType === "trade_logged" && weekendDay) {
        doc.processedDays.push(dayKey);
        return;
      }
      const priorConsecutive = doc.consecutiveCount || 0;

      switch (vType) {
        case "no_revenge_trade":
          passed = !dayData.hasRevengeTrade;
          reason = passed ? "No revenge trade today" : "Revenge trade detected";
          break;
        case "no_fomo_trade":
          passed = !dayData.hasFomoTrade;
          reason = passed ? "No FOMO trade today" : "FOMO trade detected";
          break;
        case "checklist_every_trade": {
          // Every scored trade that day must pass. A day without one is not
          // a trading day for this mission: it neither counts nor resets.
          const grades = (dayData.trades || [])
            .map((t) => validateTradeForMission(t, snap))
            .filter((g) => g.passed !== null);
          if (!grades.length) {
            doc.processedDays.push(dayKey);
            return;
          }
          const failed = grades.find((g) => !g.passed);
          passed = !failed;
          reason = failed ? failed.reason : `${grades.length} ${grades.length === 1 ? "trade" : "trades"} on setup`;
          break;
        }
        case "trade_logged":
          passed = (dayData.tradeCount || 0) > 0 || dayData.satOut === true;
          reason = passed ? "Trade logged (or sat out)" : "No trade logged today";
          break;
        case "daily_loss_limit": {
          // Per market with the user's own limit: $ and ₹ are never summed.
          // Markets without a limit, or without trades that day, are ignored.
          if (Array.isArray(dayData.marketChecks)) {
            const checked = dayData.marketChecks.filter(
              (m) => Number(m.limit) > 0 && (m.tradeCount || 0) > 0
            );
            if (!checked.length) {
              passed = true;
              reason = dayData.marketChecks.some((m) => Number(m.limit) > 0)
                ? "No trades — daily limit respected"
                : "No daily loss limit set";
            } else {
              passed = checked.every((m) => (Number(m.pnl) || 0) >= -Math.abs(Number(m.limit)));
              reason = passed ? "Daily loss limit respected" : "Daily loss limit exceeded";
            }
            break;
          }
          const limit = dayData.dailyLossLimit;
          if (limit == null || dayData.tradeCount === 0) {
            passed = true;
            reason = "No trades — daily limit respected";
          } else {
            passed = (dayData.dailyPnl || 0) >= -(Math.abs(limit));
            reason = passed ? "Daily loss limit respected" : "Daily loss limit exceeded";
          }
          break;
        }
      }

      doc.processedDays.push(dayKey);

      if (mode === "consecutive_days") {
        if (passed) {
          doc.consecutiveCount += 1;
          doc.currentProgress = doc.consecutiveCount;
        } else {
          doc.consecutiveCount = 0;
          doc.currentProgress = 0;
        }
      } else if (mode === "total_days" && passed) {
        doc.currentProgress += 1;
      }

      await pushProgressEvent(doc, {
        eventType: passed ? "day_pass" : "day_fail",
        referenceDate: dayKey,
        delta: passed ? 1 : 0,
        progressAfter: doc.currentProgress,
        passed,
        reason,
      });

      completed = isMissionComplete(doc);
      resetHappened = !passed && mode === "consecutive_days" && priorConsecutive > 0;
    });

    if (completed) {
      await completeMission(String(userId), String(assignment._id));
      sendMissionNotification(userId, assignment, "completed").catch(() => {});
    } else if (resetHappened) {
      sendMissionNotification(userId, assignment, "streak_broken", { dayKey }).catch(() => {});
    }
  }
}

// ─── Completion check ─────────────────────────────────────────────────────────

function isMissionComplete(assignment) {
  const snap = assignment.missionSnapshot;
  if (!snap) return false;
  const mode = snap.progressMode;
  const target = snap.target;

  if (mode === "percentage") {
    const threshold = snap.validationConfig?.moodPercentage ?? 80;
    if (assignment.percentDenominator < target) return false;
    const pct = (assignment.percentNumerator / assignment.percentDenominator) * 100;
    return pct >= threshold;
  }

  return assignment.currentProgress >= target;
}

module.exports = {
  onTradeSaved,
  onTradeDeleted,
  onReflectionSaved,
  onWeeklyReportSaved,
  evaluateDayBasedMissions,
  validateTradeForMission,
  isMissionComplete,
};
