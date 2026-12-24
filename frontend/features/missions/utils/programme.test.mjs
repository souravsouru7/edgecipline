import test from "node:test";
import assert from "node:assert/strict";
import { currentWeek, HOW_IT_WORKS, INTRO_LINES, ownActiveMissions, programmeView, WEEK_HINTS, weekAction, weekLine } from "./programme.mjs";

test("every week has a plain hint, and the guide says counting is automatic", () => {
  for (const w of [1, 2, 3, 4]) assert.ok(WEEK_HINTS[w]?.length > 10);
  assert.match(WEEK_HINTS[3], /bigger trade on the same pair right after a loss/);
  assert.equal(INTRO_LINES.length, 3);
  assert.ok(HOW_IT_WORKS.some((l) => /never resets/.test(l)));
});

test("current week is the first open one; its action fits the habit", () => {
  const weeks = [
    { week: 1, status: "done" },
    { week: 2, status: "in_progress" },
    { week: 3, status: "in_progress" },
    { week: 4, status: "locked" },
  ];
  assert.equal(currentWeek(weeks).week, 2);
  assert.equal(currentWeek([{ week: 1, status: "done" }]), null);
  assert.equal(weekAction({ week: 1 }).kind, "trade");
  assert.equal(weekAction({ week: 3 }).kind, "none");
  assert.equal(weekAction({ week: 4 }).label, "Write today's reflection");
  assert.equal(programmeView({ status: "active", day: 2, days: 30, weeksDone: 1, weeks: [] }).weeksDone, 1);
});

test("lapsed plan mid-programme -> paused, progress kept", () => {
  const v = programmeView({ status: "locked", upgradeTier: "elite", paused: { weeksDone: 2, day: 18, endsAt: "2027-01-11T06:30:00.000Z" } });
  assert.equal(v.kind, "paused");
  assert.equal(v.line, "Paused: your progress is saved (2 of 4 weeks done). Renew Elite to continue.");
  assert.match(v.deadline, /^Finish by Mon,? 11 Jan\.$/);
  assert.equal(programmeView({ status: "locked", paused: { weeksDone: 0 } }).deadline, null);
  assert.equal(programmeView({ status: "locked", upgradeTier: "elite" }).kind, "locked");
});

test("behind and extra time", () => {
  const late = programmeView({ status: "active", day: 30, days: 30, weeksDone: 2, weeks: [], behind: true, extraTime: true, daysLeft: 3, endsAt: "2027-01-11T06:30:00.000Z" });
  assert.equal(late.behind, true);
  assert.match(late.deadlineLine, /^Extra time: finish by Mon,? 11 Jan · 3 days left$/);
  const onTime = programmeView({ status: "active", day: 5, days: 30, weeksDone: 0, weeks: [], behind: false, extraTime: false, daysLeft: 40 });
  assert.equal(onTime.deadlineLine, null);
  assert.equal(onTime.behind, false);
});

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
