import { test } from "node:test";
import assert from "node:assert/strict";
import { CUSTOM_TYPES, buildCustomMission, typeSpec } from "./customMission.mjs";

test("ten mission types, matching the server list", () => {
  assert.equal(CUSTOM_TYPES.length, 10);
  assert.equal(typeSpec("nope").value, "stop_loss_required");
});

test("valid trade mission in a row", () => {
  const r = buildCustomMission({ name: "Stops always", validationType: "stop_loss_required", target: 10 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.body, { name: "Stops always", validationType: "stop_loss_required", progressMode: "consecutive_trades", target: 10 });
});

test("day mission in total", () => {
  const r = buildCustomMission({ name: "Reflect", validationType: "daily_reflection", target: 20, streak: false });
  assert.equal(r.body.progressMode, "total_days");
});

test("threshold is required and bounded where the type has one", () => {
  assert.equal(buildCustomMission({ name: "Small risk", validationType: "risk_per_trade", target: 10, threshold: 9 }).ok, false);
  const ok = buildCustomMission({ name: "Small risk", validationType: "risk_per_trade", target: 10, threshold: 1 });
  assert.equal(ok.body.threshold, 1);
});

test("name and target bounds", () => {
  const r = buildCustomMission({ name: "x", validationType: "no_fomo_trade", target: 99 });
  assert.equal(r.ok, false);
  assert.equal(r.errors.length, 2);
});
