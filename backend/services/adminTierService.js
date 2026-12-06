"use strict";

// Admin view of subscription tiers (Phase 3, T15). Read-only: it never decides
// access. Every tier here comes from entitlementService.resolveTier, the same
// resolver every gate uses, so the admin panel cannot disagree with the app.

const User = require("../models/Users");
const { PAID_TIERS, TIERS, TIER_LABELS, normalizeTier } = require("../constants/plans");
const { resolveTier } = require("./entitlementService");
const { getBillingProvider, getEffectiveExpiry } = require("../utils/premium");

// Only the fields resolveTier reads.
const TIER_PROJECTION = Object.freeze({
  role: 1,
  entitlements: 1,
  subscriptionStatus: 1,
  subscriptionPlan: 1,
  subscriptionExpiry: 1,
  playEntitlementExpiry: 1,
  appStoreEntitlementExpiry: 1,
  trial: 1,
});

const SUMMARY_SOURCES = Object.freeze(["razorpay", "google_play", "app_store", "trial"]);

// Additive fields for one user row in the admin panel.
function adminTierFields(user, now = Date.now()) {
  const { tier, source } = resolveTier(user, now);
  return {
    tier,
    tierLabel: TIER_LABELS[tier],
    tierSource: source,
    provider: getBillingProvider(user),
    effectiveExpiry: getEffectiveExpiry(user),
    // Founding Member seat number, or null.
    foundingSeat: user?.foundingMember?.seat || null,
  };
}

// A superset of every user who could resolve to a paid tier: any live paid
// source or trial. resolveTier then decides exactly, so this filter only has
// to never miss anyone (same conditions as utils/premium's has* checks).
function paidCandidateFilter(now = new Date()) {
  return {
    role: "user",
    $or: [
      {
        subscriptionStatus: "active",
        subscriptionPlan: { $nin: [null, "", "free"] },
        $or: [{ subscriptionExpiry: null }, { subscriptionExpiry: { $gte: now } }],
      },
      { playEntitlementExpiry: { $gt: now } },
      { appStoreEntitlementExpiry: { $gt: now } },
      { "trial.endsAt": { $gt: now } },
    ],
  };
}

// userId (string) -> { tier, source } for every user on a paid tier now.
async function paidTierIndex(now = new Date()) {
  const users = await User.find(paidCandidateFilter(now), TIER_PROJECTION).lean();
  const index = new Map();
  for (const user of users) {
    const { tier, source } = resolveTier(user, now.getTime());
    if (tier !== TIERS.FREE) index.set(String(user._id), { tier, source });
  }
  return index;
}

// Mongo filter fragment selecting users on `tier` right now.
async function userIdFilterForTier(tier, now = new Date()) {
  const index = await paidTierIndex(now);
  if (tier === TIERS.FREE) return { _id: { $nin: [...index.keys()] } };
  const ids = [...index].filter(([, v]) => v.tier === tier).map(([id]) => id);
  return { _id: { $in: ids } };
}

function parseTierQuery(value) {
  if (value === undefined || value === null || value === "") return null;
  return normalizeTier(value) || undefined; // undefined = invalid
}

// Users per tier and per paying source. Admin-role accounts are excluded.
async function getTierSummary(now = new Date()) {
  const [index, totalUsers] = await Promise.all([
    paidTierIndex(now),
    User.countDocuments({ role: "user" }),
  ]);
  const byTier = {};
  for (const tier of PAID_TIERS) {
    byTier[tier] = { total: 0, ...Object.fromEntries(SUMMARY_SOURCES.map((s) => [s, 0])) };
  }
  for (const { tier, source } of index.values()) {
    byTier[tier].total += 1;
    if (source in byTier[tier]) byTier[tier][source] += 1;
  }
  const paid = index.size;
  return {
    asOf: now.toISOString(),
    totalUsers,
    paid,
    free: Math.max(0, totalUsers - paid),
    byTier,
  };
}

module.exports = {
  TIER_PROJECTION,
  adminTierFields,
  getTierSummary,
  paidCandidateFilter,
  paidTierIndex,
  parseTierQuery,
  userIdFilterForTier,
};
