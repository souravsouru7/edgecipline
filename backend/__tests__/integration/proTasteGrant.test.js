'use strict';

// 7-day Pro taste grant against a real MongoDB: once per account, only for an
// active Starter window, from any store.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../services/authCacheService', () => ({ invalidateAuthCache: jest.fn().mockResolvedValue(true) }));

const mongoose = require('mongoose');
const User = require('../../models/Users');
const { maybeGrantProTaste } = require('../../services/proTasteService');
const { getUserTier } = require('../../services/entitlementService');

const DAY = 86400000;
const created = [];
const win = (source, tier, from = -1, to = 25) => ({ source, tier, startsAt: new Date(Date.now() + from * DAY), expiresAt: new Date(Date.now() + to * DAY) });

async function makeUser(doc) {
  const _id = new mongoose.Types.ObjectId();
  created.push(_id);
  await User.collection.insertOne({ _id, name: 'T', email: `${_id}@taste.local`, role: 'user', createdAt: new Date(), ...doc });
  return _id;
}
const load = (id) => User.findById(id).lean();

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
});
afterAll(async () => {
  await User.collection.deleteMany({ _id: { $in: created } });
  await mongoose.disconnect();
});

test('first web Starter purchase: 7 days of Pro', async () => {
  const id = await makeUser({
    subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: new Date(Date.now() + 25 * DAY),
    entitlements: [win('razorpay', 'starter')],
  });
  const now = new Date();
  const res = await maybeGrantProTaste(id, 'razorpay', { now });
  expect(res.granted).toBe(true);
  const user = await load(id);
  expect(user.proTaste.source).toBe('razorpay');
  expect(user.proTaste.endsAt.getTime() - user.proTaste.startsAt.getTime()).toBe(7 * DAY);
  expect(getUserTier(user)).toBe('pro');
});

test('once per account — a second purchase or another store never grants again', async () => {
  const id = await makeUser({
    subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: new Date(Date.now() + 25 * DAY),
    playEntitlementExpiry: new Date(Date.now() + 25 * DAY),
    entitlements: [win('razorpay', 'starter'), win('google_play', 'starter')],
  });
  expect((await maybeGrantProTaste(id, 'razorpay')).granted).toBe(true);
  const first = (await load(id)).proTaste;
  expect((await maybeGrantProTaste(id, 'razorpay')).granted).toBe(false);
  expect((await maybeGrantProTaste(id, 'google_play')).granted).toBe(false);
  expect((await load(id)).proTaste).toEqual(first);
});

test('Play and App Store Starter buyers get it too', async () => {
  const play = await makeUser({ playEntitlementExpiry: new Date(Date.now() + 25 * DAY), entitlements: [win('google_play', 'starter')] });
  const apple = await makeUser({ appStoreEntitlementExpiry: new Date(Date.now() + 25 * DAY), entitlements: [win('app_store', 'starter')] });
  expect((await maybeGrantProTaste(play, 'google_play')).granted).toBe(true);
  expect((await maybeGrantProTaste(apple, 'app_store')).granted).toBe(true);
  expect(getUserTier(await load(play))).toBe('pro');
  expect(getUserTier(await load(apple))).toBe('pro');
});

test('Pro / Elite buyers, expired Starter and Free users do not get it', async () => {
  const pro = await makeUser({ entitlements: [win('razorpay', 'pro')] });
  const elite = await makeUser({ entitlements: [win('app_store', 'elite')] });
  const expired = await makeUser({ entitlements: [win('razorpay', 'starter', -30, -1)] });
  const free = await makeUser({});
  const futureOnly = await makeUser({ entitlements: [win('razorpay', 'starter', 5, 35)] }); // queued, not running yet
  for (const id of [pro, elite, expired, free, futureOnly]) {
    expect((await maybeGrantProTaste(id, 'razorpay')).granted).toBe(false);
    expect((await load(id)).proTaste).toBeUndefined();
  }
  // Wrong source: a web Starter window does not match an app_store call.
  const web = await makeUser({ entitlements: [win('razorpay', 'starter')] });
  expect((await maybeGrantProTaste(web, 'app_store')).granted).toBe(false);
});

test('bad input never throws', async () => {
  await expect(maybeGrantProTaste(null, 'razorpay')).resolves.toEqual({ granted: false });
  await expect(maybeGrantProTaste('not-an-id', 'razorpay')).resolves.toEqual({ granted: false });
});
