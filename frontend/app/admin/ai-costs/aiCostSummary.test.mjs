import { test } from "node:test";
import assert from "node:assert/strict";
import {
  headline, heavyUsers, moneyByFeature, notes, perAction, periodRange, planHealth, rangeDays, rupees,
} from "./aiCostSummary.mjs";

test("rupees reads plainly", () => {
  assert.equal(rupees(0), "₹0");
  assert.equal(rupees(0.389), "₹0.39");
  assert.equal(rupees(6.3), "₹6.30");
  assert.equal(rupees(0.004), "under ₹0.01");
  assert.equal(rupees(1240.5), "₹1,240.5");
});

test("periods", () => {
  const today = new Date("2026-12-08T10:00:00Z");
  assert.deepEqual(periodRange("7d", today), { from: "2026-12-02", to: "2026-12-08" });
  assert.deepEqual(periodRange("30d", today), { from: "2026-11-09", to: "2026-12-08" });
  assert.deepEqual(periodRange("month", today), { from: "2026-12-01", to: "2026-12-08" });
  assert.equal(rangeDays("2026-11-09", "2026-12-08"), 30);
});

test("headline is one sentence", () => {
  const h = headline({ totals: { costInr: 6.3, requests: 58 }, activeUsers: 10 }, 30);
  assert.equal(h.amount, "₹6.30");
  assert.equal(h.line, "spent on AI in 30 days");
  assert.equal(h.detail, "58 AI calls · 10 people used AI");
});

test("plan health scales the period to a month and compares to the budget", () => {
  const rows = planHealth([
    { tier: "starter", tierLabel: "Starter", payers: 0, avgCostPerPayerInr: 0 },
    { tier: "pro", tierLabel: "Pro", payers: 1, avgCostPerPayerInr: 4.18 },
    { tier: "elite", tierLabel: "Elite", payers: 2, avgCostPerPayerInr: 300 },
  ], 30);
  assert.equal(rows[0].status, "none");
  assert.equal(rows[1].status, "ok");
  assert.equal(rows[1].sentence, "About ₹4.18 a month per user. Budget: ₹250.00.".replace("₹250.00", "₹250"));
  assert.equal(rows[2].status, "close");
  assert.equal(planHealth([{ tier: "pro", payers: 1, avgCostPerPayerInr: 100 }], 7)[0].status, "over");
});

test("money by feature: biggest first with shares", () => {
  const rows = moneyByFeature([
    { feature: "trade_vision", costInr: 2.09, requests: 29 },
    { feature: "coach", costInr: 3.89, requests: 14 },
    { feature: "reflection", costInr: 0, requests: 2, legacyRows: 2 },
  ]);
  assert.deepEqual(rows.map((r) => r.name), ["AI Coach answers", "Screenshot reads", "Reflection feedback"]);
  assert.equal(rows[0].share, 65);
  assert.equal(rows[2].unpriced, 2);
});

test("per action and notes", () => {
  const data = { usdToInr: 90, coach: { operations: 10, avgCostUsd: 0.00432 }, extraction: { operations: 0 }, totals: { failures: 12, legacyRows: 30 } };
  assert.deepEqual(perAction(data), { coach: "₹0.39", coachCount: 10, screenshot: "—", screenshotCount: 0 });
  const n = notes(data);
  assert.match(n[0], /^12 AI calls failed/);
  assert.match(n[1], /^30 older calls from before 28 Nov have no saved price/);
});

test("heavy users flags only far-above-the-rest users", () => {
  const rows = heavyUsers([
    { userId: "a", email: "a@x", requests: 900, costUsd: 2 },
    { userId: "b", email: "b@x", requests: 10, costUsd: 0.05 },
    { userId: "c", email: "c@x", requests: 8, costUsd: 0.04 },
  ]);
  assert.equal(rows[0].unusual, true);
  assert.equal(rows[1].unusual, false);
});
