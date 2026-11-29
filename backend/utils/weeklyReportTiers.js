"use strict";

// Weekly report tiers (Phase 3, T8). Pure helpers: what each entitlement
// level puts into the snapshot the model sees, what it keeps from the model's
// answer, how long a successful report locks regeneration, and the prompt
// scope block. One AI call per report at every level, same model.
//
//   basic  (Free / Starter)  performance breakdown, psychology summary,
//                            3-item checklist; rebuild every 7 days
//   full   (Pro)             today's complete report incl. psychology cost;
//                            rebuild every 24 hours
//   deep   (Elite)           full + prior-week comparison, behavioural
//                            insights, setup review and detailed
//                            recommendations; rebuild every 24 hours

const WEEKLY_REPORT_VERSION = 2;
const LEVELS = ["basic", "full", "deep"];
const COOLDOWN_HOURS = Object.freeze({ basic: 7 * 24, full: 24, deep: 24 });

const BASIC_DROPPED_SNAPSHOT_KEYS = Object.freeze([
  "psychologyCost", "patterns", "dna", "selfAwareness", "tradeQualityAnalysis", "timeline", "priorWeek",
]);

function normalizeLevel(level) {
  return LEVELS.includes(level) ? level : "basic";
}

function levelRank(level) {
  // Pre-tier reports (no tierLevel) were generated as today's full report.
  return LEVELS.indexOf(level || "full");
}

function cooldownHoursFor(level) {
  return COOLDOWN_HOURS[normalizeLevel(level)];
}

function promptVersionFor(level) {
  return `weekly-v${WEEKLY_REPORT_VERSION}-${normalizeLevel(level)}`;
}

function scopeSnapshotForLevel(snapshot, level) {
  if (!snapshot || typeof snapshot !== "object") return snapshot;
  const lvl = normalizeLevel(level);
  if (lvl === "deep") return snapshot;
  if (lvl === "full") {
    const { priorWeek, ...rest } = snapshot;
    return rest;
  }
  const scoped = { ...snapshot };
  for (const key of BASIC_DROPPED_SNAPSHOT_KEYS) delete scoped[key];
  if (scoped.breakdowns) {
    scoped.breakdowns = {
      topStrategies: (scoped.breakdowns.topStrategies || []).slice(0, 3),
      topSessions: (scoped.breakdowns.topSessions || []).slice(0, 3),
    };
  }
  if (scoped.psychology) {
    const p = scoped.psychology;
    scoped.psychology = {
      totalTrackedTrades: p.totalTrackedTrades,
      psychologyScore: p.psychologyScore,
      mood: p.mood,
      topEmotionalTags: (p.topEmotionalTags || []).slice(0, 3),
    };
  }
  return scoped;
}

const cap = (list, n) => (Array.isArray(list) ? list.slice(0, n) : []);

function scopeFeedbackForLevel(feedback, level) {
  if (!feedback || typeof feedback !== "object") return feedback;
  const lvl = normalizeLevel(level);
  if (lvl === "deep") {
    return { ...feedback, nextWeekChecklist: cap(feedback.nextWeekChecklist, 6) };
  }
  const { deepInsights, ...rest } = feedback;
  if (lvl === "full") return rest;
  return {
    ...rest,
    mistakes: cap(rest.mistakes, 2),
    improvements: cap(rest.improvements, 2),
    nextWeekChecklist: cap(rest.nextWeekChecklist, 3),
  };
}

function normalizeDeepInsights(raw) {
  const obj = raw && typeof raw === "object" ? raw : {};
  const objects = (list, n) => cap(list, n).filter((x) => x && typeof x === "object");
  return {
    weekOverWeek: typeof obj.weekOverWeek === "string" ? obj.weekOverWeek : "",
    behaviouralInsights: objects(obj.behaviouralInsights, 5),
    setupReview: objects(obj.setupReview, 5),
    detailedRecommendations: objects(obj.detailedRecommendations, 5),
  };
}

// Deterministic deep block when the model's answer is unusable.
function fallbackDeepInsights(snapshot) {
  const prior = snapshot?.priorWeek;
  let weekOverWeek = "";
  if (prior && prior.counts) {
    const d = prior.deltas || {};
    weekOverWeek = `Versus the previous 7 days: ${prior.counts.totalTrades} trades then, net P&L change ${d.net ?? 0}, win-rate change ${d.winRatePct ?? 0} points.`;
  }
  return { weekOverWeek, behaviouralInsights: [], setupReview: [], detailedRecommendations: [] };
}

function promptScopeBlock(level) {
  const lvl = normalizeLevel(level);
  if (lvl === "basic") {
    return `
REPORT SCOPE (overview report):
- Summary: 1–2 paragraphs covering trade count, net P&L, win rate and profit factor.
- Psychology: 2–3 sentences summarising the psychology score and the most frequent emotional tag only.
- Mistakes: at most 2. Improvements: at most 2.
- Action Plan: exactly 3 checklist items.
- Skip session, setup, trade-quality, self-awareness, psychology-cost, DNA and pattern analysis.
`;
  }
  if (lvl === "deep") {
    return `
REPORT SCOPE (deep report) — everything above, plus a "deepInsights" object in the JSON:
- weekOverWeek: 1 paragraph comparing this week with "priorWeek" using only its exact numbers and deltas. Empty string if "priorWeek" is absent.
- behaviouralInsights: 3–5 objects {"title", "evidence", "impact"} linking emotions, patterns or discipline to P&L with exact numbers.
- setupReview: one object {"setup", "verdict", "evidence"} per setup in breakdowns.topStrategies (max 5).
- detailedRecommendations: 3–5 objects {"title", "why", "how", "successMetric"}; successMetric must be measurable next week.
- Action Plan: up to 5 checklist items instead of 3.
`;
  }
  return "";
}

module.exports = {
  COOLDOWN_HOURS,
  WEEKLY_REPORT_VERSION,
  cooldownHoursFor,
  fallbackDeepInsights,
  levelRank,
  normalizeDeepInsights,
  normalizeLevel,
  promptScopeBlock,
  promptVersionFor,
  scopeFeedbackForLevel,
  scopeSnapshotForLevel,
};
