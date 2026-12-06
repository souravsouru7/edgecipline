import test from "node:test";
import assert from "node:assert/strict";
import { debriefView, isLosingTrade, LOCKED_SAMPLE } from "./lossDebrief.mjs";

test("ready, fallback and limit", () => {
  assert.deepEqual(debriefView({ status: "ready", why: "W", next: "N", fallback: false }), { kind: "ready", why: "W", next: "N", note: null });
  assert.match(debriefView({ status: "ready", why: "W", next: "N", fallback: true }).note, /Quick version/);
  assert.match(debriefView({ status: "limit", why: "W", next: "N" }).note, /today's AI debriefs/);
});

test("locked shows the sample, never real lines", () => {
  const v = debriefView({ status: "locked", upgradeTier: "pro" });
  assert.equal(v.kind, "locked");
  assert.equal(v.why, LOCKED_SAMPLE.why);
  assert.equal(v.upgradeTier, "pro");
});

test("pending, loading, error, none", () => {
  assert.equal(debriefView({ status: "pending" }).kind, "loading");
  assert.equal(debriefView(null, { loading: true }).kind, "loading");
  assert.equal(debriefView(null, { failed: true }).kind, "error");
  assert.equal(debriefView({ status: "none" }).kind, "hidden");
});

test("isLosingTrade", () => {
  assert.equal(isLosingTrade(-1), true);
  assert.equal(isLosingTrade("-0.5"), true);
  assert.equal(isLosingTrade(0), false);
  assert.equal(isLosingTrade(null), false);
});
