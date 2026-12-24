'use strict';

// Missions by tier against a real MongoDB (Phase 3, T10): accept gating,
// recommendations per tier (Elite personalised), browse annotations, richer
// progress detail, downgrade / upgrade, custom missions, concurrency.
// Trades / reflections are mocked; templates and assignments are real.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const mockData = { trades: [], indian: [], user: null };
const mockQuery = (get) => {
  const q = { select: () => q, sort: () => q, limit: () => q, lean: async () => get(), catch: () => get() };
  return q;
};
jest.mock('../../models/Trade', () => ({ find: jest.fn(() => mockQuery(() => mockData.trades)) }));
jest.mock('../../models/IndianTrade', () => ({ find: jest.fn(() => mockQuery(() => mockData.indian)) }));
jest.mock('../../models/DailyReflection', () => ({ find: jest.fn(() => mockQuery(() => [])) }));
jest.mock('../../models/WeeklyReport', () => ({ find: jest.fn(() => mockQuery(() => [])) }));

const mongoose = require('mongoose');
const MissionTemplate = require('../../models/MissionTemplate');
const MissionAssignment = require('../../models/MissionAssignment');
const UsageCounter = require('../../models/UsageCounter');
const svc = require('../../services/missionService');
const { recommendMissions } = require('../../services/aiMissionRecommendationService');
const { templateLevel } = require('../../utils/missionTiers');

const DAY = 86400000;
const future = () => new Date(Date.now() + 10 * DAY);
const tierUser = (tier, _id = new mongoose.Types.ObjectId()) => ({
  _id,
  ...(tier === 'free' ? {} : {
    subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future(),
    entitlements: [{ source: 'razorpay', tier, startsAt: new Date(Date.now() - DAY), expiresAt: future() }],
  }),
});

// Weak risk habits: no stop on most trades, 3% risk, poor R:R, FOMO notes.
function weakTrades(n = 12) {
  return Array.from({ length: n }, (_, i) => ({
    pair: 'EURUSD',
    profit: i % 2 ? -50 : 40,
    stopLoss: i % 4 === 0 ? 1.1 : 0,
    riskRewardRatio: '1:1',
    notes: i % 3 === 0 ? 'fomo entry, chased the move' : '',
    setupRules: [],
    tradeDate: new Date(Date.now() - (i + 1) * 3600 * 1000 * 5),
    createdAt: new Date(Date.now() - (i + 1) * 3600 * 1000 * 5),
  }));
}

const byName = async (name) => MissionTemplate.findOne({ name }).lean();

async function attempt(fn) {
  try {
    return { ok: true, value: await fn() };
  } catch (error) {
    return { ok: false, status: error.statusCode, code: error.errorCode, details: error.details };
  }
}

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
  await Promise.all([MissionTemplate.syncIndexes(), MissionAssignment.syncIndexes(), UsageCounter.syncIndexes()]);
});
beforeEach(async () => {
  await Promise.all([MissionTemplate.deleteMany({}), MissionAssignment.deleteMany({}), UsageCounter.deleteMany({})]);
  await svc.seedMissionTemplates();
  mockData.trades = weakTrades();
});
afterAll(async () => {
  // Leave the shared test database as found (other suites browse templates).
  await Promise.all([MissionTemplate.deleteMany({}), MissionAssignment.deleteMany({}), UsageCounter.deleteMany({})]);
  await mongoose.disconnect();
});

describe('accept gating', () => {
  test('Starter accepts a basic mission and is refused an advanced one (403 TIER_REQUIRED)', async () => {
    const user = tierUser('starter');
    const basic = await svc.assignMission(user._id, (await byName('Stop Loss on Every Trade'))._id);
    const advanced = await svc.assignMission(user._id, (await byName('Plan-Consistent Month'))._id);
    expect((await attempt(() => svc.acceptMission(user._id, basic.id, { user }))).ok).toBe(true);
    expect(await attempt(() => svc.acceptMission(user._id, advanced.id, { user })))
      .toEqual(expect.objectContaining({ ok: false, status: 403, code: 'TIER_REQUIRED', details: expect.objectContaining({ requiredTier: 'pro', feature: 'missions' }) }));
  });

  test('Free behaves like Starter', async () => {
    const user = tierUser('free');
    const advanced = await svc.assignMission(user._id, (await byName('Rule Adherence Streak'))._id);
    expect((await attempt(() => svc.acceptMission(user._id, advanced.id, { user }))).code).toBe('TIER_REQUIRED');
  });

  test('Pro accepts advanced; a legacy "premium" snapshot needs Pro', async () => {
    const pro = tierUser('pro');
    const starter = tierUser('starter');
    const legacy = await MissionTemplate.create({ name: 'Legacy premium', description: 'd', category: 'discipline', difficulty: 'beginner', validationType: 'trade_logged', progressMode: 'total_days', target: 3, unit: 'days', requiredPlan: 'premium' });
    const a = await svc.assignMission(pro._id, legacy._id);
    const b = await svc.assignMission(starter._id, legacy._id);
    expect((await attempt(() => svc.acceptMission(pro._id, a.id, { user: pro }))).ok).toBe(true);
    expect((await attempt(() => svc.acceptMission(starter._id, b.id, { user: starter }))).code).toBe('TIER_REQUIRED');
  });
});

describe('start from Browse', () => {
  test('Starter starts a basic mission in one step; starting again returns the same one', async () => {
    const user = tierUser('starter');
    const tpl = await byName('Stop Loss on Every Trade');
    const first = await svc.startFromTemplate(user._id, tpl._id, { user });
    expect(first.status).toBe('active');
    const again = await svc.startFromTemplate(user._id, tpl._id, { user });
    expect(String(again.id)).toBe(String(first.id));
    expect(await MissionAssignment.countDocuments({ user: user._id })).toBe(1);
  });

  test('a locked mission is refused and leaves no record', async () => {
    const user = tierUser('starter');
    const tpl = await byName('Plan-Consistent Month');
    expect((await attempt(() => svc.startFromTemplate(user._id, tpl._id, { user }))).code).toBe('TIER_REQUIRED');
    expect(await MissionAssignment.countDocuments({ user: user._id })).toBe(0);
  });

  test('a 4th active mission hits the limit', async () => {
    const user = tierUser('starter');
    const names = ['Stop Loss on Every Trade', 'Daily Reflection Streak', 'Checklist Every Trade', '1% Risk Discipline'];
    for (const name of names.slice(0, 3)) await svc.startFromTemplate(user._id, (await byName(name))._id, { user });
    const fourth = await byName(names[3]);
    expect((await attempt(() => svc.startFromTemplate(user._id, fourth._id, { user }))).code).toBe('MAX_ACTIVE_MISSIONS_REACHED');
    expect(await MissionAssignment.countDocuments({ user: user._id, status: 'available' })).toBe(0);
  });
});

describe('recommendations by tier', () => {
  test('Starter only gets basic missions', async () => {
    const user = tierUser('starter');
    const { assigned } = await recommendMissions(user._id, { user });
    expect(assigned.length).toBeGreaterThan(0);
    for (const a of assigned) {
      const tpl = await MissionTemplate.findById(a.templateId).lean();
      expect(templateLevel(tpl)).toBe('basic');
      expect(a.personalised).toBe(false);
    }
  });

  test('Pro can be recommended advanced missions, standard targets', async () => {
    const user = tierUser('pro');
    const { assigned } = await recommendMissions(user._id, { user, maxRecommendations: 6 });
    const levels = await Promise.all(assigned.map(async (a) => templateLevel(await MissionTemplate.findById(a.templateId).lean())));
    expect(levels).toContain('advanced');
    for (const a of assigned) {
      const tpl = await MissionTemplate.findById(a.templateId).lean();
      expect(a.target).toBe(tpl.target);
    }
  });

  test('Elite gets personalised targets and reasons from their own numbers', async () => {
    const user = tierUser('elite');
    const { assigned } = await recommendMissions(user._id, { user });
    expect(assigned.length).toBeGreaterThan(0);
    for (const a of assigned) {
      const tpl = await MissionTemplate.findById(a.templateId).lean();
      expect(a.personalised).toBe(true);
      expect(a.personalisation).toEqual(expect.objectContaining({ baseTarget: tpl.target, target: a.target }));
      expect(a.target).toBeGreaterThanOrEqual(1);
      expect(a.target).toBeLessThanOrEqual(tpl.target * 2);
      expect(a.coachMessage).toMatch(/Your personal target/);
      expect(a.recommendationReason).toMatch(/\d/);
    }
  });

  test('picks carry their proof and order; the trader is told what they are based on', async () => {
    const user = tierUser('free');
    const { assigned, foundWeakSpot, profile } = await recommendMissions(user._id, { user });
    expect(foundWeakSpot).toBe(true);
    expect(profile).toEqual({ tradeCount: 12, insufficient: false, needed: 0 });
    expect(assigned.map((a) => a.pickRank)).toEqual([1, 2, 3]);
    expect(assigned.map((a) => a.recommendationReason)).toContain('9 of 12 trades had no stop loss in the last 30 days. Those trades lost $180 overall.');
  });

  test('checking again replaces unused picks, never running missions or own ones', async () => {
    const user = tierUser('elite');
    const own = await svc.createCustomMission(user._id, { name: 'Mine', validationType: 'trade_logged', target: 5 }, { user });
    const first = await recommendMissions(user._id, { user });
    await svc.acceptMission(user._id, first.assigned[0].id, { user });
    mockData.trades = weakTrades().map((t) => ({ ...t, stopLoss: 1.1, notes: '', emotionalTags: ['Revenge'] }));
    const second = await recommendMissions(user._id, { user });
    const open = await svc.getActiveMissions(user._id, { level: 'custom' });
    const ids = open.map((m) => String(m.id));
    expect(ids).toEqual(expect.arrayContaining([String(own.id), String(first.assigned[0].id), ...second.assigned.map((a) => String(a.id))]));
    expect(ids).toHaveLength(2 + second.assigned.length);
    expect(second.assigned.map((a) => a.recommendationReason).join()).toMatch(/revenge trades/);
  });

  test('after a downgrade the next check replaces picks above the new plan', async () => {
    const id = new mongoose.Types.ObjectId();
    await recommendMissions(id, { user: tierUser('pro', id), maxRecommendations: 6 });
    expect((await svc.getActiveMissions(id, { level: 'basic' })).some((m) => m.locked)).toBe(true);
    await recommendMissions(id, { user: tierUser('starter', id) });
    const after = await svc.getActiveMissions(id, { level: 'basic' });
    expect(after.length).toBeGreaterThan(0);
    expect(after.some((m) => m.locked)).toBe(false);
  });

  test('too few trades: says how many more, keeps earlier picks', async () => {
    const user = tierUser('pro');
    const { assigned } = await recommendMissions(user._id, { user });
    mockData.trades = weakTrades(1);
    const r = await recommendMissions(user._id, { user });
    expect(r).toMatchObject({ assigned: [], profile: { insufficient: true, tradeCount: 1, needed: 2 } });
    expect(await svc.getActiveMissions(user._id)).toHaveLength(assigned.length);
  });

  test('concurrent recommends create no duplicates and no errors', async () => {
    const user = tierUser('pro');
    const results = await Promise.all(Array.from({ length: 4 }, () => attempt(() => recommendMissions(user._id, { user }))));
    expect(results.every((r) => r.ok)).toBe(true);
    const open = await MissionAssignment.find({ user: user._id, status: { $in: ['available', 'accepted', 'active'] } }).lean();
    expect(new Set(open.map((a) => String(a.template))).size).toBe(open.length);
  });
});

describe('browse and progress detail', () => {
  test('templates are annotated per tier, nothing is hidden', async () => {
    const starter = await svc.getAllTemplates({ level: 'basic' });
    expect(starter).toHaveLength(21);
    expect(starter.filter((t) => t.locked)).toHaveLength(13);
    expect(starter.find((t) => t.name === 'Plan-Consistent Month')).toEqual(expect.objectContaining({ locked: true, requiredTier: 'pro' }));
    const pro = await svc.getAllTemplates({ level: 'advanced' });
    expect(pro.filter((t) => t.locked)).toHaveLength(0);
  });

  test('Pro sees richer progress detail; Starter sees the original shape', async () => {
    const user = tierUser('pro');
    const a = await svc.assignMission(user._id, (await byName('Daily Reflection Streak'))._id);
    await svc.acceptMission(user._id, a.id, { user });
    await MissionAssignment.updateOne({ _id: a.id }, { $set: { currentProgress: 2 }, $push: { progressEvents: { $each: [
      { eventType: 'day_pass', progressAfter: 1, passed: true, referenceDate: '2026-11-27' },
      { eventType: 'day_pass', progressAfter: 2, passed: true, referenceDate: '2026-11-28' },
    ] } } });
    const [proView] = await svc.getActiveMissions(user._id, { level: 'advanced' });
    expect(proView.progressDetail).toEqual(expect.objectContaining({ passRate: 100, bestRun: 2, evaluated: 2 }));
    const [starterView] = await svc.getActiveMissions(user._id, { level: 'basic' });
    expect(starterView).not.toHaveProperty('progressDetail');
    expect(starterView.currentProgress).toBe(2);
  });
});

describe('downgrade and upgrade', () => {
  test('an active advanced mission survives a downgrade and still completes; new advanced accepts are refused', async () => {
    const id = new mongoose.Types.ObjectId();
    const pro = tierUser('pro', id);
    const starter = tierUser('starter', id);
    const a = await svc.assignMission(id, (await byName('Rule Adherence Streak'))._id);
    await svc.acceptMission(id, a.id, { user: pro });

    // Now Starter: the active mission is untouched and listed.
    const [listed] = await svc.getActiveMissions(id, { level: 'basic' });
    expect(listed).toEqual(expect.objectContaining({ status: 'active', locked: false }));
    const done = await svc.completeMission(id, a.id);
    expect(done.status).toBe('completed');

    const next = await svc.assignMission(id, (await byName('Plan-Consistent Month'))._id);
    expect((await attempt(() => svc.acceptMission(id, next.id, { user: starter }))).code).toBe('TIER_REQUIRED');
    const [available] = (await svc.getActiveMissions(id, { level: 'basic' })).filter((m) => m.status === 'available');
    expect(available.locked).toBe(true);

    const history = await svc.getMissionHistory(id, { level: 'basic' });
    expect(history.total).toBe(1);
    expect((await svc.getMissionStats(id)).completed).toBe(1);
  });

  test('upgrading unlocks a previously locked available mission', async () => {
    const id = new mongoose.Types.ObjectId();
    const a = await svc.assignMission(id, (await byName('Plan-Consistent Month'))._id);
    expect((await attempt(() => svc.acceptMission(id, a.id, { user: tierUser('starter', id) }))).ok).toBe(false);
    expect((await attempt(() => svc.acceptMission(id, a.id, { user: tierUser('pro', id) }))).ok).toBe(true);
  });
});

describe('Elite custom missions', () => {
  const body = { name: 'Stops on 10 trades', validationType: 'stop_loss_required', progressMode: 'total_trades', target: 10 };

  test('create, hidden from browse and recommendations, accept, complete', async () => {
    const user = tierUser('elite');
    const created = await svc.createCustomMission(user._id, body, { user });
    expect(created).toEqual(expect.objectContaining({ status: 'available', isCustom: true, requiredTier: 'elite', target: 10, unit: 'trades' }));
    expect((await svc.getAllTemplates({ level: 'custom' })).find((t) => t.name === body.name)).toBeUndefined();
    const { assigned } = await recommendMissions(user._id, { user });
    expect(assigned.find((a) => a.name === body.name)).toBeUndefined();
    await svc.acceptMission(user._id, created.id, { user });
    expect((await svc.completeMission(user._id, created.id)).status).toBe('completed');
  });

  test('Pro is refused (403 TIER_REQUIRED); invalid bodies get 400; open custom missions are capped at 3', async () => {
    const pro = tierUser('pro');
    expect((await attempt(() => svc.createCustomMission(pro._id, body, { user: pro }))).code).toBe('TIER_REQUIRED');
    const elite = tierUser('elite');
    expect((await attempt(() => svc.createCustomMission(elite._id, { ...body, target: 9999 }, { user: elite }))).status).toBe(400);
    for (let i = 0; i < 3; i += 1) await svc.createCustomMission(elite._id, { ...body, name: `Custom ${i}` }, { user: elite });
    expect((await attempt(() => svc.createCustomMission(elite._id, { ...body, name: 'Fourth' }, { user: elite }))).code).toBe('MAX_CUSTOM_MISSIONS_REACHED');
  });

  test('a downgraded Elite keeps an active custom mission; an available one becomes locked', async () => {
    const id = new mongoose.Types.ObjectId();
    const elite = tierUser('elite', id);
    const active = await svc.createCustomMission(id, { ...body, name: 'Active custom' }, { user: elite });
    await svc.acceptMission(id, active.id, { user: elite });
    const pending = await svc.createCustomMission(id, { ...body, name: 'Pending custom' }, { user: elite });
    const views = await svc.getActiveMissions(id, { level: 'advanced' });
    expect(views.find((m) => m.id.equals(active.id))).toEqual(expect.objectContaining({ status: 'active', locked: false }));
    expect(views.find((m) => m.id.equals(pending.id)).locked).toBe(true);
    expect((await attempt(() => svc.acceptMission(id, pending.id, { user: tierUser('pro', id) }))).code).toBe('TIER_REQUIRED');
  });
});

describe('concurrency', () => {
  test('parallel accepts never exceed the 3-active cap', async () => {
    const user = tierUser('elite');
    const templates = await MissionTemplate.find({}).limit(6).lean();
    const assigned = [];
    for (const t of templates) assigned.push(await svc.assignMission(user._id, t._id));
    await svc.acceptMission(user._id, assigned[0].id, { user });
    const results = await Promise.all(assigned.slice(1).map((a) => attempt(() => svc.acceptMission(user._id, a.id, { user }))));
    const active = await MissionAssignment.countDocuments({ user: user._id, status: { $in: ['accepted', 'active'] } });
    expect(active).toBeLessThanOrEqual(3);
    for (const r of results.filter((x) => !x.ok)) expect(['MISSION_BUSY', 'MAX_ACTIVE_MISSIONS_REACHED']).toContain(r.code);
    const lease = await UsageCounter.findOne({ user: user._id, key: 'missions-accept' }).lean();
    expect(lease.count).toBe(0);
  });

  test('a concurrent duplicate assign returns the same assignment', async () => {
    const user = tierUser('pro');
    const tpl = await byName('Stop Loss on Every Trade');
    const [a, b] = await Promise.all([svc.assignMission(user._id, tpl._id), svc.assignMission(user._id, tpl._id)]);
    expect(String(a.id)).toBe(String(b.id));
  });
});
