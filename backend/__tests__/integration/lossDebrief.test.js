'use strict';

// AI Loss Debrief against real Mongo with Gemini mocked: saved once, tier
// gating, caps, AI failure fallback + refund, ownership.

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
const UsageCounter = require('../../models/UsageCounter');
const { debriefSavedTrades, ensureDebrief, keysFor } = require('../../services/lossDebriefService');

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
const aiSays = (obj) => mockGenerate.mockResolvedValue({ response: { candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] } });

async function trade(Model, user, profit, extra = {}) {
  const _id = new mongoose.Types.ObjectId();
  await Model.collection.insertOne({
    _id, user: user._id, deletedAt: null, pair: 'NIFTY', profit, mistakeTag: 'Moved stop loss',
    effectiveTradeDate: new Date(), tradeDate: new Date(), ...(Model === Trade ? { marketType: 'Forex', status: 'completed' } : {}), ...extra,
  });
  return _id;
}

let savedKey;
beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
  savedKey = appConfig.ai.geminiApiKey;
  appConfig.ai.geminiApiKey = 'test-key';
});
beforeEach(() => mockGenerate.mockReset());
afterAll(async () => {
  appConfig.ai.geminiApiKey = savedKey;
  await Promise.all([
    Trade.collection.deleteMany({ user: { $in: created } }),
    IndianTrade.collection.deleteMany({ user: { $in: created } }),
    UsageCounter.collection.deleteMany({ user: { $in: created } }),
  ]);
  await mongoose.disconnect();
});

test('Pro losing trade: debrief made once, saved, second open makes no AI call', async () => {
  const user = tierUser('pro');
  const id = await trade(IndianTrade, user, -1200);
  aiSays({ why: 'You moved your stop and turned a small loss into a big one.', next: 'Set the stop before entry and leave it.' });
  const first = await ensureDebrief({ user, market: 'Indian_Market', tradeId: id });
  expect(first).toMatchObject({ status: 'ready', fallback: false, why: expect.stringContaining('moved your stop') });
  const doc = await IndianTrade.findById(id).lean();
  expect(doc.lossDebrief).toMatchObject({ why: first.why, next: first.next });
  const again = await ensureDebrief({ user, market: 'Indian_Market', tradeId: id });
  expect(again).toMatchObject({ status: 'ready', why: first.why });
  expect(mockGenerate).toHaveBeenCalledTimes(1);
  // The prompt carried the trade's own facts.
  expect(JSON.stringify(mockGenerate.mock.calls[0][0])).toContain('Moved stop loss');
});

test('Free and Starter: locked, no AI call; winning trade: none', async () => {
  for (const tier of ['free', 'starter']) {
    const user = tierUser(tier);
    const id = await trade(Trade, user, -300);
    expect(await ensureDebrief({ user, market: 'Forex', tradeId: id })).toEqual({ status: 'locked', upgradeTier: 'pro' });
  }
  const pro = tierUser('pro');
  expect(await ensureDebrief({ user: pro, market: 'Forex', tradeId: await trade(Trade, pro, 250) })).toEqual({ status: 'none' });
  expect(mockGenerate).not.toHaveBeenCalled();
});

test('daily cap: over the limit gives status limit with the no-AI lines', async () => {
  const user = tierUser('pro');
  const k = keysFor(new Date());
  await UsageCounter.collection.insertOne({ user: user._id, key: k.dayKey, count: 15, expiresAt: future() });
  const res = await ensureDebrief({ user, market: 'Forex', tradeId: await trade(Trade, user, -100) });
  expect(res).toMatchObject({ status: 'limit', fallback: true, why: expect.stringContaining('Moved stop loss') });
  expect(mockGenerate).not.toHaveBeenCalled();
});

test('AI failure or junk: fallback shown, not saved, slot given back', async () => {
  const user = tierUser('elite');
  const id = await trade(Trade, user, -100);
  mockGenerate.mockRejectedValueOnce(new Error('boom'));
  const res = await ensureDebrief({ user, market: 'Forex', tradeId: id });
  expect(res).toMatchObject({ status: 'ready', fallback: true });
  mockGenerate.mockResolvedValueOnce({ response: { candidates: [{ content: { parts: [{ text: 'no json here' }] } }] } });
  expect((await ensureDebrief({ user, market: 'Forex', tradeId: id })).fallback).toBe(true);
  expect((await Trade.findById(id).lean()).lossDebrief).toBeUndefined();
  const k = keysFor(new Date());
  const day = await UsageCounter.findOne({ user: user._id, key: k.dayKey }).lean();
  expect(day.count).toBe(0);
});

test('another user\'s trade -> 404', async () => {
  const owner = tierUser('pro');
  const id = await trade(Trade, owner, -100);
  await expect(ensureDebrief({ user: tierUser('pro'), market: 'Forex', tradeId: id })).rejects.toMatchObject({ statusCode: 404 });
});

test('after save: debriefs each new losing trade (max 5), skips winners and lower tiers', async () => {
  const user = tierUser('pro');
  const ids = [await trade(Trade, user, -10), await trade(Trade, user, 20), await trade(Trade, user, -30)];
  aiSays({ why: 'Why line.', next: 'Next line.' });
  const made = await debriefSavedTrades({ user, market: 'Forex', trades: [{ _id: ids[0], profit: -10 }, { _id: ids[1], profit: 20 }, { _id: ids[2], profit: -30 }] });
  expect(made).toBe(2);
  expect(mockGenerate).toHaveBeenCalledTimes(2);
  expect(await debriefSavedTrades({ user: tierUser('starter'), market: 'Forex', trades: [{ _id: ids[0], profit: -10 }] })).toBe(0);
});
