'use strict';

// Monthly Report Card builder (Strategy PDF Section 3, Starter).

const { buildReportCard, formatMoney, monthLabel } = require('../../utils/reportCard');

const t = (profit, extra = {}) => ({ profit, emotionalTags: [], mistakeTag: '', setupRules: [], ...extra });
const rules = (...followed) => followed.map((f, i) => ({ label: `Rule ${i}`, followed: f }));
const NOW = new Date('2026-12-05T10:00:00Z');

const TRADES = [
  t(-5000, { emotionalTags: ['Revenge'], setupRules: rules(false, true) }),
  t(-3400, { emotionalTags: ['FOMO'], setupRules: rules(false, false) }),
  t(2000, { emotionalTags: ['Calm'], setupRules: rules(true, true) }),
  t(1500, { setupRules: rules(true, true) }),
  t(800, { emotionalTags: ['Greed'] }), // a negative emotion that made money
];

describe('buildReportCard', () => {
  const card = buildReportCard({ month: '2026-11', marketType: 'Indian_Market', trades: TRADES, mindScore: 71.4, previousMindScore: 63, now: NOW });

  test('"Emotions cost you ₹8,400" from the losing negative-emotion trades', () => {
    expect(card.emotionsCost).toBe(8400);
    expect(card.headline).toBe('Emotions cost you ₹8,400');
    expect(card.topEmotion).toEqual({ tag: 'Revenge', cost: 5000, trades: 1 });
  });

  test('discipline % = share of checklist rules followed', () => {
    // 8 rules checked, 5 followed → 62.5% → 63
    expect(card.rulesChecked).toBe(8);
    expect(card.disciplinePct).toBe(63);
  });

  test('Mind Score at month end and change vs last month', () => {
    expect(card.mindScore).toBe(71);
    expect(card.mindScoreChange).toBe(8);
  });

  test('trades and win rate; no net P&L on a card meant for sharing', () => {
    expect(card.trades).toBe(5);
    expect(card.winRate).toBe(60);
    for (const key of ['netPnL', 'pnl', 'profit', 'totalPnL', 'actualPnL']) expect(card).not.toHaveProperty(key);
  });

  test('month label, market currency, completed month', () => {
    expect(card).toMatchObject({ month: '2026-11', monthLabel: 'November 2026', currency: '₹', inProgress: false, insufficient: false });
  });

  test('current month is "so far"; Forex uses $', () => {
    const c = buildReportCard({ month: '2026-12', marketType: 'Forex', trades: TRADES, now: NOW });
    expect(c.inProgress).toBe(true);
    expect(c.currency).toBe('$');
    expect(c.headline).toBe('Emotions cost you $8,400');
  });

  test('no emotional losses → a positive headline', () => {
    const c = buildReportCard({ month: '2026-11', marketType: 'Forex', trades: [t(100), t(-50), t(80, { emotionalTags: ['FOMO'] })], now: NOW });
    expect(c.emotionsCost).toBe(0);
    expect(c.headline).toBe("Your emotions didn't cost you money");
    expect(c.topEmotion).toBeNull();
  });

  test('no positive claim without enough trades', () => {
    expect(buildReportCard({ month: '2026-11', marketType: 'Forex', trades: [], now: NOW }).headline)
      .toBe('No trades logged this month');
    expect(buildReportCard({ month: '2026-11', marketType: 'Forex', trades: [t(10), t(20)], now: NOW }).headline)
      .toBe('Log a few more trades to see what emotions cost you');
    // A real cost is still shown, even on a thin month.
    expect(buildReportCard({ month: '2026-11', marketType: 'Forex', trades: [t(-90, { emotionalTags: ['Revenge'] })], now: NOW }).headline)
      .toBe('Emotions cost you $90');
  });

  test('missing data stays null, never a made-up number', () => {
    const c = buildReportCard({ month: '2026-11', marketType: 'Forex', trades: [t(10)], now: NOW });
    expect(c.insufficient).toBe(true);
    expect(c.mindScore).toBeNull();
    expect(c.mindScoreChange).toBeNull();
    expect(c.disciplinePct).toBeNull();
    const firstMonth = buildReportCard({ month: '2026-11', marketType: 'Forex', trades: TRADES, mindScore: 60, previousMindScore: null, now: NOW });
    expect(firstMonth.mindScoreChange).toBeNull();
  });

  test('helpers', () => {
    expect(formatMoney(8400, '₹')).toBe('₹8,400');
    expect(formatMoney(184000, '₹')).toBe('₹1,84,000');
    expect(formatMoney(184000, '$')).toBe('$184,000');
    expect(monthLabel('2027-01')).toBe('January 2027');
  });
});
