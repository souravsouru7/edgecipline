'use strict';

const { FOUNDING_MEMBER } = require('../../config/entitlements');
const { addMonthsUtc, foundingMemberPayload, lockedPriceFor, priceLockActive } = require('../../utils/foundingMember');

const NOW = new Date('2026-11-30T10:00:00Z');
const founder = (lockedUntil, lockedPrices = { starter: 349, pro: 699, elite: 999 }) => ({
  foundingMember: { seat: 37, since: new Date('2026-11-30T00:00:00Z'), lockedUntil, lockedPrices, source: 'razorpay' },
});

test('rule lives in the entitlements config', () => {
  expect(FOUNDING_MEMBER).toMatchObject({ seats: 200, priceLockMonths: 6 });
  expect(FOUNDING_MEMBER.sources).toEqual(['razorpay', 'google_play', 'app_store']);
});

test('addMonthsUtc: 6 months, clamped at month end', () => {
  expect(addMonthsUtc(new Date('2026-11-30T10:00:00Z'), 6).toISOString()).toBe('2027-05-30T10:00:00.000Z');
  expect(addMonthsUtc(new Date('2026-08-31T00:00:00Z'), 6).toISOString()).toBe('2027-02-28T00:00:00.000Z');
});

test('locked price while the lock is active, null after it ends', () => {
  const user = founder(new Date('2027-05-30T10:00:00Z'));
  expect(lockedPriceFor(user, 'pro', NOW)).toBe(699);
  expect(lockedPriceFor(user, 'pro', new Date('2027-06-01T00:00:00Z'))).toBeNull();
  expect(priceLockActive(user, NOW)).toBe(true);
});

test('not a founder / unknown tier / bad price -> null', () => {
  expect(lockedPriceFor({}, 'pro', NOW)).toBeNull();
  expect(lockedPriceFor(null, 'pro', NOW)).toBeNull();
  expect(lockedPriceFor(founder(new Date('2027-05-30'), { pro: 0 }), 'pro', NOW)).toBeNull();
  expect(lockedPriceFor(founder(new Date('2027-05-30')), 'platinum', NOW)).toBeNull();
});

test('status payload', () => {
  expect(foundingMemberPayload({}, NOW)).toBeNull();
  expect(foundingMemberPayload(founder(new Date('2027-05-30T10:00:00Z')), NOW)).toEqual({
    seat: 37,
    since: '2026-11-30T00:00:00.000Z',
    lockedUntil: '2027-05-30T10:00:00.000Z',
    priceLocked: true,
  });
  expect(foundingMemberPayload(founder(new Date('2026-01-01')), NOW).priceLocked).toBe(false);
});

describe('quoteCheckout honours the lock', () => {
  const { quoteCheckout, publicQuote } = require('../../services/promotionQuote.service');
  const plan = { planType: 'pro_monthly', amount: 899, tier: 'pro', orderable: true };

  test('founder pays the locked price when today\'s price is higher', async () => {
    const q = await quoteCheckout({ user: founder(new Date('2027-05-30')), plan, now: NOW });
    expect(q).toMatchObject({ listAmount: 699, payableAmount: 699, payablePaise: 69900, foundingPrice: true });
    expect(publicQuote(q).foundingPrice).toBe(true);
  });

  test('lock ended, or locked price not lower -> today\'s price', async () => {
    const ended = await quoteCheckout({ user: founder(new Date('2026-01-01')), plan, now: NOW });
    expect(ended).toMatchObject({ payableAmount: 899, foundingPrice: false });
    const same = await quoteCheckout({ user: founder(new Date('2027-05-30')), plan: { ...plan, amount: 699 }, now: NOW });
    expect(same).toMatchObject({ payableAmount: 699, foundingPrice: false });
    const cheaper = await quoteCheckout({ user: founder(new Date('2027-05-30')), plan: { ...plan, amount: 599 }, now: NOW });
    expect(cheaper.payableAmount).toBe(599);
  });

  test('non-founder pays the catalogue price', async () => {
    const q = await quoteCheckout({ user: { _id: 'u' }, plan, now: NOW });
    expect(q).toMatchObject({ payableAmount: 899, foundingPrice: false });
  });
});
