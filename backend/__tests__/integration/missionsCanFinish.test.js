'use strict';

// Every built-in mission must be able to go from start to complete through the
// real hooks: trades saved, reflections written, the nightly day check and
// weekly reports. Eight of the 21 used to stay at 0 for ever.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../services/notificationService', () => new Proxy({}, { get: () => jest.fn().mockResolvedValue(null) }));

const mongoose = require('mongoose');
const User = require('../../models/Users');
const Trade = require('../../models/Trade');
const IndianTrade = require('../../models/IndianTrade');
const DailyReflection = require('../../models/DailyReflection');
const MissionTemplate = require('../../models/MissionTemplate');
const MissionAssignment = require('../../models/MissionAssignment');
const { MISSION_TEMPLATES } = require('../../data/missionTemplates');
const missions = require('../../services/missionService');
const progress = require('../../services/missionProgressService');
const { buildDayData } = require('../../jobs/missionProgressCron');

const DAY = 86400000;
const user = { _id: new mongoose.Types.ObjectId() };
const START = Date.UTC(2026, 9, 5, 3, 0); // Monday 5 Oct 2026, 08:30 IST
const dayDate = (n) => new Date(START + n * DAY);
const dayKey = (n) => dayDate(n).toISOString().slice(0, 10);

const goodTrade = (n) => ({
  user: user._id, status: 'completed', pair: 'EURUSD', type: 'BUY', quantity: 1, lotSize: 0.1,
  entryPrice: 100, exitPrice: 95, stopLoss: 90, takeProfit: 130, profit: -50,
  setupRules: [{ label: 'Trend', followed: true }], setupScore: 100,
  followedPlan: 'yes', mood: 4, confidence: 'High', lesson: 'Wait for the close',
  tradeDate: new Date(dayDate(n).getTime() + 4 * 3600000), createdAt: new Date(dayDate(n).getTime() + 4 * 3600000),
});

const Model = { Forex: Trade, Indian_Market: IndianTrade };
async function logTrade(n, overrides = {}, market = 'Forex') {
  const doc = new Model[market]({ ...goodTrade(n), ...overrides });
  await Model[market].collection.insertOne(doc.toObject());
  await progress.onTradeSaved(user._id, doc, { market });
  return doc;
}
async function editTrade(trade, changes, market = 'Forex') {
  const doc = await Model[market].findByIdAndUpdate(trade._id, changes, { returnDocument: 'after' });
  await progress.onTradeSaved(user._id, doc, { market });
}
async function reflect(n, fields = {}) {
  const reflection = { user: user._id, day: dayKey(n), followedPlan: 'yes', mood: 4, confidence: 4, ...fields };
  await DailyReflection.collection.updateOne({ user: user._id, day: reflection.day }, { $set: reflection }, { upsert: true });
  await progress.onReflectionSaved(user._id, reflection);
}
const night = async (n) => progress.evaluateDayBasedMissions(user._id, dayKey(n), await buildDayData(user._id, dayKey(n)));

async function run(name, overrides = {}) {
  const template = await MissionTemplate.findOne({ name, ownerUser: null }).lean();
  return MissionAssignment.create({
    user: user._id, template: template._id, status: 'active', startedAt: new Date(START), recommendedBy: 'user',
    missionSnapshot: { ...missions.buildSnapshot(template), ...overrides },
  });
}
const read = (a) => MissionAssignment.findById(a._id).lean();

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
  await MissionTemplate.deleteMany({});
  await missions.seedMissionTemplates();
});
beforeEach(async () => {
  await Promise.all([
    MissionAssignment.deleteMany({}), Trade.deleteMany({ user: user._id }), IndianTrade.deleteMany({ user: user._id }),
    DailyReflection.deleteMany({ user: user._id }), User.collection.deleteMany({ _id: user._id }),
  ]);
  await User.collection.insertOne({
    _id: user._id, name: 'M', email: 'finish@missions.local', role: 'user', createdAt: new Date(START - DAY),
    riskLimits: { Forex: { accountSize: 10000, dailyLossLimit: 500 } },
  });
});
afterAll(async () => {
  await Promise.all([
    MissionTemplate.deleteMany({}), MissionAssignment.deleteMany({}), Trade.deleteMany({ user: user._id }),
    IndianTrade.deleteMany({ user: user._id }), DailyReflection.deleteMany({ user: user._id }), User.collection.deleteMany({ _id: user._id }),
  ]);
  await mongoose.disconnect();
});

test('all 21 missions finish for a trader who keeps every habit', async () => {
  for (const t of MISSION_TEMPLATES) await run(t.name);
  expect(await MissionAssignment.countDocuments({ status: 'active' })).toBe(21);
  const open = async () => (await MissionAssignment.find({ user: user._id, status: 'active' }).lean())
    .map((a) => `${a.missionSnapshot.name}: ${a.currentProgress}/${a.missionSnapshot.target}`);
  for (let n = 0; n < 60 && (await MissionAssignment.exists({ status: 'active' })); n += 1) {
    await logTrade(n);
    await reflect(n);
    await night(n);
    if (n % 7 === 6) await progress.onWeeklyReportSaved(user._id, dayKey(n));
  }
  expect(await open()).toEqual([]);
  expect(await MissionAssignment.countDocuments({ status: 'completed' })).toBe(21);
}, 120000);

test('no built-in mission is finished by a trader who keeps none of them', async () => {
  for (const t of MISSION_TEMPLATES) await run(t.name);
  for (let n = 0; n < 5; n += 1) {
    await logTrade(n, {
      stopLoss: 0, takeProfit: null, riskRewardRatio: '1:1', setupRules: [], setupScore: 20, followedPlan: 'no', mood: 1, confidence: 'Low',
      lesson: '', notes: '', emotionalTags: ['FOMO', 'Revenge'], profit: -600,
    });
    await night(n);
  }
  const moved = (await MissionAssignment.find({ user: user._id }).lean())
    .filter((a) => a.missionSnapshot.progressMode !== 'percentage' && a.currentProgress > 0)
    .map((a) => a.missionSnapshot.name);
  // The habits this trader does keep: logging trades, and filling in how they felt.
  expect(moved.sort()).toEqual(['14-Day Trade Journal Streak', '30-Day Journal Streak', 'Psychology Complete — 20 Trades']);
});

test('a trade that says nothing neither adds to a streak nor breaks it', async () => {
  const plan = await run('Follow Your Plan — 20 Trades');
  await logTrade(0);
  await logTrade(1, { followedPlan: '', entryBasis: '' });
  expect(await read(plan)).toMatchObject({ currentProgress: 1, consecutiveCount: 1 });
  await logTrade(2, { followedPlan: 'no' });
  expect((await read(plan)).currentProgress).toBe(0);
});

test('a reflection written later answers that day only', async () => {
  const plan = await run('Follow Your Plan — 20 Trades');
  const psych = await run('Psychology Complete — 20 Trades');
  const empty = { followedPlan: '', mood: null, confidence: '' };
  await logTrade(0, empty);
  await logTrade(1, empty);
  expect((await read(psych)).currentProgress).toBe(0);
  await reflect(1);
  expect((await read(plan)).currentProgress).toBe(1);
  expect((await read(psych)).currentProgress).toBe(1);
  await reflect(1); // saved again: nothing counts twice
  expect((await read(plan)).currentProgress).toBe(1);
  await reflect(0);
  expect((await read(psych)).currentProgress).toBe(2);
});

test('editing a trade recounts it in place; deleting takes it out', async () => {
  const stop = await run('Stop Loss on Every Trade');
  const rr = await run('Risk:Reward Discipline');
  const first = await logTrade(0);
  const second = await logTrade(1, { stopLoss: 0, takeProfit: null, riskRewardRatio: '1:1' });
  await logTrade(2);
  expect((await read(stop)).currentProgress).toBe(1);
  expect((await read(rr)).currentProgress).toBe(2);
  await editTrade(second, { stopLoss: 90, riskRewardRatio: '1:3' });
  expect((await read(stop)).currentProgress).toBe(3);
  expect((await read(rr)).currentProgress).toBe(3);
  await editTrade(second, { notes: 'nothing that matters here' });
  expect((await read(stop)).currentProgress).toBe(3);
  await progress.onTradeDeleted(user._id, first);
  expect((await read(stop)).currentProgress).toBe(2);
  expect((await read(rr)).currentProgress).toBe(2);
});

test('editing a trade from before the mission started adds nothing', async () => {
  const stop = await run('Stop Loss on Every Trade');
  const old = new Trade({ ...goodTrade(-3), stopLoss: 0 });
  await Trade.collection.insertOne(old.toObject());
  await editTrade(old, { stopLoss: 90 });
  expect((await read(stop)).currentProgress).toBe(0);
});

test('1% risk uses the market\'s own account size, and is flagged until one is set', async () => {
  const risk = await run('1% Risk Discipline');
  await logTrade(0, { stockSymbol: 'TCS' }, 'Indian_Market'); // no ₹ account size: not known
  expect((await read(risk)).currentProgress).toBe(0);
  await logTrade(1);
  expect((await read(risk)).currentProgress).toBe(1);
  expect((await missions.getActiveMissions(user._id))[0].setupNeeded).toBeUndefined();
  await User.collection.updateOne({ _id: user._id }, { $unset: { riskLimits: 1 } });
  expect((await missions.getActiveMissions(user._id))[0].setupNeeded).toBe('account_size');
  const listed = await missions.getAllTemplates({ level: 'basic', userId: user._id });
  expect(listed.filter((t) => t.setupNeeded).map((t) => t.name)).toEqual(['1% Risk Discipline']);
});

test('A+ week: a day off setup resets, a day without trades does not', async () => {
  const aplus = await run('A+ Setups Only — This Week');
  await logTrade(0); await night(0);
  await night(1);
  expect((await read(aplus)).currentProgress).toBe(1);
  await logTrade(2); await logTrade(2, { setupScore: 40 }); await night(2);
  expect((await read(aplus)).currentProgress).toBe(0);
});

test('two normal trades on one day do not reset the revenge streak', async () => {
  const revenge = await run('No Revenge Trades — 14 Days');
  await logTrade(0);
  await logTrade(0, { createdAt: new Date(goodTrade(0).createdAt.getTime() + 600000) });
  await night(0);
  expect((await read(revenge)).currentProgress).toBe(1);
  await logTrade(1);
  await logTrade(1, { lotSize: 0.5, quantity: 5, createdAt: new Date(goodTrade(1).createdAt.getTime() + 600000) });
  await night(1);
  expect((await read(revenge)).currentProgress).toBe(0);
});
