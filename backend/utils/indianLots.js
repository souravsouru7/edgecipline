"use strict";

// Lot sizes of the Indian index options: the only list on the server. The app
// has the same list in frontend/features/trade/lib/indianLots.mjs; a test
// there fails when the two differ.
//
// Exchanges change these about once a year, for contracts from a given expiry
// month on. Add the new size as another row with its `from` expiry; never
// overwrite the old row, because trades on older expiries still need it.
//   NSE circular FAOP/70616 (3 Oct 2025), all expiries of 2026.
//   SENSEX 20 -> 25 from January 2027 expiries (BSE notice of 30 Sep 2026).
const INDEX_LOTS = Object.freeze([
  // Longest names first: "NIFTY" is part of most of the others.
  { name: "MIDCPNIFTY", sizes: [{ size: 120 }], old: [50] },
  { name: "BANKNIFTY", sizes: [{ size: 30 }], old: [15] },
  { name: "FINNIFTY", sizes: [{ size: 60 }], old: [25] },
  { name: "NIFTYNXT", sizes: [{ size: 25 }], old: [] },
  { name: "NIFTYNEXT", sizes: [{ size: 25 }], old: [] },
  { name: "NIFTY", sizes: [{ size: 65 }], old: [25] },
  { name: "BANKEX", sizes: [{ size: 30 }], old: [15] },
  { name: "SENSEX", sizes: [{ size: 20 }, { from: "2027-01-01", size: 25 }], old: [10] },
]);

function toNumber(value) {
  if (value == null || value === "") return null;
  const n = typeof value === "string" ? Number(value.replace(/,/g, "").trim()) : Number(value);
  return Number.isFinite(n) ? n : null;
}

function dayOf(value) {
  if (!value) return "";
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
}

/** The index an option is on, or null for a stock (or an index we don't list). */
function indexOf(underlyingOrPair) {
  const raw = String(underlyingOrPair || "").toUpperCase();
  // SENSEX 50 is a different index from SENSEX, with its own lot size.
  if (/SENSEX\s?50(?!\d)/.test(raw)) return null;
  const letters = raw.replace(/[^A-Z]/g, "");
  return INDEX_LOTS.find((row) => letters.includes(row.name)) || null;
}

/**
 * Units in one lot for this contract, or null when we don't know (stocks).
 * @param {string} underlyingOrPair "NIFTY", "BANK NIFTY", "NIFTY 26000 CE"
 * @param {Date|string} [day] expiry date; the trade date when there is none
 */
function lotSizeFor(underlyingOrPair, day) {
  const index = indexOf(underlyingOrPair);
  if (!index) return null;
  const on = dayOf(day) || dayOf(new Date());
  return index.sizes.filter((s) => !s.from || on >= s.from).pop().size;
}

const officialFor = (t) => lotSizeFor(t.underlying || t.pair, t.expiryDate || t.tradeDate);

/**
 * Lots, when `quantity` is really units: brokers show 65 for one NIFTY lot.
 * Returns null unless that is certain, i.e. the quantity is whole lots and
 * either price move x quantity gives the P&L, or it was read from a
 * screenshot that shows no prices (our reader returns units there).
 */
function unitsAsLots(trade, { profit = trade.profit, fromScreenshot = false } = {}) {
  const size = officialFor(trade);
  const quantity = toNumber(trade.quantity);
  if (!size || !(quantity >= size) || quantity % size !== 0) return null;
  const lots = { quantity: quantity / size, lotSize: size };

  const entry = toNumber(trade.entryPrice);
  const exit = toNumber(trade.exitPrice);
  if (!(entry > 0) || !(exit > 0)) return fromScreenshot ? lots : null;

  const pnl = toNumber(profit);
  const asUnits = Math.abs(exit - entry) * quantity;
  if (pnl === null || !(asUnits > 0)) return null;
  // Charges and rounded average prices move it a little.
  return Math.abs(Math.abs(pnl) - asUnits) <= Math.max(5, asUnits * 0.1) ? lots : null;
}

/**
 * The lots and lot size to save for a new option trade.
 *
 * Installed apps up to 1.3.1 send the old lot sizes (25 for NIFTY). They must
 * keep working, so the size is corrected here instead of rejected. Any other
 * size is the trader's own and is kept: a check against our list would block
 * people the day an exchange changes a size.
 */
function settleLots(trade, { profit, fromScreenshot = false } = {}) {
  const size = officialFor(trade);
  if (!size) return {};
  const asLots = unitsAsLots(trade, { profit, fromScreenshot });
  if (asLots) return asLots;
  const sent = toNumber(trade.lotSize);
  if (sent === null || isOldSize(trade, sent)) return { lotSize: size };
  return {};
}

/** Was this the size an older app used for this index? (1 = its "Other".) */
function isOldSize(trade, size) {
  const index = indexOf(trade.underlying || trade.pair);
  if (!index || size === officialFor(trade)) return false;
  return size === 1 || index.old.includes(size);
}

/**
 * The same for an edit. A saved trade keeps its lot size, so opening an old
 * one to add a note never moves its P&L; a new size is only taken when the
 * contract changed (another index, or an expiry with another size).
 *
 * @param {object} update   fields being written
 * @param {object} existing the trade as saved
 * @returns {{ lots: object, saved: object }} `lots` to write, and the saved
 *   trade in lots, to tell a real change of size from a change of unit
 */
function settleLotsOnEdit(update, existing) {
  const next = { ...existing, ...update };
  const savedLots = unitsAsLots(existing, { fromScreenshot: Boolean(existing.ocrJobId) });
  const saved = { ...existing, ...savedLots };
  const lots = {};

  const sent = toNumber(next.lotSize);
  const resent = sent === null || sent === toNumber(existing.lotSize);
  const quantity = toNumber(next.quantity);
  // An app that shows the saved units sends units back.
  if (savedLots && resent && quantity > 0 && quantity % savedLots.lotSize === 0) {
    lots.quantity = quantity / savedLots.lotSize;
    lots.lotSize = savedLots.lotSize;
  }

  const size = officialFor(next);
  const newContract = size !== officialFor(existing)
    || indexOf(next.underlying || next.pair) !== indexOf(existing.underlying || existing.pair);
  if (size && newContract && (resent || isOldSize(next, sent))) lots.lotSize = size;
  return { lots, saved };
}

module.exports = { INDEX_LOTS, isOldSize, lotSizeFor, settleLots, settleLotsOnEdit, unitsAsLots };
