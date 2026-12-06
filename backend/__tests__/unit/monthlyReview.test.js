'use strict';

// Monthly review pure parts (Phase 3, T12): month / market parsing, the
// AI-summary normaliser and the deterministic fallback.

jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const { monthRange, previousMonthKey, resolveReportMarket, resolveReportMonth } = require('../../utils/reportQuery');
const { buildFallbackSummary, buildMonthlySnapshot } = require('../../utils/monthlyReview');
const { _internals } = require('../../services/monthlyReviewService');

const NOW = new Date('2026-11-29T12:00:00Z');

describe('month parsing (UTC calendar months)', () => {
  test('default is the previous complete month; ranges are [start, next month start)', () => {
    expect(previousMonthKey(NOW)).toBe('2026-10');
    expect(previousMonthKey(new Date('2026-01-15T00:00:00Z'))).toBe('2025-12');
    const r = monthRange('2024-02');
    expect(r.start.toISOString()).toBe('2024-02-01T00:00:00.000Z');
    expect(r.end.toISOString()).toBe('2024-03-01T00:00:00.000Z');
    expect(resolveReportMonth({}, { now: NOW }).month).toBe('2026-10');
  });
  test('the current month is readable but cannot be generated; future and malformed months are rejected', () => {
    expect(resolveReportMonth({ month: '2026-11' }, { now: NOW }).month).toBe('2026-11');
    expect(() => resolveReportMonth({ month: '2026-11' }, { now: NOW, completedOnly: true })).toThrow(expect.objectContaining({ errorCode: 'MONTH_NOT_COMPLETE' }));
    for (const month of ['2026-12', '2026-00', '2026-1', 'abcd-ef', '1999-12', 202610]) {
      expect(() => resolveReportMonth({ month }, { now: NOW })).toThrow(expect.objectContaining({ statusCode: 400 }));
    }
  });
  test('market follows the existing conventions', () => {
    expect(resolveReportMarket({})).toBe('Forex');
    expect(resolveReportMarket({ market: 'INDIAN' })).toBe('Indian_Market');
    expect(resolveReportMarket({ marketType: 'Indian_Market' })).toBe('Indian_Market');
    expect(() => resolveReportMarket({ marketType: 'combined' })).toThrow(expect.objectContaining({ statusCode: 400 }));
  });
});

describe('AI summary normalisation', () => {
  test('keeps the expected shape and caps lists; incomplete answers are rejected', () => {
    const s = _internals.normalizeSummary({ headline: 'h', narrative: 'n', wins: ['a', 'b', 'c', 'd', 5], focusAreas: [{ title: 't', evidence: 'e' }, 'x'], nextMonthPlan: ['1', '2', '3', '4'] });
    expect(s).toEqual({ headline: 'h', narrative: 'n', wins: ['a', 'b', 'c'], focusAreas: [{ title: 't', evidence: 'e', action: '' }], nextMonthPlan: ['1', '2', '3'] });
    expect(_internals.normalizeSummary({ headline: 'h' })).toBeNull();
    expect(_internals.normalizeSummary(null)).toBeNull();
  });
  test('the prompt carries the snapshot and forbids advice', () => {
    const prompt = _internals.buildPrompt({ month: '2026-10', performance: { netPnL: 12 } });
    expect(prompt).toMatch(/"netPnL":12/);
    expect(prompt).toMatch(/No buy\/sell signals/);
  });
});

describe('deterministic fallback', () => {
  test('insufficient data reads as such; otherwise the headline uses the real numbers', () => {
    const empty = buildMonthlySnapshot({ month: '2026-10', marketType: 'Forex', range: null });
    expect(empty.sufficientData).toBe(false);
    expect(buildFallbackSummary(empty).headline).toMatch(/Not enough trades/);
    expect(JSON.stringify(empty)).not.toMatch(/NaN/);

    const trades = [98, -52, 48, -102].map((profit, i) => ({ _id: `t${i}`, type: 'BUY', profit, commission: -2, swap: 0, effectiveTradeDate: new Date(Date.UTC(2026, 9, i + 1)) }));
    const snap = buildMonthlySnapshot({ month: '2026-10', marketType: 'Forex', range: null, trades });
    const fb = buildFallbackSummary(snap);
    expect(fb.headline).toBe('2026-10: 4 trades, 50% win rate, net -8');
    expect(fb.nextMonthPlan.length).toBeLessThanOrEqual(3);
  });
});
