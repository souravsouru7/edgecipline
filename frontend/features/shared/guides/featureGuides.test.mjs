import test from "node:test";
import assert from "node:assert/strict";
import { FEATURE_GUIDES, GUIDE_PATHS, guideFor, guideForPath, guidePlan, guideSlug } from "./featureGuides.mjs";

test("every guide answers the same questions, in plain sentence case", () => {
  for (const [id, g] of Object.entries(FEATURE_GUIDES)) {
    for (const k of ["title", "what", "youDo", "when"]) {
      assert.ok(typeof g[k] === "string" && g[k].length > 3, `${id}.${k}`);
    }
    // A plan line always exists: from the server (feature) or written (planNote).
    assert.ok(typeof g.feature === "string" || (g.feature === null && g.planNote), `${id}: plan`);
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

test("19 guides; slugs valid and unique; page paths unique", () => {
  const ids = Object.keys(FEATURE_GUIDES);
  assert.equal(ids.length, 19);
  const slugs = ids.map(guideSlug);
  for (const slug of slugs) assert.match(slug, /^how-[a-z0-9]+(?:-[a-z0-9]+)*-works$/);
  assert.equal(new Set(slugs).size, slugs.length);
  assert.equal(guideSlug("pnlWithoutMistakes"), "how-pnl-without-mistakes-works");
  assert.equal(guideSlug("tradingDna"), "how-trading-dna-works");
  assert.equal(guideSlug("nope"), null);
  const paths = Object.values(GUIDE_PATHS).flat();
  assert.equal(new Set(paths).size, paths.length);
  for (const id of Object.keys(GUIDE_PATHS)) assert.ok(FEATURE_GUIDES[id], id);
});

test("guideForPath: Indian pages, query, trailing slash, nested, unknown", () => {
  assert.equal(guideForPath("/trading-dna"), "tradingDna");
  assert.equal(guideForPath("/indian-market/analytics"), "analytics");
  assert.equal(guideForPath("/setups?onboarding=1"), "setups");
  assert.equal(guideForPath("/weekly-reports/"), "weeklyReport");
  assert.equal(guideForPath("/coach-letter"), "coachLetter"); // not "coach"
  assert.equal(guideForPath("/coach"), "coach");
  assert.equal(guideForPath("/monthly-review"), "monthlyReview");
  assert.equal(guideSlug("monthlyReview"), "how-monthly-review-works");
  assert.equal(guideForPath("/trading-dna/share"), "tradingDna");
  assert.equal(guideForPath("/dashboard"), null);
  assert.equal(guideForPath("/"), null);
  assert.equal(guideForPath(""), null);
  assert.equal(guideForPath(undefined), null);
});

test("everyday guides with no plan flag show their written plan note", () => {
  assert.deepEqual(guidePlan(guideFor("streaks"), null), { kind: "note", text: "Every plan." });
});
