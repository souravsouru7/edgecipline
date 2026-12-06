'use strict';

// Tier shaping of psychology cost and patterns (Phase 3, T6).

const { computePsychologyCost } = require('../../utils/psychologyCost');
const { computePatternDetection } = require('../../utils/patternDetection');
const { PATTERN_MODULES, shapePatterns, shapePatternsFor, shapePsychologyCost, shapePsychologyCostFor } = require('../../utils/tierShaping');

const DAY = 86400000;
const future = () => new Date(Date.now() + 10 * DAY);
const tierUser = (tier) => ({
  subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future(),
  entitlements: [{ source: 'razorpay', tier, startsAt: new Date(Date.now() - DAY), expiresAt: future() }],
});

function trades() {
  const base = Date.UTC(2026, 10, 1);
  const out = [];
  for (let i = 0; i < 30; i += 1) {
    out.push({
      _id: `t${i}`,
      pair: i % 2 ? 'EURUSD' : 'GBPUSD',
      profit: i % 3 === 0 ? -40 - i : 25,
      tradeDate: new Date(base + i * DAY),
      emotionalTags: i % 3 === 0 ? ['FOMO'] : ['Calm'],
      mistakeTag: i % 4 === 0 ? 'Moved stop' : null,
      setupRules: [{ label: 'Wait for close', followed: i % 6 !== 0 }],
      session: i % 2 ? 'London' : 'New York',
      mood: (i % 5) + 1,
      confidence: 'Medium',
      setupScore: 50 + (i % 5) * 10,
    });
  }
  return out;
}

describe('psychology cost', () => {
  const full = computePsychologyCost(trades());

  test('the analysis now carries a capped deep-dive drill-down', () => {
    expect(full.drilldown.emotions[0]).toEqual(expect.objectContaining({ name: 'FOMO' }));
    expect(full.drilldown.emotions[0].trades.length).toBeGreaterThan(0);
    expect(full.drilldown.emotions[0].trades.length).toBeLessThanOrEqual(10);
    expect(full.drilldown.emotions[0].trades[0]).toEqual(expect.objectContaining({ tradeId: expect.any(String), profit: expect.any(Number) }));
    expect(full.drilldown.mistakes[0].name).toBe('Moved stop');
    expect(full.drilldown.rules[0].name).toBe('Wait for close');
  });

  test('basic: totals, score and top 3 leaks only — same keys, empty breakdowns', () => {
    const basic = shapePsychologyCost(full, 'basic');
    expect(basic.psychologyCostScore).toBe(full.psychologyCostScore);
    expect(basic.totalPsychologyCost).toBe(full.totalPsychologyCost);
    expect(basic.topLeaks.length).toBeLessThanOrEqual(3);
    expect(basic.emotionalCosts).toEqual([]);
    expect(basic.mistakeCosts).toEqual([]);
    expect(basic.ruleViolations).toEqual([]);
    expect(basic.behavioralDNA.mostExpensiveEmotion).toBeNull();
    expect(basic).not.toHaveProperty('drilldown');
    expect(basic.tierLimits).toEqual(expect.objectContaining({ level: 'basic', nextLevel: 'full', upgradeTier: 'pro' }));
  });

  test('full: every category, no drill-down', () => {
    const shaped = shapePsychologyCost(full, 'full');
    expect(shaped.emotionalCosts).toEqual(full.emotionalCosts);
    expect(shaped).not.toHaveProperty('drilldown');
    expect(shaped.tierLimits).toEqual(expect.objectContaining({ level: 'full', nextLevel: 'deep', upgradeTier: 'elite' }));
  });

  test('deep: unchanged, drill-down included', () => {
    expect(shapePsychologyCost(full, 'deep')).toBe(full);
  });

  test.each([
    [{}, 'basic'],
    [tierUser('starter'), 'basic'],
    [tierUser('pro'), 'full'],
    [tierUser('elite'), 'deep'],
  ])('per user: %# resolves to %s', (user, level) => {
    const shaped = shapePsychologyCostFor(user, full);
    if (level === 'deep') expect(shaped).toHaveProperty('drilldown');
    else expect(shaped.tierLimits.level).toBe(level);
  });

  test('null / insufficient inputs pass through untouched', () => {
    expect(shapePsychologyCost(null, 'basic')).toBeNull();
  });
});

describe('patterns', () => {
  const patterns = computePatternDetection(trades(), 'Forex');

  test('basic: summary and rankings kept, modules nulled (the shape the app already renders for low data)', () => {
    const basic = shapePatterns(patterns, 'basic');
    expect(basic.summary).toEqual(patterns.summary);
    expect(basic.rankings).toEqual(patterns.rankings);
    for (const module of PATTERN_MODULES) expect(basic[module]).toBeNull();
    expect(basic.aiContext).toBeNull();
    expect(basic.tierLimits).toEqual(expect.objectContaining({ level: 'basic', upgradeTier: 'pro' }));
  });

  test('advanced (Pro and Elite): unchanged', () => {
    expect(shapePatternsFor(tierUser('pro'), patterns)).toBe(patterns);
    expect(shapePatternsFor(tierUser('elite'), patterns)).toBe(patterns);
    expect(shapePatternsFor({}, patterns).tierLimits.level).toBe('basic');
  });
});

describe('cache keys vary by tier', () => {
  test('the same user on two tiers gets two different cache keys', async () => {
    jest.resetModules();
    const seen = [];
    jest.doMock('../../config/redis', () => ({ isRedisReady: () => true }));
    jest.doMock('../../utils/cacheUtils', () => ({ getTradeCacheVersion: jest.fn().mockResolvedValue('1') }));
    jest.doMock('../../utils/cache', () => ({
      buildCacheKey: (...parts) => { const key = parts.join('|'); seen.push(key); return key; },
      getCache: jest.fn().mockResolvedValue(null),
      setCache: jest.fn().mockResolvedValue(),
    }));
    const cacheMiddleware = require('../../middleware/cacheMiddleware');
    const mw = cacheMiddleware({ namespace: 'analytics', scope: 'snapshot' });
    const run = (user) => mw({ user: { _id: 'u1', ...user }, query: {}, path: '/snapshot' }, { json: () => {}, statusCode: 200 }, () => {});
    await run(tierUser('starter'));
    await run(tierUser('elite'));
    expect(seen[0]).toContain('tier=starter');
    expect(seen[1]).toContain('tier=elite');
    expect(seen[0]).not.toBe(seen[1]);
  });
});
