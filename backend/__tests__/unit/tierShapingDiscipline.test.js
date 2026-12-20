const { shapeDiscipline } = require("../../utils/tierShaping");

const rule = (label) => ({
  label,
  timesFollowed: 6,
  timesBroken: 4,
  compliancePct: 60,
  winRateFollowed: 67,
  winRateBroken: 25,
  netPnLFollowed: 300,
  netPnLBroken: -120,
  avgPnLFollowed: 50,
  avgPnLBroken: -30,
  pnlDifference: 80,
  costOfBreaking: 120,
  confidence: "medium",
});

const discipline = () => ({
  insufficient: false,
  ruleAnalytics: [rule("Wait for close"), rule("Risk 1%")],
  ruleCostAnalytics: { topByCost: [rule("Wait for close")], topByFrequency: [rule("Risk 1%")] },
  dnaIntegration: {
    strongestRule: rule("Risk 1%"),
    weakestRule: rule("Wait for close"),
    mostValuableRule: rule("Wait for close"),
    mostExpensiveViolation: rule("Wait for close"),
    bestSetup: { setupName: "Breakout" },
  },
  coachInsights: [
    { id: "discipline-violation-freq-wait" },
    { id: "discipline-violation-cost-wait" },
    { id: "discipline-valuable-wait" },
    { id: "discipline-score-threshold" },
  ],
});

const MONEY = ["netPnLFollowed", "netPnLBroken", "avgPnLFollowed", "avgPnLBroken", "pnlDifference", "costOfBreaking"];

describe("shapeDiscipline", () => {
  it("returns the data unchanged when rule-by-rule results are included", () => {
    const input = discipline();
    expect(shapeDiscipline(input, true)).toBe(input);
  });

  it("sends no per-rule money when the plan lacks rule-by-rule results", () => {
    const out = shapeDiscipline(discipline(), false);
    const rules = [
      ...out.ruleAnalytics,
      ...out.ruleCostAnalytics.topByFrequency,
      out.dnaIntegration.strongestRule,
      out.dnaIntegration.weakestRule,
    ];
    for (const r of rules) for (const field of MONEY) expect(r[field]).toBeNull();
    expect(out.ruleCostAnalytics.topByCost).toEqual([]);
    expect(out.dnaIntegration.mostValuableRule).toBeNull();
    expect(out.dnaIntegration.mostExpensiveViolation).toBeNull();
    expect(out.coachInsights.map((i) => i.id)).toEqual(["discipline-violation-freq-wait", "discipline-score-threshold"]);
    expect(out.ruleResultsLocked.upgradeTier).toBe("pro");
    expect(JSON.stringify(out)).not.toMatch(/"(netPnLFollowed|pnlDifference|costOfBreaking)":\d/);
  });

  it("keeps follow rates, counts and setups", () => {
    const out = shapeDiscipline(discipline(), false);
    expect(out.ruleAnalytics[0]).toMatchObject({ label: "Wait for close", timesFollowed: 6, timesBroken: 4, compliancePct: 60 });
    expect(out.dnaIntegration.bestSetup).toEqual({ setupName: "Breakout" });
  });

  it("leaves the not-enough-data response alone", () => {
    const input = { insufficient: true, reason: "no_setup_data" };
    expect(shapeDiscipline(input, false)).toBe(input);
  });
});
