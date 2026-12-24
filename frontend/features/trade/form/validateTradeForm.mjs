// Every problem with a trade form at once, as { field: message }, in the order
// the fields appear on screen — so the form can show each error under its
// field and scroll to the first one. Pure; unit-tested.

import { parseNumericField } from "../lib/numericInput.js";
import { isForexPricable } from "../lib/tradeProfit.js";
import { validateTradeRules } from "../lib/tradeValidation.js";
import { getTodayInputValue } from "../lib/dateInput.js";
import { isEquityOf, isIndian, underlyingLabel } from "./tradeFormState.mjs";

const blank = (v) => v === undefined || v === null || String(v).trim() === "";
const positive = (v) => !blank(v) && parseNumericField(v) > 0;
const numeric = (v) => !blank(v) && parseNumericField(v) !== undefined;

/** Fields the form shows, top to bottom, per market / instrument. */
export function visibleFields(market, instrumentType) {
  const trade = isIndian(market)
    ? (isEquityOf(market, instrumentType)
      ? ["stockSymbol", "exchange", "type", "sharesQty", "sector"]
      : ["underlying", "underlyingOther", "strikePrice", "optionType", "type", "quantity", "lotSize"])
    : ["pair", "type", "lotSize"];
  const costs = isIndian(market) ? ["brokerage", "sttTaxes"] : ["commission", "swap"];
  const risk = ["stopLoss", "takeProfit", "riskRewardRatio", "riskRewardCustom",
    ...(isIndian(market) && !isEquityOf(market, instrumentType) ? ["expiryDate", "tradeType"] : []),
    "strategy", "strategyCustom", "setup"];
  const review = ["mood", "confidence", "emotionalTags", "entryBasis", "entryBasisCustom", "mistakeTag", "lesson",
    "wouldRetake", "tradeQuality", "notes"];
  return [...trade, "entryPrice", "exitPrice", "profit", ...costs, "tradeDate", ...risk, ...review];
}

/**
 * @param t   form state
 * @param ctx { market, instrumentType, mode: "add"|"edit", accountCreatedDate, today }
 * @returns {Record<string,string>} field → message (empty object = valid)
 */
export function validateTradeForm(t, { market, instrumentType, mode = "add", accountCreatedDate, today = getTodayInputValue() } = {}) {
  const errors = {};
  const add = (field, message) => { if (!errors[field]) errors[field] = message; };
  const indian = isIndian(market);
  const equity = isEquityOf(market, instrumentType);
  const adding = mode === "add";
  const hasPrices = !blank(t.entryPrice) || !blank(t.exitPrice);

  // ── Trade ──
  if (!indian) {
    if (blank(t.pair)) add("pair", "Enter the pair, e.g. EURUSD");
    else if (adding && !isForexPricable(t.pair)) add("pair", `We can't work out P&L for ${String(t.pair).toUpperCase()} yet`);
    if (adding && !positive(t.lotSize)) add("lotSize", "Enter your lot size");
  } else if (equity) {
    if (blank(t.stockSymbol)) add("stockSymbol", "Enter the stock symbol, e.g. RELIANCE");
    if ((adding || hasPrices) && !positive(t.sharesQty)) add("sharesQty", "Enter how many shares");
  } else {
    if (blank(underlyingLabel(t))) add(t.underlying === "Other" ? "underlyingOther" : "underlying", "Pick or type the underlying");
    if (!positive(t.strikePrice)) add("strikePrice", "Enter the strike price");
    if ((adding || hasPrices) && !positive(t.quantity)) add("quantity", "Enter how many lots");
    if ((adding || hasPrices) && !positive(t.lotSize)) add("lotSize", "Enter the units in one lot, e.g. 500");
    else if (positive(t.lotSize) && !Number.isInteger(parseNumericField(t.lotSize))) add("lotSize", "Lot size must be a whole number");
  }

  if (adding || hasPrices) {
    if (!positive(t.entryPrice)) add("entryPrice", equity ? "Enter your average buy price" : "Enter the entry price");
    if (!positive(t.exitPrice)) add("exitPrice", equity ? "Enter your average sell price" : "Enter the exit price");
  }
  if (!numeric(t.profit) && !errors.entryPrice && !errors.exitPrice && !errors.lotSize && !errors.pair) {
    add("profit", adding ? "P&L will fill in from your prices and size" : "Enter the P&L, or the entry and exit prices");
  }

  if (blank(t.tradeDate)) add("tradeDate", "Pick the trade date");
  else if (accountCreatedDate && t.tradeDate < accountCreatedDate) add("tradeDate", `Can't be before you joined (${accountCreatedDate})`);
  else if (t.tradeDate > today) add("tradeDate", "Can't be in the future");

  // ── Risk ──
  if (adding && blank(t.riskRewardRatio)) add("riskRewardRatio", "Pick your planned risk : reward");
  if (t.riskRewardRatio === "custom" && blank(t.riskRewardCustom)) add("riskRewardCustom", "Enter your risk : reward, e.g. 1:2.5");
  if (indian && !equity && blank(t.expiryDate)) add("expiryDate", "Pick the expiry date");
  if (t.strategy === "Custom" && blank(t.strategyCustom)) add("strategyCustom", "Name the setup");

  // ── Review (required when logging; optional when editing) ──
  if (adding) {
    if (t.mood == null || t.mood === "") add("mood", "Pick how you felt");
    if (blank(t.confidence)) add("confidence", "Pick your confidence");
    if (!Array.isArray(t.emotionalTags) || t.emotionalTags.length === 0) add("emotionalTags", "Pick at least one emotion");
  }

  // Shared rules (number sanity, take-profit side, R:R format, text limits…).
  // validateTradeRules reports one problem at a time; ask again without the
  // fields already flagged until it has nothing left to say.
  const shown = visibleFields(market, instrumentType);
  const rulesInput = { ...t, pair: indian ? undefined : t.pair };
  for (let i = 0; i < 12; i += 1) {
    const remaining = shown.filter((f) => !errors[f]);
    const problem = validateTradeRules(rulesInput, {
      market: indian ? "Indian_Market" : "Forex",
      instrumentType: equity ? "EQUITY" : "OPTION",
      hasTrustedPnl: !adding,
      fields: remaining,
    });
    if (!problem || errors[problem.field]) break;
    add(problem.field, problem.message);
  }

  // Return in on-screen order.
  const ordered = {};
  for (const f of shown) if (errors[f]) ordered[f] = errors[f];
  for (const f of Object.keys(errors)) if (!ordered[f]) ordered[f] = errors[f];
  return ordered;
}

export const firstErrorField = (errors) => Object.keys(errors || {})[0] || null;
