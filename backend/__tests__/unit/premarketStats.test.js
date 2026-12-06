'use strict';

const { PREMARKET_PLAN } = require('../../config/entitlements');
const {
  computePremarketStats, factsFor, fallbackBullets, hasRealTime, headlineFor, hourLabel, numbersAreFromFacts, ordinal,
} = require('../../utils/premarketStats');

const RULES = PREMARKET_PLAN;
// Monday 2026-11-30, 07:00 UTC
const NOW = new Date('2026-11-30T07:00:00Z');
const at = (day, hour, min = 5) => new Date(Date.UTC(2026, 10, day, hour, min));
const t = (profit, date, pair = 'EURUSD') => ({ profit, at: date, pair });

// 20 trades over Tue-Fri of two weeks, one per hour slot, spread so only the
// time window stands out: 13 before 2 PM lose 300 in total, 7 at/after 2 PM
// lose 700 -> 70% of losses on 35% of trades.
function twoPmSample() {
  const days = [17, 18, 19, 20, 24, 25, 26];
  const rows = [];
  // Morning: 6 losses of 50 (=300) and 7 wins.
  for (let i = 0; i < 13; i += 1) rows.push(t(i < 6 ? -50 : 40, at(days[i % 7], 9 + (i % 3))));
  // After 2 PM: 7 losses of 100 (=700).
  days.forEach((d) => rows.push(t(-100, at(d, 15))));
  return rows;
}

test('rules live in the entitlements config; Pro+ only', () => {
  const { ENTITLEMENT_MATRIX } = require('../../config/entitlements');
  expect(RULES).toMatchObject({ lookbackDays: 60, minTrades: 15, minPatternTrades: 5, maxPerDay: 1 });
  expect(ENTITLEMENT_MATRIX.starter.features.premarketPlan).toBe(false);
  expect(ENTITLEMENT_MATRIX.pro.features.premarketPlan).toBe(true);
});

test('the "after 2 PM: 70%" example, exactly', () => {
  const s = computePremarketStats(twoPmSample(), { timezone: 'UTC', now: NOW, rules: RULES, currency: '₹' });
  expect(s.enough).toBe(true);
  const time = s.patterns.find((p) => p.kind === 'time_after');
  expect(time).toMatchObject({ hour: 15, trades: 7 });
  expect(Math.round(time.lossShare * 100)).toBe(70);
  expect(s.headline).toBe(headlineFor(s.patterns[0]));
  expect(headlineFor({ ...time, hour: 14 })).toBe('Today avoid trading after 2 PM: 70% of your losses are there.');
});

test('user timezone shifts the hours; date-only trades are ignored for hours', () => {
  // Same trades seen from IST (+5:30): 15:05 UTC is 20:35 IST.
  const ist = computePremarketStats(twoPmSample(), { timezone: 'Asia/Kolkata', now: NOW, rules: RULES });
  expect(ist.patterns.find((p) => p.kind === 'time_after').hour).toBeGreaterThanOrEqual(17);
  // All date-only (UTC midnight): no time pattern at all.
  const dateOnly = twoPmSample().map((r) => ({ ...r, at: new Date(Date.UTC(r.at.getUTCFullYear(), r.at.getUTCMonth(), r.at.getUTCDate())) }));
  const s = computePremarketStats(dateOnly, { timezone: 'UTC', now: NOW, rules: RULES });
  expect(s.patterns.find((p) => p.kind === 'time_after')).toBeUndefined();
  expect(hasRealTime(new Date('2026-11-30T00:00:00Z'))).toBeFalsy();
  expect(hasRealTime(new Date('2026-11-30T09:15:00Z'))).toBeTruthy();
});

test('instrument and overtrade patterns', () => {
  const rows = [];
  for (let d = 2; d <= 11; d += 1) {
    rows.push(t(30, at(d, 9), 'NIFTY'));
    rows.push(t(-200, at(d, 10), 'BANKNIFTY'));
  }
  const s = computePremarketStats(rows, { timezone: 'UTC', now: NOW, rules: RULES, currency: '₹' });
  const inst = s.patterns.find((p) => p.kind === 'instrument');
  expect(inst).toMatchObject({ pair: 'BANKNIFTY', trades: 10, lossShare: 1 });
  expect(headlineFor(inst)).toBe('Today go easy on BANKNIFTY: 100% of your losses are there.');

  const over = [];
  for (let d = 2; d <= 6; d += 1) {
    [20, 20, 20, -150, -150].forEach((p, i) => over.push(t(p, at(d, 9 + i), `P${i}`)));
  }
  const o = computePremarketStats(over, { timezone: 'UTC', now: NOW, rules: RULES }).patterns.find((p) => p.kind === 'overtrade');
  expect(o).toMatchObject({ after: 3, lossShare: 1 });
  expect(headlineFor(o)).toBe('Today stop after 3 trades: 100% of your losses come after your 3rd trade of the day.');
});

test('weekday pattern uses today', () => {
  const rows = [];
  for (let w = 0; w < 4; w += 1) {
    rows.push(t(-300, at(2 + 7 * w - 0, 10), `A${w}`)); // Mondays (2, 9, 16, 23 Nov)
    rows.push(t(40, at(3 + 7 * w, 10), `B${w}`));
    rows.push(t(40, at(4 + 7 * w, 10), `C${w}`));
    rows.push(t(-20, at(5 + 7 * w, 10), `D${w}`));
  }
  rows.push(t(-300, at(30, 6), 'E')); // Monday again
  const s = computePremarketStats(rows, { timezone: 'UTC', now: NOW, rules: { ...RULES, cutoffHours: [] }, currency: '$' });
  const wd = s.patterns.find((p) => p.kind === 'weekday');
  expect(wd).toMatchObject({ weekday: 1, trades: 5 });
  expect(headlineFor(wd)).toMatch(/^Mondays cost you most: \d+% of your losses come on Mondays\. Trade smaller today\.$/);
});

test('thresholds: too few trades; no losses means no pattern', () => {
  const few = computePremarketStats(twoPmSample().slice(0, 10), { timezone: 'UTC', now: NOW, rules: RULES });
  expect(few).toMatchObject({ enough: false, tradesNeeded: 5, patterns: [], headline: null });
  const wins = Array.from({ length: 20 }, (_, i) => t(10, at(2 + (i % 20), 9 + (i % 8))));
  expect(computePremarketStats(wins, { timezone: 'UTC', now: NOW, rules: RULES })).toMatchObject({ enough: true, patterns: [], headline: null });
});

test('labels, fallback lines and the AI number check', () => {
  expect([hourLabel(9), hourLabel(12), hourLabel(14), hourLabel(0)]).toEqual(['9 AM', '12 PM', '2 PM', '12 AM']);
  expect([ordinal(1), ordinal(2), ordinal(3), ordinal(4), ordinal(11)]).toEqual(['1st', '2nd', '3rd', '4th', '11th']);
  const p = { kind: 'time_after', hour: 14, lossShare: 0.7, tradeShare: 0.35, trades: 7, lossAmount: 1900 };
  expect(fallbackBullets([p])).toEqual([
    'No new trades after 2 PM — set an alarm now.',
    'Tick your checklist before every entry.',
    'Two losses in a row? Take a 15-minute break.',
  ]);
  const { facts, allowed } = factsFor([p], '₹');
  expect(facts[0]).toMatchObject({ afterHour: '2 PM', shareOfLosses: '70%', lostAmount: '₹1,900' });
  expect(numbersAreFromFacts('Stop at 2 PM — 70% of losses (₹1,900) are later.', allowed)).toBe(true);
  expect(numbersAreFromFacts('You will lose 85% after lunch.', allowed)).toBe(false);
  expect(numbersAreFromFacts('Trade calmly today.', allowed)).toBe(true);
});
