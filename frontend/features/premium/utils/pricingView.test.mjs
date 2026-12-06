import { test } from "node:test";
import assert from "node:assert/strict";
import { cardItems, comparisonCell, freeCardAction, perDayChip, seatsProgress } from "./pricingView.mjs";

test("cardItems prefers featureItems from the server", () => {
  const items = [{ title: "A", detail: "b" }];
  assert.deepEqual(cardItems({ featureItems: items, features: ["x"] }), items);
});

test("cardItems splits plain feature lines at the dash", () => {
  assert.deepEqual(cardItems({ features: ["Tilt Guard — after 2 losses", "CSV export"] }), [
    { title: "Tilt Guard", detail: "after 2 losses" },
    { title: "CSV export", detail: null },
  ]);
  assert.deepEqual(cardItems(null), []);
});

test("perDayChip only for paid plans without a per-day value line", () => {
  assert.equal(perDayChip({ tier: "pro", amount: 699, days: 30, valueLine: "Saves one revenge trade" }), "≈ ₹23/day");
  assert.equal(perDayChip({ tier: "starter", amount: 349, days: 30, valueLine: "₹11 a day — less than…" }), null);
  assert.equal(perDayChip({ tier: "free", amount: 0 }), null);
});

test("Free card button is never a purchase", () => {
  assert.deepEqual(freeCardAction({ current: true }), { label: "Your current plan", disabled: true, badge: "Current plan", note: null });
  assert.equal(freeCardAction({ current: false }).disabled, true);
  assert.equal(freeCardAction({ current: false }).badge, null);
});

test("comparisonCell maps values to yes / no / text", () => {
  assert.deepEqual(comparisonCell(true), { kind: "yes" });
  assert.deepEqual(comparisonCell(false), { kind: "no" });
  assert.deepEqual(comparisonCell(null), { kind: "no" });
  assert.deepEqual(comparisonCell("40/day"), { kind: "text", text: "40/day" });
});

test("seatsProgress", () => {
  assert.deepEqual(seatsProgress(150, { seats: 200 }), { left: 150, total: 200, taken: 50, pct: 25 });
  assert.equal(seatsProgress(200, { seats: 200 }).pct, 4); // always a visible sliver
  assert.equal(seatsProgress(0, { seats: 200 }), null);
  assert.equal(seatsProgress(10, null), null);
});
