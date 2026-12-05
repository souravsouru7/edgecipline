import test from "node:test";
import assert from "node:assert/strict";
import { loggedLoser } from "./loggedDebrief.mjs";

test("one losing trade -> that trade", () => {
  const t = { _id: "a", profit: -51.83 };
  assert.deepEqual(loggedLoser(t), { trade: t });
  assert.deepEqual(loggedLoser({ trades: [{ _id: "w", profit: 20 }, t] }), { trade: t });
});

test("several losing trades in a batch -> count only", () => {
  assert.deepEqual(loggedLoser({ trades: [{ _id: "a", profit: -1 }, { _id: "b", profit: -2 }] }), { many: 2 });
});

test("edge cases: win, break-even, no id, empty or odd input", () => {
  assert.equal(loggedLoser({ _id: "a", profit: 10 }), null);
  assert.equal(loggedLoser({ _id: "a", profit: 0 }), null);
  assert.equal(loggedLoser({ profit: -5 }), null);
  assert.equal(loggedLoser({}), null);
  assert.equal(loggedLoser(null), null);
  assert.equal(loggedLoser({ trades: [] }), null);
  assert.equal(loggedLoser({ _id: "a", profit: "-12.5" }).trade._id, "a");
});
