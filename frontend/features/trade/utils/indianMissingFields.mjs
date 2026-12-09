// Which fields an Indian screenshot left empty, so the upload page can say
// plainly what the trader still has to type in. The reader never guesses a
// value that isn't on screen (a closed Positions row shows Qty 0 / Avg 0.00).

import { indianRowKind } from "./indianRowKind.mjs";

const OPTION_FIELDS = [
  { key: "quantity", label: "Quantity", number: true },
  { key: "entryPrice", label: "Entry price", number: true },
  { key: "exitPrice", label: "Exit price", number: true },
  { key: "expiryDate", label: "Expiry date" },
];

const EQUITY_FIELDS = [
  { key: "sharesQty", alt: "quantity", label: "Quantity", number: true },
  { key: "entryPrice", label: "Entry price", number: true },
  { key: "exitPrice", label: "Exit price", number: true },
];

function isEmpty(value, number) {
  if (value == null) return true;
  const s = String(value).trim();
  if (!s) return true;
  if (number) {
    const n = Number(s.replace(/,/g, ""));
    return !Number.isFinite(n) || n <= 0;
  }
  return false;
}

/**
 * @param {object[]} trades  review-form rows
 * @param {{ isEquity?: boolean }} opts
 * @returns {{ key: string, label: string, missing: number, total: number }[]}
 */
export function missingIndianFields(trades, { isEquity = false } = {}) {
  const rows = (Array.isArray(trades) ? trades : []).filter(Boolean);
  if (rows.length === 0) return [];
  // Each row is checked against its own kind: a mixed screenshot has option
  // rows (need an expiry) next to stock rows (don't).
  const isEquityRow = (row) => (indianRowKind(row) || (isEquity ? "EQUITY" : "OPTION")) === "EQUITY";
  const fieldsFor = (row) => (isEquityRow(row) ? EQUITY_FIELDS : OPTION_FIELDS);
  const fields = [];
  for (const field of [...OPTION_FIELDS, ...EQUITY_FIELDS]) {
    if (!fields.some((f) => f.label === field.label)) fields.push(field);
  }
  fields.push({ key: "tradeDate", label: "Trade date", autoFilled: true });

  const out = [];
  for (const field of fields) {
    // Rows this field applies to; "Quantity" is sharesQty on a stock row and
    // quantity on an option row, so match on the label.
    const applies = field.autoFilled
      ? rows
      : rows.filter((row) => fieldsFor(row).some((f) => f.label === field.label));
    if (applies.length === 0) continue;
    const missing = applies.filter((row) => {
      // The date is always filled (today by default); flag it only when the
      // screenshot didn't show one and today was put in for the trader.
      if (field.autoFilled) return row._dateAutoFilled === true;
      const own = fieldsFor(row).find((f) => f.label === field.label) || field;
      if (!isEmpty(row[own.key], own.number)) return false;
      return own.alt ? isEmpty(row[own.alt], own.number) : true;
    }).length;
    if (missing > 0) out.push({ key: field.key, label: field.label, missing, total: rows.length });
  }
  return out;
}
