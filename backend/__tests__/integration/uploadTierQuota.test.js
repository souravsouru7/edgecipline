'use strict';

// Paid-tier screenshot allowance against a real MongoDB (Phase 3, T5):
// Starter 20/day 300/month, Pro 50/500, Elite 75/700. Reservations are
// atomic, refunds are exactly-once, Free is untouched.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const mongoose = require('mongoose');
const UsageCounter = require('../../models/UsageCounter');
const { OCRJob } = require('../../models/OCRJob');
const { getUploadQuota, keysFor, refundUploadForJob, reserveUpload } = require('../../services/uploadQuotaService');

const DAY = 86400000;
const future = () => new Date(Date.now() + 10 * DAY);
const userWithTier = (tier) => ({
  _id: new mongoose.Types.ObjectId(),
  subscriptionStatus: 'active',
  subscriptionPlan: 'monthly',
  subscriptionExpiry: future(),
  entitlements: [{ source: 'razorpay', tier, startsAt: new Date(Date.now() - DAY), expiresAt: future() }],
});

async function attempt(user) {
  try {
    return { ok: true, reservation: await reserveUpload(user) };
  } catch (error) {
    return { ok: false, code: error.errorCode, status: error.statusCode, reason: error.details?.reason };
  }
}

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
  await UsageCounter.syncIndexes();
});
beforeEach(async () => {
  await Promise.all([UsageCounter.deleteMany({}), OCRJob.deleteMany({})]);
});
afterAll(async () => {
  await mongoose.disconnect();
});

test.each([
  ['starter', 20, 300],
  ['pro', 50, 500],
  ['elite', 75, 700],
])('%s: upload %i is allowed, the next is refused with 429 (daily)', async (tier, daily, monthly) => {
  const user = userWithTier(tier);
  const { dayKey } = keysFor();
  await UsageCounter.create({ user: user._id, key: dayKey, count: daily - 1, expiresAt: future() });
  expect((await attempt(user)).ok).toBe(true);
  expect(await attempt(user)).toEqual(expect.objectContaining({ ok: false, status: 429, code: 'UPLOAD_DAILY_LIMIT', reason: 'daily' }));
  const quota = await getUploadQuota(user);
  expect(quota.daily).toEqual(expect.objectContaining({ limit: daily, used: daily, remaining: 0 }));
  expect(quota.monthly.limit).toBe(monthly);
});

test('monthly ceiling refuses even with daily room, and does not keep the daily slot', async () => {
  const user = userWithTier('starter');
  const { dayKey, monthKey } = keysFor();
  await UsageCounter.create({ user: user._id, key: monthKey, count: 300, expiresAt: future() });
  expect(await attempt(user)).toEqual(expect.objectContaining({ ok: false, reason: 'monthly' }));
  const day = await UsageCounter.findOne({ user: user._id, key: dayKey }).lean();
  expect(day.count).toBe(0);
});

test('concurrent uploads never exceed the daily cap', async () => {
  const user = userWithTier('starter');
  const results = await Promise.all(Array.from({ length: 30 }, () => attempt(user)));
  expect(results.filter((r) => r.ok)).toHaveLength(20);
  const { dayKey, monthKey } = keysFor();
  expect((await UsageCounter.findOne({ user: user._id, key: dayKey }).lean()).count).toBe(20);
  expect((await UsageCounter.findOne({ user: user._id, key: monthKey }).lean()).count).toBe(20);
});

test('a job that fails for a system reason is refunded exactly once (worker + reaper)', async () => {
  const user = userWithTier('pro');
  const { reservation } = await attempt(user);
  const job = await OCRJob.create({
    user: user._id, marketType: 'Forex', status: 'FAILED', failureKind: 'system',
    uploadedImage: { imageUrl: 'https://x/y.png' }, expiresAt: future(), quotaReservation: reservation,
  });
  const [a, b] = await Promise.all([refundUploadForJob(job._id), refundUploadForJob(job._id)]);
  expect([a, b].filter(Boolean)).toHaveLength(1);
  const quota = await getUploadQuota(user);
  expect(quota.daily.used).toBe(0);
  expect(quota.monthly.used).toBe(0);
});

test('a job without a reservation (free user) is never refunded', async () => {
  const job = await OCRJob.create({
    user: new mongoose.Types.ObjectId(), marketType: 'Forex', status: 'FAILED', failureKind: 'system',
    uploadedImage: { imageUrl: 'https://x/y.png' }, expiresAt: future(),
  });
  expect(await refundUploadForJob(job._id)).toBe(false);
});

test('Free: 2 screenshot reads per market, lifetime, atomic, refundable', async () => {
  const free = { _id: new mongoose.Types.ObjectId() };
  try {
    // Two at once with 2 left: both pass. A third racing pair: both refused.
    const [a, b] = await Promise.all([reserveUpload(free, undefined, 'Indian_Market'), reserveUpload(free, undefined, 'Indian_Market')]);
    expect(a).toEqual({ dayKey: 'ocr:free:Indian_Market', monthKey: null, tier: 'free' });
    expect(b.tier).toBe('free');
    const third = await Promise.allSettled([reserveUpload(free, undefined, 'Indian_Market'), reserveUpload(free, undefined, 'Indian_Market')]);
    expect(third.every((r) => r.status === 'rejected' && r.reason.details.reason === 'free_market')).toBe(true);

    // Forex has its own 2.
    let forex = await getUploadQuota(free, undefined, 'Forex');
    expect(forex.free).toEqual({ market: 'Forex', limit: 2, used: 0, remaining: 2 });

    // A refunded job gives exactly one read back.
    const job = await OCRJob.create({
      user: free._id, marketType: 'Indian_Market', status: 'FAILED', failureKind: 'user',
      uploadedImage: { imageUrl: 'x' }, expiresAt: new Date(Date.now() + 864e5), quotaReservation: a,
    });
    expect(await refundUploadForJob(job._id)).toBe(true);
    expect(await refundUploadForJob(job._id)).toBe(false);
    const indian = await getUploadQuota(free, undefined, 'Indian_Market');
    expect(indian.free).toEqual({ market: 'Indian_Market', limit: 2, used: 1, remaining: 1 });
    await OCRJob.deleteOne({ _id: job._id });
    forex = await getUploadQuota(free, undefined, 'Forex');
    expect(forex.free.remaining).toBe(2);
  } finally {
    await UsageCounter.deleteMany({ user: free._id });
  }
});
