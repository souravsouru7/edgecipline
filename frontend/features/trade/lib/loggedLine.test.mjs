import { test } from "node:test";
import assert from "node:assert/strict";
import { disciplineLine, insightLine, ordinal } from "./loggedLine.mjs";

test("ordinals", () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101].map(ordinal),
    ["First", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "101st"]);
});

test("followed the plan: counts this week", () => {
  assert.equal(disciplineLine({ followedPlan: true, planFollowedThisWeek: 4 }), "4th trade this week where you followed your plan.");
  assert.equal(disciplineLine({ followedPlan: true, planFollowedThisWeek: 1 }), "First trade this week where you followed your plan.");
  assert.equal(disciplineLine({ followedPlan: true, planFollowedThisWeek: 0 }), "You followed your plan on this one.");
});

test("not followed or unknown: calm, honest, never about the result", () => {
  const lines = [disciplineLine({ followedPlan: false, planFollowedThisWeek: 3 }), disciplineLine(null)];
  assert.equal(lines[0], "Logged honestly. That's how patterns show up.");
  for (const l of lines) assert.doesNotMatch(l, /win|profit|P&L|loss|great trade|!/i);
});

test("insight only when the AI returned one", () => {
  assert.equal(insightLine({ line: "  Calm entries are your edge this week. " }), "Calm entries are your edge this week.");
  assert.equal(insightLine({ line: "" }), null);
  assert.equal(insightLine(null), null);
});
