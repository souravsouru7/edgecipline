'use strict';

// Reflection tiers against a real MongoDB (Phase 3, T9): stored depth per
// tier, the summary API per tier, downgrade/upgrade, history, duplicate and
// concurrent generation, and AI failure handling.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../utils/cacheUtils', () => ({ invalidateTradeCaches: jest.fn().mockResolvedValue() }));
jest.mock('../../services/mindProgressHooks', () => ({ scheduleMindRecompute: jest.fn() }));
jest.mock('../../models/Trade', () => ({ find: jest.fn(() => ({ lean: jest.fn().mockResolvedValue([]) })) }));
jest.mock('../../models/IndianTrade', () => ({ find: jest.fn(() => ({ lean: jest.fn().mockResolvedValue([]) })) }));

const mockToday = { key: '2026-11-29' };
jest.mock('../../services/streak.service', () => ({
  dayKeyInTz: (date = new Date()) => (date instanceof Date ? date : new Date(date)).toISOString().slice(0, 10),
  addDays: (dayKey, delta) => {
    const [y, m, d] = dayKey.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() + delta);
    return dt.toISOString().slice(0, 10);
  },
  getStreakSnapshot: jest.fn(async () => ({ todayKey: mockToday.key, timezone: 'UTC' })),
}));

const mockAi = { mode: 'ok', delayMs: 0 };
jest.mock('../../services/reflectionInsightService', () => ({
  buildFallbackInsight: () => 'Deterministic line.',
  generateInsight: jest.fn(async ({ level }) => {
    if (mockAi.delayMs) await new Promise((r) => setTimeout(r, mockAi.delayMs));
    if (mockAi.mode === 'throw') return { insight: 'Fallback after error.', patternInsight: '', model: 'fallback-error', fallback: true, errored: true };
    return {
      insight: `AI line (${level}).`,
      patternInsight: level === 'advanced' ? 'Plan adherence slipped late in the week.' : '',
      model: 'gemini-test',
      fallback: false,
    };
  }),
}));

const mongoose = require('mongoose');
const DailyReflection = require('../../models/DailyReflection');
const UsageCounter = require('../../models/UsageCounter');
const { generateInsight } = require('../../services/reflectionInsightService');
const svc = require('../../services/reflectionService');
const controller = require('../../controllers/reflectionController');

const DAY = 86400000;
const future = () => new Date(Date.now() + 10 * DAY);
const tierUser = (tier, _id = new mongoose.Types.ObjectId()) => ({
  _id,
  ...(tier === 'free' ? {} : {
    subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future(),
    entitlements: [{ source: 'razorpay', tier, startsAt: new Date(Date.now() - DAY), expiresAt: future() }],
  }),
});

const answers = { followedPlan: 'yes', mood: 4, confidence: 4, wouldRepeat: 'yes', improvement: 'wait for the close' };

async function submitAndGenerate(user, payload = answers) {
  const { reflection, context, day } = await svc.upsertReflection({ userId: user._id, payload });
  const result = await svc.generateAndAttachInsight({ reflectionId: reflection._id, userId: user._id, user, day, context });
  const stored = await DailyReflection.findById(reflection._id).lean();
  return { result, stored };
}

async function callSummary(user) {
  let body;
  await new Promise((resolve, reject) => {
    controller.getReflectionSummary({ user }, { json: (b) => { body = b; resolve(); } }, reject);
  });
  return body;
}

async function seedWeek(user) {
  const rows = [
    ['2026-11-28', 'no', 2, 'wait for confirmation'],
    ['2026-11-27', 'partly', 2, 'wait longer'],
    ['2026-11-26', 'yes', 4, ''],
    ['2026-11-25', 'yes', 5, ''],
  ].map(([day, followedPlan, mood, improvement]) => ({ user: user._id, day, followedPlan, mood, confidence: 3, wouldRepeat: 'yes', improvement }));
  await DailyReflection.insertMany(rows);
}

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
  await Promise.all([DailyReflection.syncIndexes(), UsageCounter.syncIndexes()]);
});
beforeEach(async () => {
  await Promise.all([DailyReflection.deleteMany({}), UsageCounter.deleteMany({})]);
  Object.assign(mockAi, { mode: 'ok', delayMs: 0 });
  generateInsight.mockClear();
});
afterAll(async () => {
  await mongoose.disconnect();
});

describe('stored depth per tier', () => {
  test.each([
    ['free', 'basic', ''],
    ['starter', 'basic', ''],
    ['pro', 'full', ''],
    ['elite', 'advanced', 'Plan adherence slipped late in the week.'],
  ])('%s → %s', async (tier, level, pattern) => {
    const user = tierUser(tier);
    const { stored } = await submitAndGenerate(user);
    expect(generateInsight).toHaveBeenLastCalledWith(expect.objectContaining({ level }));
    expect(stored).toEqual(expect.objectContaining({
      aiInsight: `AI line (${level}).`,
      aiInsightTierLevel: level,
      aiInsightPromptVersion: `reflection-v2-${level}`,
      aiPatternInsight: pattern,
      aiInsightFallback: false,
    }));
    expect(stored.aiInputHash).toMatch(/^[0-9a-f]{32}$/);
  });

  test('Elite generation reads the recent reflections (history passed to the same call)', async () => {
    const user = tierUser('elite');
    await seedWeek(user);
    await submitAndGenerate(user);
    const { history } = generateInsight.mock.calls[0][0];
    expect(history.length).toBeGreaterThanOrEqual(4);
    expect(generateInsight).toHaveBeenCalledTimes(1);
  });
});

describe('summary API enforces the current tier', () => {
  test('Starter: score only, breakdown withheld', async () => {
    const user = tierUser('starter');
    await seedWeek(user);
    const body = await callSummary(user);
    expect(body.weekly.score).toEqual(expect.any(Number));
    expect(body.weekly.breakdown).toBeNull();
    expect(body.weekly.tierLimits.upgradeTier).toBe('pro');
    expect(body).not.toHaveProperty('behaviour');
    expect(body.tierLevel).toBe('basic');
  });
  test('Pro: full breakdown, no behaviour block', async () => {
    const user = tierUser('pro');
    await seedWeek(user);
    const body = await callSummary(user);
    expect(body.weekly.breakdown).toEqual(expect.objectContaining({ plan: expect.any(Number) }));
    expect(body).not.toHaveProperty('behaviour');
  });
  test('Elite: breakdown and behaviour', async () => {
    const user = tierUser('elite');
    await seedWeek(user);
    const body = await callSummary(user);
    expect(body.weekly.breakdown).toBeTruthy();
    expect(body.behaviour).toEqual(expect.objectContaining({ sampleDays: 4, planTrend: expect.objectContaining({ direction: 'slipping' }) }));
  });
});

describe('downgrade, upgrade, history', () => {
  test('an Elite insight keeps its pattern line when the user is later Starter', async () => {
    const id = new mongoose.Types.ObjectId();
    await submitAndGenerate(tierUser('elite', id));
    const starter = tierUser('starter', id);
    const body = await callSummary(starter);
    expect(body.latestInsight).toEqual(expect.objectContaining({ patternInsight: 'Plan adherence slipped late in the week.', tierLevel: 'advanced' }));
    const { items } = await svc.getRecentReflections(id, 14);
    expect(items[0].aiPatternInsight).toBe('Plan adherence slipped late in the week.');
    // The same answers at a lower tier do not regenerate (no downgrade of the stored output).
    const again = await submitAndGenerate(starter);
    expect(again.result.skipped).toBe('unchanged');
    expect(again.stored.aiInsightTierLevel).toBe('advanced');
    expect(generateInsight).toHaveBeenCalledTimes(1);
  });

  test('upgrading regenerates the same answers at the new level', async () => {
    const id = new mongoose.Types.ObjectId();
    await submitAndGenerate(tierUser('starter', id));
    const { stored } = await submitAndGenerate(tierUser('elite', id));
    expect(stored.aiInsightTierLevel).toBe('advanced');
    expect(generateInsight).toHaveBeenCalledTimes(2);
  });

  test('pre-tier reflections are untouched and still listed', async () => {
    const user = tierUser('pro');
    await DailyReflection.create({ user: user._id, day: '2026-11-20', followedPlan: 'yes', aiInsight: 'legacy line', aiInsightModel: 'gemini-old' });
    await submitAndGenerate(user);
    const { items } = await svc.getRecentReflections(user._id, 14);
    const legacy = items.find((r) => r.day === '2026-11-20');
    expect(legacy).toEqual(expect.objectContaining({ aiInsight: 'legacy line', aiInsightTierLevel: null, aiPatternInsight: '' }));
  });
});

describe('duplicates and concurrency', () => {
  test('re-submitting unchanged answers makes no AI call; a changed answer does', async () => {
    const user = tierUser('pro');
    await submitAndGenerate(user);
    const same = await submitAndGenerate(user);
    expect(same.result.skipped).toBe('unchanged');
    await submitAndGenerate(user, { ...answers, mood: 2 });
    expect(generateInsight).toHaveBeenCalledTimes(2);
  });

  test('parallel generations for the same day make exactly one AI call and release the lease', async () => {
    const user = tierUser('elite');
    mockAi.delayMs = 120;
    const { reflection, context, day } = await svc.upsertReflection({ userId: user._id, payload: answers });
    const results = await Promise.all(Array.from({ length: 5 }, () =>
      svc.generateAndAttachInsight({ reflectionId: reflection._id, userId: user._id, user, day, context })));
    expect(generateInsight).toHaveBeenCalledTimes(1);
    expect(results.filter((r) => r.skipped === 'in_progress').length).toBe(4);
    const lease = await UsageCounter.findOne({ user: user._id, key: `reflection-insight:${day}` }).lean();
    expect(lease.count).toBe(0);
  });
});

describe('AI failure', () => {
  test('a provider failure stores the fallback, is not charged, and the next submit retries', async () => {
    const user = tierUser('pro');
    mockAi.mode = 'throw';
    const first = await submitAndGenerate(user);
    expect(first.stored).toEqual(expect.objectContaining({ aiInsightFallback: true, aiInputHash: null }));
    const attempts = await UsageCounter.findOne({ user: user._id, key: /^reflection-ai:/ }).lean();
    expect(attempts.count).toBe(0);
    mockAi.mode = 'ok';
    const second = await submitAndGenerate(user);
    expect(second.stored).toEqual(expect.objectContaining({ aiInsightFallback: false, aiInsight: 'AI line (full).' }));
  });

  test('a failure after a good insight keeps the good insight', async () => {
    const user = tierUser('pro');
    await submitAndGenerate(user);
    mockAi.mode = 'throw';
    const { stored, result } = await submitAndGenerate(user, { ...answers, mood: 3 });
    expect(result.kept).toBe(true);
    expect(stored.aiInsight).toBe('AI line (full).');
    expect(stored.aiInsightFallback).toBe(false);
  });

  test('at most 3 model calls per day; then the deterministic line (only if nothing good exists)', async () => {
    const user = tierUser('starter');
    for (let mood = 1; mood <= svc.MAX_INSIGHT_AI_ATTEMPTS_PER_DAY; mood += 1) {
      await submitAndGenerate(user, { ...answers, mood });
    }
    const capped = await submitAndGenerate(user, { ...answers, mood: 5 });
    expect(capped.result.skipped).toBe('attempt_cap');
    expect(capped.stored.aiInsight).toBe('AI line (basic).');
    expect(generateInsight).toHaveBeenCalledTimes(svc.MAX_INSIGHT_AI_ATTEMPTS_PER_DAY);

    const other = tierUser('starter');
    const { day } = await svc.resolveDay(other._id);
    await UsageCounter.create({ user: other._id, key: `reflection-ai:${day}`, count: 3, expiresAt: future() });
    const { stored } = await submitAndGenerate(other);
    expect(stored).toEqual(expect.objectContaining({ aiInsight: 'Deterministic line.', aiInsightModel: 'fallback-attempt-cap', aiInsightFallback: true }));
  });
});
