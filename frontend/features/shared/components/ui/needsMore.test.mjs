import { test } from "node:test";
import assert from "node:assert/strict";
import { needsMoreLabel } from "./needsMore.mjs";

test("needs-more label: count, singular, other units, done", () => {
  assert.equal(needsMoreLabel(2, 5), "Needs 3 more trades");
  assert.equal(needsMoreLabel(4, 5), "Needs 1 more trade");
  assert.equal(needsMoreLabel(1, 3, "journal days"), "Needs 2 more journal days");
  assert.equal(needsMoreLabel(5, 5), "Ready");
  assert.equal(needsMoreLabel(undefined, 5), "Needs 5 more trades");
});
