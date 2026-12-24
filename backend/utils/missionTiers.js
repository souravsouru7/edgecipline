"use strict";

// Missions and weekly targets by tier (Phase 3, T10). Pure helpers.
//
//   basic   (Free / Starter)  basic mission set; standard weekly targets
//   advanced (Pro)            + advanced missions, richer progress tracking,
//                             data-driven weekly targets
//   custom  (Elite)           + personalised mission targets and reasons,
//                             custom missions, personalised target goals
//
// No AI anywhere here: recommendations are rule-based and stay that way.

const { requiredTierFor } = require("../services/entitlementService");

// How many missions a trader can run at once, on every plan. Discipline
// Programme weeks don't use these.
const MAX_ACTIVE_MISSIONS = 3;

const MISSION_LEVELS = ["basic", "advanced", "custom"];

// Classification of the seeded templates (data/missionTemplates.js). Runtime
// lookup by name, so templates already in the database need no migration.
const BASIC_TEMPLATE_NAMES = Object.freeze([
  "Stop Loss on Every Trade",
  "No FOMO Trades — 7 Days",
  "Daily Reflection Streak",
  "14-Day Trade Journal Streak",
  "Psychology Complete — 20 Trades",
  "1% Risk Discipline",
  "Checklist Every Trade",
  "No Revenge Trades — 14 Days",
]);
const BASIC_SET = new Set(BASIC_TEMPLATE_NAMES);

// Built-in missions whose promise is a setup score, not just "used a checklist".
// By name for the same reason: missions already in the database (and running)
// follow it without a migration.
const SETUP_SCORE_MIN_BY_NAME = Object.freeze({
  "Rule Adherence Streak": 90,
  "A+ Setups Only — This Week": 80,
});

function setupScoreMinFor(mission = {}) {
  const own = Number(mission.validationConfig?.setupScoreMin);
  return own > 0 ? own : SETUP_SCORE_MIN_BY_NAME[mission.name] ?? null;
}

// requiredPlan (template / snapshot) → mission level.
const PLAN_TO_LEVEL = Object.freeze({
  free: "basic",
  starter: "basic",
  premium: "advanced", // legacy single-tier value
  pro: "advanced",
  elite: "custom",
});
const LEVEL_TO_PLAN = Object.freeze({ basic: "starter", advanced: "pro", custom: "elite" });

function normalizeMissionLevel(level) {
  return MISSION_LEVELS.includes(level) ? level : "basic";
}

function missionLevelRank(level) {
  return MISSION_LEVELS.indexOf(normalizeMissionLevel(level));
}

function templateLevel(template = {}) {
  const plan = template.requiredPlan;
  if (plan && PLAN_TO_LEVEL[plan]) return PLAN_TO_LEVEL[plan];
  if (template.ownerUser) return "custom";
  if (template.name && BASIC_SET.has(template.name)) return "basic";
  // Templates outside the seeded set (admin-created): beginner = basic.
  return template.difficulty === "beginner" ? "basic" : "advanced";
}

function canUseLevel(userLevel, requiredLevel) {
  return missionLevelRank(userLevel) >= missionLevelRank(requiredLevel);
}

function requiredTierForLevel(level) {
  return requiredTierFor("missions", normalizeMissionLevel(level)) || LEVEL_TO_PLAN[normalizeMissionLevel(level)];
}

// ── Elite: personalised targets ─────────────────────────────────────────────
// A strongly triggered weakness gets a shorter first target (achievable);
// a trader with no signal gets a stretch. Never below 1 or above 2× the base.
// Percentage missions keep their target (it is a rate, not a count).
function personalisedTarget(template = {}, score = 0) {
  const base = Number(template.target) || 1;
  if (template.progressMode === "percentage") return base;
  let factor = 1;
  if (score >= 1) factor = 0.6;
  else if (score >= 0.5) factor = 0.8;
  else if (score > 0 && score < 0.1) factor = 1.25; // no weakness signal (fallback pick): stretch
  return Math.max(1, Math.min(base * 2, Math.round(base * factor)));
}

function personalisedCoachLine(template = {}, reason, target) {
  const unit = template.unit || "";
  if (!reason) return template.coachMessage || null;
  return `${String(reason).replace(/\.$/, "")}. Your personal target: ${target} ${unit}.`.slice(0, 300);
}

// ── Pro+: richer progress tracking (from the stored event log) ──────────────
function buildProgressDetail(assignment = {}) {
  const events = Array.isArray(assignment.progressEvents) ? assignment.progressEvents : [];
  const graded = events.filter((e) => e && e.eventType !== "rollback");
  const passed = graded.filter((e) => e.passed !== false).length;
  let run = 0;
  let bestRun = 0;
  for (const e of graded) {
    if (e.passed !== false) { run += 1; bestRun = Math.max(bestRun, run); } else run = 0;
  }
  return {
    passRate: graded.length ? Math.round((passed / graded.length) * 100) : null,
    evaluated: graded.length,
    bestRun,
    recent: events.slice(-14).map((e) => ({
      eventType: e.eventType,
      date: e.referenceDate || null,
      passed: e.passed !== false,
      progressAfter: e.progressAfter,
      reason: e.reason || null,
      recordedAt: e.recordedAt || null,
    })),
  };
}

// ── Weekly targets ───────────────────────────────────────────────────────────
const STANDARD_TARGET_PRESETS = Object.freeze(["tag_every_trade", "plan_days"]);

function targetPresetLevel(preset) {
  return STANDARD_TARGET_PRESETS.includes(preset) ? "basic" : "advanced";
}

// Elite: the goal follows the trader's own recent record for that preset —
// one clean day more than their 14-day weekly average, between 3 and 7.
function personalisedGoal(cleanDaysIn14) {
  const weeklyBaseline = Math.round((Number(cleanDaysIn14) || 0) / 2);
  return Math.max(3, Math.min(7, weeklyBaseline + 1));
}

// ── Elite: custom missions ──────────────────────────────────────────────────
// Only metrics the progress engine already evaluates from tracked data.
const CUSTOM_VALIDATION = Object.freeze({
  stop_loss_required: { modes: ["consecutive_trades", "total_trades"], unit: "trades", category: "risk_management" },
  risk_per_trade: { modes: ["consecutive_trades", "total_trades"], unit: "trades", category: "risk_management", param: { key: "riskPercentMax", min: 0.25, max: 5 } },
  risk_reward_minimum: { modes: ["consecutive_trades", "total_trades"], unit: "trades", category: "risk_management", param: { key: "rrMin", min: 0.5, max: 10 } },
  checklist_every_trade: { modes: ["consecutive_trades", "total_trades"], unit: "trades", category: "discipline" },
  lesson_on_loss: { modes: ["consecutive_trades", "total_trades"], unit: "trades", category: "journal" },
  no_revenge_trade: { modes: ["consecutive_days", "total_days"], unit: "days", category: "psychology" },
  no_fomo_trade: { modes: ["consecutive_days", "total_days"], unit: "days", category: "psychology" },
  daily_reflection: { modes: ["consecutive_days", "total_days"], unit: "days", category: "journal" },
  trade_logged: { modes: ["consecutive_days", "total_days"], unit: "days", category: "journal" },
  plan_adherence: { modes: ["consecutive_days", "total_days"], unit: "days", category: "discipline" },
});
const TARGET_BOUNDS = Object.freeze({ trades: [3, 100], days: [3, 60] });
const MAX_OPEN_CUSTOM_MISSIONS = 3;

// Returns { ok, errors, template } where template is ready for MissionTemplate.
function validateCustomMission(body = {}) {
  const errors = [];
  const name = String(body.name || "").trim();
  if (name.length < 3 || name.length > 100) errors.push("name must be 3–100 characters");
  const spec = CUSTOM_VALIDATION[body.validationType];
  if (!spec) errors.push(`validationType must be one of: ${Object.keys(CUSTOM_VALIDATION).join(", ")}`);
  const mode = body.progressMode || spec?.modes?.[0];
  if (spec && !spec.modes.includes(mode)) errors.push(`progressMode for ${body.validationType} must be one of: ${spec.modes.join(", ")}`);
  const target = Number(body.target);
  const [min, max] = spec ? TARGET_BOUNDS[spec.unit] : [1, 1];
  if (spec && (!Number.isInteger(target) || target < min || target > max)) errors.push(`target must be a whole number from ${min} to ${max}`);
  const validationConfig = {};
  if (spec?.param) {
    const value = Number(body.threshold);
    if (!Number.isFinite(value) || value < spec.param.min || value > spec.param.max) {
      errors.push(`threshold must be between ${spec.param.min} and ${spec.param.max}`);
    } else {
      validationConfig[spec.param.key] = value;
    }
  }
  const description = String(body.description || "").trim().slice(0, 500)
    || `Your custom mission: ${target} ${spec?.unit || ""}.`;
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    template: {
      name,
      description,
      category: spec.category,
      difficulty: "advanced",
      validationType: body.validationType,
      progressMode: mode,
      target,
      unit: spec.unit,
      validationConfig,
      coachMessage: `Custom mission set by you: ${target} ${spec.unit}.`,
      completionMessage: "Custom mission complete. You set the bar and cleared it.",
      reward: { badge: "custom_mission", badgeLabel: "Self-Set Mission", badgeColor: "#6C4CF1" },
      requiredPlan: "elite",
      isActive: false,
      isSystemMission: false,
    },
  };
}

module.exports = {
  BASIC_TEMPLATE_NAMES,
  CUSTOM_VALIDATION,
  MAX_ACTIVE_MISSIONS,
  MAX_OPEN_CUSTOM_MISSIONS,
  MISSION_LEVELS,
  STANDARD_TARGET_PRESETS,
  buildProgressDetail,
  canUseLevel,
  missionLevelRank,
  normalizeMissionLevel,
  personalisedCoachLine,
  personalisedGoal,
  personalisedTarget,
  requiredTierForLevel,
  setupScoreMinFor,
  targetPresetLevel,
  templateLevel,
  validateCustomMission,
};
