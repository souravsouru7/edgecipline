"use strict";

// Sanity checks on an Indian screenshot extraction. They never look at a
// right answer; they only ask "does this result agree with itself and with
// the screen?". A result that fails any check is read a second time, more
// carefully (see aiExtractionService#extractTradeFromImage).

// Strike steps of the index options. A NIFTY strike that is not a multiple
// of 50 is a misread digit.
const STRIKE_STEP = {
  NIFTY: 50,
  BANKNIFTY: 100,
  FINNIFTY: 50,
  MIDCPNIFTY: 25,
  SENSEX: 100,
  BANKEX: 100,
};

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

const { isKnownSymbol } = require("./nseSymbolResolver");

// A mixed screen keeps rows of the other kind in `otherTrades` (see
// utils/indianRowKind); they are real rows and count towards the total too.
function rowsOf(result) {
  if (!result || typeof result !== "object") return [];
  const other = Array.isArray(result.otherTrades) ? result.otherTrades.filter(Boolean) : [];
  if (Array.isArray(result.trades) && result.trades.length > 0) return [...result.trades, ...other];
  return [result, ...other];
}

function isEquityRow(row, defaultEquity) {
  if (row.instrumentType === "EQUITY") return true;
  if (row.instrumentType === "OPTION") return false;
  return defaultEquity;
}

function underlyingOf(row) {
  const raw = String(row.underlying || row.pair || "").trim().toUpperCase();
  const first = raw.split(/\s+/)[0] || "";
  return first;
}

function rowKey(row, isEquity) {
  return isEquity
    ? [row.stockSymbol, row.productType, row.sharesQty, row.entryPrice, row.exitPrice, row.profit].join("|")
    : [row.pair, row.productType, row.quantity, row.entryPrice, row.exitPrice, row.profit].join("|");
}

// P&L should roughly equal (exit − entry) × qty. Charges and rounding make
// it differ a little, so allow ₹100 or 10%, whichever is larger. When the
// screen does not show direction, either sign counts.
function pnlMatchesPrices(row, qty) {
  const { entryPrice, exitPrice, profit } = row;
  if (!isNum(entryPrice) || !isNum(exitPrice) || !isNum(profit) || !isNum(qty) || qty <= 0) return true;
  if (entryPrice <= 0 || exitPrice <= 0) return true;
  const gross = (exitPrice - entryPrice) * qty;
  const tolerance = Math.max(100, Math.abs(profit) * 0.1);
  const close = (expected) => Math.abs(expected - profit) <= tolerance;
  if (row.type === "SELL") return close(-gross);
  if (row.type === "BUY") return close(gross);
  return close(gross) || close(-gross);
}

/**
 * @param {object} result  mapped output of extractTradeWithGeminiVision
 * @param {{ isEquity?: boolean }} opts
 * @returns {string[]} failed checks (empty = looks right)
 */
function checkIndianExtraction(result, { isEquity = false } = {}) {
  const rows = rowsOf(result);
  if (!result || rows.length === 0) return ["no rows"];

  const problems = [];

  rows.forEach((row, i) => {
    const n = i + 1;
    if (!isNum(row.profit)) problems.push(`row ${n}: P&L missing`);

    if (isEquityRow(row, isEquity)) {
      if (!row.stockSymbol) problems.push(`row ${n}: stock missing`);
      // A name NSE doesn't list is usually a misread. BSE-only stocks are
      // not on the NSE list, so they are left alone.
      else if (row.exchange !== "BSE" && !isKnownSymbol(row.stockSymbol)) {
        problems.push(`row ${n}: stock ${row.stockSymbol} not on NSE list`);
      }
      if (!pnlMatchesPrices(row, row.sharesQty)) problems.push(`row ${n}: P&L does not match prices`);
      return;
    }

    if (!row.pair) problems.push(`row ${n}: instrument missing`);
    const isFuture = /\bFUT\b/i.test(String(row.pair || ""));
    if (!isFuture) {
      if (row.optionType !== "CE" && row.optionType !== "PE") problems.push(`row ${n}: CE/PE missing`);
      if (!isNum(row.strikePrice) || row.strikePrice <= 0) {
        problems.push(`row ${n}: strike missing`);
      } else {
        const step = STRIKE_STEP[underlyingOf(row)];
        if (step && row.strikePrice % step !== 0) problems.push(`row ${n}: strike ${row.strikePrice} is off the ${step} step`);
      }
    }
    if (!pnlMatchesPrices(row, row.quantity)) problems.push(`row ${n}: P&L does not match prices`);
  });

  const seen = new Set();
  for (const row of rows) {
    const key = rowKey(row, isEquityRow(row, isEquity));
    if (seen.has(key)) {
      problems.push("duplicate rows");
      break;
    }
    seen.add(key);
  }

  // When the screen prints a total, the rows should add up to it. Allow ₹1 or
  // 0.5% for rounding. Only when every row has a P&L, or the sum means nothing.
  const total = result.screenTotal;
  if (isNum(total) && rows.every((r) => isNum(r.profit))) {
    const sum = rows.reduce((acc, r) => acc + r.profit, 0);
    if (Math.abs(sum - total) > Math.max(1, Math.abs(total) * 0.005)) {
      problems.push(`rows add up to ${sum.toFixed(2)}, screen total is ${total}`);
    }
  }

  return problems;
}

module.exports = { STRIKE_STEP, checkIndianExtraction };
