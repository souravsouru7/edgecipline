"use strict";

// Logging is never paywalled; the Free allowance is AI screenshot reads: 2 in
// each market for the life of the account. (The trade limit switch is off unless FREE_TRADE_LIMIT_ENFORCED=true.)
delete process.env.FREE_TRADE_LIMIT_ENFORCED;

jest.mock("../../models/Trade", () => ({ countDocuments: jest.fn(async () => 999), distinct: jest.fn(async () => []) }));
jest.mock("../../models/IndianTrade", () => ({ countDocuments: jest.fn(async () => 999), distinct: jest.fn(async () => []) }));
jest.mock("../../models/OCRJob", () => ({ OCRJob: { countDocuments: jest.fn(async () => 0) } }));
jest.mock("../../services/ocrJob.service", () => ({ cancelOcrJob: jest.fn(), createOcrJob: jest.fn(), getOcrJobStatus: jest.fn() }));
jest.mock("../../services/freeTierFunnelService", () => ({ recordBlocked: jest.fn().mockResolvedValue(undefined) }));
jest.mock("../../config/cloudinary", () => ({ uploader: { destroy: jest.fn() } }));
jest.mock("../../queues/ocrQueue", () => ({ ocrQueue: { add: jest.fn(), getJob: jest.fn(), getJobCounts: jest.fn() } }));
jest.mock("../../config/redis", () => ({ isRedisReady: jest.fn(() => true) }));
jest.mock("../../utils/logger", () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }));

const { OCRJob } = require("../../models/OCRJob");
const tradeQuotaService = require("../../services/tradeQuotaService");

const freeUser = { _id: "507f1f77bcf86cd799439012", role: "user", subscriptionStatus: "free", createdAt: new Date("2026-01-01") };

describe("logging is never paywalled", () => {
  it("a free user with many trades can still create more", async () => {
    await expect(tradeQuotaService.assertCanCreateTrades({ user: freeUser, market: "Forex", count: 5 }))
      .resolves.toMatchObject({ premium: true, limit: null });
    await expect(tradeQuotaService.getQuota({ user: freeUser, market: "Indian_Market" }))
      .resolves.toMatchObject({ exhausted: false, limit: null });
    await expect(tradeQuotaService.enforceFreeTradeSlots({ user: freeUser, market: "Forex", trades: [{ _id: "a" }] }))
      .resolves.toEqual({ ok: true });
  });
});

describe("free screenshot reads: 2 per market, lifetime", () => {
  const { appConfig } = require("../../config");
  const UsageCounter = require("../../models/UsageCounter");
  const usageCounter = require("../../services/usageCounterService");
  const Trade = require("../../models/Trade");
  const IndianTrade = require("../../models/IndianTrade");
  const quota = require("../../services/uploadQuotaService");

  // In-memory stand-in for the UsageCounter collection.
  let rows;
  beforeEach(() => {
    jest.restoreAllMocks();
    rows = new Map();
    const k = (user, key) => `${user}|${key}`;
    jest.spyOn(UsageCounter, "exists").mockImplementation(async ({ user, key }) => rows.has(k(user, key)));
    jest.spyOn(UsageCounter, "create").mockImplementation(async ({ user, key, count }) => {
      if (rows.has(k(user, key))) throw Object.assign(new Error("dup"), { code: 11000 });
      rows.set(k(user, key), count);
    });
    jest.spyOn(usageCounter, "tryIncrement").mockImplementation(async (user, key, limit) => {
      const now = rows.get(k(user, key)) || 0;
      if (now >= limit) return { ok: false, count: now };
      rows.set(k(user, key), now + 1);
      return { ok: true, count: now + 1 };
    });
    jest.spyOn(usageCounter, "decrement").mockImplementation(async (user, key) => {
      const now = rows.get(k(user, key)) || 0;
      if (now > 0) rows.set(k(user, key), now - 1);
    });
    jest.spyOn(usageCounter, "read").mockImplementation(async (user, keys) =>
      Object.fromEntries(keys.map((key) => [key, rows.get(k(user, key)) || 0])));
    Trade.distinct = jest.fn(async () => []);
    IndianTrade.distinct = jest.fn(async () => []);
  });

  it("ships at 2 per market", () => {
    expect(appConfig.ai.freeScreenshotReadsPerMarket).toBe(2);
  });

  it("allows 2 reads, refuses the 3rd with a calm 429 that points to typing it in", async () => {
    await expect(quota.reserveUpload(freeUser, undefined, "Indian_Market")).resolves.toMatchObject({ tier: "free" });
    await quota.reserveUpload(freeUser, undefined, "Indian_Market");
    await expect(quota.reserveUpload(freeUser, undefined, "Indian_Market")).rejects.toMatchObject({
      statusCode: 429,
      errorCode: "UPLOAD_DAILY_LIMIT",
      details: expect.objectContaining({ reason: "free_market", market: "Indian_Market", limit: 2 }),
      message: expect.stringMatching(/type trades in/),
    });
  });

  it("counts Forex and Indian separately", async () => {
    await quota.reserveUpload(freeUser, undefined, "Indian_Market");
    await quota.reserveUpload(freeUser, undefined, "Indian_Market");
    await expect(quota.reserveUpload(freeUser, undefined, "Forex")).resolves.toMatchObject({ tier: "free" });
    const forex = await quota.getUploadQuota(freeUser, undefined, "Forex");
    const indian = await quota.getUploadQuota(freeUser, undefined, "Indian_Market");
    expect(forex.free).toEqual({ market: "Forex", limit: 2, used: 1, remaining: 1 });
    expect(indian.free).toEqual({ market: "Indian_Market", limit: 2, used: 2, remaining: 0 });
  });

  it("a read given back (our failure, cancel, wrong photo) can be used again", async () => {
    const first = await quota.reserveUpload(freeUser, undefined, "Forex");
    await quota.reserveUpload(freeUser, undefined, "Forex");
    await quota.releaseReservation(freeUser._id, first);
    expect((await quota.getUploadQuota(freeUser, undefined, "Forex")).free.remaining).toBe(1);
    // Free reservations decrement once (dayKey only), never twice.
    expect(usageCounter.decrement).toHaveBeenCalledTimes(1);
  });

  it("starts existing users from their past screenshots, once", async () => {
    IndianTrade.distinct.mockResolvedValue(["job1", "job2", "job3"]);
    const q = await quota.getUploadQuota(freeUser, undefined, "Indian_Market");
    expect(q.free).toEqual({ market: "Indian_Market", limit: 2, used: 2, remaining: 0 });
    await expect(quota.reserveUpload(freeUser, undefined, "Indian_Market")).rejects.toMatchObject({ statusCode: 429 });
    expect(IndianTrade.distinct).toHaveBeenCalledTimes(1);
  });

  it("paid tiers keep their own caps (no Free counter)", async () => {
    const paid = { ...freeUser, subscriptionPlan: "pro_monthly", subscriptionTier: "pro", subscriptionStatus: "active", subscriptionExpiry: new Date(Date.now() + 864e5) };
    const q = await quota.getUploadQuota(paid, undefined, "Forex");
    expect(q.free).toBeUndefined();
  });
});
