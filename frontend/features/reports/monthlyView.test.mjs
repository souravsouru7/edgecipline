import { test } from "node:test";
import assert from "node:assert/strict";
import { deltaText, headlineStats, monthlyState } from "./monthlyView.mjs";

test("a stored review is shown at any tier", () => {
  assert.equal(monthlyState({ list: { eligible: false }, review: { month: "2026-10" } }).kind, "ready");
});

test("no review + not Elite → locked", () => {
  const err = { status: 403, data: { errorCode: "TIER_REQUIRED" } };
  assert.equal(monthlyState({ list: { eligible: false }, reviewError: err }).kind, "locked");
});

test("no review + Elite → missing (offer to generate)", () => {
  const err = { status: 404, data: { errorCode: "MONTHLY_REVIEW_NOT_FOUND" } };
  assert.equal(monthlyState({ list: { eligible: true }, reviewError: err }).kind, "missing");
});

test("other failures are errors; loading wins", () => {
  assert.equal(monthlyState({ list: { eligible: true }, reviewError: { status: 500 } }).kind, "error");
  assert.equal(monthlyState({ loading: true }).kind, "loading");
});

test("headline stats and deltas", () => {
  const s = headlineStats({ performance: { trades: 20, netPnL: 150, winRate: 55 }, vsPreviousMonth: { deltas: { trades: 4, netPnL: -30, winRate: 2.5 } } });
  assert.equal(s.trades, 20);
  assert.equal(s.netDelta, -30);
  assert.equal(deltaText(2.5, { suffix: " pts" }), "▲ 2.5 pts vs last month");
  assert.equal(deltaText(-30, { money: (v) => `$${v}` }), "▼ $30 vs last month");
  assert.equal(deltaText(0), "same as last month");
});
