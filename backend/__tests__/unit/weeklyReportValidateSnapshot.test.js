jest.mock("../../config", () => ({
  appConfig: { timezoneOffsetHours: 0 },
}));

jest.mock("../../utils/logger", () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

jest.mock("../../services/geminiService", () => ({
  generateWeeklyFeedback: jest.fn(),
}));

jest.mock("../../services/missionProgressService", () => ({
  onWeeklyReportSaved: jest.fn(),
}));

jest.mock("../../services/analyticsSnapshotService", () => ({
  getSnapshot: jest.fn(),
  generateSnapshotFromTrades: jest.fn(),
}));

jest.mock("../../services/smartNotificationEvaluator", () => ({
  notifyWeeklyInsight: jest.fn(),
}));

jest.mock("../../utils/cacheUtils", () => ({
  getTradeCacheVersion: jest.fn(),
}));

jest.mock("../../repositories/weeklyReport.repository", () => ({}));

const { validateSnapshot } = require("../../services/weeklyReport.service");

const round2 = (n) => Number(n.toFixed(2));

// Builds the snapshot the way the P&L maths does: Forex profit is stored net,
// gross = net + |commission| - swap; Indian profit is stored gross,
// net = gross - brokerage - sttTaxes.
function snapshotFor(trades, marketType) {
  let gross = 0;
  let net = 0;
  let wins = 0;
  let losses = 0;
  let breakEven = 0;
  for (const t of trades) {
    const fees = marketType === "Indian_Market"
      ? (t.brokerage || 0) + (t.sttTaxes || 0)
      : Math.abs(t.commission || 0) - (t.swap || 0);
    if (marketType === "Indian_Market") {
      gross += t.profit;
      net += t.profit - fees;
    } else {
      gross += t.profit + fees;
      net += t.profit;
    }
    if (t.profit > 0) wins += 1;
    else if (t.profit < 0) losses += 1;
    else breakEven += 1;
  }
  return {
    counts: { totalTrades: trades.length, wins, losses, breakEven },
    pnl: { gross: round2(gross), net: round2(net), costs: {} },
  };
}

describe("validateSnapshot net P&L check", () => {
  it("passes a Forex week with negative (MT5-style) commission and positive swap", () => {
    const trades = [
      { profit: 54.44, commission: -0.86, swap: 0.35 },
      { profit: -29.69, commission: -0.86, swap: -0.12 },
      { profit: -10, commission: -1.2, swap: 0 },
    ];
    expect(validateSnapshot(snapshotFor(trades, "Forex"), trades, "Forex")).toBeNull();
  });

  it("passes a Forex week with positive commission", () => {
    const trades = [
      { profit: 100, commission: 2, swap: 0 },
      { profit: -50, commission: 2, swap: 0 },
    ];
    expect(validateSnapshot(snapshotFor(trades, "Forex"), trades, "Forex")).toBeNull();
  });

  it("passes an Indian market week with brokerage and STT", () => {
    const trades = [
      { profit: 3000, brokerage: 40, sttTaxes: 12.5 },
      { profit: -800, brokerage: 40, sttTaxes: 6.25 },
    ];
    expect(validateSnapshot(snapshotFor(trades, "Indian_Market"), trades, "Indian_Market")).toBeNull();
  });

  it("still flags a real net P&L mismatch", () => {
    const trades = [{ profit: 20, commission: -1, swap: 0 }];
    const snapshot = snapshotFor(trades, "Forex");
    snapshot.pnl.net = round2(snapshot.pnl.net - 5);
    expect(validateSnapshot(snapshot, trades, "Forex")).toEqual(
      expect.objectContaining({ field: "pnl.net", source: "gross - costs does not equal net" })
    );
  });
});
