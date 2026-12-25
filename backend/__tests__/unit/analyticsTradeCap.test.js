"use strict";

// Every capped analytics read must keep the trader's NEWEST trades and hand
// them on oldest first. The fake model below really sorts and limits, so a
// query that sorts oldest-first (or not at all) loses the recent trades here.

const express = require("express");
const request = require("supertest");

const CAP = 10000;
let mockRows = [];

const mockFind = () => {
  let rows = [...mockRows];
  const q = {
    select: () => q,
    lean: () => q,
    sort: (spec) => {
      const keys = Object.entries(spec);
      rows.sort((a, b) => {
        for (const [k, d] of keys) if (a[k] !== b[k]) return (a[k] < b[k] ? -1 : 1) * d;
        return 0;
      });
      return q;
    },
    limit: (n) => { rows = rows.slice(0, n); return q; },
    then: (ok, fail) => Promise.resolve(rows).then(ok, fail),
  };
  return q;
};
jest.mock("../../models/Trade", () => ({ find: jest.fn(() => mockFind()), aggregate: jest.fn(async () => [{}]) }));
jest.mock("../../models/IndianTrade", () => ({ find: jest.fn(() => mockFind()) }));
jest.mock("../../utils/logger", () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const { logger } = require("../../utils/logger");
const { logLegacyAnalytics } = require("../../middleware/legacyAnalytics");
const forex = require("../../controllers/analyticsController");
const indian = require("../../controllers/indianAnalyticsController");

const call = (handler) => new Promise((resolve, reject) => {
  handler({ query: {}, user: { _id: "u1" } }, { json: resolve, status() { return this; } }, reject);
});

// 500 old losing trades, then CAP recent winning ones. Stored shuffled-ish.
beforeAll(() => {
  const start = Date.UTC(2020, 0, 1);
  mockRows = Array.from({ length: CAP + 500 }, (_, i) => {
    const date = new Date(start + i * 3600 * 1000);
    const win = i >= 500;
    return {
      _id: i, profit: win ? 10 : -10, tradeDate: date, createdAt: date, effectiveTradeDate: date,
      entryPrice: 100, stopLoss: 90, takeProfit: 120, pair: "X", type: "BUY",
    };
  });
  mockRows = [...mockRows.filter((r) => r._id % 2), ...mockRows.filter((r) => !(r._id % 2))];
});

describe.each([["Forex", forex], ["Indian", indian]])("%s analytics past the cap", (_market, controller) => {
  test("advanced: only the newest trades count, latest first in the recent list", async () => {
    const body = await call(controller.getAdvancedAnalytics);
    expect(body.totalTrades).toBe(CAP);
    expect(body.maxLossStreak).toBe(0);
    expect(body.maxWinStreak).toBe(CAP);
    expect(new Date(body.recentTrades[0].createdAt)).toEqual(new Date(Date.UTC(2020, 0, 1) + (CAP + 499) * 3600 * 1000));
  });

  test("streaks and drawdown ignore the dropped old losses", async () => {
    const performance = await call(controller.getPerformanceMetrics);
    expect(performance.maxLossStreak).toBe(0);
    expect(performance.maxWinStreak).toBe(CAP);
    const drawdown = await call(controller.getDrawdownAnalysis);
    expect(Number(drawdown.maxDrawdown)).toBe(0);
  });

  test.each(["getRiskRewardAnalysis", "getTimeAnalysis", "getTradeQuality", "getAIInsights"])("%s runs without an error", async (name) => {
    expect(await call(controller[name])).toBeTruthy();
  });
});

describe("old endpoint log", () => {
  const app = express();
  app.use(logLegacyAnalytics("Forex"));
  app.get("/fail", (_req, res) => res.status(500).json({}));
  app.use((_req, res) => res.json({}));

  beforeEach(() => logger.info.mockClear());

  test("logs an old endpoint with its platform", async () => {
    await request(app).get("/drawdown").set("X-Client-Platform", "android");
    expect(logger.info).toHaveBeenCalledWith("LEGACY_ANALYTICS_HIT", { market: "Forex", path: "/drawdown", platform: "android" });
  });

  test.each(["/snapshot", "/ai-coach-feed", "/psychology-timeline", "/discipline", "/fail"])("stays quiet for %s", async (path) => {
    await request(app).get(path);
    expect(logger.info).not.toHaveBeenCalled();
  });
});
