'use strict';

// AI Pre-market Plan against real Mongo, Gemini mocked: saved once per day
// and market, tier gating, not-enough data, AI failure / made-up numbers.

const mockGenerate = jest.fn();
jest.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: jest.fn().mockImplementation(() => ({ getGenerativeModel: () => ({ generateContent: (...a) => mockGenerate(...a) }) })),
}));
jest.mock('../../utils/geminiCircuit', () => ({ guardedCall: ({ call }) => call({ onAttempts: () => {} }) }));
jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const mongoose = require('mongoose');
const { appConfig } = require('../../config');
const Trade = require('../../models/Trade');
const IndianTrade = require('../../models/IndianTrade');
const PremarketPlan = require('../../models/PremarketPlan');
const UsageCounter = require('../../models/UsageCounter');
const { getTodayPlan, parseBullets } = require('../../services/premarketPlanService');

const DAY = 86400000;
const future = () => new Date(Date.now() + 10 * DAY);
const created = [];
const tierUser = (tier, _id = new mongoose.Types.ObjectId()) => (created.push(_id), {
  _id,
  streaks: { timezone: 'UTC' },
  ...(tier === 'free' ? {} : {
    subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future(),
    entitlements: [{ source: 'razorpay', tier, startsAt: new Date(Date.now() - DAY), expiresAt: future() }],
  }),
});
const aiSays = (bullets) => mockGenerate.mockResolvedValue({ response: { candidates: [{ content: { parts: [{ text: JSON.stringify({ bullets }) }] } }] } });

// 13 morning trades (6 x -50) + 7 at 15:05 UTC (-100 each) over the last 2 weeks.
async function seed(Model, user, { count = 20 } = {}) {
  const docs = [];
  for (let i = 0; i < 13; i += 1) {
    const d = new Date(Date.now() - (2 + (i % 7)) * DAY); d.setUTCHours(9 + (i % 3), 5, 0, 0);
    docs.push({ profit: i < 6 ? -50 : 40, d });
  }
  for (let i = 0; i < 7; i += 1) {
    const d = new Date(Date.now() - (2 + i) * DAY); d.setUTCHours(15, 5, 0, 0);
    docs.push({ profit: -100, d });
  }
  await Model.collection.insertMany(docs.slice(0, count).map(({ profit, d }, i) => ({
    user: user._id, deletedAt: null, pair: `P${i % 9}`, profit, tradeDate: d, effectiveTradeDate: d,
    ...(Model === Trade ? { marketType: 'Forex', status: 'completed' } : {}),
  })));
}

let savedKey;
beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
  await PremarketPlan.syncIndexes();
  savedKey = appConfig.ai.geminiApiKey;
  appConfig.ai.geminiApiKey = 'test-key';
});
beforeEach(() => mockGenerate.mockReset());
afterAll(async () => {
  appConfig.ai.geminiApiKey = savedKey;
  await Promise.all([
    Trade.collection.deleteMany({ user: { $in: created } }),
    IndianTrade.collection.deleteMany({ user: { $in: created } }),
    PremarketPlan.deleteMany({ user: { $in: created } }),
    UsageCounter.collection.deleteMany({ user: { $in: created } }),
  ]);
  await mongoose.disconnect();
});

test('Pro: plan made once per day with the code-built headline; second view makes no AI call', async () => {
  const user = tierUser('pro');
  await seed(Trade, user);
  aiSays(['Stop new trades at 3 PM today.', 'Keep 70% of your focus on the morning.', 'Take a 15-minute break after 2 losses.']);
  const plan = await getTodayPlan({ user, market: 'Forex' });
  expect(plan).toMatchObject({ status: 'ready', fallback: false, headline: 'Today avoid trading after 3 PM: 70% of your losses are there.' });
  expect(plan.bullets).toHaveLength(3);
  const again = await getTodayPlan({ user, market: 'Forex' });
  expect(again).toMatchObject({ status: 'ready', headline: plan.headline, bullets: plan.bullets });
  expect(mockGenerate).toHaveBeenCalledTimes(1);
  expect(await PremarketPlan.countDocuments({ user: user._id })).toBe(1);
});

test('Free and Starter: locked, no AI call', async () => {
  for (const tier of ['free', 'starter']) {
    expect(await getTodayPlan({ user: tierUser(tier), market: 'Forex' })).toEqual({ status: 'locked', upgradeTier: 'pro' });
  }
  expect(mockGenerate).not.toHaveBeenCalled();
});

test('not enough trades -> how many more are needed', async () => {
  const user = tierUser('pro');
  await seed(IndianTrade, user, { count: 9 });
  expect(await getTodayPlan({ user, market: 'Indian_Market' })).toMatchObject({ status: 'not_enough', tradesNeeded: 6 });
  expect(mockGenerate).not.toHaveBeenCalled();
});

test('AI made-up numbers or failure -> fallback lines, not saved', async () => {
  const user = tierUser('elite');
  await seed(IndianTrade, user);
  aiSays(['You lose 92% after lunch.', 'Risk only 0.5% per trade.', 'Calm.']);
  const made = await getTodayPlan({ user, market: 'Indian_Market' });
  expect(made).toMatchObject({ status: 'ready', fallback: true });
  expect(made.bullets[0]).toBe('No new trades after 3 PM — set an alarm now.');
  mockGenerate.mockRejectedValueOnce(new Error('down'));
  expect((await getTodayPlan({ user, market: 'Indian_Market' })).fallback).toBe(true);
  expect(await PremarketPlan.countDocuments({ user: user._id })).toBe(0);
});

test('markets are separate; bad market is a 400', async () => {
  const user = tierUser('pro');
  await seed(Trade, user);
  aiSays(['Stop at 3 PM.', 'Skip late trades.', 'Check your list.']);
  expect((await getTodayPlan({ user, market: 'Forex' })).status).toBe('ready');
  expect((await getTodayPlan({ user, market: 'Indian_Market' })).status).toBe('not_enough');
  await expect(getTodayPlan({ user, market: 'Crypto' })).rejects.toMatchObject({ statusCode: 400 });
});

test('parseBullets cleans list markers and junk', () => {
  expect(parseBullets('{"bullets":["1. Stop at 3 PM", "- Skip late trades"]}')).toEqual(['Stop at 3 PM', 'Skip late trades']);
  expect(parseBullets('nope')).toEqual([]);
});
