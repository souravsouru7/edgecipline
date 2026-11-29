'use strict';

// Weekly report tier helpers (Phase 3, T8): pure scoping and prompt scope.

const tiers = require('../../utils/weeklyReportTiers');

const snapshot = {
  counts: { totalTrades: 12 },
  pnl: { net: 10 },
  rates: { winRatePct: 50 },
  breakdowns: { topStrategies: [1, 2, 3, 4, 5], topSessions: [1, 2, 3, 4] },
  psychology: { totalTrackedTrades: 8, psychologyScore: 61, mood: { average: 3 }, scoreBreakdown: { planAdherencePct: 40 }, topConfidence: [1], topEmotionalTags: [1, 2, 3, 4, 5] },
  psychologyCost: { totalEmotionCost: -120 },
  patterns: { topNegative: [] },
  dna: { bestSession: {} },
  selfAwareness: { score: 70 },
  tradeQualityAnalysis: {},
  timeline: [],
  priorWeek: { counts: { totalTrades: 5 }, deltas: { net: 3, winRatePct: 2 } },
  source: { analyticsSnapshotCache: { version: '9' } },
};

const feedback = {
  summary: 's', psychologyFeedback: 'p',
  mistakes: [1, 2, 3, 4], improvements: [1, 2, 3], nextWeekChecklist: [1, 2, 3, 4, 5, 6, 7],
  deepInsights: { weekOverWeek: 'w' },
};

describe('snapshot scope', () => {
  test('basic: performance breakdown + psychology summary only', () => {
    const s = tiers.scopeSnapshotForLevel(snapshot, 'basic');
    for (const key of ['psychologyCost', 'patterns', 'dna', 'selfAwareness', 'tradeQualityAnalysis', 'timeline', 'priorWeek']) {
      expect(s).not.toHaveProperty(key);
    }
    expect(s.counts).toEqual(snapshot.counts);
    expect(s.breakdowns.topStrategies).toHaveLength(3);
    expect(s.psychology).toEqual({ totalTrackedTrades: 8, psychologyScore: 61, mood: { average: 3 }, topEmotionalTags: [1, 2, 3] });
    expect(s.source).toEqual(snapshot.source);
  });
  test('full: everything but the prior-week comparison', () => {
    const s = tiers.scopeSnapshotForLevel(snapshot, 'full');
    expect(s).not.toHaveProperty('priorWeek');
    expect(s.psychologyCost).toEqual(snapshot.psychologyCost);
    expect(s.psychology).toEqual(snapshot.psychology);
  });
  test('deep: unchanged', () => {
    expect(tiers.scopeSnapshotForLevel(snapshot, 'deep')).toBe(snapshot);
  });
});

describe('feedback scope', () => {
  test('basic trims to 2 / 2 / 3 and drops deep insights', () => {
    const f = tiers.scopeFeedbackForLevel(feedback, 'basic');
    expect(f.mistakes).toHaveLength(2);
    expect(f.improvements).toHaveLength(2);
    expect(f.nextWeekChecklist).toHaveLength(3);
    expect(f).not.toHaveProperty('deepInsights');
  });
  test('full keeps the complete answer without deep insights', () => {
    const f = tiers.scopeFeedbackForLevel(feedback, 'full');
    expect(f.mistakes).toHaveLength(4);
    expect(f).not.toHaveProperty('deepInsights');
  });
  test('deep keeps deep insights', () => {
    expect(tiers.scopeFeedbackForLevel(feedback, 'deep').deepInsights).toEqual({ weekOverWeek: 'w' });
  });
});

describe('cooldown, ranks, versions', () => {
  test('cooldowns: 7 days basic, 24h full and deep', () => {
    expect(tiers.cooldownHoursFor('basic')).toBe(168);
    expect(tiers.cooldownHoursFor('full')).toBe(24);
    expect(tiers.cooldownHoursFor('deep')).toBe(24);
    expect(tiers.cooldownHoursFor('nonsense')).toBe(168);
  });
  test('pre-tier reports rank as full', () => {
    expect(tiers.levelRank(null)).toBe(tiers.levelRank('full'));
    expect(tiers.levelRank('basic')).toBeLessThan(tiers.levelRank('full'));
    expect(tiers.levelRank('deep')).toBeGreaterThan(tiers.levelRank('full'));
  });
  test('prompt version carries the level', () => {
    expect(tiers.promptVersionFor('deep')).toBe(`weekly-v${tiers.WEEKLY_REPORT_VERSION}-deep`);
  });
  test('prompt scope: none for full (pre-tier prompt), overview for basic, deepInsights for deep', () => {
    expect(tiers.promptScopeBlock('full')).toBe('');
    expect(tiers.promptScopeBlock('basic')).toMatch(/exactly 3 checklist items/);
    expect(tiers.promptScopeBlock('deep')).toMatch(/deepInsights/);
  });
  test('deep insight normalisation caps and filters', () => {
    const n = tiers.normalizeDeepInsights({ behaviouralInsights: [{}, {}, {}, {}, {}, {}, 'x'], setupReview: 'bad' });
    expect(n.behaviouralInsights).toHaveLength(5);
    expect(n.setupReview).toEqual([]);
    expect(n.weekOverWeek).toBe('');
  });
});

describe('prompt (same model, scope only)', () => {
  test('the deep prompt asks for deepInsights and a larger output budget; full is unchanged', async () => {
    jest.resetModules();
    const calls = [];
    jest.doMock('../../utils/geminiCircuit', () => ({
      guardedCall: async ({ call, model }) => { calls.push({ model }); return call(); },
    }));
    const generateContent = jest.fn(async () => ({ response: { text: () => JSON.stringify({ summary: 'ok', deepInsights: { weekOverWeek: 'up', behaviouralInsights: [{ title: 't' }] } }) } }));
    jest.doMock('@google/generative-ai', () => ({
      GoogleGenerativeAI: jest.fn(() => ({ getGenerativeModel: () => ({ generateContent }) })),
    }));
    process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || 'test-key';
    const { generateWeeklyFeedback } = require('../../services/geminiService');

    const deep = await generateWeeklyFeedback({ snapshot: { counts: { totalTrades: 12 } }, weekLabel: 'w', level: 'deep' });
    const deepReq = generateContent.mock.calls[0][0];
    expect(deepReq.contents[0].parts[0].text).toMatch(/"deepInsights"/);
    expect(deepReq.generationConfig.maxOutputTokens).toBe(6144);
    expect(deep.feedback.deepInsights.behaviouralInsights).toHaveLength(1);

    const full = await generateWeeklyFeedback({ snapshot: { counts: { totalTrades: 12 } }, weekLabel: 'w', level: 'full' });
    const fullReq = generateContent.mock.calls[1][0];
    expect(fullReq.contents[0].parts[0].text).not.toMatch(/deepInsights|REPORT SCOPE/);
    expect(fullReq.generationConfig.maxOutputTokens).toBe(4096);
    expect(full.feedback).not.toHaveProperty('deepInsights');
    expect(calls[0].model).toBe(calls[1].model);
  });
});
