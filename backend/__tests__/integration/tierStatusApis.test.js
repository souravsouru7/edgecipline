'use strict';

// Tier status consistency across endpoints against a real MongoDB (Phase 3,
// T14). Each fixture is a real billing state; every status API must report
// the same effective tier, label and entitlements, with legacy fields intact.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../services/analyticsEventService', () => ({ track: jest.fn(), trackOnce: jest.fn() }));
jest.mock('../../services/appStoreBillingService', () => ({
  ...jest.requireActual('../../services/appStoreBillingService'),
  isAppStoreBillingAvailable: () => true,
}));

const mongoose = require('mongoose');
const User = require('../../models/Users');
const Payment = require('../../models/Payment');
const { getEntitlements } = require('../../services/entitlementService');
const auth = require('../../controllers/authController');
const trial = require('../../controllers/trialController');
const play = require('../../controllers/googlePlayBillingController');
const apple = require('../../controllers/appStoreBillingController');

const DAY = 86400000;
const future = (n = 10) => new Date(Date.now() + n * DAY);
const past = (n = 3) => new Date(Date.now() - n * DAY);
const win = (source, tier, startsAt = past(1), expiresAt = future()) => ({ source, tier, startsAt, expiresAt });
const created = [];
const terms = { termsAcceptance: { acceptedTerms: true, acceptedPrivacy: true, termsVersion: '9999', privacyVersion: '9999', acceptedAt: new Date() } };

const FIXTURES = {
  free: { doc: {}, tier: 'free' },
  starterRazorpay: {
    doc: { subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future(), entitlements: [win('razorpay', 'starter')] },
    payment: 'starter_monthly', tier: 'starter', label: 'Starter Monthly', provider: 'razorpay',
  },
  proPlay: { doc: { playEntitlementExpiry: future(20), entitlements: [win('google_play', 'pro', past(1), future(20))] }, tier: 'pro', provider: 'google_play' },
  eliteAppStore: { doc: { appStoreEntitlementExpiry: future(15), entitlements: [win('app_store', 'elite', past(1), future(15))] }, tier: 'elite', provider: 'app_store' },
  expiredRazorpay: {
    doc: { subscriptionStatus: 'expired', subscriptionPlan: 'monthly', subscriptionExpiry: past(2), entitlements: [win('razorpay', 'pro', past(32), past(2))] },
    tier: 'free', provider: null,
  },
  refunded: {
    // Refund trimmed the window and the expiry to the past.
    doc: { subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: past(1), entitlements: [win('razorpay', 'elite', past(10), past(1))] },
    tier: 'free', provider: null,
  },
  cancelledPlayWithTimeLeft: { doc: { playEntitlementExpiry: future(5), entitlements: [win('google_play', 'starter', past(25), future(5))] }, tier: 'starter', provider: 'google_play' },
  downgradeQueued: {
    doc: {
      subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future(35),
      entitlements: [win('razorpay', 'elite', past(25), future(5)), win('razorpay', 'starter', future(5), future(35))],
    },
    payment: 'elite_monthly', tier: 'elite', provider: 'razorpay',
  },
  legacyPro: { doc: { subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future() }, tier: 'pro', provider: 'razorpay' },
  admin: { doc: { role: 'admin' }, tier: 'elite' },
};

async function makeUser(fixture) {
  const _id = new mongoose.Types.ObjectId();
  created.push(_id);
  await User.collection.insertOne({ _id, name: 'T', email: `${_id}@t.local`, role: 'user', createdAt: new Date(), ...terms, ...fixture.doc });
  if (fixture.payment) {
    await Payment.collection.insertOne({ user: _id, status: 'completed', provider: 'razorpay', planType: fixture.payment, amount: 1, createdAt: new Date(), transactionId: `t14_${_id}`, razorpayPaymentId: `pay_t14_${_id}`, razorpayOrderId: `order_t14_${_id}` });
  }
  // The auth-cache-shaped user (what `protect` hands the controllers).
  return User.findById(_id).lean();
}

function call(handler, req) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve(body); },
    };
    handler(req, res, reject);
  });
}

const cleanup = () => Promise.all([
  User.collection.deleteMany({ _id: { $in: created } }),
  Payment.collection.deleteMany({ user: { $in: created } }),
]);

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
});
afterAll(async () => {
  await cleanup();
  await mongoose.disconnect();
});

describe.each(Object.entries(FIXTURES))('%s', (name, fixture) => {
  let user;
  let expected;
  beforeAll(async () => {
    user = await makeUser(fixture);
    const ent = getEntitlements(user);
    expected = { tier: ent.tier, tierLabel: ent.tierLabel };
  });

  test('the effective tier is the expected one', () => {
    expect(expected.tier).toBe(fixture.tier);
  });

  test('/auth/me, /trial/status, paywall context and store summaries agree', async () => {
    const me = await call(auth.getMe, { user });
    const status = await call(trial.getStatus, { user });
    const paywall = await call(trial.getPaywallContext, { user, query: {}, body: {} });
    const playSummary = await call(play.getGooglePlaySubscription, { user });
    const appleSummary = await call(apple.getAppStoreSubscription, { user });

    for (const body of [me, status, paywall, playSummary, appleSummary]) {
      expect(body.tier).toBe(expected.tier);
      expect(body.tierLabel).toBe(expected.tierLabel);
      expect(body.entitlements).toEqual(me.entitlements);
      expect(body.entitlements.features).toEqual(getEntitlements(user).features);
    }
    expect(me.subscription.tier).toBe(expected.tier);
    expect(paywall.currentTier).toBe(expected.tier);
  });

  test('legacy fields are still present and consistent', async () => {
    const me = await call(auth.getMe, { user });
    const status = await call(trial.getStatus, { user });
    const premium = expected.tier !== 'free';
    expect(me.isPremium).toBe(premium);
    expect(status.isPremium).toBe(premium);
    for (const key of ['subscriptionStatus', 'subscriptionPlan', 'subscriptionExpiry']) expect(me).toHaveProperty(key);
    for (const key of ['status', 'plan', 'planLabel', 'provider', 'expiresAt', 'cancelAtPeriodEnd']) expect(me.subscription).toHaveProperty(key);
    expect(status).toHaveProperty('planSource');
    expect(status.subscription).toEqual(expect.objectContaining({ provider: me.subscription.provider }));
    expect(status.config).toEqual(expect.objectContaining({ priceMonthlyInr: 699, planPriceInr: 699 }));
    if (fixture.provider !== undefined) expect(me.subscription.provider).toBe(fixture.provider);
    if (fixture.label) expect(me.subscription.planLabel).toBe(fixture.label);
  });

  test('paywall: three tier cards at 349 / 699 / 999 with this tier marked current', async () => {
    const paywall = await call(trial.getPaywallContext, { user, query: {}, body: {} });
    expect(paywall.plans.map((p) => [p.tier, p.amount])).toEqual([['starter', 349], ['pro', 699], ['elite', 999]]);
    const current = paywall.plans.filter((p) => p.current).map((p) => p.tier);
    expect(current).toEqual(expected.tier === 'free' ? [] : [expected.tier]);
    expect(paywall.plans.every((p) => Array.isArray(p.perks) && p.perks.length > 0)).toBe(true);
    const nextUp = { free: 'pro', starter: 'pro', pro: 'elite', elite: 'elite' }[expected.tier];
    expect(paywall.cta).toEqual(expect.objectContaining({ tier: nextUp, planType: `${nextUp}_monthly` }));
    expect(paywall.cta.priceLabel).toBe(`₹${{ pro: 699, elite: 999 }[nextUp]}/month`);
  });
});

test('a client-supplied tier is ignored', async () => {
  const user = await makeUser(FIXTURES.free);
  const status = await call(trial.getStatus, { user, query: { tier: 'elite' }, body: { tier: 'elite' } });
  const paywall = await call(trial.getPaywallContext, { user, query: { tier: 'elite' }, body: { tier: 'elite', currentTier: 'elite' } });
  expect(status.tier).toBe('free');
  expect(paywall.currentTier).toBe('free');
});

describe('expiry dates per provider', () => {
  const sameInstant = (a, b) => expect(new Date(a).getTime()).toBe(new Date(b).getTime());

  test.each([
    ['Razorpay', 'starterRazorpay', 'subscriptionExpiry', 'razorpay'],
    ['Google Play', 'proPlay', 'playEntitlementExpiry', 'google_play'],
    ['Apple App Store', 'eliteAppStore', 'appStoreEntitlementExpiry', 'app_store'],
  ])('%s: every endpoint reports the stored expiry', async (_label, key, field, provider) => {
    const user = await makeUser(FIXTURES[key]);
    const stored = user[field];
    const me = await call(auth.getMe, { user });
    const status = await call(trial.getStatus, { user });
    const playSummary = await call(play.getGooglePlaySubscription, { user });
    const appleSummary = await call(apple.getAppStoreSubscription, { user });

    expect(me.subscription.provider).toBe(provider);
    sameInstant(me.subscription.expiresAt, stored);
    sameInstant(status.subscription.expiresAt, stored);
    sameInstant(playSummary.expiresAt, stored);
    sameInstant(appleSummary.expiresAt, stored);
    // The Razorpay-only (prepaid) field stays the raw web ledger.
    if (provider === 'razorpay') sameInstant(status.subscription.prepaidExpiresAt, stored);
    else expect(status.subscription.prepaidExpiresAt).toBeNull();
  });

  test('lapsed subscriptions report no effective expiry and Free', async () => {
    for (const key of ['expiredRazorpay', 'refunded']) {
      const user = await makeUser(FIXTURES[key]);
      const status = await call(trial.getStatus, { user });
      expect(status.tier).toBe('free');
      expect(status.subscription.expiresAt).toBeNull();
    }
  });
});
