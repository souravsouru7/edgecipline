import { test } from "node:test";
import assert from "node:assert/strict";
import { breakdownView } from "./psychologyBreakdown.mjs";

test("hidden without data", () => {
  assert.equal(breakdownView(null).kind, "hidden");
  assert.equal(breakdownView({ insufficient: true }).kind, "hidden");
});

test("basic level is a Pro lock, not an empty list", () => {
  const v = breakdownView({ emotionalCosts: [], tierLimits: { level: "basic", upgradeTier: "pro" } });
  assert.deepEqual(v, { kind: "locked", tierLabel: "Pro" });
});

test("Pro: costly items only, worst first, drill-down locked to Elite", () => {
  const v = breakdownView({
    emotionalCosts: [{ tag: "Calm", netPnL: 50 }, { tag: "FOMO", netPnL: -80, count: 3 }, { tag: "Revenge", netPnL: -200, count: 2 }],
    mistakeCosts: [],
    ruleViolations: [{ rule: "Wait for close", netPnL: -40, timesBroken: 4 }],
    tierLimits: { level: "full", hidden: ["drilldown"], upgradeTier: "elite" },
  });
  assert.equal(v.kind, "ready");
  assert.deepEqual(v.groups.map((g) => g.key), ["emotions", "rules"]);
  assert.deepEqual(v.groups[0].items.map((i) => i.name), ["Revenge", "FOMO"]);
  assert.equal(v.groups[1].items[0].count, 4);
  assert.equal(v.drilldown, null);
  assert.equal(v.drilldownLock, "Elite");
});

test("Elite: drill-down categories with trades, costliest first", () => {
  const v = breakdownView({
    emotionalCosts: [{ tag: "FOMO", netPnL: -80 }],
    drilldown: {
      emotions: [{ name: "FOMO", netPnL: -80, trades: [{ id: "1", profit: -50 }] }],
      mistakes: [{ name: "Early exit", netPnL: -300, trades: [{ id: "2", profit: -300 }] }],
      rules: [{ name: "Empty", netPnL: -10, trades: [] }],
    },
  });
  assert.deepEqual(v.drilldown.map((c) => c.name), ["Early exit", "FOMO"]);
  assert.equal(v.drilldownLock, null);
});
