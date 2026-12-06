'use strict';

// The plan price shown next to a locked Leak Scan (shapeScan.upgradeOffer).

jest.mock('../../services/entitlementService', () => ({
  hasFeatureLevel: jest.fn(),
  requiredTierFor: jest.fn(() => 'pro'),
}));

const { hasFeatureLevel } = require('../../services/entitlementService');
const { TIER_PRICES_INR } = require('../../constants/plans');
const { shapeScan, upgradeOfferFor } = require('../../services/leakScanService');

const scan = (currency) => ({
  _id: 'scan1',
  marketType: currency === 'INR' ? 'Indian_Market' : 'Forex',
  currency,
  createdAt: new Date('2026-12-01T00:00:00Z'),
  result: { totalCost: 8400, totalLoss: 12000, leaks: [{ kind: 'revenge', label: 'Revenge', count: 3, cost: 8400, trades: [] }] },
});

describe('Leak Scan upgrade offer', () => {
  test('locked INR scan carries the real Pro price', () => {
    hasFeatureLevel.mockReturnValue(false);
    const out = shapeScan({}, scan('INR'));
    expect(out.detailsLocked).toBe(true);
    expect(out.upgradeOffer).toEqual({
      tier: 'pro',
      amount: TIER_PRICES_INR.pro,
      perDay: Math.floor(TIER_PRICES_INR.pro / 30),
    });
    // Amounts stay hidden below Pro.
    expect(out.leaks[0].cost).toBeUndefined();
  });

  test('a $ scan is never priced in ₹', () => {
    hasFeatureLevel.mockReturnValue(false);
    expect(shapeScan({}, scan('USD')).upgradeOffer).toBeNull();
  });

  test('unlocked scan has no offer', () => {
    hasFeatureLevel.mockReturnValue(true);
    const out = shapeScan({}, scan('INR'));
    expect(out.detailsLocked).toBe(false);
    expect(out.upgradeOffer).toBeUndefined();
  });

  test('unknown tier or currency gives no offer', () => {
    expect(upgradeOfferFor('nope', 'INR')).toBeNull();
    expect(upgradeOfferFor('pro', undefined)).toBeNull();
  });
});
