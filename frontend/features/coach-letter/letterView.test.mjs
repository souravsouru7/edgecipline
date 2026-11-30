import test from "node:test";
import assert from "node:assert/strict";
import { finishedMonths, greeting, letterView, LOCKED_SAMPLE } from "./letterView.mjs";

test("finished months skip the current month", () => {
  const m = finishedMonths(new Date("2026-11-30T10:00:00Z"), 3);
  assert.deepEqual(m.map((x) => x.value), ["2026-10", "2026-09", "2026-08"]);
  assert.equal(m[0].label, "October 2026");
});

test("greeting", () => {
  assert.equal(greeting("Sourav"), "Dear Sourav,");
  assert.equal(greeting(""), "Dear trader,");
});

test("ready letter keeps section order; fallback note", () => {
  const data = { status: "ready", monthLabel: "October 2026", greetingName: "Sourav", letter: { closing: "e", opening: "a", wins: "b", leaks: "c", focus: "d" }, fallback: false };
  const v = letterView(data);
  assert.deepEqual(v.paragraphs, ["a", "b", "c", "d", "e"]);
  assert.equal(v.title, "Your letter for October 2026");
  assert.equal(v.note, null);
  assert.match(letterView({ ...data, fallback: true }).note, /Short version/);
});

test("locked shows the sample; not enough; loading; error", () => {
  assert.equal(letterView({ status: "locked" }).paragraphs[0], LOCKED_SAMPLE.opening);
  assert.match(letterView({ status: "not_enough", monthLabel: "October 2026", minTrades: 3 }).text, /at least 3 trades/);
  assert.equal(letterView(null, { loading: true }).kind, "loading");
  assert.equal(letterView(null, { failed: true }).kind, "error");
});
