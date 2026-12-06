'use strict';

// GET /api/reports/execution against a real MongoDB (Phase 3, T11): tiers,
// market isolation, period filtering, user isolation, input validation.
// Trades are inserted raw (the endpoint only reads).

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const mongoose = require('mongoose');
const Trade = require('../../models/Trade');
const IndianTrade = require('../../models/IndianTrade');
const { getExecutionReport } = require('../../controllers/executionReportController');

const DAY = 86400000;
const ago = (days) => new Date(Date.now() - days * DAY);
const future = () => new Date(Date.now() + 10 * DAY);
const createdUsers = [];
const tierUser = (tier, _id = new mongoose.Types.ObjectId()) => (createdUsers.push(_id), {
  _id,
  ...(tier === 'free' ? {} : {
    subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future(),
    entitlements: [{ source: 'razorpay', tier, startsAt: new Date(Date.now() - DAY), expiresAt: future() }],
  }),
});

function forexTrade(user, overrides = {}) {
  return {
    user: user._id, marketType: 'Forex', deletedAt: null, status: 'completed', type: 'BUY',
    pair: 'EURUSD', entryPrice: 1.1, stopLoss: 1.095, takeProfit: 1.11, exitPrice: 1.11,
    profit: 98, commission: -2, swap: 0, strategy: 'Breakout', session: 'London', tradeQuality: 'Great',
    effectiveTradeDate: ago(2), tradeDate: ago(2), createdAt: ago(2),
    ...overrides,
  };
}

function indianTrade(user, overrides = {}) {
  return {
    user: user._id, deletedAt: null, type: 'BUY', stockSymbol: 'NIFTY', instrumentType: 'OPTION',
    entryPrice: 100, stopLoss: 90, takeProfit: 130, exitPrice: 130, profit: 3000, brokerage: 40, sttTaxes: 10,
    strategy: 'ORB', session: 'Opening', tradeQuality: 'Average',
    effectiveTradeDate: ago(3), tradeDate: ago(3), createdAt: ago(3),
    ...overrides,
  };
}

async function call(user, query = {}) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve({ status: this.statusCode, body }); },
    };
    getExecutionReport({ user, query }, res, (error) => resolve({ status: error.statusCode, error }));
  });
}

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
});
// Only this suite's users are cleaned up (the test database is shared).
const cleanup = () => Promise.all([
  Trade.collection.deleteMany({ user: { $in: createdUsers } }),
  IndianTrade.collection.deleteMany({ user: { $in: createdUsers } }),
]);
beforeEach(cleanup);
afterAll(async () => {
  await cleanup();
  await mongoose.disconnect();
});

describe('entitlement levels', () => {
  async function seed(user) {
    await Trade.collection.insertMany([
      forexTrade(user),
      forexTrade(user, { profit: -52, exitPrice: 1.095, strategy: 'Reversal', session: 'New York', tradeQuality: 'Poor', effectiveTradeDate: ago(4) }),
      forexTrade(user, { profit: 0, exitPrice: 1.1, tradeQuality: '', strategy: '', session: '', effectiveTradeDate: ago(5) }),
    ]);
  }

  test.each([['free'], ['starter']])('%s → basic', async (tier) => {
    const user = tierUser(tier);
    await seed(user);
    const { status, body } = await call(user, { marketType: 'Forex', period: '30d' });
    expect(status).toBe(200);
    expect(body.level).toBe('basic');
    expect(body.qualityDistribution.Great.count).toBe(1);
    expect(body.riskReward.avgPlannedRR).toBe(2);
    expect(body.breakeven).toEqual({ count: 1, rate: 33.3, closedTrades: 3 });
    expect(body.costDrag.totalFees).toBe(6);
    for (const key of ['bySetup', 'bySession', 'stopLoss', 'takeProfit', 'trades']) expect(body[key]).toBeNull();
    expect(body.tierLimits).toEqual(expect.objectContaining({ level: 'basic', upgradeTier: 'pro' }));
  });

  test('pro → advanced (breakdowns + adherence, no table)', async () => {
    const user = tierUser('pro');
    await seed(user);
    const { body } = await call(user, { marketType: 'Forex' });
    expect(body.level).toBe('advanced');
    expect(body.bySetup.map((g) => g.name).sort()).toEqual(['Breakout', 'Reversal', 'Untagged']);
    expect(body.bySession.find((g) => g.name === 'London').trades).toBe(1);
    expect(body.stopLoss).toEqual(expect.objectContaining({ evaluatedLosses: 1, respected: 1, respectedRate: 100 }));
    expect(body.takeProfit).toEqual(expect.objectContaining({ evaluatedWins: 1, reached: 1 }));
    expect(body.trades).toBeNull();
    expect(body.tierLimits.upgradeTier).toBe('elite');
  });

  test('elite → detailed (trade-by-trade table)', async () => {
    const user = tierUser('elite');
    await seed(user);
    const { body } = await call(user, { marketType: 'Forex' });
    expect(body.level).toBe('detailed');
    expect(body.trades).toHaveLength(3);
    expect(body.trades[0]).toEqual(expect.objectContaining({ symbol: 'EURUSD', side: 'BUY', plannedRR: 2, realisedR: 2, targetReached: true, netPnL: 98 }));
    expect(body.tierLimits).toEqual(expect.objectContaining({ nextLevel: null, hidden: [] }));
  });
});

describe('isolation and filters', () => {
  test('Forex and Indian data never mix; Indian costs use brokerage + STT', async () => {
    const user = tierUser('elite');
    await Trade.collection.insertMany([forexTrade(user), forexTrade(user)]);
    await IndianTrade.collection.insertMany([indianTrade(user)]);
    const fx = (await call(user, { marketType: 'Forex' })).body;
    const ind = (await call(user, { marketType: 'Indian_Market' })).body;
    expect(fx.sample.totalTrades).toBe(2);
    expect(fx.trades.every((t) => t.symbol === 'EURUSD')).toBe(true);
    expect(ind.marketType).toBe('Indian_Market');
    expect(ind.sample.totalTrades).toBe(1);
    expect(ind.trades[0].symbol).toBe('NIFTY');
    expect(ind.costDrag).toEqual(expect.objectContaining({ totalFees: 50, grossPnL: 3000, netPnL: 2950 }));
  });

  test('the market alias and instrumentType follow existing conventions', async () => {
    const user = tierUser('pro');
    await IndianTrade.collection.insertMany([indianTrade(user), indianTrade(user, { instrumentType: 'EQUITY', stockSymbol: 'TCS' })]);
    expect((await call(user, { market: 'indian' })).body.sample.totalTrades).toBe(2);
    const eq = await call(user, { marketType: 'Indian_Market', instrumentType: 'equity' });
    expect(eq.body).toEqual(expect.objectContaining({ instrumentType: 'EQUITY' }));
    expect(eq.body.sample.totalTrades).toBe(1);
    expect((await call(user, { market: 'forex' })).body.marketType).toBe('Forex');
  });

  test('period filtering: 30d / 90d / 365d windows on the trade date', async () => {
    const user = tierUser('pro');
    await Trade.collection.insertMany([
      forexTrade(user, { effectiveTradeDate: ago(10) }),
      forexTrade(user, { effectiveTradeDate: ago(60) }),
      forexTrade(user, { effectiveTradeDate: ago(200) }),
      forexTrade(user, { effectiveTradeDate: ago(400) }),
    ]);
    expect((await call(user, { period: '30d' })).body.sample.totalTrades).toBe(1);
    expect((await call(user, { period: '90d' })).body.sample.totalTrades).toBe(2);
    expect((await call(user, { period: '365d' })).body.sample.totalTrades).toBe(3);
    const def = (await call(user, {})).body;
    expect(def.period).toBe('30d');
    expect(new Date(def.range.to) - new Date(def.range.from)).toBe(30 * DAY);
  });

  test("another user's trades are never included", async () => {
    const me = tierUser('elite');
    const other = tierUser('elite');
    await Trade.collection.insertMany([forexTrade(me), forexTrade(other), forexTrade(other)]);
    const { body } = await call(me, {});
    expect(body.sample.totalTrades).toBe(1);
    expect(body.trades).toHaveLength(1);
  });

  test('deleted and still-processing trades are excluded', async () => {
    const user = tierUser('pro');
    await Trade.collection.insertMany([
      forexTrade(user),
      forexTrade(user, { deletedAt: new Date() }),
      forexTrade(user, { status: 'processing' }),
      forexTrade(user, { 'parsedData': { multiTradeGhost: true } }),
    ]);
    expect((await call(user, {})).body.sample.totalTrades).toBe(1);
  });

  test('an empty dataset returns a complete, zeroed report', async () => {
    const { status, body } = await call(tierUser('elite'), { marketType: 'Indian_Market', period: '90d' });
    expect(status).toBe(200);
    expect(body.sample.totalTrades).toBe(0);
    expect(body.trades).toEqual([]);
    expect(body.costDrag.dragPctOfGross).toBeNull();
  });
});

describe('input validation', () => {
  test.each([
    [{ marketType: 'Crypto' }],
    [{ marketType: 'combined' }],
    [{ market: ['Forex', 'Indian_Market'] }],
    [{ period: '7d' }],
    [{ period: '30' }],
    [{ marketType: 'Forex', instrumentType: 'OPTION' }],
    [{ marketType: 'Indian_Market', instrumentType: 'FUTURE' }],
  ])('400 for %j', async (query) => {
    const { status, error } = await call(tierUser('pro'), query);
    expect(status).toBe(400);
    expect(error.errorCode).toBe('VALIDATION_ERROR');
  });
});
