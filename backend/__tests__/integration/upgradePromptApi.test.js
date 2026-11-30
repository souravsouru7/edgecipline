'use strict';

// Upgrade prompts against a real MongoDB: history lookup, daily cap,
// market currency and tier gating. forSavedTrades is what every trade-save
// path calls (through upgradePromptBounded).

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const mongoose = require('mongoose');
const Trade = require('../../models/Trade');
const IndianTrade = require('../../models/IndianTrade');
const UsageCounter = require('../../models/UsageCounter');
const { forSavedTrades } = require('../../services/upgradePromptService');
const { withQuota } = require('../../utils/tradeQuotaResponse');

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
const saved = (profit, extra = {}) => ({ _id: new mongoose.Types.ObjectId(), profit, emotionalTags: [], mistakeTag: '', ...extra });
const forex = (user, profit, daysAgo = 3) => ({
  user: user._id, marketType: 'Forex', deletedAt: null, status: 'completed', pair: 'EURUSD', profit,
  effectiveTradeDate: new Date(Date.now() - daysAgo * DAY), tradeDate: new Date(Date.now() - daysAgo * DAY),
});

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
});
const cleanup = () => Promise.all([
  Trade.collection.deleteMany({ user: { $in: created } }),
  IndianTrade.collection.deleteMany({ user: { $in: created } }),
  UsageCounter.collection.deleteMany({ user: { $in: created } }),
]);
afterAll(async () => {
  await cleanup();
  await mongoose.disconnect();
});

test('Starter revenge loss gets the prompt once a day', async () => {
  const user = tierUser('starter');
  const first = await forSavedTrades({ user, market: 'Indian_Market', trades: [saved(-2300, { emotionalTags: ['Revenge'] })] });
  expect(first).toMatchObject({ kind: 'revenge', title: 'This cost ₹2,300.', upgradeTier: 'pro' });
  const second = await forSavedTrades({ user, market: 'Indian_Market', trades: [saved(-900, { emotionalTags: ['Revenge'] })] });
  expect(second).toBeNull();
});

test('Free gets it too; Pro and Elite never do', async () => {
  const trades = [saved(-500, { emotionalTags: ['Revenge'] })];
  expect((await forSavedTrades({ user: tierUser('free'), market: 'Forex', trades }))?.title).toBe('This cost $500.');
  expect(await forSavedTrades({ user: tierUser('pro'), market: 'Forex', trades })).toBeNull();
  expect(await forSavedTrades({ user: tierUser('elite'), market: 'Forex', trades })).toBeNull();
});

test('big loss is measured against the user\'s own past losses in that market', async () => {
  const user = tierUser('starter');
  await Trade.collection.insertMany([-100, -120, -80, -100, -100, 300].map((p, i) => forex(user, p, i + 1)));
  const big = await forSavedTrades({ user, market: 'Forex', trades: [saved(-400)] });
  expect(big).toMatchObject({ kind: 'big_loss', amount: 400, multiple: 4 });
  // A normal loss the next time is not "big"; the cap also blocks a repeat.
  const normal = await forSavedTrades({ user: tierUser('starter'), market: 'Forex', trades: [saved(-120)] });
  expect(normal).toBeNull();
});

test('another user\'s or another market\'s losses never count as history', async () => {
  const me = tierUser('starter');
  const other = tierUser('starter');
  await Trade.collection.insertMany([-100, -100, -100, -100, -100].map((p, i) => forex(other, p, i + 1)));
  await Trade.collection.insertMany([-100, -100, -100, -100, -100].map((p, i) => forex(me, p, i + 1)));
  // My Indian trade: no Indian history → no big-loss prompt.
  expect(await forSavedTrades({ user: me, market: 'Indian_Market', trades: [saved(-5000)] })).toBeNull();
});

test('a winning trade never prompts, and the response field is always present', async () => {
  expect(await forSavedTrades({ user: tierUser('starter'), market: 'Forex', trades: [saved(800, { emotionalTags: ['Revenge'] })] })).toBeNull();
  const body = withQuota({ _id: 'x', profit: 1 }, { quota: null, showLastFreeTradeSheet: false });
  expect(body).toHaveProperty('upgradePrompt', null);
  expect(withQuota({ _id: 'x' }, null, { kind: 'revenge' }).upgradePrompt).toEqual({ kind: 'revenge' });
});

test('bad input is safe', async () => {
  expect(await forSavedTrades({ user: null, market: 'Forex', trades: [saved(-1)] })).toBeNull();
  expect(await forSavedTrades({ user: tierUser('starter'), market: 'Forex', trades: null })).toBeNull();
});
