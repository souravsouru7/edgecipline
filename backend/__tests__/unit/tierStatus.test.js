'use strict';

// Tier status building blocks (Phase 3, T14): the entitlement payload, the
// paywall tier cards, tier-aware plan labels.

const { ENTITLEMENT_MATRIX } = require('../../config/entitlements');
const { entitlementPayload, getEntitlements } = require('../../services/entitlementService');
const { buildTierPlanCards, defaultCardFor, perksFor } = require('../../utils/tierCatalog');
const { listOrderablePlans } = require('../../services/paymentService');
const { getPlanLabel } = require('../../utils/premium');

const DAY = 86400000;
const future = (n = 10) => new Date(Date.now() + n * DAY);
const past = (n = 3) => new Date(Date.now() - n * DAY);
const window = (source, tier, startsAt = past(1), expiresAt = future()) => ({ source, tier, startsAt, expiresAt });
const razorpay = (tier) => ({ subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future(), entitlements: [window('razorpay', tier)] });

describe('entitlementPayload', () => {
  test.each([
    ['free', {}, 'Free'],
    ['starter', razorpay('starter'), 'Starter'],
    ['pro', razorpay('pro'), 'Pro'],
    ['elite', razorpay('elite'), 'Elite'],
    ['elite', { role: 'admin' }, 'Elite'],
  ])('%s', (tier, user, label) => {
    const p = entitlementPayload(user);
    expect(p.tier).toBe(tier);
    expect(p.tierLabel).toBe(label);
    expect(p.entitlements.tier).toBe(tier);
    expect(p.entitlements.premium).toBe(tier !== 'free');
    // Exactly the matrix, minus the operational OCR mode.
    expect(p.entitlements.features).toEqual(ENTITLEMENT_MATRIX[tier].features);
    const { mode, ...ocr } = ENTITLEMENT_MATRIX[tier].limits.ocr;
    expect(p.entitlements.limits).toEqual({ ...ENTITLEMENT_MATRIX[tier].limits, ocr });
    expect(p.entitlements).not.toHaveProperty('source');
    expect(p.entitlements.limits.ocr).not.toHaveProperty('mode');
  });

  test('matches getEntitlements for every state', () => {
    for (const user of [{}, razorpay('starter'), { playEntitlementExpiry: future(), entitlements: [window('google_play', 'pro')] }]) {
      const ent = getEntitlements(user);
      expect(entitlementPayload(user)).toEqual(expect.objectContaining({ tier: ent.tier, tierLabel: ent.tierLabel }));
    }
  });
});

describe('tier plan cards', () => {
  const plans = listOrderablePlans();

  test('exactly the three paid tiers at the approved prices, no Free card', () => {
    const cards = buildTierPlanCards({ plans, currentTier: 'free' });
    expect(cards.map((c) => [c.tier, c.planType, c.amount, c.perMonth, c.days])).toEqual([
      ['starter', 'starter_monthly', 349, 349, 30],
      ['pro', 'pro_monthly', 699, 699, 30],
      ['elite', 'elite_monthly', 999, 999, 30],
    ]);
    expect(cards.find((c) => c.tier === 'free')).toBeUndefined();
    // Every legacy plan-list key is still present.
    for (const key of ['planType', 'label', 'days', 'amount', 'listAmount', 'perMonth', 'listPerMonth', 'savingsPct']) {
      expect(cards[0]).toHaveProperty(key);
    }
    expect(cards.every((c) => c.sellable && c.isUpgrade && !c.current)).toBe(true);
  });

  test('current / upgrade / downgrade markers follow the user tier', () => {
    const cards = buildTierPlanCards({ plans, currentTier: 'pro' });
    expect(cards.map((c) => [c.tier, c.current, c.isUpgrade, c.isDowngrade])).toEqual([
      ['starter', false, false, true],
      ['pro', true, false, false],
      ['elite', false, true, false],
    ]);
  });

  test('perks come from the entitlement matrix', () => {
    expect(perksFor('starter')).toEqual(expect.arrayContaining(['Unlimited trades', '20 screenshot imports a day', '10 AI Coach questions a day']));
    expect(perksFor('starter')).not.toContain('Monthly review');
    expect(perksFor('pro')).toEqual(expect.arrayContaining(['50 screenshot imports a day', 'Full weekly AI report']));
    expect(perksFor('elite')).toEqual(expect.arrayContaining(['75 screenshot imports a day', '80 AI Coach questions a day', 'Monthly review', 'Priority support']));
    expect(perksFor('pro')).not.toContain('Priority support');
  });

  test('pre-selected plan is the next tier up', () => {
    const pick = (tier) => defaultCardFor(buildTierPlanCards({ plans, currentTier: tier }), tier).tier;
    expect(pick('free')).toBe('pro');
    expect(pick('starter')).toBe('pro');
    expect(pick('pro')).toBe('elite');
    expect(pick('elite')).toBe('elite');
  });
});

describe('plan labels name the tier', () => {
  test('Razorpay tier payments', () => {
    const user = razorpay('starter');
    expect(getPlanLabel(user, null, null, { planType: 'starter_monthly' })).toBe('Starter Monthly');
    expect(getPlanLabel(razorpay('elite'), null, null, { planType: 'elite_monthly' })).toBe('Elite Monthly');
  });
  test('Play and App Store tier products', () => {
    const play = { playEntitlementExpiry: future(), entitlements: [window('google_play', 'pro')] };
    expect(getPlanLabel(play, { planType: 'pro_monthly' })).toBe('Pro Monthly');
    const apple = { appStoreEntitlementExpiry: future(), entitlements: [window('app_store', 'elite')] };
    expect(getPlanLabel(apple, null, { planType: 'elite_monthly' })).toBe('Elite Monthly');
  });
  test('legacy plans keep their labels; legacy Pro is not relabelled', () => {
    expect(getPlanLabel(razorpay('pro'), null, null, { planType: '3_months' })).toBe('3-month Pro');
    expect(getPlanLabel({ subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future() }, null, null, null, 'pro')).toBe('Monthly Pro');
  });
  test('an active grant with no payment row names its tier', () => {
    const grant = { subscriptionStatus: 'active', subscriptionPlan: 'custom', subscriptionExpiry: future(), entitlements: [window('razorpay', 'elite')] };
    expect(getPlanLabel(grant, null, null, null, 'elite')).toBe('Elite Monthly');
  });
  test('lapsed and free accounts are unaffected by the tier argument', () => {
    expect(getPlanLabel({}, null, null, null, 'free')).toBe('Free');
    const lapsed = { subscriptionStatus: 'expired', subscriptionPlan: 'monthly', subscriptionExpiry: past() };
    expect(getPlanLabel(lapsed, null, null, { planType: 'elite_monthly' }, 'free')).toBe('Elite Monthly');
  });
});

describe('dashboard monetization', () => {
  function loadDashboard(dbUser) {
    jest.resetModules();
    const chain = (v) => ({ sort: () => chain(v), limit: () => chain(v), select: () => chain(v), lean: async () => v });
    jest.doMock('../../services/analyticsSnapshotService', () => ({ getSnapshot: jest.fn().mockResolvedValue({ performance: {}, cache: {} }) }));
    jest.doMock('../../models/NotificationHistory', () => ({ countDocuments: jest.fn().mockResolvedValue(0), find: () => chain([]) }));
    jest.doMock('../../models/Users', () => ({ findById: () => ({ lean: async () => dbUser }) }));
    jest.doMock('../../models/SetupStrategy', () => ({ countDocuments: jest.fn().mockResolvedValue(0) }));
    jest.doMock('../../models/Trade', () => ({ countDocuments: jest.fn().mockResolvedValue(0) }));
    jest.doMock('../../models/IndianTrade', () => ({ countDocuments: jest.fn().mockResolvedValue(0) }));
    jest.doMock('../../services/streak.service', () => ({ getStreakSnapshot: jest.fn().mockResolvedValue(null) }));
    jest.doMock('../../services/reflectionService', () => ({ getSummarySnapshot: jest.fn().mockResolvedValue({ today: { context: {} }, weekly: null, latestInsight: null }) }));
    jest.doMock('../../services/onboardingBackfillService', () => ({ backfillUserOnboarding: jest.fn().mockResolvedValue({ changed: true }) }));
    jest.doMock('../../utils/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }));
    return require('../../controllers/dashboardController').getDashboardSnapshot;
  }

  async function run(user) {
    const handler = loadDashboard({ _id: 'u1', termsAcceptance: { acceptedTerms: true, acceptedPrivacy: true }, ...user });
    const res = { json: jest.fn() };
    await handler({ user: { _id: 'u1', termsAcceptance: { acceptedTerms: true, acceptedPrivacy: true }, ...user } }, res, (e) => { throw e; });
    return res.json.mock.calls[0][0].monetization;
  }

  test('a Play subscriber gets their tier and an effective expiry (was null)', async () => {
    const exp = future(20);
    const m = await run({ playEntitlementExpiry: exp, entitlements: [window('google_play', 'pro', past(1), exp)] });
    expect(m).toEqual(expect.objectContaining({ isPremium: true, tier: 'pro', tierLabel: 'Pro' }));
    expect(new Date(m.subscription.expiresAt).getTime()).toBe(exp.getTime());
    expect(m.subscription).toEqual(expect.objectContaining({ provider: 'google_play', prepaidExpiresAt: null }));
    expect(m.entitlements.features).toEqual(ENTITLEMENT_MATRIX.pro.features);
  });

  test('legacy keys stay; free user', async () => {
    const m = await run({});
    expect(m).toEqual(expect.objectContaining({ isPremium: false, planSource: 'free', tier: 'free', tierLabel: 'Free' }));
    expect(m.subscription).toEqual(expect.objectContaining({ expiresAt: null, provider: null }));
    expect(m).toHaveProperty('trial');
  });
});
