'use strict';

const { classifyUser, parseCsv, toCsv, parseArgs } = require('../../scripts/entitlementLedgerBaseline');
const { computeRazorpayExpiry, DAY_MS } = require('../../services/entitlementLedgerService');

const NOW = new Date(Date.UTC(2026, 10, 29));
const plusDays = (d) => new Date(NOW.getTime() + d * DAY_MS);

describe('entitlement baseline classification', () => {
  test('equal within tolerance', () => {
    expect(classifyUser({ currentExpiry: plusDays(10), ledgerExpiry: new Date(plusDays(10).getTime() + 30000), now: NOW }).bucket).toBe('equal');
    expect(classifyUser({ currentExpiry: null, ledgerExpiry: null, now: NOW }).bucket).toBe('equal');
  });

  test('active surplus (past admin extension) proposes a baseline that reproduces the stored expiry', () => {
    const ledgerExpiry = plusDays(10);
    const currentExpiry = plusDays(25); // 15 days granted by an unrecorded admin extend
    const { bucket, proposedDays } = classifyUser({ currentExpiry, ledgerExpiry, now: NOW });
    expect(bucket).toBe('surplus_active');
    expect(proposedDays).toBeCloseTo(15, 6);
    // Fold the existing ledger (one 30d payment ending at +10) plus the baseline.
    const grants = [{ at: plusDays(-20), days: 30 }, { at: NOW, days: proposedDays }];
    expect(computeRazorpayExpiry({ grants }).getTime()).toBeCloseTo(currentExpiry.getTime(), -2);
  });

  test('active surplus when the ledger has nothing or has already lapsed starts from now', () => {
    const r1 = classifyUser({ currentExpiry: plusDays(7), ledgerExpiry: null, now: NOW });
    expect(r1).toEqual({ bucket: 'surplus_active', proposedDays: expect.closeTo(7, 6) });
    const r2 = classifyUser({ currentExpiry: plusDays(7), ledgerExpiry: plusDays(-3), now: NOW });
    expect(r2.proposedDays).toBeCloseTo(7, 6);
    const folded = computeRazorpayExpiry({ grants: [{ at: plusDays(-33), days: 30 }, { at: NOW, days: r2.proposedDays }] });
    expect(folded.getTime()).toBeCloseTo(plusDays(7).getTime(), -2);
  });

  test('surplus already in the past has no entitlement impact', () => {
    expect(classifyUser({ currentExpiry: plusDays(-1), ledgerExpiry: plusDays(-20), now: NOW }).bucket).toBe('surplus_expired');
  });

  test('deficit is never auto-fixed', () => {
    expect(classifyUser({ currentExpiry: plusDays(5), ledgerExpiry: plusDays(20), now: NOW })).toEqual({ bucket: 'deficit', proposedDays: null });
  });

  test('active paid plan with null expiry is flagged for manual review', () => {
    expect(classifyUser({ currentExpiry: null, ledgerExpiry: plusDays(3), currentStatus: 'active', plan: 'monthly', now: NOW }).bucket)
      .toBe('unlimited_null_expiry');
  });
});

describe('baseline CSV and args', () => {
  test('CSV round-trips, including quoted cells', () => {
    const rows = [{ userId: 'u1', bucket: 'surplus_active', currentExpiry: '2026-12-01T00:00:00.000Z', ledgerExpiry: '', currentStatus: 'active', plan: 'a,b', payments: 1, adjustments: 0, proposedDays: '2.000000' }];
    const parsed = parseCsv(toCsv(rows));
    expect(parsed[0]).toEqual(expect.objectContaining({ userId: 'u1', plan: 'a,b', proposedDays: '2.000000' }));
  });

  test('dry-run is the default; apply needs the flag', () => {
    expect(parseArgs([]).apply).toBe(false);
    expect(parseArgs(['--apply', '--input=x.csv'])).toEqual({ apply: true, input: 'x.csv' });
  });
});
