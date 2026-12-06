// Pure plan/replacement logic for the Google Play paywall. Kept free of React
// and of the `@/` alias so it can run under `node --test` and be imported by
// the paywall component unchanged.

// Every base plan we recognise, with its tier — mirrors the backend's
// BASE_PLANS (constants/googlePlay.js). The 3- and 6-month Pro plans are
// legacy: still recognised (an existing subscriber's current plan), never sold.
export const BASE_PLAN_TIER = Object.freeze({
  "edgecipline-starter-monthly": "starter",
  "edgecipline-pro-monthly": "pro",
  "edgecipline-elite-monthly": "elite",
  "edgecipline-pro-3month": "pro",
  "edgecipline-pro-6month": "pro",
});

const BASE_PLAN_MONTHS = Object.freeze({
  "edgecipline-starter-monthly": 1,
  "edgecipline-pro-monthly": 1,
  "edgecipline-elite-monthly": 1,
  "edgecipline-pro-3month": 3,
  "edgecipline-pro-6month": 6,
});

const TIER_RANK = Object.freeze({ starter: 1, pro: 2, elite: 3 });

// What we sell, cheapest first (Phase 3: monthly tiers only). Play returns
// offers in no guaranteed order, so the paywall imposes one — and anything
// not in this list is not something we sell, so it is never shown or charged.
export const SELLABLE_BASE_PLANS = Object.freeze([
  "edgecipline-starter-monthly",
  "edgecipline-pro-monthly",
  "edgecipline-elite-monthly",
]);

// Kept under its old name for any caller that imports it.
export const BASE_PLAN_ORDER = SELLABLE_BASE_PLANS;

export const BASE_PLAN_LABELS = Object.freeze({
  "edgecipline-starter-monthly": "Starter",
  "edgecipline-pro-monthly": "Pro",
  "edgecipline-elite-monthly": "Elite",
  "edgecipline-pro-3month": "Pro · 3 months",
  "edgecipline-pro-6month": "Pro · 6 months",
});

export function tierForBasePlan(basePlanId) {
  return BASE_PLAN_TIER[basePlanId] || null;
}

// A lower tier while a higher one is live. Not offered as a Play switch: the
// higher plan runs to its end first (same rule as web, 409
// PLAN_DOWNGRADE_NOT_AVAILABLE) — the user cancels it in the Play Store and
// subscribes to the lower tier once it ends.
export const DOWNGRADE_AT_PERIOD_END = "DOWNGRADE_AT_PERIOD_END";

export function isTierDowngrade(fromBasePlanId, toBasePlanId) {
  const from = TIER_RANK[tierForBasePlan(fromBasePlanId)];
  const to = TIER_RANK[tierForBasePlan(toBasePlanId)];
  return Boolean(from && to && to < from);
}

// Play purchase states, from Purchase.getPurchaseState().
export const PURCHASE_STATE_PURCHASED = 1;
export const PURCHASE_STATE_PENDING = 2;

// How a plan change is charged. The choice is a product decision, so it lives
// here in one place rather than in the native plugin:
//
//   Higher tier  -> CHARGE_FULL_PRICE (changes doc §7: "Play: charge full
//                   price"). Starts now; the old plan's remaining time is
//                   carried over by Play.
//   Lower tier   -> not a switch (throws DOWNGRADE_AT_PERIOD_END); see above.
//   Same tier (only a legacy 3/6-month Pro moving to monthly Pro), by length:
//   Longer plan  -> CHARGE_FULL_PRICE. The new plan starts now and is charged
//                   now; whatever was left on the old plan is carried over on
//                   top. The user sees exactly one charge for exactly the
//                   price shown, which is what "upgrade" should feel like.
//   Shorter plan -> WITH_TIME_PRORATION. Switch now, and the unused value of
//                   the longer plan becomes time on the shorter one. Nobody
//                   pays twice for the same days, and Play still issues a new
//                   purchase token immediately, so the verify path is the same
//                   as for a first purchase. (DEFERRED would be the classic
//                   "downgrade at period end", but its client callback shape
//                   is inconsistent across Play Store versions.)
//
// Both modes return a new purchase token in onPurchasesUpdated, and Play
// links it to the old one; the backend supersedes the old row from that link.
//
// Throws for a plan we do not recognise: a plan we do not sell must never be
// charged under a guessed mode.
export function resolveReplacementMode(fromBasePlanId, toBasePlanId) {
  const fromTier = tierForBasePlan(fromBasePlanId);
  const toTier = tierForBasePlan(toBasePlanId);
  if (!fromTier || !toTier) {
    throw new Error("Unknown base plan");
  }
  if (TIER_RANK[toTier] > TIER_RANK[fromTier]) return "CHARGE_FULL_PRICE";
  if (TIER_RANK[toTier] < TIER_RANK[fromTier]) {
    const err = new Error("A lower plan can start when your current plan ends");
    err.code = DOWNGRADE_AT_PERIOD_END;
    throw err;
  }
  return BASE_PLAN_MONTHS[toBasePlanId] > BASE_PLAN_MONTHS[fromBasePlanId]
    ? "CHARGE_FULL_PRICE"
    : "WITH_TIME_PRORATION";
}

// Base plans only, and only the ones we sell, in catalogue order. An offer
// with an offerId is a promotional or free-trial variant of a base plan;
// showing both would list the same tier twice at two different prices. A base
// plan that exists in Play Console but is not sellable (legacy 3/6-month, or
// anything unknown) is not offered at all — the backend refuses unknown ones
// (PLAY_BASE_PLAN_UNKNOWN), so listing it would take money for nothing.
// `serverIds` is /payments/google-play/config `basePlanIds`; when given, only
// plans the server says are on sale are shown. Plans not yet created in Play
// Console simply never come back from Play, so nothing breaks before then.
export function selectSellableOffers(playOffers, serverIds = null) {
  const allowed = Array.isArray(serverIds)
    ? SELLABLE_BASE_PLANS.filter((id) => serverIds.includes(id))
    : SELLABLE_BASE_PLANS;
  return (playOffers || [])
    .filter((offer) => offer && !offer.offerId && allowed.includes(offer.basePlanId))
    .sort((a, b) => allowed.indexOf(a.basePlanId) - allowed.indexOf(b.basePlanId));
}

// Same 16-hex fingerprint the backend derives (utils/playAccountIdentity), so
// the device can tell WHICH of its purchases the server's currentSubscription
// refers to without the server ever handing a token back down. `subtle` is
// injectable so the function can run under node:test without a window.
export async function fingerprintPurchaseToken(token, subtle = globalThis.crypto?.subtle) {
  if (!token || !subtle) return null;
  const digest = await subtle.digest("SHA-256", new TextEncoder().encode(String(token)));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 16);
}

// The device-side purchase that backs the server's idea of the current plan:
// the PURCHASED entry for our product whose fingerprint equals the server's
// `purchaseRef`. The match matters on a shared phone — Play returns whatever
// the signed-in GOOGLE account owns, which may be a different Edgecipline
// user's subscription, and replacing THAT would cancel their plan. No match
// means "not a switch": a plain purchase, and ITEM_ALREADY_OWNED → restore
// still catches a wrong guess. Only the server decides entitlement; this
// merely finds the token Play needs in order to replace it.
export async function findCurrentDevicePurchase(purchases, productId, purchaseRef, subtle) {
  if (!purchaseRef) return null;
  const candidates = (purchases || []).filter(
    (purchase) =>
      purchase?.purchaseState === PURCHASE_STATE_PURCHASED &&
      (purchase.products || []).includes(productId) &&
      purchase.purchaseToken
  );
  for (const purchase of candidates) {
    const ref = await fingerprintPurchaseToken(purchase.purchaseToken, subtle);
    if (ref && ref === purchaseRef) return purchase;
  }
  return null;
}
