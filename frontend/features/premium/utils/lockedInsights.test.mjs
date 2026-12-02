import test from "node:test";
import assert from "node:assert/strict";
import { lossDebriefTitle, premarketInsight, topLeak, withoutMistakesInsight } from "./lockedInsights.mjs";

const LEAKS = [
  { type: "emotion", name: "Revenge", cost: -2100, count: 6 },
  { type: "mistake", name: "Moved stop", cost: -400, count: 2 },
];

test("top leak: only a real, costly leak", () => {
  assert.deepEqual(topLeak(LEAKS), { name: "Revenge", label: "Revenge trades", cost: -2100, trades: 6 });
  assert.equal(topLeak([{ type: "ruleViolation", name: "Max 3 trades", cost: -50, count: 1 }]).label, 'breaking "Max 3 trades"');
  assert.equal(topLeak([]), null);
  assert.equal(topLeak(null), null);
  assert.equal(topLeak([{ name: "Calm", cost: 300, count: 4 }]), null);
  assert.equal(topLeak([{ name: "Revenge", cost: "x" }]), null);
  assert.equal(topLeak([{ cost: -10 }]), null);
});

test("without-mistakes lock blurs the real leak cost", () => {
  assert.deepEqual(withoutMistakesInsight(LEAKS, "₹"), {
    title: "See your P&L without Revenge trades",
    text: "Pro shows how much better your P&L would be without them.",
    preview: "Revenge trades cost you −₹2,100 over 6 trades.",
  });
  assert.equal(withoutMistakesInsight([{ type: "mistake", name: "FOMO", cost: -12.5, count: 1 }]).preview, '"FOMO" mistakes cost you −$12.50 over 1 trade.');
  assert.equal(withoutMistakesInsight([]), null);
});

test("pre-market lock warns about the real top leak", () => {
  assert.deepEqual(premarketInsight(LEAKS), {
    headline: "Today: watch out for Revenge trades.",
    bullets: ["They cost you −$2,100 over 6 trades."],
  });
  assert.equal(premarketInsight(undefined), null);
});

test("loss debrief title carries the real loss", () => {
  assert.equal(lossDebriefTitle(-45.5), "Why you lost $45.50");
  assert.equal(lossDebriefTitle(-245.5), "Why you lost $246");
  assert.equal(lossDebriefTitle(-3200, "₹"), "Why you lost ₹3,200");
  assert.equal(lossDebriefTitle(0), "Why this loss happened");
  assert.equal(lossDebriefTitle(undefined), "Why this loss happened");
});
