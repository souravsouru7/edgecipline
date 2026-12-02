// Quick log: instrument, long/short, result (money P&L or R), one emotion,
// "followed my plan?". Pure — validated and turned into a createTrade body
// here, unit-tested with `node --test`.

import { parseNumericField } from "./numericInput.js";

const blank = (v) => v === undefined || v === null || String(v).trim() === "";
const num = (v) => (blank(v) ? undefined : parseNumericField(v));
const round2 = (n) => Math.round(n * 100) / 100;

export function emptyQuickLog(market, remembered = {}) {
  const indian = market === "Indian_Market";
  const instrumentType = indian && remembered.instrumentType === "EQUITY" ? "EQUITY" : "OPTION";
  const symbol = !indian
    ? remembered.pair || ""
    : instrumentType === "EQUITY" ? remembered.stockSymbol || "" : remembered.underlying || "";
  return {
    instrumentType, symbol, side: "BUY",
    resultMode: "pnl", profit: "", r: "",
    riskUnit: remembered.riskUnit ? String(remembered.riskUnit) : "",
    emotion: "", followedPlan: "",
  };
}

/** P&L in money for the quick log (R × 1R when logged in R). */
export function quickProfit(q) {
  if (q.resultMode === "r") {
    const r = num(q.r);
    const unit = num(q.riskUnit);
    return r === undefined || !(unit > 0) ? undefined : round2(r * unit);
  }
  const p = num(q.profit);
  return p === undefined ? undefined : round2(p);
}

/** { field: message } for everything missing, in screen order. */
export function validateQuickLog(q, { market } = {}) {
  const errors = {};
  if (blank(q.symbol)) errors.symbol = market === "Indian_Market" ? "Enter the symbol, e.g. NIFTY" : "Enter the pair, e.g. EURUSD";
  if (q.resultMode === "r") {
    if (num(q.r) === undefined) errors.r = "Enter the result in R, e.g. 2 or -1";
    if (!(num(q.riskUnit) > 0)) errors.riskUnit = "How much money is 1R for you?";
  } else if (num(q.profit) === undefined) {
    errors.profit = "Enter the P&L, e.g. 120 or -80";
  }
  if (blank(q.emotion)) errors.emotion = "Pick how you felt";
  if (q.followedPlan !== "yes" && q.followedPlan !== "no") errors.followedPlan = "Did you follow your plan?";
  return errors;
}

/** Quick log → createTrade body (same endpoint as the full form). */
export function quickLogPayload(q, { market, tradeDate }) {
  const indian = market === "Indian_Market";
  const symbol = String(q.symbol || "").trim().toUpperCase();
  const equity = indian && q.instrumentType === "EQUITY";
  return {
    logMode: "quick",
    type: q.side === "SELL" ? "SELL" : "BUY",
    tradeDate,
    profit: quickProfit(q),
    rMultiple: q.resultMode === "r" ? num(q.r) ?? null : null,
    emotionalTags: q.emotion ? [q.emotion] : [],
    followedPlan: q.followedPlan,
    pair: symbol,
    ...(indian ? { instrumentType: equity ? "EQUITY" : "OPTION" } : {}),
    ...(indian && equity ? { stockSymbol: symbol } : {}),
    ...(indian && !equity ? { underlying: symbol } : {}),
  };
}

/** What the full form should start with when the trader taps "Add more detail". */
export function quickLogToFormDraft(q, market) {
  const indian = market === "Indian_Market";
  const symbol = String(q.symbol || "").trim().toUpperCase();
  const draft = {
    type: q.side === "SELL" ? "SELL" : "BUY",
    emotionalTags: q.emotion ? [q.emotion] : [],
    followedPlan: q.followedPlan || "",
  };
  if (!indian) draft.pair = symbol;
  else if (q.instrumentType === "EQUITY") draft.stockSymbol = symbol;
  else if (symbol) Object.assign(draft, { underlying: "Other", underlyingOther: symbol });
  return { draft, instrumentType: indian ? q.instrumentType : undefined };
}
