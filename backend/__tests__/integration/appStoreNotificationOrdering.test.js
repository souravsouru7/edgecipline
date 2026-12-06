'use strict';

// Apple notification dedupe and transaction ordering (Step 2, Task 10),
// against a real MongoDB. Apple's signature check is mocked the same way as
// in appStoreBilling.test.js; ordering, binding and dedupe are real writes.

const mockStatuses = jest.fn();
jest.mock('@apple/app-store-server-library', () => {
  const decode = (jws) => JSON.parse(Buffer.from(jws.split('.')[1], 'base64url').toString('utf8'));
  class SignedDataVerifier {
    async verifyAndDecodeTransaction(jws) { return decode(jws); }
    async verifyAndDecodeRenewalInfo(jws) { return decode(jws); }
    async verifyAndDecodeNotification(jws) { return decode(jws); }
  }
  return {
    SignedDataVerifier,
    AppStoreServerAPIClient: jest.fn().mockImplementation(() => ({ getAllSubscriptionStatuses: (...a) => mockStatuses(...a) })),
    Environment: { SANDBOX: 'Sandbox', PRODUCTION: 'Production', XCODE: 'Xcode', LOCAL_TESTING: 'LocalTesting' },
  };
});
jest.mock('../../services/authCacheService', () => ({ invalidateAuthCache: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const mongoose = require('mongoose');
const AppStoreSubscription = require('../../models/AppStoreSubscription');
const WebhookEvent = require('../../models/WebhookEvent');
const User = require('../../models/Users');
const { appConfig } = require('../../config');
const { buildAppAccountToken } = require('../../utils/appStoreAccountIdentity');
const {
  handleServerNotification,
  verifyTransaction,
} = require('../../services/appStoreBillingService');

const DAY = 86400000;
const OTID = '2000000999999999';
const jws = (payload) => `eyJhbGciOiJFUzI1NiJ9.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.c2ln`;

let userId;
const T0 = Date.now() - 40 * DAY;

function txn(overrides = {}) {
  return {
    originalTransactionId: OTID,
    transactionId: '2000000000000001',
    productId: 'com.edgecipline.pro.monthly',
    purchaseDate: T0,
    expiresDate: Date.now() + 20 * DAY,
    signedDate: T0,
    appAccountToken: buildAppAccountToken(userId),
    environment: 'Sandbox',
    bundleId: 'com.edgecipline',
    ...overrides,
  };
}
function notification(transaction, type, uuid) {
  return jws({
    notificationType: type,
    notificationUUID: uuid,
    environment: 'Sandbox',
    data: { environment: 'Sandbox', signedTransactionInfo: jws(transaction) },
  });
}
const row = () => AppStoreSubscription.findOne({ originalTransactionId: OTID }).lean();

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
});
beforeEach(async () => {
  await Promise.all([
    AppStoreSubscription.deleteMany({}),
    WebhookEvent.deleteMany({ provider: 'app_store' }),
    User.collection.deleteMany({}),
  ]);
  const inserted = await User.collection.insertOne({ email: `apple-${Date.now()}@example.com`, name: 'Apple Tester', subscriptionPlan: 'free' });
  userId = inserted.insertedId;
});
afterAll(async () => {
  await mongoose.disconnect();
});

describe('ordering guard (signed-transaction fallback, no Server API)', () => {
  test('a replayed older transaction after a refund does not restore access', async () => {
    await verifyTransaction({ userId, signedTransaction: jws(txn()) });
    // Refund arrives, signed later.
    await handleServerNotification(notification(txn({ revocationDate: Date.now() - DAY, signedDate: Date.now() - DAY }), 'REFUND', 'u-refund'));
    expect((await row()).state).toBe('revoked');

    // The user replays the original (pre-refund) signed purchase.
    await verifyTransaction({ userId, signedTransaction: jws(txn()) });

    const after = await row();
    expect(after.state).toBe('revoked');
    expect(after.revokedAt).not.toBeNull();
    const user = await User.findById(userId).lean();
    expect(user.appStoreEntitlementExpiry.getTime()).toBeLessThanOrEqual(Date.now());
  });

  test('a late notification for an older renewal does not overwrite a newer renewal', async () => {
    const newer = txn({ transactionId: '3', signedDate: Date.now() - DAY, expiresDate: Date.now() + 29 * DAY });
    const older = txn({ transactionId: '2', signedDate: Date.now() - 31 * DAY, expiresDate: Date.now() - DAY });
    await verifyTransaction({ userId, signedTransaction: jws(newer) });
    await handleServerNotification(notification(older, 'DID_RENEW', 'u-late'));
    const after = await row();
    expect(after.latestTransactionId).toBe('3');
    expect(after.expiryTime.getTime()).toBeGreaterThan(Date.now() + 28 * DAY);
  });

  test('a newer transaction (resubscribe after refund) still applies', async () => {
    await verifyTransaction({ userId, signedTransaction: jws(txn()) });
    await handleServerNotification(notification(txn({ revocationDate: Date.now() - 2 * DAY, signedDate: Date.now() - 2 * DAY }), 'REFUND', 'u-r2'));
    await handleServerNotification(notification(txn({ transactionId: '9', signedDate: Date.now() - DAY, expiresDate: Date.now() + 30 * DAY }), 'SUBSCRIBED', 'u-resub'));
    const after = await row();
    expect(after.state).toBe('active');
    expect(after.revokedAt).toBeNull();
  });

  test('a stale /verify still binds an unbound row to its verified owner (notification arrived first)', async () => {
    // Notification first: creates the row unbound, signed later than the purchase.
    await handleServerNotification(notification(txn({ transactionId: '5', signedDate: Date.now() - DAY }), 'SUBSCRIBED', 'u-first'));
    expect((await row()).user).toBeNull();
    // App verifies with the original, older-signed purchase.
    const result = await verifyTransaction({ userId, signedTransaction: jws(txn()) });
    const after = await row();
    expect(String(after.user)).toBe(String(userId));
    expect(after.latestTransactionId).toBe('5'); // newer state kept
    expect(result.entitlement.entitled).toBe(true);
  });
});

describe('notification dedupe', () => {
  test('the same notificationUUID is processed once; retries are acknowledged as duplicates', async () => {
    await verifyTransaction({ userId, signedTransaction: jws(txn()) });
    const refund = notification(txn({ revocationDate: Date.now() - DAY, signedDate: Date.now() - DAY }), 'REFUND', 'u-dup');
    const first = await handleServerNotification(refund);
    const second = await handleServerNotification(refund);
    expect(first.handled).toBe(true);
    expect(second).toEqual(expect.objectContaining({ handled: true, duplicate: true }));
    const event = await WebhookEvent.findOne({ eventId: 'app_store:u-dup' }).lean();
    expect(event).toEqual(expect.objectContaining({ provider: 'app_store', processed: true, deliveryAttempts: 2 }));
  });

  test('an acknowledged-but-ignored notification (unknown product) is recorded as processed', async () => {
    const bad = notification(txn({ productId: 'com.example.unknown' }), 'SUBSCRIBED', 'u-retry');
    // Unknown product is acknowledged (handled:false) and recorded as processed.
    expect((await handleServerNotification(bad)).handled).toBe(false);
    expect((await WebhookEvent.findOne({ eventId: 'app_store:u-retry' }).lean()).processed).toBe(true);
  });

  test('a failed processing attempt is released so Apple\'s retry is processed', async () => {
    await verifyTransaction({ userId, signedTransaction: jws(txn()) });
    const renew = notification(txn({ transactionId: '7', signedDate: Date.now() - DAY }), 'DID_RENEW', 'u-fail-once');
    const spy = jest.spyOn(AppStoreSubscription, 'findOne').mockImplementationOnce(() => { throw new Error('mongo blip'); });
    await expect(handleServerNotification(renew)).rejects.toThrow('mongo blip');
    spy.mockRestore();
    const failed = await WebhookEvent.findOne({ eventId: 'app_store:u-fail-once' }).lean();
    expect(failed).toEqual(expect.objectContaining({ processed: false, processing: false, processingError: 'mongo blip' }));

    const retry = await handleServerNotification(renew);
    expect(retry.handled).toBe(true);
    expect((await row()).latestTransactionId).toBe('7');
  });

  test('notifications without a UUID are still processed (no dedupe possible)', async () => {
    await verifyTransaction({ userId, signedTransaction: jws(txn()) });
    const noUuid = jws({ notificationType: 'DID_RENEW', environment: 'Sandbox', data: { environment: 'Sandbox', signedTransactionInfo: jws(txn({ signedDate: Date.now() })) } });
    expect((await handleServerNotification(noUuid)).handled).toBe(true);
  });
});

describe('Server API answers are authoritative', () => {
  beforeAll(() => {
    Object.assign(appConfig.appStore, { issuerId: 'issuer', keyId: 'KEYID', privateKey: 'dummy' });
  });

  test('a Server API status applies even when the triggering transaction is older', async () => {
    mockStatuses.mockResolvedValue({ data: [] }); // first verify: chain not listed -> fallback
    await verifyTransaction({ userId, signedTransaction: jws(txn({ signedDate: Date.now() - DAY })) });

    // Apple says: currently active, latest renewal far in the future.
    const latest = txn({ transactionId: '42', signedDate: Date.now() - 2 * DAY, expiresDate: Date.now() + 60 * DAY });
    mockStatuses.mockResolvedValue({
      data: [{ lastTransactions: [{ originalTransactionId: OTID, status: 1, signedTransactionInfo: jws(latest) }] }],
    });
    await verifyTransaction({ userId, signedTransaction: jws(txn({ signedDate: T0 })) });

    const after = await row();
    expect(after.stateSource).toBe('server_api');
    expect(after.latestTransactionId).toBe('42');
    expect(after.expiryTime.getTime()).toBeGreaterThan(Date.now() + 59 * DAY);
  });
});
