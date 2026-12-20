'use strict';

// 7-day Pro taste in tier resolution: lifts only an active paid Starter.

const {
  entitlementPayload, isPremiumConsistent, proTasteActive, resolveTier,
} = require('../../services/entitlementService');

const DAY = 86400000;
const NOW = Date.now();
const at = (d) => new Date(NOW + d * DAY);
const win = (source, tier, from = -1, to = 25) => ({ source, tier, startsAt: at(from), expiresAt: at(to) });
const taste = (from = -1, to = 6, source = 'razorpay') => ({ startsAt: at(from), endsAt: at(to), source });
const razorpayUser = (tier, extra = {}) => ({
  subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: at(25),
  entitlements: [win('razorpay', tier)], ...extra,
});

test('Starter + active taste resolves to Pro', () => {
  const u = razorpayUser('starter', { proTaste: taste() });
  expect(resolveTier(u, NOW)).toEqual({ tier: 'pro', source: 'pro_taste' });
  expect(isPremiumConsistent(u, NOW)).toBe(true);
});

test('after 7 days it is Starter again', () => {
  const u = razorpayUser('starter', { proTaste: taste(-8, -1) });
  expect(resolveTier(u, NOW).tier).toBe('starter');
  expect(proTasteActive(u, NOW)).toBe(false);
});

test('works for Play and App Store Starter too', () => {
  const play = { playEntitlementExpiry: at(20), entitlements: [win('google_play', 'starter', -1, 20)], proTaste: taste(-1, 6, 'google_play') };
  const apple = { appStoreEntitlementExpiry: at(20), entitlements: [win('app_store', 'starter', -1, 20)], proTaste: taste(-1, 6, 'app_store') };
  expect(resolveTier(play, NOW).tier).toBe('pro');
  expect(resolveTier(apple, NOW).tier).toBe('pro');
});

test('Free never gets it (refund / expiry ends it with the Starter plan)', () => {
  const refunded = {
    subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: at(-1),
    entitlements: [win('razorpay', 'starter', -5, -1)], proTaste: taste(-5, 2),
  };
  expect(resolveTier(refunded, NOW).tier).toBe('free');
  expect(isPremiumConsistent(refunded, NOW)).toBe(true);
  expect(resolveTier({ proTaste: taste() }, NOW).tier).toBe('free');
});

test('Pro and Elite are not changed by it', () => {
  expect(resolveTier(razorpayUser('pro', { proTaste: taste() }), NOW)).toEqual({ tier: 'pro', source: 'razorpay' });
  expect(resolveTier(razorpayUser('elite', { proTaste: taste() }), NOW).tier).toBe('elite');
});

test('status payload: days left while active, inactive afterwards, null when never had', () => {
  const active = entitlementPayload(razorpayUser('starter', { proTaste: taste(-2, 5) }), NOW);
  expect(active.tier).toBe('pro');
  expect(active.proTaste).toMatchObject({ active: true, daysLeft: 5 });
  expect(active.entitlements.features.pnlWithoutMistakes).toBe(true);
  expect(entitlementPayload(razorpayUser('starter', { proTaste: taste(-8, -1) }), NOW).proTaste).toMatchObject({ active: false, daysLeft: 0 });
  expect(entitlementPayload(razorpayUser('starter'), NOW).proTaste).toBeNull();
});

// Regression: req.user comes from the auth cache projection. Without
// proTaste there, resolveTier() never saw the taste and every Starter
// buyer stayed on Starter for the 7 days they were promised Pro.
test('the auth cache keeps proTaste on req.user', () => {
  const { CACHE_PROJECTION } = require('../../services/authCacheService');
  expect(CACHE_PROJECTION).toContain('proTaste');
});
