'use strict';

// Upgrade prompt rules (Strategy PDF Section 5 #3): which trades earn a
// prompt, and which tier the AI Coach limit points to.

const { coachUpgradeFor, isRevenge, pickLeakScanPrompt, pickPrompt, shouldPrompt } = require('../../services/upgradePromptService');

const DAY = 86400000;
const future = new Date(Date.now() + 10 * DAY);
const past = new Date(Date.now() - DAY);
const user = (tier) => (tier === 'free' ? {} : {
  subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future,
  entitlements: [{ source: 'razorpay', tier, startsAt: past, expiresAt: future }],
});
const t = (profit, extra = {}) => ({ profit, emotionalTags: [], mistakeTag: '', ...extra });

describe('pickPrompt', () => {
  test('revenge loss: "This cost ₹2,300. Pro shows how to stop it."', () => {
    const p = pickPrompt({ trades: [t(-2300, { emotionalTags: ['Revenge'] })], currency: '₹' });
    expect(p).toMatchObject({ kind: 'revenge', amount: 2300, upgradeTier: 'pro', title: 'This cost ₹2,300.', text: 'Pro shows how to stop it.', cta: 'See Pro' });
  });

  test('revenge found in the mistake tag too, any case', () => {
    expect(isRevenge(t(-1, { mistakeTag: 'Revenge entry' }))).toBe(true);
    expect(isRevenge(t(-1, { emotionalTags: ['revenge'] }))).toBe(true);
    expect(isRevenge(t(-1, { emotionalTags: ['FOMO'] }))).toBe(false);
  });

  test('a winning revenge trade earns nothing', () => {
    expect(pickPrompt({ trades: [t(500, { emotionalTags: ['Revenge'] })] })).toBeNull();
  });

  test('big loss: at least 2x the usual loss', () => {
    const history = [-100, -120, -80, -100, -100]; // avg 100
    const p = pickPrompt({ trades: [t(-300)], recentLosses: history, currency: '$' });
    expect(p).toMatchObject({ kind: 'big_loss', amount: 300, multiple: 3, title: 'Big loss: $300 — about 3× your usual loss.' });
    expect(pickPrompt({ trades: [t(-150)], recentLosses: history })).toBeNull();
  });

  test('big loss needs at least 5 past losses', () => {
    expect(pickPrompt({ trades: [t(-1000)], recentLosses: [-10, -10, -10, -10] })).toBeNull();
  });

  test('revenge wins over big loss; batch uses the worst loss', () => {
    const history = [-100, -100, -100, -100, -100];
    const revenge = pickPrompt({ trades: [t(-900), t(-200, { emotionalTags: ['Revenge'] })], recentLosses: history });
    expect(revenge.kind).toBe('revenge');
    expect(revenge.amount).toBe(200);
    const big = pickPrompt({ trades: [t(-250), t(-600), t(50)], recentLosses: history });
    expect(big).toMatchObject({ kind: 'big_loss', amount: 600 });
  });

  test('no losses, no prompt', () => {
    expect(pickPrompt({ trades: [t(100), t(0)] })).toBeNull();
    expect(pickPrompt({ trades: [] })).toBeNull();
  });
});

describe('pickLeakScanPrompt', () => {
  const scan = (extra = {}) => ({ marketType: 'Indian_Market', currency: 'INR', result: { totalCost: 8400 }, ...extra });

  test('uses their own scan total for the same market', () => {
    expect(pickLeakScanPrompt({ scan: scan(), market: 'Indian_Market', upgradeTier: 'pro' })).toEqual({
      kind: 'leak_scan',
      upgradeTier: 'pro',
      amount: 8400,
      currency: '₹',
      title: 'Your Leak Scan found ₹8,400 in leaks.',
      text: "Pro's Tilt Guard warns you before the next one.",
      cta: 'See Pro',
    });
  });

  test('$ scans say $', () => {
    const p = pickLeakScanPrompt({ scan: scan({ marketType: 'Forex', currency: 'USD', result: { totalCost: 120.4 } }), market: 'Forex' });
    expect(p.title).toBe('Your Leak Scan found $120 in leaks.');
  });

  test('no scan, other market or nothing found: no prompt', () => {
    expect(pickLeakScanPrompt({ scan: null, market: 'Indian_Market' })).toBeNull();
    expect(pickLeakScanPrompt({ scan: scan(), market: 'Forex' })).toBeNull();
    expect(pickLeakScanPrompt({ scan: scan({ result: { totalCost: 0 } }), market: 'Indian_Market' })).toBeNull();
    expect(pickLeakScanPrompt({ scan: scan({ result: {} }), market: 'Indian_Market' })).toBeNull();
  });
});

describe('who sees prompts', () => {
  test('Free and Starter yes; Pro and Elite no', () => {
    expect(shouldPrompt(user('free'))).toBe(true);
    expect(shouldPrompt(user('starter'))).toBe(true);
    expect(shouldPrompt(user('pro'))).toBe(false);
    expect(shouldPrompt(user('elite'))).toBe(false);
  });
});

describe('coachUpgradeFor', () => {
  test('points to the next tier with a bigger AI Coach allowance', () => {
    expect(coachUpgradeFor(user('free'))).toEqual({ tier: 'starter', tierLabel: 'Starter', daily: 10, monthly: 100 });
    expect(coachUpgradeFor(user('starter'))).toEqual({ tier: 'pro', tierLabel: 'Pro', daily: 40, monthly: 200 });
    expect(coachUpgradeFor(user('pro'))).toEqual({ tier: 'elite', tierLabel: 'Elite', daily: 80, monthly: 300 });
    expect(coachUpgradeFor(user('elite'))).toBeNull();
  });
});
