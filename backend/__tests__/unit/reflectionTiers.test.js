'use strict';

// Reflection tier helpers and the insight prompt (Phase 3, T9).

const tiers = require('../../utils/reflectionTiers');

const weekly = { score: 72, completionRate: 86, submittedDays: 6, skippedDays: 1, window: 7, breakdown: { plan: 8, repeat: 7, mood: 6, completion: 86 } };

// Newest first, as getRecentReflections returns them.
const history = [
  { day: '2026-11-28', followedPlan: 'no', mood: 2, improvement: 'wait for confirmation candle' },
  { day: '2026-11-27', followedPlan: 'partly', mood: 2, improvement: 'wait longer before entry' },
  { day: '2026-11-26', followedPlan: 'yes', mood: 4, improvement: 'size down' },
  { day: '2026-11-25', followedPlan: 'yes', mood: 5, improvement: '' },
  { day: '2026-11-24', followedPlan: 'yes', mood: 4, improvement: '', skipped: false },
  { day: '2026-11-23', skipped: true },
];

describe('weekly shaping (live, follows the current tier)', () => {
  test('basic withholds the breakdown and says what Pro adds', () => {
    const shaped = tiers.shapeWeeklyForLevel(weekly, 'basic');
    expect(shaped.score).toBe(72);
    expect(shaped.completionRate).toBe(86);
    expect(shaped.breakdown).toBeNull();
    expect(shaped.tierLimits).toEqual(expect.objectContaining({ level: 'basic', nextLevel: 'full', upgradeTier: 'pro' }));
  });
  test.each(['full', 'advanced'])('%s keeps the full breakdown', (level) => {
    expect(tiers.shapeWeeklyForLevel(weekly, level)).toBe(weekly);
  });
});

describe('behaviour block (Elite)', () => {
  test('reads trend, mood split, repeated theme and days since off-plan', () => {
    const b = tiers.buildBehaviour(history);
    expect(b.sampleDays).toBe(5);
    expect(b.planTrend.direction).toBe('slipping');
    expect(b.moodOnPlan).toBeGreaterThan(b.moodOffPlan);
    expect(b.topImprovementTheme).toEqual({ word: 'wait', days: 2 });
    expect(b.daysSinceOffPlan).toBe(0);
  });
  test('empty history is safe', () => {
    expect(tiers.buildBehaviour([]).sampleDays).toBe(0);
    expect(tiers.buildFallbackPatternInsight([])).toBe('');
  });
  test('deterministic pattern fallback uses real numbers', () => {
    expect(tiers.buildFallbackPatternInsight(history)).toMatch(/slipped from \d+(\.\d)?% to \d+(\.\d)?%/);
  });
});

describe('input hash', () => {
  const r = { followedPlan: 'yes', mood: 4, confidence: 3, wouldRepeat: 'yes', improvement: ' size down ' };
  const c = { tradeCount: 2, grossPnL: 40, followedChecklist: true };
  test('stable for the same answers, changes when an answer or the day context changes', () => {
    expect(tiers.inputHash(r, c)).toBe(tiers.inputHash({ ...r, improvement: 'size down' }, c));
    expect(tiers.inputHash(r, c)).not.toBe(tiers.inputHash({ ...r, mood: 5 }, c));
    expect(tiers.inputHash(r, c)).not.toBe(tiers.inputHash(r, { ...c, tradeCount: 3 }));
  });
});

describe('mentor priorities', () => {
  test('leak, mission and streak, at most 3, only real numbers', () => {
    const p = tiers.buildAdvancedPriorities({ streak: 6, topLeak: { name: 'FOMO', netPnL: -230.4 }, mission: { name: 'Stop-loss on every trade', progress: 3, target: 5 } });
    expect(p).toEqual([
      'Guard against FOMO: it has cost 230 over the last 30 days.',
      'Mission: Stop-loss on every trade (3/5).',
      'Keep your 6-day journal streak alive: log every trade today.',
    ]);
    expect(tiers.buildAdvancedPriorities({})).toEqual([]);
    expect(tiers.buildAdvancedPriorities({ topLeak: { name: 'x', netPnL: 10 } })).toEqual([]);
  });
  test('the leak shows its market money sign, never a bare number', () => {
    expect(tiers.buildAdvancedPriorities({ topLeak: { name: 'Revenge', netPnL: -828.2, currency: '$' } })[0])
      .toBe('Guard against Revenge: it has cost $828 over the last 30 days.');
    expect(tiers.buildAdvancedPriorities({ topLeak: { name: 'FOMO', netPnL: -123456, currency: '₹' } })[0])
      .toBe('Guard against FOMO: it has cost ₹1,23,456 over the last 30 days.');
  });
});

describe('insight prompt (same model; scope only)', () => {
  let generateContent;
  let svc;
  beforeEach(() => {
    jest.resetModules();
    generateContent = jest.fn();
    jest.doMock('../../config', () => ({ appConfig: { ai: { geminiApiKey: 'k' } } }));
    jest.doMock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));
    jest.doMock('../../utils/aiUsage', () => ({ isOverDailyBudget: jest.fn().mockResolvedValue(true) }));
    jest.doMock('../../utils/geminiCircuit', () => ({ guardedCall: ({ call }) => call() }));
    jest.doMock('@google/generative-ai', () => ({
      GoogleGenerativeAI: jest.fn(() => ({ getGenerativeModel: ({ model }) => ({ model, generateContent }) })),
    }));
    svc = require('../../services/reflectionInsightService');
  });
  const reflection = { followedPlan: 'yes', mood: 4 };
  const context = { hadTrades: true, tradeCount: 2, grossPnL: 30 };

  test('basic and full send the identical original prompt (200 tokens, plain text)', async () => {
    generateContent.mockResolvedValue({ response: { text: () => 'Plan held. Same process tomorrow.' } });
    // Over budget: a basic (free) insight falls back without a call...
    const basicOverBudget = await svc.generateInsight({ reflection, context, day: 'd', level: 'basic' });
    expect(basicOverBudget.model).toBe('fallback-static');
    expect(generateContent).not.toHaveBeenCalled();
    // ...paid levels keep calling the model.
    const full = await svc.generateInsight({ reflection, context, day: 'd', level: 'full' });
    expect(full).toEqual(expect.objectContaining({ insight: 'Plan held. Same process tomorrow.', fallback: false, patternInsight: '' }));
    const req = generateContent.mock.calls[0][0];
    expect(req.generationConfig.maxOutputTokens).toBe(200);
    expect(req.generationConfig.responseMimeType).toBeUndefined();
    expect(req.contents[0].parts[0].text).toMatch(/Return plain text only/);
    expect(req.contents[0].parts[0].text).not.toMatch(/Recent reflections/);
  });

  test('advanced adds history to the same call and returns the pattern line', async () => {
    generateContent.mockResolvedValue({ response: { text: () => JSON.stringify({ insight: 'Good day.', patternInsight: 'Plan adherence slipped late in the week.' }) } });
    const out = await svc.generateInsight({ reflection, context, day: 'd', level: 'advanced', history });
    expect(generateContent).toHaveBeenCalledTimes(1);
    const req = generateContent.mock.calls[0][0];
    expect(req.generationConfig).toEqual(expect.objectContaining({ maxOutputTokens: 400, responseMimeType: 'application/json' }));
    expect(req.contents[0].parts[0].text).toMatch(/Recent reflections JSON/);
    expect(req.contents[0].parts[0].text).toMatch(/2026-11-27/);
    expect(out).toEqual(expect.objectContaining({ insight: 'Good day.', patternInsight: 'Plan adherence slipped late in the week.', fallback: false }));
  });

  test('advanced tolerates a non-JSON answer', async () => {
    generateContent.mockResolvedValue({ response: { text: () => 'Just one line.' } });
    const out = await svc.generateInsight({ reflection, context, day: 'd', level: 'advanced', history });
    expect(out).toEqual(expect.objectContaining({ insight: 'Just one line.', patternInsight: '', fallback: false }));
  });

  test('a provider failure is flagged errored and still returns a deterministic fallback', async () => {
    generateContent.mockRejectedValue(new Error('timeout'));
    const out = await svc.generateInsight({ reflection, context, day: 'd', level: 'advanced', history });
    expect(out).toEqual(expect.objectContaining({ fallback: true, errored: true, model: 'fallback-error' }));
    expect(out.patternInsight).toMatch(/slipped/);
  });

  test('legacy callers (premium flag only) still work', async () => {
    generateContent.mockResolvedValue({ response: { text: () => 'ok line' } });
    const out = await svc.generateInsight({ reflection, context, day: 'd', premium: true });
    expect(out.insight).toBe('ok line');
  });
});
