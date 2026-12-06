jest.mock("../../config/redis", () => ({
  client: { get: jest.fn(), set: jest.fn(), del: jest.fn() },
  isRedisReady: jest.fn(() => false),
}));

jest.mock("../../models/Trade", () => {
  const exec = (docs) => ({
    sort: () => ({
      limit: () => ({ lean: () => Promise.resolve(docs) }),
    }),
  });
  return { find: jest.fn(() => exec([])) };
});

jest.mock("../../models/IndianTrade", () => {
  const exec = (docs) => ({
    sort: () => ({
      limit: () => ({ lean: () => Promise.resolve(docs) }),
    }),
  });
  return { find: jest.fn(() => exec([])) };
});

jest.mock("../../services/streak.service", () => ({
  getStreakSnapshot: jest.fn().mockResolvedValue({
    journal:   { current: 5, longest: 9, atRisk: false },
    checklist: { current: 3, longest: 7 },
    rule:      { current: 0, longest: 4, threshold: 70 },
    todayKey:  "2026-06-28",
    timezone:  "Asia/Kolkata",
  }),
}));

jest.mock("../../services/reflectionService", () => ({
  getRecentReflections: jest.fn().mockResolvedValue({
    items: [
      {
        day: "2026-06-27",
        followedPlan: "yes",
        mood: 4,
        confidence: 4,
        wouldRepeat: "yes",
        improvement: "wait for confirmation",
        skipped: false,
        context: { tradeCount: 2, grossPnL: 35.5 },
      },
    ],
  }),
}));

jest.mock("../../services/analyticsSnapshotService", () => ({
  getSnapshot: jest.fn().mockResolvedValue({
    performance: { totalTrades: 18, wins: 9, losses: 9, winRate: 50, netPnL: -42.1, avgSetupScore: 64 },
    psychology: {
      psychologyScore: 62,
      scoreBreakdown: { planAdherencePct: 70, calmTradingPct: 60, noRevengePct: 80 },
      topEmotionalTags: [{ tag: "fomo", count: 4 }],
    },
    tradingDNA: {
      sessionDNA: { best: { name: "London" } },
      emotionDNA: { mostExpensive: { name: "fomo" }, mostProfitable: { name: "calm" } },
    },
    psychologyCost: {
      psychologyCostScore: 58,
      topLeaks: [{ name: "FOMO entries", cost: -120 }],
    },
  }),
}));

jest.mock("../../repositories/weeklyReport.repository", () => ({
  findWeeklyReportsByUser: jest.fn().mockResolvedValue([{
    weekStart: new Date("2026-06-22"),
    weekEnd: new Date("2026-06-28"),
    aiFeedback: {
      summary: "Choppy week. FOMO drove the worst losses.",
      mistakes: [{ title: "FOMO entries", evidence: "4 losses tagged fomo" }],
      improvements: [{ title: "Stop after 2 losses" }],
      nextWeekChecklist: ["Trade only A+ setups"],
      psychologyFeedback: "Calm trading rate dropped",
      dataQualityScore: 72,
    },
  }]),
}));

jest.mock("../../utils/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const coachContextService = require("../../services/coachContextService");

describe("coachContextService.buildContext", () => {
  it("assembles all the user data streams the coach needs", async () => {
    const ctx = await coachContextService.buildContext({ userId: "user-1", market: "Forex" });
    expect(ctx.version).toBe(coachContextService.CONTEXT_VERSION);
    expect(ctx.market).toBe("Forex");
    expect(ctx.streak.journal.current).toBe(5);
    expect(ctx.analytics.winRate).toBe(50);
    expect(ctx.analytics.psychology.score).toBe(62);
    expect(ctx.analytics.psychologyCost.biggestLeak.name).toBe("FOMO entries");
    expect(ctx.reflections).toHaveLength(1);
    expect(ctx.reflections[0].followedPlan).toBe("yes");
    expect(ctx.latestWeeklyReport.summary).toMatch(/Choppy week/);
  });

  it("produces a digest with byte size and source hash", async () => {
    const ctx = await coachContextService.buildContext({ userId: "user-1", market: "Forex" });
    const digest = coachContextService.digest(ctx);
    expect(digest.contextVersion).toBe(coachContextService.CONTEXT_VERSION);
    expect(digest.bytes).toBeGreaterThan(0);
    expect(digest.sourceHash).toMatch(/^[a-f0-9]{40}$/);
  });
});

describe("coachContextService.toCompactContext", () => {
  function bigContext(tradeCount) {
    const trades = Array.from({ length: tradeCount }, (_, i) => ({
      pair: i % 2 ? "EURUSD" : "GBPJPY",
      type: i % 3 ? "BUY" : "SELL",
      profit: i % 3 ? 25.5 : -40,
      session: "London",
      strategy: "Breakout retest with a long strategy name",
      setupScore: 70,
      mood: 3,
      confidence: null,
      tags: ["fomo", "rushed"],
      mistake: i % 4 ? null : "FOMO",
      brokeRules: i % 5 ? [] : ["Wait for candle close"],
      wouldRetake: null,
      quality: "B",
      market: "Forex",
      date: new Date(Date.UTC(2026, 10, 1 + (i % 28))).toISOString(),
    }));
    return {
      version: "v2",
      generatedAt: new Date().toISOString(),
      market: "Forex",
      currency: "USD",
      currencySymbol: "$",
      streak: { journal: { current: 5, longest: 9 }, checklist: { current: 3 }, rule: { current: 0 } },
      analytics: {
        period: "weekly", totalTrades: 18, wins: 9, losses: 9, winRate: 50, netPnL: -42.1, avgSetupScore: null,
        psychology: { score: 62, planAdherencePct: 70 },
        tradingDNA: { bestSession: "London", bestStrategy: null },
        psychologyCost: { score: 40, biggestLeak: { name: "FOMO entries", cost: -120 } },
      },
      recentTrades: trades,
      topMistakes: [{ tag: "FOMO", count: 5 }, { tag: "Late", count: 3 }, { tag: "Size", count: 2 }, { tag: "Other", count: 1 }],
      topBrokenRules: [{ rule: "Wait for candle close", violations: 4 }],
      reflections: Array.from({ length: 7 }, (_, i) => ({
        day: `2026-11-0${i + 1}`, followedPlan: i % 2 ? "yes" : "no", mood: 3 + (i % 2), confidence: 4,
        wouldRepeat: "yes", improvement: "wait for confirmation", skipped: false, tradeCount: 2, pnl: 10,
      })),
      latestWeeklyReport: { summary: "Choppy week.", nextWeekChecklist: ["A", "B", "C", "D"], mistakes: [{ title: "x" }] },
    };
  }

  it("sends only the last 8 trades, the top 3 leaks and a roll-up of the rest", () => {
    const compact = coachContextService.toCompactContext(bigContext(20));
    expect(compact.recentTrades).toHaveLength(8);
    expect(compact.lastTrades.bySession.London).toEqual({ trades: 20, wins: 13, netPnL: 51.5 });
    expect(compact.lastTrades).toMatchObject({ count: 20, wins: 13, winRate: 65, netPnL: 51.5 });
    expect(compact.topLeaks.mistakes).toHaveLength(3);
    expect(compact.topLeaks.biggest.name).toBe("FOMO entries");
    expect(compact.reflections).toHaveLength(2);
    expect(compact.reflectionWeek).toEqual({ daysLogged: 7, followedPlanDays: 3, avgMood: 3.43 });
    expect(compact.weeklyReport.checklist).toEqual(["A", "B", "C"]);
    expect(compact.recentTrades[0].date).toBe("2026-11-01");
  });

  it("drops empty fields and the per-trade market when it matches the snapshot", () => {
    const compact = coachContextService.toCompactContext(bigContext(20));
    const json = JSON.stringify(compact);
    expect(json).not.toMatch(/null/);
    expect(json).not.toMatch(/generatedAt/);
    expect(compact.stats.avgSetupScore).toBeUndefined();
    expect(compact.recentTrades[0].market).toBeUndefined();
    expect(compact.recentTrades[0].confidence).toBeUndefined();
  });

  it("stays small however many trades were loaded", () => {
    const compact = coachContextService.toCompactContext(bigContext(500));
    expect(Buffer.byteLength(JSON.stringify(compact), "utf8")).toBeLessThan(3000);
  });

  it("copes with an empty snapshot", () => {
    expect(coachContextService.toCompactContext({ market: "Forex" })).toEqual({ market: "Forex" });
  });
});
