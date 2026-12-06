import test from "node:test";
import assert from "node:assert/strict";
import { BREAK_MINUTES, breakEndsAt, breakLeftLabel, lostLine } from "./tiltGuard.mjs";

test("break timer", () => {
  const now = 1_000_000;
  const end = breakEndsAt(now);
  assert.equal(end - now, BREAK_MINUTES * 60 * 1000);
  assert.equal(breakLeftLabel(end, now), "15:00");
  assert.equal(breakLeftLabel(end, end - 61_500), "1:02");
  assert.equal(breakLeftLabel(end, end), null);
  assert.equal(breakLeftLabel("x", now), null);
});

test("lost line only for data-backed warnings", () => {
  assert.equal(lostLine({ dataBacked: true, samples: 5, lostCount: 4 }), "Your next trade lost 4 of the last 5 times.");
  assert.equal(lostLine({ dataBacked: false, samples: 0, lostCount: null }), null);
  assert.equal(lostLine(null), null);
});
