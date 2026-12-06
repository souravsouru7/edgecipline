"use strict";

// Subscription tiers (Phase 3). One vocabulary for every payment system and
// every gate. Values are lowercase because they are stored on documents
// (User.entitlements[].tier, Payment.tier, EntitlementAdjustment.tier).
//
// FREE is internal: it is never sold and never rendered as a pricing card.

const TIERS = Object.freeze({
  FREE: "free",
  STARTER: "starter",
  PRO: "pro",
  ELITE: "elite",
});

const TIER_VALUES = Object.freeze(Object.values(TIERS));
const PAID_TIERS = Object.freeze([TIERS.STARTER, TIERS.PRO, TIERS.ELITE]);

const TIER_RANK = Object.freeze({ free: 0, starter: 1, pro: 2, elite: 3 });

const TIER_LABELS = Object.freeze({
  free: "Free",
  starter: "Starter",
  pro: "Pro",
  elite: "Elite",
});

// Official monthly prices (INR). Web charges these through PLAN_CONFIG; the
// stores charge whatever is set in Play Console / App Store Connect, which
// must be configured to match (docs/subscription-tiers-setup.md).
const TIER_PRICES_INR = Object.freeze({ starter: 349, pro: 699, elite: 999 });

// What every pre-tier paid record means. Before Phase 3 there was a single
// paid level ("Pro") and its limits were exactly the new PRO limits (coach
// 40/day, uploads 50/day), so mapping legacy entitlement to PRO removes
// nothing anyone had.
const LEGACY_PAID_TIER = TIERS.PRO;

function normalizeTier(value) {
  const tier = String(value || "").trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(TIER_RANK, tier) ? tier : null;
}

function tierRank(tier) {
  return TIER_RANK[normalizeTier(tier) || TIERS.FREE];
}

function maxTier(...tiers) {
  return tiers
    .map((t) => normalizeTier(t) || TIERS.FREE)
    .reduce((best, t) => (TIER_RANK[t] > TIER_RANK[best] ? t : best), TIERS.FREE);
}

function isAtLeast(tier, required) {
  return tierRank(tier) >= tierRank(required);
}

// MissionTemplate.requiredPlan used "free" | "premium" before tiers.
function tierForRequiredPlan(requiredPlan) {
  if (!requiredPlan || requiredPlan === "free") return TIERS.FREE;
  if (requiredPlan === "premium") return LEGACY_PAID_TIER;
  return normalizeTier(requiredPlan) || LEGACY_PAID_TIER;
}

module.exports = {
  LEGACY_PAID_TIER,
  PAID_TIERS,
  TIERS,
  TIER_LABELS,
  TIER_PRICES_INR,
  TIER_RANK,
  TIER_VALUES,
  isAtLeast,
  maxTier,
  normalizeTier,
  tierForRequiredPlan,
  tierRank,
};
