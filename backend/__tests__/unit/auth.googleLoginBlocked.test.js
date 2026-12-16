'use strict';

// Google sign-in must refuse an admin-blocked account before touching it.

jest.mock('../../models/Users', () => ({ findOne: jest.fn(), findOneAndUpdate: jest.fn() }));
jest.mock('../../services/tokenService', () => ({
  generateAccessToken: jest.fn().mockReturnValue('mock-access-token'),
  createRefreshToken: jest.fn().mockResolvedValue('mock-refresh-token'),
  getCookieOptions: jest.fn().mockReturnValue({ httpOnly: true }),
  getClearCookieOptions: jest.fn().mockReturnValue({ httpOnly: true }),
  REFRESH_COOKIE_NAME: 'sid',
}));
jest.mock('../../config/firebaseAdmin', () => ({ getFirebaseAdmin: jest.fn() }));
jest.mock('../../services/authCacheService', () => ({ invalidateAuthCache: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
  stream: { write: jest.fn() },
}));

const User = require('../../models/Users');
const tokenService = require('../../services/tokenService');
const { getFirebaseAdmin } = require('../../config/firebaseAdmin');
const { googleLogin } = require('../../controllers/authController');

const user = (overrides = {}) => ({
  _id: 'user-1', name: 'Trader', email: 'g@example.com', role: 'user', tokenVersion: 0,
  authProvider: 'google', termsAcceptance: { acceptedTerms: true, termsVersion: 'v1.0' }, ...overrides,
});

async function callGoogle() {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis(), cookie: jest.fn().mockReturnThis() };
  const req = { body: { idToken: 'firebase-token' }, headers: { 'user-agent': 'test' }, ip: '127.0.0.1', cookies: {} };
  try {
    await googleLogin(req, res, (err) => { throw err; });
    return { res, error: null };
  } catch (error) {
    return { res, error };
  }
}

beforeEach(() => {
  jest.clearAllMocks();
  getFirebaseAdmin.mockReturnValue({
    auth: () => ({
      verifyIdToken: jest.fn().mockResolvedValue({
        uid: 'u', email: 'g@example.com', email_verified: true, name: 'Trader',
        firebase: { sign_in_provider: 'google.com', identities: { 'google.com': ['gid'] } },
      }),
    }),
  });
});

test('blocked account → 403 ACCOUNT_BLOCKED, no write, no tokens', async () => {
  User.findOne.mockResolvedValue(user({ accountStatus: 'disabled' }));
  const { res, error } = await callGoogle();
  expect(error.statusCode).toBe(403);
  expect(error.errorCode).toBe('ACCOUNT_BLOCKED');
  expect(User.findOneAndUpdate).not.toHaveBeenCalled();
  expect(tokenService.createRefreshToken).not.toHaveBeenCalled();
  expect(res.cookie).not.toHaveBeenCalled();
});

test('active account still signs in', async () => {
  User.findOne.mockResolvedValue(user());
  User.findOneAndUpdate.mockResolvedValue(user());
  const { res, error } = await callGoogle();
  expect(error).toBeNull();
  expect(res.cookie).toHaveBeenCalled();
});

test('a block that lands mid-sign-in still stops the tokens', async () => {
  User.findOne.mockResolvedValue(user());
  User.findOneAndUpdate.mockResolvedValue(user({ accountStatus: 'disabled' }));
  const { res, error } = await callGoogle();
  expect(error.errorCode).toBe('ACCOUNT_BLOCKED');
  expect(res.cookie).not.toHaveBeenCalled();
});
