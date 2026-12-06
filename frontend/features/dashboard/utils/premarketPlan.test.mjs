import test from "node:test";
import assert from "node:assert/strict";
import { LOCKED_SAMPLE, premarketView } from "./premarketPlan.mjs";

test("ready keeps at most 3 bullets", () => {
  const v = premarketView({ status: "ready", headline: "H", bullets: ["a", "b", "c", "d"] });
  assert.deepEqual(v, { kind: "ready", headline: "H", bullets: ["a", "b", "c"] });
});

test("locked shows the sample only", () => {
  const v = premarketView({ status: "locked", upgradeTier: "pro" });
  assert.equal(v.kind, "locked");
  assert.equal(v.headline, LOCKED_SAMPLE.headline);
});

test("not enough / no pattern / loading / failed", () => {
  assert.equal(premarketView({ status: "not_enough", tradesNeeded: 6 }).text, "Log 6 more trades to unlock your daily plan.");
  assert.equal(premarketView({ status: "not_enough", tradesNeeded: 1 }).text, "Log 1 more trade to unlock your daily plan.");
  assert.match(premarketView({ status: "no_pattern" }).text, /No danger pattern/);
  assert.equal(premarketView(null, { loading: true }).kind, "loading");
  assert.equal(premarketView(null, { failed: true }).kind, "hidden");
});
