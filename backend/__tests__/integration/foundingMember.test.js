'use strict';

// Founding Member seats against real Mongo: parallel buyers, the 200 cap,
// once per account, only real purchases, and the status APIs.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../services/analyticsEventService', () => ({ track: jest.fn(), trackOnce: jest.fn() }));

const mongoose = require('mongoose');
const User = require('../../models/Users');
const GlobalCounter = require('../../models/GlobalCounter');
const { FOUNDING_MEMBER } = require('../../config/entitlements');
const { COUNTER_ID, maybeGrantFoundingMember, seatsLeft } = require('../../services/foundingMemberService');
const trial = require('../../controllers/trialController');

const DAY = 86400000;
const created = [];
let savedCounter;

const terms = { termsAcceptance: { acceptedTerms: true, acceptedPrivacy: true, termsVersion: '9999', privacyVersion: '9999', acceptedAt: new Date() } };

async function makeUser({ source = 'razorpay', tier = 'starter', expired = false, extra = {} } = {}) {
  const _id = new mongoose.Types.ObjectId();
  created.push(_id);
  const expiresAt = new Date(Date.now() + (expired ? -DAY : 25 * DAY));
  await User.collection.insertOne({
    _id, name: 'F', email: `${_id}@founding.local`, role: 'user', createdAt: new Date(), ...terms,
    subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: expiresAt,
    entitlements: [{ source, tier, startsAt: new Date(Date.now() - DAY), expiresAt }],
    ...extra,
  });
  return _id;
}

const setUsed = (count) => GlobalCounter.updateOne({ _id: COUNTER_ID }, { $set: { count } }, { upsert: true });

function call(handler, req) {
  return new Promise((resolve, reject) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(body) { resolve(body); } };
    handler({ query: {}, body: {}, ...req }, res, reject);
  });
}

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
  savedCounter = await GlobalCounter.findById(COUNTER_ID).lean();
});
afterAll(async () => {
  await User.collection.deleteMany({ _id: { $in: created } });
  if (savedCounter) await GlobalCounter.updateOne({ _id: COUNTER_ID }, { $set: { count: savedCounter.count } });
  else await GlobalCounter.deleteOne({ _id: COUNTER_ID });
  await mongoose.disconnect();
});

test('first buyer gets seat #1 with today\'s prices locked for 6 months', async () => {
  await setUsed(0);
  const id = await makeUser({ tier: 'pro' });
  const now = new Date('2026-11-30T10:00:00Z');
  // window must cover `now`
  await User.updateOne({ _id: id }, { $set: { 'entitlements.0.startsAt': new Date('2026-11-01'), 'entitlements.0.expiresAt': new Date('2026-12-30') } });
  const r = await maybeGrantFoundingMember(id, 'razorpay', { now });
  expect(r).toEqual({ granted: true, seat: 1 });
  const u = await User.findById(id).lean();
  expect(u.foundingMember).toMatchObject({
    seat: 1, source: 'razorpay', lockedPrices: { starter: 349, pro: 699, elite: 999 },
  });
  expect(u.foundingMember.lockedUntil.toISOString()).toBe('2027-05-30T10:00:00.000Z');

  // A second purchase by the same person never takes another seat.
  expect((await maybeGrantFoundingMember(id, 'google_play')).granted).toBe(false);
  expect(await seatsLeft()).toBe(FOUNDING_MEMBER.seats - 1);
});

test('10 buyers at once with 3 seats left -> exactly 3 founders, seats 198-200', async () => {
  await setUsed(FOUNDING_MEMBER.seats - 3);
  const ids = await Promise.all(Array.from({ length: 10 }, (_, i) => makeUser({ source: ['razorpay', 'google_play', 'app_store'][i % 3] })));
  const results = await Promise.all(ids.map((id, i) => maybeGrantFoundingMember(id, ['razorpay', 'google_play', 'app_store'][i % 3])));
  const seats = results.filter((r) => r.granted).map((r) => r.seat).sort((a, b) => a - b);
  expect(seats).toEqual([198, 199, 200]);
  const founders = await User.countDocuments({ _id: { $in: ids }, foundingMember: { $exists: true } });
  expect(founders).toBe(3);
  expect(await seatsLeft()).toBe(0);

  // The 201st buyer gets nothing.
  const late = await makeUser();
  expect(await maybeGrantFoundingMember(late, 'razorpay')).toMatchObject({ granted: false, full: true });
});

test('admin grants, trials and expired plans never take a seat', async () => {
  await setUsed(0);
  const admin = await makeUser({ source: 'admin' });
  const expired = await makeUser({ expired: true });
  const trialUser = await makeUser({ extra: { entitlements: [] } });
  expect((await maybeGrantFoundingMember(admin, 'admin')).granted).toBe(false);
  expect((await maybeGrantFoundingMember(admin, 'razorpay')).granted).toBe(false);
  expect((await maybeGrantFoundingMember(expired, 'razorpay')).granted).toBe(false);
  expect((await maybeGrantFoundingMember(trialUser, 'razorpay')).granted).toBe(false);
  expect(await seatsLeft()).toBe(FOUNDING_MEMBER.seats);
});

test('status APIs show the badge; paywall-context shows spots left', async () => {
  await setUsed(150);
  const id = await makeUser({ extra: {
    foundingMember: { seat: 37, since: new Date(), lockedUntil: new Date(Date.now() + 100 * DAY), lockedPrices: { starter: 349, pro: 699, elite: 999 }, source: 'razorpay' },
  } });
  const user = await User.findById(id).lean();
  const status = await call(trial.getStatus, { user });
  expect(status.foundingMember).toMatchObject({ seat: 37, priceLocked: true });
  const paywall = await call(trial.getPaywallContext, { user });
  expect(paywall.foundingMember).toMatchObject({ seat: 37 });
  expect(paywall.foundingSeatsLeft).toBe(50);
  expect(paywall.foundingOffer).toEqual({ seats: 200, priceLockMonths: 6 });

  const plain = await User.findById(await makeUser()).lean();
  expect((await call(trial.getStatus, { user: plain })).foundingMember).toBeNull();
});
