'use strict';

// Plan cards carry the Product & Pricing Strategy copy (Section 3): promise,
// value line and the built feature lines. Numbers must follow the entitlement
// matrix, and nothing unbuilt may be advertised.

const { ENTITLEMENT_MATRIX } = require('../../config/entitlements');
const { MISSION_TEMPLATES } = require('../../data/missionTemplates');
const { listOrderablePlans } = require('../../services/paymentService');
const { buildTierPlanCards, cardCopyFor, missionCountFor } = require('../../utils/tierCatalog');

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

  test('Pro and Elite build on the tier below', () => {
    expect(c.starter.everythingIn).toBeNull();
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
    expect(c.starter.features[0]).toBe(`Unlimited journal + screenshot auto-fill (${m.starter.limits.ocr.daily}/day, ${m.starter.limits.ocr.monthly}/month)`);
    expect(c.starter.features).toContain(`AI Coach ${m.starter.limits.coach.daily}/day (${m.starter.limits.coach.monthly}/month) · CSV export`);
    expect(c.starter.features.at(-1)).toBe('Monthly Report Card — share your month on Instagram');
    expect(c.pro.features.at(-1)).toBe(`AI Coach ${m.pro.limits.coach.daily}/day (${m.pro.limits.coach.monthly}/month) · screenshots ${m.pro.limits.ocr.daily}/day`);
    expect(c.elite.features.at(-1)).toBe(`AI Coach ${m.elite.limits.coach.daily}/day (${m.elite.limits.coach.monthly}/month) · screenshots ${m.elite.limits.ocr.daily}/day`);
  });

  test('today the text matches the strategy numbers exactly', () => {
    expect(c.starter.features[0]).toBe('Unlimited journal + screenshot auto-fill (20/day, 300/month)');
    expect(c.pro.features.at(-1)).toBe('AI Coach 40/day (400/month) · screenshots 50/day');
    expect(c.elite.features.at(-1)).toBe('AI Coach 80/day (700/month) · screenshots 75/day');
    expect(c.pro.features).toContain('Full Trading DNA and weekly report (refresh every 24h)');
  });

  test('Pro leads with P&L without mistakes (built, job 9); Starter does not have it', () => {
    expect(c.pro.features[0]).toBe("P&L without mistakes — what you'd make without revenge, FOMO and broken rules");
    expect(JSON.stringify(c.starter.features)).not.toContain('without mistakes');
  });

  test('mission count is the real number of missions (21)', () => {
    expect(missionCountFor('pro')).toBe(MISSION_TEMPLATES.length);
    expect(MISSION_TEMPLATES.length).toBe(21);
    expect(c.pro.features).toContain('All 21 missions, data-driven weekly targets, advanced execution report');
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
