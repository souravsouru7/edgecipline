import test from "node:test";
import assert from "node:assert/strict";
import {
  PRODUCT_LABELS,
  SELLABLE_PRODUCT_ORDER,
  isLowerTier,
  preselectProduct,
  selectSellableProducts,
  tierForProduct,
} from "./appStorePlan.mjs";

const STARTER = "com.edgecipline.starter.monthly";
const PRO = "com.edgecipline.pro.monthly";
const ELITE = "com.edgecipline.elite.monthly";
const PRO_3M = "com.edgecipline.pro.3month";
const PRO_6M = "com.edgecipline.pro.6month";
const p = (productId) => ({ productId, displayPrice: "₹" });

test("tiers and labels; legacy 3/6-month are Pro", () => {
  assert.equal(tierForProduct(STARTER), "starter");
  assert.equal(tierForProduct(PRO), "pro");
  assert.equal(tierForProduct(ELITE), "elite");
  assert.equal(tierForProduct(PRO_6M), "pro");
  assert.equal(tierForProduct("com.other.app"), null);
  assert.equal(PRODUCT_LABELS[ELITE], "Elite");
  assert.equal(PRODUCT_LABELS[PRO_3M], "Pro · 3 months");
});

test("shows Starter, Pro, Elite only, cheapest first — 3/6-month never sold", () => {
  const shown = selectSellableProducts([p(ELITE), p(PRO_6M), p(PRO), p("com.other.app"), null, p(PRO_3M), p(STARTER)]);
  assert.deepEqual(shown.map((x) => x.productId), [STARTER, PRO, ELITE]);
  assert.deepEqual(shown.map((x) => x.productId), [...SELLABLE_PRODUCT_ORDER]);
});

test("products not created in App Store Connect yet don't show", () => {
  assert.deepEqual(selectSellableProducts([p(PRO)]).map((x) => x.productId), [PRO]);
  assert.deepEqual(selectSellableProducts([]), []);
});

test("the server's list narrows what is shown but can't add a legacy plan", () => {
  const all = [p(STARTER), p(PRO), p(ELITE)];
  assert.deepEqual(selectSellableProducts(all, [PRO, ELITE]).map((x) => x.productId), [PRO, ELITE]);
  assert.deepEqual(selectSellableProducts([p(PRO_6M)], [PRO_6M]), []);
});

test("lower tier detection", () => {
  assert.equal(isLowerTier(ELITE, STARTER), true);
  assert.equal(isLowerTier(PRO_6M, STARTER), true);
  assert.equal(isLowerTier(STARTER, ELITE), false);
  assert.equal(isLowerTier(PRO_6M, PRO), false);
  assert.equal(isLowerTier(null, STARTER), false);
});

test("pre-selects the next tier up, Pro with no plan", () => {
  const all = [p(STARTER), p(PRO), p(ELITE)];
  assert.equal(preselectProduct(all).productId, PRO);
  assert.equal(preselectProduct(all, STARTER).productId, PRO);
  assert.equal(preselectProduct(all, PRO).productId, ELITE);
  assert.equal(preselectProduct(all, PRO_6M).productId, ELITE);
  assert.equal(preselectProduct(all, ELITE).productId, STARTER);
  assert.equal(preselectProduct([p(STARTER)]).productId, STARTER);
  assert.equal(preselectProduct([]), null);
});
