import test from "node:test";
import assert from "node:assert/strict";
import { plainWords } from "./plainWords.mjs";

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
