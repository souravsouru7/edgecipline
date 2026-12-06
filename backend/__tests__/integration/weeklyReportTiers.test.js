'use strict';

// Weekly report tiers against a real MongoDB (Phase 3, T8): what each tier
// stores, the tier cooldowns, downgrade/upgrade, history, concurrent
// regeneration, AI failure handling and market separation.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../services/smartNotificationEvaluator', () => ({ notifyWeeklyInsight: jest.fn().mockResolvedValue(null) }));
jest.mock('../../services/missionProgressService', () => ({ onWeeklyReportSaved: jest.fn().mockResolvedValue() }));

const mockState = { version: '1', tradeCount: 2 };
jest.mock('../../services/analyticsSnapshotService', () => ({
  generateSnapshotFromTrades: jest.fn(),
  getSnapshot: jest.fn(async ({ market }) => {
    const trades = Array.from({ length: mockState.tradeCount }, (_, i) => ({
      _id: `t${i}`, pair: 'EURUSD', profit: i % 2 ? -25 : 75, commission: 0, swap: 0,
      session: 'London', emotionalTags: ['Calm'], mood: 4, entryBasis: 'Plan', createdAt: new Date(),
    }));
    const wins = trades.filter((t) => t.profit > 0).length;
    const gross = trades.reduce((s, t) => s + t.profit, 0);
    return {
      trades,
      performance: { totalTrades: trades.length, wins, losses: trades.length - wins, breakEven: 0, grossPnL: gross, netPnL: gross, winRate: trades.length ? (wins / trades.length) * 100 : 0, profitFactor: 3 },
      psychologyCost: { trackedTrades: 5, totalEmotionCost: -40 },
      patterns: { insufficient: false, topNegative: [] },
      selfAwareness: { trackedCount: 4, score: 70 },
      cache: { version: `${market}-${mockState.version}` },
      period: 'weekly',
    };
  }),
}));

const mockAi = { mode: 'ok', delayMs: 0 };
jest.mock('../../services/geminiService', () => ({
  generateWeeklyFeedback: jest.fn(async ({ level }) => {
    if (mockAi.delayMs) await new Promise((r) => setTimeout(r, mockAi.delayMs));
    if (mockAi.mode === 'throw') throw new Error('[Gemini] Failed to generate weekly feedback: 503');
    const feedback = {
      summary: `ai ${level}`, psychologyFeedback: 'calm',
      mistakes: [1, 2, 3, 4].map((n) => ({ title: `m${n}` })),
      improvements: [1, 2, 3].map((n) => ({ title: `i${n}` })),
      nextWeekChecklist: ['a', 'b', 'c', 'd', 'e'],
      ...(level === 'deep' ? { deepInsights: { weekOverWeek: 'better', behaviouralInsights: [{ title: 'b' }], setupReview: [], detailedRecommendations: [{ title: 'r' }] } } : {}),
    };
    if (mockAi.mode === 'fallback') return { model: 'gemini-test-fallback', fallback: true, feedback };
    return { model: 'gemini-test', feedback };
  }),
}));

const mongoose = require('mongoose');
const WeeklyReport = require('../../models/WeeklyReport');
const UsageCounter = require('../../models/UsageCounter');
const { generateWeeklyFeedback } = require('../../services/geminiService');
const svc = require('../../services/weeklyReport.service');

const DAY = 86400000;
const future = () => new Date(Date.now() + 10 * DAY);
const tierUser = (tier, _id = new mongoose.Types.ObjectId()) => ({
  _id,
  ...(tier === 'free' ? {} : {
    subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future(),
    entitlements: [{ source: 'razorpay', tier, startsAt: new Date(Date.now() - DAY), expiresAt: future() }],
  }),
});

async function generate(user, market = 'Forex') {
  try {
    return { ok: true, report: await svc.generateNowOnce(user._id, market, { user }) };
  } catch (error) {
    return { ok: false, status: error.statusCode, code: error.errorCode, details: error.details };
  }
}

// Age the latest usable AI report so a cooldown can be crossed.
async function ageReports(userId, hours) {
  const at = new Date(Date.now() - hours * 3600000);
  await WeeklyReport.collection.updateMany({ user: userId }, { $set: { aiGeneratedAt: at, createdAt: at } });
}

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
  await Promise.all([WeeklyReport.syncIndexes(), UsageCounter.syncIndexes()]);
});
beforeEach(async () => {
  await Promise.all([WeeklyReport.deleteMany({}), UsageCounter.deleteMany({})]);
  Object.assign(mockState, { version: '1', tradeCount: 2 });
  Object.assign(mockAi, { mode: 'ok', delayMs: 0 });
  generateWeeklyFeedback.mockClear();
});
afterAll(async () => {
  await mongoose.disconnect();
});

describe('what each tier stores', () => {
  test('Starter / Free: basic overview, version and level saved', async () => {
    for (const tier of ['free', 'starter']) {
      const user = tierUser(tier);
      const { ok, report } = await generate(user);
      expect(ok).toBe(true);
      expect(generateWeeklyFeedback).toHaveBeenLastCalledWith(expect.objectContaining({ level: 'basic' }));
      const saved = await WeeklyReport.findById(report._id).lean();
      expect(saved).toEqual(expect.objectContaining({ tierLevel: 'basic', reportVersion: 2, promptVersion: 'weekly-v2-basic' }));
      expect(saved.aiGeneratedAt).toBeInstanceOf(Date);
      expect(saved.snapshot).not.toHaveProperty('psychologyCost');
      expect(saved.snapshot).not.toHaveProperty('patterns');
      expect(saved.snapshot.psychology).toEqual(expect.objectContaining({ psychologyScore: expect.any(Number) }));
      expect(saved.snapshot.psychology).not.toHaveProperty('scoreBreakdown');
      expect(saved.aiFeedback.mistakes).toHaveLength(2);
      expect(saved.aiFeedback.nextWeekChecklist).toHaveLength(3);
    }
  });

  test('Pro: full report with psychology cost, no deep sections', async () => {
    const { report } = await generate(tierUser('pro'));
    const saved = await WeeklyReport.findById(report._id).lean();
    expect(saved.tierLevel).toBe('full');
    expect(saved.snapshot.psychologyCost).toEqual(expect.objectContaining({ totalEmotionCost: -40 }));
    expect(saved.snapshot.psychology).toHaveProperty('scoreBreakdown');
    expect(saved.snapshot).not.toHaveProperty('priorWeek');
    expect(saved.aiFeedback.mistakes).toHaveLength(4);
    expect(saved.aiFeedback).not.toHaveProperty('deepInsights');
  });

  test('Elite: deep report keeps prior-week comparison and deep insights', async () => {
    const { report } = await generate(tierUser('elite'));
    const saved = await WeeklyReport.findById(report._id).lean();
    expect(saved.tierLevel).toBe('deep');
    expect(saved.snapshot.priorWeek).toEqual(expect.objectContaining({ counts: expect.any(Object), deltas: expect.any(Object) }));
    expect(saved.aiFeedback.deepInsights.detailedRecommendations).toHaveLength(1);
    expect(generateWeeklyFeedback).toHaveBeenCalledTimes(1);
  });
});

describe('cooldowns', () => {
  test('Starter: 7 days, even when trades change', async () => {
    const user = tierUser('starter');
    await generate(user);
    mockState.version = '2';
    expect(await generate(user)).toEqual(expect.objectContaining({ ok: false, status: 409, code: 'CONFLICT', details: expect.objectContaining({ cooldownHours: 168 }) }));
    await ageReports(user._id, 25);
    expect((await generate(user)).status).toBe(409);
    await ageReports(user._id, 7 * 24 + 1);
    expect((await generate(user)).ok).toBe(true);
    expect(generateWeeklyFeedback).toHaveBeenCalledTimes(2);
  });

  test.each(['pro', 'elite'])('%s: 24 hours', async (tier) => {
    const user = tierUser(tier);
    await generate(user);
    mockState.version = '2';
    expect(await generate(user)).toEqual(expect.objectContaining({ status: 409, details: expect.objectContaining({ cooldownHours: 24 }) }));
    await ageReports(user._id, 25);
    expect((await generate(user)).ok).toBe(true);
    expect(generateWeeklyFeedback).toHaveBeenCalledTimes(2);
  });

  test('past the cooldown with unchanged trades, the stored report is returned without an AI call', async () => {
    const user = tierUser('pro');
    await generate(user);
    await ageReports(user._id, 25);
    expect((await generate(user)).ok).toBe(true);
    expect(generateWeeklyFeedback).toHaveBeenCalledTimes(1);
  });

  test('a report without psychology feedback still locks (old loophole)', async () => {
    const user = tierUser('pro');
    await generate(user);
    await WeeklyReport.updateMany({ user: user._id }, { $set: { 'aiFeedback.psychologyFeedback': '' } });
    mockState.version = '2';
    expect((await generate(user)).status).toBe(409);
  });

  test('the zero-trade placeholder never locks', async () => {
    const user = tierUser('starter');
    mockState.tradeCount = 0;
    expect((await generate(user)).ok).toBe(true);
    expect(generateWeeklyFeedback).not.toHaveBeenCalled();
    mockState.tradeCount = 2;
    mockState.version = '2';
    expect((await generate(user)).ok).toBe(true);
    expect(generateWeeklyFeedback).toHaveBeenCalledTimes(1);
  });
});

describe('downgrade, upgrade and history', () => {
  test('an Elite report stays complete after a downgrade, and still counts for the cooldown', async () => {
    const id = new mongoose.Types.ObjectId();
    const { report } = await generate(tierUser('elite', id));
    const starter = tierUser('starter', id);
    const read = await svc.getWeeklyReport(id, report._id);
    expect(read.tierLevel).toBe('deep');
    expect(read.aiFeedback.deepInsights).toBeTruthy();
    expect(read.snapshot.priorWeek).toBeTruthy();
    const [listed] = await svc.listWeeklyReports(id, 'Forex', '12');
    expect(listed.aiFeedback.deepInsights).toBeTruthy();
    expect(listed).toEqual(expect.objectContaining({ tierLevel: 'deep', reportVersion: 2 }));
    mockState.version = '2';
    expect((await generate(starter)).status).toBe(409);
  });

  test('upgrading reopens generation at the new level', async () => {
    const id = new mongoose.Types.ObjectId();
    await generate(tierUser('starter', id));
    const { ok, report } = await generate(tierUser('pro', id));
    expect(ok).toBe(true);
    expect(report.tierLevel).toBe('full');
    expect(generateWeeklyFeedback).toHaveBeenCalledTimes(2);
  });

  test('older reports are preserved and listed newest first', async () => {
    const user = tierUser('pro');
    const longAgo = new Date(Date.now() - 23 * DAY);
    const [old] = await WeeklyReport.insertMany([{
      user: user._id, marketType: 'Forex', weekStart: new Date(Date.now() - 30 * DAY), weekEnd: longAgo,
      snapshot: { counts: { totalTrades: 4 } }, aiFeedback: { summary: 'legacy' }, aiModel: 'gemini-old',
      createdAt: longAgo, updatedAt: longAgo,
    }], { timestamps: false });
    await generate(user);
    const list = await svc.listWeeklyReports(user._id, 'Forex', '12');
    expect(list).toHaveLength(2);
    expect(String(list[1]._id)).toBe(String(old._id));
    expect(list[1].aiFeedback.summary).toBe('legacy');
    expect(list[1].tierLevel).toBeNull();
  });
});

describe('concurrency', () => {
  test('parallel taps produce exactly one AI call', async () => {
    const user = tierUser('elite');
    mockAi.delayMs = 150;
    const results = await Promise.all(Array.from({ length: 6 }, () => generate(user)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    for (const r of results.filter((x) => !x.ok)) {
      expect(r.status).toBe(409);
      expect(['GENERATION_IN_PROGRESS', 'CONFLICT']).toContain(r.code);
    }
    expect(generateWeeklyFeedback).toHaveBeenCalledTimes(1);
  });

  test('the generation lease is released after success and after failure', async () => {
    const user = tierUser('pro');
    mockAi.mode = 'throw';
    await generate(user);
    const lock = await UsageCounter.findOne({ user: user._id, key: 'weekly-gen:Forex' }).lean();
    expect(lock.count).toBe(0);
  });
});

describe('AI failure', () => {
  test('a provider failure is not charged and does not lock', async () => {
    const user = tierUser('pro');
    mockAi.mode = 'throw';
    const first = await generate(user);
    expect(first.ok).toBe(true);
    expect(first.report.aiModel).toBe('unavailable');
    const attempts = await UsageCounter.findOne({ user: user._id, key: /^weekly-ai:Forex:/ }).lean();
    expect(attempts.count).toBe(0);
    mockAi.mode = 'ok';
    const second = await generate(user);
    expect(second.ok).toBe(true);
    expect(second.report.aiModel).toBe('gemini-test');
  });

  test('an unusable (fallback) answer does not lock, but paid retries are capped per day', async () => {
    const user = tierUser('pro');
    mockAi.mode = 'fallback';
    for (let i = 0; i < svc.MAX_AI_ATTEMPTS_PER_DAY; i += 1) {
      mockState.version = String(10 + i);
      expect((await generate(user)).ok).toBe(true);
    }
    mockState.version = '99';
    expect(await generate(user)).toEqual(expect.objectContaining({ ok: false, status: 429, code: 'WEEKLY_REPORT_ATTEMPTS_EXCEEDED' }));
    expect(generateWeeklyFeedback).toHaveBeenCalledTimes(svc.MAX_AI_ATTEMPTS_PER_DAY);
  });

  test('a failed retry never replaces good feedback already on the report', async () => {
    const user = tierUser('pro');
    const { report } = await generate(user);
    const before = await WeeklyReport.findById(report._id).lean();
    await ageReports(user._id, 25);
    mockState.version = '2';
    mockAi.mode = 'throw';
    expect((await generate(user)).ok).toBe(true);
    const after = await WeeklyReport.findById(report._id).lean();
    expect(after.aiFeedback).toEqual(before.aiFeedback);
    expect(after.aiModel).toBe('gemini-test');
    expect(after.snapshot.source.analyticsSnapshotCache.version).toBe('Forex-1');
  });
});

describe('markets', () => {
  test('Forex and Indian reports, cooldowns and leases are separate', async () => {
    const user = tierUser('starter');
    expect((await generate(user, 'Forex')).ok).toBe(true);
    const indian = await generate(user, 'Indian_Market');
    expect(indian.ok).toBe(true);
    expect(indian.report.marketType).toBe('Indian_Market');
    expect(await WeeklyReport.countDocuments({ user: user._id })).toBe(2);
    expect((await generate(user, 'Indian_Market')).status).toBe(409);
  });
});
