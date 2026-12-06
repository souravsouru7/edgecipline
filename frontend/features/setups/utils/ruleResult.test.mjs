import test from "node:test";
import assert from "node:assert/strict";
import { formatMoney, ruleResultFor, setupStatsFor, tradesLabel } from "./ruleResult.mjs";

const STATS = {
  status: "ready",
  setups: [{
    name: "Breakout Setup",
    enough: true,
    rules: [
      { label: "Wait for candle close", followed: { trades: 31, pnl: 1240 }, skipped: { trades: 9, pnl: -412.5 } },
      { label: "Trend is clear", followed: { trades: 40, pnl: -515 }, skipped: { trades: 0, pnl: 0 } },
      { label: "New rule", followed: { trades: 0, pnl: 0 }, skipped: { trades: 0, pnl: 0 } },
    ],
  }, { name: "Pullback", enough: false, trades: 2 }],
};

test("finds a setup ignoring case and spaces; locked/missing -> null", () => {
  assert.equal(setupStatsFor(STATS, "  breakout  setup ").name, "Breakout Setup");
  assert.equal(setupStatsFor({ status: "locked" }, "Breakout Setup"), null);
  assert.equal(setupStatsFor(STATS, "Nope"), null);
});

test("compare when both sides have trades", () => {
  const r = ruleResultFor(setupStatsFor(STATS, "Breakout Setup"), "wait for CANDLE close");
  assert.equal(r.kind, "compare");
  assert.deepEqual(r.followed, { trades: 31, pnl: 1240 });
});

test("always followed shows no money; no trades or reworded rule -> null", () => {
  const s = setupStatsFor(STATS, "Breakout Setup");
  assert.deepEqual(ruleResultFor(s, "Trend is clear"), { kind: "always", side: "followed", trades: 40 });
  assert.equal(ruleResultFor(s, "New rule"), null);
  assert.equal(ruleResultFor(s, "Wait for the candle to close"), null);
  assert.equal(ruleResultFor(setupStatsFor(STATS, "Pullback"), "Anything"), null);
});

test("money format", () => {
  assert.equal(formatMoney(1240), "+$1,240");
  assert.equal(formatMoney(-412.5), "−$413");
  assert.equal(formatMoney(-41.5), "−$41.50");
  assert.equal(formatMoney(3200, "₹"), "+₹3,200");
  assert.equal(formatMoney(0), "$0");
  assert.equal(tradesLabel(1), "1 trade");
  assert.equal(tradesLabel(9), "9 trades");
});
