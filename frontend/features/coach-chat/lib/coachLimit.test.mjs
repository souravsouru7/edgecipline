import test from "node:test";
import assert from "node:assert/strict";
import { isOutOfQuestions, paidLimitLine } from "./coachLimit.mjs";

const now = new Date(2026, 11, 5, 17, 0); // 5 Dec, 5 PM local
const at = (d, h, m) => new Date(2026, 11, d, h, m).toISOString();

test("out of questions: free weekly and paid daily/monthly", () => {
  assert.equal(isOutOfQuestions(null), false);
  assert.equal(isOutOfQuestions({ premium: false, remaining: 0 }), true);
  assert.equal(isOutOfQuestions({ premium: false, remaining: 2 }), false);
  assert.equal(isOutOfQuestions({ premium: true, daily: { remaining: 0 }, monthly: { remaining: 300 } }), true);
  assert.equal(isOutOfQuestions({ premium: true, daily: { remaining: 4 }, monthly: { remaining: 0 } }), true);
  assert.equal(isOutOfQuestions({ premium: true, daily: { remaining: 1 }, monthly: { remaining: 9 } }), false);
});

test("paid line says when Coach is back", () => {
  const q = { premium: true, daily: { limit: 80, remaining: 0, resetsAt: at(6, 5, 30) }, monthly: { limit: 300, remaining: 200 } };
  assert.match(paidLimitLine(q, now), /^You've used today's 80 questions\. Coach is back at 5:30 AM tomorrow\.$/);
  const month = { premium: true, daily: { limit: 80, remaining: 0 }, monthly: { limit: 300, remaining: 0, resetsAt: at(31, 23, 0) } };
  assert.equal(paidLimitLine(month, now), "You've used this month's 300 questions. Coach is back on 31 Dec.");
});

test("edge cases: free plan, not out, missing or bad reset time", () => {
  assert.equal(paidLimitLine({ premium: false, remaining: 0 }, now), null);
  assert.equal(paidLimitLine({ premium: true, daily: { limit: 80, remaining: 3 } }, now), null);
  assert.equal(paidLimitLine({ premium: true, daily: { limit: 40, remaining: 0 } }, now), "You've used today's 40 questions. Coach is back tomorrow.");
  assert.equal(paidLimitLine({ premium: true, daily: { remaining: 0, resetsAt: "nope" } }, now), "You've used today's questions. Coach is back tomorrow.");
});
