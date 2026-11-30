'use strict';

// Tier windows against a real MongoDB (Phase 3, T2): the ledger sync writes
// Razorpay windows atomically without touching other sources, in every
// ledger mode, and refunds / upgrades resolve to the right tier.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const mongoose = require('mongoose');
const User = require('../../models/Users');
const Payment = require('../../models/Payment');
const EntitlementAdjustment = require('../../models/EntitlementAdjustment');
const { appConfig } = require('../../config');
const { syncRazorpayEntitlement } = require('../../services/entitlementLedgerService');
const { getPaidTier, getUserTier } = require('../../services/entitlementService');

const DAY = 86400000;
const originalMode = appConfig.entitlementLedger.mode;

async function makeUser(extra = {}) {
  const { insertedId } = await User.collection.insertOne({ email: `t-${Date.now()}-${Math.random()}@x.io`, name: 'T', ...extra });
  return insertedId;
}
let seq = 0;
async function pay(user, { planType, tier, days = 30, at = new Date(), status = 'completed' }) {
  seq += 1;
  return Payment.collection.insertOne({
    user, amount: 1, status, paymentMethod: 'razorpay', transactionId: `t-${Date.now()}-${seq}`,
    planType, tier, subscriptionDays: days, grantedAt: at, createdAt: at,
  });
}

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
});
beforeEach(async () => {
  await Promise.all([User.collection.deleteMany({}), Payment.collection.deleteMany({}), EntitlementAdjustment.deleteMany({})]);
});
afterAll(async () => {
  appConfig.entitlementLedger.mode = originalMode;
  await mongoose.disconnect();
});

test('shadow mode writes Razorpay tier windows without touching expiry or other sources', async () => {
  appConfig.entitlementLedger.mode = 'shadow';
  const playWindow = { source: 'google_play', tier: 'elite', startsAt: new Date(), expiresAt: new Date(Date.now() + 5 * DAY), ref: null };
  const storedExpiry = new Date(Date.now() + 99 * DAY);
  const user = await makeUser({ subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: storedExpiry, entitlements: [playWindow] });
  await pay(user, { planType: 'starter_monthly', tier: 'starter', at: new Date(Date.now() - DAY) });

  await syncRazorpayEntitlement(user, { source: 'test' });

  const doc = await User.findById(user).lean();
  expect(doc.subscriptionExpiry.getTime()).toBe(storedExpiry.getTime()); // shadow: expiry untouched
  expect(doc.entitlements.map((w) => [w.source, w.tier])).toEqual([['google_play', 'elite'], ['razorpay', 'starter']]);
});

test('enforce mode: upgrade then refund of the upgrade resolves back to Starter', async () => {
  appConfig.entitlementLedger.mode = 'enforce';
  const user = await makeUser({ subscriptionStatus: 'active', subscriptionPlan: 'monthly' });
  await pay(user, { planType: 'starter_monthly', tier: 'starter', at: new Date(Date.now() - 5 * DAY) });
  const elite = await pay(user, { planType: 'elite_monthly', tier: 'elite', at: new Date(Date.now() - DAY) });

  await syncRazorpayEntitlement(user, { source: 'test' });
  expect(getUserTier(await User.findById(user).lean())).toBe('elite');

  await Payment.collection.updateOne({ _id: elite.insertedId }, { $set: { status: 'refunded' } });
  await syncRazorpayEntitlement(user, { source: 'test' });
  const doc = await User.findById(user).lean();
  // Back to the Starter they paid for (the first Starter also unlocked the
  // 7-day Pro taste, which is what the effective tier shows meanwhile).
  expect(getPaidTier(doc)).toBe('starter');
  expect(getUserTier(doc)).toBe(doc.proTaste ? 'pro' : 'starter');
  expect(doc.entitlements.filter((w) => w.source === 'razorpay').map((w) => w.tier)).toEqual(['starter']);
});

test('legacy payments (no tier field) resolve to PRO from their plan type', async () => {
  appConfig.entitlementLedger.mode = 'enforce';
  const user = await makeUser({ subscriptionStatus: 'active', subscriptionPlan: 'monthly' });
  await pay(user, { planType: '3_months', days: 90, at: new Date(Date.now() - DAY) });
  await syncRazorpayEntitlement(user, { source: 'test' });
  const doc = await User.findById(user).lean();
  expect(getUserTier(doc)).toBe('pro');
});

test('concurrent syncs from two sources never drop each other\'s windows', async () => {
  appConfig.entitlementLedger.mode = 'shadow';
  const user = await makeUser({ subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: new Date(Date.now() + 30 * DAY) });
  await pay(user, { planType: 'pro_monthly', tier: 'pro', at: new Date(Date.now() - DAY) });
  const { sourceWindowsStage } = require('../../services/entitlementService');
  await Promise.all([
    syncRazorpayEntitlement(user, { source: 'test' }),
    User.updateOne({ _id: user }, [sourceWindowsStage('app_store', [{ tier: 'elite', startsAt: new Date(), expiresAt: new Date(Date.now() + 9 * DAY) }])], { updatePipeline: true }),
    syncRazorpayEntitlement(user, { source: 'test' }),
  ]);
  const doc = await User.findById(user).lean();
  expect(doc.entitlements.map((w) => w.source).sort()).toEqual(['app_store', 'razorpay']);
});
