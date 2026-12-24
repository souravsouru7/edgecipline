import test from "node:test";
import assert from "node:assert/strict";
import { browseSections, categoryOptions, coachText, countLabel, emptyCheckLine, planLine, suggestions } from "./missionList.mjs";

const CATS = ["risk_management", "discipline", "psychology", "journal", "strategy"];
// 21 missions, the first `open` of them in the plan.
const list = (open, total = 21) => Array.from({ length: total }, (_, i) => ({
  _id: `t${i}`, name: `M${i}`, category: CATS[i % 5], locked: i >= open, requiredTier: i < 8 ? "starter" : "pro",
}));
const pick = (i, over = {}) => ({ id: `a${i}`, templateId: `t${i}`, status: "available", recommendedBy: "ai", pickRank: i, recommendationReason: `Reason ${i}.`, ...over });

test("the plan line counts the real list", () => {
  assert.equal(planLine(list(8)), "8 of 21 missions are in your plan.");
  assert.equal(planLine(list(21)), "All 21 missions are in your plan.");
  assert.equal(planLine(list(21), { ownMissions: true }), "All 21 missions are in your plan, plus your own.");
  assert.equal(planLine(list(20, 20)), "All 20 missions are in your plan.");
  assert.equal(planLine([]), null);
  assert.equal(planLine(undefined), null);
});

test("category buttons carry counts that add up; empty ones are left out", () => {
  const options = categoryOptions(list(8));
  assert.deepEqual(options.map((o) => o.label), ["All (21)", "Risk (5)", "Discipline (4)", "Psychology (4)", "Journal (4)", "Strategy (4)"]);
  assert.deepEqual(categoryOptions(list(8, 2)).map((o) => o.value), ["all", "risk_management", "discipline"]);
  assert.deepEqual(categoryOptions(undefined), [{ value: "all", label: "All" }]);
  assert.equal(countLabel("Browse", 0), "Browse");
});

test("Browse: picked first with the reason, then open, then locked", () => {
  const s = browseSections(list(8), [pick(3), pick(1)]);
  assert.deepEqual(s.map((x) => [x.title, x.items.length]), [["Picked for you", 2], ["In your plan", 6], ["More with Pro", 13]]);
  assert.deepEqual(s[0].items.map((i) => [i.template._id, i.reason]), [["t3", "Reason 3."], ["t1", "Reason 1."]]);
  assert.equal(s.flatMap((x) => x.items).length, 21);
});

test("Browse on Pro without picks is one plain list of 21", () => {
  const s = browseSections(list(21));
  assert.deepEqual(s.map((x) => [x.title, x.items.length]), [[null, 21]]);
});

test("a pick above the plan stays with the locked ones; own missions are not picks", () => {
  const s = browseSections(list(8), [pick(12), pick(2, { isCustom: true, recommendedBy: "system" })]);
  assert.deepEqual(s.map((x) => x.key), ["open", "locked-pro"]);
});

test("a category narrows every group; no list gives no groups", () => {
  assert.equal(browseSections(list(8), [pick(1)], "strategy").flatMap((x) => x.items).length, 4);
  assert.deepEqual(browseSections(undefined, undefined), []);
});

test("suggestions keep the order of the check, others after", () => {
  const got = suggestions([{ id: "own", status: "available", isCustom: true }, pick(2), pick(1), { id: "run", status: "active" }]);
  assert.deepEqual(got.map((m) => m.id), ["a1", "a2", "own"]);
  assert.deepEqual(suggestions(undefined), []);
});

test("the coach line does not repeat the reason", () => {
  assert.equal(coachText({ recommendationReason: "7 of 20 trades had no stop loss.", coachMessage: "7 of 20 trades had no stop loss. Your personal target: 18 trades." }), "Your personal target: 18 trades.");
  assert.equal(coachText({ recommendationReason: "x", coachMessage: "Build the habit." }), "Build the habit.");
  assert.equal(coachText({}), null);
});

test("an empty check says why", () => {
  assert.match(emptyCheckLine({ profile: { insufficient: true, tradeCount: 2 } }), /at least 3 trades .*you have 2/);
  assert.match(emptyCheckLine({ profile: {} }), /Nothing new/);
});
