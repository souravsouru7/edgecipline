'use strict';

// Free AI Leak Scan over HTTP (real Mongo, real multipart upload, AI mocked).

const express = require('express');
const request = require('supertest');
const sharp = require('sharp');

const mockExtract = jest.fn();
jest.mock('../../services/aiExtractionService', () => ({
  extractTradeWithGeminiVision: (...args) => mockExtract(...args),
}));
jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../middleware/rateLimiter', () => ({
  statusRateLimiter: (_q, _s, n) => n(),
  uploadRateLimiter: (_q, _s, n) => n(),
}));
jest.mock('../../middleware/authMiddleware', () => ({
  protect: async (req, res, next) => {
    const id = req.headers['x-test-user'];
    if (!id) return res.status(401).json({ message: 'No token provided', errorCode: 'AUTH_REQUIRED' });
    req.user = await require('../../models/Users').findById(id).lean();
    return next();
  },
}));

const mongoose = require('mongoose');
const User = require('../../models/Users');
const LeakScan = require('../../models/LeakScan');
const UsageCounter = require('../../models/UsageCounter');
const IndianTrade = require('../../models/IndianTrade');
const { COUNTER_KEY, LOCK_KEY } = require('../../services/leakScanService');

const DAY = 86400000;
const created = [];
let png;

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/leak-scan', require('../../routes/leakScanRoutes'));
  app.use((error, _req, res, _next) => {
    res.status(error.statusCode || 500).json({ message: error.message, errorCode: error.errorCode, details: error.details });
  });
  return app;
}

async function makeUser(doc = {}) {
  const _id = new mongoose.Types.ObjectId();
  created.push(_id);
  await User.collection.insertOne({ _id, name: 'L', email: `${_id}@leak-scan.local`, role: 'user', createdAt: new Date(), ...doc });
  return String(_id);
}

const paidDoc = (tier) => ({
  subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: new Date(Date.now() + 20 * DAY),
  entitlements: [{ source: 'razorpay', tier, startsAt: new Date(Date.now() - DAY), expiresAt: new Date(Date.now() + 20 * DAY) }],
});
const proUser = () => makeUser(paidDoc('pro'));
const setPlan = (userId, doc) => User.collection.updateOne({ _id: new mongoose.Types.ObjectId(userId) }, { $set: doc });
const getScan = (userId) => request(makeApp()).get('/api/leak-scan').set('x-test-user', userId);

// One screenshot's worth: losses 100,100,100 and one 500 -> 400 leaked.
const MONTH = {
  pair: 'NIFTY', profit: 200,
  trades: [
    { pair: 'NIFTY', profit: 200 }, { pair: 'NIFTY', profit: -100 }, { pair: 'NIFTY', profit: -100 },
    { pair: 'NIFTY', profit: -100 }, { pair: 'NIFTY', profit: -500 },
  ],
};

const scan = (userId, n = 1, market = 'Indian_Market') => {
  let req = request(makeApp()).post('/api/leak-scan').set('x-test-user', userId).field('marketType', market);
  for (let i = 0; i < n; i += 1) req = req.attach('images', png, `shot${i}.png`);
  return req;
};

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
  png = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#ffffff' } }).png().toBuffer();
});
beforeEach(() => mockExtract.mockReset());
afterAll(async () => {
  await Promise.all([
    User.collection.deleteMany({ _id: { $in: created } }),
    LeakScan.deleteMany({ user: { $in: created } }),
    UsageCounter.deleteMany({ user: { $in: created } }),
    IndianTrade.collection.deleteMany({ user: { $in: created } }),
  ]);
  await mongoose.disconnect();
});

test('logged out -> 401, no AI call', async () => {
  const res = await request(makeApp()).post('/api/leak-scan').field('marketType', 'Indian_Market').attach('images', png, 'a.png');
  expect(res.status).toBe(401);
  const get = await request(makeApp()).get('/api/leak-scan');
  expect(get.status).toBe(401);
  expect(mockExtract).not.toHaveBeenCalled();
});

test('Free user: sees the total and leak names, never the amounts; one scan per 30 days', async () => {
  const userId = await makeUser();
  mockExtract.mockResolvedValue(MONTH);
  const res = await scan(userId);
  expect(res.status).toBe(201);
  const s = res.body.scan;
  expect(s).toMatchObject({ currency: 'INR', totalCost: 400, tradesRead: 5, detailsLocked: true, upgradeTier: 'pro' });
  expect(s.leaks).toEqual([{ kind: 'held_loser', label: expect.any(String), count: 1 }]);
  expect(JSON.stringify(s)).not.toMatch(/"cost"|"trades"|totalLoss/);
  expect(mockExtract).toHaveBeenCalledWith(null, expect.objectContaining({ aiFeature: 'leak_scan', marketType: 'Indian_Market' }));
  expect(res.body.quota).toMatchObject({ remaining: 0, nextScanAt: expect.any(String) });

  const again = await scan(userId);
  expect(again.status).toBe(429);
  expect(again.body.errorCode).toBe('LEAK_SCAN_LIMIT');
  expect(mockExtract).toHaveBeenCalledTimes(1);

  // Reload shows the saved result, still shaped.
  const latest = await request(makeApp()).get('/api/leak-scan').set('x-test-user', userId);
  expect(latest.body.scan).toMatchObject({ totalCost: 400, detailsLocked: true });
  expect(JSON.stringify(latest.body.scan)).not.toMatch(/"cost"/);
});

test('Pro user: full breakdown with amounts and trades', async () => {
  const userId = await proUser();
  mockExtract.mockResolvedValue(MONTH);
  const res = await scan(userId);
  expect(res.status).toBe(201);
  expect(res.body.scan).toMatchObject({ detailsLocked: false, totalCost: 400, totalLoss: 800 });
  expect(res.body.scan.leaks[0]).toMatchObject({ kind: 'held_loser', cost: 400, trades: [expect.objectContaining({ profit: -500 })] });
});

test.each([['free', 1], ['starter', 2], ['pro', 4], ['elite', 8]])('%s gets %i scans per window', async (tier, scans) => {
  const userId = await makeUser(tier === 'free' ? {} : paidDoc(tier));
  mockExtract.mockResolvedValue(MONTH);
  expect((await getScan(userId)).body.quota).toMatchObject({ tier, limit: scans, used: 0, remaining: scans, nextScanAt: null });
  for (let i = 1; i <= scans; i += 1) {
    const res = await scan(userId);
    expect(res.status).toBe(201);
    expect(res.body.quota.remaining).toBe(scans - i);
  }
  const over = await scan(userId);
  expect(over.status).toBe(429);
  expect(over.body.errorCode).toBe('LEAK_SCAN_LIMIT');
  expect(/free/i.test(over.body.message)).toBe(tier === 'free');
  expect(mockExtract).toHaveBeenCalledTimes(scans);
});

test('upgrade opens more scans and the old result; downgrade locks both, never below zero', async () => {
  const userId = await makeUser();
  mockExtract.mockResolvedValue(MONTH);
  await scan(userId);
  expect((await getScan(userId)).body).toMatchObject({
    scan: { detailsLocked: true }, quota: { remaining: 0, moreScans: { tier: 'starter', scans: 2 } },
  });

  await setPlan(userId, paidDoc('pro'));
  expect((await getScan(userId)).body).toMatchObject({
    scan: { detailsLocked: false }, quota: { limit: 4, used: 1, remaining: 3, nextScanAt: null },
  });
  expect((await scan(userId)).status).toBe(201);
  expect((await scan(userId)).status).toBe(201);

  await setPlan(userId, paidDoc('starter'));
  const down = (await getScan(userId)).body;
  expect(down).toMatchObject({ scan: { detailsLocked: true }, quota: { limit: 2, used: 3, remaining: 0, nextScanAt: expect.any(String) } });
  expect(JSON.stringify(down.scan)).not.toMatch(/"cost"/);
});

test('7-day Pro taste: Pro scans while it lasts, Starter after', async () => {
  const userId = await makeUser({ ...paidDoc('starter'), proTaste: { startsAt: new Date(Date.now() - DAY), endsAt: new Date(Date.now() + DAY) } });
  expect((await getScan(userId)).body.quota).toMatchObject({ tier: 'pro', proTaste: true, limit: 4 });
  await setPlan(userId, { proTaste: { startsAt: new Date(Date.now() - 8 * DAY), endsAt: new Date(Date.now() - DAY) } });
  expect((await getScan(userId)).body.quota).toMatchObject({ tier: 'starter', proTaste: false, limit: 2 });
});

test('Elite has nothing to upgrade to', async () => {
  const userId = await makeUser(paidDoc('elite'));
  expect((await getScan(userId)).body.quota.moreScans).toBeNull();
});

test('AI could not read anything -> 422 and the free scan is given back', async () => {
  const userId = await makeUser();
  mockExtract.mockResolvedValue(null);
  const res = await scan(userId, 2);
  expect(res.status).toBe(422);
  expect(res.body.errorCode).toBe('LEAK_SCAN_UNREADABLE');
  expect(mockExtract).toHaveBeenCalledTimes(2);
  const row = await UsageCounter.findOne({ user: userId, key: COUNTER_KEY }).lean();
  expect(row.count).toBe(0);
  mockExtract.mockResolvedValue(MONTH);
  expect((await scan(userId)).status).toBe(201);
});

test('too few trades -> 422 and slot given back; saved journal trades are added', async () => {
  const userId = await makeUser();
  mockExtract.mockResolvedValue({ pair: 'NIFTY', profit: -100, trades: [{ pair: 'NIFTY', profit: -100 }, { pair: 'NIFTY', profit: 50 }] });
  const few = await scan(userId);
  expect(few.status).toBe(422);
  expect(few.body.errorCode).toBe('LEAK_SCAN_TOO_FEW_TRADES');

  // Journal has 3 more trades this month -> 5 in total.
  const now = Date.now();
  await IndianTrade.collection.insertMany([-100, -100, -500].map((profit, i) => ({
    user: new mongoose.Types.ObjectId(userId), pair: 'BANKNIFTY', profit, deletedAt: null,
    tradeDate: new Date(now - (i + 1) * DAY), effectiveTradeDate: new Date(now - (i + 1) * DAY),
  })));
  const ok = await scan(userId);
  expect(ok.status).toBe(201);
  expect(ok.body.scan).toMatchObject({ tradesRead: 5, tradesFromJournal: 3, tradesFromScreenshots: 2 });
});

const counterRow = (userId) => UsageCounter.findOne({ user: userId, key: COUNTER_KEY }).lean();
const putCounter = (userId, doc) => UsageCounter.collection.insertOne({ user: new mongoose.Types.ObjectId(userId), key: COUNTER_KEY, ...doc });

test('an ended window Mongo has not deleted yet does not refuse the scan', async () => {
  const userId = await makeUser();
  await putCounter(userId, { count: 1, expiresAt: new Date(Date.now() - 1000) });
  expect((await getScan(userId)).body.quota.remaining).toBe(1);
  mockExtract.mockResolvedValue(MONTH);
  expect((await scan(userId)).status).toBe(201);
  expect((await counterRow(userId)).expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * DAY);
});

test('a given-back scan does not start the 30 days', async () => {
  const userId = await makeUser();
  await putCounter(userId, { count: 0, expiresAt: new Date(Date.now() + DAY) });
  mockExtract.mockResolvedValue(MONTH);
  expect((await scan(userId)).status).toBe(201);
  expect((await counterRow(userId)).expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * DAY);
});

test('one scan at a time: the second is refused and uses nothing, then it is free again', async () => {
  const userId = await proUser();
  let release;
  const started = new Promise((resolve) => {
    mockExtract.mockImplementationOnce(() => { resolve(); return new Promise((r) => { release = () => r(MONTH); }); });
  });
  const first = scan(userId).then((r) => r);
  await started;
  const second = await scan(userId);
  expect(second.status).toBe(409);
  expect(second.body.errorCode).toBe('LEAK_SCAN_RUNNING');
  expect(mockExtract).toHaveBeenCalledTimes(1);
  release();
  expect((await first).body.quota).toMatchObject({ used: 1, remaining: 3 });

  mockExtract.mockResolvedValue(MONTH);
  expect((await scan(userId)).status).toBe(201);
});

test('a refused scan (limit or unreadable) also frees the lock', async () => {
  const userId = await makeUser();
  mockExtract.mockResolvedValue(null);
  expect((await scan(userId)).status).toBe(422);
  mockExtract.mockResolvedValue(MONTH);
  expect((await scan(userId)).status).toBe(201);
  expect((await scan(userId)).status).toBe(429);
  expect((await UsageCounter.findOne({ user: userId, key: LOCK_KEY }).lean()).count).toBe(0);
});

test('keeps the latest result of each market; scan is the newest', async () => {
  const userId = await proUser();
  mockExtract.mockResolvedValue(MONTH);
  expect((await getScan(userId)).body).toMatchObject({ scan: null, scans: {} });
  await scan(userId, 1, 'Indian_Market');
  await scan(userId, 1, 'Forex');
  const { body } = await getScan(userId);
  expect(body.scan.marketType).toBe('Forex');
  expect(body.scans.Forex.currency).toBe('USD');
  expect(body.scans.Indian_Market.currency).toBe('INR');
});

test('wrong market screenshot -> 422 with the extractor message, slot given back', async () => {
  const userId = await makeUser();
  mockExtract.mockRejectedValue(Object.assign(new Error('Wrong screenshot type.'), { code: 'WRONG_MARKET_TYPE' }));
  const res = await scan(userId, 1, 'Forex');
  expect(res.status).toBe(422);
  expect(res.body.errorCode).toBe('WRONG_MARKET_TYPE');
  const row = await UsageCounter.findOne({ user: userId, key: COUNTER_KEY }).lean();
  expect(row.count).toBe(0);
});

test('bad input: no market, too many images, not an image', async () => {
  const userId = await makeUser();
  const noMarket = await request(makeApp()).post('/api/leak-scan').set('x-test-user', userId).attach('images', png, 'a.png');
  expect(noMarket.status).toBe(400);
  expect((await scan(userId, 11)).status).toBe(400);
  const junk = await request(makeApp()).post('/api/leak-scan').set('x-test-user', userId).field('marketType', 'Forex').attach('images', Buffer.from('not an image'), 'a.png');
  expect(junk.status).toBe(400);
  expect(mockExtract).not.toHaveBeenCalled();
});

test('trade times from the screenshots let the scan find revenge trades', async () => {
  const userId = await proUser();
  const row = (profit, quantity, tradeDate, tradeTime) => ({ pair: 'EURUSD', profit, quantity, tradeDate, tradeTime });
  mockExtract.mockResolvedValue({ trades: [
    row(22, 0.1, '2026-12-02', '09:14'), row(17, 0.1, '2026-12-03', '10:40'),
    row(-19, 0.1, '2026-12-08', '09:32'), row(-84, 0.3, '2026-12-08', '09:51'),
    row(25, 0.1, '2026-12-10', '14:20'),
  ] });
  const res = await scan(userId);
  expect(res.status).toBe(201);
  expect(res.body.scan.leaks).toEqual([expect.objectContaining({ kind: 'revenge', count: 1, cost: 84 })]);
  expect(mockExtract).toHaveBeenCalledWith(null, expect.objectContaining({ readTradeTime: true }));
});
