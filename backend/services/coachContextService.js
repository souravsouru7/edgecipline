const crypto = require("crypto");
const Trade = require("../models/Trade");
const IndianTrade = require("../models/IndianTrade");
const streakService = require("./streak.service");
const reflectionService = require("./reflectionService");
const analyticsSnapshotService = require("./analyticsSnapshotService");
const weeklyReportRepository = require("../repositories/weeklyReport.repository");
const { client: redis, isRedisReady } = require("../config/redis");
const { logger } = require("../utils/logger");
const traderData = require("./coachTraderData");
const { getTradeCacheVersion } = require("../utils/cacheUtils");

// v3: adds the compact-mode summary and trade pool.
const CONTEXT_VERSION = "v3";
const CACHE_TTL_SECONDS = 5 * 60;
const RECENT_TRADE_LIMIT = 20;
const REFLECTION_LOOKBACK_DAYS = 7;
// Hard cap so even an unusually rich snapshot fits inside our model's prompt
// budget. The Gemini service rejects above 200 KB; we leave headroom for the
// system prompt + chat history.
const MAX_CONTEXT_BYTES = 60_000;

const TRADE_FIELDS = {
  pair: 1, type: 1, profit: 1, tradeDate: 1, createdAt: 1, effectiveTradeDate: 1,
  session: 1, strategy: 1, setupScore: 1, setupRules: 1, mood: 1, confidence: 1,
  emotionalTags: 1, mistakeTag: 1, lesson: 1, wouldRetake: 1, tradeQuality: 1,
  entryBasis: 1, marketType: 1,
};

const MARKETS = ["Forex", "Indian_Market"];

// The trade-data version is part of the key, so saving, editing or deleting a
// trade makes the next coach message rebuild its context instead of answering
// from a snapshot taken before that trade (old keys just expire by TTL).
function cacheKey(userId, market, tradeVersion = "0") {
  return `coach:ctx:${CONTEXT_VERSION}:${market || "Forex"}:${userId}:t${tradeVersion}`;
}

// A conversation can be opened before we know which book it is about (market
// "any"). Resolve that to a concrete market so the snapshot, the weekly
// report, and the trade list all describe the same thing: the conversation's
// own market first, then the trader's stored preference, then whichever
// collection actually holds their trades.
async function resolveMarket({ market, user, userId } = {}) {
  const raw = String(market || "").trim();
  if (raw === "Indian_Market" || raw.toLowerCase() === "indian") return "Indian_Market";
  if (raw === "Forex") return "Forex";

  if (user?.preferredMarket && MARKETS.includes(user.preferredMarket)) return user.preferredMarket;

  const owner = userId || user?._id || user;
  if (!owner) return "Forex";

  const [forexCount, indianCount] = await Promise.all([
    Trade.countDocuments({
      user: owner,
      deletedAt: null,
      "parsedData.multiTradeGhost": { $ne: true },
    }).catch(() => 0),
    IndianTrade.countDocuments({ user: owner, deletedAt: null }).catch(() => 0),
  ]);
  return indianCount > forexCount ? "Indian_Market" : "Forex";
}

function shortTrade(trade) {
  return {
    pair: trade.pair || null,
    type: trade.type || null,
    profit: Number.isFinite(trade.profit) ? Number(trade.profit) : null,
    session: trade.session || null,
    strategy: trade.strategy || null,
    setupScore: trade.setupScore ?? null,
    mood: trade.mood ?? null,
    confidence: trade.confidence || null,
    tags: Array.isArray(trade.emotionalTags) ? trade.emotionalTags.slice(0, 5) : [],
    mistake: trade.mistakeTag || null,
    // Rules the trader broke on this trade. The AI Coach Feed anchors whole
    // insights on a single broken rule, so without these the coach can only
    // answer "I don't see that in your last 20 trades".
    brokeRules: Array.isArray(trade.setupRules)
      ? trade.setupRules.filter((rule) => rule && rule.followed === false)
          .map((rule) => rule.label)
          .filter(Boolean)
          .slice(0, 8)
      : [],
    wouldRetake: trade.wouldRetake || null,
    quality: trade.tradeQuality || null,
    market: trade.sourceMarket || trade.marketType || "Forex",
    date: trade.tradeDate || trade.effectiveTradeDate || trade.createdAt || null,
  };
}

function shortReflection(reflection) {
  return {
    day:          reflection.day,
    followedPlan: reflection.followedPlan || null,
    mood:         reflection.mood ?? null,
    confidence:   reflection.confidence ?? null,
    wouldRepeat:  reflection.wouldRepeat || null,
    improvement:  reflection.improvement || null,
    skipped:      Boolean(reflection.skipped),
    tradeCount:   reflection.context?.tradeCount ?? 0,
    pnl:          reflection.context?.grossPnL ?? 0,
  };
}

function shortWeeklyReport(report) {
  if (!report) return null;
  const ai = report.aiFeedback || {};
  return {
    weekStart: report.weekStart,
    weekEnd: report.weekEnd,
    summary: ai.summary || null,
    mistakes: Array.isArray(ai.mistakes) ? ai.mistakes.slice(0, 4) : [],
    improvements: Array.isArray(ai.improvements) ? ai.improvements.slice(0, 4) : [],
    nextWeekChecklist: Array.isArray(ai.nextWeekChecklist) ? ai.nextWeekChecklist.slice(0, 5) : [],
    psychologyFeedback: ai.psychologyFeedback || null,
    dataQualityScore: ai.dataQualityScore ?? null,
  };
}

function shortAnalyticsSnapshot(snapshot) {
  if (!snapshot) return null;
  const perf = snapshot.performance || snapshot.basicStats || {};
  const psych = snapshot.psychology || {};
  const dna = snapshot.tradingDNA || {};
  return {
    period:      snapshot.period || "weekly",
    totalTrades: perf.totalTrades ?? 0,
    wins:        perf.wins ?? perf.winningTrades ?? 0,
    losses:      perf.losses ?? perf.losingTrades ?? 0,
    winRate:     perf.winRate ?? 0,
    netPnL:      perf.netPnL ?? 0,
    avgSetupScore: perf.avgSetupScore ?? null,
    psychology: {
      score: psych.psychologyScore ?? null,
      planAdherencePct: psych.scoreBreakdown?.planAdherencePct ?? null,
      calmTradingPct:   psych.scoreBreakdown?.calmTradingPct ?? null,
      noRevengePct:     psych.scoreBreakdown?.noRevengePct ?? null,
      topEmotionalTags: Array.isArray(psych.topEmotionalTags) ? psych.topEmotionalTags.slice(0, 3) : [],
    },
    tradingDNA: {
      bestSession:    dna.sessionDNA?.best?.name || null,
      bestStrategy:   dna.strategyDNA?.best?.name || null,
      mostExpensiveEmotion: dna.emotionDNA?.mostExpensive?.name || null,
      mostProfitableEmotion: dna.emotionDNA?.mostProfitable?.name || null,
      identity:       dna.dnaSummary?.tradingIdentity || null,
    },
    psychologyCost: snapshot.psychologyCost
      ? {
          score: snapshot.psychologyCost.psychologyCostScore ?? null,
          biggestLeak: snapshot.psychologyCost.topLeaks?.[0]
            ? {
                name: snapshot.psychologyCost.topLeaks[0].name,
                cost: snapshot.psychologyCost.topLeaks[0].cost,
              }
            : null,
        }
      : null,
  };
}

function summariseMistakes(trades) {
  const tally = new Map();   // normalizedKey -> count
  const labels = new Map();  // normalizedKey -> display label (first-seen casing)
  for (const trade of trades) {
    if (!trade.mistakeTag) continue;
    const trimmed = String(trade.mistakeTag).trim();
    if (!trimmed) continue;
    // Case-fold so "FOMO" and "fomo" tally as the same mistake.
    const key = trimmed.toLowerCase();
    if (!labels.has(key)) labels.set(key, trimmed);
    tally.set(key, (tally.get(key) || 0) + 1);
  }
  return Array.from(tally.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([key, count]) => ({ tag: labels.get(key), count }));
}

function tradeTime(trade) {
  const value = trade.effectiveTradeDate || trade.tradeDate || trade.createdAt;
  const time = value ? new Date(value).getTime() : 0;
  return Number.isNaN(time) ? 0 : time;
}

// Only the requested market's trades belong in the context: handing an Indian
// options trader a list of Forex fills makes the coach answer "I don't see
// that in your last 20 trades". The source collection is also the only
// reliable market label — IndianTrade documents carry no `marketType` field —
// so tag each row as it is loaded.
function summariseBrokenRules(trades) {
  const tally = new Map();  // normalizedKey -> count
  const labels = new Map(); // normalizedKey -> display label (first-seen casing)
  for (const trade of trades) {
    if (!Array.isArray(trade.setupRules)) continue;
    for (const rule of trade.setupRules) {
      if (!rule || rule.followed !== false) continue;
      const trimmed = String(rule.label || "").trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (!labels.has(key)) labels.set(key, trimmed);
      tally.set(key, (tally.get(key) || 0) + 1);
    }
  }
  return Array.from(tally.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([key, count]) => ({ rule: labels.get(key), violations: count }));
}

async function loadTrades(userId, limit, market = "Forex") {
  const baseQuery = {
    user: userId,
    deletedAt: null,
  };
  const [forex, indian] = await Promise.all([
    market === "Indian_Market"
      ? []
      : Trade.find(
          { ...baseQuery, "parsedData.multiTradeGhost": { $ne: true } },
          TRADE_FIELDS
        ).sort({ effectiveTradeDate: -1, _id: -1 }).limit(limit).lean(),
    market === "Forex"
      ? []
      : IndianTrade.find(baseQuery, TRADE_FIELDS)
          .sort({ effectiveTradeDate: -1, _id: -1 })
          .limit(limit)
          .lean(),
  ]);
  // Merge by trade date desc, then trim to limit.
  return [
    ...forex.map((trade) => ({ ...trade, sourceMarket: "Forex" })),
    ...indian.map((trade) => ({ ...trade, sourceMarket: "Indian_Market" })),
  ]
    .sort((a, b) => tradeTime(b) - tradeTime(a))
    .slice(0, limit);
}

async function buildContext({ userId, market = "Forex" } = {}) {
  const [pool, streakSnap, reflectionWindow, latestReports, analyticsSnap] = await Promise.all([
    // The compact coach picks trades to fit each question, so it needs more
    // than the last 20. Stored small (coachTraderData.poolTrade).
    loadTrades(userId, traderData.POOL_SIZE, market),
    streakService.getStreakSnapshot(userId).catch(() => null),
    reflectionService.getRecentReflections(userId, REFLECTION_LOOKBACK_DAYS).catch(() => ({ items: [] })),
    weeklyReportRepository.findWeeklyReportsByUser(userId, market, 1).catch(() => []),
    analyticsSnapshotService
      .getSnapshot({ userId, market, period: "weekly" })
      .catch(() => null),
  ]);
  const trades = pool.slice(0, RECENT_TRADE_LIMIT);
  const tradePool = pool.map(traderData.poolTrade);

  const context = {
    version: CONTEXT_VERSION,
    generatedAt: new Date().toISOString(),
    market,
    // Every figure in this context is denominated here. Without it the model
    // quotes Indian rupee P&L with a dollar sign.
    currency: market === "Indian_Market" ? "INR" : "USD",
    currencySymbol: market === "Indian_Market" ? "₹" : "$",
    streak: streakSnap
      ? {
          journal: streakSnap.journal,
          checklist: streakSnap.checklist,
          rule: streakSnap.rule,
          today: streakSnap.todayKey,
          timezone: streakSnap.timezone,
        }
      : null,
    analytics: shortAnalyticsSnapshot(analyticsSnap),
    recentTrades: trades.map(shortTrade),
    topMistakes: summariseMistakes(trades),
    topBrokenRules: summariseBrokenRules(trades),
    reflections: (reflectionWindow.items || []).slice(0, REFLECTION_LOOKBACK_DAYS).map(shortReflection),
    latestWeeklyReport: shortWeeklyReport(latestReports?.[0] || null),
    // Compact mode only: summary of ALL trades + the trade pool.
    summary: analyticsSnap
      ? traderData.summaryFromSnapshot(analyticsSnap, tradePool)
      : traderData.summaryFromTrades(shortAnalyticsSnapshot(analyticsSnap) || {}, tradePool),
    tradePool,
  };

  return context;
}

// The context as the old (COACH_CONTEXT_MODE=full) prompt sent it: without
// the compact-mode summary and trade pool.
function fullView(context = {}) {
  const { summary: _s, tradePool: _p, ...rest } = context;
  return rest;
}

function digest(context) {
  const json = JSON.stringify(context);
  return {
    sourceHash: crypto.createHash("sha1").update(json).digest("hex"),
    bytes: Buffer.byteLength(json, "utf8"),
    tradeCount: context.recentTrades?.length || 0,
    reflectionDays: context.reflections?.length || 0,
    hasWeeklyReport: Boolean(context.latestWeeklyReport),
    contextVersion: context.version,
    // Recorded per message: "which book was the coach reading?" is the exact
    // question that was unanswerable when Indian threads were served Forex.
    market: context.market || "",
  };
}

function trimIfTooLarge(context) {
  // Measures what the full-mode prompt sends; the trade pool is never sent.
  const size = () => Buffer.byteLength(JSON.stringify(fullView(context)), "utf8");
  if (size() <= MAX_CONTEXT_BYTES) return context;
  // Drop the noisiest things first: tail-end trades, then older reflections.
  while (context.recentTrades.length > 6 && size() > MAX_CONTEXT_BYTES) {
    context.recentTrades.pop();
  }
  while (
    context.reflections.length > 3 &&
    size() > MAX_CONTEXT_BYTES
  ) {
    context.reflections.pop();
  }
  return context;
}

const COMPACT_REFLECTIONS = 2;

// Compact mode (COACH_CONTEXT_MODE=compact): the prompt parts.
//   contextText: summary of ALL trades + streaks, reflections and the latest
//                weekly report, as short lines. Same for every question until
//                the data changes, so it sits before the thread.
//   tradesText:  up to 10 trades picked for THIS question (else the last 5),
//                as one-line rows. Changes per question, so it goes last.
function compactPromptParts(context = {}, question = "", { now = new Date() } = {}) {
  const symbol = context.currencySymbol || "$";
  const lines = [
    `Market: ${context.market || "Forex"}. Money is in ${context.currency || "USD"} (${symbol}).`,
    traderData.renderSummary(context.summary, { symbol, streak: context.streak }),
  ];
  const reflections = Array.isArray(context.reflections) ? context.reflections : [];
  if (reflections.length) {
    const logged = reflections.filter((r) => !r.skipped).length;
    const followed = reflections.filter((r) => r.followedPlan === "yes").length;
    const moods = reflections.map((r) => r.mood).filter((m) => Number.isFinite(m));
    const avgMood = moods.length ? Math.round((moods.reduce((s, m) => s + m, 0) / moods.length) * 100) / 100 : null;
    lines.push(`Reflections, last 7 days: ${logged} written, plan followed on ${followed}${avgMood !== null ? `, average mood ${avgMood}/5` : ""}.`);
    for (const r of reflections.slice(0, COMPACT_REFLECTIONS)) {
      lines.push(`- ${r.day}: followed plan ${r.followedPlan || "?"}, mood ${r.mood ?? "?"}${r.improvement ? `, to improve: ${String(r.improvement).slice(0, 160)}` : ""}`);
    }
  }
  // Only a recent report: an old one reads as "this week" to the model.
  const report = context.latestWeeklyReport;
  const reportAgeDays = report?.weekEnd ? (now - new Date(report.weekEnd)) / 864e5 : 0;
  if ((report?.summary || report?.nextWeekChecklist?.length) && reportAgeDays <= 14) {
    const summary = String(report.summary || "").replace(/\s+/g, " ").slice(0, 400);
    const checklist = (report.nextWeekChecklist || []).slice(0, 3).join("; ");
    lines.push(`Latest weekly report${report.weekStart ? ` (week of ${String(report.weekStart).slice(0, 10)})` : ""}: ${summary}${checklist ? ` Checklist: ${checklist}.` : ""}`);
  }
  const selection = traderData.selectTrades(context.tradePool || [], question, { now });
  return {
    contextText: lines.filter(Boolean).join("\n"),
    tradesText: traderData.renderTrades(selection, { symbol }),
    selection,
  };
}

async function getContext({ userId, market = "Forex", forceRefresh = false } = {}) {
  if (!userId) throw new Error("getContext requires userId");

  const key = isRedisReady() ? cacheKey(userId, market, await getTradeCacheVersion(userId)) : null;

  if (!forceRefresh && key) {
    try {
      const cached = await redis.get(key);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed.version === CONTEXT_VERSION && parsed.market === market) {
          return { context: parsed, digest: digest(parsed), cached: true };
        }
      }
    } catch (error) {
      logger.warn("COACH_CTX_REDIS_READ_FAILED", { userId: String(userId), error: error?.message });
    }
  }

  const fresh = trimIfTooLarge(await buildContext({ userId, market }));

  if (key && isRedisReady()) {
    try {
      await redis.set(key, JSON.stringify(fresh), "EX", CACHE_TTL_SECONDS);
    } catch {
      // Best-effort cache write.
    }
  }

  return { context: fresh, digest: digest(fresh), cached: false };
}

// Context is cached per market, so an unqualified invalidate has to clear
// every market's entry — otherwise switching books serves a stale snapshot.
async function invalidate(userId, market) {
  if (!isRedisReady()) return;
  const markets = market ? [market] : MARKETS;
  try {
    const tradeVersion = await getTradeCacheVersion(userId);
    await Promise.all(markets.map((m) => redis.del(cacheKey(userId, m, tradeVersion))));
  } catch {
    // Best-effort invalidate; next read will rebuild.
  }
}

module.exports = {
  CONTEXT_VERSION,
  MARKETS,
  MAX_CONTEXT_BYTES,
  buildContext,
  digest,
  getContext,
  invalidate,
  resolveMarket,
  compactPromptParts,
  fullView,
  trimIfTooLarge,
  // Exported for testing
  summariseBrokenRules,
  summariseMistakes,
};
