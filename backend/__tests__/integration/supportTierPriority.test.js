'use strict';

// Priority support, priority sorting, plan expiries and agent tier visibility
// against a real MongoDB (Phase 3, T13).

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
jest.mock('../../services/supportNotification.service', () => new Proxy({}, { get: () => jest.fn().mockResolvedValue(null) }));
jest.mock('../../utils/supportAttachments', () => ({ destroySupportAttachments: jest.fn().mockResolvedValue() }));
jest.mock('../../config', () => {
  const actual = jest.requireActual('../../config');
  return { ...actual, appConfig: { ...actual.appConfig, support: { ...actual.appConfig.support, ticketsEnabled: true, maxOpenTicketsPerUser: 100 } } };
});

const mongoose = require('mongoose');
const User = require('../../models/Users');
const SupportTicket = require('../../models/SupportTicket');
const SupportMessage = require('../../models/SupportMessage');
const SupportAuditLog = require('../../models/SupportAuditLog');
const svc = require('../../services/supportTicket.service');
const { serializeTicketForUser } = require('../../utils/supportSerializers');
const { SUPPORT_ROLES } = require('../../constants/support');

const DAY = 86400000;
const future = (n = 10) => new Date(Date.now() + n * DAY);
const created = [];

async function makeUser(tier, extra = {}) {
  const _id = new mongoose.Types.ObjectId();
  created.push(_id);
  const doc = {
    _id,
    name: `User ${tier}`,
    email: `${_id}@test.local`,
    role: 'user',
    ...(tier === 'free' ? {} : {
      subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future(),
      entitlements: [{ source: 'razorpay', tier, startsAt: new Date(Date.now() - DAY), expiresAt: future() }],
    }),
    ...extra,
  };
  await User.collection.insertOne(doc);
  return doc;
}

async function open(user, body) {
  const { ticket } = await svc.createTicket({
    user: { _id: user._id, email: user.email, name: user.name },
    body: { subject: 'Help please', description: 'Something is not working as expected here.', category: 'technical_issue', ...body },
  });
  return ticket;
}

const staff = { _id: new mongoose.Types.ObjectId(), role: 'admin', supportRole: SUPPORT_ROLES?.ADMIN || 'support_admin' };

const cleanup = async () => {
  const tickets = await SupportTicket.find({ user: { $in: created } }).select('_id').lean();
  const ids = tickets.map((t) => t._id);
  await Promise.all([
    SupportTicket.deleteMany({ user: { $in: created } }),
    SupportMessage.deleteMany({ ticket: { $in: ids } }),
    SupportAuditLog.deleteMany({ ticket: { $in: ids } }),
    User.collection.deleteMany({ _id: { $in: created } }),
  ]);
};

beforeAll(async () => {
  await mongoose.connect(process.env.TEST_MONGO_URI || process.env.MONGO_URI);
  await SupportTicket.syncIndexes();
});
beforeEach(cleanup);
afterAll(async () => {
  await cleanup();
  await mongoose.disconnect();
});

describe('Elite priority support', () => {
  test.each([['low'], ['normal'], [undefined], ['urgent'], ['nonsense']])('Elite with priority=%s → high', async (priority) => {
    const elite = await makeUser('elite');
    const ticket = await open(elite, { priority });
    expect(ticket.priority).toBe('high');
    expect(ticket.customerTier).toBe('elite');
    expect(ticket.priorityReason).toBe('priority_support');
  });

  test('Elite choosing high keeps it (reason: user_selected); urgent is never granted', async () => {
    const elite = await makeUser('elite');
    expect((await open(elite, { priority: 'high' })).priorityReason).toBe('user_selected');
    expect((await open(elite, { priority: 'urgent' })).priority).toBe('high');
  });

  test.each([['free'], ['starter'], ['pro']])('%s keeps today\'s behaviour', async (tier) => {
    const user = await makeUser(tier);
    expect((await open(user, { priority: 'low' })).priority).toBe('low');
    expect((await open(user, { priority: 'normal' })).priority).toBe('normal');
    expect((await open(user, {})).priority).toBe('normal');
    expect((await open(user, { priority: 'urgent' })).priority).toBe('normal');
    expect((await open(user, { priority: 'low', category: 'payments' })).priority).toBe('high');
  });

  test('the tier comes from the database, not the request', async () => {
    const pro = await makeUser('pro');
    const spoofed = await svc.createTicket({
      // A caller-supplied user object claiming Elite is ignored: the stored
      // account decides.
      user: { _id: pro._id, email: pro.email, entitlements: [{ source: 'razorpay', tier: 'elite', startsAt: new Date(0), expiresAt: future() }] },
      body: { subject: 'Help please', description: 'Something is not working as expected here.', category: 'technical_issue', priority: 'low', tier: 'elite', prioritySupport: true, customerTier: 'elite', priorityReason: 'priority_support' },
    });
    expect(spoofed.ticket.priority).toBe('low');
    expect(spoofed.ticket.customerTier).toBe('pro');
    expect(spoofed.ticket.priorityReason).toBe('user_selected');
  });

  test('a downgraded former Elite gets normal rules on new tickets; old tickets keep their priority', async () => {
    const user = await makeUser('elite');
    const old = await open(user, { priority: 'low' });
    await User.collection.updateOne({ _id: user._id }, { $set: { entitlements: [{ source: 'razorpay', tier: 'starter', startsAt: new Date(Date.now() - DAY), expiresAt: future() }] } });
    const next = await open(user, { priority: 'low' });
    expect(next.priority).toBe('low');
    expect((await SupportTicket.findById(old._id).lean()).priority).toBe('high');
  });
});

describe('priority sorting', () => {
  async function seedMixed() {
    const user = await makeUser('free');
    const base = Date.now();
    const rows = [
      ['low', 5], ['urgent', 4], ['normal', 3], ['high', 2], ['normal', 1], ['high', 0],
    ].map(([priority, ageMin], i) => ({
      ticketCode: `EC-T13${String(i).padStart(4, '0')}`,
      user: user._id, userEmail: user.email, userName: user.name,
      subject: `Ticket ${priority} ${i}`, category: 'technical_issue', priority, status: 'open', channel: 'portal',
      lastActivityAt: new Date(base - ageMin * 60000), createdAt: new Date(base - ageMin * 60000),
    }));
    await SupportTicket.collection.insertMany(rows);
    return user;
  }

  test('desc (default): urgent → high → normal → low, ties by most recent activity', async () => {
    const user = await seedMixed();
    const { items } = await svc.listStaffTickets({ sort: 'priority', email: user.email }, staff);
    expect(items.map((t) => t.priority)).toEqual(['urgent', 'high', 'high', 'normal', 'normal', 'low']);
    // Ties: the high ticket with the newer lastActivityAt comes first.
    expect(new Date(items[1].lastActivityAt).getTime()).toBeGreaterThan(new Date(items[2].lastActivityAt).getTime());
    expect(items[0]).not.toHaveProperty('_priorityRank');
  });

  test('asc: low → normal → high → urgent', async () => {
    const user = await seedMixed();
    const { items } = await svc.listStaffTickets({ sort: 'priority', order: 'asc', email: user.email }, staff);
    expect(items.map((t) => t.priority)).toEqual(['low', 'normal', 'normal', 'high', 'high', 'urgent']);
  });

  test('pagination and filters apply to the ranked order', async () => {
    const user = await seedMixed();
    const page1 = await svc.listStaffTickets({ sort: 'priority', email: user.email, limit: 2, page: 1 }, staff);
    const page2 = await svc.listStaffTickets({ sort: 'priority', email: user.email, limit: 2, page: 2 }, staff);
    expect(page1.items.map((t) => t.priority)).toEqual(['urgent', 'high']);
    expect(page2.items.map((t) => t.priority)).toEqual(['high', 'normal']);
    expect(page1.pagination.total).toBe(6);
    const highOnly = await svc.listStaffTickets({ sort: 'priority', priority: 'high', email: user.email }, staff);
    expect(highOnly.items).toHaveLength(2);
  });

  test('other sorts are unchanged', async () => {
    const user = await seedMixed();
    const { items } = await svc.listStaffTickets({ sort: 'oldest', email: user.email }, staff);
    expect(items[0].priority).toBe('low');
  });
});

describe('agent tier visibility', () => {
  test('staff list and detail show the customer tier; one user query per page', async () => {
    const elite = await makeUser('elite');
    const pro = await makeUser('pro');
    const free = await makeUser('free');
    await open(elite, {});
    await open(pro, {});
    const freeTicket = await open(free, {});

    const findSpy = jest.spyOn(User, 'find');
    const { items } = await svc.listStaffTickets({ queue: 'all', limit: 50 }, staff);
    expect(findSpy).toHaveBeenCalledTimes(1);
    findSpy.mockRestore();

    const byUser = Object.fromEntries(items.filter((t) => created.map(String).includes(t.user.id)).map((t) => [t.user.id, t.customer]));
    expect(byUser[String(elite._id)]).toEqual({ tier: 'elite', tierLabel: 'Elite', prioritySupport: true });
    expect(byUser[String(pro._id)]).toEqual({ tier: 'pro', tierLabel: 'Pro', prioritySupport: false });
    expect(byUser[String(free._id)]).toEqual({ tier: 'free', tierLabel: 'Free', prioritySupport: false });

    const detail = await svc.getStaffTicket(freeTicket._id);
    expect(detail.customer).toEqual(expect.objectContaining({ tier: 'free' }));
    // Only tier facts — no payment or subscription internals on the ticket.
    expect(Object.keys(detail.customer).sort()).toEqual(['prioritySupport', 'tier', 'tierLabel']);
  });

  test('a deleted account falls back to the tier recorded on the ticket', async () => {
    const elite = await makeUser('elite');
    const ticket = await open(elite, {});
    await User.collection.deleteOne({ _id: elite._id });
    const detail = await svc.getStaffTicket(ticket._id);
    expect(detail.customer).toEqual({ tier: 'elite', tierLabel: 'Elite', prioritySupport: null });
  });

  test('customer-facing serialisation does not include agent tier metadata', async () => {
    const elite = await makeUser('elite');
    const ticket = await open(elite, {});
    const forUser = serializeTicketForUser(ticket.toObject ? ticket.toObject() : ticket);
    expect(forUser).not.toHaveProperty('customer');
    expect(forUser).not.toHaveProperty('customerTier');
    expect(forUser).not.toHaveProperty('priorityReason');
  });
});

describe('user-context plan expiries', () => {
  async function contextFor(user) {
    const ticket = await open(user, {});
    return svc.getUserContext(ticket._id, staff);
  }

  test('Google Play subscriber: premium, provider and expiry are correct', async () => {
    const exp = future(20);
    const user = await makeUser('free', { playEntitlementExpiry: exp, entitlements: [{ source: 'google_play', tier: 'pro', startsAt: new Date(Date.now() - DAY), expiresAt: exp }] });
    const { plan } = await contextFor(user);
    expect(plan).toEqual(expect.objectContaining({ premium: true, provider: 'google_play', effectiveStatus: 'active', tier: 'pro', tierLabel: 'Pro' }));
    expect(new Date(plan.expiresAt).getTime()).toBe(exp.getTime());
    expect(plan.expiries).toEqual({ web: null, googlePlay: exp.toISOString(), appStore: null });
  });

  test('App Store subscriber', async () => {
    const exp = future(7);
    const user = await makeUser('free', { appStoreEntitlementExpiry: exp, entitlements: [{ source: 'app_store', tier: 'elite', startsAt: new Date(Date.now() - DAY), expiresAt: exp }] });
    const { plan } = await contextFor(user);
    expect(plan).toEqual(expect.objectContaining({ premium: true, provider: 'app_store', tier: 'elite', prioritySupport: true }));
    expect(plan.expiries.appStore).toBe(exp.toISOString());
  });

  test('web (Razorpay) subscriber is unchanged', async () => {
    const user = await makeUser('starter');
    const { plan } = await contextFor(user);
    expect(plan).toEqual(expect.objectContaining({ plan: 'monthly', status: 'active', premium: true, provider: 'razorpay', tier: 'starter' }));
    expect(plan.expiries).toEqual({ web: new Date(user.subscriptionExpiry).toISOString(), googlePlay: null, appStore: null });
  });

  test('no subscription: nulls, free', async () => {
    const user = await makeUser('free');
    const { plan } = await contextFor(user);
    expect(plan).toEqual(expect.objectContaining({ premium: false, expiresAt: null, tier: 'free' }));
    expect(plan.expiries).toEqual({ web: null, googlePlay: null, appStore: null });
  });
});
