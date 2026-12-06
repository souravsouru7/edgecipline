"use strict";

// Reflections and Morning Mentor tiers (Phase 3, T9). Pure helpers.
//
// Reflections
//   basic     (Free / Starter)  one-line coach insight; weekly score only
//   full      (Pro)             + weekly score breakdown
//   advanced  (Elite)           + AI pattern insight across the last 7
//                               reflections (same single call) and a
//                               deterministic behaviour block
// Morning Mentor (deterministic, no AI)
//   basic         generic daily guidance
//   personalised  today's analysis of the previous trading day
//   advanced      personalised + streak, top leak and active-mission priorities

const crypto = require("crypto");
const { requiredTierFor } = require("../services/entitlementService");

const REFLECTION_INSIGHT_VERSION = 2;
const MENTOR_VERSION = 2;
const REFLECTION_LEVELS = ["basic", "full", "advanced"];
const MAX_PATTERN_CHARS = 400;

function normalizeReflectionLevel(level) {
  return REFLECTION_LEVELS.includes(level) ? level : "basic";
}

function reflectionLevelRank(level) {
  // Pre-tier insights (no level stored) were the one-line insight = basic.
  return REFLECTION_LEVELS.indexOf(level || "basic");
}

function promptVersionFor(level) {
  return `reflection-v${REFLECTION_INSIGHT_VERSION}-${normalizeReflectionLevel(level)}`;
}

// Weekly score is computed live, so it follows the CURRENT tier.
function shapeWeeklyForLevel(weekly, level) {
  if (!weekly || typeof weekly !== "object") return weekly;
  const lvl = normalizeReflectionLevel(level);
  if (lvl !== "basic") return weekly;
  return {
    ...weekly,
    breakdown: null,
    tierLimits: {
      feature: "reflections",
      level: "basic",
      nextLevel: "full",
      upgradeTier: requiredTierFor("reflections", "full"),
      hidden: ["breakdown"],
    },
  };
}

const PLAN_POINTS = { yes: 1, partly: 0.5, no: 0, no_trades: null };

function average(list) {
  const nums = list.filter((n) => Number.isFinite(n));
  return nums.length ? Math.round((nums.reduce((s, n) => s + n, 0) / nums.length) * 10) / 10 : null;
}

const STOPWORDS = new Set(["the", "a", "an", "to", "and", "of", "my", "i", "on", "in", "for", "be", "more", "less", "with", "not", "dont", "don't", "before", "after", "it", "is", "at"]);

// Elite: deterministic behavioural read of recent reflections (newest first).
function buildBehaviour(reflections = []) {
  const submitted = reflections.filter((r) => r && !r.skipped);
  if (submitted.length === 0) {
    return { sampleDays: 0, planTrend: null, moodOnPlan: null, moodOffPlan: null, topImprovementTheme: null, daysSinceOffPlan: null };
  }
  const chronological = [...submitted].reverse();
  const half = Math.ceil(chronological.length / 2);
  const planScore = (list) => average(list.map((r) => PLAN_POINTS[r.followedPlan]).filter((v) => v !== null && v !== undefined).map((v) => v * 100));
  const earlier = planScore(chronological.slice(0, half));
  const later = planScore(chronological.slice(half));
  let planTrend = null;
  if (earlier !== null && later !== null) {
    const delta = Math.round(later - earlier);
    planTrend = { earlierPct: earlier, laterPct: later, direction: delta > 5 ? "improving" : delta < -5 ? "slipping" : "steady" };
  }

  const words = {};
  for (const r of submitted) {
    const seen = new Set();
    for (const raw of String(r.improvement || "").toLowerCase().split(/[^a-z']+/)) {
      if (raw.length < 4 || STOPWORDS.has(raw) || seen.has(raw)) continue;
      seen.add(raw);
      words[raw] = (words[raw] || 0) + 1;
    }
  }
  const [theme] = Object.entries(words).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  const offIndex = submitted.findIndex((r) => r.followedPlan === "no" || r.followedPlan === "partly");

  return {
    sampleDays: submitted.length,
    planTrend,
    moodOnPlan: average(submitted.filter((r) => r.followedPlan === "yes").map((r) => Number(r.mood))),
    moodOffPlan: average(submitted.filter((r) => r.followedPlan === "no" || r.followedPlan === "partly").map((r) => Number(r.mood))),
    topImprovementTheme: theme ? { word: theme[0], days: theme[1] } : null,
    // Reflections newest first: index = reflected days since the last off-plan day.
    daysSinceOffPlan: offIndex === -1 ? null : offIndex,
  };
}

// Stable hash of what the insight is generated from: re-submitting the same
// answers for the same day context must not buy another AI call.
function inputHash(reflection = {}, context = {}) {
  const payload = {
    followedPlan: reflection.followedPlan ?? null,
    mood: reflection.mood ?? null,
    confidence: reflection.confidence ?? null,
    wouldRepeat: reflection.wouldRepeat ?? null,
    improvement: String(reflection.improvement || "").trim(),
    tradeCount: context.tradeCount ?? 0,
    grossPnL: context.grossPnL ?? 0,
    followedChecklist: Boolean(context.followedChecklist),
  };
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 32);
}

function buildFallbackPatternInsight(history = []) {
  const b = buildBehaviour(history);
  if (b.sampleDays < 2) return "";
  if (b.planTrend?.direction === "slipping") {
    return `Plan adherence slipped from ${b.planTrend.earlierPct}% to ${b.planTrend.laterPct}% across your last ${b.sampleDays} reflections.`;
  }
  if (b.moodOnPlan !== null && b.moodOffPlan !== null && b.moodOnPlan > b.moodOffPlan) {
    return `Your mood averages ${b.moodOnPlan}/5 on plan days versus ${b.moodOffPlan}/5 off plan.`;
  }
  if (b.topImprovementTheme) {
    return `"${b.topImprovementTheme.word}" came up in ${b.topImprovementTheme.days} of your last ${b.sampleDays} improvement notes.`;
  }
  return "";
}

function truncate(text, max) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

// ── Morning Mentor ───────────────────────────────────────────────────────────

const BASIC_MENTOR_MESSAGES = Object.freeze([
  { title: "Plan first, then trade", body: "Before the session opens, write down the one setup you will take today and the risk you will accept on it." },
  { title: "Protect your capital", body: "Set the stop before every entry today. A trade without a stop is not part of your plan." },
  { title: "Fewer, better trades", body: "Wait for setups that meet every rule. Skipping a marginal trade is a good decision." },
  { title: "Rules over feelings", body: "If the checklist is incomplete, there is no entry. Let the rules decide today." },
  { title: "Log as you go", body: "Journal each trade right after you close it, including how you felt. Honest notes build your edge." },
]);

// Elite priorities. Each line is process-focused and uses only real numbers.
function buildAdvancedPriorities({ streak = 0, topLeak = null, mission = null } = {}) {
  const priorities = [];
  if (topLeak && topLeak.name && Number(topLeak.netPnL) < 0) {
    // One market's money, with its sign ($ or ₹): amounts are never summed across markets.
    const amount = Math.abs(Math.round(topLeak.netPnL)).toLocaleString(topLeak.currency === "₹" ? "en-IN" : "en-US");
    priorities.push(`Guard against ${topLeak.name}: it has cost ${topLeak.currency || ""}${amount} over the last 30 days.`);
  }
  if (mission && mission.name) {
    priorities.push(`Mission: ${mission.name}${Number.isFinite(mission.progress) && Number.isFinite(mission.target) ? ` (${mission.progress}/${mission.target})` : ""}.`);
  }
  if (Number(streak) > 0) {
    priorities.push(`Keep your ${streak}-day journal streak alive: log every trade today.`);
  }
  return priorities.slice(0, 3);
}

module.exports = {
  BASIC_MENTOR_MESSAGES,
  MAX_PATTERN_CHARS,
  MENTOR_VERSION,
  REFLECTION_INSIGHT_VERSION,
  buildAdvancedPriorities,
  buildBehaviour,
  buildFallbackPatternInsight,
  inputHash,
  normalizeReflectionLevel,
  promptVersionFor,
  reflectionLevelRank,
  shapeWeeklyForLevel,
  truncate,
};
