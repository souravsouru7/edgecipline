'use strict';

// Razorpay tiers (Phase 3, T2): tier-aware ledger fold, purchase rules, legacy
// plan recognition.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const { computeRazorpayState, nextRazorpayStateForUser, DAY_MS } = require('../../services/entitlementLedgerService');
const {
  PLAN_CONFIG,
  assertRazorpayPurchaseAllowed,
  getOrderablePlanConfig,
  getRecognizedPlanConfig,
  listOrderablePlans,
} = require('../../services/paymentService');
const { ORDERABLE_PLAN_TYPES, KNOWN_PLAN_TYPES } = require('../../constants/promotions');

const T0 = Date.UTC(2026, 11, 1);
const day = (n) => new Date(T0 + n * DAY_MS);
const asDays = (date) => (new Date(date).getTime() - T0) / DAY_MS;
const windowsInDays = (state) => state.windows.map((w) => [w.tier, asDays(w.startsAt), asDays(w.expiresAt)]);

describe('plan catalog', () => {
  test('only the three monthly tiers are sold, at the official prices', () => {
    expect(ORDERABLE_PLAN_TYPES).toEqual(['starter_monthly', 'pro_monthly', 'elite_monthly']);
    expect(listOrderablePlans().map((p) => [p.planType, p.amount, p.days])).toEqual([
      ['starter_monthly', 349, 30],
      ['pro_monthly', 699, 30],
      ['elite_monthly', 999, 30],
    ]);
    expect(PLAN_CONFIG.starter_monthly.tier).toBe('starter');
    expect(PLAN_CONFIG.pro_monthly.tier).toBe('pro');
    expect(PLAN_CONFIG.elite_monthly.tier).toBe('elite');
  });

  test('legacy durations are recognised (in-flight orders, refunds) but never orderable, and map to PRO', () => {
    for (const legacy of ['monthly', '3_months', '6_months']) {
      expect(getOrderablePlanConfig(legacy)).toBeNull();
      expect(getRecognizedPlanConfig(legacy)).toEqual(expect.objectContaining({ tier: 'pro' }));
      expect(KNOWN_PLAN_TYPES).toContain(legacy);
    }
    expect(getRecognizedPlanConfig('yearly')).toBeNull(); // never had a price
    expect(getRecognizedPlanConfig('lifetime_free')).toBeNull();
  });
});

describe('tier-aware ledger fold', () => {
  test('same tier stacks exactly like before', () => {
    const s = computeRazorpayState({ grants: [{ at: day(0), days: 30, tier: 'pro' }, { at: day(10), days: 30, tier: 'pro' }] });
    expect(asDays(s.expiry)).toBe(60);
    expect(windowsInDays(s)).toEqual([['pro', 0, 60]]);
  });

  test('upgrade starts now; remaining time converts at the price ratio', () => {
    // Starter day 0 (30d). Day 10: 20 days left x 349/999 = 6.9867 days of Elite credit.
    const s = computeRazorpayState({ grants: [{ at: day(0), days: 30, tier: 'starter' }, { at: day(10), days: 30, tier: 'elite' }] });
    expect(windowsInDays(s).map((w) => w.slice(0, 2))).toEqual([['starter', 0], ['elite', 10]]);
    expect(asDays(s.windows[0].expiresAt)).toBe(10);
    expect(asDays(s.expiry)).toBeCloseTo(10 + 30 + (20 * 349) / 999, 5);
  });

  test('lower tier while a higher one runs is queued after it (no access removed)', () => {
    const s = computeRazorpayState({ grants: [{ at: day(0), days: 30, tier: 'elite' }, { at: day(5), days: 30, tier: 'starter' }] });
    expect(windowsInDays(s)).toEqual([['elite', 0, 30], ['starter', 30, 60]]);
  });

  test('refunding the upgrade payment restores the original tier and time', () => {
    // The refunded Elite payment drops out of the ledger: only Starter remains.
    const s = computeRazorpayState({ grants: [{ at: day(0), days: 30, tier: 'starter' }] });
    expect(windowsInDays(s)).toEqual([['starter', 0, 30]]);
  });

  test('refunding the base payment of an upgrade leaves only the paid Elite month', () => {
    const s = computeRazorpayState({ grants: [{ at: day(10), days: 30, tier: 'elite' }] });
    expect(windowsInDays(s)).toEqual([['elite', 10, 40]]);
  });

  test('after expiry a new purchase starts fresh at its own tier', () => {
    const s = computeRazorpayState({ grants: [{ at: day(0), days: 30, tier: 'elite' }, { at: day(40), days: 30, tier: 'starter' }] });
    expect(windowsInDays(s)).toEqual([['elite', 0, 30], ['starter', 40, 70]]);
  });

  test('an admin grant without a tier continues the current tier; with nothing running it is PRO', () => {
    expect(windowsInDays(computeRazorpayState({ grants: [{ at: day(0), days: 30, tier: 'starter' }, { at: day(5), days: 10 }] })))
      .toEqual([['starter', 0, 40]]);
    expect(windowsInDays(computeRazorpayState({ grants: [{ at: day(0), days: 10 }] }))).toEqual([['pro', 0, 10]]);
  });

  test('a negative adjustment trims windows from the end', () => {
    const s = computeRazorpayState({ grants: [{ at: day(0), days: 30, tier: 'elite' }, { at: day(1), days: 30, tier: 'starter' }, { at: day(2), days: -40 }] });
    expect(windowsInDays(s)).toEqual([['elite', 0, 20]]);
  });

  test('upgrade with a queued lower tier converts the value of everything still to run', () => {
    // Pro 0-30, Starter queued 30-60. Elite at day 10: (20 x 699 + 30 x 349) / 999 days credit.
    const s = computeRazorpayState({ grants: [
      { at: day(0), days: 30, tier: 'pro' },
      { at: day(1), days: 30, tier: 'starter' },
      { at: day(10), days: 30, tier: 'elite' },
    ] });
    expect(windowsInDays(s).map((w) => w.slice(0, 2))).toEqual([['pro', 0], ['elite', 10]]);
    expect(asDays(s.expiry)).toBeCloseTo(10 + 30 + (20 * 699 + 30 * 349) / 999, 5);
  });
});

describe('nextRazorpayStateForUser (purchase-time view)', () => {
  test('legacy active subscription without windows is valued at PRO when upgrading', () => {
    const user = { subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: day(20) };
    const next = nextRazorpayStateForUser(user, { at: day(0), days: 30, tier: 'elite' });
    expect(asDays(next.expiry)).toBeCloseTo(30 + (20 * 699) / 999, 5);
    expect(next.windows.at(-1).tier).toBe('elite');
  });

  test('legacy surplus time on the record (not in the ledger) is preserved when stacking', () => {
    const user = { subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: day(45) };
    expect(asDays(nextRazorpayStateForUser(user, { at: day(0), days: 30, tier: 'pro' }).expiry)).toBe(75);
  });

  test('inactive record: starts now', () => {
    expect(asDays(nextRazorpayStateForUser({}, { at: day(3), days: 30, tier: 'starter' }).expiry)).toBe(33);
  });
});

describe('Razorpay purchase rules', () => {
  const plan = (t) => getOrderablePlanConfig(`${t}_monthly`);
  const now = Date.now();
  const future = new Date(now + 10 * DAY_MS);
  const razorpay = (tier) => ({
    subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future,
    entitlements: [{ source: 'razorpay', tier, startsAt: new Date(now - DAY_MS), expiresAt: future }],
  });

  test('upgrade and same-tier renewals are allowed', () => {
    expect(() => assertRazorpayPurchaseAllowed(razorpay('starter'), plan('elite'), now)).not.toThrow();
    expect(() => assertRazorpayPurchaseAllowed(razorpay('pro'), plan('pro'), now)).not.toThrow();
    expect(() => assertRazorpayPurchaseAllowed({}, plan('starter'), now)).not.toThrow();
  });

  test('a lower tier while a higher Razorpay tier runs: 409 PLAN_DOWNGRADE_NOT_AVAILABLE', () => {
    expect(() => assertRazorpayPurchaseAllowed(razorpay('elite'), plan('starter'), now)).toThrow(expect.objectContaining({
      statusCode: 409,
      errorCode: 'PLAN_DOWNGRADE_NOT_AVAILABLE',
      details: expect.objectContaining({ currentTier: 'elite', requestedTier: 'starter' }),
    }));
  });

  test('a live store subscription blocks web checkout (no double billing)', () => {
    expect(() => assertRazorpayPurchaseAllowed({ playEntitlementExpiry: future }, plan('elite'), now))
      .toThrow(expect.objectContaining({ statusCode: 409, errorCode: 'STORE_SUBSCRIPTION_ACTIVE' }));
    expect(() => assertRazorpayPurchaseAllowed({ appStoreEntitlementExpiry: future }, plan('pro'), now))
      .toThrow(expect.objectContaining({ errorCode: 'STORE_SUBSCRIPTION_ACTIVE' }));
  });

  test('an expired higher tier does not block a lower purchase', () => {
    const past = new Date(now - DAY_MS);
    const user = { subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: past, entitlements: [{ source: 'razorpay', tier: 'elite', expiresAt: past }] };
    expect(() => assertRazorpayPurchaseAllowed(user, plan('starter'), now)).not.toThrow();
  });
});
