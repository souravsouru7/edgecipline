"use strict";

// Tier plan cards for the paywall and status APIs (Phase 3, T14). Prices come
// from PLAN_CONFIG (via paymentService.listOrderablePlans); perks are derived
// from the entitlement matrix so the cards can never promise more than the
// server enforces. Free is a tier but never a card.

const { ENTITLEMENT_MATRIX } = require("../config/entitlements");
const { TIER_LABELS, TIERS, tierRank } = require("../constants/plans");

const TIER_ORDER = Object.freeze([TIERS.STARTER, TIERS.PRO, TIERS.ELITE]);

const FEATURE_PERKS = Object.freeze({
  psychologyCost: { basic: "Psychology cost overview", full: "Full psychology cost breakdown", deep: "Deep psychology cost with trade drill-down" },
  tradingDna: { basic: "Trading DNA overview", full: "Complete Trading DNA", multi_period: "Multi-period Trading DNA comparison" },
  patterns: { advanced: "Advanced pattern detection" },
  weeklyReport: { basic: "Weekly AI report summary", full: "Full weekly AI report", deep: "Deep weekly report with week-over-week insights" },
  reflections: { full: "Weekly reflection breakdown", advanced: "Advanced reflection pattern insights" },
  morningMentor: { personalised: "Personalised Morning Mentor", advanced: "Morning Mentor with daily priorities" },
  missions: { advanced: "Advanced missions and progress tracking", custom: "Personalised and custom missions" },
  executionReport: { basic: "Execution quality report", advanced: "Execution by setup and session", detailed: "Trade-by-trade execution report" },
  monthlyReview: { true: "Monthly review" },
  prioritySupport: { true: "Priority support" },
});

function perksFor(tier) {
  const spec = ENTITLEMENT_MATRIX[tier];
  if (!spec) return [];
  const { limits, features } = spec;
  const perks = [];
  if (limits.tradesLifetimePerMarket === null) perks.push("Unlimited trades");
  if (limits.ocr?.daily) perks.push(`${limits.ocr.daily} screenshot imports a day`);
  if (limits.coach?.daily) perks.push(`${limits.coach.daily} AI Coach questions a day`);
  for (const [feature, byLevel] of Object.entries(FEATURE_PERKS)) {
    const text = byLevel[String(features[feature])];
    if (text) perks.push(text);
  }
  return perks;
}

/**
 * Cards for every sellable tier plan, cheapest first. Each card keeps every
 * field of paymentService.listOrderablePlans() and adds tier facts relative
 * to the user's current tier.
 */
function buildTierPlanCards({ plans = [], currentTier = TIERS.FREE, withPerks = true } = {}) {
  const current = tierRank(currentTier);
  return plans
    .filter((plan) => plan.tier && TIER_ORDER.includes(plan.tier))
    .sort((a, b) => tierRank(a.tier) - tierRank(b.tier))
    .map((plan) => ({
      ...plan,
      tierLabel: TIER_LABELS[plan.tier],
      rank: tierRank(plan.tier),
      ...(withPerks ? { perks: perksFor(plan.tier) } : {}),
      current: plan.tier === currentTier,
      isUpgrade: tierRank(plan.tier) > current,
      isDowngrade: tierRank(plan.tier) < current,
      sellable: true,
    }));
}

// The plan the paywall pre-selects: the next tier up (Free / Starter → Pro,
// Pro → Elite), the current card for Elite, Pro as the fallback.
function defaultCardFor(cards, currentTier) {
  const current = tierRank(currentTier);
  const nextUp = cards.find((c) => c.rank > current && c.tier !== TIERS.STARTER) || cards.find((c) => c.rank > current);
  return nextUp || cards.find((c) => c.current) || cards.find((c) => c.tier === TIERS.PRO) || cards[0] || null;
}

module.exports = { TIER_ORDER, buildTierPlanCards, defaultCardFor, perksFor };
