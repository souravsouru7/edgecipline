'use strict';

// The server always has every built-in mission: a failure half way, a trader's
// own mission with the same name, or a second server must not leave a gap.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const mongoose = require('mongoose');
const MissionTemplate = require('../../models/MissionTemplate');
const svc = require('../../services/missionService');

const own = (name) => ({
  name, description: 'mine', category: 'discipline', difficulty: 'advanced', validationType: 'trade_logged', progressMode: 'total_days',
  target: 5, unit: 'days', requiredPlan: 'elite', ownerUser: new mongoose.Types.ObjectId(), isActive: false, isSystemMission: false,
});
const list = (level = 'advanced') => svc.getAllTemplates({ level });

beforeAll(() => mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI));
beforeEach(async () => { await MissionTemplate.deleteMany({}); svc._test.resetSeedState(); });
afterEach(() => jest.restoreAllMocks());
afterAll(async () => { await MissionTemplate.deleteMany({}); await mongoose.disconnect(); });

test('fills an empty or partly filled database, then has nothing to do', async () => {
  expect(await svc.seedMissionTemplates()).toBe(21);
  await MissionTemplate.deleteMany({ category: 'strategy' });
  expect(await svc.seedMissionTemplates()).toBe(3);
  expect(await svc.seedMissionTemplates()).toBe(0);
  const one = await MissionTemplate.findOne({ name: 'Rule Adherence Streak' }).lean();
  expect(one).toMatchObject({ isActive: true, isSystemMission: true, ownerUser: null, requiredPlan: 'pro', validationConfig: { setupScoreMin: 90 } });
  expect(one.createdAt).toBeInstanceOf(Date);
});

test("a trader's own mission with a built-in name blocks nothing and never shows", async () => {
  await MissionTemplate.create([own('4 Weekly Reviews'), { ...own('Secret'), isActive: true }]);
  expect(await svc.seedMissionTemplates()).toBe(21);
  const names = (await list('custom')).map((t) => t.name);
  expect(names).toHaveLength(21);
  expect(names).not.toContain('Secret');
});

test('one failed insert does not stop the rest, and the next visit fills the gap', async () => {
  const real = MissionTemplate.updateOne.bind(MissionTemplate);
  jest.spyOn(MissionTemplate, 'updateOne').mockImplementation((filter, ...rest) => (
    filter.name === 'Stop Loss on Every Trade' ? Promise.reject(new Error('network')) : real(filter, ...rest)
  ));
  expect(await svc.seedMissionTemplates()).toBe(20);
  expect(require('../../utils/tierCatalog').missionCountFor('pro')).toBe(20);
  expect(await list()).toHaveLength(20); // tried a moment ago: not again on every visit
  jest.restoreAllMocks();
  svc._test.resetSeedState();
  const [a, b] = await Promise.all([list(), list()]);
  expect([a.length, b.length]).toEqual([21, 21]);
  expect(await MissionTemplate.countDocuments({})).toBe(21);
});

test('a mission an admin switched off stays off', async () => {
  await svc.seedMissionTemplates();
  const off = await MissionTemplate.findOne({ name: 'High Confidence Only' }).lean();
  await svc.deactivateTemplate(off._id);
  svc._test.resetSeedState();
  const shown = await list();
  expect(shown).toHaveLength(20);
  expect(shown.map((t) => t.name)).not.toContain(off.name);
  // The Plans page follows at once, and back again.
  const { missionCountFor, buildComparison } = require('../../utils/tierCatalog');
  expect(['free', 'starter', 'pro', 'elite'].map(missionCountFor)).toEqual([8, 8, 20, 20]);
  expect(JSON.stringify(buildComparison())).toContain('All 20 + your own');
  await svc.updateTemplate(off._id, { isActive: true });
  expect(missionCountFor('pro')).toBe(21);
});

test('8 / 8 / 21 / 21 missions can be started; a Starter on the Pro trial gets 21', async () => {
  const DAY = 86400000;
  const starts = new Date(Date.now() - DAY);
  const ends = new Date(Date.now() + 5 * DAY);
  const plan = (tier) => ({
    subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: ends,
    entitlements: [{ source: 'razorpay', tier, startsAt: starts, expiresAt: ends }],
  });
  const open = async (user) => {
    const User = require('../../models/Users');
    const _id = new mongoose.Types.ObjectId();
    await User.collection.insertOne({ _id, name: 'S', email: `${_id}@seed.local`, role: 'user', ...user });
    // No user handed over: the service reads the plan from the database itself.
    const { level } = await svc.resolveMissionLevel(_id);
    await User.collection.deleteOne({ _id });
    return (await list(level)).filter((t) => !t.locked).length;
  };
  expect(await open({})).toBe(8);
  expect(await open(plan('starter'))).toBe(8);
  expect(await open(plan('pro'))).toBe(21);
  expect(await open(plan('elite'))).toBe(21);
  expect(await open({ ...plan('starter'), proTaste: { startsAt: starts, endsAt: ends } })).toBe(21);
});
