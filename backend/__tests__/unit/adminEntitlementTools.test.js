'use strict';

// Admin entitlement tools (Step 1 F-M2): toggle could grant unlimited Pro,
// trial-extend was a silent no-op, admin delete left store rows bound, and
// adminAuth ignored disabled accounts.

jest.mock('../../models/Users', () => ({ findById: jest.fn() }));
jest.mock('../../services/authCacheService', () => ({ invalidateAuthCache: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../services/accountDeletionService', () => ({ deleteAccount: jest.fn() }));
jest.mock('../../services/analyticsEventService', () => ({ track: jest.fn() }));
jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const jwt = require('jsonwebtoken');
const User = require('../../models/Users');
const { invalidateAuthCache } = require('../../services/authCacheService');
const { deleteAccount } = require('../../services/accountDeletionService');
const { logger } = require('../../utils/logger');
const { appConfig } = require('../../config');
const { toggleUserStatus, deleteUser } = require('../../admin/controllers/adminUserController');
const { adminExtendTrial } = require('../../controllers/trialController');
const { adminAuth } = require('../../middleware/adminAuth');

function call(handler, req) {
  const res = { status: jest.fn(() => res), json: jest.fn() };
  const next = jest.fn();
  return Promise.resolve(handler(req, res, next)).then(() => ({ res, next }));
}
const adminReq = (extra = {}) => ({ params: { id: '507f1f77bcf86cd799439011', userId: '507f1f77bcf86cd799439011' }, body: {}, user: { _id: 'admin-1' }, ...extra });

describe('toggleUserStatus', () => {
  beforeEach(() => jest.clearAllMocks());

  test('refuses to activate a user with no remaining paid time (was: unlimited Pro)', async () => {
    const user = { _id: 'u1', subscriptionStatus: 'inactive', subscriptionExpiry: null, save: jest.fn() };
    User.findById.mockResolvedValue(user);
    const { next } = await call(toggleUserStatus, adminReq());
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400, errorCode: 'SUBSCRIPTION_EXPIRY_REQUIRED' }));
    expect(user.save).not.toHaveBeenCalled();
  });

  test('refuses an expired expiry too', async () => {
    User.findById.mockResolvedValue({ _id: 'u1', subscriptionStatus: 'expired', subscriptionExpiry: new Date(Date.now() - 1000), save: jest.fn() });
    const { next } = await call(toggleUserStatus, adminReq());
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400 }));
  });

  test('reactivates a paused user with future time, invalidates the auth cache, audits', async () => {
    const user = { _id: 'u1', subscriptionStatus: 'inactive', subscriptionExpiry: new Date(Date.now() + 86400000), save: jest.fn() };
    User.findById.mockResolvedValue(user);
    const { res } = await call(toggleUserStatus, adminReq());
    expect(user.subscriptionStatus).toBe('active');
    expect(invalidateAuthCache).toHaveBeenCalledWith('u1');
    expect(logger.warn).toHaveBeenCalledWith('[Admin] subscription status toggled', expect.objectContaining({ before: 'inactive', after: 'active' }));
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ user: { _id: 'u1', subscriptionStatus: 'active' } }));
  });

  test('deactivating is always allowed', async () => {
    const user = { _id: 'u1', subscriptionStatus: 'active', subscriptionExpiry: null, save: jest.fn() };
    User.findById.mockResolvedValue(user);
    await call(toggleUserStatus, adminReq());
    expect(user.subscriptionStatus).toBe('inactive');
    expect(invalidateAuthCache).toHaveBeenCalled();
  });
});

describe('adminExtendTrial', () => {
  const original = appConfig.trial.enabled;
  afterEach(() => { appConfig.trial.enabled = original; });
  beforeEach(() => jest.clearAllMocks());

  test('trials disabled: 409 TRIALS_DISABLED instead of a silent no-op', async () => {
    appConfig.trial.enabled = false;
    const { next } = await call(adminExtendTrial, adminReq({ body: { days: 7 } }));
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 409, errorCode: 'TRIALS_DISABLED' }));
    expect(User.findById).not.toHaveBeenCalled();
  });

  test('trials enabled: a first grant honours the requested days', async () => {
    appConfig.trial.enabled = true;
    const user = { _id: 'u1', trial: {}, save: jest.fn() };
    User.findById.mockResolvedValue(user);
    const before = Date.now();
    await call(adminExtendTrial, adminReq({ body: { days: 20 } }));
    const lengthDays = (new Date(user.trial.endsAt).getTime() - before) / 86400000;
    expect(lengthDays).toBeGreaterThan(19.9);
    expect(lengthDays).toBeLessThan(20.1);
  });
});

describe('admin deleteUser', () => {
  beforeEach(() => jest.clearAllMocks());

  test('uses the full account deletion (detaches store subscriptions) and keeps the response shape', async () => {
    User.findById.mockResolvedValue({ _id: 'u1', role: 'user', email: 'x@example.com' });
    deleteAccount.mockResolvedValue({ documentsDeleted: 12, playSubscriptionsDetached: 1, appStoreSubscriptionsDetached: 0 });
    const { res } = await call(deleteUser, adminReq());
    expect(deleteAccount).toHaveBeenCalledWith('u1');
    expect(res.json).toHaveBeenCalledWith({ message: 'User and all associated data deleted successfully' });
  });

  test('still refuses to delete an admin', async () => {
    User.findById.mockResolvedValue({ _id: 'a1', role: 'admin' });
    const { next } = await call(deleteUser, adminReq());
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
    expect(deleteAccount).not.toHaveBeenCalled();
  });
});

describe('adminAuth', () => {
  beforeEach(() => jest.clearAllMocks());
  const token = () => jwt.sign({ id: 'a1', tokenVersion: 0 }, process.env.ADMIN_JWT_SECRET, { algorithm: 'HS256' });

  function userQuery(user) {
    return { select: jest.fn().mockResolvedValue(user) };
  }

  test('rejects a disabled admin with a valid token', async () => {
    User.findById.mockReturnValue(userQuery({ _id: 'a1', role: 'admin', tokenVersion: 0, accountStatus: 'disabled' }));
    const { next } = await call(adminAuth, { cookies: {}, headers: { authorization: `Bearer ${token()}` } });
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403, errorCode: 'ACCOUNT_DISABLED' }));
  });

  test('admits an active admin', async () => {
    User.findById.mockReturnValue(userQuery({ _id: 'a1', role: 'admin', tokenVersion: 0, accountStatus: 'active' }));
    const req = { cookies: {}, headers: { authorization: `Bearer ${token()}` } };
    const { next } = await call(adminAuth, req);
    expect(next).toHaveBeenCalledWith();
    expect(req.user._id).toBe('a1');
  });

  test('legacy admin rows without accountStatus are admitted', async () => {
    User.findById.mockReturnValue(userQuery({ _id: 'a1', role: 'admin', tokenVersion: 0 }));
    const { next } = await call(adminAuth, { cookies: {}, headers: { authorization: `Bearer ${token()}` } });
    expect(next).toHaveBeenCalledWith();
  });
});
