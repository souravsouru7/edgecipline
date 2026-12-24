'use strict';

// The picks read real records: by trade date, visible trades only, both
// markets, that trader only.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const mongoose = require('mongoose');
const User = require('../../models/Users');
const Trade = require('../../models/Trade');
const IndianTrade = require('../../models/IndianTrade');
const DailyReflection = require('../../models/DailyReflection');
const WeeklyReport = require('../../models/WeeklyReport');
const MissionTemplate = require('../../models/MissionTemplate');
const MissionAssignment = require('../../models/MissionAssignment');
const { seedMissionTemplates } = require('../../services/missionService');
const { getUserBehaviorProfile, recommendMissions } = require('../../services/aiMissionRecommendationService');

const DAY = 86400000;
const me = new mongoose.Types.ObjectId();
const other = new mongoose.Types.ObjectId();
const noon = (daysAgo) => { const d = new Date(Date.now() - daysAgo * DAY); d.setUTCHours(6, 30, 0, 0); return d; };
const trade = (daysAgo, over = {}) => ({
  _id: new mongoose.Types.ObjectId(), user: me, status: 'completed', deletedAt: null, pair: 'EURUSD', type: 'BUY', lotSize: 0.1,
  entryPrice: 100, exitPrice: 95, stopLoss: 90, takeProfit: 130, profit: -50, setupRules: [{ label: 'a', followed: true }], setupScore: 100,
  followedPlan: 'yes', mood: 4, confidence: 'High', lesson: 'Wait for the close', emotionalTags: [], logMode: 'full',
  tradeDate: noon(daysAgo), createdAt: noon(daysAgo), ...over,
});
const add = (Model, ...docs) => Model.collection.insertMany(docs);
const recent = (n, over) => Array.from({ length: n }, (_, i) => trade(i + 1, over));
const spots = async () => (await getUserBehaviorProfile(me)).weakSpots;
const spot = async (habit) => (await spots()).find((s) => s.habit === habit);

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
  await MissionTemplate.deleteMany({});
  await seedMissionTemplates();
});
const clean = () => Promise.all([
  ...[Trade, IndianTrade, DailyReflection, WeeklyReport, MissionAssignment].map((M) => M.collection.deleteMany({ user: { $in: [me, other] } })),
  User.collection.deleteMany({ _id: me }),
]);
beforeEach(clean);
afterAll(async () => { await clean(); await MissionTemplate.deleteMany({}); await mongoose.disconnect(); });

test('an old import saved today is not recent; a back-dated trade counts on its own day', async () => {
  await add(Trade, ...recent(10), ...Array.from({ length: 20 }, (_, i) => trade(60 + i, { stopLoss: 0, createdAt: new Date() })));
  expect((await getUserBehaviorProfile(me)).tradeCount).toBe(10);
  expect(await spot('stop_loss')).toBeUndefined();
  await add(Trade, ...Array.from({ length: 5 }, (_, i) => trade(10 + i, { stopLoss: 0, createdAt: new Date() })));
  expect(await spot('stop_loss')).toMatchObject({ slips: 5, known: 15, market: 'Forex', cost: 250 });
});

test('deleted, unfinished and other people\'s trades are left out', async () => {
  const bad = { stopLoss: 0 };
  await add(Trade, ...recent(6), trade(1, { ...bad, deletedAt: new Date() }), trade(1, { ...bad, status: 'failed' }), trade(1, { ...bad, status: 'pending' }),
    ...Array.from({ length: 5 }, () => trade(1, { ...bad, user: other })));
  await add(IndianTrade, ...recent(5), trade(1, { ...bad, deletedAt: new Date() }));
  expect((await getUserBehaviorProfile(me)).tradeCount).toBe(11);
  expect(await spot('stop_loss')).toBeUndefined();
});

test('reflections answer for that day; skipped ones do not', async () => {
  const silent = { followedPlan: '', entryBasis: '' };
  await add(Trade, ...recent(6, silent));
  const day = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(noon(n));
  await add(DailyReflection, ...[1, 2, 3].map((n) => ({ user: me, day: day(n), followedPlan: 'no', mood: 4, confidence: 4 })),
    ...[4, 5].map((n) => ({ user: me, day: day(n), followedPlan: 'yes', mood: 4, confidence: 4 })), { user: me, day: day(6), skipped: true });
  expect(await spot('plan')).toMatchObject({ slips: 3, known: 5 });
  expect(await spot('reflection')).toBeUndefined(); // 1 of 6 days missing
});

test('weeks: a new trader is not blamed for weeks before they started; two markets are one review', async () => {
  await add(Trade, ...recent(6));
  expect(await spot('weekly')).toBeUndefined();
  await add(Trade, trade(29));
  expect(await spot('weekly')).toMatchObject({ slips: 4, known: 4 });
  const report = (marketType, daysAgo) => ({ user: me, marketType, periodType: 'rolling7d', weekStart: noon(daysAgo + 7), weekEnd: noon(daysAgo), createdAt: noon(daysAgo) });
  await add(WeeklyReport, report('Forex', 1), report('Indian_Market', 1));
  expect(await spot('weekly')).toMatchObject({ slips: 3, known: 4 });
});

test('1% risk needs an account size, then uses it', async () => {
  await add(Trade, ...recent(6));
  expect(await spot('risk')).toBeUndefined();
  await User.collection.insertOne({ _id: me, name: 'P', email: 'picks@missions.local', role: 'user', riskLimits: { Forex: { accountSize: 2000 } } });
  expect((await spot('risk')).reason).toBe('6 of 6 trades risked more than 1% of your account in the last 30 days. Those trades lost $300 overall.');
});

test('looking at the profile saves nothing; a check saves the picks', async () => {
  await add(Trade, ...recent(6, { stopLoss: 0 }));
  await getUserBehaviorProfile(me);
  expect(await MissionAssignment.countDocuments({ user: me })).toBe(0);
  const { assigned } = await recommendMissions(me, { user: { _id: me } });
  expect(assigned[0].recommendationReason).toMatch(/^6 of 6 trades had no stop loss/);
});
