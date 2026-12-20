'use strict';

// Morning Mentor tiers (Phase 3, T9): basic generic guidance, personalised
// (today's analysis), advanced priorities; tier metadata on every send; the
// cron loads the tier fields.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
jest.mock('../../models/Trade', () => ({ find: jest.fn() }));
jest.mock('../../models/IndianTrade', () => ({ find: jest.fn() }));
jest.mock('../../models/MissionAssignment', () => ({ findOne: jest.fn() }));
jest.mock('../../models/Users', () => ({ findById: jest.fn() }));
jest.mock('../../services/notificationService', () => ({ notifyUser: jest.fn().mockResolvedValue({ _id: 'n1' }) }));

const Trade = require('../../models/Trade');
const IndianTrade = require('../../models/IndianTrade');
const MissionAssignment = require('../../models/MissionAssignment');
const Users = require('../../models/Users');
const notificationService = require('../../services/notificationService');
const { BASIC_MENTOR_MESSAGES } = require('../../utils/reflectionTiers');
const { MENTOR_USER_PROJECTION, sendMorningMentor } = require('../../services/morningMentorService');

const DAY = 86400000;
const TUESDAY_0700_UTC = new Date('2026-11-24T07:00:00.000Z');
// Plan expiry is checked against the real clock, so "future" must be relative
// to now (a fixed date here started failing every paid case on 5 Dec 2026).
const future = () => new Date(Date.now() + 60 * DAY);
const tierUser = (tier, extra = {}) => ({
  _id: 'u1',
  preferredMarket: 'Forex',
  streaks: { timezone: 'UTC', journal: { current: 6 } },
  role: 'user',
  ...(tier === 'free' ? {} : {
    subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future(),
    entitlements: [{ source: 'razorpay', tier, startsAt: new Date(TUESDAY_0700_UTC.getTime() - DAY), expiresAt: future() }],
  }),
  ...extra,
});

// Yesterday: 3 losses in a row (revenge scenario). Last 30 days: FOMO leak.
const yesterday = [-20, -30, -25].map((profit, i) => ({ profit, stopLoss: 1, tradeDate: new Date(`2026-11-23T1${i}:00:00Z`) }));
const lastMonth = [
  { profit: -120, emotionalTags: ['FOMO'] },
  { profit: -80, emotionalTags: ['FOMO'], mistakeTag: 'Moved stop' },
  { profit: 50, emotionalTags: ['Calm'] },
];

function mockTrades({ day = yesterday, month = lastMonth } = {}) {
  Trade.find.mockImplementation((query, fields) => ({
    lean: async () => (fields && 'mistakeTag' in fields ? month : day),
  }));
  IndianTrade.find.mockReturnValue({ lean: async () => [] });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockTrades();
  MissionAssignment.findOne.mockReturnValue({
    sort: () => ({ select: () => ({ lean: async () => ({ missionSnapshot: { name: 'Stop on every trade', target: 5 }, currentProgress: 2 }) }) }),
  });
});

const sent = () => notificationService.notifyUser.mock.calls[0][1];

test.each(['free', 'starter'])('%s: basic generic guidance, no trade analysis', async (tier) => {
  await sendMorningMentor(tierUser(tier), { now: TUESDAY_0700_UTC });
  const payload = sent();
  expect(BASIC_MENTOR_MESSAGES.map((m) => m.title)).toContain(payload.title);
  expect(payload.data).toEqual(expect.objectContaining({ scenario: 'basic', tierLevel: 'basic', mentorVersion: 2 }));
  expect(Trade.find).not.toHaveBeenCalled();
});

test('pro: personalised analysis exactly as before, with tier metadata', async () => {
  await sendMorningMentor(tierUser('pro'), { now: TUESDAY_0700_UTC });
  const payload = sent();
  expect(payload.data).toEqual(expect.objectContaining({ scenario: 'revenge', totalTrades: 3, tierLevel: 'personalised', mentorVersion: 2 }));
  expect(payload.data).not.toHaveProperty('priorities');
  expect(payload.body).not.toMatch(/Priority:/);
  expect(MissionAssignment.findOne).not.toHaveBeenCalled();
});

test('elite: personalised + priorities (leak, mission, streak)', async () => {
  await sendMorningMentor(tierUser('elite'), { now: TUESDAY_0700_UTC });
  const payload = sent();
  expect(payload.data.scenario).toBe('revenge');
  expect(payload.data.tierLevel).toBe('advanced');
  expect(payload.data.priorities).toEqual([
    'Guard against FOMO: it has cost $200 over the last 30 days.',
    'Mission: Stop on every trade (2/5).',
    'Keep your 6-day journal streak alive: log every trade today.',
  ]);
  expect(payload.body).toMatch(/Priority: Guard against FOMO/);
});

test('elite on a no-trade day still gets priorities', async () => {
  mockTrades({ day: [], month: [] });
  await sendMorningMentor(tierUser('elite'), { now: TUESDAY_0700_UTC });
  const payload = sent();
  expect(payload.data.scenario).toBe('no_trade');
  expect(payload.data.priorities).toEqual(['Mission: Stop on every trade (2/5).', 'Keep your 6-day journal streak alive: log every trade today.']);
});

test('elite: a failing priorities lookup falls back to the personalised message', async () => {
  MissionAssignment.findOne.mockImplementation(() => { throw new Error('db down'); });
  await sendMorningMentor(tierUser('elite'), { now: TUESDAY_0700_UTC });
  const payload = sent();
  expect(payload.data).toEqual(expect.objectContaining({ scenario: 'revenge', tierLevel: 'advanced', priorities: [] }));
  expect(payload.body).not.toMatch(/Priority:/);
});

test('a bare id is resolved to the stored tier (background callers)', async () => {
  Users.findById.mockReturnValue({ select: () => ({ lean: async () => tierUser('elite') }) });
  await sendMorningMentor('u1', { now: TUESDAY_0700_UTC });
  expect(sent().data.tierLevel).toBe('advanced');
});

test('an unknown user resolves to basic rather than failing', async () => {
  Users.findById.mockReturnValue({ select: () => ({ lean: async () => { throw new Error('cast'); } }) });
  await sendMorningMentor('nope', { now: TUESDAY_0700_UTC });
  expect(sent().data.tierLevel).toBe('basic');
});

test('upgrade / downgrade take effect on the next send; the dedupe key is per day', async () => {
  await sendMorningMentor(tierUser('elite'), { now: TUESDAY_0700_UTC });
  await sendMorningMentor(tierUser('starter'), { now: new Date(TUESDAY_0700_UTC.getTime() + DAY) });
  const [first, second] = notificationService.notifyUser.mock.calls.map((c) => c[1]);
  expect(first.data.tierLevel).toBe('advanced');
  expect(second.data.tierLevel).toBe('basic');
  expect(first.dedupeKey).not.toBe(second.dedupeKey);
});

test('the cron loads users with the tier fields', async () => {
  jest.resetModules();
  const seen = [];
  jest.doMock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
  jest.doMock('../../config', () => ({ appConfig: { cron: { concurrency: 2 }, morningMentor: { enabled: true, localTime: '07:00' } } }));
  jest.doMock('../../utils/distributedLock', () => ({ withCronLock: async (_opts, fn) => ({ skipped: false, result: await fn() }) }));
  jest.doMock('../../repositories/user.repository', () => ({
    findDistinctReminderTimezones: jest.fn().mockResolvedValue(['UTC']),
    findReachableUsersByTimezone: jest.fn(async (raws, projection) => { seen.push(projection); return []; }),
  }));
  const { runMorningMentorJob } = require('../../jobs/morningMentorCron');
  await runMorningMentorJob(TUESDAY_0700_UTC);
  expect(seen[0]).toEqual(expect.objectContaining(MENTOR_USER_PROJECTION));
  expect(seen[0]).toEqual(expect.objectContaining({ entitlements: 1, proTaste: 1, 'streaks.journal': 1 }));
});
