'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  PAYMENT_COLUMNS,
  REFUND_COLUMNS,
  applyPayments,
  applyRefunds,
  paginate,
  parseArgs,
  scanPayments,
  scanRefunds,
  toCsv,
} = require('../../scripts/reconcileRazorpay');
const { computeRazorpayExpiry } = require('../../services/entitlementLedgerService');

const USER = '507f1f77bcf86cd799439011';
const DAY = 86400000;
const NOW = new Date('2026-11-29T00:00:00Z');

function leanQuery(value) {
  const q = { select: jest.fn(() => q), lean: jest.fn(() => Promise.resolve(value)) };
  return q;
}
function tmpCsv(columns, rows) {
  const file = path.join(os.tmpdir(), `reconcile-${Date.now()}-${Math.random()}.csv`);
  fs.writeFileSync(file, toCsv(columns, rows));
  return file;
}

describe('reconcileRazorpay', () => {
  test('dry-run is the default; apply needs the flag', () => {
    expect(parseArgs(['--since=2026-01-01'])).toEqual({ apply: false, mode: 'all', since: '2026-01-01' });
    expect(parseArgs(['--apply', '--mode=refunds', '--input=x.csv']).apply).toBe(true);
  });

  test('paginate walks every page of a Razorpay collection', async () => {
    const pages = [Array.from({ length: 100 }, (_, i) => ({ id: `a${i}` })), [{ id: 'b0' }]];
    const listFn = jest.fn(async ({ skip }) => ({ items: pages[skip / 100] || [] }));
    const ids = [];
    for await (const item of paginate(listFn, { from: 1, to: 2 })) ids.push(item.id);
    expect(ids).toHaveLength(101);
    expect(listFn).toHaveBeenCalledWith({ from: 1, to: 2, count: 100, skip: 100 });
  });

  describe('payments pass', () => {
    test('reports captured-but-unrecorded payments; skips recorded, uncaptured, and foreign orders', async () => {
      const razorpay = {
        payments: {
          all: jest.fn().mockResolvedValue({
            items: [
              { id: 'pay_missing', order_id: 'order_1', status: 'captured', created_at: 1764000000 },
              { id: 'pay_recorded', order_id: 'order_2', status: 'captured' },
              { id: 'pay_failed', order_id: 'order_3', status: 'failed' },
              { id: 'pay_foreign', order_id: 'order_4', status: 'captured' },
            ],
          }),
        },
      };
      const Payment = { exists: jest.fn(async ({ razorpayPaymentId }) => (razorpayPaymentId === 'pay_recorded' ? { _id: 'x' } : null)) };
      const User = { findById: jest.fn(() => leanQuery({ subscriptionExpiry: null, playEntitlementExpiry: new Date(NOW.getTime() + DAY) })) };
      const fetchAndValidateRazorpayPayment = jest.fn(async ({ paymentId }) => {
        if (paymentId === 'pay_foreign') throw Object.assign(new Error('no notes'), { errorCode: 'PAYMENT_INTEGRITY_CHECK_FAILED' });
        return { userId: USER, planType: 'monthly', amount: 349 };
      });

      const rows = await scanPayments({ razorpay, Payment, User, fetchAndValidateRazorpayPayment, from: 1, to: 2 });

      expect(rows.map((r) => [r.razorpayPaymentId, r.bucket])).toEqual([
        ['pay_missing', 'missing_activation'],
        ['pay_foreign', 'not_ours_or_invalid'],
      ]);
      expect(rows[0]).toEqual(expect.objectContaining({ userId: USER, planType: 'monthly', amount: 349 }));
      expect(rows[0].playExpiry).not.toBe('');
    });

    test('apply activates only reviewed missing_activation rows, re-validating each and skipping already recorded', async () => {
      const input = tmpCsv(PAYMENT_COLUMNS, [
        { razorpayPaymentId: 'pay_a', razorpayOrderId: 'order_a', bucket: 'missing_activation', userId: USER },
        { razorpayPaymentId: 'pay_b', razorpayOrderId: 'order_b', bucket: 'missing_activation', userId: USER },
        { razorpayPaymentId: 'pay_c', razorpayOrderId: 'order_c', bucket: 'not_ours_or_invalid', userId: '' },
      ]);
      const Payment = { exists: jest.fn(async ({ razorpayPaymentId }) => (razorpayPaymentId === 'pay_b' ? { _id: 'x' } : null)) };
      const fetchAndValidateRazorpayPayment = jest.fn().mockResolvedValue({ userId: USER, razorpayPaymentId: 'pay_a', planType: 'monthly' });
      const activateRazorpaySubscriptionPayment = jest.fn().mockResolvedValue({ success: true, idempotent: false });

      const result = await applyPayments({ input, Payment, fetchAndValidateRazorpayPayment, activateRazorpaySubscriptionPayment });

      expect(result).toEqual({ activated: 1, alreadyRecorded: 1, failed: 0 });
      expect(activateRazorpaySubscriptionPayment).toHaveBeenCalledTimes(1);
      expect(activateRazorpaySubscriptionPayment).toHaveBeenCalledWith(expect.objectContaining({ source: 'reconcile_backfill' }));
    });

    test('apply refuses a row whose buyer changed since review', async () => {
      const input = tmpCsv(PAYMENT_COLUMNS, [{ razorpayPaymentId: 'pay_a', razorpayOrderId: 'order_a', bucket: 'missing_activation', userId: USER }]);
      const result = await applyPayments({
        input,
        Payment: { exists: jest.fn().mockResolvedValue(null) },
        fetchAndValidateRazorpayPayment: jest.fn().mockResolvedValue({ userId: 'someone-else' }),
        activateRazorpaySubscriptionPayment: jest.fn(),
      });
      expect(result.failed).toBe(1);
    });
  });

  describe('refunds pass', () => {
    const payment = {
      _id: 'p1', user: USER, status: 'completed', razorpayRefundIds: [], subscriptionDays: 30,
      grantedAt: new Date(NOW.getTime() - 40 * DAY), createdAt: new Date(NOW.getTime() - 40 * DAY),
    };

    test('reports unapplied processed refunds with a ledger projection and a consumed-period flag', async () => {
      const razorpay = { refunds: { all: jest.fn().mockResolvedValue({ items: [
        { id: 'rfnd_new', payment_id: 'pay_1', status: 'processed', amount: 34900 },
        { id: 'rfnd_done', payment_id: 'pay_2', status: 'processed', amount: 34900 },
        { id: 'rfnd_pending', payment_id: 'pay_1', status: 'pending' },
        { id: 'rfnd_orphan', payment_id: 'pay_unknown', status: 'processed' },
      ] }) } };
      const Payment = { findOne: jest.fn(({ razorpayPaymentId }) => leanQuery(
        razorpayPaymentId === 'pay_1' ? payment
          : razorpayPaymentId === 'pay_2' ? { ...payment, _id: 'p2', razorpayRefundIds: ['rfnd_done'] }
            : null
      )) };
      const User = { findById: jest.fn(() => leanQuery({ subscriptionExpiry: new Date(NOW.getTime() + 20 * DAY) })) };
      const resolveRefund = jest.fn().mockResolvedValue({ fullyRefunded: true });
      const laterGrant = { at: new Date(NOW.getTime() - 10 * DAY), days: 30, ref: 'payment:p9' };
      const loadLedger = jest.fn().mockResolvedValue({ grants: [{ at: payment.grantedAt, days: 30, ref: 'payment:p1' }, laterGrant] });

      const rows = await scanRefunds({ razorpay, Payment, User, resolveRefund, computeRazorpayExpiry, loadLedger, from: 1, to: 2, now: NOW });

      expect(rows.map((r) => [r.refundId, r.bucket])).toEqual([
        ['rfnd_new', 'unapplied_refund'],
        ['rfnd_orphan', 'refund_for_unrecorded_payment'],
      ]);
      expect(rows[0]).toEqual(expect.objectContaining({ fullyRefunded: 'yes', consumedPeriod: 'yes', refundAmount: 349 }));
      // Without the refunded (consumed) payment the later 30d grant still runs to +20d.
      expect(rows[0].projectedLedgerExpiry).toBe(new Date(NOW.getTime() + 20 * DAY).toISOString());
    });

    test('apply re-fetches each reviewed refund from Razorpay and applies it idempotently', async () => {
      const input = tmpCsv(REFUND_COLUMNS, [
        { refundId: 'rfnd_a', razorpayPaymentId: 'pay_1', bucket: 'unapplied_refund', userId: USER },
        { refundId: 'rfnd_b', razorpayPaymentId: 'pay_2', bucket: 'refund_for_unrecorded_payment', userId: '' },
      ]);
      const razorpay = { refunds: { fetch: jest.fn().mockResolvedValue({ id: 'rfnd_a', payment_id: 'pay_1', status: 'processed' }) } };
      const resolveRefund = jest.fn().mockResolvedValue({ razorpayPaymentId: 'pay_1', refundKey: 'rfnd_a', totalRefundedAmount: 349, fullyRefunded: true });
      const applyVerifiedRazorpayRefund = jest.fn().mockResolvedValue({ success: true, idempotent: false });

      const result = await applyRefunds({ input, razorpay, resolveRefund, applyVerifiedRazorpayRefund });

      expect(result).toEqual({ applied: 1, alreadyApplied: 0, failed: 0 });
      expect(razorpay.refunds.fetch).toHaveBeenCalledWith('rfnd_a');
      expect(applyVerifiedRazorpayRefund).toHaveBeenCalledWith(expect.objectContaining({ refundKey: 'rfnd_a' }));
    });
  });
});
