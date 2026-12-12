'use strict';

// Admin block / unblock against a real MongoDB.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../services/authCacheService', () => ({ invalidateAuthCache: jest.fn().mockResolvedValue(undefined) }));

const mongoose = require('mongoose');
const User = require('../../models/Users');
const RefreshToken = require('../../models/RefreshToken');
const { invalidateAuthCache } = require('../../services/authCacheService');
const admin = require('../../admin/controllers/adminUserController');
const routes = require('../../admin/routes/adminUserRoutes');
const { adminAuth } = require('../../middleware/adminAuth');

const created = [];
const DAY = 86400000;

async function makeUser(doc = {}) {
  const _id = new mongoose.Types.ObjectId();
  created.push(_id);
  await User.collection.insertOne({ _id, name: 'Blk', email: `${_id}@blk.local`, role: 'user', tokenVersion: 3, createdAt: new Date(), ...doc });
  return String(_id);
}

function call(handler, req) {
  return new Promise((resolve, reject) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(body) { resolve(body); } };
    handler({ query: {}, params: {}, body: {}, user: { _id: adminId }, ...req }, res, reject);
  });
}
const block = (id, reason) => call(admin.blockUser, { params: { id }, body: reason === undefined ? {} : { reason } });
const unblock = (id) => call(admin.unblockUser, { params: { id } });
const read = (id) => User.collection.findOne({ _id: new mongoose.Types.ObjectId(id) });

let adminId;
beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
  adminId = await makeUser({ role: 'admin' });
});
afterAll(async () => {
  await Promise.all([
    User.collection.deleteMany({ _id: { $in: created } }),
    RefreshToken.collection.deleteMany({ userId: { $in: created } }),
  ]);
  await mongoose.disconnect();
});
beforeEach(() => jest.clearAllMocks());

test('routes are admin-only', () => {
  for (const path of ['/:id/block', '/:id/unblock']) {
    const layer = routes.stack.find((l) => l.route?.path === path && l.route.methods.post);
    expect(layer).toBeTruthy();
    expect(layer.route.stack.map((s) => s.handle)).toContain(adminAuth);
  }
});

test('block disables, records who/why, signs the user out everywhere', async () => {
  const id = await makeUser();
  await RefreshToken.collection.insertMany([
    { userId: new mongoose.Types.ObjectId(id), tokenHash: `a${id}`, revokedAt: null, expiresAt: new Date(Date.now() + DAY) },
    { userId: new mongoose.Types.ObjectId(id), tokenHash: `b${id}`, revokedAt: null, expiresAt: new Date(Date.now() + DAY) },
  ]);

  const out = await block(id, '  spam in support  ');

  expect(out.changed).toBe(true);
  expect(out.user).toMatchObject({ blocked: true, accountStatus: 'disabled', blockedReason: 'spam in support', hasPaidPlan: false });
  const row = await read(id);
  expect(row.accountStatus).toBe('disabled');
  expect(String(row.blockedBy)).toBe(adminId);
  expect(row.blockedAt).toBeInstanceOf(Date);
  expect(row.tokenVersion).toBe(4);
  expect(await RefreshToken.countDocuments({ userId: id, revokedAt: null })).toBe(0);
  expect(invalidateAuthCache).toHaveBeenCalled();
});

test('blocking twice changes nothing the second time', async () => {
  const id = await makeUser();
  await block(id);
  const again = await block(id, 'other');
  expect(again.changed).toBe(false);
  const row = await read(id);
  expect(row.tokenVersion).toBe(4); // bumped once only
  expect(row.blockedReason).toBeNull();
});

test('unblock restores the account and clears the block fields', async () => {
  const id = await makeUser();
  await block(id, 'x');
  const out = await unblock(id);
  expect(out.changed).toBe(true);
  const row = await read(id);
  expect(row.accountStatus).toBe('active');
  expect(row.blockedAt).toBeNull();
  expect(row.blockedReason).toBeNull();
  expect(row.blockedBy).toBeNull();
  expect((await unblock(id)).changed).toBe(false);
});

test('cannot block yourself or another admin', async () => {
  await expect(block(adminId)).rejects.toMatchObject({ statusCode: 400, errorCode: 'CANNOT_BLOCK_SELF' });
  const other = await makeUser({ role: 'admin' });
  await expect(block(other)).rejects.toMatchObject({ statusCode: 403, errorCode: 'CANNOT_BLOCK_ADMIN' });
  expect((await read(other)).accountStatus).toBeUndefined();
});

test('an account being deleted cannot be blocked or unblocked', async () => {
  const id = await makeUser({ accountStatus: 'disabled', pendingDeletion: true });
  await expect(block(id)).rejects.toMatchObject({ statusCode: 409, errorCode: 'DELETION_IN_PROGRESS' });
  await expect(unblock(id)).rejects.toMatchObject({ statusCode: 409, errorCode: 'DELETION_IN_PROGRESS' });
  expect((await read(id)).accountStatus).toBe('disabled');
});

test('unknown user → 404; reason too long or not text → 400', async () => {
  await expect(block(String(new mongoose.Types.ObjectId()))).rejects.toMatchObject({ statusCode: 404 });
  const id = await makeUser();
  await expect(block(id, 'x'.repeat(301))).rejects.toMatchObject({ statusCode: 400 });
  await expect(block(id, { a: 1 })).rejects.toMatchObject({ statusCode: 400 });
  expect((await read(id)).accountStatus).toBeUndefined();
});

test('a paid user is flagged so the admin knows billing continues', async () => {
  const id = await makeUser({ subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: new Date(Date.now() + 10 * DAY) });
  const out = await block(id);
  expect(out.user.hasPaidPlan).toBe(true);
  expect(out.user.billingProvider).toBe('razorpay');
});

test('?status= filters the user list; deleting accounts are not "blocked"', async () => {
  const blockedId = await makeUser();
  await block(blockedId);
  const deletingId = await makeUser({ accountStatus: 'disabled', pendingDeletion: true });
  const activeId = await makeUser();

  const list = (status) => call(admin.getAllUsers, { query: { status, limit: '100', q: '@blk.local' } });
  const blockedIds = (await list('blocked')).users.map((u) => String(u._id));
  expect(blockedIds).toContain(blockedId);
  expect(blockedIds).not.toContain(deletingId);
  expect(blockedIds).not.toContain(activeId);
  const activeIds = (await list('active')).users.map((u) => String(u._id));
  expect(activeIds).toContain(activeId);
  expect(activeIds).not.toContain(blockedId);
  await expect(list('weird')).rejects.toMatchObject({ statusCode: 400 });
});
