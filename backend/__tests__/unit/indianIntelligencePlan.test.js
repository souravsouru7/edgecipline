'use strict';

// Indian My edge lists follow the plan: Free/Starter see the top 3.

const { shapeForPlan } = require('../../controllers/indianIntelligenceController');

const DAY = 86400000;
const future = () => new Date(Date.now() + 10 * DAY);
const tierUser = (tier) => ({
  subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future(),
  entitlements: [{ source: 'razorpay', tier, startsAt: new Date(Date.now() - DAY), expiresAt: future() }],
});
const freeUser = () => ({ subscriptionStatus: 'inactive', entitlements: [] });

const insight = (id) => ({ id, title: id, priority: 1 });
const summary = () => ({
  strengths: ['s1', 's2', 's3', 's4'].map(insight),
  leaks: ['l1', 'l2', 'l3', 'l4'].map(insight),
  guardrails: ['l1', 'l2', 'l3'].map((id) => ({ id: `guardrail:${id}`, sourceInsightId: id })),
  doNow: insight('l1'),
});

describe('Indian intelligence by plan', () => {
  it.each([['starter', tierUser('starter')], ['free', freeUser()]])('%s sees the top 3 strengths and leaks', (_name, user) => {
    const out = shapeForPlan(user, summary());
    expect(out.strengths.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
    expect(out.leaks.map((l) => l.id)).toEqual(['l1', 'l2', 'l3']);
    expect(out.guardrails).toHaveLength(3);
    expect(out.doNow.id).toBe('l1');
    expect(out.tierLimits).toEqual(expect.objectContaining({ level: 'basic', upgradeTier: 'pro', hiddenCount: 2 }));
  });

  it.each(['pro', 'elite'])('%s sees the full list', (tier) => {
    const input = summary();
    expect(shapeForPlan(tierUser(tier), input)).toBe(input);
  });
});
