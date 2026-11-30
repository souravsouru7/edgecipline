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

const DAY_MS = 24 * 60 * 60 * 1000;
const OPEN = ["available", "accepted", "active"];

const unlockAt = (startedAt, weekDef) => new Date(new Date(startedAt).getTime() + (weekDef.day - 1) * DAY_MS);
const dayOf = (startedAt, now) => Math.max(1, Math.floor((now.getTime() - new Date(startedAt).getTime()) / DAY_MS) + 1);

async function createWeekMission(userId, weekDef, now) {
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
    startedAt: now,
    missionSnapshot: buildSnapshot(template.toObject()),
    recommendedBy: "programme",
    recommendationReason: `30-Day Discipline Programme — week ${weekDef.week}`,
    programmeWeek: weekDef.week,
  });
  return { template, assignment };
}

/** Open every week whose day has come (idempotent under races). */
async function openDueWeeks(programme, now) {
  for (const def of DISCIPLINE_PROGRAMME.weeks) {
    if (programme.weeks.some((w) => w.week === def.week)) continue;
    if (unlockAt(programme.startedAt, def) > now) continue;
    const { template, assignment } = await createWeekMission(programme.user, def, now);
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
async function advance(programme, now) {
  if (!programme || programme.status !== "active") return programme;
  await openDueWeeks(programme, now);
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

async function view(programme, now) {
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
      unlocksOn: unlockAt(programme.startedAt, def).toISOString(),
      missionId: slot ? String(slot.assignment) : null,
      progress: a ? Math.min(def.target, a.currentProgress || 0) : 0,
      status: !slot ? "locked" : a?.status === "completed" ? "done" : a && OPEN.includes(a.status) ? "in_progress" : "closed",
    };
  });
  const day = Math.min(DISCIPLINE_PROGRAMME.days, dayOf(programme.startedAt, now));
  return {
    status: programme.status,
    id: String(programme._id),
    startedAt: new Date(programme.startedAt).toISOString(),
    endsAt: new Date(programme.endsAt).toISOString(),
    completedAt: programme.completedAt ? new Date(programme.completedAt).toISOString() : null,
    day,
    days: DISCIPLINE_PROGRAMME.days,
    weeksDone: weeks.filter((w) => w.status === "done").length,
    weeks,
    badge: programme.status === "completed" ? programme.badge : null,
  };
}

function lockedResult() {
  return { status: "locked", upgradeTier: requiredTierFor("disciplineProgramme", true) };
}

/** The user's programme: active (advanced first), else the latest finished one. */
async function getStatus(user, { now = new Date() } = {}) {
  if (!hasFeatureLevel(user, "disciplineProgramme", true)) return lockedResult();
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

module.exports = { dayOf, getStatus, leave, start, unlockAt };
