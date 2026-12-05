'use strict';

// forSavedTrades falls back to the user's Leak Scan when a saved loss earns no
// revenge / big-loss prompt. DB calls are mocked.

const mockQuery = (result) => {
  const q = {};
  for (const m of ['sort', 'select', 'limit']) q[m] = jest.fn(() => q);
  q.lean = typeof result === 'function' ? jest.fn(result) : jest.fn(async () => result);
  return q;
};

jest.mock('../../models/LeakScan', () => ({ findOne: jest.fn() }));
jest.mock('../../models/IndianTrade', () => ({ find: jest.fn() }));
jest.mock('../../models/Trade', () => ({ find: jest.fn() }));
jest.mock('../../services/usageCounterService', () => ({ tryIncrement: jest.fn(async () => ({ ok: true })) }));

const LeakScan = require('../../models/LeakScan');
const IndianTrade = require('../../models/IndianTrade');
const usageCounterService = require('../../services/usageCounterService');
const { forSavedTrades } = require('../../services/upgradePromptService');

const DAY = 86400000;
const future = new Date(Date.now() + 10 * DAY);
const past = new Date(Date.now() - DAY);
const free = { _id: '64b000000000000000000001' };
const pro = {
  ...free,
  subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future,
  entitlements: [{ source: 'razorpay', tier: 'pro', startsAt: past, expiresAt: future }],
};
const loss = { _id: '64b0000000000000000000aa', profit: -500, emotionalTags: [], mistakeTag: '' };
const scan = { marketType: 'Indian_Market', currency: 'INR', result: { totalCost: 8400 } };

beforeEach(() => {
  jest.clearAllMocks();
  IndianTrade.find.mockReturnValue(mockQuery([]));
  LeakScan.findOne.mockReturnValue(mockQuery(scan));
  usageCounterService.tryIncrement.mockResolvedValue({ ok: true });
});

test('free user saves a loss after a scan: leak_scan prompt, once a day', async () => {
  const p = await forSavedTrades({ user: free, market: 'Indian_Market', trades: [loss] });
  expect(p).toMatchObject({ kind: 'leak_scan', upgradeTier: 'pro', title: 'Your Leak Scan found ₹8,400 in leaks.' });
  const filter = LeakScan.findOne.mock.calls[0][0];
  expect(filter).toMatchObject({ user: free._id, marketType: 'Indian_Market' });
  expect(filter.expiresAt.$gt).toBeInstanceOf(Date);
  expect(usageCounterService.tryIncrement.mock.calls[0][1]).toMatch(/^upgrade_prompt:leak_scan:/);

  usageCounterService.tryIncrement.mockResolvedValue({ ok: false });
  expect(await forSavedTrades({ user: free, market: 'Indian_Market', trades: [loss] })).toBeNull();
});

test('a win never prompts and never reads the scan', async () => {
  expect(await forSavedTrades({ user: free, market: 'Indian_Market', trades: [{ ...loss, profit: 300 }] })).toBeNull();
  expect(LeakScan.findOne).not.toHaveBeenCalled();
});

test('Pro users get no prompt', async () => {
  expect(await forSavedTrades({ user: pro, market: 'Indian_Market', trades: [loss] })).toBeNull();
  expect(LeakScan.findOne).not.toHaveBeenCalled();
});

test('no scan or nothing found: no prompt', async () => {
  LeakScan.findOne.mockReturnValue(mockQuery(null));
  expect(await forSavedTrades({ user: free, market: 'Indian_Market', trades: [loss] })).toBeNull();
  LeakScan.findOne.mockReturnValue(mockQuery({ ...scan, result: { totalCost: 0 } }));
  expect(await forSavedTrades({ user: free, market: 'Indian_Market', trades: [loss] })).toBeNull();
});

test('a failed scan lookup never breaks the save', async () => {
  LeakScan.findOne.mockReturnValue(mockQuery(async () => { throw new Error('db down'); }));
  expect(await forSavedTrades({ user: free, market: 'Indian_Market', trades: [loss] })).toBeNull();
});

test('a revenge prompt still wins over the scan', async () => {
  const p = await forSavedTrades({ user: free, market: 'Indian_Market', trades: [{ ...loss, emotionalTags: ['Revenge'] }] });
  expect(p.kind).toBe('revenge');
  expect(LeakScan.findOne).not.toHaveBeenCalled();
});
