import { test } from "node:test";
import assert from "node:assert/strict";
import { questionAnswers, biggestLeak, readableTag } from "./questionAnswers.mjs";

test("no data → no sentences (never invented text)", () => {
  assert.deepEqual(questionAnswers(null), { money: null, costs: null, improve: null });
  assert.deepEqual(questionAnswers({}), { money: null, costs: null, improve: null });
});

test("makes money: best pattern first, Trading DNA as fallback", () => {
  const withPattern = questionAnswers({ patterns: { summary: { topPositivePattern: { description: "London session breakouts", winRate: 71.4, count: 7 } } } });
  assert.match(withPattern.money.text, /London session breakouts: 71% win rate over 7 trades/);
  const withDna = questionAnswers({ tradingDNA: { dnaSummary: { tradingIdentity: "A patient morning trader." } } });
  assert.equal(withDna.money.text, "A patient morning trader.");
  const notEnough = questionAnswers({ patterns: { insufficient: true, summary: { topPositivePattern: { description: "x", winRate: 50, count: 2 } } } });
  assert.equal(notEnough.money, null);
});

test("costs money: biggest leak with its amount, and the risk pattern", () => {
  const out = questionAnswers({
    psychologyCost: { topLeaks: [{ type: "emotion", name: "revenge_trading", cost: -40.94, count: 3 }] },
    patterns: { summary: { topNegativePattern: { description: "Friday afternoon trades", winRate: 20 } } },
  });
  assert.match(out.costs.text, /^Revenge trading is your biggest leak across 3 trades/);
  assert.equal(out.costs.amount, -40.94);
  assert.match(out.costs.after, /Friday afternoon trades: only 20% win rate/);
});

test("a 'leak' that made money is not called a leak", () => {
  assert.equal(questionAnswers({ psychologyCost: { topLeaks: [{ name: "calm", cost: 12 }] } }).costs, null);
});

test("improve: low plan adherence first, then self-awareness", () => {
  assert.match(questionAnswers({ psychology: { scoreBreakdown: { planAdherencePct: "62.5" } } }).improve.text, /63% of trades. Getting this up/);
  const sa = questionAnswers({ psychology: { scoreBreakdown: { planAdherencePct: 90 } }, selfAwareness: { matchCount: 2, trackedCount: 5 } });
  assert.match(sa.improve.text, /2 of 5 times. Be honest/);
  assert.match(questionAnswers({ psychology: { scoreBreakdown: { planAdherencePct: 92 } } }).improve.text, /92% of trades. Keep it there/);
});

test("helpers", () => {
  assert.equal(readableTag("fear_of_missing_out"), "Fear of missing out");
  assert.equal(biggestLeak({ behavioralDNA: { mostExpensiveMistake: { name: "moved_stop", cost: -10 } } }).name, "Moved stop");
  assert.equal(biggestLeak({}), null);
});
