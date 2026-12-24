'use strict';

// AI Monthly Coach Letter against real Mongo, Gemini mocked.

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
const CoachLetter = require('../../models/CoachLetter');
const UsageCounter = require('../../models/UsageCounter');
const { getLetter } = require('../../services/coachLetterService');

const DAY = 86400000;
const future = () => new Date(Date.now() + 60 * DAY);
const MONTH = '2026-10';
const NOW = new Date('2026-11-30T10:00:00Z');
const created = [];
const tierUser = (tier, _id = new mongoose.Types.ObjectId()) => (created.push(_id), {
  _id, name: 'Sourav Kumar',
  ...(tier === 'free' ? {} : {
    subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future(),
    entitlements: [{ source: 'razorpay', tier, startsAt: new Date(Date.now() - DAY), expiresAt: future() }],
  }),
});

// October: 6 trades, net +300 (wins 3 x 200, losses 3 x -100).
async function seed(Model, user, profits = [200, -100, 200, -100, 200, -100]) {
  await Model.collection.insertMany(profits.map((profit, i) => {
    const d = new Date(Date.UTC(2026, 9, 5 + i, 10));
    return {
      user: user._id, deletedAt: null, pair: 'EURUSD', profit, status: 'completed', tradeDate: d, effectiveTradeDate: d, createdAt: d,
      ...(Model === Trade ? { marketType: 'Forex', type: 'BUY' } : {}),
    };
  }));
}

const aiSays = (letter) => mockGenerate.mockResolvedValue({ response: { candidates: [{ content: { parts: [{ text: JSON.stringify(letter) }] } }] } });
const GOOD = {
  opening: 'October was a steady month for you.',
  wins: 'You won 50% of your 6 trades and finished at $300.',
  leaks: 'Your losing trades were small and controlled.',
  focus: 'Next month, keep your checklist before every entry.',
  closing: 'Proud of the consistency. Keep going.',
};

let savedKey;
beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
  await CoachLetter.syncIndexes();
  savedKey = appConfig.ai.geminiApiKey;
  appConfig.ai.geminiApiKey = 'test-key';
});
beforeEach(() => mockGenerate.mockReset());
afterAll(async () => {
  appConfig.ai.geminiApiKey = savedKey;
  await Promise.all([
    Trade.collection.deleteMany({ user: { $in: created } }),
    IndianTrade.collection.deleteMany({ user: { $in: created } }),
    CoachLetter.deleteMany({ user: { $in: created } }),
    UsageCounter.collection.deleteMany({ user: { $in: created } }),
  ]);
  await mongoose.disconnect();
});

test('Elite: letter written once and saved; second read makes no AI call', async () => {
  const user = tierUser('elite');
  await seed(Trade, user);
  aiSays(GOOD);
  const first = await getLetter({ user, marketType: 'Forex', month: MONTH, now: NOW });
  expect(first).toMatchObject({ status: 'ready', fallback: false, monthLabel: 'October 2026', greetingName: 'Sourav', letter: GOOD });
  const again = await getLetter({ user, marketType: 'Forex', month: MONTH, now: NOW });
  expect(again.letter).toEqual(GOOD);
  expect(mockGenerate).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(mockGenerate.mock.calls[0][0])).toContain('Sourav');
});

test('below Elite: locked with no AI; a saved letter stays readable after a downgrade', async () => {
  const pro = tierUser('pro');
  expect(await getLetter({ user: pro, marketType: 'Forex', month: MONTH, now: NOW })).toMatchObject({ status: 'locked', upgradeTier: 'elite' });
  const elite = tierUser('elite');
  await seed(Trade, elite);
  aiSays(GOOD);
  await getLetter({ user: elite, marketType: 'Forex', month: MONTH, now: NOW });
  const downgraded = { _id: elite._id, name: elite.name };
  expect((await getLetter({ user: downgraded, marketType: 'Forex', month: MONTH, now: NOW })).status).toBe('ready');
  expect(mockGenerate).toHaveBeenCalledTimes(1);
});

test('too few trades -> not_enough', async () => {
  const user = tierUser('elite');
  await seed(Trade, user, [50, -20]);
  expect(await getLetter({ user, marketType: 'Forex', month: MONTH, now: NOW })).toMatchObject({ status: 'not_enough', minTrades: 3 });
  expect(mockGenerate).not.toHaveBeenCalled();
});

test('made-up numbers or financial advice -> fallback, not saved', async () => {
  const user = tierUser('elite');
  await seed(Trade, user);
  aiSays({ ...GOOD, wins: 'You made $9,999 this month.' });
  const made = await getLetter({ user, marketType: 'Forex', month: MONTH, now: NOW });
  expect(made).toMatchObject({ status: 'ready', fallback: true });
  expect(made.letter.opening).toMatch(/October 2026/);
  aiSays({ ...GOOD, focus: 'Buy EURUSD next week, it will go up.' });
  expect((await getLetter({ user, marketType: 'Forex', month: MONTH, now: NOW })).fallback).toBe(true);
  expect(await CoachLetter.countDocuments({ user: user._id })).toBe(0);
});

test('AI failure gives the attempt back; daily cap', async () => {
  const user = tierUser('elite');
  await seed(IndianTrade, user);
  mockGenerate.mockRejectedValue(new Error('down'));
  for (let i = 0; i < 4; i += 1) expect((await getLetter({ user, marketType: 'Indian_Market', month: MONTH, now: NOW })).fallback).toBe(true);
  // Failures were refunded, so all 4 reached the model.
  expect(mockGenerate).toHaveBeenCalledTimes(4);
  // Rejected (answered) letters do count: 3 a day.
  mockGenerate.mockReset();
  aiSays({ ...GOOD, wins: 'You made ₹77,777.' });
  for (let i = 0; i < 4; i += 1) await getLetter({ user, marketType: 'Indian_Market', month: MONTH, now: NOW });
  expect(mockGenerate).toHaveBeenCalledTimes(3);
});

test('Forex and Indian letters are separate', async () => {
  const user = tierUser('elite');
  await seed(Trade, user);
  aiSays(GOOD);
  expect((await getLetter({ user, marketType: 'Forex', month: MONTH, now: NOW })).status).toBe('ready');
  expect((await getLetter({ user, marketType: 'Indian_Market', month: MONTH, now: NOW })).status).toBe('not_enough');
});

test('figures: saved with the letter, added to older letters only when they still match, Elite only', async () => {
  const user = tierUser('elite');
  await seed(Trade, user);
  aiSays(GOOD);
  const read = (who = user) => getLetter({ user: who, marketType: 'Forex', month: MONTH, now: NOW });
  expect((await read()).stats).toMatchObject({ currency: '$', trades: 6, winRatePct: 50, netPnL: 300 });

  // An older letter without figures gets them once.
  await CoachLetter.updateOne({ user: user._id }, { $unset: { stats: 1 } });
  expect((await read()).stats).toMatchObject({ netPnL: 300 });
  expect((await CoachLetter.findOne({ user: user._id }).lean()).stats).toMatchObject({ netPnL: 300 });

  // Trades changed since: the letter says $300, so no figures are shown.
  await CoachLetter.updateOne({ user: user._id }, { $unset: { stats: 1 } });
  await Trade.collection.updateMany({ user: user._id }, { $set: { profit: 900 } });
  expect((await read()).stats).toBeNull();

  expect((await read({ _id: user._id, name: user.name })).stats).toBeNull();
});
