import { test } from "node:test";
import assert from "node:assert/strict";
import { executionState, lockedSections, pctText, qualityBars, rrText, rText, upgradeInfo } from "./executionView.mjs";

test("state", () => {
  assert.equal(executionState(null, { loading: true }), "loading");
  assert.equal(executionState(null), "error");
  assert.equal(executionState({ sample: { totalTrades: 0 } }), "empty");
  assert.equal(executionState({ sample: { totalTrades: 4 } }), "ready");
});

test("basic level: advanced and detailed are locked, upgrade is Pro", () => {
  const data = { bySetup: null, bySession: null, trades: null, tierLimits: { upgradeTier: "pro", unlocks: ["Execution by setup"] } };
  assert.deepEqual(lockedSections(data), { advanced: true, detailed: true });
  assert.deepEqual(upgradeInfo(data), { tier: "pro", tierLabel: "Pro", unlocks: ["Execution by setup"] });
});

test("elite: nothing locked, no upgrade", () => {
  const data = { bySetup: [], bySession: [], trades: [], tierLimits: { upgradeTier: null } };
  assert.deepEqual(lockedSections(data), { advanced: false, detailed: false });
  assert.equal(upgradeInfo(data), null);
});

test("quality bars keep Great / Average / Poor order", () => {
  const bars = qualityBars({ Poor: { count: 5, pct: 50 }, Great: { count: 5, pct: 50, winRate: 80 } });
  assert.deepEqual(bars.map((b) => b.key), ["Great", "Average", "Poor"]);
  assert.equal(bars[1].count, 0);
  assert.equal(bars[0].winRate, 80);
});

test("formatters", () => {
  assert.equal(pctText(null), "—");
  assert.equal(pctText(66.6), "67%");
  assert.equal(rText(1.234), "1.23R");
  assert.equal(rrText(2), "1:2.00");
});
