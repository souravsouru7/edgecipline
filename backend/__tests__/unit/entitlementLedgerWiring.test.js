'use strict';

// Every writer of Razorpay/manual entitlement must hand the user to the
// ledger, inside its own transaction, after its own writes. These tests pin
// that wiring; the ledger maths is covered in entitlementLedger.test.js.

jest.mock('../../services/entitlementLedgerService', () => ({
  syncRazorpayEntitlement: jest.fn().mockResolvedValue({ mode: 'shadow' }),
}));
jest.mock('../../models/Payment', () => ({ findOne: jest.fn() }));
jest.mock('../../models/Users', () => ({ updateOne: jest.fn() }));
jest.mock('../../models/Notification', () => ({ create: jest.fn() }));
jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock('../../services/authCacheService', () => ({
  invalidateAuthCache: jest.fn().mockResolvedValue(undefined),
}));

const mongoose = require('mongoose');
const Payment = require('../../models/Payment');
const User = require('../../models/Users');
const { syncRazorpayEntitlement } = require('../../services/entitlementLedgerService');
const {
  activateRazorpaySubscriptionPayment,
  applyVerifiedRazorpayRefund,
} = require('../../services/paymentService');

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
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  return q;
}

describe('entitlement ledger wiring', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(mongoose, 'startSession').mockResolvedValue(session);
  });

  afterAll(() => jest.restoreAllMocks());

  test('refund syncs the ledger in the refund transaction, after the user update', async () => {
    const payment = {
      _id: 'p1', user: 'user-1', amount: 349, status: 'completed', subscriptionDays: 30,
      refundedAmount: 0, razorpayRefundIds: [], save: jest.fn(),
    };
    Payment.findOne.mockReturnValue(query(payment));
    User.updateOne.mockResolvedValue({ modifiedCount: 1 });

    await applyVerifiedRazorpayRefund({
      razorpayPaymentId: 'pay_1', refundKey: 'rfnd_1', totalRefundedAmount: 349, fullyRefunded: true,
    });

    expect(syncRazorpayEntitlement).toHaveBeenCalledWith('user-1', { session, source: 'razorpay_refund' });
    const userUpdateOrder = User.updateOne.mock.invocationCallOrder[0];
    const syncOrder = syncRazorpayEntitlement.mock.invocationCallOrder[0];
    expect(syncOrder).toBeGreaterThan(userUpdateOrder);
    expect(payment.save).toHaveBeenCalled();
    expect(session.commitTransaction).toHaveBeenCalled();
  });

  test('replayed refund (already applied) does not touch the ledger', async () => {
    Payment.findOne.mockReturnValue(query({
      _id: 'p1', user: 'user-1', amount: 349, status: 'refunded', razorpayRefundIds: ['rfnd_1'], save: jest.fn(),
    }));
    await applyVerifiedRazorpayRefund({
      razorpayPaymentId: 'pay_1', refundKey: 'rfnd_1', totalRefundedAmount: 349, fullyRefunded: true,
    });
    expect(syncRazorpayEntitlement).not.toHaveBeenCalled();
  });

  test('replayed activation (verify or webhook for a recorded payment) syncs the ledger', async () => {
    const future = new Date(Date.now() + 40 * 86400000);
    Payment.findOne.mockReturnValue(query({
      _id: 'p2', user: 'user-2', status: 'completed', expiryDate: future,
      razorpayOrderId: 'order_2', razorpayPaymentId: 'pay_2',
    }));
    User.updateOne.mockResolvedValue({ modifiedCount: 1 });

    const result = await activateRazorpaySubscriptionPayment({
      userId: 'user-2', razorpayOrderId: 'order_2', razorpayPaymentId: 'pay_2',
      planType: 'monthly', amount: 349,
    });

    expect(result.idempotent).toBe(true);
    expect(syncRazorpayEntitlement).toHaveBeenCalledWith('user-2', { session, source: 'razorpay_replay' });
  });

  test('a sync failure in enforce mode aborts the refund transaction', async () => {
    Payment.findOne.mockReturnValue(query({
      _id: 'p1', user: 'user-1', amount: 349, status: 'completed', subscriptionDays: 30,
      refundedAmount: 0, razorpayRefundIds: [], save: jest.fn(),
    }));
    User.updateOne.mockResolvedValue({ modifiedCount: 1 });
    syncRazorpayEntitlement.mockRejectedValueOnce(new Error('ledger write failed'));

    await expect(applyVerifiedRazorpayRefund({
      razorpayPaymentId: 'pay_1', refundKey: 'rfnd_2', totalRefundedAmount: 349, fullyRefunded: true,
    })).rejects.toThrow('ledger write failed');
    expect(session.commitTransaction).not.toHaveBeenCalled();
    expect(session.abortTransaction).toHaveBeenCalled();
  });
});
