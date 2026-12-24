// Lot sizes of the Indian index options: the only list in the app, and a copy
// of backend/utils/indianLots.js. lib/indianLots.test.mjs runs both and fails
// when they differ, so change the two together. Exchanges change these about
// once a year from a given expiry month on: add a row with `from`, and keep
// the old row for older expiries.
export const INDEX_LOTS = Object.freeze([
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
export function lotSizeFor(underlyingOrPair, day) {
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
export function unitsAsLots(trade, { profit = trade.profit, fromScreenshot = false } = {}) {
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
 * Lot size after a field change, as the text the input holds. It follows the
 * index and the expiry, and leaves a size the trader typed themselves alone.
 */
export function followLotSize(prev, next) {
  const before = officialFor(prev);
  const after = officialFor(next);
  const current = next.lotSize == null ? "" : String(next.lotSize);
  if (indexOf(prev.underlying || prev.pair) !== indexOf(next.underlying || next.pair)) return after ? String(after) : "";
  if (!after || before === after) return current;
  return current === "" || current === String(before) ? String(after) : current;
}
