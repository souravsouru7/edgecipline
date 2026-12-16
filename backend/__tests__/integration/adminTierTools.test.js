'use strict';

// T15 admin tier tools against a real MongoDB: tier fields on the admin user
// lists, the ?tier= filter, the users-per-tier summary and AI cost by tier.
// Every tier must match entitlementService.resolveTier (what the app gates on).

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const mongoose = require('mongoose');
const User = require('../../models/Users');
const AiUsage = require('../../models/AiUsage');
const admin = require('../../admin/controllers/adminUserController');
const adminUserRoutes = require('../../admin/routes/adminUserRoutes');
const { adminAuth } = require('../../middleware/adminAuth');
const { getCostAnalytics } = require('../../services/aiCostAnalyticsService');
const { adminTierFields } = require('../../services/adminTierService');

const DAY = 86400000;
const future = (n = 10) => new Date(Date.now() + n * DAY);
const past = (n = 3) => new Date(Date.now() - n * DAY);
const win = (source, tier, startsAt = past(1), expiresAt = future()) => ({ source, tier, startsAt, expiresAt });
const created = [];

const FIXTURES = {
  free: { doc: {}, tier: 'free', provider: null },
  starterRazorpay: {
    doc: { subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future(), entitlements: [win('razorpay', 'starter')] },
    tier: 'starter', provider: 'razorpay',
  },
  proPlay: { doc: { playEntitlementExpiry: future(20), entitlements: [win('google_play', 'pro', past(1), future(20))] }, tier: 'pro', provider: 'google_play' },
  eliteAppStore: { doc: { appStoreEntitlementExpiry: future(15), entitlements: [win('app_store', 'elite', past(1), future(15))] }, tier: 'elite', provider: 'app_store' },
  legacyPro: { doc: { subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future() }, tier: 'pro', provider: 'razorpay' },
  expiredRazorpay: {
    doc: { subscriptionStatus: 'expired', subscriptionPlan: 'monthly', subscriptionExpiry: past(2), entitlements: [win('razorpay', 'pro', past(32), past(2))] },
    tier: 'free', provider: null,
  },
  // Web plan lapsed, Play still live: shows on the expired list but is Pro.
  expiredWebLivePlay: {
    doc: {
      subscriptionStatus: 'expired', subscriptionPlan: 'monthly', subscriptionExpiry: past(1),
      playEntitlementExpiry: future(9), entitlements: [win('razorpay', 'starter', past(31), past(1)), win('google_play', 'pro', past(1), future(9))],
    },
    tier: 'pro', provider: 'google_play',
  },
};
const ids = {};

async function makeUser(key, fixture) {
  const _id = new mongoose.Types.ObjectId();
  created.push(_id);
  ids[key] = String(_id);
  await User.collection.insertOne({ _id, name: 'T15', email: `${_id}@t15.local`, role: 'user', createdAt: new Date(), ...fixture.doc });
}

function call(handler, req) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve(body); },
    };
    handler({ query: {}, params: {}, body: {}, ...req }, res, reject);
  });
}

const listUsers = (query = {}) => call(admin.getAllUsers, { query: { limit: '100', ...query } });
const rowFor = (body, key) => body.users.find((u) => String(u._id) === ids[key]);

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
});
afterAll(async () => {
  await Promise.all([
    User.collection.deleteMany({ _id: { $in: created } }),
    AiUsage.collection.deleteMany({ user: { $in: created } }),
  ]);
  await mongoose.disconnect();
});

describe('tier summary', () => {
  let before;
  let after;
  beforeAll(async () => {
    before = await call(admin.getUserTierSummary, {});
    for (const [key, fixture] of Object.entries(FIXTURES)) await makeUser(key, fixture);
    after = await call(admin.getUserTierSummary, {});
  });

  test('counts users per tier and per paying source', () => {
    const delta = (tier, field) => after.byTier[tier][field] - before.byTier[tier][field];
    expect(after.totalUsers - before.totalUsers).toBe(7);
    expect(after.paid - before.paid).toBe(5);
    expect(after.free - before.free).toBe(2);
    expect(delta('starter', 'total')).toBe(1);
    expect(delta('starter', 'razorpay')).toBe(1);
    expect(delta('pro', 'total')).toBe(3);
    expect(delta('pro', 'google_play')).toBe(2);
    expect(delta('pro', 'razorpay')).toBe(1);
    expect(delta('elite', 'total')).toBe(1);
    expect(delta('elite', 'app_store')).toBe(1);
  });

  test('per-source counts add up to each tier total', () => {
    for (const row of Object.values(after.byTier)) {
      expect(row.razorpay + row.google_play + row.app_store + row.trial).toBe(row.total);
    }
  });
});

describe('admin user list', () => {
  test.each(Object.entries(FIXTURES))('%s: tier fields match the app resolver', async (key, fixture) => {
    const body = await listUsers({ tier: fixture.tier });
    const row = rowFor(body, key);
    expect(row).toBeDefined();
    expect(row.tier).toBe(fixture.tier);
    expect(row.provider).toBe(fixture.provider);
    const user = await User.findById(ids[key]).lean();
    expect(row.tierLabel).toBe(adminTierFields(user).tierLabel);
  });

  test('legacy fields are kept', async () => {
    const row = rowFor(await listUsers(), 'starterRazorpay');
    expect(row.subscriptionPlan).toBe('monthly');
    expect(row.subscriptionStatus).toBe('active');
    expect(row.tradeCount).toBe(0);
    expect(row.password).toBeUndefined();
  });

  test('effective expiry is the furthest live provider date', async () => {
    const row = rowFor(await listUsers(), 'expiredWebLivePlay');
    expect(new Date(row.effectiveExpiry).getTime()).toBe(FIXTURES.expiredWebLivePlay.doc.playEntitlementExpiry.getTime());
    expect(rowFor(await listUsers({ tier: 'free' }), 'free').effectiveExpiry).toBeNull();
  });

  test('?tier= returns only that tier', async () => {
    for (const tier of ['free', 'starter', 'pro', 'elite']) {
      const body = await listUsers({ tier });
      expect(body.tier).toBe(tier);
      expect(body.users.every((u) => u.tier === tier)).toBe(true);
      for (const [key, fixture] of Object.entries(FIXTURES)) {
        if (fixture.tier !== tier) expect(rowFor(body, key)).toBeUndefined();
      }
    }
  });

  test('?tier= is case-insensitive and total follows the filter', async () => {
    const body = await listUsers({ tier: 'ELITE' });
    expect(body.tier).toBe('elite');
    expect(body.total).toBe(body.users.length);
  });

  test('an unknown tier is a 400', async () => {
    await expect(listUsers({ tier: 'platinum' })).rejects.toMatchObject({ statusCode: 400, errorCode: 'VALIDATION_ERROR' });
  });

  test('?q= finds a user by part of the email, any case', async () => {
    const body = await listUsers({ q: ids.proPlay.slice(-10).toUpperCase() });
    expect(body.users.map((u) => String(u._id))).toEqual([ids.proPlay]);
    expect(body.total).toBe(1);
  });

  test('?q= works with ?tier=', async () => {
    expect((await listUsers({ q: ids.proPlay, tier: 'pro' })).total).toBe(1);
    expect((await listUsers({ q: ids.proPlay, tier: 'free' })).total).toBe(0);
  });

  test('?q= treats regex characters as plain text', async () => {
    const body = await listUsers({ q: '.*(' });
    expect(body.total).toBe(0);
  });
});

describe('expired users list', () => {
  test('rows carry tier fields; a live store plan shows its tier', async () => {
    const rows = await call(admin.getExpiredUsers, {});
    const live = rows.find((u) => String(u._id) === ids.expiredWebLivePlay);
    const lapsed = rows.find((u) => String(u._id) === ids.expiredRazorpay);
    expect(Array.isArray(rows)).toBe(true);
    expect(live).toMatchObject({ tier: 'pro', provider: 'google_play' });
    expect(lapsed).toMatchObject({ tier: 'free', provider: null });
  });
});

describe('AI cost by tier', () => {
  test('spend is attributed to the payer\'s current tier', async () => {
    const byTier = (data) => Object.fromEntries(data.byTier.map((r) => [r.tier, r]));
    const base = byTier(await getCostAnalytics({}));
    const row = (key, costUsd) => ({
      user: new mongoose.Types.ObjectId(ids[key]), feature: 'coach', costUsd, costInr: 0, costSource: 'metered', ok: true, createdAt: new Date(),
    });
    await AiUsage.collection.insertMany([
      row('eliteAppStore', 0.5), row('eliteAppStore', 0.25),
      row('starterRazorpay', 0.1),
      row('free', 9), // free users never count as payers
    ]);
    const next = byTier(await getCostAnalytics({}));

    expect(next.elite.costUsd - base.elite.costUsd).toBeCloseTo(0.75);
    expect(next.elite.requests - base.elite.requests).toBe(2);
    expect(next.starter.costUsd - base.starter.costUsd).toBeCloseTo(0.1);
    expect(next.pro.costUsd - base.pro.costUsd).toBeCloseTo(0);
    expect(next.elite.payers).toBe(base.elite.payers);
    expect(next.elite.avgCostPerPayerUsd).toBeCloseTo(next.elite.costUsd / next.elite.payers);
    expect(next.elite.costInr).toBeGreaterThan(next.elite.costUsd);
    expect(Object.keys(next)).toEqual(['starter', 'pro', 'elite']);
  });
});

test('GET /tier-summary is admin-only', () => {
  const layer = adminUserRoutes.stack.find((l) => l.route?.path === '/tier-summary');
  expect(layer.route.methods.get).toBe(true);
  expect(layer.route.stack[0].handle).toBe(adminAuth);
});
