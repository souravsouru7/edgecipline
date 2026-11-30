'use strict';

const { TILT_GUARD } = require('../../config/entitlements');
const { computeTiltGuard, currentStreak } = require('../../utils/tiltGuard');

// Past streak: two losses then the next trade.
const past = (next) => [-50, -50, next, 100];

test('rule lives in the entitlements config; Pro+ only', () => {
  const { ENTITLEMENT_MATRIX } = require('../../config/entitlements');
  expect(TILT_GUARD).toMatchObject({ streakLosses: 2, sampleSize: 5, minSamples: 3, perDay: 3 });
  expect(ENTITLEMENT_MATRIX.free.features.tiltGuard).toBe(false);
  expect(ENTITLEMENT_MATRIX.starter.features.tiltGuard).toBe(false);
  expect(ENTITLEMENT_MATRIX.pro.features.tiltGuard).toBe(true);
  expect(ENTITLEMENT_MATRIX.elite.features.tiltGuard).toBe(true);
});

test('fires on 2 losses in a row with the user\'s own history', () => {
  const trades = [...past(-1000), ...past(-2000), ...past(-2700), -300, -400];
  const w = computeTiltGuard(trades, TILT_GUARD, '₹');
  expect(w).toMatchObject({
    streak: 2, title: '2 losses in a row.', samples: 3, lostCount: 3, avgNext: -1900, dataBacked: true,
    text: 'Last 3 times, your next trade lost ₹1,900 avg. Take a break.',
  });
});

test('counts a longer streak; does not fire after loss -> win or a single loss', () => {
  expect(computeTiltGuard([100, -1, -2, -3], TILT_GUARD, '$').title).toBe('3 losses in a row.');
  expect(computeTiltGuard([-1, -2, 5], TILT_GUARD, '$')).toBeNull();
  expect(computeTiltGuard([5, -2], TILT_GUARD, '$')).toBeNull();
  expect(currentStreak([1, -1, -1])).toBe(2);
});

test('only the last 5 past streaks count', () => {
  const old = [...past(5000), ...past(5000)]; // older wins, outside the window
  const recent = [-100, -200, -300, -400, -500].flatMap((n) => past(n));
  const w = computeTiltGuard([...old, ...recent, -10, -10], TILT_GUARD, '$');
  expect(w).toMatchObject({ samples: 5, avgNext: -300, text: 'Last 5 times, your next trade lost $300 avg. Take a break.' });
});

test('not enough history -> general warning', () => {
  const w = computeTiltGuard([...past(-100), -1, -1], TILT_GUARD, '₹');
  expect(w).toMatchObject({ dataBacked: false, samples: 1, avgNext: null });
  expect(w.text).toMatch(/15-minute break/);
});

test('user usually wins after a streak -> nothing', () => {
  expect(computeTiltGuard([...past(500), ...past(800), ...past(-100), -1, -1], TILT_GUARD, '₹')).toBeNull();
});

test('the current streak is never its own history; objects with profit work', () => {
  // 5 losses now and no earlier streak: history is empty, not "next lost".
  const w = computeTiltGuard([10, -1, -1, -1, -1, -1].map((profit) => ({ profit })), TILT_GUARD, '$');
  expect(w).toMatchObject({ streak: 5, samples: 0, dataBacked: false });
});
