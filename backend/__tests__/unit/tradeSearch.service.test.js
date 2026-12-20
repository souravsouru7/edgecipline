'use strict';

// In-app trade search: query building and result shape (no database).

const chain = (rows) => {
  const q = {};
  for (const m of ['sort', 'limit', 'select', 'maxTimeMS']) q[m] = jest.fn(() => q);
  q.lean = jest.fn().mockResolvedValue(rows);
  return q;
};

jest.mock('../../models/Trade', () => ({ find: jest.fn() }));
jest.mock('../../models/IndianTrade', () => ({ find: jest.fn() }));

const mongoose = require('mongoose');
const Trade = require('../../models/Trade');
const IndianTrade = require('../../models/IndianTrade');
const { buildTradeSearchQuery, searchTrades } = require('../../services/tradeSearch.service');

const USER = new mongoose.Types.ObjectId('507f1f77bcf86cd799439011');

describe('buildTradeSearchQuery', () => {
  test('Forex: own, live, visible trades only', () => {
    const q = buildTradeSearchQuery(USER, { q: 'eur', market: 'Forex' });
    expect(String(q.user)).toBe(String(USER));
    expect(q.deletedAt).toBeNull();
    expect(q.marketType).toEqual({ $ne: 'Indian_Market' });
    expect(q.status).toEqual({ $nin: ['pending', 'processing', 'failed'] });
    expect(q['parsedData.multiTradeGhost']).toEqual({ $ne: true });
    expect(q.$or.map((c) => Object.keys(c)[0])).toEqual(['pair', 'strategy', 'setup', 'mistakeTag', 'emotionalTags']);
  });

  test('Indian: own, live trades and the Indian fields', () => {
    const q = buildTradeSearchQuery(USER, { q: 'nifty', market: 'Indian_Market' });
    expect(q.user).toBe(USER);
    expect(q.deletedAt).toBeNull();
    expect(q.$or.map((c) => Object.keys(c)[0])).toEqual(
      ['pair', 'stockSymbol', 'underlying', 'strategy', 'setup', 'sector', 'mistakeTag', 'emotionalTags']
    );
  });

  test('regex characters are escaped, so they match literally', () => {
    const q = buildTradeSearchQuery(USER, { q: '(.*+?[', market: 'Forex' });
    const { $regex, $options } = q.$or[0].pair;
    expect($options).toBe('i');
    const re = new RegExp($regex, $options);
    expect(re.test('(.*+?[')).toBe(true);
    expect(re.test('EURUSD')).toBe(false);
  });

  test('an ISO day searches that day', () => {
    const q = buildTradeSearchQuery(USER, { q: '2026-12-18', market: 'Forex' });
    expect(q.$or).toBeUndefined();
    expect(q.effectiveTradeDate.$gte.toISOString()).toBe('2026-12-18T00:00:00.000Z');
    expect(q.effectiveTradeDate.$lt.toISOString()).toBe('2026-12-19T00:00:00.000Z');
  });

  test('an unknown market falls back to Forex', () => {
    const q = buildTradeSearchQuery(USER, { q: 'eur', market: 'Crypto' });
    expect(q.marketType).toEqual({ $ne: 'Indian_Market' });
  });
});

describe('searchTrades', () => {
  beforeEach(() => jest.clearAllMocks());

  test('returns a small, newest-first page and says when there is more', async () => {
    const rows = Array.from({ length: 4 }, (_, i) => ({
      _id: `t${i}`, pair: 'EURUSD', type: 'BUY', profit: 10 + i, setup: 'Breakout',
      effectiveTradeDate: new Date('2026-12-1' + i + 'T10:00:00Z'),
    }));
    const q = chain(rows);
    Trade.find.mockReturnValue(q);

    const out = await searchTrades(USER, { q: 'eur', market: 'Forex', limit: 3 });

    expect(q.sort).toHaveBeenCalledWith({ effectiveTradeDate: -1, _id: -1 });
    expect(q.limit).toHaveBeenCalledWith(4);
    expect(q.maxTimeMS).toHaveBeenCalledWith(2000);
    expect(out.hasMore).toBe(true);
    expect(out.items).toHaveLength(3);
    expect(out.items[0]).toEqual({
      id: 't0', market: 'Forex', symbol: 'EURUSD', side: 'BUY', date: '2026-12-10T10:00:00.000Z',
      profit: 10, setup: 'Breakout', matchedOn: { field: 'pair', value: 'EURUSD' },
    });
  });

  test('says which field matched (tag inside an array)', async () => {
    Trade.find.mockReturnValue(chain([{ _id: 'a', pair: 'GBPUSD', profit: -5, emotionalTags: ['Calm', 'FOMO'] }]));
    const out = await searchTrades(USER, { q: 'fomo', market: 'Forex' });
    expect(out.items[0].matchedOn).toEqual({ field: 'emotionalTags', value: 'FOMO' });
    expect(out.hasMore).toBe(false);
  });

  test('Indian P&L is shown net of brokerage and taxes', async () => {
    IndianTrade.find.mockReturnValue(chain([{ _id: 'i', pair: 'NIFTY 26000 CE', type: 'BUY', profit: 1000, brokerage: 40, sttTaxes: 10 }]));
    const out = await searchTrades(USER, { q: 'nifty', market: 'Indian_Market' });
    expect(IndianTrade.find).toHaveBeenCalled();
    expect(Trade.find).not.toHaveBeenCalled();
    expect(out.items[0]).toEqual(expect.objectContaining({ market: 'Indian_Market', symbol: 'NIFTY 26000 CE', profit: 950 }));
  });

  test('a trade with no P&L yet shows none, not zero', async () => {
    Trade.find.mockReturnValue(chain([{ _id: 'p', pair: 'XAUUSD', profit: null }]));
    const out = await searchTrades(USER, { q: 'xau', market: 'Forex' });
    expect(out.items[0].profit).toBeNull();
  });

  test('fewer than 2 characters never touches the database', async () => {
    const out = await searchTrades(USER, { q: ' e ', market: 'Forex' });
    expect(out).toEqual({ items: [], hasMore: false });
    expect(Trade.find).not.toHaveBeenCalled();
  });
});
