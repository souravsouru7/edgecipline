import test from "node:test";
import assert from "node:assert/strict";
import { plainLine, plainWords, tidyMoney } from "./plainWords.mjs";

test("backticked field names become plain words", () => {
  assert.equal(plainWords("Reject any setup with a `setupScore` below 80."), "Reject any setup with a setup score below 80.");
  assert.equal(plainWords("Check `topBrokenRules` first."), "Check rules you break most first.");
  assert.equal(plainWords("Your `someNewField` dropped."), "Your some new field dropped.");
});

test("bare known keys are replaced; ordinary words are left alone", () => {
  assert.equal(plainWords("your setupScore of 50 and winRate"), "your setup score of 50 and win rate");
  assert.equal(plainWords("iPhone users and McDonald"), "iPhone users and McDonald");
  assert.equal(plainWords("Use `EURUSD` carefully"), "Use EURUSD carefully");
});

test("edge cases: empty, non-string, partial stream text", () => {
  assert.equal(plainWords(""), "");
  assert.equal(plainWords(null), null);
  assert.equal(plainWords("half a `setupSc"), "half a `setupSc"); // unfinished while streaming: untouched
  assert.equal(plainWords("**Setup score**: fine"), "**Setup score**: fine");
});

test("money reads like the rest of the app, with the sign glued on", () => {
  assert.equal(tidyMoney("cost you -₹13512.00 over 9 trades"), "cost you −\u2060₹13,512 over 9 trades");
  assert.equal(tidyMoney("+₹120695.50, 88.9%"), "+\u2060₹1,20,695.50, 88.9%");
  assert.equal(tidyMoney("lost -$120695"), "lost −\u2060$120,695");
  assert.equal(tidyMoney("risk ₹100-₹200 a trade"), "risk ₹100-₹200 a trade");
  assert.equal(tidyMoney("made ₹2,500, then stopped"), "made ₹2,500, then stopped");
  assert.equal(tidyMoney("half ₹13512."), "half ₹13,512.");
  assert.equal(plainLine("**emotional revenge** cost -₹850.00"), "emotional revenge cost −\u2060₹850");
});
