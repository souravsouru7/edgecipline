'use strict';

// 30-Day Discipline Programme against real Mongo: start, weekly unlocks,
// tracking through the existing mission engine, completion + badge, expiry,
// leave, and the 3-active-mission cap.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../services/notificationService', () => new Proxy({}, { get: () => jest.fn().mockResolvedValue(null) }));

const mongoose = require('mongoose');
const User = require('../../models/Users');
const DisciplineProgramme = require('../../models/DisciplineProgramme');
const MissionAssignment = require('../../models/MissionAssignment');
const MissionTemplate = require('../../models/MissionTemplate');
const { DISCIPLINE_PROGRAMME } = require('../../config/entitlements');
const programme = require('../../services/disciplineProgrammeService');
const missionService = require('../../services/missionService');

const DAY = 86400000;
const future = () => new Date(Date.now() + 60 * DAY);
const created = [];

async function makeUser(tier) {
  const _id = new mongoose.Types.ObjectId();
  created.push(_id);
  const doc = {
    _id, name: 'D', email: `${_id}@programme.local`, role: 'user', createdAt: new Date(),
    ...(tier === 'free' ? {} : {
      subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future(),
      entitlements: [{ source: 'razorpay', tier, startsAt: new Date(Date.now() - DAY), expiresAt: future() }],
    }),
  };
  await User.collection.insertOne(doc);
  return User.findById(_id).lean();
}

const at = (start, days) => new Date(start.getTime() + days * DAY);
// Midday India time, N days ago (programme days are calendar days in the
// trader's timezone; test users have none set, so Asia/Kolkata).
const noonIst = (daysAgo) => { const d = new Date(Date.now() - daysAgo * DAY); d.setUTCHours(6, 30, 0, 0); return d; };

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
  await DisciplineProgramme.syncIndexes();
});
afterAll(async () => {
  await Promise.all([
    User.collection.deleteMany({ _id: { $in: created } }),
    DisciplineProgramme.deleteMany({ user: { $in: created } }),
    MissionAssignment.deleteMany({ user: { $in: created } }),
    MissionTemplate.deleteMany({ ownerUser: { $in: created } }),
  ]);
  await mongoose.disconnect();
});

test('below Elite: locked status, start refused', async () => {
  for (const tier of ['free', 'starter', 'pro']) {
    const user = await makeUser(tier);
    expect(await programme.getStatus(user)).toEqual({ status: 'locked', upgradeTier: 'elite' });
    await expect(programme.start(user)).rejects.toMatchObject({ statusCode: 403 });
  }
});

test('Elite: not started -> the 4 weeks are explained', async () => {
  const user = await makeUser('elite');
  const s = await programme.getStatus(user);
  expect(s.status).toBe('none');
  expect(s.weeks.map((w) => w.day)).toEqual([1, 8, 15, 22]);
});

test('start opens week 1 as an active programme mission; second start reuses it', async () => {
  const user = await makeUser('elite');
  const now = new Date();
  const s = await programme.start(user, { now });
  expect(s).toMatchObject({ status: 'active', day: 1, weeksDone: 0 });
  expect(s.weeks.map((w) => w.status)).toEqual(['in_progress', 'locked', 'locked', 'locked']);
  const again = await programme.start(user, { now });
  expect(again.id).toBe(s.id);
  expect(await DisciplineProgramme.countDocuments({ user: user._id })).toBe(1);
  const a = await MissionAssignment.findById(s.weeks[0].missionId).lean();
  expect(a).toMatchObject({ status: 'active', recommendedBy: 'programme', programmeWeek: 1 });
  expect(a.missionSnapshot).toMatchObject({ validationType: 'stop_loss_required', progressMode: 'total_trades', target: 10 });
  // Hidden from the public template list.
  expect((await MissionTemplate.findById(a.template).lean()).isActive).toBe(false);
});

test('weeks unlock on day 8, 15 and 22; earlier weeks stay open', async () => {
  const user = await makeUser('elite');
  const start = noonIst(22);
  await programme.start(user, { now: start });
  expect((await programme.getStatus(user, { now: at(start, 6) })).weeks.filter((w) => w.unlocked)).toHaveLength(1);
  expect((await programme.getStatus(user, { now: at(start, 7) })).weeks.filter((w) => w.unlocked)).toHaveLength(2);
  const s = await programme.getStatus(user, { now: at(start, 21.25) });
  expect(s.weeks.map((w) => w.status)).toEqual(['in_progress', 'in_progress', 'in_progress', 'in_progress']);
  expect(s.day).toBe(22);
  expect(await MissionAssignment.countDocuments({ user: user._id, recommendedBy: 'programme' })).toBe(4);
});

test('the existing mission engine moves week 1 on a stop-loss trade', async () => {
  const user = await makeUser('elite');
  const s = await programme.start(user);
  const { onTradeSaved } = require('../../services/missionProgressService');
  await onTradeSaved(user._id, { _id: new mongoose.Types.ObjectId(), user: user._id, pair: 'EURUSD', stopLoss: 1.09, entryPrice: 1.1, profit: -5, tradeDate: new Date(), createdAt: new Date() });
  const after = await programme.getStatus(user);
  expect(after.weeks[0].progress).toBe(1);
  expect(s.weeks[0].progress).toBe(0);
});

test('all four weeks completed -> programme completed with the badge', async () => {
  const user = await makeUser('elite');
  const start = new Date(Date.now() - 25 * DAY);
  await programme.start(user, { now: start });
  await programme.getStatus(user, { now: at(start, 22) });
  await MissionAssignment.updateMany({ user: user._id, recommendedBy: 'programme' }, { $set: { status: 'completed', completedAt: new Date() } });
  const done = await programme.getStatus(user, { now: at(start, 24) });
  expect(done).toMatchObject({ status: 'completed', weeksDone: 4, badge: DISCIPLINE_PROGRAMME.badge });
  // A finished programme can be followed by a new one.
  expect((await programme.start(user)).status).toBe('active');
});

test('not done by day 45 -> expired and open week missions archived', async () => {
  const user = await makeUser('elite');
  const start = new Date(Date.now() - 50 * DAY);
  await programme.start(user, { now: start });
  await programme.getStatus(user, { now: at(start, 22) });
  const s = await programme.getStatus(user, { now: at(start, 46) });
  expect(s.status).toBe('expired');
  expect(await MissionAssignment.countDocuments({ user: user._id, recommendedBy: 'programme', status: 'archived' })).toBe(4);
});

test('leave archives open weeks; leaving twice is a 404', async () => {
  const user = await makeUser('elite');
  await programme.start(user);
  expect(await programme.leave(user)).toEqual({ status: 'none' });
  expect(await MissionAssignment.countDocuments({ user: user._id, recommendedBy: 'programme', status: 'active' })).toBe(0);
  expect((await programme.getStatus(user)).status).toBe('none');
  await expect(programme.leave(user)).rejects.toMatchObject({ statusCode: 404 });
});

test('programme weeks do not use up the 3 active mission slots', async () => {
  const user = await makeUser('elite');
  const start = new Date(Date.now() - 22 * DAY);
  await programme.start(user, { now: start });
  await programme.getStatus(user, { now: at(start, 22) }); // 4 programme missions active
  const tpl = await MissionTemplate.create({
    name: 'Own', description: 'Own mission', category: 'discipline', difficulty: 'beginner',
    validationType: 'trade_logged', progressMode: 'total_days', target: 3, unit: 'days', ownerUser: user._id, isActive: false,
  });
  const own = await MissionAssignment.create({ user: user._id, template: tpl._id, status: 'available', missionSnapshot: missionService.buildSnapshot(tpl.toObject()) });
  const accepted = await missionService.acceptMission(user._id, own._id, { user });
  expect(accepted.status).toBe('active');
});

test('unlock day maths: calendar days in the trader timezone', () => {
  const start = new Date('2026-12-01T10:00:00Z');
  expect(DISCIPLINE_PROGRAMME.weeks.map((w) => programme.unlockAt(start, w, 'UTC').toISOString().slice(0, 10))).toEqual(['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-22']);
  expect(programme.dayOf(start, new Date('2026-12-01T23:00:00Z'), 'UTC')).toBe(1);
  expect(programme.dayOf(start, new Date('2026-12-08T10:00:00Z'), 'UTC')).toBe(8);
  // India: a week opens at local midnight, not at the hour Start was pressed.
  expect(programme.unlockAt(start, DISCIPLINE_PROGRAMME.weeks[1]).toISOString()).toBe('2026-12-07T18:30:00.000Z');
  // 23:00 UTC is already the next day in India.
  expect(programme.dayOf(start, new Date('2026-12-01T23:00:00Z'))).toBe(2);
});

test('a back-dated trade does not count; a trade from the morning a week opens does', async () => {
  const user = await makeUser('elite');
  const start = noonIst(8);
  await programme.start(user, { now: start });
  const { onTradeSaved } = require('../../services/missionProgressService');
  const trade = (when) => ({ _id: new mongoose.Types.ObjectId(), user: user._id, pair: 'EURUSD', stopLoss: 1.09, setupRules: [{ label: 'x', followed: true }], profit: 5, tradeDate: when, createdAt: new Date() });
  // Dated before the programme started: never counts.
  await onTradeSaved(user._id, trade(at(start, -3)));
  // Week 2 opens on day 8 at local midnight; a trade at 09:00 that day counts
  // for week 2, even though nobody opened Missions first (the save opens it).
  const morningDay8 = new Date(start.getTime() + 7 * DAY - 3.5 * 3600000);
  await onTradeSaved(user._id, trade(morningDay8));
  const s = await programme.getStatus(user, { now: at(start, 7.1) });
  expect(s.weeks[0].progress).toBe(1);
  expect(s.weeks[1]).toMatchObject({ status: 'in_progress', progress: 1 });
});

test('behind and extra time are reported', async () => {
  const user = await makeUser('elite');
  const start = noonIst(33);
  await programme.start(user, { now: start });
  const s = await programme.getStatus(user, { now: at(start, 32) });
  expect(s).toMatchObject({ status: 'active', day: 30, extraTime: true, behind: true });
  expect(s.daysLeft).toBe(13);
  const early = await makeUser('elite');
  await programme.start(early, { now: noonIst(2) });
  expect(await programme.getStatus(early)).toMatchObject({ extraTime: false, behind: false });
});

test('the daily job opens due weeks without anyone visiting Missions', async () => {
  const user = await makeUser('elite');
  await programme.start(user, { now: noonIst(9) });
  expect(await MissionAssignment.countDocuments({ user: user._id, recommendedBy: 'programme' })).toBe(1);
  await programme.advanceForUser(user._id);
  expect(await MissionAssignment.countDocuments({ user: user._id, recommendedBy: 'programme' })).toBe(2);
});

describe('Elite lapses mid-programme: paused, progress kept', () => {
  const lapse = (id) => User.collection.updateOne({ _id: id }, { $set: { entitlements: [], subscriptionStatus: 'expired', subscriptionExpiry: new Date(Date.now() - DAY) } });
  const renew = (id) => User.collection.updateOne({ _id: id }, { $set: {
    subscriptionStatus: 'active', subscriptionExpiry: future(),
    entitlements: [{ source: 'razorpay', tier: 'elite', startsAt: new Date(Date.now() - DAY), expiresAt: future() }],
  } });
  const slTrade = (userId) => ({ _id: new mongoose.Types.ObjectId(), user: userId, pair: 'EURUSD', stopLoss: 1.09, profit: 5, tradeDate: new Date(), createdAt: new Date() });

  test('nothing counts and no week opens while lapsed; the card says paused; renewal resumes', async () => {
    const { onTradeSaved } = require('../../services/missionProgressService');
    const user = await makeUser('elite');
    await programme.start(user, { now: noonIst(9) }); // day 10: week 2 is due
    await lapse(user._id);
    const lapsed = await User.findById(user._id).lean();

    await onTradeSaved(user._id, slTrade(user._id));
    await programme.advanceForUser(user._id);
    const w1 = await MissionAssignment.findOne({ user: user._id, recommendedBy: 'programme', programmeWeek: 1 }).lean();
    expect(w1.currentProgress).toBe(0);
    expect(await MissionAssignment.countDocuments({ user: user._id, recommendedBy: 'programme' })).toBe(1);

    const s = await programme.getStatus(lapsed);
    expect(s).toMatchObject({ status: 'locked', upgradeTier: 'elite', paused: { weeksDone: 0 } });
    expect(typeof s.paused.endsAt).toBe('string');

    await renew(user._id);
    await onTradeSaved(user._id, slTrade(user._id)); // also opens week 2 (day 10)
    const after = await programme.getStatus(await User.findById(user._id).lean());
    expect(after.status).toBe('active');
    expect(after.weeks[0].progress).toBe(1);
    expect(after.weeks[1].status).toBe('in_progress');
  });

  test('lapsed with no programme: the plain lock', async () => {
    const user = await makeUser('pro');
    expect(await programme.getStatus(user)).toEqual({ status: 'locked', upgradeTier: 'elite' });
  });
});
