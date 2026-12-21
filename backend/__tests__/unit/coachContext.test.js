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

describe("coachContextService.compactPromptParts", () => {
  const traderData = require("../../services/coachTraderData");
  const NOW = new Date("2026-12-06T12:00:00Z");

  function context(tradeCount) {
    const raw = Array.from({ length: tradeCount }, (_, i) => ({
      pair: ["EURUSD.x", "GBPJPY", "XAUUSD.x"][i % 3],
      type: i % 2 ? "BUY" : "SELL",
      profit: i % 3 === 2 ? -40 : 25.5,
      session: i % 2 ? "London" : "Asia",
      strategy: i % 4 ? "Breakout" : "Pullback",
      setupScore: 70,
      mood: 3,
      emotionalTags: i % 5 === 0 ? ["Frustrated"] : ["Calm"],
      mistakeTag: i % 6 === 0 ? "Chased entry" : "",
      setupRules: i % 7 === 0 ? [{ label: "Wait for candle close", followed: false }] : [],
      tradeQuality: "B",
      effectiveTradeDate: new Date(Date.UTC(2026, 11, 5) - i * 864e5).toISOString(),
    }));
    const tradePool = raw.map(traderData.poolTrade);
    return {
      market: "Forex", currency: "USD", currencySymbol: "$",
      streak: { journal: { current: 5 }, checklist: { current: 3 }, rule: { current: 0 } },
      reflections: [{ day: "2026-12-05", followedPlan: "yes", mood: 4, improvement: "wait" }],
      latestWeeklyReport: { weekEnd: "2026-12-01", summary: "Choppy week.", nextWeekChecklist: ["A", "B", "C", "D"] },
      summary: traderData.summaryFromTrades({ totalTrades: tradeCount, winRate: 66.7, netPnL: 100 }, tradePool),
      tradePool,
    };
  }

  it("sends the summary of all trades as plain lines, not JSON", () => {
    const { contextText } = coachContextService.compactPromptParts(context(30), "hi", { now: NOW });
    expect(contextText).toMatch(/^Market: Forex\. Money is in USD \(\$\)\./);
    expect(contextText).toMatch(/All trades: 30 trades, win rate 66\.7%/);
    expect(contextText).toMatch(/Setup: best/);
    expect(contextText).toMatch(/Streaks: .*journal streak 5 days/);
    expect(contextText).toMatch(/Checklist: A; B; C\./);
    expect(contextText).not.toMatch(/[{}]/);
  });

  it("sends the last 5 trades for a general question", () => {
    const { selection, tradesText } = coachContextService.compactPromptParts(context(30), "How am I doing?", { now: NOW });
    expect(selection.trades).toHaveLength(5);
    expect(tradesText.split("\n")[1]).toBe(traderData.TRADE_HEADER);
    expect(tradesText.split("\n")[2]).toMatch(/^2026-12-05 \| EURUSD\.x SELL \| \+\$25\.50 \| Asia \| Pullback/);
  });

  it("picks up to 10 trades matching an instrument, emotion or date in the question", () => {
    const ctx = context(60);
    const gold = coachContextService.compactPromptParts(ctx, "Why do I lose on gold?", { now: NOW }).selection;
    expect(gold.trades.length).toBeLessThanOrEqual(10);
    expect(gold.trades.every((t) => t.p === "XAUUSD.x" && t.pl < 0)).toBe(true);
    const frustrated = coachContextService.compactPromptParts(ctx, "How do I trade when frustrated?", { now: NOW }).selection;
    expect(frustrated.trades.every((t) => t.t.includes("Frustrated"))).toBe(true);
    const yesterday = coachContextService.compactPromptParts(ctx, "What went wrong yesterday?", { now: NOW }).selection;
    expect(yesterday.trades.map((t) => t.d)).toEqual(["2026-12-05"]);
  });

  it("leaves comparisons to the summary", () => {
    const { selection } = coachContextService.compactPromptParts(context(30), "Is London better than Asia for me?", { now: NOW });
    expect(selection.matched).toBe(false);
    expect(selection.trades).toHaveLength(5);
  });

  it("drops a weekly report older than two weeks", () => {
    const ctx = context(10);
    ctx.latestWeeklyReport.weekEnd = "2026-08-02";
    expect(coachContextService.compactPromptParts(ctx, "hi", { now: NOW }).contextText).not.toMatch(/weekly report/);
  });

  it("stays small however many trades are in the pool", () => {
    const { contextText, tradesText } = coachContextService.compactPromptParts(context(300), "Why do I lose on gold?", { now: NOW });
    expect(Buffer.byteLength(contextText + tradesText, "utf8")).toBeLessThan(4500);
  });
});

describe("coachContextService.getContext cache", () => {
  const redisMock = require("../../config/redis");

  afterEach(() => {
    redisMock.isRedisReady.mockReturnValue(false);
    redisMock.client.get.mockReset();
    redisMock.client.set.mockReset();
  });

  it("rebuilds the context after a trade is saved (trade version changes)", async () => {
    redisMock.isRedisReady.mockReturnValue(true);
    let tradeVersion = "1";
    const cachedCtx = JSON.stringify({ version: coachContextService.CONTEXT_VERSION, market: "Forex", stale: true });
    redisMock.client.get.mockImplementation(async (key) => {
      if (key.startsWith("trade_version:")) return tradeVersion;
      return key.endsWith(":user-1:t1") ? cachedCtx : null;
    });

    const before = await coachContextService.getContext({ userId: "user-1", market: "Forex" });
    expect(before.cached).toBe(true);

    tradeVersion = "2"; // a trade was saved
    const after = await coachContextService.getContext({ userId: "user-1", market: "Forex" });
    expect(after.cached).toBe(false);
    expect(after.context.stale).toBeUndefined();
    expect(redisMock.client.set).toHaveBeenCalledWith(expect.stringMatching(/:user-1:t2$/), expect.any(String), "EX", expect.any(Number));
  });
});
