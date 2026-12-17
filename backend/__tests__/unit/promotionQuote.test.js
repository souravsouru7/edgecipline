'use strict';

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const CAMPAIGN_ID = '507f1f77bcf86cd7994390aa';
const COUPON_ID = '507f1f77bcf86cd7994390bb';

const couponDoc = {
  _id: COUPON_ID,
  codeNormalized: 'DIWALI30',
  codeDisplay: 'DIWALI30',
  campaign: CAMPAIGN_ID,
  discountType: 'percent',
  discountValue: 30,
  status: 'active',
  startsAt: null,
  expiresAt: null,
  maxRedemptions: 100,
  maxPerUser: 1,
  minAmount: 0,
  applicablePlanTypes: [],
  firstTimePayerOnly: false,
  excludeActiveSubscribers: false,
  newPurchaseOnly: false,
  redemptionCount: 2,
};

jest.mock('../../models/Coupon', () => ({
  findOne: jest.fn(),
}));
jest.mock('../../models/Campaign', () => ({
  findById: jest.fn(),
}));
jest.mock('../../models/Influencer', () => ({
  findById: jest.fn(),
}));
jest.mock('../../models/Payment', () => ({
  countDocuments: jest.fn().mockResolvedValue(0),
}));
jest.mock('../../models/CouponRedemption', () => ({
  countDocuments: jest.fn().mockResolvedValue(0),
}));

const Coupon = require('../../models/Coupon');
const Campaign = require('../../models/Campaign');
const { quoteCheckout } = require('../../services/promotionQuote.service');
const { PLAN_CONFIG } = require('../../services/paymentService');

const plan = { ...PLAN_CONFIG['3_months'], planType: '3_months', orderable: true };
const user = { _id: '507f1f77bcf86cd799439011', totalPaid: 0, subscriptionStatus: 'inactive' };

function mockHappyPath(overrides = {}) {
  Coupon.findOne.mockResolvedValue({ ...couponDoc, ...overrides });
  Campaign.findById.mockResolvedValue({
    _id: CAMPAIGN_ID,
    status: 'active',
    type: 'festival',
    startsAt: null,
    endsAt: null,
    influencer: null,
  });
}

describe('quoteCheckout', () => {
  beforeEach(() => jest.clearAllMocks());

  test('no code returns the catalogue price', async () => {
    const quote = await quoteCheckout({ user, plan, couponCode: '' });
    expect(quote.payableAmount).toBe(899);
    expect(quote.discountAmount).toBe(0);
    expect(Coupon.findOne).not.toHaveBeenCalled();
  });

  test('percent coupon quotes a discounted payable amount', async () => {
    mockHappyPath();
    const quote = await quoteCheckout({ user, plan, couponCode: ' diwali30 ' });
    expect(quote.listAmount).toBe(899);
    expect(quote.discountAmount).toBe(270);   // round(899 * 0.30)
    expect(quote.payableAmount).toBe(629);
    expect(quote.payablePaise).toBe(62900);
  });

  test('unknown codes throw a generic COUPON_INVALID', async () => {
    Coupon.findOne.mockResolvedValue(null);
    await expect(quoteCheckout({ user, plan, couponCode: 'NOPE' })).rejects.toMatchObject({
      errorCode: 'COUPON_INVALID',
      message: "This code isn't valid",
    });
  });

  test('disabled campaign is rejected generically', async () => {
    Coupon.findOne.mockResolvedValue(couponDoc);
    Campaign.findById.mockResolvedValue({ _id: CAMPAIGN_ID, status: 'paused' });
    await expect(quoteCheckout({ user, plan, couponCode: 'DIWALI30' })).rejects.toMatchObject({
      errorCode: 'COUPON_INVALID',
    });
  });

  test('max redemptions reached is rejected', async () => {
    mockHappyPath({ redemptionCount: 100, maxRedemptions: 100 });
    await expect(quoteCheckout({ user, plan, couponCode: 'DIWALI30' })).rejects.toMatchObject({
      errorCode: 'COUPON_INVALID',
    });
  });

  test('100% off is rejected so Razorpay never sees a zero order', async () => {
    mockHappyPath({ discountType: 'percent', discountValue: 100 });
    await expect(quoteCheckout({ user, plan, couponCode: 'FREE' })).rejects.toMatchObject({
      errorCode: 'COUPON_INVALID',
    });
  });

  describe('tier plans and subscriber rules', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const now = new Date();
    const proPlan = { ...PLAN_CONFIG.pro_monthly, planType: 'pro_monthly', orderable: true };
    const elitePlan = { ...PLAN_CONFIG.elite_monthly, planType: 'elite_monthly', orderable: true };
    const payingPro = {
      _id: '507f1f77bcf86cd799439012',
      totalPaid: 699,
      subscriptionStatus: 'active',
      subscriptionPlan: 'monthly',
      subscriptionExpiry: new Date(now.getTime() + 10 * DAY),
      entitlements: [
        { source: 'razorpay', tier: 'pro', startsAt: new Date(now.getTime() - DAY), expiresAt: new Date(now.getTime() + 10 * DAY) },
      ],
    };
    const playStarter = {
      _id: '507f1f77bcf86cd799439013',
      totalPaid: 0,
      subscriptionStatus: 'inactive',
      playEntitlementExpiry: new Date(now.getTime() + 10 * DAY),
      entitlements: [
        { source: 'google_play', tier: 'starter', startsAt: new Date(now.getTime() - DAY), expiresAt: new Date(now.getTime() + 10 * DAY) },
      ],
    };
    const trialUser = {
      _id: '507f1f77bcf86cd799439014',
      totalPaid: 0,
      subscriptionStatus: 'inactive',
      trial: { endsAt: new Date(now.getTime() + 5 * DAY) },
    };

    test('coupon limited to Elite is refused on Pro and works on Elite', async () => {
      mockHappyPath({ applicablePlanTypes: ['elite_monthly'] });
      await expect(quoteCheckout({ user, plan: proPlan, couponCode: 'X', now })).rejects.toMatchObject({
        errorCode: 'COUPON_INVALID',
      });
      const quote = await quoteCheckout({ user, plan: elitePlan, couponCode: 'X', now });
      expect(quote.payableAmount).toBe(999 - Math.round(999 * 0.3));
    });

    test('"not for anyone on a paid plan" blocks a Play Store subscriber', async () => {
      mockHappyPath({ excludeActiveSubscribers: true });
      await expect(quoteCheckout({ user: playStarter, plan: proPlan, couponCode: 'X', now })).rejects.toMatchObject({
        errorCode: 'COUPON_INVALID',
      });
    });

    test('a trial is not a paid plan', async () => {
      mockHappyPath({ excludeActiveSubscribers: true, newPurchaseOnly: true });
      const quote = await quoteCheckout({ user: trialUser, plan: proPlan, couponCode: 'X', now });
      expect(quote.discountAmount).toBeGreaterThan(0);
    });

    test('"new buyers and upgrades only" lets Pro upgrade to Elite', async () => {
      mockHappyPath({ newPurchaseOnly: true });
      const quote = await quoteCheckout({ user: payingPro, plan: elitePlan, couponCode: 'X', now });
      expect(quote.discountAmount).toBeGreaterThan(0);
    });

    test('"new buyers and upgrades only" refuses renewing the same tier', async () => {
      mockHappyPath({ newPurchaseOnly: true });
      await expect(quoteCheckout({ user: payingPro, plan: proPlan, couponCode: 'X', now })).rejects.toMatchObject({
        errorCode: 'COUPON_INVALID',
      });
    });
  });
});
