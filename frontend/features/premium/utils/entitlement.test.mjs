import { test } from "node:test";
import assert from "node:assert/strict";
import { featureAccess, hasFeature, requiredTierFor, tierRequiredFromError } from "./entitlement.mjs";

const ent = (features) => ({
  features,
  levels: { psychologyCost: ["basic", "full", "deep"], tiltGuard: [false, true] },
  requiredTiers: {
    psychologyCost: { basic: "free", full: "pro", deep: "elite" },
    tiltGuard: { false: "free", true: "pro" },
  },
});

test("level features compare by level order", () => {
  const pro = ent({ psychologyCost: "full", tiltGuard: true });
  assert.equal(hasFeature(pro, "psychologyCost", "basic"), true);
  assert.equal(hasFeature(pro, "psychologyCost", "full"), true);
  assert.equal(hasFeature(pro, "psychologyCost", "deep"), false);
});

test("boolean features", () => {
  assert.equal(hasFeature(ent({ tiltGuard: true }), "tiltGuard"), true);
  assert.equal(hasFeature(ent({ tiltGuard: false }), "tiltGuard"), false);
  assert.equal(hasFeature(ent({ tiltGuard: false }), "tiltGuard", true), false);
});

test("missing payload is locked, never allowed", () => {
  assert.equal(hasFeature(null, "tiltGuard"), false);
  assert.equal(hasFeature({ features: {} }, "tiltGuard"), false);
});

test("required tier comes from the server map", () => {
  const free = ent({ psychologyCost: "basic", tiltGuard: false });
  assert.equal(requiredTierFor(free, "psychologyCost", "deep"), "elite");
  assert.equal(requiredTierFor(free, "tiltGuard"), "pro");
  assert.deepEqual(featureAccess(free, "tiltGuard"), { allowed: false, requiredTier: "pro", requiredTierLabel: "Pro" });
  assert.deepEqual(featureAccess(ent({ tiltGuard: true }), "tiltGuard"), { allowed: true, requiredTier: null, requiredTierLabel: null });
});

test("TIER_REQUIRED errors are recognised", () => {
  const err = { response: { data: { code: "TIER_REQUIRED", details: { requiredTier: "elite" } } } };
  assert.deepEqual(tierRequiredFromError(err), { requiredTier: "elite", label: "Elite" });
  // The server's error handler names the field `errorCode`.
  const real = { response: { status: 403, data: { status: "error", errorCode: "TIER_REQUIRED", details: { requiredTier: "pro" } } } };
  assert.deepEqual(tierRequiredFromError(real), { requiredTier: "pro", label: "Pro" });
  assert.equal(tierRequiredFromError({ response: { data: { code: "OTHER" } } }), null);
});
