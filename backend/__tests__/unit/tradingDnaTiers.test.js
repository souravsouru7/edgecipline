'use strict';

// Trading DNA tier variants (Phase 3, T7): basic / full / multi_period decide
// what is stored and how often it can be rebuilt; Elite gets the cross-period
// comparison. Stored reports are never re-shaped at read time.

jest.mock('../../queues/tradingDnaQueue', () => ({
  enqueueTradingDnaJob: jest.fn().mockResolvedValue({ jobId: 'job-1', state: 'waiting' }),
  getTradingDnaJobSnapshot: jest.fn(),
}));
jest.mock('../../repositories/tradingDnaReport.repository', () => ({
  findRecentlyGenerated: jest.fn().mockResolvedValue(null),
  findLatest: jest.fn(),
}));
jest.mock('../../utils/cacheUtils', () => ({ getTradeCacheVersion: jest.fn() }));
jest.mock('../../services/analyticsSnapshotService', () => ({}));
jest.mock('../../utils/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } }));

const repo = require('../../repositories/tradingDnaReport.repository');
const svc = require('../../services/tradingDnaService');

const DAY = 86400000;
const future = () => new Date(Date.now() + 10 * DAY);
const tierUser = (tier) => ({
  _id: 'u1',
  subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: future(),
  entitlements: [{ source: 'razorpay', tier, startsAt: new Date(Date.now() - DAY), expiresAt: future() }],
});

const dna = {
  identity: { archetype: 'Patient sniper' },
  strengths: ['a', 'b', 'c', 'd', 'e'],
  weaknesses: ['w1', 'w2', 'w3', 'w4'],
  blindSpots: ['x'],
  behaviorPatterns: ['p'],
  improvementPriorities: ['i1', 'i2', 'i3'],
  coachSummary: 'summary',
  confidenceNote: 'note',
};
const bundle = { sample: { trades: 40 }, performance: {}, monthlyEvolution: [1], quarterlyComparison: { q: 1 } };

describe('scoping', () => {
  test('basic keeps the overview only', () => {
    const s = svc.scopeDnaForLevel(dna, 'basic');
    expect(s.identity).toEqual(dna.identity);
    expect(s.strengths).toHaveLength(3);
    expect(s.weaknesses).toHaveLength(3);
    expect(s.blindSpots).toEqual([]);
    expect(s.behaviorPatterns).toEqual([]);
    expect(s.improvementPriorities).toEqual(['i1']);
    expect(s.coachSummary).toBe('summary');
  });
  test('full and multi_period keep the complete AI output', () => {
    expect(svc.scopeDnaForLevel(dna, 'full')).toBe(dna);
    expect(svc.scopeDnaForLevel(dna, 'multi_period')).toBe(dna);
  });
  test('only multi_period keeps the evolution / comparison blocks', () => {
    for (const level of ['basic', 'full']) {
      const b = svc.scopeBundleForLevel(bundle, level);
      expect(b).not.toHaveProperty('monthlyEvolution');
      expect(b).not.toHaveProperty('quarterlyComparison');
      expect(b.sample).toEqual(bundle.sample);
    }
    expect(svc.scopeBundleForLevel(bundle, 'multi_period')).toBe(bundle);
  });
});

describe('lockout window by tier', () => {
  beforeEach(() => jest.clearAllMocks());
  test.each([
    ['starter', 7 * 24],
    ['pro', 24],
    ['elite', 24],
  ])('%s: rebuild window %i hours', async (tier, hours) => {
    const before = Date.now();
    await svc.enqueueGeneration({ userId: 'u1', user: tierUser(tier) });
    const since = repo.findRecentlyGenerated.mock.calls[0][3];
    const windowHours = (before - since.getTime()) / 3600000;
    expect(Math.round(windowHours)).toBe(hours);
  });
  test('a Starter report built 2 days ago blocks a rebuild (409)', async () => {
    repo.findRecentlyGenerated.mockResolvedValueOnce({ _id: 'r1', dataVersion: '1' });
    await expect(svc.enqueueGeneration({ userId: 'u1', user: tierUser('starter') })).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe('Elite comparison', () => {
  beforeEach(() => jest.clearAllMocks());
  test.each(['starter', 'pro'])('%s gets 403 TIER_REQUIRED', async (tier) => {
    await expect(svc.comparePeriods({ user: tierUser(tier) })).rejects.toMatchObject({ statusCode: 403, errorCode: 'TIER_REQUIRED' });
    expect(repo.findLatest).not.toHaveBeenCalled();
  });
  test('Elite gets every period, missing periods marked', async () => {
    repo.findLatest.mockImplementation(async (_u, _m, period) => (period === '90d' || period === 90 || String(period).startsWith('9')
      ? null
      : { _id: `r-${period}`, ai: dna, bundle, updatedAt: new Date() }));
    const out = await svc.comparePeriods({ user: tierUser('elite') });
    expect(out.periods.length).toBeGreaterThanOrEqual(2);
    const present = out.periods.filter((p) => p.reportId);
    expect(present.length).toBeGreaterThan(0);
    expect(present[0].strengths).toHaveLength(3);
    expect(present[0].archetype).toBe('Patient sniper');
  });
});
