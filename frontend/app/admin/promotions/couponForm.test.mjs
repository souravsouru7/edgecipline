import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_COUPON, couponPayload, couponToForm, describeRules, fieldErrorsFrom, planLabel, validateCoupon,
} from "./couponForm.mjs";

const NOW = new Date("2026-12-17T10:00:00Z");
const valid = { ...EMPTY_COUPON, code: "SAVE20", campaignId: "c1" };

test("plan labels, new and old", () => {
  assert.equal(planLabel("starter_monthly"), "Starter");
  assert.equal(planLabel("elite_monthly"), "Elite");
  assert.equal(planLabel("3_months"), "Pro 3 months (old)");
});

test("a plain 20% coupon is valid", () => {
  assert.deepEqual(validateCoupon(valid, { now: NOW }), {});
});

test("required code and campaign", () => {
  const errors = validateCoupon({ ...valid, code: " ", campaignId: "" }, { now: NOW });
  assert.equal(errors.code, "Enter a code");
  assert.equal(errors.campaignId, "Pick a campaign");
});

test("percent must be 1–99", () => {
  assert.match(validateCoupon({ ...valid, discountValue: "100" }, { now: NOW }).discountValue, /1 and 99/);
  assert.match(validateCoupon({ ...valid, discountValue: "0.5" }, { now: NOW }).discountValue, /1 and 99/);
});

test("fixed discount stays below the cheapest chosen plan", () => {
  const fixed = { ...valid, discountType: "fixed", discountValue: "400" };
  assert.equal(
    validateCoupon({ ...fixed, applicablePlanTypes: ["starter_monthly"] }, { now: NOW }).discountValue,
    "Discount must be less than ₹349 (Starter)"
  );
  assert.equal(validateCoupon({ ...fixed, applicablePlanTypes: ["pro_monthly"] }, { now: NOW }).discountValue, undefined);
  assert.match(validateCoupon({ ...fixed, discountValue: "10.5" }, { now: NOW }).discountValue, /whole rupees/);
});

test("lowest plan price can't be above every chosen plan", () => {
  const errors = validateCoupon({ ...valid, minAmount: "700", applicablePlanTypes: ["starter_monthly", "pro_monthly"] }, { now: NOW });
  assert.match(errors.minAmount, /₹699 or less/);
});

test("uses per user vs total uses, and uses so far", () => {
  assert.match(validateCoupon({ ...valid, maxRedemptions: "2", maxPerUser: "3" }, { now: NOW }).maxPerUser, /more than total/);
  const existing = { redemptionCount: 4, reservedCount: 1 };
  assert.match(validateCoupon({ ...valid, maxRedemptions: "3" }, { now: NOW, existing }).maxRedemptions, /Already used 5/);
});

test("expiry: after start, and in the future unless unchanged", () => {
  assert.match(
    validateCoupon({ ...valid, startsAt: "2027-01-02T10:00", expiresAt: "2027-01-01T10:00" }, { now: NOW }).expiresAt,
    /after the start/
  );
  assert.match(validateCoupon({ ...valid, expiresAt: "2026-01-01T10:00" }, { now: NOW }).expiresAt, /future/);
  const existing = { expiresAt: new Date("2026-01-01T10:00").toISOString() };
  assert.equal(validateCoupon({ ...valid, expiresAt: "2026-01-01T10:00" }, { now: NOW, existing }).expiresAt, undefined);
});

test("old plan keys load as Pro and are flagged", () => {
  const { form, hadOldPlans } = couponToForm({ codeDisplay: "OLD", applicablePlanTypes: ["monthly", "6_months"] });
  assert.equal(hadOldPlans, true);
  assert.deepEqual(form.applicablePlanTypes, ["pro_monthly"]);
});

test("payload: create drops blanks, update clears them", () => {
  const create = couponPayload(valid);
  assert.equal("maxRedemptions" in create, false);
  assert.equal("expiresAt" in create, false);
  const update = couponPayload(valid, { forUpdate: true });
  assert.equal(update.maxRedemptions, "");
  assert.equal(update.expiresAt, "");
  assert.equal(update.minAmount, 0);
});

test("API field errors map to form fields", () => {
  assert.deepEqual(fieldErrorsFrom({ details: [{ field: "body.discountValue", message: "Too big" }] }), { discountValue: "Too big" });
  assert.deepEqual(fieldErrorsFrom(new Error("x")), {});
});

test("rules read plainly", () => {
  assert.equal(describeRules({ applicablePlanTypes: ["starter_monthly", "pro_monthly"], maxPerUser: 1 }), "Starter / Pro");
  assert.equal(describeRules({ applicablePlanTypes: [], newPurchaseOnly: true }), "All plans · new buyers and upgrades");
});
