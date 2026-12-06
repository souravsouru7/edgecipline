import test from "node:test";
import assert from "node:assert/strict";
import {
  MIND_VIEW_THRESHOLD,
  coachLimitCopy,
  isPromptEligible,
  recordMindView,
  shouldShowMindNudge,
  snoozeMindNudge,
} from "./upgradePrompts.mjs";

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 10);

test("Mind Score nudge: the 4th open within 7 days", () => {
  let state = null;
  for (let i = 0; i < MIND_VIEW_THRESHOLD - 1; i += 1) state = recordMindView(state, NOW - (3 - i) * DAY);
  assert.equal(shouldShowMindNudge(state, { eligible: true }, NOW), false);
  state = recordMindView(state, NOW);
  assert.equal(shouldShowMindNudge(state, { eligible: true }, NOW), true);
});

test("old opens drop out of the 7-day window", () => {
  let state = null;
  for (const d of [20, 15, 9, 8]) state = recordMindView(state, NOW - d * DAY);
  state = recordMindView(state, NOW);
  assert.equal(state.views.length, 1);
  assert.equal(shouldShowMindNudge(state, { eligible: true }, NOW), false);
});

test("Pro/Elite never see it; Not now hides it for 7 days", () => {
  let state = null;
  for (let i = 0; i < 5; i += 1) state = recordMindView(state, NOW - i * 1000);
  assert.equal(shouldShowMindNudge(state, { eligible: false }, NOW), false);
  const snoozed = snoozeMindNudge(state, NOW);
  assert.equal(shouldShowMindNudge(snoozed, { eligible: true }, NOW + 6 * DAY), false);
  assert.equal(shouldShowMindNudge(recordMindView(snoozed, NOW + 7 * DAY + 1), { eligible: true }, NOW + 7 * DAY + 2), false);
});

test("eligibility follows Pro's P&L without mistakes", () => {
  assert.equal(isPromptEligible({ features: { pnlWithoutMistakes: false } }), true);
  assert.equal(isPromptEligible({ features: { pnlWithoutMistakes: true } }), false);
  assert.equal(isPromptEligible(null), false);
});

test("AI Coach limit copy points at the next tier", () => {
  assert.deepEqual(
    coachLimitCopy({ code: "COACH_DAILY_LIMIT", upgrade: { tier: "pro", tierLabel: "Pro", daily: 40 } }),
    { title: "You've used today's AI Coach questions.", text: "Pro gives you 40 a day.", cta: "Unlock with Pro", tierLabel: "Pro" }
  );
  assert.equal(coachLimitCopy({ code: "COACH_MONTHLY_LIMIT", upgrade: { tierLabel: "Elite", daily: 80 } }).text, "Elite gives you 80 a day.");
  assert.equal(coachLimitCopy({ code: "COACH_QUOTA_EXHAUSTED", upgrade: { tierLabel: "Starter", daily: 10 } }).cta, "Unlock with Starter");
  assert.deepEqual(coachLimitCopy({ code: "COACH_DAILY_LIMIT", upgrade: null }), { title: "You've used today's AI Coach questions.", text: null, cta: null, tierLabel: null });
  assert.equal(coachLimitCopy({ code: "COACH_STREAM_ERROR" }), null);
});
