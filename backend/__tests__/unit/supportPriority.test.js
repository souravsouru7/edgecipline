'use strict';

// Priority support floor and plan expiries (Phase 3, T13). Pure.

const { normalizeUserPriority, priorityReasonFor } = require('../../constants/support');
const { describePlan } = require('../../utils/premium');

describe('normalizeUserPriority', () => {
  test('without priority support: today\'s rules, unchanged', () => {
    expect(normalizeUserPriority('low', 'technical_issue')).toBe('low');
    expect(normalizeUserPriority('normal', 'technical_issue')).toBe('normal');
    expect(normalizeUserPriority('high', 'technical_issue')).toBe('high');
    expect(normalizeUserPriority('urgent', 'technical_issue')).toBe('normal');
    expect(normalizeUserPriority(undefined, 'technical_issue')).toBe('normal');
    expect(normalizeUserPriority({ $gt: '' }, 'technical_issue')).toBe('normal');
  });

  test('money categories stay floored at high', () => {
    expect(normalizeUserPriority('low', 'payments')).toBe('high');
  });

  test('priority support floors at high and never lowers or grants urgent', () => {
    const ps = { prioritySupport: true };
    for (const requested of ['low', 'normal', undefined, 'garbage', 'urgent']) {
      expect(normalizeUserPriority(requested, 'technical_issue', ps)).toBe('high');
    }
    expect(normalizeUserPriority('high', 'technical_issue', ps)).toBe('high');
    expect(normalizeUserPriority('low', 'payments', ps)).toBe('high');
  });

  test('the stored reason explains the outcome', () => {
    expect(priorityReasonFor('low', 'technical_issue', { prioritySupport: true })).toBe('priority_support');
    expect(priorityReasonFor('high', 'technical_issue', { prioritySupport: true })).toBe('user_selected');
    expect(priorityReasonFor('low', 'payments')).toBe('billing_category');
    expect(priorityReasonFor('low', 'technical_issue')).toBe('user_selected');
    expect(priorityReasonFor(undefined, 'technical_issue')).toBe('default');
  });
});

describe('describePlan expiries', () => {
  const DAY = 86400000;
  const inDays = (n) => new Date(Date.now() + n * DAY);

  test('web (Razorpay) only: existing keys unchanged, expiries block added', () => {
    const exp = inDays(10);
    const plan = describePlan({ subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: exp });
    expect(plan).toEqual(expect.objectContaining({ plan: 'monthly', status: 'active', premium: true, source: 'subscription', provider: 'razorpay', effectiveStatus: 'active' }));
    expect(new Date(plan.expiresAt).getTime()).toBe(exp.getTime());
    expect(plan.expiries).toEqual({ web: exp.toISOString(), googlePlay: null, appStore: null });
  });

  test('Google Play only', () => {
    const exp = inDays(20);
    const plan = describePlan({ playEntitlementExpiry: exp });
    expect(plan).toEqual(expect.objectContaining({ premium: true, provider: 'google_play', effectiveStatus: 'active' }));
    expect(plan.expiries).toEqual({ web: null, googlePlay: exp.toISOString(), appStore: null });
  });

  test('App Store only', () => {
    const exp = inDays(5);
    const plan = describePlan({ appStoreEntitlementExpiry: exp });
    expect(plan).toEqual(expect.objectContaining({ premium: true, provider: 'app_store' }));
    expect(plan.expiries.appStore).toBe(exp.toISOString());
  });

  test('missing, null and invalid values are null, never a crash', () => {
    expect(describePlan({}).expiries).toEqual({ web: null, googlePlay: null, appStore: null });
    expect(describePlan(null).expiries).toEqual({ web: null, googlePlay: null, appStore: null });
    expect(describePlan({ subscriptionExpiry: 'not-a-date', playEntitlementExpiry: null }).expiries)
      .toEqual({ web: null, googlePlay: null, appStore: null });
  });

  test('a lapsed store expiry is still reported as the stored date', () => {
    const past = inDays(-3);
    const plan = describePlan({ playEntitlementExpiry: past });
    expect(plan.premium).toBe(false);
    expect(plan.expiries.googlePlay).toBe(past.toISOString());
    expect(plan.effectiveStatus).toBe('expired');
  });
});

describe('staff list validation', () => {
  const { staffTicketSchemas } = require('../../validation/supportSchemas');
  const parse = (query) => staffTicketSchemas.list.safeParse({ body: {}, query, params: {} });
  test('order accepts asc / desc only', () => {
    expect(parse({ sort: 'priority', order: 'asc' }).success).toBe(true);
    expect(parse({ sort: 'priority', order: 'desc' }).success).toBe(true);
    expect(parse({ sort: 'priority' }).success).toBe(true);
    expect(parse({ sort: 'priority', order: 'sideways' }).success).toBe(false);
  });
});
