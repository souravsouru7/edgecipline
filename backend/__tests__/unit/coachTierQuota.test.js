'use strict';

// Tier-aware AI Coach quotas (Phase 3, T4): daily caps 10/40/80, monthly
// fair-use ceilings 100/200/300, Free keeps 5 per ISO week. Counters are
// atomic; a request that crosses a cap gives back every slot it took;
// failed/interrupted turns are refunded.

const mockStore = new Map();
const mockRedis = {
  get: jest.fn(async (k) => (mockStore.has(k) ? String(mockStore.get(k)) : null)),
  set: jest.fn(async (k, v) => { mockStore.set(k, Number(v)); return 'OK'; }),
  incr: jest.fn(async (k) => { const n = (mockStore.get(k) || 0) + 1; mockStore.set(k, n); return n; }),
  decr: jest.fn(async (k) => { const n = (mockStore.get(k) || 0) - 1; mockStore.set(k, n); return n; }),
  expire: jest.fn(async () => 1),
};
jest.mock('../../config/redis', () => ({ client: mockRedis, isRedisReady: () => true }));
jest.mock('../../models/CoachMessage', () => ({ countDocuments: jest.fn(async () => 0), updateOne: jest.fn(async () => ({})) }));
jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const coachQuotaService = require('../../services/coachQuotaService');
const { enforceAndCountQuota, refundTurn } = require('../../services/coachChatService');

const DAY = 86400000;
const future = () => new Date(Date.now() + 10 * DAY);
const userWithTier = (tier, id = `u-${tier}`) => ({
  _id: id,
  subscriptionStatus: 'active',
  subscriptionPlan: 'monthly',
  subscriptionExpiry: future(),
  entitlements: [{ source: 'razorpay', tier, startsAt: new Date(Date.now() - DAY), expiresAt: future() }],
});
const freeUser = (id = 'u-free') => ({ _id: id });

const dayKey = (u) => `coach:quota:day:${u._id}:${coachQuotaService.utcDayKey()}`;
const monthKey = (u) => `coach:quota:month:${u._id}:${coachQuotaService.utcMonthKey()}`;

async function ask(user) {
  try {
    await enforceAndCountQuota(user);
    return 'ok';
  } catch (error) {
    return error.errorCode || error.message;
  }
}

beforeEach(() => {
  mockStore.clear();
  jest.clearAllMocks();
});

describe.each([
  ['starter', 10, 100],
  ['pro', 40, 200],
  ['elite', 80, 300],
])('%s tier', (tier, daily, monthly) => {
  test(`quota reports daily ${daily} and monthly ${monthly}`, async () => {
    const quota = await coachQuotaService.getQuota(userWithTier(tier));
    expect(quota).toEqual(expect.objectContaining({ premium: true, tier, limit: null, period: 'day' }));
    expect(quota.daily).toEqual(expect.objectContaining({ limit: daily, used: 0, remaining: daily }));
    expect(quota.monthly).toEqual(expect.objectContaining({ limit: monthly, used: 0, remaining: monthly }));
  });

  test(`daily boundary: question ${daily} is allowed, ${daily + 1} is refused with COACH_DAILY_LIMIT`, async () => {
    const user = userWithTier(tier);
    mockStore.set(dayKey(user), daily - 1);
    expect(await ask(user)).toBe('ok');
    expect(await ask(user)).toBe('COACH_DAILY_LIMIT');
    expect(mockStore.get(dayKey(user))).toBe(daily);
  });

  test('monthly ceiling refuses even with daily room, and gives the daily slot back', async () => {
    const user = userWithTier(tier);
    mockStore.set(monthKey(user), monthly);
    expect(await ask(user)).toBe('COACH_MONTHLY_LIMIT');
    expect(mockStore.get(dayKey(user)) || 0).toBe(0);
  });

  test('monthly boundary: the last monthly question passes, then the next is refused', async () => {
    const user = userWithTier(tier);
    mockStore.set(monthKey(user), monthly - 1);
    expect(await ask(user)).toBe('ok');
    expect(await ask(user)).toBe('COACH_MONTHLY_LIMIT');
    expect(mockStore.get(monthKey(user))).toBe(monthly);
  });
});

test('concurrent sends never exceed the daily cap (atomic counters)', async () => {
  const user = userWithTier('starter', 'u-race');
  const results = await Promise.all(Array.from({ length: 25 }, () => ask(user)));
  expect(results.filter((r) => r === 'ok')).toHaveLength(10);
  expect(results.filter((r) => r === 'COACH_DAILY_LIMIT')).toHaveLength(15);
  expect(mockStore.get(dayKey(user))).toBe(10);
});

test('a failed/interrupted turn is refunded on every counter', async () => {
  const user = userWithTier('pro', 'u-refund');
  expect(await ask(user)).toBe('ok');
  expect(mockStore.get(dayKey(user))).toBe(1);
  expect(mockStore.get(monthKey(user))).toBe(1);
  await refundTurn({ user, userMessageId: 'm1' });
  expect(mockStore.get(dayKey(user))).toBe(0);
  expect(mockStore.get(monthKey(user))).toBe(0);
});

test('Free keeps 5 questions per ISO week with the unchanged 402 code', async () => {
  const user = freeUser();
  const results = [];
  for (let i = 0; i < 6; i += 1) results.push(await ask(user));
  expect(results).toEqual(['ok', 'ok', 'ok', 'ok', 'ok', 'COACH_QUOTA_EXHAUSTED']);
  const quota = await coachQuotaService.getQuota(user);
  expect(quota).toEqual(expect.objectContaining({ premium: false, tier: 'free', limit: 5, remaining: 0, period: 'week' }));
  expect(quota.daily).toBeUndefined();
});

test('upgrading mid-day raises the cap immediately; usage carries over', async () => {
  const starter = userWithTier('starter', 'u-up');
  mockStore.set(dayKey(starter), 10);
  expect(await ask(starter)).toBe('COACH_DAILY_LIMIT');
  const elite = userWithTier('elite', 'u-up');
  expect(await ask(elite)).toBe('ok');
  expect(mockStore.get(dayKey(elite))).toBe(11);
});

test('downgrading mid-day to a lower cap blocks once usage is above it', async () => {
  const user = userWithTier('starter', 'u-down');
  mockStore.set(dayKey(user), 30); // asked 30 today while on Pro/Elite
  expect(await ask(user)).toBe('COACH_DAILY_LIMIT');
});
