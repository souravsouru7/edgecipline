import { test } from "node:test";
import assert from "node:assert/strict";
import { normaliseTier, pricingHref, requestedTier } from "./pricingLink.mjs";

test("links carry the plan and where the tap came from", () => {
  assert.equal(pricingHref("Pro", "coach-letter"), "/pricing?plan=pro&from=coach-letter");
  assert.equal(pricingHref("ELITE"), "/pricing?plan=elite");
  assert.equal(pricingHref(null, "sidebar"), "/pricing?from=sidebar");
  assert.equal(pricingHref(), "/pricing");
});

test("only real paid tiers are accepted", () => {
  assert.equal(normaliseTier("free"), null);
  assert.equal(normaliseTier("premium"), null);
  assert.equal(normaliseTier(" Starter "), "starter");
});

test("reads the plan from URLSearchParams or a plain object", () => {
  assert.equal(requestedTier(new URLSearchParams("plan=elite&from=x")), "elite");
  assert.equal(requestedTier({ plan: "pro" }), "pro");
  assert.equal(requestedTier(new URLSearchParams("plan=gold")), null);
});
