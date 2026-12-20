"use strict";

// Tier shaping of deterministic analytics (Phase 3, T6). Pure functions over
// the tier-agnostic analytics snapshot; applied where a response leaves the
// server, never to internal consumers (coach context, weekly report, coach
// feed), so the shared cache and every AI prompt keep the full data.
//
// Lower levels keep the exact field names with empty values — the same shape
// the app already renders for "not enough data" — plus a `tierLimits` block
// saying what the next tier adds. No client ever meets a missing key.

const { featureLevel, hasFeatureLevel, requiredTierFor } = require("../services/entitlementService");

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

// "P&L without mistakes" for a tier that doesn't have it: what to show
// behind the blur and nothing else. No money figure leaves the server, so the
// blur cannot be undone in the browser.
function lockedWithoutMistakes(withoutMistakes) {
  const hasData = Boolean(withoutMistakes && !withoutMistakes.insufficient && withoutMistakes.headline);
  return {
    locked: true,
    upgradeTier: requiredTierFor("pnlWithoutMistakes", true),
    hasData,
    cause: hasData ? withoutMistakes.headline.cause : null,
  };
}

// `withoutMistakesAllowed` comes from the pnlWithoutMistakes entitlement
// (shapePsychologyCostFor); when omitted it follows the level, which matches
// the matrix (basic = Free/Starter = not included).
function shapePsychologyCost(psychologyCost, level, withoutMistakesAllowed = level !== "basic") {
  if (!psychologyCost || typeof psychologyCost !== "object") return psychologyCost;
  const shaped = shapePsychologyCostLevel(psychologyCost, level);
  if (withoutMistakesAllowed || !("withoutMistakes" in psychologyCost)) return shaped;
  return { ...shaped, withoutMistakes: lockedWithoutMistakes(psychologyCost.withoutMistakes) };
}

function shapePsychologyCostLevel(psychologyCost, level) {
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

// Rule-by-rule results (followed vs broken P&L per rule) are the paid
// `setupRuleStats` feature. Without it the Discipline page keeps follow
// rates, counts and win rates, but no money figure per rule leaves the server.
const RULE_MONEY_FIELDS = Object.freeze([
  "netPnLFollowed", "netPnLBroken", "avgPnLFollowed", "avgPnLBroken", "pnlDifference", "costOfBreaking",
]);
const RULE_MONEY_INSIGHTS = Object.freeze(["discipline-violation-cost-", "discipline-valuable-"]);

function stripRuleMoney(rule) {
  if (!rule || typeof rule !== "object") return rule;
  const out = { ...rule };
  for (const field of RULE_MONEY_FIELDS) out[field] = null;
  return out;
}

function shapeDiscipline(discipline, ruleResultsAllowed) {
  if (ruleResultsAllowed || !discipline || typeof discipline !== "object" || discipline.insufficient) {
    return discipline;
  }
  const dna = discipline.dnaIntegration || {};
  return {
    ...discipline,
    ruleAnalytics: Array.isArray(discipline.ruleAnalytics) ? discipline.ruleAnalytics.map(stripRuleMoney) : discipline.ruleAnalytics,
    ruleCostAnalytics: {
      topByCost: [],
      topByFrequency: (discipline.ruleCostAnalytics?.topByFrequency || []).map(stripRuleMoney),
    },
    dnaIntegration: {
      ...dna,
      strongestRule: stripRuleMoney(dna.strongestRule ?? null),
      weakestRule: stripRuleMoney(dna.weakestRule ?? null),
      mostValuableRule: null,
      mostExpensiveViolation: null,
    },
    coachInsights: (discipline.coachInsights || []).filter(
      (insight) => !RULE_MONEY_INSIGHTS.some((prefix) => String(insight?.id || "").startsWith(prefix))
    ),
    ruleResultsLocked: { upgradeTier: requiredTierFor("setupRuleStats", true) },
  };
}

function shapeDisciplineFor(user, discipline) {
  return shapeDiscipline(discipline, hasFeatureLevel(user, "setupRuleStats", true));
}

function shapePsychologyCostFor(user, psychologyCost) {
  return shapePsychologyCost(
    psychologyCost,
    featureLevel(user, "psychologyCost"),
    hasFeatureLevel(user, "pnlWithoutMistakes", true)
  );
}

function shapePatternsFor(user, patterns) {
  return shapePatterns(patterns, featureLevel(user, "patterns"));
}

module.exports = {
  PATTERN_MODULES,
  shapeDiscipline,
  shapeDisciplineFor,
  shapePatterns,
  shapePatternsFor,
  shapePsychologyCost,
  shapePsychologyCostFor,
};
