"use strict";

// 30-Day Discipline Programme (build-plan job 27, Elite, no AI).
//
// Four guided weeks (config/entitlements.js DISCIPLINE_PROGRAMME). Each week
// is an owner-only MissionTemplate + an ACTIVE MissionAssignment with
// recommendedBy "programme", so missionProgressService tracks it exactly like
// any other mission (trades, reflections, day checks). The programme itself
// only decides WHEN a week opens and when it is done:
//
//   - week N opens on its day (1, 8, 15, 22); earlier unfinished weeks stay open
//   - all four missions completed -> programme completed + badge
//   - not done by day days+graceDays -> expired, open week missions archived
//
// Advancing is lazy (on every read), so no scheduler is needed.

const ApiError = require("../utils/ApiError");
const { DISCIPLINE_PROGRAMME } = require("../config/entitlements");
const { hasFeatureLevel, requiredTierFor, tierRequiredError } = require("./entitlementService");
const DisciplineProgramme = require("../models/DisciplineProgramme");
const MissionTemplate = require("../models/MissionTemplate");
const MissionAssignment = require("../models/MissionAssignment");
const { buildSnapshot } = require("./missionService");
const { logger } = require("../utils/logger");

const { dayKeyInTz, addDays, diffDays, getUserTimezone } = require("./streak.service");
const { zonedTimeToUtc } = require("../utils/timezone");

const DAY_MS = 24 * 60 * 60 * 1000;
const OPEN = ["available", "accepted", "active"];
const DEFAULT_TZ = "Asia/Kolkata";

// Midnight of a calendar day in the trader's timezone, as a UTC Date.
function dayStart(dayKey, tz) {
  const [year, month, day] = dayKey.split("-").map(Number);
  return zonedTimeToUtc({ year, month, day, hour: 0, minute: 0, second: 0, millisecond: 0 }, tz);
}

// Days are calendar days in the trader's timezone: week N opens at the start
// of day 1/8/15/22, not at the hour they pressed Start (a trade that morning
// must count), and "Day 2" begins at their midnight.
const unlockAt = (startedAt, weekDef, tz = DEFAULT_TZ) =>
  dayStart(addDays(dayKeyInTz(startedAt, tz), weekDef.day - 1), tz);
const dayOf = (startedAt, now, tz = DEFAULT_TZ) =>
  Math.max(1, diffDays(dayKeyInTz(now, tz), dayKeyInTz(startedAt, tz)) + 1);

async function createWeekMission(userId, weekDef, now, opensAt = now) {
  const template = await MissionTemplate.create({
    name: weekDef.title,
    description: `${weekDef.habit} — week ${weekDef.week} of your 30-Day Discipline Programme.`,
    category: weekDef.category,
    difficulty: "intermediate",
    validationType: weekDef.validationType,
    progressMode: weekDef.progressMode,
    target: weekDef.target,
    unit: weekDef.unit,
    validationConfig: {},
    completionMessage: `Week ${weekDef.week} done. Keep going.`,
    reward: { badge: "discipline_programme_week", badgeLabel: `Week ${weekDef.week} done`, badgeColor: DISCIPLINE_PROGRAMME.badge.color },
    requiredPlan: "elite",
    ownerUser: userId,
    // Hidden from the public template list; it belongs to this programme only.
    isActive: false,
    isSystemMission: false,
    tags: ["discipline_programme"],
  });
  const assignment = await MissionAssignment.create({
    user: userId,
    template: template._id,
    status: "active",
    acceptedAt: now,
    // When the week was due, even if it was opened later: progress counts
    // from this day (missionProgressService checks it for programme weeks).
    startedAt: opensAt,
    missionSnapshot: buildSnapshot(template.toObject()),
    recommendedBy: "programme",
    recommendationReason: `30-Day Discipline Programme — week ${weekDef.week}`,
    programmeWeek: weekDef.week,
  });
  return { template, assignment };
}

/** Open every week whose day has come (idempotent under races). */
async function openDueWeeks(programme, now, tz) {
  for (const def of DISCIPLINE_PROGRAMME.weeks) {
    if (programme.weeks.some((w) => w.week === def.week)) continue;
    // Week 1 opens the moment the trader starts; later weeks at their day's start.
    const due = def.week === 1 ? new Date(programme.startedAt) : unlockAt(programme.startedAt, def, tz);
    if (due > now) continue;
    const { template, assignment } = await createWeekMission(programme.user, def, now, due);
    const pushed = await DisciplineProgramme.findOneAndUpdate(
      { _id: programme._id, status: "active", "weeks.week": { $ne: def.week } },
      { $push: { weeks: { week: def.week, assignment: assignment._id, unlockedAt: now } } },
      { returnDocument: "after" }
    ).lean();
    if (!pushed) {
      // Another request opened this week first: drop our duplicate.
      await Promise.all([MissionAssignment.deleteOne({ _id: assignment._id }), MissionTemplate.deleteOne({ _id: template._id })]);
      const fresh = await DisciplineProgramme.findById(programme._id).lean();
      if (fresh) Object.assign(programme, fresh);
    } else {
      Object.assign(programme, pushed);
    }
  }
}

async function archiveOpenWeeks(programme, now) {
  const ids = programme.weeks.map((w) => w.assignment);
  if (!ids.length) return;
  await MissionAssignment.updateMany(
    { _id: { $in: ids }, user: programme.user, status: { $in: OPEN } },
    { $set: { status: "archived", archivedAt: now } }
  );
}

/** Open due weeks, then finish or expire. Returns the up-to-date programme. */
async function advance(programme, now, tz) {
  if (!programme || programme.status !== "active") return programme;
  await openDueWeeks(programme, now, tz || await getUserTimezone(programme.user));
  const assignments = await MissionAssignment.find({ _id: { $in: programme.weeks.map((w) => w.assignment) } })
    .select("status programmeWeek")
    .lean();
  const allDone = programme.weeks.length === DISCIPLINE_PROGRAMME.weeks.length
    && assignments.length === DISCIPLINE_PROGRAMME.weeks.length
    && assignments.every((a) => a.status === "completed");

  if (allDone) {
    const done = await DisciplineProgramme.findOneAndUpdate(
      { _id: programme._id, status: "active" },
      { $set: { status: "completed", completedAt: now, endedAt: now, badge: { ...DISCIPLINE_PROGRAMME.badge } } },
      { returnDocument: "after" }
    ).lean();
    if (done) logger.info("DISCIPLINE_PROGRAMME_COMPLETED", { userId: String(programme.user) });
    return done || DisciplineProgramme.findById(programme._id).lean();
  }
  if (now > new Date(programme.endsAt)) {
    const ended = await DisciplineProgramme.findOneAndUpdate(
      { _id: programme._id, status: "active" },
      { $set: { status: "expired", endedAt: now } },
      { returnDocument: "after" }
    ).lean();
    await archiveOpenWeeks(programme, now);
    return ended || DisciplineProgramme.findById(programme._id).lean();
  }
  return programme;
}

async function view(programme, now, tz) {
  tz = tz || await getUserTimezone(programme.user);
  const byWeek = new Map(programme.weeks.map((w) => [w.week, w]));
  const assignments = await MissionAssignment.find({ _id: { $in: programme.weeks.map((w) => w.assignment) } })
    .select("status currentProgress missionSnapshot.target completedAt")
    .lean();
  const byId = new Map(assignments.map((a) => [String(a._id), a]));
  const weeks = DISCIPLINE_PROGRAMME.weeks.map((def) => {
    const slot = byWeek.get(def.week);
    const a = slot ? byId.get(String(slot.assignment)) : null;
    return {
      week: def.week,
      title: def.title,
      habit: def.habit,
      unit: def.unit,
      target: def.target,
      unlocked: Boolean(slot),
      unlocksOn: unlockAt(programme.startedAt, def, tz).toISOString(),
      missionId: slot ? String(slot.assignment) : null,
      progress: a ? Math.min(def.target, a.currentProgress || 0) : 0,
      status: !slot ? "locked" : a?.status === "completed" ? "done" : a && OPEN.includes(a.status) ? "in_progress" : "closed",
    };
  });
  const rawDay = dayOf(programme.startedAt, now, tz);
  const day = Math.min(DISCIPLINE_PROGRAMME.days, rawDay);
  const ends = new Date(programme.endsAt);
  // A week still open after the next one has opened: the trader is behind.
  const behind = weeks.some((w, i) => w.status === "in_progress" && weeks[i + 1] && weeks[i + 1].status !== "locked");
  return {
    status: programme.status,
    id: String(programme._id),
    startedAt: new Date(programme.startedAt).toISOString(),
    endsAt: ends.toISOString(),
    completedAt: programme.completedAt ? new Date(programme.completedAt).toISOString() : null,
    day,
    days: DISCIPLINE_PROGRAMME.days,
    weeksDone: weeks.filter((w) => w.status === "done").length,
    // Past day 30 but inside the 15 grace days: show the real deadline.
    extraTime: programme.status === "active" && rawDay > DISCIPLINE_PROGRAMME.days,
    daysLeft: programme.status === "active" ? Math.max(0, diffDays(dayKeyInTz(ends, tz), dayKeyInTz(now, tz))) : null,
    behind: programme.status === "active" && behind,
    weeks,
    badge: programme.status === "completed" ? programme.badge : null,
  };
}

/**
 * Open due weeks / finish / expire the user's active programme, if any.
 * Called on every trade and reflection save (before progress is counted) and
 * by the daily mission job, so a week opens on its day even if the trader
 * never opens the Missions page. Never throws.
 */
async function advanceForUser(userId, { now = new Date() } = {}) {
  try {
    const programme = await DisciplineProgramme.findOne({ user: userId, status: "active" }).lean();
    if (!programme) return;
    // Paused while the plan doesn't include it: no new weeks open. The 45 days
    // keep running; the next read after renewal opens or expires as usual.
    const user = await require("../models/Users").findById(userId).lean();
    if (!user || !hasFeatureLevel(user, "disciplineProgramme", true)) return;
    await advance(programme, now);
  } catch (error) {
    logger.warn("DISCIPLINE_PROGRAMME_ADVANCE_FAILED", { userId: String(userId), error: error?.message });
  }
}

/** Daily job: advance every active programme. */
async function advanceAllActive({ now = new Date() } = {}) {
  const ids = await DisciplineProgramme.find({ status: "active" }).distinct("user");
  for (const userId of ids) await advanceForUser(userId, { now });
  return ids.length;
}

function lockedResult() {
  return { status: "locked", upgradeTier: requiredTierFor("disciplineProgramme", true) };
}

/** The user's programme: active (advanced first), else the latest finished one. */
async function getStatus(user, { now = new Date() } = {}) {
  if (!hasFeatureLevel(user, "disciplineProgramme", true)) {
    // Plan lapsed mid-programme: say it is paused and the progress is kept.
    const active = await DisciplineProgramme.findOne({ user: user._id, status: "active" }).lean();
    if (!active) return lockedResult();
    const v = await view(active, now);
    return { ...lockedResult(), paused: { weeksDone: v.weeksDone, day: v.day, endsAt: v.endsAt } };
  }
  let programme = await DisciplineProgramme.findOne({ user: user._id, status: "active" }).lean();
  if (programme) programme = await advance(programme, now);
  else programme = await DisciplineProgramme.findOne({ user: user._id }).sort({ createdAt: -1 }).lean();
  if (!programme || programme.status === "left") {
    return { status: "none", weeks: DISCIPLINE_PROGRAMME.weeks.map(({ week, title, habit, day }) => ({ week, title, habit, day })) };
  }
  return view(programme, now);
}

async function start(user, { now = new Date() } = {}) {
  if (!hasFeatureLevel(user, "disciplineProgramme", true)) {
    throw tierRequiredError({ user, feature: "disciplineProgramme", level: true });
  }
  const existing = await DisciplineProgramme.findOne({ user: user._id, status: "active" }).lean();
  if (existing) return getStatus(user, { now });
  try {
    await DisciplineProgramme.create({
      user: user._id,
      status: "active",
      startedAt: now,
      endsAt: new Date(now.getTime() + (DISCIPLINE_PROGRAMME.days + DISCIPLINE_PROGRAMME.graceDays) * DAY_MS),
      weeks: [],
    });
  } catch (error) {
    if (error?.code !== 11000) throw error; // a parallel start won; use it
  }
  return getStatus(user, { now });
}

async function leave(user, { now = new Date() } = {}) {
  const programme = await DisciplineProgramme.findOneAndUpdate(
    { user: user._id, status: "active" },
    { $set: { status: "left", endedAt: now } },
    { returnDocument: "after" }
  ).lean();
  if (!programme) throw new ApiError(404, "No active programme", "PROGRAMME_NOT_FOUND", null, true);
  await archiveOpenWeeks(programme, now);
  return { status: "none" };
}

module.exports = { advanceAllActive, advanceForUser, dayOf, getStatus, leave, start, unlockAt };
