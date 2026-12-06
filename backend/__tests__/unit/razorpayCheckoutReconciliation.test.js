'use strict';

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock('../../config/sentry', () => ({ captureOperationalError: jest.fn() }));
jest.mock('../../models/CheckoutSession', () => ({ find: jest.fn(), findOneAndUpdate: jest.fn(), updateOne: jest.fn() }));
jest.mock('../../models/Payment', () => ({ exists: jest.fn() }));
jest.mock('../../services/paymentService', () => ({
  activateRazorpaySubscriptionPayment: jest.fn(),
  fetchAndValidateRazorpayPayment: jest.fn(),
  getRazorpayClient: jest.fn(),
}));

const CheckoutSession = require('../../models/CheckoutSession');
const Payment = require('../../models/Payment');
const paymentService = require('../../services/paymentService');
const { captureOperationalError } = require('../../config/sentry');
const { appConfig } = require('../../config');
const {
  BASE_BACKOFF_MS,
  isDue,
  reconcileCheckoutSessions,
} = require('../../jobs/razorpayCheckoutReconciliationCron');

const NOW = new Date('2026-11-29T12:00:00Z');
const USER = '507f1f77bcf86cd799439011';

function findChain(rows) {
  const q = { select: jest.fn(() => q), sort: jest.fn(() => q), limit: jest.fn(() => q), lean: jest.fn(() => Promise.resolve(rows)) };
  return q;
}
function claimChain(value) {
  return { lean: jest.fn(() => Promise.resolve(value)) };
}
function session(overrides = {}) {
  return { _id: 's1', user: USER, razorpayOrderId: 'order_1', reconcileAttempts: 0, lastReconciledAt: null, status: 'open', ...overrides };
}

describe('checkout reconciliation', () => {
  let razorpay;

  beforeEach(() => {
    jest.clearAllMocks();
    razorpay = {
      orders: {
        fetch: jest.fn().mockResolvedValue({ id: 'order_1', status: 'paid' }),
        fetchPayments: jest.fn().mockResolvedValue({ items: [{ id: 'pay_1', status: 'captured', captured: true }] }),
      },
    };
    paymentService.getRazorpayClient.mockReturnValue(razorpay);
    paymentService.fetchAndValidateRazorpayPayment.mockResolvedValue({ userId: USER, razorpayOrderId: 'order_1', razorpayPaymentId: 'pay_1', planType: 'monthly', amount: 349 });
    paymentService.activateRazorpaySubscriptionPayment.mockResolvedValue({ success: true, idempotent: false });
    CheckoutSession.find.mockReturnValue(findChain([session()]));
    CheckoutSession.findOneAndUpdate.mockReturnValue(claimChain({ _id: 's1' }));
    CheckoutSession.updateOne.mockResolvedValue({});
    Payment.exists.mockResolvedValue(null);
  });

  test('a paid order whose verify never arrived is validated and activated once, then the session is closed', async () => {
    const result = await reconcileCheckoutSessions(NOW);

    expect(result).toEqual(expect.objectContaining({ scanned: 1, activated: 1, failed: 0 }));
    expect(paymentService.fetchAndValidateRazorpayPayment).toHaveBeenCalledWith({ orderId: 'order_1', paymentId: 'pay_1' });
    expect(paymentService.activateRazorpaySubscriptionPayment).toHaveBeenCalledWith(expect.objectContaining({
      razorpayPaymentId: 'pay_1', source: 'checkout_reconcile',
    }));
    expect(CheckoutSession.updateOne).toHaveBeenCalledWith(
      { _id: 's1', status: { $in: ['open', 'expired', 'superseded'] } },
      { $set: { status: 'paid' } }
    );
    expect(captureOperationalError).toHaveBeenCalled();
  });

  test('an unpaid order only counts an attempt', async () => {
    razorpay.orders.fetch.mockResolvedValue({ id: 'order_1', status: 'attempted' });
    const result = await reconcileCheckoutSessions(NOW);
    expect(result.notPaid).toBe(1);
    expect(CheckoutSession.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ _id: 's1', reconcileAttempts: 0 }),
      { $inc: { reconcileAttempts: 1 }, $set: { lastReconciledAt: NOW } },
      expect.any(Object)
    );
    expect(paymentService.activateRazorpaySubscriptionPayment).not.toHaveBeenCalled();
  });

  test('a payment already recorded by verify/webhook is never replayed (no stale expiry re-applied)', async () => {
    Payment.exists.mockResolvedValue({ _id: 'p1' });
    const result = await reconcileCheckoutSessions(NOW);
    expect(result.alreadyRecorded).toBe(1);
    expect(paymentService.fetchAndValidateRazorpayPayment).not.toHaveBeenCalled();
    expect(paymentService.activateRazorpaySubscriptionPayment).not.toHaveBeenCalled();
    expect(CheckoutSession.updateOne).toHaveBeenCalled();
  });

  test('a race that loses the claim does nothing', async () => {
    CheckoutSession.findOneAndUpdate.mockReturnValue(claimChain(null));
    const result = await reconcileCheckoutSessions(NOW);
    expect(result.skipped).toBe(1);
    expect(razorpay.orders.fetch).not.toHaveBeenCalled();
  });

  test('a user mismatch between session and order is refused, never activated', async () => {
    paymentService.fetchAndValidateRazorpayPayment.mockResolvedValue({ userId: '507f1f77bcf86cd799439099', razorpayPaymentId: 'pay_1' });
    const result = await reconcileCheckoutSessions(NOW);
    expect(result.failed).toBe(1);
    expect(paymentService.activateRazorpaySubscriptionPayment).not.toHaveBeenCalled();
  });

  test('integrity failures from validation are counted, not thrown', async () => {
    paymentService.fetchAndValidateRazorpayPayment.mockRejectedValue(Object.assign(new Error('amount mismatch'), { errorCode: 'PAYMENT_INTEGRITY_CHECK_FAILED' }));
    const result = await reconcileCheckoutSessions(NOW);
    expect(result.failed).toBe(1);
  });

  test('candidate query: recent, unpaid statuses, attempts below the cap', async () => {
    await reconcileCheckoutSessions(NOW);
    const filter = CheckoutSession.find.mock.calls[0][0];
    expect(filter.status).toEqual({ $in: ['open', 'expired', 'superseded'] });
    expect(filter.reconcileAttempts).toEqual({ $lt: appConfig.checkoutReconciliation.maxAttempts });
    expect(filter.createdAt.$lte.getTime()).toBe(NOW.getTime() - appConfig.checkoutReconciliation.minAgeMs);
    expect(filter.createdAt.$gte.getTime()).toBe(NOW.getTime() - appConfig.checkoutReconciliation.maxAgeMs);
  });

  test('does nothing when Razorpay is not configured', async () => {
    const original = appConfig.razorpay.keyId;
    appConfig.razorpay.keyId = '';
    try {
      const result = await reconcileCheckoutSessions(NOW);
      expect(result.disabled).toBe('razorpay_unconfigured');
      expect(CheckoutSession.find).not.toHaveBeenCalled();
    } finally {
      appConfig.razorpay.keyId = original;
    }
  });

  test('exponential backoff between checks', () => {
    expect(isDue({ reconcileAttempts: 0 }, NOW)).toBe(true);
    const last = new Date(NOW.getTime() - BASE_BACKOFF_MS);
    expect(isDue({ reconcileAttempts: 1, lastReconciledAt: last }, NOW)).toBe(true);
    expect(isDue({ reconcileAttempts: 2, lastReconciledAt: last }, NOW)).toBe(false); // needs 30m
    expect(isDue({ reconcileAttempts: 3, lastReconciledAt: new Date(NOW.getTime() - 4 * BASE_BACKOFF_MS) }, NOW)).toBe(true); // 1h
  });
});
