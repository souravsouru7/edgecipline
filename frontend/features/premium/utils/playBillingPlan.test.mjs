import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto, createHash } from "node:crypto";
import {
  BASE_PLAN_LABELS,
  BASE_PLAN_ORDER,
  DOWNGRADE_AT_PERIOD_END,
  PURCHASE_STATE_PURCHASED,
  PURCHASE_STATE_PENDING,
  SELLABLE_BASE_PLANS,
  isTierDowngrade,
  resolveReplacementMode,
  selectSellableOffers,
  tierForBasePlan,
  fingerprintPurchaseToken,
  findCurrentDevicePurchase,
} from "./playBillingPlan.mjs";

const STARTER = "edgecipline-starter-monthly";
const PRO = "edgecipline-pro-monthly";
const ELITE = "edgecipline-elite-monthly";
const PRO_3M = "edgecipline-pro-3month";
const PRO_6M = "edgecipline-pro-6month";

const PRODUCT = "edgecipline_pro";
const TOKEN_A = "edgecipline-test-purchase-token-A-000000000000000000";
const TOKEN_B = "edgecipline-test-purchase-token-B-000000000000000000";
const subtle = webcrypto.subtle;

// The backend's fingerprint (utils/playAccountIdentity.fingerprintPurchaseToken).
const backendRef = (token) => createHash("sha256").update(token).digest("hex").slice(0, 16);

test("every recognised base plan maps to its tier; legacy 3/6-month are Pro", () => {
  assert.equal(tierForBasePlan(STARTER), "starter");
  assert.equal(tierForBasePlan(PRO), "pro");
  assert.equal(tierForBasePlan(ELITE), "elite");
  assert.equal(tierForBasePlan(PRO_3M), "pro");
  assert.equal(tierForBasePlan(PRO_6M), "pro");
  assert.equal(tierForBasePlan("edgecipline-pro-weekly"), null);
  assert.equal(BASE_PLAN_LABELS[STARTER], "Starter");
  assert.equal(BASE_PLAN_LABELS[ELITE], "Elite");
  assert.equal(BASE_PLAN_LABELS[PRO_6M], "Pro · 6 months");
});

test("resolveReplacementMode: higher tier → CHARGE_FULL_PRICE", () => {
  assert.equal(resolveReplacementMode(STARTER, PRO), "CHARGE_FULL_PRICE");
  assert.equal(resolveReplacementMode(STARTER, ELITE), "CHARGE_FULL_PRICE");
  assert.equal(resolveReplacementMode(PRO, ELITE), "CHARGE_FULL_PRICE");
  // A legacy 6-month Pro moving up to Elite is still an upgrade.
  assert.equal(resolveReplacementMode(PRO_6M, ELITE), "CHARGE_FULL_PRICE");
});

test("resolveReplacementMode: lower tier is not a switch (runs to the end first)", () => {
  for (const [from, to] of [[ELITE, PRO], [ELITE, STARTER], [PRO, STARTER], [PRO_6M, STARTER]]) {
    assert.equal(isTierDowngrade(from, to), true);
    assert.throws(() => resolveReplacementMode(from, to), (err) => err.code === DOWNGRADE_AT_PERIOD_END);
  }
  assert.equal(isTierDowngrade(STARTER, ELITE), false);
  assert.equal(isTierDowngrade(PRO_6M, PRO), false);
});

test("resolveReplacementMode: same tier (legacy Pro) keeps the old length rule; unknown throws", () => {
  assert.equal(resolveReplacementMode(PRO_6M, PRO), "WITH_TIME_PRORATION");
  assert.equal(resolveReplacementMode(PRO_3M, PRO), "WITH_TIME_PRORATION");
  assert.equal(resolveReplacementMode(PRO, PRO_6M), "CHARGE_FULL_PRICE");
  assert.throws(() => resolveReplacementMode("edgecipline-pro-lifetime", PRO), /Unknown base plan/);
  assert.throws(() => resolveReplacementMode(PRO, "edgecipline-pro-weekly"), /Unknown base plan/);
  assert.throws(() => resolveReplacementMode(null, PRO), /Unknown base plan/);
});

test("paywall shows Starter, Pro, Elite only — cheapest first, no promos, no 3/6-month", () => {
  const offers = [
    { basePlanId: ELITE, offerId: null, formattedPrice: "₹999" },
    { basePlanId: PRO_6M, offerId: null, formattedPrice: "₹1,499" }, // legacy, not sold
    { basePlanId: "edgecipline-pro-weekly", offerId: null, formattedPrice: "₹99" }, // not ours
    { basePlanId: PRO, offerId: "intro-7d", formattedPrice: "₹1" }, // promo variant
    { basePlanId: PRO, offerId: null, formattedPrice: "₹699" },
    { basePlanId: PRO_3M, offerId: null, formattedPrice: "₹899" }, // legacy, not sold
    { basePlanId: STARTER, offerId: null, formattedPrice: "₹349" },
    null,
  ];

  const sellable = selectSellableOffers(offers);

  assert.deepEqual(sellable.map((o) => o.basePlanId), [STARTER, PRO, ELITE]);
  assert.deepEqual([...BASE_PLAN_ORDER], [...SELLABLE_BASE_PLANS]);
  assert.ok(sellable.every((o) => !o.offerId));
});

test("plans not created in Play Console yet simply don't show", () => {
  // Today only Pro exists in Play Console.
  const offers = [{ basePlanId: PRO, offerId: null, formattedPrice: "₹699" }];
  assert.deepEqual(selectSellableOffers(offers).map((o) => o.basePlanId), [PRO]);
});

test("the server's sellable list narrows what is shown", () => {
  const offers = [STARTER, PRO, ELITE].map((basePlanId) => ({ basePlanId, offerId: null }));
  assert.deepEqual(selectSellableOffers(offers, [PRO, ELITE]).map((o) => o.basePlanId), [PRO, ELITE]);
  // A server list can never add a plan we do not sell.
  assert.deepEqual(selectSellableOffers([{ basePlanId: PRO_6M, offerId: null }], [PRO_6M]), []);
});

test("the client fingerprint equals the backend fingerprint", async () => {
  assert.equal(await fingerprintPurchaseToken(TOKEN_A, subtle), backendRef(TOKEN_A));
  assert.equal((await fingerprintPurchaseToken(TOKEN_A, subtle)).length, 16);
  assert.equal(await fingerprintPurchaseToken("", subtle), null);
  assert.equal(await fingerprintPurchaseToken(TOKEN_A, null), null);
});

test("paywall treats a tap as a switch only when the device token matches the server's purchaseRef", async () => {
  const devicePurchases = [
    { purchaseToken: TOKEN_A, purchaseState: PURCHASE_STATE_PURCHASED, products: [PRODUCT] },
  ];

  // Same subscription the server knows → switch.
  const match = await findCurrentDevicePurchase(devicePurchases, PRODUCT, backendRef(TOKEN_A), subtle);
  assert.equal(match?.purchaseToken, TOKEN_A);

  // Shared phone: the device holds someone ELSE's subscription → not a switch.
  const other = await findCurrentDevicePurchase(devicePurchases, PRODUCT, backendRef(TOKEN_B), subtle);
  assert.equal(other, null);

  // No server ref at all → never a switch.
  assert.equal(await findCurrentDevicePurchase(devicePurchases, PRODUCT, null, subtle), null);
});

test("a pending or foreign-product purchase is never the replacement target", async () => {
  const devicePurchases = [
    { purchaseToken: TOKEN_A, purchaseState: PURCHASE_STATE_PENDING, products: [PRODUCT] },
    { purchaseToken: TOKEN_B, purchaseState: PURCHASE_STATE_PURCHASED, products: ["com.other.pro"] },
  ];
  assert.equal(await findCurrentDevicePurchase(devicePurchases, PRODUCT, backendRef(TOKEN_A), subtle), null);
  assert.equal(await findCurrentDevicePurchase(devicePurchases, PRODUCT, backendRef(TOKEN_B), subtle), null);
});
