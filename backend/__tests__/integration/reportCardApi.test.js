'use strict';

// GET /api/reports/report-card against a real MongoDB: tiers (Starter and up),
// market isolation, month handling and the Mind Score lookup.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const mongoose = require('mongoose');
const Trade = require('../../models/Trade');
const IndianTrade = require('../../models/IndianTrade');
const MindScoreDaily = require('../../models/MindScoreDaily');
const { getReportCard } = require('../../controllers/reportCardController');

const DAY = 86400000;
const future = () => new Date(Date.now() + 10 * DAY);
const createdUsers = [];
const tierUser = (tier, _id = new mongoose.Types.ObjectId()) => (createdUsers.push(_id), {
  _id,
  ...(tier === 'free' ? {} : {
    subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future(),
    entitlements: [{ source: 'razorpay', tier, startsAt: new Date(Date.now() - DAY), expiresAt: future() }],
  }),
});

// A fixed, completed month so the test does not depend on today's date.
const MONTH = '2026-10';
const inMonth = (day) => new Date(Date.UTC(2026, 9, day, 10));

function forexTrade(user, profit, extra = {}) {
  const when = extra.when || inMonth(10);
  return {
    user: user._id, marketType: 'Forex', deletedAt: null, status: 'completed', type: 'BUY',
    pair: 'EURUSD', entryPrice: 1.1, exitPrice: 1.11, profit, emotionalTags: extra.emotionalTags || [],
    setupRules: extra.setupRules || [], effectiveTradeDate: when, tradeDate: when, createdAt: when,
  };
}

function indianTrade(user, profit, extra = {}) {
  const when = extra.when || inMonth(12);
  return {
    user: user._id, deletedAt: null, type: 'BUY', stockSymbol: 'NIFTY', instrumentType: 'OPTION',
    entryPrice: 100, exitPrice: 90, profit, emotionalTags: extra.emotionalTags || [],
    setupRules: extra.setupRules || [], effectiveTradeDate: when, tradeDate: when, createdAt: when,
  };
}

async function call(user, query = {}) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve({ status: this.statusCode, body }); },
    };
    getReportCard({ user, query }, res, (error) => resolve({ status: error.statusCode, error }));
  });
}

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
});
const cleanup = () => Promise.all([
  Trade.collection.deleteMany({ user: { $in: createdUsers } }),
  IndianTrade.collection.deleteMany({ user: { $in: createdUsers } }),
  MindScoreDaily.collection.deleteMany({ user: { $in: createdUsers } }),
]);
beforeEach(cleanup);
afterAll(async () => {
  await cleanup();
  await mongoose.disconnect();
});

test('Free is refused with an upgrade error; Starter, Pro and Elite get the card', async () => {
  const free = await call(tierUser('free'), { month: MONTH });
  expect(free.status).toBe(403);
  expect(free.error.errorCode).toBe('TIER_REQUIRED');
  for (const tier of ['starter', 'pro', 'elite']) {
    const { status, body } = await call(tierUser(tier), { month: MONTH });
    expect(status).toBe(200);
    expect(body.month).toBe(MONTH);
  }
});

test('Forex card: emotions cost, discipline %, Mind Score from the month', async () => {
  const user = tierUser('starter');
  await Trade.collection.insertMany([
    forexTrade(user, -300, { emotionalTags: ['Revenge'], setupRules: [{ label: 'Wait', followed: false }] }),
    forexTrade(user, -120, { emotionalTags: ['FOMO'], setupRules: [{ label: 'Wait', followed: true }] }),
    forexTrade(user, 500, { setupRules: [{ label: 'Wait', followed: true }] }),
    forexTrade(user, 999, { when: new Date(Date.UTC(2026, 10, 2)) }), // next month — not counted
  ]);
  await MindScoreDaily.collection.insertMany([
    { user: user._id, day: '2026-09-28', score: 55 },
    { user: user._id, day: '2026-10-15', score: 61 },
    { user: user._id, day: '2026-10-30', score: 66 },
    { user: user._id, day: '2026-11-03', score: 90 }, // after the month
  ]);

  const { status, body } = await call(user, { month: MONTH, marketType: 'Forex' });
  expect(status).toBe(200);
  expect(body).toMatchObject({
    monthLabel: 'October 2026', currency: '$', trades: 3, emotionsCost: 420,
    headline: 'Emotions cost you $420', disciplinePct: 67, mindScore: 66, mindScoreChange: 11, inProgress: false,
  });
});

test('markets are separate: the Indian card only sees Indian trades, in ₹', async () => {
  const user = tierUser('pro');
  await Trade.collection.insertMany([forexTrade(user, -300, { emotionalTags: ['Revenge'] })]);
  await IndianTrade.collection.insertMany([
    indianTrade(user, -8400, { emotionalTags: ['Revenge'] }),
    indianTrade(user, 2000),
    indianTrade(user, 1000),
  ]);
  const { body } = await call(user, { month: MONTH, marketType: 'Indian_Market' });
  expect(body).toMatchObject({ currency: '₹', trades: 3, emotionsCost: 8400, headline: 'Emotions cost you ₹8,400' });
});

test('another user\'s trades never appear', async () => {
  const me = tierUser('starter');
  const other = tierUser('starter');
  await Trade.collection.insertMany([forexTrade(other, -500, { emotionalTags: ['Fear'] })]);
  const { body } = await call(me, { month: MONTH });
  expect(body.trades).toBe(0);
  expect(body.emotionsCost).toBe(0);
  expect(body.insufficient).toBe(true);
});

test('month handling: future refused, bad format refused, current month is "so far"', async () => {
  const user = tierUser('starter');
  const next = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1)).toISOString().slice(0, 7);
  expect((await call(user, { month: next })).status).toBe(400);
  expect((await call(user, { month: '2026-13' })).status).toBe(400);
  expect((await call(user, { marketType: 'Crypto' })).status).toBe(400);
  const current = new Date().toISOString().slice(0, 7);
  const { status, body } = await call(user, { month: current });
  expect(status).toBe(200);
  expect(body.inProgress).toBe(true);
});
