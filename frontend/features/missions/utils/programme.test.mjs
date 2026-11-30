import test from "node:test";
import assert from "node:assert/strict";
import { ownActiveMissions, programmeView, weekLine } from "./programme.mjs";

test("week lines", () => {
  assert.equal(weekLine({ status: "in_progress", progress: 6, target: 10, unit: "trades" }), "6/10 trades");
  assert.equal(weekLine({ status: "done" }), "Done");
  assert.equal(weekLine({ status: "closed", progress: 2, target: 5, unit: "days" }), "Closed at 2/5 days");
  assert.match(weekLine({ status: "locked", unlocksOn: "2026-12-07T10:00:00.000Z" }), /^Unlocks Mon,? 7 Dec$/);
});

test("views by status", () => {
  assert.deepEqual(programmeView({ status: "locked", upgradeTier: "elite" }), { kind: "locked" });
  assert.equal(programmeView({ status: "none", weeks: [{ week: 1 }] }).weeks.length, 1);
  const active = programmeView({ status: "active", day: 9, days: 30, weeksDone: 1, weeks: [] });
  assert.equal(active.dayLine, "Day 9 of 30");
  assert.equal(active.doneLine, "1 of 4 weeks done");
  assert.equal(programmeView({ status: "completed", badge: { label: "30-Day Discipline" }, completedAt: "2026-12-28T00:00:00Z" }).badge.label, "30-Day Discipline");
  assert.equal(programmeView({ status: "expired", weeksDone: 2 }).doneLine, "2 of 4 weeks done");
  assert.equal(programmeView(null).kind, "hidden");
});

test("programme weeks don't count as the user's own active missions", () => {
  const list = [{ status: "active" }, { status: "active", recommendedBy: "programme" }, { status: "available" }];
  assert.equal(ownActiveMissions(list).length, 1);
});
