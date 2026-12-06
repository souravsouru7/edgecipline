'use strict';

// Execution report calculations and tier shaping (Phase 3, T11).

const { computeExecutionReport, shapeExecutionReport, MAX_TABLE_ROWS } = require('../../utils/executionReport');

const day = (n) => new Date(Date.UTC(2026, 10, n, 10));

// Forex: profit stored NET (commission already applied at save time).
const forex = [
  // Long winner that reached its target: entry 1.1000, stop 1.0950, tp 1.1100.
  { _id: 'f1', type: 'BUY', entryPrice: 1.1, stopLoss: 1.095, takeProfit: 1.11, exitPrice: 1.11, profit: 98, commission: -2, swap: 0, strategy: 'Breakout', session: 'London', tradeQuality: 'Great', effectiveTradeDate: day(1) },
  // Long winner closed early: captured 40% of the target distance.
  { _id: 'f2', type: 'BUY', entryPrice: 1.1, stopLoss: 1.095, takeProfit: 1.11, exitPrice: 1.104, profit: 38, commission: -2, swap: 0, strategy: 'Breakout', session: 'London', tradeQuality: 'Average', effectiveTradeDate: day(2) },
  // Short loser that honoured its stop: entry 1.2000, stop 1.2050, exit 1.2050.
  { _id: 'f3', type: 'SELL', entryPrice: 1.2, stopLoss: 1.205, takeProfit: 1.19, exitPrice: 1.205, profit: -52, commission: -2, swap: 0, strategy: 'Reversal', session: 'New York', tradeQuality: 'Poor', effectiveTradeDate: day(3) },
  // Long loser that blew through its stop (exit 2x the stop distance).
  { _id: 'f4', type: 'BUY', entryPrice: 1.1, stopLoss: 1.095, takeProfit: 1.11, exitPrice: 1.09, profit: -102, commission: -2, swap: 0, strategy: 'Reversal', session: 'New York', tradeQuality: '', effectiveTradeDate: day(4) },
  // Breakeven, no stop, no target, no quality, no setup/session.
  { _id: 'f5', type: 'BUY', entryPrice: 1.1, exitPrice: 1.1, profit: 0, commission: 0, swap: 0, riskRewardRatio: '1:2', effectiveTradeDate: day(5) },
  // Not executed (OCR still processing) — excluded entirely.
  { _id: 'f6', type: 'BUY', entryPrice: 1, exitPrice: 2, profit: 1000, status: 'processing', effectiveTradeDate: day(6) },
  // Open / unrecorded profit — counted as a trade, not as closed.
  { _id: 'f7', type: 'SELL', entryPrice: 1.3, stopLoss: 1.31, takeProfit: 1.28, effectiveTradeDate: day(7) },
];

describe('basic calculations', () => {
  const r = computeExecutionReport(forex, { marketType: 'Forex', period: '30d' });

  test('sample excludes non-executed rows; open trades are counted but not closed', () => {
    expect(r.sample).toEqual({ totalTrades: 6, closedTrades: 5, openOrUnrecorded: 1 });
  });

  test('trade-quality distribution, missing ratings counted as unrated', () => {
    expect(r.qualityDistribution.Great).toEqual(expect.objectContaining({ count: 1, winRate: 100, netPnL: 98 }));
    expect(r.qualityDistribution.Poor).toEqual(expect.objectContaining({ count: 1, winRate: 0, netPnL: -52 }));
    expect(r.qualityDistribution.unrated.count).toBe(3);
    expect(r.qualityDistribution.unrated.pct).toBe(50);
  });

  test('average planned R:R uses the direction-checked plan, else the selected ratio', () => {
    // f1,f2,f4: 0.01/0.005 = 2; f3: 0.01/0.005 = 2; f5: field 1:2 = 2; f7: 0.02/0.01 = 2
    expect(r.riskReward).toEqual(expect.objectContaining({ avgPlannedRR: 2, plannedCount: 6 }));
    // realised R: f1 +2, f2 +0.8, f3 -1, f4 -2 → avg -0.05
    expect(r.riskReward.realisedCount).toBe(4);
    expect(r.riskReward.avgRealisedR).toBe(-0.05);
  });

  test('breakeven = stored P&L of exactly zero over closed trades', () => {
    expect(r.breakeven).toEqual({ count: 1, rate: 20, closedTrades: 5 });
  });

  test('cost drag: Forex profit is net, fees = |commission| − swap', () => {
    expect(r.costDrag.totalFees).toBe(8);
    expect(r.costDrag.netPnL).toBe(-18);
    expect(r.costDrag.grossPnL).toBe(-10);
    expect(r.costDrag.feesPerTrade).toBe(1.6);
    expect(r.costDrag.dragPctOfGross).toBe(80);
    expect(r.costDrag.breakdown).toEqual(expect.objectContaining({ commission: -8, swap: 0 }));
  });

  test('cost drag: Indian profit is gross, brokerage + STT come off', () => {
    const indian = computeExecutionReport([
      { _id: 'i1', type: 'BUY', profit: 1000, brokerage: 40, sttTaxes: 10, effectiveTradeDate: day(1) },
      { _id: 'i2', type: 'SELL', profit: -500, brokerage: 40, sttTaxes: 10, effectiveTradeDate: day(2) },
    ], { marketType: 'Indian_Market' });
    expect(indian.costDrag).toEqual(expect.objectContaining({ totalFees: 100, grossPnL: 500, netPnL: 400, dragPctOfGross: 20 }));
    expect(indian.costDrag.breakdown).toEqual(expect.objectContaining({ brokerage: 80, sttTaxes: 20, commission: 0 }));
  });
});

describe('advanced sections', () => {
  const r = computeExecutionReport(forex, { marketType: 'Forex' });

  test('execution by setup and by session', () => {
    const breakout = r.bySetup.find((g) => g.name === 'Breakout');
    expect(breakout).toEqual(expect.objectContaining({ trades: 2, winRate: 100, netPnL: 136, avgPlannedRR: 2, avgRealisedR: 1.4, stopLossSetRate: 100 }));
    const reversal = r.bySetup.find((g) => g.name === 'Reversal');
    expect(reversal).toEqual(expect.objectContaining({ trades: 2, winRate: 0, netPnL: -154, stopRespectedRate: 50 }));
    expect(r.bySetup.find((g) => g.name === 'Untagged').trades).toBe(2);
    expect(r.bySession.find((g) => g.name === 'London').netPnL).toBe(136);
    expect(r.bySession.find((g) => g.name === 'New York').trades).toBe(2);
  });

  test('stop-loss adherence: set rate, losses that honoured the stop vs overshoots', () => {
    expect(r.stopLoss).toEqual({ setCount: 5, setRate: 83.3, evaluatedLosses: 2, respected: 1, respectedRate: 50, overshoots: 1 });
  });

  test('take-profit adherence: winners that reached the target, captured share', () => {
    expect(r.takeProfit).toEqual({ setCount: 5, setRate: 83.3, evaluatedWins: 2, reached: 1, reachedRate: 50, closedEarly: 1, avgTargetCapturedPct: 70 });
  });
});

describe('trade table (Elite data)', () => {
  test('newest first, per-trade execution facts', () => {
    const r = computeExecutionReport(forex, { marketType: 'Forex' });
    expect(r.trades.map((t) => t.id)).toEqual(['f7', 'f5', 'f4', 'f3', 'f2', 'f1']);
    expect(r.trades.find((t) => t.id === 'f4')).toEqual(expect.objectContaining({
      side: 'BUY', setup: 'Reversal', plannedRR: 2, realisedR: -2, stopLossSet: true, stopRespected: false, netPnL: -102, fees: 2, grossPnL: -100,
    }));
    expect(r.trades.find((t) => t.id === 'f2')).toEqual(expect.objectContaining({ targetReached: false, targetCapturedPct: 40 }));
    expect(r.trades.find((t) => t.id === 'f7')).toEqual(expect.objectContaining({ netPnL: null, stopRespected: null }));
    expect(r.tradesTruncated).toBe(false);
  });

  test('the table is capped', () => {
    const many = Array.from({ length: MAX_TABLE_ROWS + 5 }, (_, i) => ({ _id: `t${i}`, type: 'BUY', profit: 1, effectiveTradeDate: new Date(Date.UTC(2026, 0, 1) + i * 60000) }));
    const r = computeExecutionReport(many);
    expect(r.trades).toHaveLength(MAX_TABLE_ROWS);
    expect(r.tradesTruncated).toBe(true);
    expect(r.sample.totalTrades).toBe(MAX_TABLE_ROWS + 5);
  });
});

describe('empty and sparse data', () => {
  test('no trades: every block present, no NaN, nulls where undefined', () => {
    const r = computeExecutionReport([], { marketType: 'Forex', period: '30d' });
    expect(r.sample).toEqual({ totalTrades: 0, closedTrades: 0, openOrUnrecorded: 0 });
    expect(r.riskReward).toEqual({ avgPlannedRR: null, plannedCount: 0, avgRealisedR: null, realisedCount: 0 });
    expect(r.breakeven).toEqual({ count: 0, rate: 0, closedTrades: 0 });
    expect(r.costDrag.dragPctOfGross).toBeNull();
    expect(r.stopLoss.respectedRate).toBeNull();
    expect(r.takeProfit.avgTargetCapturedPct).toBeNull();
    expect(r.bySetup).toEqual([]);
    expect(r.trades).toEqual([]);
    expect(JSON.stringify(r)).not.toMatch(/NaN|Infinity/);
  });

  test('trades without prices or quality fields do not break anything', () => {
    const r = computeExecutionReport([{ _id: 'x', profit: 5 }, { _id: 'y' }], { marketType: 'Forex' });
    expect(r.qualityDistribution.unrated.count).toBe(2);
    expect(r.riskReward.plannedCount).toBe(0);
    expect(r.stopLoss.setCount).toBe(0);
    expect(JSON.stringify(r)).not.toMatch(/NaN|Infinity/);
  });
});

describe('tier shaping', () => {
  const full = computeExecutionReport(forex, { marketType: 'Forex', period: '30d' });

  test('basic: four basic blocks; advanced + detailed sections null; tierLimits says Pro adds', () => {
    const s = shapeExecutionReport(full, 'basic');
    expect(s.level).toBe('basic');
    for (const key of ['qualityDistribution', 'riskReward', 'breakeven', 'costDrag', 'sample']) expect(s[key]).toEqual(full[key]);
    for (const key of ['bySetup', 'bySession', 'stopLoss', 'takeProfit', 'trades', 'tradesTruncated']) expect(s[key]).toBeNull();
    expect(s.tierLimits).toEqual(expect.objectContaining({ level: 'basic', nextLevel: 'advanced', upgradeTier: 'pro', hidden: ['bySetup', 'bySession', 'stopLoss', 'takeProfit', 'trades'] }));
    expect(s.tierLimits.unlocks).toContain('Stop-loss adherence');
  });

  test('advanced: breakdowns and adherence, no trade table; Elite adds it', () => {
    const s = shapeExecutionReport(full, 'advanced');
    expect(s.bySetup).toEqual(full.bySetup);
    expect(s.stopLoss).toEqual(full.stopLoss);
    expect(s.takeProfit).toEqual(full.takeProfit);
    expect(s.trades).toBeNull();
    expect(s.tierLimits).toEqual(expect.objectContaining({ nextLevel: 'detailed', upgradeTier: 'elite', unlocks: ['Trade-by-trade execution table'] }));
  });

  test('detailed: everything; nothing further to unlock', () => {
    const s = shapeExecutionReport(full, 'detailed');
    expect(s.trades).toEqual(full.trades);
    expect(s.tierLimits).toEqual(expect.objectContaining({ level: 'detailed', nextLevel: null, upgradeTier: null, hidden: [], unlocks: [] }));
  });

  test('shaping never mutates the computed report', () => {
    shapeExecutionReport(full, 'basic');
    expect(full.trades.length).toBeGreaterThan(0);
  });
});

describe('cache isolation', () => {
  test('the cache key differs by user, tier, market and period', async () => {
    jest.resetModules();
    const seen = [];
    jest.doMock('../../config/redis', () => ({ isRedisReady: () => true }));
    jest.doMock('../../utils/cacheUtils', () => ({ getTradeCacheVersion: jest.fn().mockResolvedValue('7') }));
    jest.doMock('../../utils/cache', () => ({
      buildCacheKey: (...parts) => { const key = parts.join('|'); seen.push(key); return key; },
      getCache: jest.fn().mockResolvedValue(null),
      setCache: jest.fn().mockResolvedValue(),
    }));
    const cacheMiddleware = require('../../middleware/cacheMiddleware');
    const mw = cacheMiddleware({ namespace: 'reports', scope: 'execution', ttlSeconds: 120 });
    const DAY = 86400000;
    const tier = (t) => ({ subscriptionStatus: 'active', subscriptionPlan: 'monthly', subscriptionExpiry: new Date(Date.now() + 9 * DAY), entitlements: [{ source: 'razorpay', tier: t, startsAt: new Date(Date.now() - DAY), expiresAt: new Date(Date.now() + 9 * DAY) }] });
    const run = (user, query) => mw({ user, query, path: '/execution' }, { json: () => {}, statusCode: 200 }, () => {});
    await run({ _id: 'u1', ...tier('pro') }, { marketType: 'Forex', period: '30d' });
    await run({ _id: 'u2', ...tier('pro') }, { marketType: 'Forex', period: '30d' });
    await run({ _id: 'u1', ...tier('elite') }, { marketType: 'Forex', period: '30d' });
    await run({ _id: 'u1', ...tier('pro') }, { marketType: 'Indian_Market', period: '30d' });
    await run({ _id: 'u1', ...tier('pro') }, { marketType: 'Forex', period: '90d' });
    expect(new Set(seen).size).toBe(5);
    expect(seen[0]).toMatch(/u1/);
    expect(seen[0]).toMatch(/tier=pro/);
    expect(seen[2]).toMatch(/tier=elite/);
    expect(seen[3]).toMatch(/marketType=Indian_Market/);
    expect(seen[4]).toMatch(/period=90d/);
  });
});
