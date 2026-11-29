'use strict';

// Elite Monthly Review against a real MongoDB (Phase 3, T12). Only the Gemini
// SDK, the trade-cache version and the API key are mocked.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../config', () => {
  const actual = jest.requireActual('../../config');
  return { ...actual, appConfig: { ...actual.appConfig, ai: { ...actual.appConfig.ai, geminiApiKey: 'test-key' } } };
});
jest.mock('../../utils/aiUsage', () => ({ recordAiUsage: jest.fn(), isOverDailyBudget: jest.fn().mockResolvedValue(false) }));

const mockVersion = { value: '1' };
jest.mock('../../utils/cacheUtils', () => ({ getTradeCacheVersion: jest.fn(async () => mockVersion.value) }));

const mockAi = { mode: 'ok', delayMs: 0, calls: [] };
jest.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: jest.fn(() => ({
    getGenerativeModel: ({ model }) => ({
      generateContent: async (req) => {
        mockAi.calls.push({ model, req });
        if (mockAi.delayMs) await new Promise((r) => setTimeout(r, mockAi.delayMs));
        if (mockAi.mode === 'throw') throw new Error('503 Service Unavailable');
        if (mockAi.mode === 'junk') return { response: { text: () => 'not json at all' } };
        return { response: { text: () => JSON.stringify({
          headline: 'A disciplined month with a cost problem.',
          narrative: 'Net P&L improved. Costs took a large share of gross.',
          wins: ['Stops honoured on 100% of evaluated losses.'],
          focusAreas: [{ title: 'Cut cost drag', evidence: 'Costs took 25% of gross P&L.', action: 'Trade fewer, larger setups.' }],
          nextMonthPlan: ['Keep stops on every trade', 'Review costs weekly', 'Reflect every trading day'],
        }) } };
      },
    }),
  })),
}));

const mongoose = require('mongoose');
const Trade = require('../../models/Trade');
const IndianTrade = require('../../models/IndianTrade');
const MonthlyReview = require('../../models/MonthlyReview');
const DailyReflection = require('../../models/DailyReflection');
const MissionAssignment = require('../../models/MissionAssignment');
const UsageCounter = require('../../models/UsageCounter');
const controller = require('../../controllers/monthlyReviewController');
const { MAX_AI_ATTEMPTS_PER_DAY } = require('../../services/monthlyReviewService');

const DAY = 86400000;
const future = () => new Date(Date.now() + 10 * DAY);
const created = [];
const tierUser = (tier, _id = new mongoose.Types.ObjectId()) => (created.push(_id), {
  _id,
  ...(tier === 'free' ? {} : {
    subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future(),
    entitlements: [{ source: 'razorpay', tier, startsAt: new Date(Date.now() - DAY), expiresAt: future() }],
  }),
});

// Reviewed month: the previous complete month relative to today.
const now = new Date();
const MONTH = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
const CURRENT = now.toISOString().slice(0, 7);
const [Y, M] = MONTH.split('-').map(Number);
const inMonth = (day, hour = 10) => new Date(Date.UTC(Y, M - 1, day, hour));
const monthEnd = new Date(Date.UTC(Y, M, 1) - 1000); // last second of the month
const nextMonthStart = new Date(Date.UTC(Y, M, 1));
const prevMonth = (day) => new Date(Date.UTC(Y, M - 2, day, 10));

function fx(user, overrides = {}) {
  return {
    user: user._id, marketType: 'Forex', deletedAt: null, status: 'completed', type: 'BUY', pair: 'EURUSD',
    entryPrice: 1.1, stopLoss: 1.095, takeProfit: 1.11, exitPrice: 1.11, profit: 98, commission: -2, swap: 0,
    strategy: 'Breakout', session: 'London', tradeQuality: 'Great', emotionalTags: ['Calm'],
    effectiveTradeDate: inMonth(5), tradeDate: inMonth(5), createdAt: inMonth(5),
    ...overrides,
  };
}

async function seedMonth(user) {
  await Trade.collection.insertMany([
    fx(user, { effectiveTradeDate: inMonth(1, 0) }),
    fx(user, { profit: -52, exitPrice: 1.095, emotionalTags: ['FOMO'], tradeQuality: 'Poor', effectiveTradeDate: inMonth(10) }),
    fx(user, { profit: 48, exitPrice: 1.105, effectiveTradeDate: inMonth(15) }),
    fx(user, { profit: -102, exitPrice: 1.09, emotionalTags: ['FOMO'], strategy: 'Reversal', effectiveTradeDate: monthEnd }),
    // Boundaries: next month's first second and the previous month are excluded.
    fx(user, { profit: 5000, effectiveTradeDate: nextMonthStart }),
    fx(user, { profit: -10, effectiveTradeDate: prevMonth(20) }),
  ]);
}

function respond() {
  let resolve;
  const done = new Promise((r) => { resolve = r; });
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { resolve({ status: this.statusCode, body }); },
  };
  return { res, done, fail: (error) => resolve({ status: error.statusCode, error }) };
}

async function post(user, body = {}) {
  const { res, done, fail } = respond();
  controller.generateMonthlyReview({ user, body, query: {} }, res, fail);
  return done;
}

async function get(user, query = {}) {
  const { res, done, fail } = respond();
  controller.getMonthlyReview({ user, query }, res, fail);
  return done;
}

const cleanup = () => Promise.all([
  Trade.collection.deleteMany({ user: { $in: created } }),
  IndianTrade.collection.deleteMany({ user: { $in: created } }),
  MonthlyReview.deleteMany({ user: { $in: created } }),
  DailyReflection.deleteMany({ user: { $in: created } }),
  MissionAssignment.collection.deleteMany({ user: { $in: created } }),
  UsageCounter.deleteMany({ user: { $in: created } }),
]);

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
  await Promise.all([MonthlyReview.syncIndexes(), UsageCounter.syncIndexes()]);
});
beforeEach(async () => {
  await cleanup();
  Object.assign(mockAi, { mode: 'ok', delayMs: 0, calls: [] });
  mockVersion.value = '1';
});
afterAll(async () => {
  await cleanup();
  await mongoose.disconnect();
});

describe('access', () => {
  test.each(['free', 'starter', 'pro'])('%s cannot generate (403 TIER_REQUIRED, requiredTier elite)', async (tier) => {
    const { status, error } = await post(tierUser(tier), { month: MONTH });
    expect(status).toBe(403);
    expect(error.errorCode).toBe('TIER_REQUIRED');
    expect(error.details).toEqual(expect.objectContaining({ feature: 'monthlyReview', requiredTier: 'elite' }));
    expect(mockAi.calls).toHaveLength(0);
  });

  test('a missing month: non-Elite gets 403, Elite gets 404 MONTHLY_REVIEW_NOT_FOUND', async () => {
    expect((await get(tierUser('pro'), { month: MONTH })).error.errorCode).toBe('TIER_REQUIRED');
    expect((await get(tierUser('elite'), { month: MONTH })).error.errorCode).toBe('MONTHLY_REVIEW_NOT_FOUND');
  });
});

describe('Elite generation', () => {
  test('builds the deterministic snapshot and one AI summary; stores period, tier and versions', async () => {
    const user = tierUser('elite');
    await seedMonth(user);
    await DailyReflection.insertMany([
      { user: user._id, day: `${MONTH}-02`, followedPlan: 'yes', mood: 4 },
      { user: user._id, day: `${MONTH}-03`, followedPlan: 'no', mood: 2 },
      { user: user._id, day: `${MONTH}-04`, skipped: true },
    ]);
    await MissionAssignment.collection.insertOne({ user: user._id, status: 'completed', completedAt: inMonth(20), missionSnapshot: { name: 'Stop Loss on Every Trade' } });

    const { status, body } = await post(user, { month: MONTH, marketType: 'Forex' });
    expect(status).toBe(201);
    expect(body).toEqual(expect.objectContaining({
      month: MONTH, marketType: 'Forex', summarySource: 'ai', tier: 'elite', reportVersion: 1, promptVersion: 'monthly-v1', dataVersion: '1', stale: false,
    }));
    expect(new Date(body.periodStart).toISOString()).toBe(new Date(Date.UTC(Y, M - 1, 1)).toISOString());
    expect(new Date(body.periodEnd).toISOString()).toBe(nextMonthStart.toISOString());

    const s = body.snapshot;
    // Boundary: day 1 00:00 and the month's last second are in; next month's first second and last month are out.
    expect(s.sample.trades).toBe(4);
    expect(s.performance).toEqual(expect.objectContaining({ trades: 4, wins: 2, losses: 2, winRate: 50, netPnL: -8, fees: 8 }));
    expect(s.vsPreviousMonth).toEqual(expect.objectContaining({ trades: 1, netPnL: -10, deltas: expect.objectContaining({ trades: 3, netPnL: 2 }) }));
    expect(s.execution.stopLoss).toEqual(expect.objectContaining({ evaluatedLosses: 2, respected: 1, respectedRate: 50 }));
    expect(s.execution.riskReward.avgPlannedRR).toBe(2);
    expect(s.psychology.topLeaks[0]).toEqual(expect.objectContaining({ name: 'FOMO', cost: -154 }));
    expect(s.reflections).toEqual({ submittedDays: 2, skippedDays: 1, planAdherencePct: 50, avgMood: 3 });
    expect(s.missions).toEqual({ completed: 1, names: ['Stop Loss on Every Trade'] });
    expect(s.recommendations.map((r) => r.title)).toEqual(expect.arrayContaining(['Reduce "FOMO" trades', 'Honour your stop loss']));

    expect(body.summary.headline).toBe('A disciplined month with a cost problem.');
    expect(mockAi.calls).toHaveLength(1);
    expect(mockAi.calls[0].req.contents[0].parts[0].text).toMatch(/"netPnL":-8/);
  });

  test('one AI summary per month: repeat requests return the stored review, no model call', async () => {
    const user = tierUser('elite');
    await seedMonth(user);
    await post(user, { month: MONTH });
    mockVersion.value = '2'; // even after trade changes
    const again = await post(user, { month: MONTH });
    expect(again.status).toBe(200);
    expect(again.body.summarySource).toBe('ai');
    expect(again.body.stale).toBe(true);
    expect(mockAi.calls).toHaveLength(1);
    expect(await MonthlyReview.countDocuments({ user: user._id })).toBe(1);
  });

  test('concurrent requests make exactly one AI call', async () => {
    const user = tierUser('elite');
    await seedMonth(user);
    mockAi.delayMs = 150;
    const results = await Promise.all(Array.from({ length: 5 }, () => post(user, { month: MONTH })));
    expect(mockAi.calls).toHaveLength(1);
    for (const r of results.filter((x) => x.error)) expect(r.error.errorCode).toBe('GENERATION_IN_PROGRESS');
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    const lease = await UsageCounter.findOne({ user: user._id, key: `monthly-review:Forex:${MONTH}` }).lean();
    expect(lease.count).toBe(0);
  });

  test('insufficient data: a deterministic note, no AI call', async () => {
    const user = tierUser('elite');
    await Trade.collection.insertMany([fx(user), fx(user, { effectiveTradeDate: inMonth(6) })]);
    const { status, body } = await post(user, { month: MONTH });
    expect(status).toBe(201);
    expect(body.summarySource).toBe('insufficient_data');
    expect(body.summary.headline).toMatch(/Not enough trades/);
    expect(body.snapshot.psychology).toBeNull();
    expect(mockAi.calls).toHaveLength(0);
  });
});

describe('AI failure', () => {
  test('provider failure → useful fallback, attempt refunded; a later request retries and succeeds', async () => {
    const user = tierUser('elite');
    await seedMonth(user);
    mockAi.mode = 'throw';
    const first = await post(user, { month: MONTH });
    expect(first.body.summarySource).toBe('fallback');
    expect(first.body.summary.headline).toMatch(new RegExp(`${MONTH}: 4 trades, 50% win rate, net -8`));
    expect(first.body.summary.focusAreas.length).toBeGreaterThan(0);
    const attempts = await UsageCounter.findOne({ user: user._id, key: /^monthly-ai:Forex:/ }).lean();
    expect(attempts.count).toBe(0);
    mockAi.mode = 'ok';
    const second = await post(user, { month: MONTH });
    expect(second.body.summarySource).toBe('ai');
    expect(await MonthlyReview.countDocuments({ user: user._id })).toBe(1);
  });

  test('an unusable answer → fallback; paid retries are capped per day', async () => {
    const user = tierUser('elite');
    await seedMonth(user);
    mockAi.mode = 'junk';
    for (let i = 0; i < MAX_AI_ATTEMPTS_PER_DAY; i += 1) {
      expect((await post(user, { month: MONTH })).body.summarySource).toBe('fallback');
    }
    const capped = await post(user, { month: MONTH });
    expect(capped.body).toEqual(expect.objectContaining({ summarySource: 'fallback', aiModel: 'attempt-cap' }));
    expect(mockAi.calls).toHaveLength(MAX_AI_ATTEMPTS_PER_DAY);
  });

  test('a successful AI summary is preserved when later generation would fail', async () => {
    const user = tierUser('elite');
    await seedMonth(user);
    const ok = await post(user, { month: MONTH });
    mockAi.mode = 'throw';
    const later = await post(user, { month: MONTH });
    expect(later.body.summary).toEqual(ok.body.summary);
    expect(later.body.summarySource).toBe('ai');
  });
});

describe('markets, history and downgrade', () => {
  test('Forex and Indian reviews are separate', async () => {
    const user = tierUser('elite');
    await seedMonth(user);
    await IndianTrade.collection.insertMany([1, 2, 3].map((d) => ({
      user: user._id, deletedAt: null, type: 'BUY', stockSymbol: 'NIFTY', instrumentType: 'OPTION',
      entryPrice: 100, stopLoss: 90, takeProfit: 130, exitPrice: 130, profit: 1000, brokerage: 40, sttTaxes: 10,
      effectiveTradeDate: inMonth(d + 3), tradeDate: inMonth(d + 3), createdAt: inMonth(d + 3),
    })));
    const fxReview = (await post(user, { month: MONTH, marketType: 'Forex' })).body;
    const inReview = (await post(user, { month: MONTH, market: 'indian' })).body;
    expect(fxReview.snapshot.sample.trades).toBe(4);
    expect(inReview.marketType).toBe('Indian_Market');
    expect(inReview.snapshot.sample.trades).toBe(3);
    expect(inReview.snapshot.performance).toEqual(expect.objectContaining({ netPnL: 2850, fees: 150 }));
    expect(await MonthlyReview.countDocuments({ user: user._id })).toBe(2);
  });

  test('after a downgrade the saved Elite review stays complete and readable; new generation is refused', async () => {
    const id = new mongoose.Types.ObjectId();
    const elite = tierUser('elite', id);
    await seedMonth(elite);
    const generated = (await post(elite, { month: MONTH })).body;
    const starter = tierUser('starter', id);
    const read = await get(starter, { month: MONTH });
    expect(read.status).toBe(200);
    expect(read.body.summary).toEqual(generated.summary);
    expect(read.body.snapshot).toEqual(generated.snapshot);
    const history = await get(starter, {});
    expect(history.body.eligible).toBe(false);
    expect(history.body.items).toHaveLength(1);
    expect(history.body.items[0]).toEqual(expect.objectContaining({ month: MONTH, summarySource: 'ai' }));
    expect((await post(starter, { month: MONTH })).error.errorCode).toBe('TIER_REQUIRED');
  });
});

describe('validation', () => {
  test.each([
    [{ month: '2026-13' }, 'VALIDATION_ERROR'],
    [{ month: '26-01' }, 'VALIDATION_ERROR'],
    [{ month: '2999-01' }, 'VALIDATION_ERROR'],
    [{ month: CURRENT }, 'MONTH_NOT_COMPLETE'],
    [{ month: MONTH, marketType: 'Crypto' }, 'VALIDATION_ERROR'],
  ])('POST %j → 400 %s', async (body, code) => {
    const { status, error } = await post(tierUser('elite'), body);
    expect(status).toBe(400);
    expect(error.errorCode).toBe(code);
    expect(mockAi.calls).toHaveLength(0);
  });

  test('POST without a month reviews the previous calendar month', async () => {
    const user = tierUser('elite');
    await seedMonth(user);
    expect((await post(user, {})).body.month).toBe(MONTH);
  });
});
