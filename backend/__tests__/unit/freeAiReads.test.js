"use strict";

// Logging is never paywalled; the Free allowance is AI screenshot reads per
// month. (The trade limit switch is off unless FREE_TRADE_LIMIT_ENFORCED=true.)
delete process.env.FREE_TRADE_LIMIT_ENFORCED;

jest.mock("../../models/Trade", () => ({ countDocuments: jest.fn(async () => 999) }));
jest.mock("../../models/IndianTrade", () => ({ countDocuments: jest.fn(async () => 999) }));
jest.mock("../../models/OCRJob", () => ({ OCRJob: { countDocuments: jest.fn(async () => 0) } }));
jest.mock("../../services/ocrJob.service", () => ({ cancelOcrJob: jest.fn(), createOcrJob: jest.fn(), getOcrJobStatus: jest.fn() }));
jest.mock("../../services/freeTierFunnelService", () => ({ recordBlocked: jest.fn().mockResolvedValue(undefined) }));
jest.mock("../../config/cloudinary", () => ({ uploader: { destroy: jest.fn() } }));
jest.mock("../../queues/ocrQueue", () => ({ ocrQueue: { add: jest.fn(), getJob: jest.fn(), getJobCounts: jest.fn() } }));
jest.mock("../../config/redis", () => ({ isRedisReady: jest.fn(() => true) }));
jest.mock("../../utils/logger", () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }));

const { OCRJob } = require("../../models/OCRJob");
const tradeQuotaService = require("../../services/tradeQuotaService");
const { assertFreeMonthlyReads } = require("../../services/upload.service");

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

describe("free AI screenshot reads per month", () => {
  beforeEach(() => jest.clearAllMocks());

  it("counts this calendar month's reads (not system failures)", async () => {
    OCRJob.countDocuments.mockResolvedValueOnce(3);
    await expect(assertFreeMonthlyReads(freeUser, new Date("2026-12-15T10:00:00Z"))).resolves.toEqual({ limit: 10, used: 3, remaining: 7 });
    expect(OCRJob.countDocuments).toHaveBeenCalledWith({
      user: freeUser._id,
      createdAt: { $gte: new Date("2026-12-01T00:00:00.000Z") },
      failureKind: { $ne: "system" },
    });
  });

  it("refuses the 11th read with a calm 429 that points to typing it in", async () => {
    OCRJob.countDocuments.mockResolvedValueOnce(10);
    await expect(assertFreeMonthlyReads(freeUser)).rejects.toMatchObject({
      statusCode: 429,
      errorCode: "UPLOAD_DAILY_LIMIT",
      message: expect.stringMatching(/typing them in/),
    });
  });
});
