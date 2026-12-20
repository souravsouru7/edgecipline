'use strict';

// GET /api/search/trades through the HTTP stack (no database): auth,
// validation and the timeout message.

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
  stream: { write: jest.fn() },
}));

jest.mock('../../middleware/rateLimiter', () => {
  const pass = (_r, _s, n) => n();
  return { globalRateLimiter: pass, tradeSearchRateLimiter: pass };
});

jest.mock('../../config/redis', () => ({
  connectRedis: jest.fn(),
  isRedisReady: jest.fn(() => false),
  client: { get: jest.fn().mockResolvedValue(null), set: jest.fn().mockResolvedValue('OK'), del: jest.fn().mockResolvedValue(1) },
}));

jest.mock('../../models/Users', () => ({ findOne: jest.fn(), findById: jest.fn(), create: jest.fn() }));
jest.mock('../../services/tradeSearch.service', () => ({ searchTrades: jest.fn() }));

const request = require('supertest');
const express = require('express');
const jwt = require('jsonwebtoken');
const User = require('../../models/Users');
const { searchTrades } = require('../../services/tradeSearch.service');
const { appConfig } = require('../../config');
const { sanitizeInput } = require('../../middleware/sanitizeInput');
const { errorHandler } = require('../../middleware/errorHandler');

const app = express();
app.use(express.json());
app.use(sanitizeInput);
app.use('/api/search', require('../../routes/searchRoutes'));
app.use(errorHandler);

const USER_ID = '507f1f77bcf86cd799439011';
const authUser = {
  _id: USER_ID, role: 'user', tokenVersion: 0, subscriptionStatus: 'active',
  termsAcceptance: { acceptedTerms: true, acceptedPrivacy: true, termsVersion: 'v1.0' },
};
const token = () => jwt.sign({ id: USER_ID, role: 'user', tokenVersion: 0 }, appConfig.jwt.secret, { expiresIn: '1h' });
const get = (qs) => request(app).get(`/api/search/trades${qs}`).set('Authorization', `Bearer ${token()}`);

beforeEach(() => {
  jest.clearAllMocks();
  const query = { select: jest.fn(), lean: jest.fn().mockResolvedValue(authUser) };
  query.select.mockReturnValue(query);
  User.findById.mockReturnValue(query);
  searchTrades.mockResolvedValue({ items: [], hasMore: false });
});

test('needs a signed-in user', async () => {
  const res = await request(app).get('/api/search/trades?q=eur');
  expect(res.status).toBe(401);
  expect(searchTrades).not.toHaveBeenCalled();
});

test('searches the signed-in user only, with defaults', async () => {
  const res = await get('?q=%20eur%20');
  expect(res.status).toBe(200);
  expect(res.body.data).toEqual({ items: [], hasMore: false });
  expect(String(searchTrades.mock.calls[0][0])).toBe(USER_ID);
  expect(searchTrades.mock.calls[0][1]).toEqual({ q: 'eur', market: 'Forex', limit: 5 });
});

test.each([
  ['missing q', ''],
  ['one letter', '?q=e'],
  ['only spaces', '?q=%20%20%20'],
  ['65 characters', `?q=${'a'.repeat(65)}`],
  ['unknown market', '?q=eur&market=Crypto'],
  ['limit too high', '?q=eur&limit=50'],
])('rejects %s with 400', async (_name, qs) => {
  const res = await get(qs);
  expect(res.status).toBe(400);
  expect(searchTrades).not.toHaveBeenCalled();
});

test('a slow search returns a clear 503, not a crash', async () => {
  searchTrades.mockRejectedValue(Object.assign(new Error('operation exceeded time limit'), { code: 50 }));
  const res = await get('?q=eur&market=Indian_Market');
  expect(res.status).toBe(503);
  expect(res.body.errorCode).toBe('SEARCH_TIMEOUT');
});
