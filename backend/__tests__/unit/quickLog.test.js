jest.mock("../../utils/logger", () => ({
  logger: { warn: jest.fn(), info: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const { _test: indian } = require("../../controllers/indianTradeController");
const { _test: forex } = require("../../services/trade.service");
const { pickForexTradeFields, pickIndianTradeFields } = require("../../utils/tradeFieldAllowlist");

const USER = "user-a";
const TODAY = new Date().toISOString().slice(0, 10);

describe("quick log — Indian", () => {
  it("saves an option trade with only symbol, side, date and P&L", () => {
    const doc = indian.buildIndianTradeDocument(USER, {
      logMode: "quick", pair: "nifty", type: "buy", tradeDate: TODAY, profit: "-1250.5",
      followedPlan: "yes", emotionalTags: ["Calm"], rMultiple: -0.5,
    });
    expect(doc).toMatchObject({
      user: USER, pair: "NIFTY", type: "BUY", instrumentType: "OPTION", segment: "F&O",
      logMode: "quick", profit: -1250.5, followedPlan: "yes", entryBasis: "Plan", rMultiple: -0.5,
    });
    expect(doc.strikePrice).toBeUndefined();
    expect(doc.expiryDate).toBeUndefined();
    expect(doc.quantity).toBeUndefined();
  });

  it("saves a stock trade without shares", () => {
    const doc = indian.buildIndianTradeDocument(USER, {
      logMode: "quick", instrumentType: "EQUITY", pair: "tcs", type: "SELL", tradeDate: TODAY, profit: 800,
    });
    expect(doc).toMatchObject({ pair: "TCS", stockSymbol: "TCS", instrumentType: "EQUITY", profit: 800 });
  });

  it("still needs a P&L and a symbol", () => {
    expect(() => indian.buildIndianTradeDocument(USER, { logMode: "quick", pair: "NIFTY", type: "BUY", tradeDate: TODAY }))
      .toThrow("P&L is required");
    expect(() => indian.buildIndianTradeDocument(USER, { logMode: "quick", type: "BUY", tradeDate: TODAY, profit: 5 }))
      .toThrow("Symbol is required");
  });

  it("a full Indian option trade still needs its strike", () => {
    expect(() => indian.buildIndianTradeDocument(USER, { pair: "NIFTY", type: "BUY", tradeDate: TODAY, profit: 5 }))
      .toThrow("Strike price is required");
  });
});

describe("quick log — Forex", () => {
  it("keeps the typed P&L (rounded) and needs one", () => {
    const t = {};
    forex.applyQuickLogRules(t, { profit: "12.345" });
    expect(t.profit).toBe(12.35);
    expect(() => forex.applyQuickLogRules({}, { profit: "" })).toThrow("P&L is required");
    expect(() => forex.applyQuickLogRules({}, { profit: "abc" })).toThrow("P&L is required");
  });

  it("followed plan = yes fills an empty entry basis, never overrides one", () => {
    const a = { followedPlan: "yes", entryBasis: "" };
    forex.applyFollowedPlan(a);
    expect(a.entryBasis).toBe("Plan");
    const b = { followedPlan: "yes", entryBasis: "Emotion" };
    forex.applyFollowedPlan(b);
    expect(b.entryBasis).toBe("Emotion");
  });
});

describe("allowlists carry the new fields", () => {
  it.each([["Forex", pickForexTradeFields], ["Indian", pickIndianTradeFields]])("%s", (_m, pick) => {
    const out = pick({ logMode: "quick", followedPlan: "no", rMultiple: 1.5, junk: 1 });
    expect(out).toMatchObject({ logMode: "quick", followedPlan: "no", rMultiple: 1.5 });
    expect(out.junk).toBeUndefined();
  });
});
