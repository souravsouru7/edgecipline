import test from "node:test";
import assert from "node:assert/strict";
import { EXPERIENCE_OPTIONS, PAIN_OPTIONS, firstLeakView, painOption } from "./firstLeak.mjs";

test("answer ids match the backend", () => {
  assert.deepEqual(EXPERIENCE_OPTIONS.map((o) => o.id), ["new", "under_1y", "1_3y", "over_3y"]);
  assert.deepEqual(PAIN_OPTIONS.map((o) => o.id), ["overtrading", "revenge", "no_stop", "exit_early"]);
  assert.equal(painOption("revenge").label, "Revenge trades");
  assert.equal(painOption("nope"), null);
});

test("a Free scan shows the top leak, its count and the real total; cost stays locked", () => {
  const scan = { currency: "INR", totalCost: 12400, tradesRead: 30, detailsLocked: true, leaks: [{ kind: "revenge", label: "Revenge trades", count: 4 }] };
  assert.deepEqual(firstLeakView(scan, "overtrading"), {
    kind: "scan", name: "Revenge trades", count: "4 trades", cost: null, locked: true, total: "₹12,400",
  });
});

test("a paid scan shows the leak's own cost", () => {
  const scan = { currency: "USD", totalCost: 900, tradesRead: 12, detailsLocked: false, leaks: [{ label: "Overtrading", count: 1, cost: 640 }] };
  const v = firstLeakView(scan, null);
  assert.equal(v.cost, "$640");
  assert.equal(v.count, "1 trade");
  assert.equal(v.locked, false);
});

test("no leaks in a real scan says so", () => {
  assert.deepEqual(firstLeakView({ currency: "USD", totalCost: 0, tradesRead: 8, leaks: [] }, "revenge"), { kind: "clean", total: null });
});

test("no scan falls back to their answer, or nothing", () => {
  assert.deepEqual(firstLeakView(null, "no_stop"), { kind: "pain", name: "No stop loss", watch: "We'll flag trades without a stop loss and what they cost." });
  assert.equal(firstLeakView(null, null), null);
  assert.equal(firstLeakView({ leaks: [], tradesRead: 0 }, null), null);
});
