const { computeRuleStats, MIN_TRADES } = require("../../utils/setupRuleStats");

const SETUP = { name: "Breakout Setup", rules: [{ label: "Wait for candle close" }, { label: "Stop below the level" }] };

function t(profit, closeKept, stopKept = true, strategy = "Breakout Setup") {
  return {
    strategy,
    profit,
    setupRules: [
      { label: "Wait for candle close", followed: closeKept },
      { label: "Stop below the level", followed: stopKept },
    ],
  };
}

describe("computeRuleStats", () => {
  test("adds up followed vs skipped per rule", () => {
    const trades = [t(60, true), t(40, true), t(-50, false), t(-30, false), t(20, true, false)];
    const [s] = computeRuleStats(trades, [SETUP]);
    expect(s.enough).toBe(true);
    expect(s.trades).toBe(5);
    expect(s.rules[0]).toEqual({ label: "Wait for candle close", followed: { trades: 3, pnl: 120 }, skipped: { trades: 2, pnl: -80 } });
    expect(s.rules[1]).toEqual({ label: "Stop below the level", followed: { trades: 4, pnl: 20 }, skipped: { trades: 1, pnl: 20 } });
  });

  test("matches setup name and rule wording ignoring case and spaces", () => {
    const trades = Array.from({ length: 5 }, () => ({
      strategy: "  breakout   SETUP ",
      profit: 10,
      setupRules: [{ label: "wait for  CANDLE close", followed: true }],
    }));
    const [s] = computeRuleStats(trades, [SETUP]);
    expect(s.rules[0].followed).toEqual({ trades: 5, pnl: 50 });
  });

  test(`fewer than ${MIN_TRADES} trades -> not enough, no rule numbers`, () => {
    const [s] = computeRuleStats([t(10, true), t(-5, false)], [SETUP]);
    expect(s).toEqual({ name: "Breakout Setup", trades: 2, enough: false });
  });

  test("ignores other setups, trades without rules or P&L", () => {
    const trades = [
      ...Array.from({ length: 5 }, () => t(10, true)),
      t(-999, false, false, "Other setup"),
      { strategy: "Breakout Setup", profit: -999, setupRules: [] },
      { strategy: "Breakout Setup", profit: null, setupRules: [{ label: "Wait for candle close", followed: false }] },
    ];
    const [s] = computeRuleStats(trades, [SETUP]);
    expect(s.trades).toBe(5);
    expect(s.rules[0].skipped).toEqual({ trades: 0, pnl: 0 });
  });

  test("a new rule with no trades has zero counts", () => {
    const setup = { ...SETUP, rules: [...SETUP.rules, { label: "Brand new rule" }] };
    const [s] = computeRuleStats(Array.from({ length: 5 }, () => t(10, true)), [setup]);
    expect(s.rules[2]).toEqual({ label: "Brand new rule", followed: { trades: 0, pnl: 0 }, skipped: { trades: 0, pnl: 0 } });
  });

  test("rounds P&L to cents", () => {
    const trades = Array.from({ length: 5 }, () => t(0.1, true));
    const [s] = computeRuleStats(trades, [SETUP]);
    expect(s.rules[0].followed.pnl).toBe(0.5);
  });
});
