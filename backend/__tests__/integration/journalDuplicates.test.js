'use strict';

// Same screenshot uploaded twice: rows already in the journal are flagged,
// new ones are not. Same day + same instrument + P&L within ₹1.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const mongoose = require('mongoose');
const IndianTrade = require('../../models/IndianTrade');
const { findJournalDuplicates, matchKeyOf } = require('../../services/journalDuplicateService');

const noon = (ymd) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
};

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
});
afterAll(async () => {
  await mongoose.disconnect();
});

let user;
beforeEach(async () => {
  user = new mongoose.Types.ObjectId();
  await IndianTrade.collection.insertMany([
    { user, pair: 'NIFTY 23500 PE', underlying: 'NIFTY', strikePrice: 23500, optionType: 'PE', instrumentType: 'OPTION', profit: 425.75, tradeDate: noon('2026-09-29'), deletedAt: null },
    { user, pair: 'WAAREERTL', stockSymbol: 'WAAREERTL', instrumentType: 'EQUITY', profit: 16104.6, tradeDate: noon('2026-09-29'), deletedAt: null },
    // Deleted: never counts.
    { user, pair: 'NIFTY 23300 CE', underlying: 'NIFTY', strikePrice: 23300, optionType: 'CE', instrumentType: 'OPTION', profit: 3139.5, tradeDate: noon('2026-09-29'), deletedAt: new Date() },
  ]);
});

afterEach(async () => {
  await IndianTrade.collection.deleteMany({ user });
});

const screenshotRows = () => [
  { instrumentType: 'EQUITY', stockSymbol: 'WAAREERTL', pair: 'WAAREERTL', profit: '16104.60', tradeDate: '2026-09-29' },
  { instrumentType: 'OPTION', pair: 'NIFTY 23500 PE', strikePrice: '23500', optionType: 'PE', profit: '425.75', tradeDate: '2026-09-29' },
  { instrumentType: 'OPTION', pair: 'NIFTY 23300 CE', strikePrice: '23300', optionType: 'CE', profit: '3139.50', tradeDate: '2026-09-29' },
];

test('flags the rows already saved, not the deleted or new one', async () => {
  const hits = await findJournalDuplicates(user, screenshotRows());
  expect(hits.map((h) => h.index).sort()).toEqual([0, 1]);
  expect(hits.every((h) => mongoose.Types.ObjectId.isValid(h.tradeId))).toBe(true);
});

test('a different day, P&L or strike is a different trade', async () => {
  const rows = screenshotRows();
  rows[1].tradeDate = '2026-09-30';
  rows[0].profit = '16200';
  expect(await findJournalDuplicates(user, rows)).toEqual([]);

  const strike = screenshotRows();
  strike[1].strikePrice = '23400';
  strike[1].pair = 'NIFTY 23400 PE';
  expect((await findJournalDuplicates(user, strike)).map((h) => h.index)).toEqual([0]);
});

test('P&L within ₹1 still matches (rounding on the broker screen)', async () => {
  const rows = screenshotRows();
  rows[1].profit = '426.20';
  expect((await findJournalDuplicates(user, rows)).map((h) => h.index)).toContain(1);
});

test('another user’s trades never match', async () => {
  expect(await findJournalDuplicates(new mongoose.Types.ObjectId(), screenshotRows())).toEqual([]);
});

test('one saved trade answers for one row only', async () => {
  const twice = [screenshotRows()[1], screenshotRows()[1]];
  expect((await findJournalDuplicates(user, twice)).map((h) => h.index)).toEqual([0]);
});

test('rows that cannot be matched safely are skipped', () => {
  expect(matchKeyOf({ instrumentType: 'OPTION', pair: 'NIFTY 23500 PE', strikePrice: 23500, optionType: 'PE', profit: '' , tradeDate: '2026-09-29' })).toBeNull();
  expect(matchKeyOf({ instrumentType: 'EQUITY', stockSymbol: '', pair: '', profit: '10', tradeDate: '2026-09-29' })).toBeNull();
  expect(matchKeyOf({ instrumentType: 'EQUITY', stockSymbol: 'TCS', profit: '10', tradeDate: '' })).toBeNull();
  expect(matchKeyOf({ instrumentType: 'EQUITY', stockSymbol: 'TCS', profit: '10', tradeDate: '2026-02-30' })).toBeNull();
});
