'use strict';

// Razorpay's real webhook body has NO top-level id. Its documented keys are
// entity, account_id, event, contains, payload, created_at; the unique event
// id arrives only in the x-razorpay-event-id header. Before the fix every real
// event was rejected with 400 RAZORPAY_WEBHOOK_EVENT_INVALID.

const crypto = require('crypto');

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
jest.mock('../../models/WebhookEvent', () => ({
  findOneAndUpdate: jest.fn(),
  updateOne: jest.fn(),
}));
jest.mock('../../services/paymentService', () => ({
  activateRazorpaySubscriptionPayment: jest.fn(),
  applyVerifiedRazorpayRefund: jest.fn(),
  fetchAndValidateRazorpayPayment: jest.fn(),
  getRazorpayClient: jest.fn(),
}));

const WebhookEvent = require('../../models/WebhookEvent');
const paymentService = require('../../services/paymentService');
const { logger } = require('../../utils/logger');
const {
  processRazorpayWebhook,
  resolveWebhookEventId,
} = require('../../services/razorpayWebhookService');

function sign(rawBody) {
  return crypto.createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(rawBody).digest('hex');
}

// Shape copied from Razorpay's documented payment.captured sample.
function realPaymentCapturedBody() {
  return {
    entity: 'event',
    account_id: 'acc_BFQ7uQEaa7j2z7',
    event: 'payment.captured',
    contains: ['payment'],
    payload: {
      payment: {
        entity: {
          id: 'pay_DESlfW9H8K9uqM',
          entity: 'payment',
          amount: 34900,
          currency: 'INR',
          status: 'captured',
          order_id: 'order_DESlLckIVRkHWj',
          captured: true,
          notes: { userId: '507f1f77bcf86cd799439011', planType: 'monthly' },
        },
      },
    },
    created_at: 1567674606,
  };
}

function realRefundProcessedBody() {
  return {
    entity: 'event',
    account_id: 'acc_BFQ7uQEaa7j2z7',
    event: 'refund.processed',
    contains: ['refund', 'payment'],
    payload: {
      refund: { entity: { id: 'rfnd_1', entity: 'refund', amount: 34900, currency: 'INR', payment_id: 'pay_DESlfW9H8K9uqM', status: 'processed' } },
      payment: { entity: { id: 'pay_DESlfW9H8K9uqM', amount: 34900, amount_refunded: 34900, currency: 'INR', status: 'refunded', captured: true } },
    },
    created_at: 1567674706,
  };
}

function arrangeFreshLock(eventId) {
  WebhookEvent.findOneAndUpdate.mockResolvedValueOnce({ eventId, processed: false, processing: true });
  WebhookEvent.updateOne.mockResolvedValue({ modifiedCount: 1 });
}

describe('Razorpay webhook event id', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    WebhookEvent.findOneAndUpdate.mockReset();
    WebhookEvent.updateOne.mockReset();
  });

  describe('resolveWebhookEventId', () => {
    test('prefers the x-razorpay-event-id header', () => {
      expect(resolveWebhookEventId({ eventIdHeader: ' evt_hdr ', payload: { id: 'evt_body' }, rawBody: Buffer.from('x') }))
        .toEqual({ eventId: 'evt_hdr', source: 'header' });
    });

    test('falls back to a legacy body id', () => {
      expect(resolveWebhookEventId({ payload: { id: 'evt_body' }, rawBody: Buffer.from('x') }))
        .toEqual({ eventId: 'evt_body', source: 'body' });
    });

    test('finally hashes the signed raw body — stable across retries of the same delivery', () => {
      const raw = Buffer.from(JSON.stringify(realPaymentCapturedBody()));
      const a = resolveWebhookEventId({ payload: realPaymentCapturedBody(), rawBody: raw });
      const b = resolveWebhookEventId({ payload: realPaymentCapturedBody(), rawBody: Buffer.from(raw) });
      expect(a.source).toBe('body_hash');
      expect(a.eventId).toMatch(/^rzp_sha256_[0-9a-f]{64}$/);
      expect(b.eventId).toBe(a.eventId);
    });

    test('ignores an oversized or non-string header', () => {
      expect(resolveWebhookEventId({ eventIdHeader: 'x'.repeat(500), payload: { id: 'evt_body' }, rawBody: Buffer.from('x') }).source).toBe('body');
      expect(resolveWebhookEventId({ eventIdHeader: ['a'], payload: {}, rawBody: Buffer.from('x') }).source).toBe('body_hash');
    });
  });

  test('a real payment.captured body (no top-level id) with the header is accepted, stored under the header id, and activates', async () => {
    const rawBody = Buffer.from(JSON.stringify(realPaymentCapturedBody()));
    arrangeFreshLock('evt_HDR_1');
    paymentService.fetchAndValidateRazorpayPayment.mockResolvedValue({
      userId: '507f1f77bcf86cd799439011', amount: 349, currency: 'INR',
      razorpayOrderId: 'order_DESlLckIVRkHWj', razorpayPaymentId: 'pay_DESlfW9H8K9uqM', planType: 'monthly',
    });
    paymentService.activateRazorpaySubscriptionPayment.mockResolvedValue({ success: true, idempotent: false });

    const result = await processRazorpayWebhook({ rawBody, signature: sign(rawBody), eventIdHeader: 'evt_HDR_1' });

    expect(result).toEqual(expect.objectContaining({ success: true, eventId: 'evt_HDR_1' }));
    expect(WebhookEvent.findOneAndUpdate.mock.calls[0][0]).toEqual(expect.objectContaining({ eventId: 'evt_HDR_1' }));
    expect(WebhookEvent.findOneAndUpdate.mock.calls[0][1].$setOnInsert).toEqual(expect.objectContaining({
      eventId: 'evt_HDR_1', eventType: 'payment.captured', provider: 'razorpay',
    }));
    expect(paymentService.activateRazorpaySubscriptionPayment).toHaveBeenCalledWith(expect.objectContaining({
      razorpayPaymentId: 'pay_DESlfW9H8K9uqM', source: 'razorpay_webhook',
    }));
    expect(WebhookEvent.updateOne).toHaveBeenCalledWith({ eventId: 'evt_HDR_1' }, expect.objectContaining({ processed: true }));
    expect(logger.warn).not.toHaveBeenCalledWith(expect.stringContaining('without x-razorpay-event-id'), expect.anything());
  });

  test('a real refund.processed body is accepted and applies the refund', async () => {
    const rawBody = Buffer.from(JSON.stringify(realRefundProcessedBody()));
    arrangeFreshLock('evt_HDR_REFUND');
    const razorpay = {
      payments: { fetch: jest.fn().mockResolvedValue({ id: 'pay_DESlfW9H8K9uqM', amount: 34900, amount_refunded: 34900, currency: 'INR', status: 'refunded' }) },
      refunds: { fetch: jest.fn().mockResolvedValue({ id: 'rfnd_1', payment_id: 'pay_DESlfW9H8K9uqM', status: 'processed' }) },
    };
    paymentService.getRazorpayClient.mockReturnValue(razorpay);
    paymentService.applyVerifiedRazorpayRefund.mockResolvedValue({ success: true });

    await processRazorpayWebhook({ rawBody, signature: sign(rawBody), eventIdHeader: 'evt_HDR_REFUND' });

    expect(paymentService.applyVerifiedRazorpayRefund).toHaveBeenCalledWith(expect.objectContaining({
      razorpayPaymentId: 'pay_DESlfW9H8K9uqM', refundKey: 'rfnd_1', fullyRefunded: true,
    }));
  });

  test('a duplicate delivery of the same header id is acknowledged without reprocessing', async () => {
    const rawBody = Buffer.from(JSON.stringify(realPaymentCapturedBody()));
    WebhookEvent.findOneAndUpdate
      .mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 11000 }))
      .mockResolvedValueOnce({ eventId: 'evt_HDR_1', processed: true });

    const result = await processRazorpayWebhook({ rawBody, signature: sign(rawBody), eventIdHeader: 'evt_HDR_1' });

    expect(result.idempotent).toBe(true);
    expect(paymentService.activateRazorpaySubscriptionPayment).not.toHaveBeenCalled();
  });

  test('payment.captured and order.paid for the same payment are distinct events (both stored, activation idempotent downstream)', async () => {
    const captured = Buffer.from(JSON.stringify(realPaymentCapturedBody()));
    const orderPaidBody = { ...realPaymentCapturedBody(), event: 'order.paid', contains: ['payment', 'order'] };
    orderPaidBody.payload.order = { entity: { id: 'order_DESlLckIVRkHWj', status: 'paid' } };
    const orderPaid = Buffer.from(JSON.stringify(orderPaidBody));
    paymentService.fetchAndValidateRazorpayPayment.mockResolvedValue({ userId: 'u', razorpayPaymentId: 'pay_DESlfW9H8K9uqM', razorpayOrderId: 'order_DESlLckIVRkHWj', planType: 'monthly' });
    paymentService.activateRazorpaySubscriptionPayment
      .mockResolvedValueOnce({ success: true, idempotent: false })
      .mockResolvedValueOnce({ success: true, idempotent: true });

    arrangeFreshLock('evt_A');
    await processRazorpayWebhook({ rawBody: captured, signature: sign(captured), eventIdHeader: 'evt_A' });
    arrangeFreshLock('evt_B');
    await processRazorpayWebhook({ rawBody: orderPaid, signature: sign(orderPaid), eventIdHeader: 'evt_B' });

    const storedIds = WebhookEvent.findOneAndUpdate.mock.calls.map((call) => call[0].eventId);
    expect(storedIds).toEqual(['evt_A', 'evt_B']);
    expect(paymentService.activateRazorpaySubscriptionPayment).toHaveBeenCalledTimes(2);
  });

  test('a missing header still processes (hash id) and is logged as a warning', async () => {
    const rawBody = Buffer.from(JSON.stringify(realPaymentCapturedBody()));
    WebhookEvent.findOneAndUpdate.mockResolvedValueOnce({ processed: false, processing: true });
    WebhookEvent.updateOne.mockResolvedValue({});
    paymentService.fetchAndValidateRazorpayPayment.mockResolvedValue({ userId: 'u', razorpayPaymentId: 'p', planType: 'monthly' });
    paymentService.activateRazorpaySubscriptionPayment.mockResolvedValue({ success: true });

    const result = await processRazorpayWebhook({ rawBody, signature: sign(rawBody) });

    expect(result.eventId).toMatch(/^rzp_sha256_/);
    expect(logger.warn).toHaveBeenCalledWith(
      '[RazorpayWebhook] received without x-razorpay-event-id header',
      expect.objectContaining({ eventIdSource: 'body_hash' })
    );
  });

  test('a body without an event type is still rejected', async () => {
    const rawBody = Buffer.from(JSON.stringify({ entity: 'event', payload: {} }));
    await expect(processRazorpayWebhook({ rawBody, signature: sign(rawBody), eventIdHeader: 'evt_x' }))
      .rejects.toMatchObject({ statusCode: 400, errorCode: 'RAZORPAY_WEBHOOK_EVENT_INVALID' });
  });

  test('a bad signature is rejected before anything is stored', async () => {
    const rawBody = Buffer.from(JSON.stringify(realPaymentCapturedBody()));
    await expect(processRazorpayWebhook({ rawBody, signature: 'deadbeef', eventIdHeader: 'evt_x' }))
      .rejects.toMatchObject({ statusCode: 400 });
    expect(WebhookEvent.findOneAndUpdate).not.toHaveBeenCalled();
  });
});
