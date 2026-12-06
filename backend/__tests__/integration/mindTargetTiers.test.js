'use strict';

// Weekly targets by tier against a real MongoDB (Phase 3, T10). The journal
// and the engine's suggestions are stubbed; MindTarget rows and the
// one-active-target index are real.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../config', () => {
  const actual = jest.requireActual('../../config');
  return { ...actual, appConfig: { ...actual.appConfig, mindProgress: { ...(actual.appConfig.mindProgress || {}), enabled: true, aiEnabled: false } } };
});
jest.mock('../../utils/postCommit', () => ({ runAfterResponse: jest.fn() }));
jest.mock('../../services/streak.service', () => ({
  dayKeyInTz: () => '2026-11-29',
  addDays: jest.requireActual('../../services/streak.service').addDays,
  getUserTimezone: jest.fn().mockResolvedValue('UTC'),
}));
const chain = () => ({ select: () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }), lean: async () => [] }) });
jest.mock('../../models/Trade', () => ({ find: jest.fn(() => chain()) }));
jest.mock('../../models/IndianTrade', () => ({ find: jest.fn(() => chain()) }));
jest.mock('../../models/DailyReflection', () => ({ find: jest.fn(() => chain()) }));

const mockPast = { cleanDays: 8 };
jest.mock('../../utils/mindProgress', () => {
  const actual = jest.requireActual('../../utils/mindProgress');
  return {
    ...actual,
    suggestTargets: () => [
      { preset: 'no_tag', params: { tag: 'fomo', label: 'FOMO' }, evidence: { count: 4 } },
      { preset: 'tag_every_trade', params: {}, evidence: { taggedPct: 40, trades: 10 } },
      { preset: 'plan_days', params: { need: 5 }, evidence: { reflections: 3 } },
    ],
    evaluateTarget: (target, trades, reflections, today) => (target.goal === 99
      ? { cleanDays: mockPast.cleanDays, activeDays: 10, dayResults: {}, status: 'active', completedDay: null }
      : actual.evaluateTarget(target, trades, reflections, today)),
  };
});

const mongoose = require('mongoose');
const MindTarget = require('../../models/MindTarget');
const svc = require('../../services/mindProgress.service');

const DAY = 86400000;
const future = () => new Date(Date.now() + 10 * DAY);
const tierUser = (tier, _id = new mongoose.Types.ObjectId()) => ({
  _id,
  ...(tier === 'free' ? {} : {
    subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future(),
    entitlements: [{ source: 'razorpay', tier, startsAt: new Date(Date.now() - DAY), expiresAt: future() }],
  }),
});

async function attempt(fn) {
  try {
    return { ok: true, value: await fn() };
  } catch (error) {
    return { ok: false, status: error.statusCode, code: error.errorCode };
  }
}

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
  await MindTarget.syncIndexes();
});
beforeEach(async () => {
  await MindTarget.deleteMany({});
  mockPast.cleanDays = 8;
});
afterAll(async () => {
  await mongoose.disconnect();
});

test('Starter: standard presets usable, data-driven ones listed but locked (403 on set)', async () => {
  const user = tierUser('starter');
  const { suggestions } = await svc.getSuggestions(user._id, { user });
  expect(suggestions.find((s) => s.preset === 'no_tag')).toEqual(expect.objectContaining({ locked: true, requiredTier: 'pro', goal: 5 }));
  expect(suggestions.find((s) => s.preset === 'plan_days')).toEqual(expect.objectContaining({ locked: false, goal: 5 }));
  expect(await attempt(() => svc.setTarget(user._id, { preset: 'no_tag', params: { tag: 'fomo' } }, { user })))
    .toEqual(expect.objectContaining({ ok: false, status: 403, code: 'TIER_REQUIRED' }));
  const target = await svc.setTarget(user._id, { preset: 'plan_days', params: {} }, { user });
  expect(target).toEqual(expect.objectContaining({ goal: 5, tierLevel: 'basic' }));
});

test('Pro: data-driven targets allowed, standard goal', async () => {
  const user = tierUser('pro');
  const target = await svc.setTarget(user._id, { preset: 'no_tag', params: { tag: 'fomo' } }, { user });
  expect(target).toEqual(expect.objectContaining({ preset: 'no_tag', goal: 5, tierLevel: 'advanced' }));
});

test.each([
  [0, 3],
  [8, 5],
  [14, 7],
])('Elite: goal personalised from the last 14 days (%i clean days → %i)', async (clean, goal) => {
  mockPast.cleanDays = clean;
  const user = tierUser('elite');
  const { suggestions } = await svc.getSuggestions(user._id, { user });
  expect(suggestions.every((s) => s.goal === goal && !s.locked)).toBe(true);
  const target = await svc.setTarget(user._id, { preset: 'no_tag', params: { tag: 'fomo' } }, { user });
  expect(target).toEqual(expect.objectContaining({ goal, tierLevel: 'custom' }));
});

test('a downgrade keeps the active target and its progress evaluation', async () => {
  const id = new mongoose.Types.ObjectId();
  await svc.setTarget(id, { preset: 'no_tag', params: { tag: 'fomo' } }, { user: tierUser('pro', id) });
  // Now Starter: reading suggestions changes nothing about the active target.
  await svc.getSuggestions(id, { user: tierUser('starter', id) });
  const active = await MindTarget.findOne({ user: String(id), status: 'active' }).lean();
  expect(active).toEqual(expect.objectContaining({ preset: 'no_tag', tierLevel: 'advanced' }));
  const engine = require('../../utils/mindProgress');
  const progress = engine.evaluateTarget(active, [], [], '2026-11-30');
  expect(progress.status).toBe('active');
});

test('concurrent setTarget leaves exactly one active target', async () => {
  const user = tierUser('pro');
  const results = await Promise.all([
    attempt(() => svc.setTarget(user._id, { preset: 'plan_days', params: {} }, { user })),
    attempt(() => svc.setTarget(user._id, { preset: 'tag_every_trade', params: {} }, { user })),
    attempt(() => svc.setTarget(user._id, { preset: 'no_tag', params: { tag: 'fomo' } }, { user })),
  ]);
  expect(results.some((r) => r.ok)).toBe(true);
  for (const r of results.filter((x) => !x.ok)) expect(r.code).toBe('MIND_TARGET_CONFLICT');
  expect(await MindTarget.countDocuments({ user: String(user._id), status: 'active' })).toBe(1);
});
