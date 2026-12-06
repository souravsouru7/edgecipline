"use strict";

// Trading DNA daily AI-build cap (config/entitlements TRADING_DNA). A rebuild
// after any trade change skips the 24h / 7-day lockout and adding a trade is
// free, so without this cap "add a trade, rebuild" was unlimited paid calls.

jest.mock("../../queues/tradingDnaQueue", () => ({
  enqueueTradingDnaJob: jest.fn(),
  getTradingDnaJobSnapshot: jest.fn(),
}));
jest.mock("../../repositories/tradingDnaReport.repository", () => ({
  findRecentlyGenerated: jest.fn(async () => null),
  upsertReport: jest.fn(async (doc) => ({ _id: "r1", ...doc })),
}));
jest.mock("../../utils/cacheUtils", () => ({ getTradeCacheVersion: jest.fn(async () => "v1") }));
jest.mock("../../services/analyticsSnapshotService", () => ({ getSnapshot: jest.fn() }));
jest.mock("../../services/usageCounterService", () => ({ tryIncrement: jest.fn(), decrement: jest.fn(async () => {}) }));
jest.mock("../../services/tradingDnaPromptService", () => {
  const actual = jest.requireActual("../../services/tradingDnaPromptService");
  return { ...actual, generateTradingDna: jest.fn() };
});
jest.mock("../../models/Users", () => ({ findById: () => ({ select: () => ({ lean: async () => null }) }) }));
jest.mock("../../utils/logger", () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const analyticsSnapshotService = require("../../services/analyticsSnapshotService");
const usageCounterService = require("../../services/usageCounterService");
const { generateTradingDna } = require("../../services/tradingDnaPromptService");
const repo = require("../../repositories/tradingDnaReport.repository");
const tradingDnaService = require("../../services/tradingDnaService");

const trade = (i) => ({
  _id: `t${i}`, pair: "EURUSD", type: "BUY", profit: i % 2 ? 25 : -20, status: "completed",
  tradeDate: new Date(Date.now() - i * 864e5), effectiveTradeDate: new Date(Date.now() - i * 864e5),
  session: "London", strategy: "Breakout", mood: 3, emotionalTags: ["Calm"],
});

function withTrades(n) {
  analyticsSnapshotService.getSnapshot.mockResolvedValue({ trades: Array.from({ length: n }, (_, i) => trade(i)), performance: {} });
}

const aiOk = { model: "gemini-3.6-flash", promptVersion: "p", dna: { identity: {} }, aiCalled: true };

describe("Trading DNA daily AI-build cap", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    withTrades(12);
  });

  it("counts a build against the tier's daily limit, per market and UTC day", async () => {
    usageCounterService.tryIncrement.mockResolvedValue({ ok: true, count: 1 });
    generateTradingDna.mockResolvedValue(aiOk);
    await tradingDnaService.generateReport({ userId: "u1", marketType: "Forex", level: "full" });
    const [userId, key, limit] = usageCounterService.tryIncrement.mock.calls[0];
    expect(userId).toBe("u1");
    expect(key).toMatch(/^dna-ai:Forex:\d{4}-\d{2}-\d{2}$/);
    expect(limit).toBe(3);
    expect(usageCounterService.decrement).not.toHaveBeenCalled();
  });

  it.each([["basic", 1], ["full", 3], ["multi_period", 6]])("%s allows %i a day", async (level, limit) => {
    usageCounterService.tryIncrement.mockResolvedValue({ ok: true, count: 1 });
    generateTradingDna.mockResolvedValue(aiOk);
    await tradingDnaService.generateReport({ userId: "u1", level });
    expect(usageCounterService.tryIncrement.mock.calls[0][2]).toBe(limit);
  });

  it("refuses with a non-retryable 429 once the limit is used, keeping the last report", async () => {
    usageCounterService.tryIncrement.mockResolvedValue({ ok: false, count: 1 });
    const error = await tradingDnaService.generateReport({ userId: "u1", level: "basic" }).catch((e) => e);
    expect(error.statusCode).toBe(429);
    expect(error.errorCode).toBe("TRADING_DNA_DAILY_LIMIT");
    expect(error.nonRetryable).toBe(true);
    expect(generateTradingDna).not.toHaveBeenCalled();
    expect(repo.upsertReport).not.toHaveBeenCalled();
  });

  it("gives the build back when Gemini was never called", async () => {
    usageCounterService.tryIncrement.mockResolvedValue({ ok: true, count: 1 });
    generateTradingDna.mockResolvedValue({ ...aiOk, model: "fallback", aiCalled: false });
    await tradingDnaService.generateReport({ userId: "u1", level: "full" });
    expect(usageCounterService.decrement).toHaveBeenCalledWith("u1", expect.stringMatching(/^dna-ai:Forex:/));
  });

  it("keeps the build counted when Gemini answered but the answer was unusable (it was paid for)", async () => {
    usageCounterService.tryIncrement.mockResolvedValue({ ok: true, count: 1 });
    generateTradingDna.mockResolvedValue({ ...aiOk, model: "fallback", aiCalled: true });
    await tradingDnaService.generateReport({ userId: "u1", level: "full" });
    expect(usageCounterService.decrement).not.toHaveBeenCalled();
  });

  it("gives the build back when the AI step throws", async () => {
    usageCounterService.tryIncrement.mockResolvedValue({ ok: true, count: 1 });
    generateTradingDna.mockRejectedValue(new Error("bundle too large"));
    await tradingDnaService.generateReport({ userId: "u1", level: "full" });
    expect(usageCounterService.decrement).toHaveBeenCalled();
    expect(repo.upsertReport).toHaveBeenCalledWith(expect.objectContaining({ aiModel: "fallback" }));
  });

  it("does not count a report with no trades (no AI call)", async () => {
    withTrades(0);
    await tradingDnaService.generateReport({ userId: "u1", level: "full" });
    expect(usageCounterService.tryIncrement).not.toHaveBeenCalled();
  });

  it("does not cap an admin rebuild", async () => {
    generateTradingDna.mockResolvedValue(aiOk);
    await tradingDnaService.generateNowOnce({ userId: "u1", marketType: "Forex", force: true, isAdmin: true });
    expect(usageCounterService.tryIncrement).not.toHaveBeenCalled();
  });
});
