import test from "node:test";
import assert from "node:assert/strict";
import { FEATURE_GUIDES, guideFor, guidePlan } from "./featureGuides.mjs";

test("every guide answers the same questions, in plain sentence case", () => {
  for (const [id, g] of Object.entries(FEATURE_GUIDES)) {
    for (const k of ["title", "feature", "what", "youDo", "when"]) {
      assert.ok(typeof g[k] === "string" && g[k].length > 3, `${id}.${k}`);
    }
    for (const text of [g.title, g.what, g.youDo, g.when, g.planNote || ""]) {
      assert.ok(!/\b[A-Z]{4,}\b/.test(text.replace(/\bP&L\b|\bAI\b/g, "")), `${id}: no ALL-CAPS`);
      assert.ok(!/premium|unlimited|->/i.test(text), `${id}: banned words`);
    }
  }
});

const ENT = {
  requiredTiers: { tiltGuard: { false: "free", true: "pro" }, coachLetter: { false: "free", true: "elite" }, premarketPlan: { false: "free", true: "pro" } },
  levels: { tiltGuard: [false, true], coachLetter: [false, true], premarketPlan: [false, true] },
  features: { tiltGuard: true, coachLetter: false, premarketPlan: true },
};

test("plan line comes from the server and says whether you have it", () => {
  assert.deepEqual(guidePlan(guideFor("tiltGuard"), ENT), { kind: "has", tierLabel: "Pro" });
  assert.deepEqual(guidePlan(guideFor("coachLetter"), ENT), { kind: "needs", tier: "elite", tierLabel: "Elite" });
});

test("edge cases: loading, unknown feature, notes", () => {
  assert.equal(guidePlan(guideFor("tiltGuard"), null), null); // still loading
  assert.equal(guidePlan(guideFor("tiltGuard"), { requiredTiers: {} }), null);
  assert.equal(guideFor("nope"), null);
  assert.equal(guidePlan(null, ENT), null);
  assert.equal(guidePlan(guideFor("tradingDna"), ENT).kind, "note"); // every plan, different depths
  assert.deepEqual(guidePlan({ feature: "x" }, { requiredTiers: { x: { true: "free" } } }), { kind: "note", text: "Every plan." });
});
