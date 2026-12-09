// One broker screenshot can hold option rows and stock rows together (a
// Positions screen with "NIFTY 23500 PE" next to "Waaree Renewables"). The
// server tags each row with instrumentType; this reads that tag, and falls
// back to what the row shows when it is missing (older results, demo data).

const OPTION_NAME_RE = /\d\s*(CE|PE)\b|\b(CE|PE|CALL|PUT|FUT)$/i;

/** @returns {"OPTION"|"EQUITY"|null} */
export function indianRowKind(row) {
  if (!row || typeof row !== "object") return null;
  const tagged = String(row.instrumentType || "").toUpperCase();
  if (tagged === "OPTION" || tagged === "EQUITY") return tagged;
  const optionType = String(row.optionType || "").toUpperCase();
  if (optionType === "CE" || optionType === "PE") return "OPTION";
  const strike = Number(row.strikePrice ?? row.strike);
  if (Number.isFinite(strike) && strike > 0) return "OPTION";
  if (OPTION_NAME_RE.test(String(row.pair || "").trim())) return "OPTION";
  if (row.stockSymbol || row.displayName || row.sharesQty != null) return "EQUITY";
  return null;
}

/**
 * How many rows of each kind, for the "2 options · 1 stock" line.
 * @param {object[]} rows
 * @param {"OPTION"|"EQUITY"} fallbackKind  kind for rows that show neither
 */
export function countIndianKinds(rows, fallbackKind = "OPTION") {
  const list = (Array.isArray(rows) ? rows : []).filter(Boolean);
  let options = 0;
  let stocks = 0;
  for (const row of list) {
    if ((indianRowKind(row) || fallbackKind) === "EQUITY") stocks += 1;
    else options += 1;
  }
  return { options, stocks, mixed: options > 0 && stocks > 0 };
}

/** "2 options and 1 stock" — plain words for the review banner. */
export function describeIndianKinds({ options, stocks }) {
  const part = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  return `${part(options, "option", "options")} and ${part(stocks, "stock", "stocks")}`;
}
