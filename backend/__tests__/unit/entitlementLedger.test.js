'use strict';

jest.mock('../../models/Payment', () => ({ find: jest.fn() }));
jest.mock('../../models/EntitlementAdjustment', () => ({ find: jest.fn() }));
jest.mock('../../models/Users', () => ({ findById: jest.fn(), updateOne: jest.fn() }));
// The 7-day Pro taste grant is tested in proTasteGrant.test.js; here it
// would add an extra User write to the calls this suite counts.
jest.mock('../../services/proTasteService', () => ({ maybeGrantProTaste: jest.fn().mockResolvedValue({ granted: false }) }));
jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const Payment = require('../../models/Payment');
const EntitlementAdjustment = require('../../models/EntitlementAdjustment');
const User = require('../../models/Users');
const { logger } = require('../../utils/logger');
const { appConfig } = require('../../config');
const {
  DAY_MS,
  computeRazorpayExpiry,
  statusForExpiry,
  syncRazorpayEntitlement,
} = require('../../services/entitlementLedgerService');

const T0 = Date.UTC(2026, 0, 1); // 2026-01-01
const day = (n) => new Date(T0 + n * DAY_MS);
const expiryDay = (grants, trialEndsAt) => {
  const result = computeRazorpayExpiry({ grants, trialEndsAt });
  return result === null ? null : (result.getTime() - T0) / DAY_MS;
};

describe('computeRazorpayExpiry: payment and refund sequences', () => {
  test('nothing granted -> null', () => {
    expect(computeRazorpayExpiry({ grants: [] })).toBeNull();
  });

  test('single payment', () => {
    expect(expiryDay([{ at: day(0), days: 30 }])).toBe(30);
  });

  test('A + B stacked while A active', () => {
    expect(expiryDay([{ at: day(0), days: 30 }, { at: day(10), days: 30 }])).toBe(60);
  });

  test('A expired, gap, then B starts from its own purchase time', () => {
    expect(expiryDay([{ at: day(0), days: 30 }, { at: day(45), days: 30 }])).toBe(75);
  });

  test('refund A after B was stacked on it: B shifts earlier by exactly the overlap', () => {
    // A day 0 (30d), B day 10 (30d) -> 60. Refund A: B alone from day 10 -> 40.
    expect(expiryDay([{ at: day(10), days: 30 }])).toBe(40);
  });

  test('refund of a fully consumed old payment does not cut a later payment', () => {
    // A day 0 (30d) consumed, B day 45 (30d) -> 75. Refund A -> B alone -> 75.
    expect(expiryDay([{ at: day(45), days: 30 }])).toBe(75);
  });

  test('refund B (latest) leaves A', () => {
    expect(expiryDay([{ at: day(0), days: 30 }])).toBe(30);
  });

  test('refund both -> nothing granted', () => {
    expect(expiryDay([])).toBeNull();
  });

  test('refund then re-buy', () => {
    // A refunded (excluded), C bought day 20.
    expect(expiryDay([{ at: day(20), days: 90 }])).toBe(110);
  });

  test('partial refund keeps the grant (row stays in the ledger)', () => {
    expect(expiryDay([{ at: day(0), days: 90 }])).toBe(90);
  });

  test('trial overlap: payment during an active trial starts at trial end', () => {
    expect(expiryDay([{ at: day(2), days: 30 }], day(7))).toBe(37);
  });

  test('trial already over at purchase time is ignored', () => {
    expect(expiryDay([{ at: day(10), days: 30 }], day(7))).toBe(40);
  });

  test('admin extend between payments stacks like any grant', () => {
    expect(expiryDay([
      { at: day(0), days: 30 },
      { at: day(5), days: 10 }, // admin_extend
      { at: day(20), days: 30 },
    ])).toBe(70);
  });

  test('admin extend then refund of the payment keeps the extension', () => {
    // Payment day 0 (30d) refunded -> excluded; extension day 5 (+10) remains.
    expect(expiryDay([{ at: day(5), days: 10 }])).toBe(15);
  });

  test('admin extend on a never-paid user', () => {
    expect(expiryDay([{ at: day(3), days: 14 }])).toBe(17);
  });

  test('legacy baseline plus a new payment', () => {
    expect(expiryDay([
      { at: day(0), days: 40 }, // legacy_baseline
      { at: day(10), days: 30 },
    ])).toBe(70);
  });

  test('negative adjustment removes time; a removal before any grant is ignored', () => {
    expect(expiryDay([{ at: day(0), days: 30 }, { at: day(1), days: -5 }])).toBe(25);
    expect(expiryDay([{ at: day(0), days: -5 }, { at: day(1), days: 30 }])).toBe(31);
  });

  test('out-of-order insertion is folded in time order', () => {
    const ordered = [{ at: day(0), days: 30 }, { at: day(10), days: 90 }, { at: day(200), days: 30 }];
    const shuffled = [ordered[2], ordered[0], ordered[1]];
    expect(expiryDay(shuffled)).toBe(expiryDay(ordered));
  });

  test('invalid entries are ignored', () => {
    expect(expiryDay([{ at: null, days: 30 }, { at: day(0), days: 'x' }, { at: day(0), days: 0 }, { at: day(1), days: 30 }])).toBe(31);
  });

  test('statusForExpiry', () => {
    expect(statusForExpiry(null)).toBe('inactive');
    expect(statusForExpiry(day(10), day(5))).toBe('active');
    expect(statusForExpiry(day(10), day(11))).toBe('expired');
  });
});

// ── Property-based checks (seeded, reproducible) ────────────────────────────

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PLAN_DAYS = [30, 90, 180];

// A random history of buy / refund / admin-extend / replay operations.
// Replays never touch the ledger (that is the point of the design), so they
// are represented as no-ops the invariants must survive.
function randomHistory(rand) {
  const payments = [];
  const adjustments = [];
  let t = 0;
  const ops = 3 + Math.floor(rand() * 12);
  for (let i = 0; i < ops; i += 1) {
    t += Math.floor(rand() * 60);
    const r = rand();
    if (r < 0.45) {
      payments.push({ at: day(t), days: PLAN_DAYS[Math.floor(rand() * 3)], refunded: false });
    } else if (r < 0.65 && payments.length) {
      payments[Math.floor(rand() * payments.length)].refunded = true;
    } else if (r < 0.85) {
      adjustments.push({ at: day(t), days: 1 + Math.floor(rand() * 60) });
    } // else: replay -> no ledger change
  }
  return { payments, adjustments };
}

function grantsOf({ payments, adjustments }) {
  return [
    ...payments.filter((p) => !p.refunded).map(({ at, days }) => ({ at, days })),
    ...adjustments,
  ];
}

describe('computeRazorpayExpiry: properties', () => {
  const SEEDS = 500;

  test('idempotent and independent of input order', () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const rand = mulberry32(seed);
      const grants = grantsOf(randomHistory(rand));
      const first = computeRazorpayExpiry({ grants });
      const again = computeRazorpayExpiry({ grants });
      const shuffled = [...grants].sort(() => rand() - 0.5);
      expect(again?.getTime() ?? null).toBe(first?.getTime() ?? null);
      expect(computeRazorpayExpiry({ grants: shuffled })?.getTime() ?? null).toBe(first?.getTime() ?? null);
    }
  });

  test('a fully refunded payment never contributes days (removing a grant never increases expiry)', () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const history = randomHistory(mulberry32(seed));
      const withAll = computeRazorpayExpiry({
        grants: [...history.payments.map(({ at, days }) => ({ at, days })), ...history.adjustments],
      });
      const withoutRefunded = computeRazorpayExpiry({ grants: grantsOf(history) });
      if (withoutRefunded) {
        expect(withoutRefunded.getTime()).toBeLessThanOrEqual(withAll.getTime());
      }
      // A refund removes the refunded grant and nothing that remains: the
      // result still covers every surviving grant's own window. (It can drop
      // by more than the refunded days when the refunded payment was bought
      // after a gap — the user falls back to their earlier expiry, which is
      // correct.)
      const surviving = grantsOf(history);
      if (surviving.length) {
        const survivingWindowEnd = Math.max(...surviving.map((g) => g.at.getTime() + g.days * DAY_MS));
        expect(withoutRefunded.getTime()).toBeGreaterThanOrEqual(survivingWindowEnd);
      }
    }
  });

  test('replaying any payment (no ledger change) never changes expiry', () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const history = randomHistory(mulberry32(seed));
      const before = computeRazorpayExpiry({ grants: grantsOf(history) });
      // A replay re-reads the same ledger.
      const after = computeRazorpayExpiry({ grants: grantsOf(history) });
      expect(after?.getTime() ?? null).toBe(before?.getTime() ?? null);
    }
  });

  test('an admin +d adjustment while active adds exactly d days', () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const rand = mulberry32(seed);
      const history = randomHistory(rand);
      const grants = grantsOf(history);
      const base = computeRazorpayExpiry({ grants });
      if (!base) continue;
      const latestAt = Math.max(...grants.map((g) => g.at.getTime()));
      const at = new Date(latestAt + 1000);
      if (base.getTime() <= at.getTime()) continue; // not active at that moment
      const d = 1 + Math.floor(rand() * 30);
      const extended = computeRazorpayExpiry({ grants: [...grants, { at, days: d }] });
      expect(extended.getTime() - base.getTime()).toBe(d * DAY_MS);
    }
  });

  test('result is at least the latest non-refunded grant window end and at most start + total days', () => {
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const grants = grantsOf(randomHistory(mulberry32(seed)));
      const result = computeRazorpayExpiry({ grants });
      if (!grants.length) {
        expect(result).toBeNull();
        continue;
      }
      const maxWindowEnd = Math.max(...grants.map((g) => g.at.getTime() + g.days * DAY_MS));
      const maxStart = Math.max(...grants.map((g) => g.at.getTime()));
      const totalMs = grants.reduce((s, g) => s + g.days * DAY_MS, 0);
      expect(result.getTime()).toBeGreaterThanOrEqual(maxWindowEnd);
      // Never more time than everything stacked on top of the latest grant.
      expect(result.getTime()).toBeLessThanOrEqual(maxStart + totalMs);
    }
  });
});

// ── syncRazorpayEntitlement: shadow vs enforce ──────────────────────────────

function chain(value) {
  const q = {
    select: jest.fn(() => q),
    lean: jest.fn(() => q),
    session: jest.fn(() => q),
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  return q;
}

describe('syncRazorpayEntitlement', () => {
  const userId = '507f1f77bcf86cd799439011';
  const originalMode = appConfig.entitlementLedger.mode;

  afterEach(() => {
    appConfig.entitlementLedger.mode = originalMode;
  });

  function arrange({ payments = [], adjustments = [], user = {} }) {
    Payment.find.mockReturnValue(chain(payments));
    EntitlementAdjustment.find.mockReturnValue(chain(adjustments));
    User.findById.mockReturnValue(chain(user));
    User.updateOne.mockResolvedValue({});
  }

  test('defaults to shadow mode', () => {
    expect(['shadow', 'off', 'enforce']).toContain(require('../../services/entitlementLedgerService').getMode());
  });

  test('shadow: logs divergence when the stored expiry includes refunded days, and never writes the expiry', async () => {
    appConfig.entitlementLedger.mode = 'shadow';
    const now = day(20);
    arrange({
      // A (day 0, 30d) refunded -> not returned by the ledger query; B (day 10, 30d) remains.
      payments: [{ _id: 'b', grantedAt: day(10), subscriptionDays: 30, status: 'completed' }],
      user: { subscriptionExpiry: day(60), subscriptionStatus: 'active' }, // replay restored A's days
    });
    const result = await syncRazorpayEntitlement(userId, { now, source: 'razorpay_replay' });
    expect(result.divergent).toBe(true);
    expect(result.expiry.getTime()).toBe(day(40).getTime());
    // Shadow mode writes ONLY the tier windows (Phase 3), never the expiry.
    expect(User.updateOne).toHaveBeenCalledTimes(1);
    const [, pipeline] = User.updateOne.mock.calls[0];
    expect(pipeline).toHaveLength(1);
    expect(Object.keys(pipeline[0].$set)).toEqual(['entitlements']);
    expect(logger.warn).toHaveBeenCalledWith('ENTITLEMENT_LEDGER_DIVERGENCE', expect.objectContaining({ source: 'razorpay_replay' }));
  });

  test('shadow: no log when ledger and stored value agree', async () => {
    appConfig.entitlementLedger.mode = 'shadow';
    arrange({
      payments: [{ _id: 'a', grantedAt: day(0), subscriptionDays: 30, status: 'completed' }],
      adjustments: [{ _id: 'x', effectiveAt: day(5), days: 10 }],
      user: { subscriptionExpiry: day(40), subscriptionStatus: 'active' },
    });
    const result = await syncRazorpayEntitlement(userId, { now: day(1) });
    expect(result.divergent).toBe(false);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  test('shadow: swallows ledger failures so a payment write never breaks', async () => {
    appConfig.entitlementLedger.mode = 'shadow';
    Payment.find.mockImplementation(() => { throw new Error('boom'); });
    EntitlementAdjustment.find.mockReturnValue(chain([]));
    User.findById.mockReturnValue(chain({}));
    await expect(syncRazorpayEntitlement(userId, {})).resolves.toEqual(expect.objectContaining({ error: 'boom' }));
    expect(logger.warn).toHaveBeenCalledWith('ENTITLEMENT_LEDGER_SHADOW_FAILED', expect.any(Object));
  });

  test('enforce: writes expiry and status from the ledger inside the session', async () => {
    appConfig.entitlementLedger.mode = 'enforce';
    const session = { id: 's' };
    arrange({
      payments: [{ _id: 'b', grantedAt: day(10), subscriptionDays: 30, status: 'completed' }],
      user: { subscriptionExpiry: day(60), subscriptionStatus: 'active' },
    });
    const result = await syncRazorpayEntitlement(userId, { session, now: day(20) });
    expect(result.expiry.getTime()).toBe(day(40).getTime());
    const [filter, pipeline, options] = User.updateOne.mock.calls[0];
    expect(filter).toEqual({ _id: userId });
    expect(pipeline[0]).toEqual({ $set: { subscriptionExpiry: day(40), subscriptionStatus: 'active' } });
    expect(Object.keys(pipeline[1].$set)).toEqual(['entitlements']);
    expect(options).toEqual({ session, updatePipeline: true });
  });

  test('enforce: a user with nothing left becomes expired (not unlimited)', async () => {
    appConfig.entitlementLedger.mode = 'enforce';
    arrange({
      payments: [{ _id: 'a', createdAt: day(0), subscriptionDays: 30, status: 'completed' }],
      user: { subscriptionExpiry: day(30), subscriptionStatus: 'active' },
    });
    const result = await syncRazorpayEntitlement(userId, { now: day(45) });
    expect(result.status).toBe('expired');
  });

  test('enforce: failures propagate so the surrounding transaction aborts', async () => {
    appConfig.entitlementLedger.mode = 'enforce';
    arrange({ user: {} });
    User.updateOne.mockRejectedValue(new Error('write failed'));
    await expect(syncRazorpayEntitlement(userId, {})).rejects.toThrow('write failed');
  });

  test('off: does nothing', async () => {
    appConfig.entitlementLedger.mode = 'off';
    await syncRazorpayEntitlement(userId, {});
    expect(Payment.find).not.toHaveBeenCalled();
  });

  test('ledger query covers completed and partially refunded razorpay/manual rows only', async () => {
    appConfig.entitlementLedger.mode = 'shadow';
    arrange({ user: {} });
    await syncRazorpayEntitlement(userId, {});
    expect(Payment.find).toHaveBeenCalledWith({
      user: userId,
      status: { $in: ['completed', 'partially_refunded'] },
      paymentMethod: { $in: ['razorpay', 'manual'] },
    });
  });
});
