jest.mock("../../models/Trade", () => ({ countDocuments: jest.fn() }));
jest.mock("../../models/IndianTrade", () => ({ countDocuments: jest.fn() }));
jest.mock("../../utils/logger", () => ({ logger: { warn: jest.fn() } }));

const Trade = require("../../models/Trade");
const IndianTrade = require("../../models/IndianTrade");
const {
  disciplineBounded, isoWeekStart, planFollowedThisWeek, tradeFollowedPlan,
} = require("../../services/disciplineCount.service");

describe("discipline count for the reward sheet", () => {
  beforeEach(() => jest.clearAllMocks());

  it("weeks start on Monday 00:00 UTC", () => {
    expect(isoWeekStart(new Date("2026-12-02T15:00:00Z")).toISOString()).toBe("2026-11-30T00:00:00.000Z");
    expect(isoWeekStart(new Date("2026-12-06T23:00:00Z")).toISOString()).toBe("2026-11-30T00:00:00.000Z");
    expect(isoWeekStart(new Date("2026-11-30T00:00:00Z")).toISOString()).toBe("2026-11-30T00:00:00.000Z");
  });

  it("counts both markets: plan followed or 80%+ rules, this week, not deleted, never by outcome", async () => {
    Trade.countDocuments.mockResolvedValue(3);
    IndianTrade.countDocuments.mockResolvedValue(1);
    await expect(planFollowedThisWeek("u1", new Date("2026-12-02T10:00:00Z"))).resolves.toBe(4);
    const q = Trade.countDocuments.mock.calls[0][0];
    expect(q).toEqual({
      user: "u1",
      deletedAt: null,
      createdAt: { $gte: new Date("2026-11-30T00:00:00Z") },
      $or: [{ followedPlan: "yes" }, { setupScore: { $gte: 80 } }],
    });
    expect(JSON.stringify(q)).not.toMatch(/profit/);
  });

  it("whether this trade counts", () => {
    expect(tradeFollowedPlan({ followedPlan: "yes" })).toBe(true);
    expect(tradeFollowedPlan({ followedPlan: "no", setupScore: 80 })).toBe(true);
    expect(tradeFollowedPlan({ followedPlan: "no", setupScore: 60, profit: 900 })).toBe(false);
  });

  it("never fails the save: errors give null", async () => {
    Trade.countDocuments.mockRejectedValue(new Error("db down"));
    IndianTrade.countDocuments.mockResolvedValue(0);
    await expect(disciplineBounded({ user: { _id: "u1" }, trade: {} })).resolves.toBeNull();
  });

  it("returns the summary", async () => {
    Trade.countDocuments.mockResolvedValue(2);
    IndianTrade.countDocuments.mockResolvedValue(0);
    await expect(disciplineBounded({ user: { _id: "u1" }, trade: { followedPlan: "yes" } }))
      .resolves.toEqual({ followedPlan: true, planFollowedThisWeek: 2 });
  });
});
