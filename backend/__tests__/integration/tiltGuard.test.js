'use strict';

// Tilt Guard against a real MongoDB: tier gating, "newest and recent" rule,
// market separation, daily cap, batch saves and the response field.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const mongoose = require('mongoose');
const Trade = require('../../models/Trade');
const IndianTrade = require('../../models/IndianTrade');
const UsageCounter = require('../../models/UsageCounter');
const { forSavedTrades } = require('../../services/tiltGuardService');
const { withQuota } = require('../../utils/tradeQuotaResponse');

const DAY = 86400000;
const HOUR = 3600000;
const future = () => new Date(Date.now() + 10 * DAY);
const created = [];
const tierUser = (tier, _id = new mongoose.Types.ObjectId()) => (created.push(_id), {
  _id,
  ...(tier === 'free' ? {} : {
    subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future(),
    entitlements: [{ source: 'razorpay', tier, startsAt: new Date(Date.now() - DAY), expiresAt: future() }],
  }),
});

// Insert trades oldest first, `msAgo` for each; returns the inserted docs.
async function insert(Model, user, profits, { market = 'Forex', startMsAgo = 30 * DAY, endMsAgo = HOUR } = {}) {
  const step = (startMsAgo - endMsAgo) / Math.max(1, profits.length - 1);
  const docs = profits.map((profit, i) => {
    const at = new Date(Date.now() - startMsAgo + i * step);
    return {
      _id: new mongoose.Types.ObjectId(), user: user._id, deletedAt: null, pair: 'NIFTY', profit,
      effectiveTradeDate: at, tradeDate: at, ...(market === 'Forex' ? { marketType: 'Forex', status: 'completed' } : {}),
    };
  });
  await Model.collection.insertMany(docs);
  return docs;
}

// History: three past "2 losses then next trade" with next = -1000, -2000, -2700.
const HISTORY = [-50, -50, -1000, 100, -50, -50, -2000, 100, -50, -50, -2700, 100];

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
});
afterAll(async () => {
  await Promise.all([
    Trade.collection.deleteMany({ user: { $in: created } }),
    IndianTrade.collection.deleteMany({ user: { $in: created } }),
    UsageCounter.collection.deleteMany({ user: { $in: created } }),
  ]);
  await mongoose.disconnect();
});

test('Pro: 2nd loss in a row returns the warning with the user\'s average', async () => {
  const user = tierUser('pro');
  const docs = await insert(IndianTrade, user, [...HISTORY, -300, -400], { market: 'Indian_Market' });
  const w = await forSavedTrades({ user, market: 'Indian_Market', trades: [docs[docs.length - 1]] });
  expect(w).toMatchObject({
    streak: 2, market: 'Indian_Market', dataBacked: true,
    text: 'Last 3 times, your next trade lost ₹1,900 avg. Take a break.',
  });
});

test('Free and Starter never get it', async () => {
  for (const tier of ['free', 'starter']) {
    const user = tierUser(tier);
    const docs = await insert(Trade, user, [...HISTORY, -300, -400]);
    expect(await forSavedTrades({ user, market: 'Forex', trades: [docs[docs.length - 1]] })).toBeNull();
  }
});

test('an old trade typed in later, or a save that is not the newest, never fires', async () => {
  const user = tierUser('pro');
  const old = await insert(Trade, user, [...HISTORY, -300, -400], { endMsAgo: 3 * DAY });
  expect(await forSavedTrades({ user, market: 'Forex', trades: [old[old.length - 1]] })).toBeNull();

  const user2 = tierUser('pro');
  const docs = await insert(Trade, user2, [...HISTORY, -300, -400, 50]);
  // Saving the -400 when a newer trade (the +50) already exists.
  expect(await forSavedTrades({ user: user2, market: 'Forex', trades: [docs[docs.length - 2]] })).toBeNull();
});

test('a winning save never fires', async () => {
  const user = tierUser('pro');
  const docs = await insert(Trade, user, [...HISTORY, -300, 400]);
  expect(await forSavedTrades({ user, market: 'Forex', trades: [docs[docs.length - 1]] })).toBeNull();
});

test('daily cap: at most 3 warnings a day per market', async () => {
  const user = tierUser('elite');
  const docs = await insert(Trade, user, [-1, -1, -1, -1, -1, -1]);
  const last = docs[docs.length - 1];
  const results = [];
  for (let i = 0; i < 4; i += 1) results.push(await forSavedTrades({ user, market: 'Forex', trades: [last] }));
  expect(results.filter(Boolean)).toHaveLength(3);
  expect(results[3]).toBeNull();
});

test('batch save (screenshot of several trades) and the response field', async () => {
  const user = tierUser('pro');
  const docs = await insert(IndianTrade, user, [...HISTORY, 200, -300, -400], { market: 'Indian_Market' });
  const batch = docs.slice(-3);
  const w = await forSavedTrades({ user, market: 'Indian_Market', trades: batch });
  expect(w).toMatchObject({ streak: 2, dataBacked: true });
  expect(withQuota({ _id: 'x' }, null, null, w).tiltGuard).toEqual(w);
  expect(withQuota({ _id: 'x' }, null)).toHaveProperty('tiltGuard', null);
});

test('bad input is safe', async () => {
  expect(await forSavedTrades({ user: null, market: 'Forex', trades: [{ profit: -1 }] })).toBeNull();
  expect(await forSavedTrades({ user: tierUser('pro'), market: 'Forex', trades: null })).toBeNull();
});
