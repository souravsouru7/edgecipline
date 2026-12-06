'use strict';

const { buildContext, buildFacts, buildPrompt, clip, fallbackDebrief, parseDebrief } = require('../../utils/lossDebrief');

const TRADE = {
  pair: 'EURUSD', type: 'BUY', entryPrice: 1.1, exitPrice: 1.095, stopLoss: 1.098, takeProfit: 1.106,
  quantity: 1, profit: -500, setup: 'Breakout', setupScore: 50,
  setupRules: [{ label: 'Wait for retest', followed: false }, { label: 'Trend aligned', followed: true }],
  emotionalTags: ['Revenge'], mistakeTag: 'Moved stop loss', notes: 'x'.repeat(500),
  effectiveTradeDate: new Date('2026-11-30T12:00:00Z'),
};

test('facts: only what the trade has, R values computed, notes capped', () => {
  const f = buildFacts(TRADE, 'Forex');
  expect(f).toMatchObject({
    market: 'Forex (USD)', instrument: 'EURUSD', side: 'Long', pnl: -500, plannedRR: 3, actualR: -2.5,
    rulesBroken: ['Wait for retest'], rulesFollowed: ['Trend aligned'], emotions: ['Revenge'], mistake: 'Moved stop loss',
  });
  expect(f.notes).toHaveLength(300);
  const bare = buildFacts({ pair: 'NIFTY', profit: -100 }, 'Indian_Market');
  expect(bare).toEqual({ market: 'Indian market (INR)', instrument: 'NIFTY', pnl: -100 });
});

test('context: usual loss, the day so far, streak going in', () => {
  const earlier = [
    { profit: -100, effectiveTradeDate: '2026-11-28T10:00:00Z' },
    { profit: -200, effectiveTradeDate: '2026-11-29T10:00:00Z' },
    { profit: 300, effectiveTradeDate: '2026-11-30T09:00:00Z' },
    { profit: -250, effectiveTradeDate: '2026-11-30T10:00:00Z' },
    { profit: -150, effectiveTradeDate: '2026-11-30T11:00:00Z' },
  ];
  expect(buildContext(TRADE, earlier)).toEqual({
    usualLoss: 175, lossVsUsual: 2.86, tradesEarlierToday: 3, pnlEarlierToday: -100, lossesInARowBefore: 2,
  });
  expect(buildContext({ profit: -10 }, [])).toMatchObject({ usualLoss: null, lossVsUsual: null, lossesInARowBefore: 0 });
});

test('prompt carries the facts and the safety rules', () => {
  const p = buildPrompt(buildFacts(TRADE, 'Forex'), { usualLoss: 175 });
  expect(p).toContain('"mistake":"Moved stop loss"');
  expect(p).toContain('"usualLoss":175');
  expect(p).toMatch(/No buy\/sell signals/);
  expect(p).toMatch(/Return ONLY valid JSON/);
});

test('parse: plain JSON, fenced JSON, extra text, long lines, junk', () => {
  expect(parseDebrief('{"why":"A","next":"B"}')).toEqual({ why: 'A', next: 'B' });
  expect(parseDebrief('```json\n{"why":"A","next":"B"}\n```')).toEqual({ why: 'A', next: 'B' });
  expect(parseDebrief('Sure! {"why":"A","next":"B"} hope it helps')).toEqual({ why: 'A', next: 'B' });
  const long = parseDebrief(JSON.stringify({ why: 'word '.repeat(80), next: 'ok' }));
  expect(long.why.length).toBeLessThanOrEqual(140);
  expect(long.why.endsWith('…')).toBe(true);
  expect(parseDebrief('not json')).toBeNull();
  expect(parseDebrief('{"why":"only one"}')).toBeNull();
  expect(clip('"quoted"')).toBe('quoted');
});

test('fallback lines come from the facts', () => {
  const f = buildFacts(TRADE, 'Forex');
  const fb = fallbackDebrief(f, { lossVsUsual: 2.3, lossesInARowBefore: 2 });
  expect(fb.why).toBe('Mistake tagged: Moved stop loss. This loss was 2.3× your usual. It came after 2 losses in a row.');
  expect(fb.next).toBe("Next trade: set the stop loss before entry and don't move it.");
  const bare = fallbackDebrief(buildFacts({ pair: 'X', profit: -1, stopLoss: 1 }, 'Forex'), { lossesInARowBefore: 0 });
  expect(bare.why).toBe('Not enough detail on this trade to see the cause.');
  expect(bare.next).toMatch(/add a note/);
});
