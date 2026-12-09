"use strict";

// One broker screenshot can hold option rows and stock rows together — a
// Positions screen lists "NIFTY 23500 PE" (Intraday) next to "Waaree
// Renewables" (MTF). Each row is sorted by what it shows, never by the page
// the trader uploaded from, so no row is dropped or forced into the wrong
// journal.

const OPTION = "OPTION";
const EQUITY = "EQUITY";

// "NIFTY 23500 PE", "BANKNIFTY 48000CE", "RELIANCE 2500 CALL", "NIFTY FUT".
const OPTION_NAME_RE = /\d\s*(CE|PE)\b|\b(CE|PE|CALL|PUT|FUT)$/i;

/**
 * @param {object} row  raw AI row or mapped row
 * @returns {"OPTION"|"EQUITY"|null}  null when the row shows nothing either way
 */
function classifyIndianRow(row) {
  if (!row || typeof row !== "object") return null;

  // Hard evidence first: a strike or CE/PE only exists on a derivative.
  const optionType = String(row.optionType || "").toUpperCase();
  if (optionType === "CE" || optionType === "PE") return OPTION;
  const strike = Number(row.strikePrice);
  if (row.strikePrice != null && Number.isFinite(strike) && strike > 0) return OPTION;
  const name = String(row.pair || row.displayName || "").trim();
  if (OPTION_NAME_RE.test(name)) return OPTION;

  // Then what the model said, which is right far more often than not.
  const declared = String(row.kind || row.instrumentType || "").toUpperCase();
  if (declared === OPTION || declared === EQUITY) return declared;

  if (row.stockSymbol || row.displayName || row.sharesQty != null) return EQUITY;
  return null;
}

/**
 * Split rows into the kind the trader asked for and the rest.
 * The asked-for kind stays primary unless the screen has none of it.
 *
 * @param {object[]} rows
 * @param {"OPTION"|"EQUITY"} requestedKind
 * @returns {{ primaryKind: string, primary: object[], other: object[] }}
 */
function splitIndianRows(rows, requestedKind) {
  const list = (Array.isArray(rows) ? rows : []).filter(Boolean);
  const kindOf = (row) => row.instrumentType || classifyIndianRow(row) || requestedKind;
  const asked = list.filter((row) => kindOf(row) === requestedKind);
  const rest = list.filter((row) => kindOf(row) !== requestedKind);
  if (asked.length === 0 && rest.length > 0) {
    return { primaryKind: requestedKind === EQUITY ? OPTION : EQUITY, primary: rest, other: [] };
  }
  return { primaryKind: requestedKind, primary: asked, other: rest };
}

// Index names that appear as option underlyings. An OCR line that reads just
// "NIFTY" is an option row's name, not a stock.
const INDEX_NAME_RE = /^(NIFTY|BANKNIFTY|BANK NIFTY|FINNIFTY|FIN NIFTY|MIDCPNIFTY|SENSEX|BANKEX)\b/i;

function looksLikeIndexOrOption(row) {
  const name = String(row?.stockSymbol || row?.pair || row?.displayName || "").trim();
  return INDEX_NAME_RE.test(name) || OPTION_NAME_RE.test(name);
}

module.exports = {
  OPTION,
  EQUITY,
  classifyIndianRow,
  splitIndianRows,
  looksLikeIndexOrOption,
};
