import test from "node:test";
import assert from "node:assert/strict";
import { HINT_MAX_VISITS, hintKey, markHintDone, readHint, recordVisit, shouldShowHint } from "./hintStore.mjs";

function memory() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), _m: m };
}

test("fresh -> shown; ignored on 2 visits -> stops", () => {
  const s = memory();
  assert.equal(shouldShowHint(readHint(s, "streaks")), true);
  assert.equal(recordVisit(s, "streaks"), true);
  assert.equal(shouldShowHint(readHint(s, "streaks")), true);
  recordVisit(s, "streaks");
  assert.equal(readHint(s, "streaks").visits, HINT_MAX_VISITS);
  assert.equal(shouldShowHint(readHint(s, "streaks")), false);
});

test("opened or dismissed -> never again; per feature", () => {
  const s = memory();
  markHintDone(s, "coach");
  assert.equal(shouldShowHint(readHint(s, "coach")), false);
  assert.equal(shouldShowHint(readHint(s, "missions")), true);
  assert.equal(s.getItem(hintKey("coach")), JSON.stringify({ done: true, visits: 0 }));
});

test("edge cases: storage blocked, read throws, write throws, corrupt value", () => {
  assert.equal(readHint(null, "x"), null);
  assert.equal(shouldShowHint(readHint(null, "x")), false);
  const throwing = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
  assert.equal(readHint(throwing, "x"), null);
  assert.equal(recordVisit(throwing, "x"), false);
  const readOnly = { getItem: () => null, setItem: () => { throw new Error("quota"); } };
  assert.equal(recordVisit(readOnly, "x"), false);
  const s = memory();
  s.setItem(hintKey("x"), "{not json");
  assert.deepEqual(readHint(s, "x"), { done: false, visits: 0 });
  s.setItem(hintKey("y"), JSON.stringify({ visits: -4 }));
  assert.deepEqual(readHint(s, "y"), { done: false, visits: 0 });
});
