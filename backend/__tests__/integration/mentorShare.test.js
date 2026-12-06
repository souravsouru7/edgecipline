'use strict';

// Mentor Share against real Mongo: token handling, limits, the public view's
// whitelist, and every way a link stops working.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));

const mongoose = require('mongoose');
const User = require('../../models/Users');
const Trade = require('../../models/Trade');
const IndianTrade = require('../../models/IndianTrade');
const MentorShare = require('../../models/MentorShare');
const share = require('../../services/mentorShareService');

const DAY = 86400000;
const future = () => new Date(Date.now() + 60 * DAY);
const created = [];

async function makeUser(tier, extra = {}) {
  const _id = new mongoose.Types.ObjectId();
  created.push(_id);
  await User.collection.insertOne({
    _id, name: 'Sourav Kumar', email: `${_id}@mentor.local`, role: 'user', createdAt: new Date(), accountStatus: 'active',
    ...(tier === 'free' ? {} : {
      subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future(),
      entitlements: [{ source: 'razorpay', tier, startsAt: new Date(Date.now() - DAY), expiresAt: future() }],
    }),
    ...extra,
  });
  return User.findById(_id).lean();
}

async function seedTrades(user) {
  const d = (n) => new Date(Date.now() - n * DAY);
  await Trade.collection.insertMany([
    { user: user._id, marketType: 'Forex', status: 'completed', deletedAt: null, pair: 'EURUSD', type: 'BUY', entryPrice: 1.1, exitPrice: 1.105, stopLoss: 1.095, takeProfit: 1.11, lotSize: 1, profit: 50, emotionalTags: ['Calm'], notes: 'secret plan note', screenshot: 'https://img/x.png', tradeDate: d(2), effectiveTradeDate: d(2), createdAt: d(2) },
    { user: user._id, marketType: 'Forex', status: 'completed', deletedAt: null, pair: 'GBPUSD', type: 'SELL', profit: -80, emotionalTags: ['Revenge'], mistakeTag: 'Moved stop loss', tradeDate: d(1), effectiveTradeDate: d(1), createdAt: d(1) },
  ]);
  await IndianTrade.collection.insertOne({ user: user._id, deletedAt: null, pair: 'NIFTY', profit: 300, tradeDate: d(1), effectiveTradeDate: d(1), createdAt: d(1) });
}

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
  await MentorShare.syncIndexes();
});
afterAll(async () => {
  await Promise.all([
    User.collection.deleteMany({ _id: { $in: created } }),
    Trade.collection.deleteMany({ user: { $in: created } }),
    IndianTrade.collection.deleteMany({ user: { $in: created } }),
    MentorShare.deleteMany({ user: { $in: created } }),
  ]);
  await mongoose.disconnect();
});

test('create: link shown once, only the hash stored, list never shows the token', async () => {
  const user = await makeUser('elite');
  const link = await share.createLink(user, { mentorName: 'Rahul', markets: ['Forex'] });
  expect(link.token.length).toBeGreaterThanOrEqual(32);
  expect(link.path).toBe(`/mentor?t=${link.token}`);
  expect(link).toMatchObject({ mentorName: 'Rahul', includeNotes: false, status: 'active', tokenHint: link.token.slice(-4) });
  const row = await MentorShare.findById(link.id).lean();
  expect(row.tokenHash).toBe(share.hashToken(link.token));
  expect(JSON.stringify(row)).not.toContain(link.token);
  const list = await share.listLinks(user);
  expect(JSON.stringify(list)).not.toContain(link.token);
  expect(list.links[0]).not.toHaveProperty('token');
  // 30 days by default
  expect(Math.round((new Date(link.expiresAt) - Date.now()) / DAY)).toBe(30);
});

test('limits and input checks', async () => {
  const user = await makeUser('elite');
  for (let i = 0; i < 3; i += 1) await share.createLink(user, { mentorName: `M${i}`, markets: ['Forex'], days: 7 });
  await expect(share.createLink(user, { mentorName: 'M4', markets: ['Forex'] })).rejects.toMatchObject({ statusCode: 422, errorCode: 'MAX_MENTOR_LINKS' });
  const other = await makeUser('elite');
  await expect(share.createLink(other, { mentorName: '', markets: ['Forex'] })).rejects.toMatchObject({ statusCode: 400 });
  await expect(share.createLink(other, { mentorName: 'A', markets: ['Crypto'] })).rejects.toMatchObject({ statusCode: 400 });
  await expect(share.createLink(other, { mentorName: 'A', markets: ['Forex'], days: 365 })).rejects.toMatchObject({ statusCode: 400 });
});

test('below Elite cannot create', async () => {
  const pro = await makeUser('pro');
  await expect(share.createLink(pro, { mentorName: 'R', markets: ['Forex'] })).rejects.toMatchObject({ statusCode: 403 });
});

test('public view: whitelist only, chosen markets only, notes off, view counted', async () => {
  const user = await makeUser('elite');
  await seedTrades(user);
  const link = await share.createLink(user, { mentorName: 'Rahul', markets: ['Forex'] });
  const view = await share.viewByToken(link.token);
  expect(view).toMatchObject({ traderName: 'Sourav', mentorName: 'Rahul', includeNotes: false });
  expect(view.markets.map((m) => m.market)).toEqual(['Forex']);
  const fx = view.markets[0];
  expect(fx.summary.trades).toBe(2);
  expect(fx.trades).toHaveLength(2);
  expect(fx.trades[0]).toMatchObject({ instrument: 'GBPUSD', side: 'Short', pnl: -80, mistake: 'Moved stop loss' });
  expect(fx.emotionLeaks.length).toBeGreaterThan(0);
  const text = JSON.stringify(view);
  expect(text).not.toContain('@mentor.local');
  expect(text).not.toContain(String(user._id));
  expect(text).not.toContain('secret plan note');
  expect(text).not.toContain('img/x.png');
  expect(text).not.toMatch(/"_id"|"user"/);
  const row = await MentorShare.findById(link.id).lean();
  expect(row.viewCount).toBe(1);
  expect(row.lastViewedAt).toBeTruthy();
});

test('notes only when the owner turned them on; both markets when chosen', async () => {
  const user = await makeUser('elite');
  await seedTrades(user);
  const link = await share.createLink(user, { mentorName: 'Rahul', markets: ['Forex', 'Indian_Market'], includeNotes: true });
  const view = await share.viewByToken(link.token);
  expect(view.markets.map((m) => m.market)).toEqual(['Forex', 'Indian_Market']);
  expect(JSON.stringify(view)).toContain('secret plan note');
});

test('wrong, expired, revoked and downgraded links all give the same 404', async () => {
  const user = await makeUser('elite');
  const expect404 = (p) => expect(p).rejects.toMatchObject({ statusCode: 404, errorCode: 'LINK_NOT_AVAILABLE' });
  await expect404(share.viewByToken('x'.repeat(32)));
  await expect404(share.viewByToken(''));
  const a = await share.createLink(user, { mentorName: 'A', markets: ['Forex'], days: 7 });
  await expect404(share.viewByToken(a.token, { now: new Date(Date.now() + 8 * DAY) }));
  const b = await share.createLink(user, { mentorName: 'B', markets: ['Forex'] });
  await share.revokeLink(user, b.id);
  await expect404(share.viewByToken(b.token));
  const c = await share.createLink(user, { mentorName: 'C', markets: ['Forex'] });
  await User.updateOne({ _id: user._id }, { $set: { 'entitlements.0.tier': 'pro' } });
  await expect404(share.viewByToken(c.token));
});

test('revoke: owner only', async () => {
  const owner = await makeUser('elite');
  const link = await share.createLink(owner, { mentorName: 'R', markets: ['Forex'] });
  const stranger = await makeUser('elite');
  await expect(share.revokeLink(stranger, link.id)).rejects.toMatchObject({ statusCode: 404 });
  expect((await share.revokeLink(owner, link.id)).status).toBe('revoked');
  await expect(share.revokeLink(owner, 'not-an-id')).rejects.toMatchObject({ statusCode: 404 });
});

test('route: public view is rate limited and never cached', () => {
  const router = require('../../routes/mentorShareRoutes');
  const view = router.stack.find((l) => l.route?.path === '/view' && l.route.methods.get);
  expect(view.route.stack).toHaveLength(2); // limiter + handler, no protect
  const owner = router.stack.find((l) => l.route?.path === '/' && l.route.methods.post);
  expect(owner.route.stack.length).toBeGreaterThanOrEqual(3); // protect + limiter + handler
  const headers = {};
  const res = { setHeader: (k, v) => { headers[k] = v; }, json: () => {} };
  const { viewShared } = require('../../controllers/mentorShareController');
  return new Promise((resolve) => {
    viewShared({ query: { t: 'nope' } }, res, () => {
      expect(headers['Cache-Control']).toMatch(/no-store/);
      expect(headers['X-Robots-Tag']).toMatch(/noindex/);
      expect(headers['Referrer-Policy']).toBe('no-referrer');
      resolve();
    });
  });
});

test('trade rows never carry ids or images', () => {
  const row = share.tradeRow({ _id: 'x', user: 'y', pair: 'EURUSD', profit: 5, screenshot: 'u', tradeImages: [1], notes: 'n', tradeDate: new Date() }, false);
  expect(Object.keys(row)).not.toEqual(expect.arrayContaining(['_id']));
  expect(row).not.toHaveProperty('user');
  expect(row).not.toHaveProperty('screenshot');
  expect(row).not.toHaveProperty('notes');
});
