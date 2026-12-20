'use strict';

// Status APIs during the 7-day Pro taste: features are Pro, but the plan
// cards still mark Starter as the current (paid) plan and Pro as an upgrade.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../services/analyticsEventService', () => ({ track: jest.fn(), trackOnce: jest.fn() }));

const mongoose = require('mongoose');
const User = require('../../models/Users');
const trial = require('../../controllers/trialController');
const auth = require('../../controllers/authController');

const DAY = 86400000;
const created = [];
const terms = { termsAcceptance: { acceptedTerms: true, acceptedPrivacy: true, termsVersion: '9999', privacyVersion: '9999', acceptedAt: new Date() } };

async function makeUser(doc) {
  const _id = new mongoose.Types.ObjectId();
  created.push(_id);
  await User.collection.insertOne({ _id, name: 'T', email: `${_id}@taste-status.local`, role: 'user', createdAt: new Date(), ...terms, ...doc });
  return User.findById(_id).lean();
}

function call(handler, req) {
  return new Promise((resolve, reject) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(body) { resolve(body); } };
    handler({ query: {}, body: {}, ...req }, res, reject);
  });
}

const starterWithTaste = () => makeUser({
  subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: new Date(Date.now() + 25 * DAY),
  entitlements: [{ source: 'razorpay', tier: 'starter', startsAt: new Date(Date.now() - DAY), expiresAt: new Date(Date.now() + 25 * DAY) }],
  proTaste: { startsAt: new Date(Date.now() - 2 * DAY), endsAt: new Date(Date.now() + 5 * DAY), source: 'razorpay' },
});

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
});
afterAll(async () => {
  await User.collection.deleteMany({ _id: { $in: created } });
  await mongoose.disconnect();
});

test('/trial/status and /auth/me: Pro features with the taste countdown', async () => {
  const user = await starterWithTaste();
  const status = await call(trial.getStatus, { user });
  const me = await call(auth.getMe, { user });
  for (const body of [status, me]) {
    expect(body.tier).toBe('pro');
    expect(body.entitlements.features.pnlWithoutMistakes).toBe(true);
    expect(body.proTaste).toMatchObject({ active: true, daysLeft: 5 });
  }
});

test('plan cards mark Starter as current and Pro as an upgrade', async () => {
  const user = await starterWithTaste();
  const paywall = await call(trial.getPaywallContext, { user });
  const byTier = Object.fromEntries(paywall.plans.map((p) => [p.tier, p]));
  expect(paywall.paidTier).toBe('starter');
  expect(byTier.starter.current).toBe(true);
  expect(byTier.pro).toMatchObject({ current: false, isUpgrade: true });
  expect(paywall.cta.tier).toBe('pro');
  const status = await call(trial.getStatus, { user });
  expect(status.config.plans.find((p) => p.tier === 'starter').current).toBe(true);
});

test('/trial/status names the paid plan (Starter) while the taste lifts the tier to Pro', async () => {
  const user = await starterWithTaste();
  const status = await call(trial.getStatus, { user });
  expect(status.tier).toBe('pro');
  expect(status.paidTier).toBe('starter');
  expect(status.paidTierLabel).toBe('Starter');
});

test('no taste: proTaste is null and nothing else changes', async () => {
  const user = await makeUser({
    subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: new Date(Date.now() + 25 * DAY),
    entitlements: [{ source: 'razorpay', tier: 'starter', startsAt: new Date(Date.now() - DAY), expiresAt: new Date(Date.now() + 25 * DAY) }],
  });
  const status = await call(trial.getStatus, { user });
  expect(status.tier).toBe('starter');
  expect(status.paidTier).toBe('starter');
  expect(status.proTaste).toBeNull();
});
