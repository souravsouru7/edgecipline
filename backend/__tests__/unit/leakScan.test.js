'use strict';

const { LEAK_SCAN } = require('../../config/entitlements');
const { computeLeakScan, mergeTrades, normaliseTrade, parseTradeDate } = require('../../utils/leakScan');

const t = (profit, extra = {}, source = 's', order = 0) => normaliseTrade({ pair: 'NIFTY', profit, ...extra }, source, order);
const list = (rows, source = 's') => rows.map((r, i) => normaliseTrade({ pair: 'NIFTY', ...r }, source, i));

describe('parseTradeDate', () => {
  test('MT5, ISO, Indian formats and time detection', () => {
    expect(parseTradeDate('2026.11.03 14:22')).toMatchObject({ hasTime: true });
    expect(parseTradeDate('2026.11.03 14:22').date.toISOString()).toBe('2026-11-03T14:22:00.000Z');
    expect(parseTradeDate('2026-11-03')).toMatchObject({ hasTime: false });
    expect(parseTradeDate('03/11/2026 09:15').date.toISOString()).toBe('2026-11-03T09:15:00.000Z');
    expect(parseTradeDate('yesterday').date).toBeNull();
    expect(parseTradeDate(null).date).toBeNull();
  });
});

describe('computeLeakScan', () => {
  test('held a loser: only the part above the usual loss counts', () => {
    // losses 100, 100, 100, 500 -> median 100; 500 >= 2x -> extra 400
    const r = computeLeakScan(list([{ profit: 200 }, { profit: -100 }, { profit: -100 }, { profit: -100 }, { profit: -500 }]), LEAK_SCAN);
    expect(r.enoughTrades).toBe(true);
    expect(r.leaks).toHaveLength(1);
    expect(r.leaks[0]).toMatchObject({ kind: 'held_loser', count: 1, cost: 400 });
    expect(r.totalCost).toBe(400);
    expect(r.totalLoss).toBe(800);
  });

  test('revenge: bigger trade right after a loss, same pair and day', () => {
    const rows = [
      { profit: 50, quantity: 1, tradeDate: '2026.11.03 09:00' },
      { profit: -60, quantity: 1, tradeDate: '2026.11.03 09:30' },
      { profit: -150, quantity: 3, tradeDate: '2026.11.03 09:40' }, // revenge
      { profit: 40, quantity: 1, tradeDate: '2026.11.04 10:00' },
      { profit: -50, quantity: 1, tradeDate: '2026.11.05 10:00' },
    ];
    const r = computeLeakScan(list(rows), LEAK_SCAN);
    const revenge = r.leaks.find((l) => l.kind === 'revenge');
    expect(revenge).toMatchObject({ count: 1, cost: 150 });
    // counted once: not also a held loser
    expect(r.leaks.find((l) => l.kind === 'held_loser')).toBeUndefined();
    expect(r.totalCost).toBe(150);
  });

  test('revenge needs times: date-only trades never count as revenge', () => {
    const rows = [
      { profit: -60, quantity: 1, tradeDate: '2026-11-03' },
      { profit: -70, quantity: 3, tradeDate: '2026-11-03' },
      { profit: 10, quantity: 1, tradeDate: '2026-11-04' },
      { profit: 10, quantity: 1, tradeDate: '2026-11-04' },
      { profit: -65, quantity: 1, tradeDate: '2026-11-05' },
    ];
    expect(computeLeakScan(list(rows), LEAK_SCAN).leaks.find((l) => l.kind === 'revenge')).toBeUndefined();
  });

  test('overtrading: losers after the 5th trade of a day', () => {
    const rows = Array.from({ length: 8 }, (_, i) => ({ profit: i < 5 ? 20 : -30, tradeDate: `2026.11.03 ${10 + i}:00`, pair: `P${i}` }));
    const r = computeLeakScan(list(rows), LEAK_SCAN);
    expect(r.leaks).toEqual([expect.objectContaining({ kind: 'overtrade', count: 3, cost: 90 })]);
  });

  test('too few trades is flagged, no dates is reported', () => {
    const r = computeLeakScan(list([{ profit: -10 }, { profit: 5 }]), LEAK_SCAN);
    expect(r.enoughTrades).toBe(false);
    expect(r.hasDates).toBe(false);
    expect(r.totalCost).toBe(0);
  });

  test('no losses -> nothing leaked', () => {
    const r = computeLeakScan(list([{ profit: 1 }, { profit: 2 }, { profit: 3 }, { profit: 4 }, { profit: 5 }]), LEAK_SCAN);
    expect(r).toMatchObject({ totalCost: 0, leaks: [], losingTrades: 0 });
  });

  test('works the same for $ amounts with decimals', () => {
    const r = computeLeakScan(list([{ profit: -10.5 }, { profit: -10.5 }, { profit: -10.5 }, { profit: -42.25 }, { profit: 30 }]), LEAK_SCAN);
    expect(r.totalCost).toBe(31.75);
  });
});

describe('mergeTrades', () => {
  test('drops a trade another source already has; keeps twins inside one source', () => {
    const shot = list([{ profit: -10, tradeDate: '2026-11-03' }, { profit: -10, tradeDate: '2026-11-03' }], 'img0');
    const journal = list([{ profit: -10, tradeDate: '2026-11-03' }, { profit: 25, tradeDate: '2026-11-04' }], 'journal');
    const merged = mergeTrades([shot, journal]);
    expect(merged).toHaveLength(3);
  });

  test('rows without a profit are dropped', () => {
    expect(normaliseTrade({ pair: 'X', profit: null })).toBeNull();
    expect(t('12.5').profit).toBe(12.5);
  });

  test('equity rows use stockSymbol and sharesQty', () => {
    expect(normaliseTrade({ stockSymbol: 'tcs', sharesQty: 10, profit: -5 })).toMatchObject({ pair: 'TCS', size: 10 });
  });
});
