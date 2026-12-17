"use strict";

// Tier resolution and entitlement checks (Phase 3). Every gate in the app
// asks this module — never isPremium() — what a user may do.
//
// Where a tier comes from
// -----------------------
// User.entitlements holds tier WINDOWS, one set per payment source:
//   { source: razorpay | google_play | app_store, tier, startsAt, expiresAt }
// Each provider's recompute replaces only its own source's windows
// (setSourceWindows). The tier at a moment is the highest tier among windows
// covering that moment, so an expired Elite window cannot keep granting Elite
// even before any recompute runs.
//
// The per-provider expiry fields (subscriptionExpiry, playEntitlementExpiry,
// appStoreEntitlementExpiry) remain the authority for WHETHER a source is
// active — isPremium() is unchanged. Windows only say WHICH tier. When a
// source is active but has no covering window (records written before tiers,
// or a window/expiry divergence while the ledger is in shadow mode), the
// source's most recent window tier is used, else LEGACY_PAID_TIER (PRO). That
// can only ever keep or raise access, never silently downgrade a payer.

const {
  LEGACY_PAID_TIER,
  TIERS,
  TIER_LABELS,
  maxTier,
  normalizeTier,
  tierRank,
} = require("../constants/plans");
const { ENTITLEMENT_MATRIX, FEATURE_LEVELS, PRO_TASTE } = require("../config/entitlements");
const {
  hasActiveAppStoreSubscription,
  hasActivePlaySubscription,
  hasActiveSubscription,
  isPremium,
  isTrialActive,
} = require("../utils/premium");
const ApiError = require("../utils/ApiError");
const { foundingMemberPayload } = require("../utils/foundingMember");

const SOURCES = Object.freeze(["razorpay", "google_play", "app_store"]);

const toMs = (value) => {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
};

function windowsFor(user, source) {
  return (Array.isArray(user?.entitlements) ? user.entitlements : []).filter((w) => w && w.source === source);
}

function coveringTier(windows, now) {
  let best = null;
  for (const w of windows) {
    const start = toMs(w.startsAt) ?? -Infinity;
    const end = toMs(w.expiresAt);
    if (end === null || start > now || end <= now) continue;
    best = best ? maxTier(best, w.tier) : normalizeTier(w.tier);
  }
  return best;
}

function latestWindowTier(windows) {
  const sorted = [...windows].filter((w) => normalizeTier(w.tier)).sort((a, b) => (toMs(b.expiresAt) ?? 0) - (toMs(a.expiresAt) ?? 0));
  return sorted.length ? normalizeTier(sorted[0].tier) : null;
}

// The tier an ACTIVE source grants right now.
function activeSourceTier(user, source, now) {
  const windows = windowsFor(user, source);
  return coveringTier(windows, now) || latestWindowTier(windows) || LEGACY_PAID_TIER;
}

/**
 * The user's effective tier at `now`.
 * Returns { tier, source } where source is the provider granting it
 * ("admin_role" | "razorpay" | "google_play" | "app_store" | "trial" | null).
 */
function resolveTier(user, now = Date.now(), { withTaste = true } = {}) {
  if (!user) return { tier: TIERS.FREE, source: null };
  if (user.role === "admin") return { tier: TIERS.ELITE, source: "admin_role" };

  const candidates = [];
  if (hasActiveSubscription(user, now)) candidates.push(["razorpay", activeSourceTier(user, "razorpay", now)]);
  if (hasActivePlaySubscription(user, now)) candidates.push(["google_play", activeSourceTier(user, "google_play", now)]);
  if (hasActiveAppStoreSubscription(user, now)) candidates.push(["app_store", activeSourceTier(user, "app_store", now)]);
  // Admin grants are recorded in the Razorpay ledger (EntitlementAdjustment),
  // so they arrive as "razorpay" windows; there is deliberately no separate
  // admin source here, which keeps isPremium() and the tier in lock-step.
  if (isTrialActive(user, now)) candidates.push(["trial", LEGACY_PAID_TIER]);

  let best = { tier: TIERS.FREE, source: null };
  for (const [source, tier] of candidates) {
    if (tierRank(tier) > tierRank(best.tier)) best = { tier, source };
  }
  // 7-day Pro taste: lifts an active paid Starter, nothing else. Free stays
  // Free (so isPremium and the tier always agree) and it ends with Starter.
  if (withTaste && best.tier === PRO_TASTE.forTier && SOURCES.includes(best.source) && proTasteActive(user, now)) {
    return { tier: PRO_TASTE.grantsTier, source: "pro_taste" };
  }
  return best;
}

function proTasteActive(user, now = Date.now()) {
  const start = toMs(user?.proTaste?.startsAt);
  const end = toMs(user?.proTaste?.endsAt);
  return start !== null && end !== null && start <= now && now < end;
}

// What the apps show: "You're trying Pro free — 5 days left". Active only
// while it is actually lifting the tier.
function proTastePayload(user, now = Date.now()) {
  if (!user?.proTaste?.endsAt) return null;
  const endsAt = new Date(user.proTaste.endsAt);
  const active = resolveTier(user, now).source === "pro_taste";
  return {
    active,
    endsAt: endsAt.toISOString(),
    daysLeft: active ? Math.max(1, Math.ceil((endsAt.getTime() - now) / (24 * 60 * 60 * 1000))) : 0,
  };
}

// The tier the user pays for, ignoring the 7-day Pro taste. Plan cards and
// "current plan" use this — during the taste the user is still on Starter.
function getPaidTier(user, now = Date.now()) {
  return resolveTier(user, now, { withTaste: false }).tier;
}

// Highest tier the user is PAYING for right now (Razorpay, Play or App Store),
// or null. Trials, the Pro taste and the admin role don't count: coupons use
// this to tell a paying subscriber from everyone else.
function activePaidTier(user, now = Date.now()) {
  if (!user) return null;
  let best = null;
  if (hasActiveSubscription(user, now)) best = activeSourceTier(user, "razorpay", now);
  if (hasActivePlaySubscription(user, now)) {
    const tier = activeSourceTier(user, "google_play", now);
    best = best ? maxTier(best, tier) : tier;
  }
  if (hasActiveAppStoreSubscription(user, now)) {
    const tier = activeSourceTier(user, "app_store", now);
    best = best ? maxTier(best, tier) : tier;
  }
  return best;
}

function getUserTier(user, now = Date.now()) {
  return resolveTier(user, now).tier;
}

function getEntitlements(user, now = Date.now()) {
  const { tier, source } = resolveTier(user, now);
  const spec = ENTITLEMENT_MATRIX[tier] || ENTITLEMENT_MATRIX.free;
  return {
    tier,
    tierLabel: TIER_LABELS[tier],
    source,
    // Kept for every shipped client that reads it.
    premium: tier !== TIERS.FREE,
    limits: spec.limits,
    features: spec.features,
  };
}

// What status APIs return (Phase 3, T14): the effective tier, its label and
// the entitlement structure from config/entitlements.js. Computed from the
// user document the caller already has — no database read. `source` is left
// out (the existing `provider` field already names the processor) and so is
// the operational OCR enforcement mode, which is not an entitlement.
function entitlementPayload(user, now = Date.now()) {
  const ent = getEntitlements(user, now);
  const { mode, ...ocr } = ent.limits.ocr || {};
  return {
    tier: ent.tier,
    tierLabel: ent.tierLabel,
    entitlements: {
      tier: ent.tier,
      tierLabel: ent.tierLabel,
      premium: ent.premium,
      limits: { ...ent.limits, ocr },
      features: { ...ent.features },
      // Additive: level order per feature and the lowest tier for each level,
      // so the app can show "Unlock with Pro" without its own copy of the matrix.
      levels: FEATURE_LEVELS,
      requiredTiers: REQUIRED_TIERS,
    },
    // 7-day Pro taste (additive): { active, endsAt, daysLeft } or null.
    proTaste: proTastePayload(user, now),
    // Founding Member (additive): { seat, since, lockedUntil, priceLocked } or null.
    foundingMember: foundingMemberPayload(user, now),
  };
}

function featureLevel(user, feature, now = Date.now()) {
  if (!FEATURE_LEVELS[feature]) throw new Error(`Unknown entitlement feature: ${feature}`);
  return getEntitlements(user, now).features[feature];
}

function hasFeatureLevel(user, feature, level, now = Date.now()) {
  const levels = FEATURE_LEVELS[feature];
  if (!levels) throw new Error(`Unknown entitlement feature: ${feature}`);
  const actual = featureLevel(user, feature, now);
  return levels.indexOf(actual) >= levels.indexOf(level);
}

// The lowest tier that grants `feature` at `level` (for upgrade prompts).
function requiredTierFor(feature, level) {
  for (const tier of [TIERS.FREE, TIERS.STARTER, TIERS.PRO, TIERS.ELITE]) {
    const levels = FEATURE_LEVELS[feature];
    const actual = ENTITLEMENT_MATRIX[tier].features[feature];
    if (levels.indexOf(actual) >= levels.indexOf(level)) return tier;
  }
  return TIERS.ELITE;
}

// { psychologyCost: { basic: "free", full: "pro", deep: "elite" }, tiltGuard: { false: "free", true: "pro" }, … }
const REQUIRED_TIERS = Object.freeze(Object.fromEntries(
  Object.entries(FEATURE_LEVELS).map(([feature, levels]) => [
    feature,
    Object.fromEntries(levels.map((lvl) => [String(lvl), requiredTierFor(feature, lvl)])),
  ]),
));

function tierRequiredError({ user, feature, level }) {
  const currentTier = getUserTier(user);
  const requiredTier = requiredTierFor(feature, level);
  return new ApiError(
    403,
    `This needs the ${TIER_LABELS[requiredTier]} plan.`,
    "TIER_REQUIRED",
    { feature, level, requiredTier, currentTier }
  );
}

function assertFeatureLevel(user, feature, level) {
  if (!hasFeatureLevel(user, feature, level)) throw tierRequiredError({ user, feature, level });
}

/**
 * Replace one source's windows on a user. Returns the new array (pure) so
 * callers can $set it inside their own update / transaction.
 */
function setSourceWindows(existing, source, windows) {
  if (!SOURCES.includes(source)) throw new Error(`Unknown entitlement source: ${source}`);
  const kept = (Array.isArray(existing) ? existing : []).filter((w) => w && w.source !== source);
  const next = (windows || [])
    .map((w) => ({
      source,
      tier: normalizeTier(w.tier),
      startsAt: w.startsAt ? new Date(w.startsAt) : null,
      expiresAt: w.expiresAt ? new Date(w.expiresAt) : null,
      ref: w.ref ? String(w.ref) : null,
    }))
    .filter((w) => w.tier && w.tier !== TIERS.FREE && w.expiresAt);
  return [...kept.map((w) => (typeof w.toObject === "function" ? w.toObject() : w)), ...next];
}

/**
 * Aggregation-pipeline stage that atomically replaces one source's windows
 * on the user document, leaving every other source's windows untouched.
 * Atomic per document, so a Play recompute and a Razorpay sync racing on the
 * same user cannot overwrite each other's windows (a read-modify-write could).
 */
function sourceWindowsStage(source, windows) {
  const next = setSourceWindows([], source, windows);
  return {
    $set: {
      entitlements: {
        $concatArrays: [
          {
            $filter: {
              input: { $ifNull: ["$entitlements", []] },
              cond: { $ne: ["$$this.source", source] },
            },
          },
          { $literal: next },
        ],
      },
    },
  };
}

// Compatibility guard used in tests: isPremium and tier must always agree.
function isPremiumConsistent(user, now = Date.now()) {
  return isPremium(user) === (getUserTier(user, now) !== TIERS.FREE);
}

module.exports = {
  SOURCES,
  activePaidTier,
  assertFeatureLevel,
  entitlementPayload,
  featureLevel,
  getEntitlements,
  getPaidTier,
  getUserTier,
  hasFeatureLevel,
  isPremiumConsistent,
  proTasteActive,
  proTastePayload,
  requiredTierFor,
  resolveTier,
  setSourceWindows,
  sourceWindowsStage,
  tierRequiredError,
};
