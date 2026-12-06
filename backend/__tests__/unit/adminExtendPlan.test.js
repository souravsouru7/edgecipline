'use strict';

jest.mock('../../models/Users', () => ({ findById: jest.fn(), findByIdAndUpdate: jest.fn() }));
jest.mock('../../models/EntitlementAdjustment', () => ({ create: jest.fn() }));
jest.mock('../../services/entitlementLedgerService', () => ({
  syncRazorpayEntitlement: jest.fn().mockResolvedValue({ mode: 'shadow' }),
  // Pure helper: the real tier rule decides the new expiry.
  nextRazorpayStateForUser: jest.requireActual('../../services/entitlementLedgerService').nextRazorpayStateForUser,
}));
jest.mock('../../services/authCacheService', () => ({
  invalidateAuthCache: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const mongoose = require('mongoose');
const User = require('../../models/Users');
const EntitlementAdjustment = require('../../models/EntitlementAdjustment');
const { syncRazorpayEntitlement } = require('../../services/entitlementLedgerService');
const { invalidateAuthCache } = require('../../services/authCacheService');
const { logger } = require('../../utils/logger');
const { extendUserPlan } = require('../../admin/controllers/adminUserController');

const session = {
  startTransaction: jest.fn(),
  commitTransaction: jest.fn(),
  abortTransaction: jest.fn().mockResolvedValue(undefined),
  endSession: jest.fn(),
};

function query(value) {
  const q = {
    select: jest.fn(() => q),
    session: jest.fn(() => q),
    lean: jest.fn(() => Promise.resolve(value)),
  };
  return q;
}

function run(req) {
  const res = { status: jest.fn(() => res), json: jest.fn() };
  const next = jest.fn();
  return Promise.resolve(extendUserPlan(req, res, next)).then(() => ({ res, next }));
}

describe('admin extendUserPlan', () => {
  const userId = '507f1f77bcf86cd799439011';
  const adminId = '507f1f77bcf86cd799439099';

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(mongoose, 'startSession').mockResolvedValue(session);
  });
  afterAll(() => jest.restoreAllMocks());

  test('records an admin_extend ledger entry, labels a never-paid user, syncs, audits', async () => {
    User.findById
      .mockReturnValueOnce(query({ subscriptionPlan: 'free', subscriptionStatus: 'inactive', subscriptionExpiry: null }))
      .mockReturnValueOnce(query({ subscriptionPlan: 'custom', subscriptionStatus: 'active', subscriptionExpiry: new Date() }));
    User.findByIdAndUpdate.mockResolvedValue({});

    const { res, next } = await run({ params: { id: userId }, body: { days: '14', reason: 'promo' }, user: { _id: adminId } });

    expect(next).not.toHaveBeenCalled();
    expect(EntitlementAdjustment.create).toHaveBeenCalledWith([
      expect.objectContaining({ user: userId, days: 14, source: 'admin_extend', tier: 'pro', adminId, reason: 'promo' }),
    ], { session });
    const pipeline = User.findByIdAndUpdate.mock.calls[0][1][0].$set;
    expect(pipeline.subscriptionPlan).toEqual({
      $cond: [{ $eq: [{ $ifNull: ['$subscriptionPlan', 'free'] }, 'free'] }, 'custom', '$subscriptionPlan'],
    });
    expect(syncRazorpayEntitlement).toHaveBeenCalledWith(userId, expect.objectContaining({ session, source: 'admin_extend' }));
    expect(session.commitTransaction).toHaveBeenCalled();
    expect(invalidateAuthCache).toHaveBeenCalledWith(userId);
    expect(logger.warn).toHaveBeenCalledWith('[Admin] subscription extended', expect.objectContaining({
      adminId, userId, days: 14,
    }));
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ status: 'active' }));
  });

  test('caps a single extension at 365 days', async () => {
    User.findById.mockReturnValue(query({ subscriptionPlan: 'monthly' }));
    User.findByIdAndUpdate.mockResolvedValue({});
    await run({ params: { id: userId }, body: { days: 9999 }, user: { _id: adminId } });
    expect(EntitlementAdjustment.create.mock.calls[0][0][0].days).toBe(365);
  });

  test('rejects non-positive days without writing', async () => {
    const { next } = await run({ params: { id: userId }, body: { days: 0 }, user: { _id: adminId } });
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400 }));
    expect(EntitlementAdjustment.create).not.toHaveBeenCalled();
  });

  test('unknown user: 404 and the transaction is aborted with no ledger entry', async () => {
    User.findById.mockReturnValue(query(null));
    const { next } = await run({ params: { id: userId }, body: { days: 5 }, user: { _id: adminId } });
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 404 }));
    expect(EntitlementAdjustment.create).not.toHaveBeenCalled();
    expect(session.abortTransaction).toHaveBeenCalled();
  });
});
