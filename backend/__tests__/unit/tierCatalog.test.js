'use strict';

// Plan cards carry the Product & Pricing Strategy copy (Section 3): promise,
// value line and the built feature lines. Numbers must follow the entitlement
// matrix, and nothing unbuilt may be advertised.

const { ENTITLEMENT_MATRIX } = require('../../config/entitlements');
const { MISSION_TEMPLATES } = require('../../data/missionTemplates');
const { listOrderablePlans } = require('../../services/paymentService');
const { buildComparison, buildFreeCard, buildTierPlanCards, cardCopyFor, featureItem, missionCountFor } = require('../../utils/tierCatalog');

const cards = (opts = {}) => buildTierPlanCards({ plans: listOrderablePlans(), ...opts });
const byTier = (list) => Object.fromEntries(list.map((c) => [c.tier, c]));

describe('strategy copy on plan cards', () => {
  const c = byTier(cards());

  test('promise and value line per tier (Strategy PDF Section 3)', () => {
    expect(c.starter.promise).toBe('See your real trading');
    expect(c.pro.promise).toBe('Fix your mistakes');
    expect(c.elite.promise).toBe('Become disciplined');
    expect(c.starter.valueLine).toBe('₹11 a day — less than brokerage on one F&O trade');
    expect(c.pro.valueLine).toBe('Saves one revenge trade a month = paid for');
    expect(c.elite.valueLine).toBe('A monthly coach review costs ₹3,000+ elsewhere');
  });

  test('every paid tier builds on the tier below (Starter on Free)', () => {
    expect(c.starter).toMatchObject({ everythingIn: 'free', everythingInLabel: 'Free' });
    expect(c.pro).toMatchObject({ everythingIn: 'starter', everythingInLabel: 'Starter' });
    expect(c.elite).toMatchObject({ everythingIn: 'pro', everythingInLabel: 'Pro' });
  });

  test('every card lists its built features', () => {
    for (const card of Object.values(c)) {
      expect(Array.isArray(card.features)).toBe(true);
      expect(card.features.length).toBeGreaterThanOrEqual(5);
    }
  });

  test('limits in the text come from the entitlement matrix', () => {
    const m = ENTITLEMENT_MATRIX;
    expect(c.starter.features[0]).toBe(`Unlimited journal · screenshot auto-fill ${m.starter.limits.ocr.daily}/day (${m.starter.limits.ocr.monthly}/month)`);
    expect(c.starter.features).toContain(`AI Coach ${m.starter.limits.coach.daily}/day (${m.starter.limits.coach.monthly}/month)`);
    expect(c.starter.features.at(-1)).toBe('Monthly Report Card — share your month on Instagram');
    expect(c.pro.features.at(-1)).toBe(`AI Coach ${m.pro.limits.coach.daily}/day (${m.pro.limits.coach.monthly}/month) · screenshots ${m.pro.limits.ocr.daily}/day (${m.pro.limits.ocr.monthly}/month)`);
    expect(c.elite.features.at(-1)).toBe(`AI Coach ${m.elite.limits.coach.daily}/day (${m.elite.limits.coach.monthly}/month) · screenshots ${m.elite.limits.ocr.daily}/day (${m.elite.limits.ocr.monthly.toLocaleString('en-IN')}/month)`);
  });

  test('today the text matches the strategy numbers exactly', () => {
    expect(c.starter.features[0]).toBe('Unlimited journal · screenshot auto-fill 20/day (300/month)');
    expect(c.pro.features.at(-1)).toBe('AI Coach 40/day (200/month) · screenshots 50/day (500/month)');
    expect(c.elite.features.at(-1)).toBe('AI Coach 80/day (300/month) · screenshots 75/day (700/month)');
    expect(c.pro.features).toContain('Full Trading DNA and weekly report (refresh every 24h)');
  });

  test('Pro leads with P&L without mistakes (built, job 9); Starter does not have it', () => {
    expect(c.pro.features[0]).toBe("P&L without mistakes — what you'd make without revenge, FOMO and broken rules");
    expect(JSON.stringify(c.starter.features)).not.toContain('without mistakes');
  });

  test('mission count is the real number of missions (21)', () => {
    expect(missionCountFor('pro')).toBe(MISSION_TEMPLATES.length);
    expect(MISSION_TEMPLATES.length).toBe(21);
    expect(c.pro.features).toContain('All 21 missions (3 at a time), data-driven weekly targets, advanced execution report');
  });

  test('the daily price line follows the real price', () => {
    expect(cardCopyFor({ tier: 'starter', amount: 449, days: 30 }).valueLine).toMatch(/^₹14 a day/);
  });

  test('no unbuilt (NEW) feature is advertised', () => {
    const text = JSON.stringify(Object.values(c).map((card) => [card.promise, card.valueLine, card.features]));
    // Every Step E feature is built now; nothing unbuilt may be advertised.
    for (const unbuilt of []) {
      expect(text).not.toContain(unbuilt);
    }
  });

  test('built Step E features are advertised on the right card', () => {
    expect(JSON.stringify(c.pro.features)).toContain('Tilt Guard');
    expect(JSON.stringify(c.pro.features)).toContain('Loss Debrief');
    expect(JSON.stringify(c.pro.features)).toContain('Pre-market Plan');
    expect(JSON.stringify(c.elite.features)).toContain('reports as PDF');
    expect(JSON.stringify(c.elite.features)).toContain('30-Day Discipline Programme');
    expect(JSON.stringify(c.elite.features)).toContain('Coach Letter');
    expect(JSON.stringify(c.elite.features)).toContain('Mentor Share');
    expect(JSON.stringify(c.pro.features)).not.toContain('PDF');
    expect(JSON.stringify(c.starter.features)).not.toContain('Tilt Guard');
  });
});

describe('feature items', () => {
  test('a line splits into a bold title and a muted detail at " — "', () => {
    expect(featureItem('Tilt Guard — after 2 losses')).toEqual({ title: 'Tilt Guard', detail: 'after 2 losses' });
    expect(featureItem('Full P&L analytics')).toEqual({ title: 'Full P&L analytics', detail: null });
  });

  test('every card carries featureItems matching its features', () => {
    for (const card of cards()) {
      expect(card.featureItems).toHaveLength(card.features.length);
    }
  });
});

describe('Free card (shown, never sold)', () => {
  test('says "Unlimited journal" when the trade switch is off', () => {
    const { appConfig } = require('../../config');
    const before = appConfig.trades.freeLimitEnforced;
    appConfig.trades.freeLimitEnforced = false;
    try {
      const text = JSON.stringify(buildFreeCard('free').features);
      expect(text).toContain('Unlimited journal — type in every trade');
      expect(text).not.toContain('trades in each market');
      const journalRow = buildComparison().groups[0].rows.find((r) => r.label === 'Trades you can log');
      expect(journalRow.values.free).toBe('Unlimited');
    } finally {
      appConfig.trades.freeLimitEnforced = before;
    }
  });

  test('lists what Free gets, from the matrix', () => {
    const free = buildFreeCard('free');
    const m = ENTITLEMENT_MATRIX.free.limits;
    expect(free).toMatchObject({ tier: 'free', tierLabel: 'Free', perMonth: 0, sellable: false, planType: null, current: true });
    const text = JSON.stringify(free.features);
    // The trade cap only shows when the switch is on (off on the live server).
    expect(text).toContain(require('../../config').appConfig.trades.freeLimitEnforced
      ? `Journal ${m.tradesLifetimePerMarket} trades in each market`
      : 'Unlimited journal — type in every trade');
    expect(text).toContain(`${m.coach.weekly} questions a week`);
    expect(text).toContain(`Screenshot auto-fill — ${m.ocr.perMarket} in each market`);
    expect(text).toContain('CSV export');
  });

  test('a paying user sees Free as a downgrade, not current', () => {
    expect(buildFreeCard('pro')).toMatchObject({ current: false, isDowngrade: true });
  });
});

describe('comparison table', () => {
  const table = buildComparison();
  const row = (label) => table.groups.flatMap((g) => g.rows).find((r) => r.label === label);

  test('four tier columns, every row has a value for each', () => {
    expect(table.tiers.map((t) => t.tier)).toEqual(['free', 'starter', 'pro', 'elite']);
    for (const g of table.groups) {
      for (const r of g.rows) {
        expect(Object.keys(r.values)).toEqual(['free', 'starter', 'pro', 'elite']);
      }
    }
  });

  test('on/off cells follow the matrix feature flags', () => {
    const flags = {
      'P&L without mistakes': 'pnlWithoutMistakes',
      'Tilt Guard': 'tiltGuard',
      'AI Pre-market Plan': 'premarketPlan',
      'Monthly Report Card': 'monthlyReportCard',
      'Monthly review': 'monthlyReview',
      'Download reports as PDF': 'pdfExport',
      'Mentor Share link': 'mentorShare',
      '30-Day Discipline Programme': 'disciplineProgramme',
      'AI Monthly Coach Letter': 'coachLetter',
      'Priority support': 'prioritySupport',
    };
    for (const [label, feature] of Object.entries(flags)) {
      for (const tier of ['free', 'starter', 'pro', 'elite']) {
        expect(row(label).values[tier]).toBe(ENTITLEMENT_MATRIX[tier].features[feature]);
      }
    }
  });

  test('limits follow the matrix', () => {
    const m = ENTITLEMENT_MATRIX;
    expect(row('Trades you can log').values).toEqual({ free: `${m.free.limits.tradesLifetimePerMarket} per market`, starter: 'Unlimited', pro: 'Unlimited', elite: 'Unlimited' });
    expect(row('AI Coach').values.free).toBe(`${m.free.limits.coach.weekly}/week`);
    expect(row('AI Coach').values.elite).toBe(`${m.elite.limits.coach.daily}/day (${m.elite.limits.coach.monthly}/month)`);
    expect(row('AI Coach').values.starter).toBe('10/day (100/month)');
    expect(row('AI Loss Debrief').values.starter).toBe(false);
    expect(row('AI Loss Debrief').values.pro).toBe('15/day (200/month)');
    expect(row('AI Loss Debrief').values.elite).toBe(`${m.elite.limits.lossDebrief.daily}/day (${m.elite.limits.lossDebrief.monthly}/month)`);
    expect(row('Missions').values.pro).toBe(`All ${MISSION_TEMPLATES.length}`);
    // Free has the same basic mission set as Starter (missionService allows it).
    expect(row('Missions').values.free).toBe(row('Missions').values.starter);
    expect(missionCountFor('free')).toBe(8);
    expect(['free', 'starter', 'pro', 'elite'].map((t) => row('Missions').values[t])).toEqual(['8 of 21', '8 of 21', 'All 21', 'All 21 + your own']);
  });

  test('Leak Scan differs on every plan', () => {
    expect(row('AI Leak Scan').values).toEqual({
      free: 'Total only, 1 every 30 days',
      starter: 'Total only, 2 every 30 days',
      pro: 'Full breakdown, 4 every 30 days',
      elite: 'Full breakdown, 8 every 30 days',
    });
  });

  test('level cells are text for every tier that has the feature', () => {
    for (const label of ['Psychology cost', 'Trading DNA', 'Execution report', 'Weekly AI report']) {
      for (const v of Object.values(row(label).values)) expect(typeof v).toBe('string');
    }
  });
});

describe('cards stay backwards compatible', () => {
  test('old fields are still present', () => {
    for (const card of cards()) {
      for (const field of ['planType', 'amount', 'perMonth', 'label', 'tier', 'tierLabel', 'perks', 'current', 'isUpgrade', 'isDowngrade', 'sellable']) {
        expect(card).toHaveProperty(field);
      }
    }
  });

  test('light cards (/trial/status) get the copy but not the feature list', () => {
    for (const card of cards({ withPerks: false })) {
      expect(card.promise).toEqual(expect.any(String));
      expect(card.valueLine).toEqual(expect.any(String));
      expect(card.features).toBeUndefined();
      expect(card.perks).toBeUndefined();
    }
  });
});
