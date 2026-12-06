'use strict';

// Play and App Store tiers against a real MongoDB (Phase 3, T3): recompute
// writes the source's tier windows from the purchased base plan / product,
// legacy durations resolve to PRO, and other sources are never touched.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../services/authCacheService', () => ({ invalidateAuthCache: jest.fn().mockResolvedValue(true) }));

const mongoose = require('mongoose');
const User = require('../../models/Users');
const PlaySubscription = require('../../models/PlaySubscription');
const AppStoreSubscription = require('../../models/AppStoreSubscription');
const { recomputePlayEntitlement } = require('../../services/googlePlayBillingService');
const { recomputeAppStoreEntitlement } = require('../../services/appStoreBillingService');
const { getUserTier, resolveTier } = require('../../services/entitlementService');
// The paid tier (without the 7-day Pro taste a first Starter purchase adds).
const paidTier = (doc) => resolveTier(doc, Date.now(), { withTaste: false });
const { SELLABLE_BASE_PLAN_IDS } = require('../../constants/googlePlay');
const { SELLABLE_PRODUCT_IDS } = require('../../constants/appStore');

const DAY = 86400000;
let n = 0;

async function makeUser(extra = {}) {
  const { insertedId } = await User.collection.insertOne({ email: `s-${Date.now()}-${n += 1}@x.io`, name: 'S', ...extra });
  return insertedId;
}
function playRow(user, basePlanId, { state = 'active', expiry = new Date(Date.now() + 20 * DAY) } = {}) {
  n += 1;
  return PlaySubscription.collection.insertOne({
    user, purchaseToken: `tok-${Date.now()}-${n}-${'x'.repeat(40)}`, productId: 'edgecipline_pro', basePlanId,
    state, expiryTime: expiry, startTime: new Date(Date.now() - DAY), supersededAt: null, detachedAt: null,
  });
}
function appleRow(user, productId, { state = 'active', expiry = new Date(Date.now() + 20 * DAY) } = {}) {
  n += 1;
  return AppStoreSubscription.collection.insertOne({
    user, originalTransactionId: `ot-${Date.now()}-${n}`, productId, state, expiryTime: expiry,
    purchaseDate: new Date(Date.now() - DAY), environment: 'Sandbox', detachedAt: null,
  });
}

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
});
beforeEach(async () => {
  await Promise.all([User.collection.deleteMany({}), PlaySubscription.collection.deleteMany({}), AppStoreSubscription.collection.deleteMany({})]);
});
afterAll(async () => {
  await mongoose.disconnect();
});

test('only the three tiers are offered for sale', () => {
  expect(SELLABLE_BASE_PLAN_IDS).toEqual(['edgecipline-starter-monthly', 'edgecipline-pro-monthly', 'edgecipline-elite-monthly']);
  expect(SELLABLE_PRODUCT_IDS).toEqual(['com.edgecipline.starter.monthly', 'com.edgecipline.pro.monthly', 'com.edgecipline.elite.monthly']);
});

test.each([
  ['edgecipline-starter-monthly', 'starter'],
  ['edgecipline-pro-monthly', 'pro'],
  ['edgecipline-elite-monthly', 'elite'],
  ['edgecipline-pro-3month', 'pro'],
  ['edgecipline-pro-6month', 'pro'],
])('Play base plan %s grants %s', async (basePlanId, tier) => {
  const user = await makeUser();
  await playRow(user, basePlanId);
  await recomputePlayEntitlement(user);
  const doc = await User.findById(user).lean();
  expect(paidTier(doc)).toEqual({ tier, source: 'google_play' });
  // A first Starter purchase also unlocks Pro for 7 days; nothing else does.
  expect(Boolean(doc.proTaste)).toBe(tier === 'starter');
  if (tier === 'starter') expect(resolveTier(doc)).toEqual({ tier: 'pro', source: 'pro_taste' });
});

test.each([
  ['com.edgecipline.starter.monthly', 'starter'],
  ['com.edgecipline.pro.monthly', 'pro'],
  ['com.edgecipline.elite.monthly', 'elite'],
  ['com.edgecipline.pro.3month', 'pro'],
])('App Store product %s grants %s', async (productId, tier) => {
  const user = await makeUser();
  await appleRow(user, productId);
  await recomputeAppStoreEntitlement(user);
  const doc = await User.findById(user).lean();
  expect(paidTier(doc)).toEqual({ tier, source: 'app_store' });
  expect(Boolean(doc.proTaste)).toBe(tier === 'starter');
});

test('a Play recompute never removes Razorpay or App Store windows', async () => {
  const razorpay = { source: 'razorpay', tier: 'starter', startsAt: new Date(), expiresAt: new Date(Date.now() + 5 * DAY), ref: null };
  const apple = { source: 'app_store', tier: 'pro', startsAt: new Date(), expiresAt: new Date(Date.now() + 5 * DAY), ref: null };
  const user = await makeUser({ entitlements: [razorpay, apple] });
  await playRow(user, 'edgecipline-elite-monthly');
  await recomputePlayEntitlement(user);
  const doc = await User.findById(user).lean();
  expect(doc.entitlements.map((w) => w.source).sort()).toEqual(['app_store', 'google_play', 'razorpay']);
});

test('expiry / revocation removes the tier: lapsed purchase leaves no window and resolves to free', async () => {
  const user = await makeUser();
  await playRow(user, 'edgecipline-elite-monthly', { state: 'expired', expiry: new Date(Date.now() - DAY) });
  await recomputePlayEntitlement(user);
  const doc = await User.findById(user).lean();
  expect(doc.entitlements.filter((w) => w.source === 'google_play')).toEqual([]);
  expect(getUserTier(doc)).toBe('free');
});

test('a held (on_hold) Play purchase grants nothing even with a future expiry', async () => {
  const user = await makeUser();
  await playRow(user, 'edgecipline-elite-monthly', { state: 'on_hold' });
  await recomputePlayEntitlement(user);
  expect(getUserTier(await User.findById(user).lean())).toBe('free');
});

test('Play downgrade (Elite row superseded by a Starter row) resolves to Starter', async () => {
  const user = await makeUser();
  const old = await playRow(user, 'edgecipline-elite-monthly');
  await PlaySubscription.collection.updateOne({ _id: old.insertedId }, { $set: { supersededAt: new Date(), state: 'expired' } });
  await playRow(user, 'edgecipline-starter-monthly');
  await recomputePlayEntitlement(user);
  // Paid tier is Starter (a first Starter on the account also starts the
  // 7-day Pro taste, which the effective tier shows meanwhile).
  expect(paidTier(await User.findById(user).lean()).tier).toBe('starter');
});
