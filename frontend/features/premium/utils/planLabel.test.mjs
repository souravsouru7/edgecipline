import test from "node:test";
import assert from "node:assert/strict";
import { planLabel } from "./planLabel.mjs";

const paid = (over) => ({ loading: false, isPremium: true, planSource: "subscription", ...over });

test("Starter buyer during the Pro taste: Starter, with the days left", () => {
  const s = paid({ tier: "pro", paidTier: "starter", proTaste: { active: true, daysLeft: 5 } });
  assert.deepEqual(planLabel(s), { label: "Starter", note: "Pro free · 5 days left" });
  assert.equal(planLabel({ ...s, proTaste: { active: true, daysLeft: 1 } }).note, "Pro free · 1 day left");
});

test("older server without paidTier: the taste still means Starter", () => {
  const s = paid({ tier: "pro", proTaste: { active: true, daysLeft: 3 } });
  assert.equal(planLabel(s).label, "Starter");
});

test("Starter after the taste, and Pro / Elite buyers", () => {
  assert.deepEqual(planLabel(paid({ tier: "starter", paidTier: "starter", proTaste: { active: false, daysLeft: 0 } })), { label: "Starter", note: null });
  assert.equal(planLabel(paid({ tier: "pro", paidTier: "pro", proTaste: null })).label, "Pro");
  assert.equal(planLabel(paid({ tier: "elite", paidTier: "elite" })).label, "Elite");
});

test("admin shows Elite", () => {
  assert.equal(planLabel(paid({ planSource: "admin", tier: "elite", paidTier: "elite" })).label, "Elite");
});

test("free trial says it is a trial", () => {
  assert.equal(planLabel(paid({ planSource: "trial", tier: "pro", paidTier: "pro" })).label, "Pro trial");
});

test("free and expired users", () => {
  assert.deepEqual(planLabel({ loading: false, isPremium: false, planSource: "free", tier: "free", paidTier: "free" }), { label: "Free", note: null });
});

test("unknown tier but paying: Paid plan", () => {
  assert.equal(planLabel(paid({ tier: "mystery" })).label, "Paid plan");
  assert.equal(planLabel({ loading: false, tier: "mystery" }, { isPremium: true }).label, "Paid plan");
});

test("status call failed: go by the profile, never call a payer Free", () => {
  const failed = { loading: false, ready: false, tier: "free" };
  assert.equal(planLabel(failed, { isPremium: true }).label, "Paid plan");
  assert.equal(planLabel(failed, { isPremium: false }).label, "Free");
});

test("still loading: nothing, so no Free flash", () => {
  assert.equal(planLabel({ loading: true, tier: "free" }), null);
  assert.equal(planLabel(null), null);
});
