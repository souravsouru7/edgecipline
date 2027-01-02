'use strict';

const { COACH_LETTER } = require('../../config/entitlements');
const { buildFacts, buildPrompt, fallbackLetter, firstName, letterStats, monthLabel, numbersMatchFacts, parseLetter } = require('../../utils/coachLetter');

const SNAP = {
  month: '2026-11',
  sample: { tradingDays: 12, closedTrades: 24 },
  performance: { trades: 24, winRate: 54.2, netPnL: 8400, profitFactor: 1.6, avgWin: 1450, avgLoss: 980 },
  vsPreviousMonth: { trades: 30, netPnL: 2100, winRate: 47, deltas: { trades: -6, netPnL: 6300, winRate: 7.2 } },
  psychology: { totalPsychologyCost: -5200, topLeaks: [{ name: 'Revenge', cost: -3900, count: 4 }, { name: 'FOMO', cost: -1300, count: 2 }] },
  reflections: { submittedDays: 9, planAdherencePct: 67 },
  missions: { completed: 2, names: ['Stop loss on every trade'] },
  recommendations: [{ title: 'Reduce "Revenge" trades', evidence: 'It cost 3900 this month.' }],
};

test('rule lives in the entitlements config; Elite only', () => {
  const { ENTITLEMENT_MATRIX } = require('../../config/entitlements');
  expect(COACH_LETTER).toMatchObject({ maxAttemptsPerDay: 3, maxSectionChars: 450 });
  expect(ENTITLEMENT_MATRIX.pro.features.coachLetter).toBe(false);
  expect(ENTITLEMENT_MATRIX.elite.features.coachLetter).toBe(true);
});

test('facts come from the snapshot; empty parts left out', () => {
  const f = buildFacts(SNAP, '₹');
  expect(f).toMatchObject({ month: 'November 2026', trades: 24, winRatePct: 54.2, netPnL: 8400, emotionCost: -5200, missionsCompleted: 2 });
  expect(f.topLeaks[0]).toEqual({ name: 'Revenge', cost: -3900, trades: 4 });
  expect(f.change).toEqual({ netPnL: 6300, winRatePts: 7.2, trades: -6 });
  const first = buildFacts({ ...SNAP, vsPreviousMonth: { trades: 0, deltas: {} }, psychology: null }, '$');
  expect(first.previousMonth).toBeUndefined();
  expect(first.topLeaks).toBeUndefined();
});

test('prompt carries the name, facts and safety rules', () => {
  const p = buildPrompt({ name: 'Sourav', facts: buildFacts(SNAP, '₹'), maxChars: 450 });
  expect(p).toContain('Sourav');
  expect(p).toContain('"netPnL":8400');
  expect(p).toMatch(/No buy\/sell signals/);
  expect(p).toMatch(/Use ONLY numbers that appear in the facts/);
});

test('number check: rounding ok, made-up numbers rejected', () => {
  const f = buildFacts(SNAP, '₹');
  expect(numbersMatchFacts('You won 54% of 24 trades and made ₹8,400, up ₹6,300.', f)).toBe(true);
  expect(numbersMatchFacts('Revenge cost you ₹3,900 across 4 trades.', f)).toBe(true);
  expect(numbersMatchFacts('You made ₹12,000 this month.', f)).toBe(false);
  expect(numbersMatchFacts('Your win rate hit 71%.', f)).toBe(false);
  expect(numbersMatchFacts('Keep going for the next 2 weeks.', f)).toBe(true);
});

test('parse: JSON, fences, junk, missing part, long part', () => {
  const ok = { opening: 'a', wins: 'b', leaks: 'c', focus: 'd', closing: 'e' };
  expect(parseLetter(JSON.stringify(ok), 450)).toEqual(ok);
  expect(parseLetter('```json\n' + JSON.stringify(ok) + '\n```', 450)).toEqual(ok);
  expect(parseLetter('nope', 450)).toBeNull();
  expect(parseLetter(JSON.stringify({ ...ok, focus: '' }), 450)).toBeNull();
  expect(parseLetter(JSON.stringify({ ...ok, wins: 'x '.repeat(400) }), 450).wins.length).toBeLessThanOrEqual(450);
});

test('raw money from the model is written like the rest of the app', () => {
  const part = 'Your net PnL was -₹10860.92, revenge cost ₹9,834.23, and calm made $1035.';
  const l = parseLetter(JSON.stringify({ opening: part, wins: 'b', leaks: 'c', focus: 'd', closing: 'e' }), 450);
  expect(l.opening).toBe('Your net P&L was -₹10,861, revenge cost ₹9,834, and calm made $1,035.');
});

test('fallback letter uses only the facts', () => {
  const f = buildFacts(SNAP, '₹');
  const l = fallbackLetter(f);
  expect(l.opening).toBe('Here is your look back at November 2026: 24 trades over 12 trading days.');
  expect(l.wins).toBe('You won 54.2% of your trades and finished at ₹8,400 — ₹6,300 better than last month.');
  expect(l.leaks).toBe('Your biggest leak was Revenge: it cost you ₹3,900 across 4 trades.');
  expect(l.focus).toMatch(/^For next month, focus on one thing: Reduce "Revenge" trades/);
  expect(numbersMatchFacts(Object.values(l).join(' '), f)).toBe(true);
});

test('names and month labels', () => {
  expect(firstName({ name: 'Sourav Kumar' })).toBe('Sourav');
  expect(firstName({})).toBe('');
  expect(monthLabel('2026-01')).toBe('January 2026');
});

test('money is written as symbol + digits, never spelled out, and still passes the facts check', () => {
  const p = buildPrompt({ name: 'Sourav', facts: buildFacts(SNAP, '$'), maxChars: 450 });
  expect(p).toMatch(/currency symbol and digits/);
  expect(p).toMatch(/Never spell it out/);
  expect(numbersMatchFacts('You finished at -$1,234.', { currency: '$', netPnL: -1234 })).toBe(true);
});

test('letter figures: same source as the facts, leak type kept, unknown is null', () => {
  const withType = { ...SNAP, psychology: { ...SNAP.psychology, topLeaks: [{ type: 'emotion', name: 'Revenge', cost: -3900, count: 4 }] } };
  expect(letterStats(withType, '₹')).toEqual({
    currency: '₹', trades: 24, tradingDays: 12, netPnL: 8400, netPnLChange: 6300, winRatePct: 54.2, winRateChange: 7.2,
    profitFactor: 1.6, avgWin: 1450, avgLoss: 980, planAdherencePct: 67, emotionCost: -5200,
    leaks: [{ name: 'Revenge', type: 'emotion', cost: -3900, trades: 4 }],
  });
  const first = letterStats({ ...SNAP, vsPreviousMonth: { trades: 0, deltas: {} }, psychology: null, reflections: {} }, '$');
  expect(first).toMatchObject({ netPnLChange: null, winRateChange: null, planAdherencePct: null, emotionCost: null, leaks: [] });
});
