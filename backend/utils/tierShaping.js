"use strict";

// Tier shaping of deterministic analytics (Phase 3, T6). Pure functions over
// the tier-agnostic analytics snapshot; applied where a response leaves the
// server, never to internal consumers (coach context, weekly report, coach
// feed), so the shared cache and every AI prompt keep the full data.
//
// Lower levels keep the exact field names with empty values — the same shape
// the app already renders for "not enough data" — plus a `tierLimits` block
// saying what the next tier adds. No client ever meets a missing key.

const { featureLevel, requiredTierFor } = require("../services/entitlementService");

const EMPTY_DNA = Object.freeze({
  mostExpensiveEmotion: null,
  mostProfitableEmotion: null,
  mostExpensiveMistake: null,
  mostProfitableBehavior: null,
  strongestDisciplineTrait: null,
  weakestDisciplineTrait: null,
});

const PATTERN_MODULES = Object.freeze([
  "lossStreaks", "winStreaks", "confidence", "mood", "emotions", "tradeQuality",
  "sessions", "dayOfWeek", "setupScore", "ruleViolations", "combinations",
]);

function limitsBlock(feature, level, nextLevel, hidden) {
  return {
    feature,
    level,
    nextLevel,
    upgradeTier: nextLevel ? requiredTierFor(feature, nextLevel) : null,
    hidden,
  };
}

function shapePsychologyCost(psychologyCost, level) {
  if (!psychologyCost || typeof psychologyCost !== "object") return psychologyCost;
  if (level === "deep") return psychologyCost;
  if (level === "full") {
    const { drilldown, ...rest } = psychologyCost;
    return { ...rest, tierLimits: limitsBlock("psychologyCost", "full", "deep", ["drilldown"]) };
  }
  // basic: totals, score and the top three leaks.
  const { drilldown, ...rest } = psychologyCost;
  return {
    ...rest,
    emotionalCosts: [],
    mistakeCosts: [],
    ruleViolations: [],
    behavioralDNA: { ...EMPTY_DNA },
    topLeaks: Array.isArray(psychologyCost.topLeaks) ? psychologyCost.topLeaks.slice(0, 3) : [],
    tierLimits: limitsBlock("psychologyCost", "basic", "full", ["emotionalCosts", "mistakeCosts", "ruleViolations", "behavioralDNA"]),
  };
}

function shapePatterns(patterns, level) {
  if (!patterns || typeof patterns !== "object") return patterns;
  if (level === "advanced") return patterns;
  const shaped = { ...patterns, aiContext: null, dnaEnrichment: null };
  for (const module of PATTERN_MODULES) shaped[module] = null;
  shaped.tierLimits = limitsBlock("patterns", "basic", "advanced", PATTERN_MODULES);
  return shaped;
}

function shapePsychologyCostFor(user, psychologyCost) {
  return shapePsychologyCost(psychologyCost, featureLevel(user, "psychologyCost"));
}

function shapePatternsFor(user, patterns) {
  return shapePatterns(patterns, featureLevel(user, "patterns"));
}

module.exports = {
  PATTERN_MODULES,
  shapePatterns,
  shapePatternsFor,
  shapePsychologyCost,
  shapePsychologyCostFor,
};
