'use strict';

// Paid-tier screenshot allowance against a real MongoDB (Phase 3, T5):
// Starter 20/day 300/month, Pro 50/750, Elite 75/1,100. Reservations are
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
  ['pro', 50, 750],
  ['elite', 75, 1100],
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

test('Free users are not reserved here (their Step 2 allowance applies)', async () => {
  const free = { _id: new mongoose.Types.ObjectId() };
  expect(await reserveUpload(free)).toBeNull();
  expect(await UsageCounter.countDocuments({ user: free._id })).toBe(0);
  const quota = await getUploadQuota(free);
  expect(quota).toEqual(expect.objectContaining({ tier: 'free', monthly: null }));
  expect(quota.daily.limit).toBe(10);
});
