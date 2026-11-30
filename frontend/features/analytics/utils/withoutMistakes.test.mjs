import test from "node:test";
import assert from "node:assert/strict";
import { causeLabel, signedMoney, withoutMistakesView } from "./withoutMistakes.mjs";

const FULL = {
  insufficient: false,
  actualPnL: -2100,
  withoutAllMistakesPnL: 8000,
  mistakeTrades: 5,
  causes: [
    { type: "emotion", name: "Revenge", trades: 2, withoutPnL: 12900, difference: 15000 },
    { type: "emotion", name: "Frustrated", trades: 1, withoutPnL: 3900, difference: 6000 },
    { type: "rule", name: "Wait for close", trades: 1, withoutPnL: -600, difference: 1500 },
    { type: "mistake", name: "Moved stop", trades: 1, withoutPnL: -1900, difference: 200 },
  ],
  headline: { type: "emotion", cause: "Revenge", actualPnL: -2100, withoutPnL: 12900 },
};

test("signed money: + / − sign, thousands, small values keep cents", () => {
  assert.equal(signedMoney(12900), "+$12,900");
  assert.equal(signedMoney(-2100), "−$2,100");
  assert.equal(signedMoney(-2100, "₹"), "−₹2,100");
  assert.equal(signedMoney(12.5), "+$12.50");
  assert.equal(signedMoney(0), "+$0.00");
  assert.equal(signedMoney(undefined), "+$0.00");
});

test("cause wording per kind", () => {
  assert.equal(causeLabel({ type: "emotion", name: "Revenge" }), "Revenge trades");
  assert.equal(causeLabel({ type: "rule", name: "Wait for close" }), 'breaking "Wait for close"');
  assert.equal(causeLabel({ type: "mistake", name: "Moved stop" }), '"Moved stop" mistakes');
  assert.equal(causeLabel(null), "these mistakes");
});

test("Pro: the strategy headline, two more causes and the all-mistakes line", () => {
  const v = withoutMistakesView(FULL);
  assert.equal(v.state, "full");
  assert.equal(v.headline, "Without Revenge trades you'd be +$12,900, not −$2,100.");
  assert.deepEqual(v.others.map((o) => o.text), [
    "Without Frustrated trades: +$3,900",
    'Without breaking "Wait for close": −$600',
  ]);
  assert.equal(v.others[0].saved, "+$6,000 better");
  assert.equal(v.allLine, "Without all mistakes (5 trades): +$8,000");
});

test("Indian market prefix", () => {
  assert.equal(withoutMistakesView(FULL, "₹").headline, "Without Revenge trades you'd be +₹12,900, not −₹2,100.");
});

test("locked (Starter / Free): no real number, unlock call to action", () => {
  const v = withoutMistakesView({ locked: true, hasData: true, cause: "Revenge", upgradeTier: "pro" });
  assert.equal(v.state, "locked");
  assert.equal(v.title, "See what Revenge trades really cost you");
  assert.equal(v.cta, "Unlock with Pro");
  assert.equal(v.placeholder, "+$18,400");
  assert.equal(withoutMistakesView({ locked: true, hasData: false, cause: null }).title, "See your P&L without mistakes");
});

test("not enough data", () => {
  assert.equal(withoutMistakesView({ insufficient: true, headline: null }).state, "empty");
  assert.equal(withoutMistakesView(null), null);
  assert.equal(withoutMistakesView(undefined), null);
});
