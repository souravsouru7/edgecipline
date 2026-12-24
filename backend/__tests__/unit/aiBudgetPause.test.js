"use strict";

// Over the day's AI token budget (GEMINI_DAILY_TOKEN_BUDGET), Free-plan AI
// pauses so farmed Free accounts can't run up the bill. Paying users are
// never paused. Covers screenshot reads, Leak Scan and Trading DNA, plus the
// safety-switch defaults.

jest.mock("../../utils/aiUsage", () => ({ isOverDailyBudget: jest.fn(), recordAiUsage: jest.fn() }));
jest.mock("../../models/OCRJob", () => ({ OCRJob: { countDocuments: jest.fn(async () => 0) } }));
jest.mock("../../services/ocrJob.service", () => ({}));
jest.mock("../../queues/ocrQueue", () => ({ ocrQueue: {} }));
jest.mock("../../config/cloudinary", () => ({ uploader: {} }));
jest.mock("../../models/UsageCounter", () => {
  const query = { select: () => query, lean: async () => null };
  return { findOne: () => query, deleteOne: jest.fn(async () => ({})) };
});
jest.mock("../../services/usageCounterService", () => ({
  tryIncrement: jest.fn(async () => ({ ok: false, count: 1 })),
  decrement: jest.fn(async () => {}),
  tryLock: jest.fn(async () => new Date()),
  unlock: jest.fn(async () => {}),
}));
jest.mock("../../services/aiExtractionService", () => ({ extractTradeWithGeminiVision: jest.fn() }));
jest.mock("../../queues/tradingDnaQueue", () => ({ enqueueTradingDnaJob: jest.fn(), getTradingDnaJobSnapshot: jest.fn() }));
jest.mock("../../repositories/tradingDnaReport.repository", () => ({
  findRecentlyGenerated: jest.fn(async () => null),
  upsertReport: jest.fn(async (doc) => ({ _id: "r1", ...doc })),
}));
jest.mock("../../utils/cacheUtils", () => ({ getTradeCacheVersion: jest.fn(async () => "v1") }));
jest.mock("../../services/analyticsSnapshotService", () => ({ getSnapshot: jest.fn() }));
jest.mock("../../services/tradingDnaPromptService", () => {
  const actual = jest.requireActual("../../services/tradingDnaPromptService");
  return { ...actual, generateTradingDna: jest.fn() };
});
jest.mock("../../utils/logger", () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const { isOverDailyBudget } = require("../../utils/aiUsage");
const usageCounterService = require("../../services/usageCounterService");
const analyticsSnapshotService = require("../../services/analyticsSnapshotService");
const { generateTradingDna } = require("../../services/tradingDnaPromptService");
const repo = require("../../repositories/tradingDnaReport.repository");
const { appConfig } = require("../../config");
const { assertFreeUploadAllowance } = require("../../services/upload.service");
const { runLeakScan } = require("../../services/leakScanService");
const tradingDnaService = require("../../services/tradingDnaService");

const freeUser = { _id: "507f1f77bcf86cd799439012", role: "user", subscriptionStatus: "inactive", subscriptionPlan: "free" };
const paidUser = { _id: "507f1f77bcf86cd799439013", role: "user", subscriptionStatus: "active", subscriptionPlan: "pro", subscriptionExpiry: new Date(Date.now() + 864e5) };
const image = { buffer: Buffer.from("x"), mimetype: "image/png" };

beforeEach(() => jest.clearAllMocks());

describe("safety-switch defaults", () => {
  it("has the daily token budget and spend alerts on", () => {
    if (process.env.GEMINI_DAILY_TOKEN_BUDGET === undefined) expect(appConfig.ai.dailyTokenBudget).toBe(20_000_000);
    if (process.env.AI_DAILY_SPEND_ALERT_USD === undefined) expect(appConfig.ai.spendAlerts.dailyUsd).toBe(5);
    if (process.env.AI_USER_DAILY_SPEND_ALERT_USD === undefined) expect(appConfig.ai.spendAlerts.userDailyUsd).toBe(0.5);
  });
});

describe("Free screenshot reads", () => {
  it("pause over budget with the shipped 429 UPLOAD_DAILY_LIMIT shape", async () => {
    isOverDailyBudget.mockResolvedValue(true);
    await expect(assertFreeUploadAllowance(freeUser)).rejects.toMatchObject({
      statusCode: 429, errorCode: "UPLOAD_DAILY_LIMIT", details: expect.objectContaining({ reason: "paused" }),
    });
  });

  it("never pause a paying user", async () => {
    isOverDailyBudget.mockResolvedValue(true);
    await expect(assertFreeUploadAllowance(paidUser)).resolves.toBeNull();
  });

  it("run normally under budget", async () => {
    isOverDailyBudget.mockResolvedValue(false);
    await expect(assertFreeUploadAllowance(freeUser)).resolves.not.toThrow;
    expect(isOverDailyBudget).toHaveBeenCalled();
  });
});

describe("Free Leak Scan", () => {
  it("pauses over budget before a scan is used up", async () => {
    isOverDailyBudget.mockResolvedValue(true);
    await expect(runLeakScan({ user: freeUser, marketType: "Forex", images: [image] }))
      .rejects.toMatchObject({ statusCode: 429, errorCode: "LEAK_SCAN_LIMIT", message: expect.stringMatching(/paused for today/) });
    expect(usageCounterService.tryIncrement).not.toHaveBeenCalled();
  });

  it("does not pause a paying user", async () => {
    isOverDailyBudget.mockResolvedValue(true);
    // The scan-slot counter is reached (and refuses here, ending the test).
    await expect(runLeakScan({ user: paidUser, marketType: "Forex", images: [image] }))
      .rejects.toMatchObject({ errorCode: "LEAK_SCAN_LIMIT", message: expect.not.stringMatching(/paused/) });
    expect(usageCounterService.tryIncrement).toHaveBeenCalled();
  });
});

describe("Free Trading DNA", () => {
  const trades = Array.from({ length: 10 }, (_, i) => ({
    _id: `t${i}`, pair: "EURUSD", type: "BUY", profit: i % 2 ? 25 : -20, status: "completed",
    tradeDate: new Date(Date.now() - i * 864e5), effectiveTradeDate: new Date(Date.now() - i * 864e5),
  }));
  beforeEach(() => analyticsSnapshotService.getSnapshot.mockResolvedValue({ trades, performance: {} }));

  it("saves the no-AI report over budget without calling Gemini or using a build", async () => {
    isOverDailyBudget.mockResolvedValue(true);
    await tradingDnaService.generateReport({ userId: freeUser._id, user: freeUser, level: "basic" });
    expect(generateTradingDna).not.toHaveBeenCalled();
    expect(usageCounterService.tryIncrement).not.toHaveBeenCalled();
    expect(repo.upsertReport).toHaveBeenCalledWith(expect.objectContaining({ aiModel: "fallback" }));
  });

  it("still builds with AI for a paying user on the basic level (Starter)", async () => {
    isOverDailyBudget.mockResolvedValue(true);
    usageCounterService.tryIncrement.mockResolvedValueOnce({ ok: true, count: 1 });
    generateTradingDna.mockResolvedValue({ model: "gemini-3.6-flash", promptVersion: "p", dna: {}, aiCalled: true });
    const starter = { ...paidUser, subscriptionPlan: "starter" };
    await tradingDnaService.generateReport({ userId: starter._id, user: starter, level: "basic" });
    expect(generateTradingDna).toHaveBeenCalled();
  });
});
