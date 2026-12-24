// Pure state helpers for the one trade form (Add + Edit, Forex + Indian).
// No React here, so it can be unit-tested with `node --test`.
//
// `market`:         "Forex" | "Indian_Market"
// `instrumentType`: "OPTION" | "EQUITY" (Indian only; ignored for Forex)
// `mode`:           "add" | "edit"

import { parseNumericField } from "../lib/numericInput.js";
import { deriveForexProfit, deriveIndianProfit } from "../lib/tradeProfit.js";
import { riskRewardPayload } from "../lib/tradeValidation.js";
import { getTodayInputValue, normalizeDateForInput } from "../lib/dateInput.js";
import { normalizeSetupRules } from "../lib/setupRules.js";
import { followLotSize, lotSizeFor, unitsAsLots } from "../lib/indianLots.mjs";

export const INDIAN = "Indian_Market";

// Indian options: underlying picklist. Lot sizes are in lib/indianLots.mjs.
export const UNDERLYINGS = ["NIFTY", "BANK NIFTY", "FIN NIFTY", "MIDCPNIFTY", "SENSEX", "BANKEX", "Other"];

export const isIndian = (market) => market === INDIAN;
export const isEquityOf = (market, instrumentType) => isIndian(market) && String(instrumentType).toUpperCase() === "EQUITY";

/** Detected trading session for a fresh form. */
export function detectSession(market, now = new Date()) {
  if (isIndian(market)) return "Morning Session";
  const hour = now.getUTCHours();
  if (hour >= 8 && hour < 13) return "London";
  if (hour >= 13 && hour < 21) return "New York";
  return "Asian";
}

export function emptyTrade(market, { now = new Date(), defaults = {} } = {}) {
  const trade = {
    pair: "", type: "BUY", lotSize: "", entryPrice: "", exitPrice: "", stopLoss: "", takeProfit: "",
    profit: "", commission: "", swap: "",
    strategy: "", strategyCustom: "", setup: "",
    tradeDate: getTodayInputValue(), session: detectSession(market, now),
    riskRewardRatio: "", riskRewardCustom: "",
    notes: "", screenshot: "", tradeImages: [],
    // Indian options
    underlying: "NIFTY", underlyingOther: "", strikePrice: "", optionType: "CE", quantity: "", expiryDate: "",
    tradeType: "INTRADAY",
    // Indian equity
    stockSymbol: "", exchange: "NSE", sharesQty: "", sector: "",
    brokerage: "", sttTaxes: "",
    // Review
    entryBasis: "Plan", entryBasisCustom: "",
    mood: null, confidence: "", emotionalTags: [], mistakeTag: "", lesson: "", wouldRetake: "", tradeQuality: "",
    followedPlan: "",
    ...defaults,
  };
  return isIndian(market) ? { ...trade, lotSize: str(trade.lotSize) || str(contractLotSize(trade)) } : trade;
}

/** The contract a form is on, in the shape lib/indianLots.mjs reads. */
function contractOf(t) {
  return { ...t, underlying: underlyingLabel(t), pair: "" };
}

/** Units in one lot for the picked index and expiry, or null for a stock. */
export function contractLotSize(t) {
  return lotSizeFor(underlyingLabel(t), t.expiryDate || t.tradeDate);
}

/** After a field change: the lot size follows the index and the expiry. */
export function withLotSize(prev, next, market) {
  if (!isIndian(market)) return next;
  const lotSize = followLotSize(contractOf(prev), contractOf(next));
  return lotSize === str(next.lotSize) ? next : { ...next, lotSize };
}

const str = (v) => (v === undefined || v === null ? "" : String(v));

/** A saved trade (from the API) → form state. */
export function tradeFromServer(data, market) {
  const d = data || {};
  const tags = Array.isArray(d.emotionalTags)
    ? d.emotionalTags
    : String(d.emotionalTags || "").split(",").map((t) => t.trim()).filter(Boolean);
  const knownUnderlying = UNDERLYINGS.includes(d.underlying);
  // Screenshot trades were saved with units as lots (65 for one NIFTY lot).
  const lots = isIndian(market) ? unitsAsLots(d, { fromScreenshot: Boolean(d.ocrJobId) }) : null;
  const instrumentType = isIndian(market) ? (String(d.instrumentType || "").toUpperCase() === "EQUITY" ? "EQUITY" : "OPTION") : undefined;
  return {
    ...emptyTrade(market),
    ...d,
    pair: str(d.pair), type: str(d.type || "BUY").toUpperCase(),
    lotSize: str(lots?.lotSize ?? d.lotSize), entryPrice: str(d.entryPrice), exitPrice: str(d.exitPrice),
    stopLoss: str(d.stopLoss), takeProfit: str(d.takeProfit), profit: str(d.profit),
    commission: str(d.commission), swap: str(d.swap),
    strikePrice: str(d.strikePrice), quantity: str(lots?.quantity ?? d.quantity), sharesQty: str(d.sharesQty),
    brokerage: str(d.brokerage), sttTaxes: str(d.sttTaxes),
    underlying: d.underlying ? (knownUnderlying ? d.underlying : "Other") : "NIFTY",
    underlyingOther: d.underlying && !knownUnderlying ? d.underlying : "",
    stockSymbol: str(d.stockSymbol || (instrumentType === "EQUITY" ? d.pair : "")),
    tradeDate: normalizeDateForInput(d.tradeDate || d.createdAt),
    expiryDate: normalizeDateForInput(d.expiryDate),
    strategy: str(d.strategy), strategyCustom: "", setup: str(d.setup),
    riskRewardRatio: str(d.riskRewardRatio), riskRewardCustom: str(d.riskRewardCustom),
    entryBasis: str(d.entryBasis), entryBasisCustom: str(d.entryBasisCustom),
    confidence: str(d.confidence), mistakeTag: str(d.mistakeTag), lesson: str(d.lesson), notes: str(d.notes),
    wouldRetake: str(d.wouldRetake), tradeQuality: str(d.tradeQuality), followedPlan: str(d.followedPlan),
    mood: d.mood == null ? null : Number(d.mood),
    emotionalTags: tags,
    tradeImages: Array.isArray(d.tradeImages) ? d.tradeImages : [],
    instrumentType,
  };
}

export function setupRulesFromServer(data) {
  return normalizeSetupRules(data?.setupRules);
}

export function underlyingLabel(t) {
  return t.underlying === "Other" ? str(t.underlyingOther).trim() : t.underlying;
}

function indianLotSize(t) {
  const typed = parseNumericField(t.lotSize);
  return typed > 0 ? typed : contractLotSize(t) ?? undefined;
}

/** P&L the server will save, from the fields typed so far (or null). */
export function derivedProfit(t, market, instrumentType) {
  if (isIndian(market)) {
    return deriveIndianProfit({ ...t, instrumentType, lotSize: indianLotSize(t) });
  }
  return deriveForexProfit(t);
}

const PNL_INPUTS = new Set([
  "pair", "type", "entryPrice", "exitPrice", "lotSize", "commission", "swap",
  "quantity", "sharesQty", "underlying",
]);

/** After a field change: refresh the calculated P&L when the inputs allow it. */
export function withDerivedProfit(next, changedField, market, instrumentType, mode = "add") {
  if (changedField && !PNL_INPUTS.has(changedField)) return next;
  const calculated = derivedProfit(next, market, instrumentType);
  if (calculated != null) return { ...next, profit: String(calculated) };
  // Add: P&L only ever comes from prices. Edit: keep a recorded P&L (e.g. a
  // broker-screenshot trade saved without per-unit prices).
  return mode === "add" ? { ...next, profit: "" } : next;
}

/** Can the trader type the P&L by hand? Only on Edit when prices can't produce it. */
export function profitIsTyped(t, market, instrumentType, mode) {
  return mode === "edit" && derivedProfit(t, market, instrumentType) == null;
}

const numOrUndef = (v) => (str(v).trim() === "" ? undefined : parseNumericField(v));

function rulesPayload(setupRules) {
  const active = (setupRules || [])
    .map((r) => ({ label: str(r.label).trim(), followed: Boolean(r.followed) }))
    .filter((r) => r.label);
  return {
    setupRules: active,
    setupScore: active.length ? Math.round((active.filter((r) => r.followed).length / active.length) * 100) : null,
  };
}

/** Form state → the body for createTrade / updateTrade. */
export function buildTradePayload(t, { market, instrumentType, mode = "add", setupRules = [], tradeImages } = {}) {
  const shared = {
    type: str(t.type || "BUY").toUpperCase(),
    profit: numOrUndef(t.profit),
    entryPrice: numOrUndef(t.entryPrice),
    exitPrice: numOrUndef(t.exitPrice),
    stopLoss: numOrUndef(t.stopLoss),
    takeProfit: numOrUndef(t.takeProfit),
    strategy: t.strategy === "Custom" ? (str(t.strategyCustom).trim() || "Custom") : (t.strategy || (mode === "edit" ? "" : undefined)),
    setup: t.setup || (mode === "edit" ? "" : undefined),
    tradeDate: t.tradeDate,
    session: t.session || undefined,
    ...riskRewardPayload(t.riskRewardRatio || "", t.riskRewardCustom),
    entryBasis: t.entryBasis || (mode === "add" ? "Plan" : ""),
    entryBasisCustom: t.entryBasis === "Custom" ? str(t.entryBasisCustom) : "",
    notes: mode === "edit" ? str(t.notes) : (t.notes || undefined),
    mistakeTag: mode === "edit" ? str(t.mistakeTag) : (t.mistakeTag || undefined),
    lesson: mode === "edit" ? str(t.lesson) : (t.lesson || undefined),
    mood: t.mood == null || t.mood === "" ? (mode === "edit" ? null : undefined) : Number(t.mood),
    confidence: mode === "edit" ? str(t.confidence) : (t.confidence || undefined),
    emotionalTags: Array.isArray(t.emotionalTags) ? t.emotionalTags.slice(0, 10) : [],
    wouldRetake: mode === "edit" ? str(t.wouldRetake) : (t.wouldRetake || undefined),
    tradeQuality: mode === "edit" ? str(t.tradeQuality) : (t.tradeQuality || undefined),
    followedPlan: mode === "edit" ? str(t.followedPlan) : (t.followedPlan || undefined),
    // A quick-logged trade becomes a full one once it has prices.
    ...(mode === "edit" && t.logMode === "quick" && str(t.entryPrice).trim() && str(t.exitPrice).trim() ? { logMode: "full" } : {}),
    screenshot: t.screenshot || "",
    tradeImages: tradeImages || t.tradeImages || [],
    ...rulesPayload(setupRules),
  };

  if (!isIndian(market)) {
    return {
      ...shared,
      pair: str(t.pair).trim().toUpperCase(),
      lotSize: numOrUndef(t.lotSize),
      commission: numOrUndef(t.commission),
      swap: numOrUndef(t.swap),
      ...(mode === "edit" && t.imageUrl ? { imageUrl: t.imageUrl } : {}),
    };
  }

  const charges = { brokerage: numOrUndef(t.brokerage), sttTaxes: numOrUndef(t.sttTaxes) };
  if (isEquityOf(market, instrumentType)) {
    const symbol = str(t.stockSymbol).trim().toUpperCase();
    return {
      ...shared, ...charges,
      pair: symbol, stockSymbol: symbol, exchange: t.exchange || "NSE",
      sharesQty: numOrUndef(t.sharesQty), sector: t.sector || undefined,
      instrumentType: "EQUITY", segment: "EQUITY", tradeType: "INTRADAY",
    };
  }
  const label = underlyingLabel(t);
  const strike = str(t.strikePrice).trim();
  return {
    ...shared, ...charges,
    pair: label && strike ? `${label} ${strike} ${t.optionType}` : str(t.pair),
    underlying: label,
    strikePrice: numOrUndef(t.strikePrice),
    optionType: t.optionType,
    segment: "F&O", instrumentType: "OPTION",
    tradeType: t.tradeType || "INTRADAY",
    quantity: numOrUndef(t.quantity),
    lotSize: indianLotSize(t),
    expiryDate: t.expiryDate || undefined,
  };
}
