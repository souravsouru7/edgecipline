import test from "node:test";
import assert from "node:assert/strict";
import { MAX_RECENT, RECENT_KEY, addRecent, clearRecent, loadRecent, parseRecent, saveRecent } from "./recentSearches.mjs";

test("newest first, no repeats, trimmed, capped", () => {
  let list = [];
  for (const q of ["dna", "  leak   scan ", "DNA", "a", "journal", "pdf", "coach", "reports"]) list = addRecent(list, q);
  assert.deepEqual(list, ["reports", "coach", "pdf", "journal", "DNA"].slice(0, MAX_RECENT));
  assert.ok(!list.includes("a"), "one letter is not saved");
});

test("corrupt or odd stored values give an empty list", () => {
  for (const raw of ["not json", "{}", "null", "[1,2]", ""]) assert.deepEqual(parseRecent(raw), [], raw);
  assert.deepEqual(parseRecent('["dna", 5, "x", "leak scan"]'), ["dna", "leak scan"]);
});

test("works with real storage", () => {
  const store = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, v),
      removeItem: (k) => store.delete(k),
    },
  };
  saveRecent("trading dna");
  saveRecent("journal");
  assert.deepEqual(loadRecent(), ["journal", "trading dna"]);
  assert.ok(store.has(RECENT_KEY));
  assert.deepEqual(clearRecent(), []);
  assert.deepEqual(loadRecent(), []);
  delete globalThis.window;
});

test("blocked storage never throws", () => {
  globalThis.window = {
    get localStorage() { throw new Error("SecurityError"); },
  };
  assert.deepEqual(loadRecent(), []);
  assert.deepEqual(saveRecent("dna"), ["dna"]);
  assert.deepEqual(clearRecent(), []);
  globalThis.window = { localStorage: { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("full"); }, removeItem: () => { throw new Error("x"); } } };
  assert.deepEqual(loadRecent(), []);
  assert.deepEqual(saveRecent("dna"), ["dna"]);
  delete globalThis.window;
});
