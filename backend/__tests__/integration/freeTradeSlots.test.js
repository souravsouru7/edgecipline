'use strict';

// The free trade limit is off by default (logging is never paywalled).
// These tests cover the switch when it is on; cleared again after the file.
process.env.FREE_TRADE_LIMIT_ENFORCED = "true";
afterAll(() => { delete process.env.FREE_TRADE_LIMIT_ENFORCED; });

// Atomic free trade quota (Step 2, Task 11), against a real MongoDB.
// Before: count-then-insert let concurrent saves from a free account all pass.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../utils/postCommit', () => ({ invalidateTradeCachesBounded: jest.fn().mockResolvedValue(undefined) }));

const mongoose = require('mongoose');
const Trade = require('../../models/Trade');
const IndianTrade = require('../../models/IndianTrade');
const FreeTradeSlot = require('../../models/FreeTradeSlot');
const {
  FREE_TRADE_LIMIT,
  enforceFreeTradeSlots,
  rollbackFreeTradeInsert,
} = require('../../services/tradeQuotaService');

const freeUser = () => ({ _id: new mongoose.Types.ObjectId(), role: 'user', subscriptionStatus: 'inactive', subscriptionPlan: 'free' });
const premiumUser = () => ({ ...freeUser(), subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: new Date(Date.now() + 86400000) });

async function insertTrade(Model, user, extra = {}) {
  const doc = { _id: new mongoose.Types.ObjectId(), user: user._id, pair: 'EURUSD', ...extra };
  await Model.collection.insertOne(doc);
  return doc;
}

// A save = insert, then atomic enforcement, rollback on failure (what the
// controllers do).
async function save(Model, market, user, count = 1) {
  const trades = [];
  for (let i = 0; i < count; i += 1) trades.push(await insertTrade(Model, user));
  const outcome = await enforceFreeTradeSlots({ user, market, trades });
  if (!outcome.ok) {
    await rollbackFreeTradeInsert({ user, market, tradeIds: trades.map((t) => t._id) });
    return { ok: false, error: outcome.error };
  }
  return { ok: true };
}

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
  await FreeTradeSlot.syncIndexes();
});
beforeEach(async () => {
  await Promise.all([Trade.collection.deleteMany({}), IndianTrade.collection.deleteMany({}), FreeTradeSlot.deleteMany({})]);
});
afterAll(async () => {
  await mongoose.disconnect();
});

test('the limit under test is the configured free limit (2)', () => {
  expect(FREE_TRADE_LIMIT).toBe(2);
});

test.each([2, 5, 10])('%i concurrent saves from a fresh free account: exactly the limit succeed', async (n) => {
  const user = freeUser();
  const results = await Promise.all(Array.from({ length: n }, () => save(Trade, 'Forex', user)));
  expect(results.filter((r) => r.ok)).toHaveLength(FREE_TRADE_LIMIT);
  expect(await Trade.countDocuments({ user: user._id })).toBe(FREE_TRADE_LIMIT);
  expect(await FreeTradeSlot.countDocuments({ user: user._id, market: 'Forex' })).toBe(FREE_TRADE_LIMIT);
});

test('a user at 1 of 2 racing 5 saves ends at exactly 2 trades', async () => {
  const user = freeUser();
  await save(Trade, 'Forex', user);
  const results = await Promise.all(Array.from({ length: 5 }, () => save(Trade, 'Forex', user)));
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(await Trade.countDocuments({ user: user._id })).toBe(2);
});

test('rejections carry the unchanged 402 TRADE_LIMIT_REACHED shape shipped apps handle', async () => {
  const user = freeUser();
  await save(Trade, 'Forex', user);
  await save(Trade, 'Forex', user);
  const third = await save(Trade, 'Forex', user);
  expect(third.ok).toBe(false);
  expect(third.error).toMatchObject({
    statusCode: 402,
    errorCode: 'TRADE_LIMIT_REACHED',
    details: { quota: expect.objectContaining({ market: 'Forex', limit: 2, used: 2, remaining: 0, exhausted: true }), requested: 1 },
  });
});

test('Indian market has its own allowance', async () => {
  const user = freeUser();
  const results = await Promise.all(Array.from({ length: 4 }, () => save(IndianTrade, 'Indian_Market', user)));
  expect(results.filter((r) => r.ok)).toHaveLength(2);
  expect((await save(Trade, 'Forex', user)).ok).toBe(true);
});

test('a batch is all-or-nothing: 2 trades with 1 slot left inserts nothing', async () => {
  const user = freeUser();
  await save(Trade, 'Forex', user);
  const batch = await save(Trade, 'Forex', user, 2);
  expect(batch.ok).toBe(false);
  expect(batch.error.details.requested).toBe(2);
  expect(await Trade.countDocuments({ user: user._id })).toBe(1);
  expect(await FreeTradeSlot.countDocuments({ user: user._id })).toBe(1);
});

test('soft-deleted trades keep their slot (lifetime rule unchanged)', async () => {
  const user = freeUser();
  await insertTrade(Trade, user, { deletedAt: new Date() });
  await insertTrade(Trade, user);
  expect((await save(Trade, 'Forex', user)).ok).toBe(false);
});

test('multi-trade ghost rows do not consume a slot', async () => {
  const user = freeUser();
  await insertTrade(Trade, user, { parsedData: { multiTradeGhost: true } });
  const results = await Promise.all([save(Trade, 'Forex', user), save(Trade, 'Forex', user)]);
  expect(results.every((r) => r.ok)).toBe(true);
});

test('re-enforcing the same trade (idempotent replay / duplicate path) does not use another slot', async () => {
  const user = freeUser();
  const trade = await insertTrade(Trade, user);
  expect((await enforceFreeTradeSlots({ user, market: 'Forex', trades: [trade] })).ok).toBe(true);
  expect((await enforceFreeTradeSlots({ user, market: 'Forex', trades: [trade] })).ok).toBe(true);
  expect(await FreeTradeSlot.countDocuments({ user: user._id })).toBe(1);
});

test('a slot held by a hard-deleted trade is taken over', async () => {
  const user = freeUser();
  await save(Trade, 'Forex', user);
  await save(Trade, 'Forex', user);
  // Both trades removed outright (e.g. data cleanup), slots remain.
  await Trade.collection.deleteMany({ user: user._id });
  const results = await Promise.all([save(Trade, 'Forex', user), save(Trade, 'Forex', user), save(Trade, 'Forex', user)]);
  expect(results.filter((r) => r.ok)).toHaveLength(2);
  expect(await Trade.countDocuments({ user: user._id })).toBe(2);
});

test('existing users with legacy trades and no slot rows are counted correctly (no backfill needed)', async () => {
  const user = freeUser();
  await insertTrade(Trade, user); // pre-deploy trade, no slot row
  expect((await save(Trade, 'Forex', user)).ok).toBe(true);
  expect((await save(Trade, 'Forex', user)).ok).toBe(false);
});

test('premium users are never limited and claim no slots', async () => {
  const user = premiumUser();
  const results = await Promise.all(Array.from({ length: 5 }, () => save(Trade, 'Forex', user)));
  expect(results.every((r) => r.ok)).toBe(true);
  expect(await FreeTradeSlot.countDocuments({ user: user._id })).toBe(0);
});
