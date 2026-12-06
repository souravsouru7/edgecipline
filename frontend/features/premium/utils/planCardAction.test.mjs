import { test } from "node:test";
import assert from "node:assert/strict";
import { formatPlanDate, planCardAction } from "./planCardAction.mjs";

const card = (tier, rel = {}) => ({
  tier,
  tierLabel: tier[0].toUpperCase() + tier.slice(1),
  current: false,
  isUpgrade: false,
  isDowngrade: false,
  ...rel,
});
const status = (tier, provider = null, expiresAt = null) => ({
  tier,
  tierLabel: tier[0].toUpperCase() + tier.slice(1),
  subscription: { provider, expiresAt },
});

test("free user: every card is a plain choice", () => {
  const s = status("free");
  for (const tier of ["starter", "pro", "elite"]) {
    const a = planCardAction(card(tier, { isUpgrade: true }), { status: s });
    assert.equal(a.disabled, false);
    assert.equal(a.label, `Choose ${tier[0].toUpperCase() + tier.slice(1)}`);
    assert.equal(a.note, null);
  }
});

test("current plan: badge and add another month", () => {
  const a = planCardAction(card("pro", { current: true }), { status: status("pro", "razorpay", "2027-01-12") });
  assert.deepEqual(a, { badge: "Current plan", label: "Add 1 more month", disabled: false, note: null });
});

test("upgrade from a paid tier starts now", () => {
  const a = planCardAction(card("elite", { isUpgrade: true }), { status: status("starter", "razorpay", "2027-01-12") });
  assert.equal(a.badge, "Upgrade");
  assert.equal(a.label, "Upgrade to Elite");
  assert.equal(a.disabled, false);
  assert.match(a.note, /Starts now/);
});

test("lower tier while a higher web plan runs: disabled with the date", () => {
  const a = planCardAction(card("starter", { isDowngrade: true }), { status: status("elite", "razorpay", "2027-01-12T10:00:00Z") });
  assert.equal(a.disabled, true);
  assert.equal(a.label, `Available after ${formatPlanDate("2027-01-12T10:00:00Z")}`);
  assert.match(a.note, /^You're on Elite until .+\. You can switch to Starter when it ends\.$/);
});

test("lower tier without a known date still explains", () => {
  const a = planCardAction(card("starter", { isDowngrade: true }), { status: status("pro", "razorpay", null) });
  assert.equal(a.disabled, true);
  assert.equal(a.label, "Available when your plan ends");
});

test("store subscriber on web: nothing to buy here, says where to manage", () => {
  for (const [provider, name] of [["google_play", "the Play Store"], ["app_store", "the App Store"]]) {
    const a = planCardAction(card("elite", { isUpgrade: true }), { status: status("pro", provider, "2027-01-12") });
    assert.equal(a.disabled, true);
    assert.equal(a.note, `You pay through ${name}. Change or manage your plan there.`);
  }
});

test("on a phone the store paywall decides", () => {
  const a = planCardAction(card("starter", { isDowngrade: true }), { status: status("elite", "google_play"), platform: "android" });
  assert.equal(a.disabled, false);
  assert.equal(a.label, "Choose Starter");
  assert.equal(planCardAction(card("pro", { current: true }), { platform: "ios" }).label, "Manage plan");
});

test("missing card is safe", () => {
  assert.equal(planCardAction(null).disabled, true);
  assert.equal(formatPlanDate("not a date"), null);
  assert.equal(formatPlanDate(null), null);
});
