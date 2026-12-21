'use strict';

// Trading DNA "Rebuild" against a real MongoDB. The generate reply is put
// straight into the app's cache, so it must be the plain report (bundle, ai,
// tierLevel at the top level), never a Mongoose document spread into JSON.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
// No Redis or BullMQ here: only the database round trip is under test.
jest.mock('../../queues/tradingDnaQueue', () => ({ enqueueTradingDnaJob: jest.fn(), getTradingDnaJobSnapshot: jest.fn() }));
jest.mock('../../utils/cacheUtils', () => ({ getTradeCacheVersion: jest.fn(async () => '3') }));
jest.mock('../../config/redis', () => ({ client: { get: jest.fn(), set: jest.fn(), del: jest.fn() }, isRedisReady: () => false }));

const mongoose = require('mongoose');
const TradingDnaReport = require('../../models/TradingDnaReport');
const repo = require('../../repositories/tradingDnaReport.repository');
const { attachStaleness } = require('../../services/tradingDnaService');

const userId = new mongoose.Types.ObjectId();

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
});
afterAll(async () => {
  await TradingDnaReport.collection.deleteMany({ user: userId });
  await mongoose.disconnect();
});

test('upsertReport returns a plain report that survives the reply annotation', async () => {
  const report = await repo.upsertReport({
    userId,
    marketType: 'Forex',
    periodType: '30d',
    windowStart: new Date(Date.now() - 30 * 86400000),
    windowEnd: new Date(),
    bundle: { sample: { totalTrades: 12 } },
    ai: { identity: { archetype: 'Patient' } },
    aiModel: 'test',
    promptVersion: 'v1',
    dataVersion: '3',
    tierLevel: 'full',
  });

  const reply = JSON.parse(JSON.stringify(await attachStaleness(report)));

  expect(reply.$__).toBeUndefined();
  expect(reply._doc).toBeUndefined();
  expect(reply.bundle).toEqual({ sample: { totalTrades: 12 } });
  expect(reply.ai.identity.archetype).toBe('Patient');
  expect(reply.tierLevel).toBe('full');
  expect(reply._id).toBeTruthy();
  expect(reply.meta).toEqual(expect.objectContaining({ dataVersion: '3' }));
});
