'use strict';

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const CAMPAIGN_ID = '507f1f77bcf86cd7994390aa';
const COUPON_ID = '507f1f77bcf86cd7994390bb';

jest.mock('../../models/Coupon', () => ({
  create: jest.fn(async (doc) => ({ _id: '507f1f77bcf86cd7994390bb', ...doc })),
  findById: jest.fn(),
}));
jest.mock('../../models/Campaign', () => ({
  findById: jest.fn(async () => ({ _id: '507f1f77bcf86cd7994390aa' })),
}));
jest.mock('../../models/Influencer', () => ({}));
jest.mock('../../models/CouponRedemption', () => ({}));
jest.mock('../../models/AttributionTouch', () => ({}));

const Coupon = require('../../models/Coupon');
const { createCoupon, updateCoupon, mapLegacyPlanTypes } = require('../../services/promotionAdmin.service');

const base = {
  code: 'SAVE20',
  campaignId: CAMPAIGN_ID,
  discountType: 'percent',
  discountValue: 20,
};

function storedCoupon(overrides = {}) {
  return {
    _id: COUPON_ID,
    codeNormalized: 'SAVE20',
    discountType: 'percent',
    discountValue: 20,
    startsAt: null,
    expiresAt: null,
    maxRedemptions: null,
    maxPerUser: 1,
    minAmount: 0,
    applicablePlanTypes: [],
    redemptionCount: 0,
    reservedCount: 0,
    save: jest.fn(async () => {}),
    ...overrides,
  };
}

async function fieldOf(promise) {
  try {
    await promise;
  } catch (error) {
    return error.details?.[0]?.field;
  }
  return null;
}

describe('coupon rules (admin)', () => {
  beforeEach(() => jest.clearAllMocks());

  test('creates a coupon for Starter and Pro', async () => {
    const coupon = await createCoupon({ ...base, applicablePlanTypes: ['starter_monthly', 'pro_monthly'] }, 'admin');
    expect(coupon.applicablePlanTypes).toEqual(['starter_monthly', 'pro_monthly']);
  });

  test('fixed discount must be below the cheapest chosen plan', async () => {
    const body = { ...base, discountType: 'fixed', discountValue: 400, applicablePlanTypes: ['starter_monthly'] };
    await expect(createCoupon(body, 'admin')).rejects.toThrow('Discount must be less than ₹349 (Starter)');
    expect(await fieldOf(createCoupon(body, 'admin'))).toBe('body.discountValue');
    // ₹400 is fine when only Pro and Elite are covered.
    await expect(
      createCoupon({ ...body, applicablePlanTypes: ['pro_monthly', 'elite_monthly'] }, 'admin')
    ).resolves.toBeTruthy();
  });

  test('fixed discount with no plans ticked is checked against Starter', async () => {
    await expect(createCoupon({ ...base, discountType: 'fixed', discountValue: 349 }, 'admin')).rejects.toThrow('₹349');
  });

  test('lowest plan price above every chosen plan is refused', async () => {
    const body = { ...base, minAmount: 700, applicablePlanTypes: ['starter_monthly', 'pro_monthly'] };
    expect(await fieldOf(createCoupon(body, 'admin'))).toBe('body.minAmount');
  });

  test('uses per user cannot exceed total uses', async () => {
    expect(await fieldOf(createCoupon({ ...base, maxRedemptions: 2, maxPerUser: 3 }, 'admin'))).toBe('body.maxPerUser');
  });

  test('a new coupon cannot expire in the past', async () => {
    expect(await fieldOf(createCoupon({ ...base, expiresAt: '2020-01-01T00:00:00Z' }, 'admin'))).toBe('body.expiresAt');
  });

  test('total uses cannot drop below uses so far', async () => {
    Coupon.findById.mockResolvedValue(storedCoupon({ redemptionCount: 4, reservedCount: 1 }));
    await expect(updateCoupon(COUPON_ID, { maxRedemptions: 3 })).rejects.toThrow('Already used 5 times');
  });

  test('an already expired coupon can still be disabled', async () => {
    const doc = storedCoupon({ expiresAt: new Date('2020-01-01T00:00:00Z') });
    Coupon.findById.mockResolvedValue(doc);
    await updateCoupon(COUPON_ID, { status: 'disabled' });
    expect(doc.save).toHaveBeenCalled();
  });

  test('re-saving an old coupon maps old plans to Pro, never to all plans', async () => {
    const doc = storedCoupon({ applicablePlanTypes: ['monthly', '3_months'] });
    Coupon.findById.mockResolvedValue(doc);
    await updateCoupon(COUPON_ID, { status: 'active' });
    expect(doc.applicablePlanTypes).toEqual(['pro_monthly']);
  });

  test('mapLegacyPlanTypes keeps new keys and removes duplicates', () => {
    expect(mapLegacyPlanTypes(['6_months', 'elite_monthly', 'pro_monthly', 'monthly'])).toEqual([
      'pro_monthly',
      'elite_monthly',
    ]);
  });
});
