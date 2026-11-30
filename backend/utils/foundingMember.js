"use strict";

// Founding Member read helpers (build-plan job 14). Pure: computed from the
// user document the caller already has, no database read.

const toMs = (v) => (v ? new Date(v).getTime() : NaN);

function priceLockActive(user, now = Date.now()) {
  const until = toMs(user?.foundingMember?.lockedUntil);
  return Number.isFinite(until) && until > new Date(now).getTime();
}

/** The founder's locked monthly price (INR) for `tier`, or null. */
function lockedPriceFor(user, tier, now = Date.now()) {
  if (!priceLockActive(user, now)) return null;
  const price = Number(user.foundingMember.lockedPrices?.[tier]);
  return Number.isFinite(price) && price > 0 ? price : null;
}

/** Status-API shape: { seat, since, lockedUntil, priceLocked } or null. */
function foundingMemberPayload(user, now = Date.now()) {
  const fm = user?.foundingMember;
  if (!fm?.seat) return null;
  return {
    seat: fm.seat,
    since: fm.since ? new Date(fm.since).toISOString() : null,
    lockedUntil: fm.lockedUntil ? new Date(fm.lockedUntil).toISOString() : null,
    priceLocked: priceLockActive(user, now),
  };
}

function addMonthsUtc(date, months) {
  const d = new Date(date);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

module.exports = { addMonthsUtc, foundingMemberPayload, lockedPriceFor, priceLockActive };
