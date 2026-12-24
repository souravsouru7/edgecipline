'use strict';

const { TIERS, TIER_PRICES_INR, PAID_TIERS, tierRank, tierForRequiredPlan, maxTier } = require('../../constants/plans');
const { ENTITLEMENT_MATRIX, FEATURE_LEVELS } = require('../../config/entitlements');
const {
  assertFeatureLevel,
  getEntitlements,
  getUserTier,
  hasFeatureLevel,
  isPremiumConsistent,
  requiredTierFor,
  resolveTier,
  setSourceWindows,
} = require('../../services/entitlementService');

const DAY = 86400000;
const now = Date.UTC(2026, 11, 1);
const at = (d) => new Date(now + d * DAY);
const razorpayActive = (over = {}) => ({ subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: at(10), ...over });

describe('plan catalog', () => {
  test('official prices and ranks', () => {
    expect(TIER_PRICES_INR).toEqual({ starter: 349, pro: 699, elite: 999 });
    expect(PAID_TIERS).toEqual(['starter', 'pro', 'elite']);
    expect(tierRank('elite')).toBeGreaterThan(tierRank('pro'));
    expect(maxTier('starter', 'elite', 'pro')).toBe('elite');
    expect(maxTier('nonsense')).toBe('free');
  });

  test('legacy mission requiredPlan values map safely', () => {
    expect(tierForRequiredPlan(null)).toBe('free');
    expect(tierForRequiredPlan('free')).toBe('free');
    expect(tierForRequiredPlan('premium')).toBe('pro');
    expect(tierForRequiredPlan('elite')).toBe('elite');
  });
});

describe('entitlement matrix (approved spec)', () => {
  const m = ENTITLEMENT_MATRIX;
  test('quotas exactly as specified', () => {
    expect(m.free.limits.coach).toEqual(expect.objectContaining({ period: 'week', weekly: 5 }));
    expect(m.free.limits.tradesLifetimePerMarket).toBe(2);
    expect([m.starter, m.pro, m.elite].map((t) => t.limits.coach.daily)).toEqual([10, 40, 80]);
    expect([m.starter, m.pro, m.elite].map((t) => t.limits.ocr.daily)).toEqual([20, 50, 75]);
    expect([m.free, m.starter, m.pro, m.elite].map((t) => t.limits.leakScan.scans)).toEqual([1, 2, 4, 8]);
    expect([m.starter, m.pro, m.elite].map((t) => t.limits.tradesLifetimePerMarket)).toEqual([null, null, null]);
  });

  test('monthly fair-use ceilings sit below 30 x the daily cap and rise with tier', () => {
    for (const tier of PAID_TIERS) {
      const { coach, ocr } = m[tier].limits;
      expect(coach.monthly).toBeLessThan(coach.daily * 30);
      expect(ocr.monthly).toBeLessThan(ocr.daily * 30);
    }
    expect(m.starter.limits.coach.monthly).toBeLessThan(m.pro.limits.coach.monthly);
    expect(m.pro.limits.coach.monthly).toBeLessThan(m.elite.limits.coach.monthly);
  });

  test('Free gets the Starter feature variants, except the Monthly Report Card', () => {
    const { monthlyReportCard: freeCard, ...freeRest } = m.free.features;
    const { monthlyReportCard: starterCard, ...starterRest } = m.starter.features;
    expect(freeRest).toEqual(starterRest);
    expect(freeCard).toBe(false);
    expect(starterCard).toBe(true);
  });

  test('no feature ever gets worse as the tier goes up', () => {
    const order = ['free', 'starter', 'pro', 'elite'];
    for (const feature of Object.keys(FEATURE_LEVELS)) {
      const levels = FEATURE_LEVELS[feature];
      const ranks = order.map((t) => levels.indexOf(m[t].features[feature]));
      expect(ranks.every((r) => r >= 0)).toBe(true);
      for (let i = 1; i < ranks.length; i += 1) expect(ranks[i]).toBeGreaterThanOrEqual(ranks[i - 1]);
    }
  });

  test('matrix rows match the approved table', () => {
    expect(m.starter.features).toEqual(expect.objectContaining({ psychologyCost: 'basic', tradingDna: 'basic', patterns: 'basic', weeklyReport: 'basic', missions: 'basic', monthlyReview: false, prioritySupport: false }));
    expect(m.pro.features).toEqual(expect.objectContaining({ psychologyCost: 'full', tradingDna: 'full', patterns: 'advanced', weeklyReport: 'full', reflections: 'full', morningMentor: 'personalised', missions: 'advanced', executionReport: 'advanced', monthlyReview: false }));
    expect(m.elite.features).toEqual({ psychologyCost: 'deep', tradingDna: 'multi_period', patterns: 'advanced', weeklyReport: 'deep', reflections: 'advanced', morningMentor: 'advanced', missions: 'custom', executionReport: 'detailed', monthlyReview: true, prioritySupport: true, pnlWithoutMistakes: true, monthlyReportCard: true, leakScanDetails: true, tiltGuard: true, lossDebrief: true, premarketPlan: true, pdfExport: true, disciplineProgramme: true, coachLetter: true, mentorShare: true, setupRuleStats: true });
  });
});

describe('tier resolution', () => {
  test('no subscription -> free', () => {
    expect(getUserTier({}, now)).toBe('free');
    expect(getUserTier(null, now)).toBe('free');
  });

  test('admins are elite', () => {
    expect(resolveTier({ role: 'admin' }, now)).toEqual({ tier: 'elite', source: 'admin_role' });
  });

  test('Razorpay window decides the tier', () => {
    const user = razorpayActive({ entitlements: [{ source: 'razorpay', tier: 'starter', startsAt: at(-5), expiresAt: at(10) }] });
    expect(resolveTier(user, now)).toEqual({ tier: 'starter', source: 'razorpay' });
  });

  test('legacy active subscription with no window resolves to PRO (no silent downgrade)', () => {
    expect(getUserTier(razorpayActive(), now)).toBe('pro');
    expect(getUserTier({ playEntitlementExpiry: at(5) }, now)).toBe('pro');
    expect(getUserTier({ appStoreEntitlementExpiry: at(5) }, now)).toBe('pro');
  });

  test('an expired source grants nothing even with a future window', () => {
    const user = { subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: at(-1), entitlements: [{ source: 'razorpay', tier: 'elite', expiresAt: at(30) }] };
    expect(getUserTier(user, now)).toBe('free');
  });

  test('admin-paused subscription (status inactive) grants nothing', () => {
    const user = razorpayActive({ subscriptionStatus: 'inactive', entitlements: [{ source: 'razorpay', tier: 'elite', expiresAt: at(30) }] });
    expect(getUserTier(user, now)).toBe('free');
  });

  test('sequential windows: the covering one wins (an expired Elite window stops granting Elite)', () => {
    const user = razorpayActive({
      subscriptionExpiry: at(40),
      entitlements: [
        { source: 'razorpay', tier: 'elite', startsAt: at(-30), expiresAt: at(-1) },
        { source: 'razorpay', tier: 'starter', startsAt: at(-1), expiresAt: at(40) },
      ],
    });
    expect(getUserTier(user, now)).toBe('starter');
  });

  test('active source past its last window (shadow-mode drift) keeps that window tier, not PRO', () => {
    const user = razorpayActive({ entitlements: [{ source: 'razorpay', tier: 'starter', startsAt: at(-30), expiresAt: at(-0.001) }] });
    expect(getUserTier(user, now)).toBe('starter');
  });

  test('highest tier across providers wins', () => {
    const user = {
      ...razorpayActive({ entitlements: [{ source: 'razorpay', tier: 'starter', expiresAt: at(10) }] }),
      playEntitlementExpiry: at(5),
    };
    user.entitlements.push({ source: 'google_play', tier: 'elite', expiresAt: at(5) });
    expect(resolveTier(user, now)).toEqual({ tier: 'elite', source: 'google_play' });
  });

  test('getEntitlements returns limits and features for the tier, plus the premium compat flag', () => {
    const ent = getEntitlements({ appStoreEntitlementExpiry: at(5), entitlements: [{ source: 'app_store', tier: 'elite', expiresAt: at(5) }] }, now);
    expect(ent).toEqual(expect.objectContaining({ tier: 'elite', tierLabel: 'Elite', premium: true }));
    expect(ent.limits.coach.daily).toBe(80);
    expect(getEntitlements({}, now)).toEqual(expect.objectContaining({ tier: 'free', premium: false }));
  });

  test('isPremium and tier always agree (random accounts)', () => {
    let seed = 7;
    const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const pick = (arr) => arr[Math.floor(rand() * arr.length)];
    for (let i = 0; i < 2000; i += 1) {
      const user = {
        role: rand() < 0.05 ? 'admin' : 'user',
        subscriptionStatus: pick(['active', 'inactive', 'expired', undefined]),
        subscriptionPlan: pick(['free', 'monthly', 'custom', undefined]),
        subscriptionExpiry: pick([null, at(-3), at(3)]),
        playEntitlementExpiry: pick([null, at(-3), at(3)]),
        appStoreEntitlementExpiry: pick([null, at(-3), at(3)]),
        entitlements: [
          { source: pick(['razorpay', 'google_play', 'app_store']), tier: pick(['starter', 'pro', 'elite']), expiresAt: pick([at(-1), at(2)]) },
        ],
      };
      expect(isPremiumConsistent(user, Date.now())).toBe(true);
    }
  });
});

describe('feature checks', () => {
  const starter = razorpayActive({ entitlements: [{ source: 'razorpay', tier: 'starter', expiresAt: at(10) }] });
  const elite = razorpayActive({ entitlements: [{ source: 'razorpay', tier: 'elite', expiresAt: at(10) }] });

  test('hasFeatureLevel compares within the ordered levels', () => {
    expect(hasFeatureLevel(starter, 'psychologyCost', 'basic', now)).toBe(true);
    expect(hasFeatureLevel(starter, 'psychologyCost', 'full', now)).toBe(false);
    expect(hasFeatureLevel(elite, 'psychologyCost', 'full', now)).toBe(true);
    expect(hasFeatureLevel(elite, 'monthlyReview', true, now)).toBe(true);
    expect(hasFeatureLevel(starter, 'monthlyReview', true, now)).toBe(false);
  });

  test('requiredTierFor names the cheapest tier that unlocks a level', () => {
    expect(requiredTierFor('psychologyCost', 'full')).toBe('pro');
    expect(requiredTierFor('psychologyCost', 'deep')).toBe('elite');
    expect(requiredTierFor('patterns', 'basic')).toBe('free');
    expect(requiredTierFor('monthlyReview', true)).toBe('elite');
  });

  test('assertFeatureLevel throws 403 TIER_REQUIRED with upgrade details', () => {
    expect(() => assertFeatureLevel({}, 'missions', 'custom')).toThrow(expect.objectContaining({
      statusCode: 403,
      errorCode: 'TIER_REQUIRED',
      details: { feature: 'missions', level: 'custom', requiredTier: 'elite', currentTier: 'free' },
    }));
  });

  test('unknown features are programming errors', () => {
    expect(() => hasFeatureLevel({}, 'nope', 'x')).toThrow('Unknown entitlement feature');
  });
});

describe('setSourceWindows', () => {
  test('replaces only the given source and drops invalid windows', () => {
    const existing = [
      { source: 'razorpay', tier: 'starter', expiresAt: at(1) },
      { source: 'google_play', tier: 'pro', expiresAt: at(2) },
    ];
    const next = setSourceWindows(existing, 'razorpay', [
      { tier: 'elite', startsAt: at(0), expiresAt: at(30), ref: 'p1' },
      { tier: 'free', expiresAt: at(30) },
      { tier: 'pro' },
    ]);
    expect(next).toEqual([
      { source: 'google_play', tier: 'pro', expiresAt: at(2) },
      { source: 'razorpay', tier: 'elite', startsAt: at(0), expiresAt: at(30), ref: 'p1' },
    ]);
  });

  test('rejects unknown sources', () => {
    expect(() => setSourceWindows([], 'stripe', [])).toThrow('Unknown entitlement source');
  });
});
