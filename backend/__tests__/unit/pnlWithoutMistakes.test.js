'use strict';

// "P&L without mistakes" (Pro hero feature, Strategy PDF Section 3):
// the arithmetic, and that tiers below Pro never receive the numbers.

const { computePnlWithoutMistakes, computePsychologyCost } = require('../../utils/psychologyCost');
const { shapePsychologyCost, shapePsychologyCostFor } = require('../../utils/tierShaping');

const t = (profit, extra = {}) => ({ profit, emotionalTags: [], mistakeTag: '', setupRules: [], ...extra });
const DAY = 86400000;

// Net −2,100: two clean winners, revenge losers, one FOMO winner, a broken rule.
const TRADES = [
  t(5000, { emotionalTags: ['Calm'] }),
  t(3000),
  t(-9000, { emotionalTags: ['Revenge'] }),
  t(-6000, { emotionalTags: ['Revenge', 'Frustrated'] }), // two causes, one trade
  t(4000, { emotionalTags: ['FOMO'] }), // a winning mistake trade
  t(-1500, { setupRules: [{ label: 'Wait for close', followed: false }, { label: 'Size 1%', followed: true }] }),
  t(2400, { mistakeTag: 'Early exit' }),
];

describe('computePnlWithoutMistakes', () => {
  const r = computePnlWithoutMistakes(TRADES);

  test('actual P&L is the sum of every trade', () => {
    expect(r.actualPnL).toBe(-2100);
    expect(r.totalTrades).toBe(7);
  });

  test('headline: the cause that cost the most — "without Revenge you would be +12,900, not -2,100"', () => {
    expect(r.insufficient).toBe(false);
    expect(r.headline).toEqual({ type: 'emotion', cause: 'Revenge', actualPnL: -2100, withoutPnL: 12900 });
    expect(r.causes[0]).toMatchObject({ name: 'Revenge', trades: 2, difference: 15000 });
  });

  test('a trade with two causes is removed once from the all-mistakes total', () => {
    // mistake trades: -9000, -6000, +4000, -1500, +2400 = -10,100
    expect(r.mistakeTrades).toBe(5);
    expect(r.withoutAllMistakesPnL).toBe(8000); // the clean trades: 5000 + 3000
    expect(r.allMistakesDifference).toBe(10100);
  });

  test('each cause counts the multi-tag trade for itself', () => {
    const frustrated = r.causes.find((c) => c.name === 'Frustrated');
    expect(frustrated).toMatchObject({ trades: 1, difference: 6000, withoutPnL: 3900 });
  });

  test('broken rules count; followed rules and positive emotions do not', () => {
    expect(r.causes.find((c) => c.name === 'Wait for close')).toMatchObject({ type: 'rule', difference: 1500 });
    expect(r.causes.find((c) => c.name === 'Size 1%')).toBeUndefined();
    expect(r.causes.find((c) => c.name === 'Calm')).toBeUndefined();
  });

  test('causes that made money are not listed as costing money', () => {
    expect(r.causes.find((c) => c.name === 'FOMO')).toBeUndefined();
    expect(r.causes.find((c) => c.name === 'Early exit')).toBeUndefined();
    expect(r.causes.every((c) => c.difference > 0)).toBe(true);
  });

  test('causes are sorted by money saved', () => {
    const diffs = r.causes.map((c) => c.difference);
    expect(diffs).toEqual([...diffs].sort((a, b) => b - a));
  });

  test('mistake tags are matched case-insensitively', () => {
    const res = computePnlWithoutMistakes([
      t(-100, { mistakeTag: 'Moved stop' }), t(-200, { mistakeTag: 'moved stop' }), t(50), t(60), t(70),
    ]);
    expect(res.causes).toHaveLength(1);
    expect(res.causes[0]).toMatchObject({ trades: 2, difference: 300 });
  });

  test('insufficient: fewer than 5 trades, no trades, or no costly mistakes', () => {
    expect(computePnlWithoutMistakes(TRADES.slice(0, 4)).insufficient).toBe(true);
    expect(computePnlWithoutMistakes([]).insufficient).toBe(true);
    expect(computePnlWithoutMistakes(null).headline).toBeNull();
    const clean = computePnlWithoutMistakes([t(10), t(20), t(-5), t(30), t(40, { emotionalTags: ['FOMO'] })]);
    expect(clean.insufficient).toBe(true);
    expect(clean.headline).toBeNull();
  });

  test('rides on computePsychologyCost (no extra query)', () => {
    expect(computePsychologyCost(TRADES).withoutMistakes).toEqual(r);
    expect(computePsychologyCost([]).withoutMistakes.insufficient).toBe(true);
  });
});

describe('tier shaping', () => {
  const pc = computePsychologyCost(TRADES);

  test('Starter / Free: locked teaser with no money numbers', () => {
    const shaped = shapePsychologyCost(pc, 'basic', false);
    expect(shaped.withoutMistakes).toEqual({ locked: true, upgradeTier: 'pro', hasData: true, cause: 'Revenge' });
    expect(JSON.stringify(shaped.withoutMistakes)).not.toMatch(/\d{3,}/);
  });

  test('locked teaser with no data says so', () => {
    const shaped = shapePsychologyCost(computePsychologyCost([t(1)]), 'basic', false);
    expect(shaped.withoutMistakes).toEqual({ locked: true, upgradeTier: 'pro', hasData: false, cause: null });
  });

  test('Pro and Elite get the full numbers', () => {
    expect(shapePsychologyCost(pc, 'full', true).withoutMistakes).toEqual(pc.withoutMistakes);
    expect(shapePsychologyCost(pc, 'deep', true).withoutMistakes).toEqual(pc.withoutMistakes);
  });

  test('the default follows the level (basic = locked)', () => {
    expect(shapePsychologyCost(pc, 'basic').withoutMistakes.locked).toBe(true);
    expect(shapePsychologyCost(pc, 'full').withoutMistakes.locked).toBeUndefined();
  });

  test('shapePsychologyCostFor reads the user tier', () => {
    const future = new Date(Date.now() + 10 * DAY);
    const past = new Date(Date.now() - DAY);
    const win = (tier) => [{ source: 'razorpay', tier, startsAt: past, expiresAt: future }];
    const paid = (tier) => ({ subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future, entitlements: win(tier) });

    expect(shapePsychologyCostFor({}, pc).withoutMistakes.locked).toBe(true);
    expect(shapePsychologyCostFor(paid('starter'), pc).withoutMistakes.locked).toBe(true);
    expect(shapePsychologyCostFor(paid('pro'), pc).withoutMistakes.headline.withoutPnL).toBe(12900);
    expect(shapePsychologyCostFor(paid('elite'), pc).withoutMistakes.actualPnL).toBe(-2100);
  });

  test('an older cached snapshot without the field is left alone', () => {
    const { withoutMistakes, ...old } = pc;
    expect('withoutMistakes' in shapePsychologyCost(old, 'basic', false)).toBe(false);
  });
});
