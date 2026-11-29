'use strict';

// Mind Score AI cost leak (Step 1B #4): the cron's activity filter used
// lastComputedAt, which recompute() itself refreshes, so every user ever scored
// got a daily recompute and a Gemini insight call forever.

jest.mock('../../models/MindProfile', () => ({ distinct: jest.fn(), findOne: jest.fn() }));
jest.mock('../../models/MindInsight', () => ({ findOne: jest.fn(), create: jest.fn() }));
jest.mock('../../models/MindScoreDaily', () => ({ findOne: jest.fn() }));
jest.mock('../../models/MindTarget', () => ({ findOne: jest.fn() }));
jest.mock('../../services/streak.service', () => ({
  getUserTimezone: jest.fn().mockResolvedValue('Asia/Kolkata'),
  dayKeyInTz: jest.requireActual('../../services/streak.service').dayKeyInTz,
}));
jest.mock('../../config/redis', () => ({ isRedisReady: () => false, client: {} }));
jest.mock('../../utils/aiUsage', () => ({ isOverDailyBudget: jest.fn().mockResolvedValue(false) }));
jest.mock('../../utils/geminiCircuit', () => ({ guardedCall: jest.fn() }));
jest.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: jest.fn().mockImplementation(() => ({ getGenerativeModel: () => ({ generateContent: jest.fn() }) })),
}));
jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const MindProfile = require('../../models/MindProfile');
const MindInsight = require('../../models/MindInsight');
const MindScoreDaily = require('../../models/MindScoreDaily');
const MindTarget = require('../../models/MindTarget');
const { guardedCall } = require('../../utils/geminiCircuit');
const { appConfig } = require('../../config');
const { filterActiveUsers } = require('../../jobs/mindProgressCron');
const { ensureInsight } = require('../../services/mindProgress.service');

function lean(value) {
  const q = { sort: jest.fn(() => q), select: jest.fn(() => q), lean: jest.fn(() => Promise.resolve(value)) };
  return q;
}

describe('mind progress cron: active-user filter', () => {
  beforeEach(() => jest.clearAllMocks());

  test('filters on lastJournaledDay (30 days + 1 margin), never on lastComputedAt', async () => {
    MindProfile.distinct.mockResolvedValue(['u1']);
    const users = [{ _id: 'u1' }, { _id: 'u2' }];
    const result = await filterActiveUsers(users, { now: new Date('2026-11-29T08:00:00Z') });

    expect(result).toEqual([{ _id: 'u1' }]);
    const [, query] = MindProfile.distinct.mock.calls[0];
    expect(query).toEqual({ user: { $in: ['u1', 'u2'] }, lastJournaledDay: { $gte: '2026-10-29' } });
    expect(query).not.toHaveProperty('lastComputedAt');
  });

  test('no users -> no query', async () => {
    expect(await filterActiveUsers([])).toEqual([]);
    expect(MindProfile.distinct).not.toHaveBeenCalled();
  });
});

describe('ensureInsight: no AI call without new journal data', () => {
  const originalAi = appConfig.mindProgress.aiEnabled;
  const originalKey = appConfig.ai.geminiApiKey;
  const NOW = new Date('2026-11-29T03:00:00Z'); // 08:30 IST -> day 2026-11-29

  beforeEach(() => {
    jest.clearAllMocks();
    appConfig.mindProgress.aiEnabled = true;
    appConfig.ai.geminiApiKey = 'test-key';
    MindScoreDaily.findOne.mockReturnValue(lean({ day: '2026-11-20', score: 62, level: 3, delta: 0, trend: [], reasons: [] }));
    MindTarget.findOne.mockReturnValue(lean(null));
    MindInsight.create.mockImplementation(async (doc) => ({ toObject: () => doc }));
    guardedCall.mockResolvedValue({ response: { candidates: [{ content: { parts: [{ text: 'Calm streak — keep logging every trade.' }] } }] } });
  });

  afterAll(() => {
    appConfig.mindProgress.aiEnabled = originalAi;
    appConfig.ai.geminiApiKey = originalKey;
  });

  function arrange({ lastJournaledDay, lastAiDay }) {
    MindProfile.findOne.mockReturnValue(lean({ user: 'u1', lastJournaledDay, startingScore: 50 }));
    MindInsight.findOne.mockImplementation((query) => (
      query.fallback === false ? lean(lastAiDay ? { day: lastAiDay } : null) : lean(null) // null = no insight for today yet
    ));
  }

  test('dormant user (last journal before the last AI insight): deterministic copy, Gemini not called', async () => {
    arrange({ lastJournaledDay: '2026-11-20', lastAiDay: '2026-11-21' });
    const insight = await ensureInsight('u1', { now: NOW });
    expect(guardedCall).not.toHaveBeenCalled();
    expect(insight).toEqual(expect.objectContaining({ fallback: true, model: 'fallback-copy' }));
  });

  test('user who journaled since the last AI insight: Gemini is called as before', async () => {
    arrange({ lastJournaledDay: '2026-11-28', lastAiDay: '2026-11-27' });
    const insight = await ensureInsight('u1', { now: NOW });
    expect(guardedCall).toHaveBeenCalledTimes(1);
    expect(guardedCall).toHaveBeenCalledWith(expect.objectContaining({ feature: 'mind_progress' }));
    expect(insight.fallback).toBe(false);
  });

  test('same-day journaling after the last AI insight still allows a new insight', async () => {
    arrange({ lastJournaledDay: '2026-11-28', lastAiDay: '2026-11-28' });
    await ensureInsight('u1', { now: NOW });
    expect(guardedCall).toHaveBeenCalledTimes(1);
  });

  test('first insight ever: Gemini is called', async () => {
    arrange({ lastJournaledDay: '2026-11-28', lastAiDay: null });
    await ensureInsight('u1', { now: NOW });
    expect(guardedCall).toHaveBeenCalledTimes(1);
  });
});
