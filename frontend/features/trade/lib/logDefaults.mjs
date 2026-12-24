// Smart defaults: the next log starts with the instrument, size and setup you
// used last time (per market). A per-device convenience in localStorage —
// never required, never shared. Every read/write is guarded: private windows
// and blocked storage simply mean no defaults.

import { lotSizeFor } from "./indianLots.mjs";

const KEY = (market) => `ec:logDefaults:${market === "Indian_Market" ? "Indian_Market" : "Forex"}`;
const MAX_TEXT = 60;

function store(storage) {
  if (storage) return storage;
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

const text = (v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, MAX_TEXT) : undefined);
const positive = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

export function readLogDefaults(market, storage) {
  const s = store(storage);
  if (!s) return {};
  try {
    const parsed = JSON.parse(s.getItem(KEY(market)) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function write(market, value, storage) {
  const s = store(storage);
  if (!s) return;
  try {
    s.setItem(KEY(market), JSON.stringify(value));
  } catch {
    // Storage full or blocked: defaults are a convenience only.
  }
}

/** After a successful save: remember what this trade used. `saved` = the server's trade (or the payload). */
export function rememberLogDefaults(market, saved, storage) {
  if (!saved || typeof saved !== "object") return;
  const prev = readLogDefaults(market, storage);
  const instrumentType = String(saved.instrumentType || "").toUpperCase();
  const next = { ...prev };
  if (market === "Indian_Market") {
    if (instrumentType === "EQUITY") {
      next.instrumentType = "EQUITY";
      next.stockSymbol = text(saved.stockSymbol || saved.pair) ?? prev.stockSymbol;
      next.sharesQty = positive(saved.sharesQty) ?? prev.sharesQty;
    } else {
      next.instrumentType = "OPTION";
      next.underlying = text(saved.underlying) ?? prev.underlying;
      next.quantity = positive(saved.quantity) ?? prev.quantity;
    }
  } else {
    next.pair = text(saved.pair)?.toUpperCase() ?? prev.pair;
    next.lotSize = positive(saved.lotSize) ?? prev.lotSize;
  }
  const strategy = text(saved.strategy);
  if (strategy && strategy !== "Custom") next.strategy = strategy;
  write(market, next, storage);
}

/** Remember the value of 1R (money) for quick logs in R. */
export function rememberRiskUnit(market, amount, storage) {
  const n = positive(amount);
  if (!n) return;
  write(market, { ...readLogDefaults(market, storage), riskUnit: n }, storage);
}

const UNDERLYING_PICKLIST = ["NIFTY", "BANK NIFTY", "FIN NIFTY", "MIDCPNIFTY", "SENSEX", "BANKEX"];

/** Saved defaults → initial form fields (strings, as the inputs hold them). */
export function formDefaultsFrom(market, saved = {}) {
  const out = {};
  if (market === "Indian_Market") {
    if (saved.stockSymbol) out.stockSymbol = saved.stockSymbol;
    if (saved.sharesQty) out.sharesQty = String(saved.sharesQty);
    if (saved.underlying) {
      if (UNDERLYING_PICKLIST.includes(saved.underlying)) out.underlying = saved.underlying;
      else { out.underlying = "Other"; out.underlyingOther = saved.underlying; }
    }
    // Earlier versions remembered a screenshot's units (65) as lots.
    const size = lotSizeFor(saved.underlying);
    const isUnits = size && saved.quantity >= size && saved.quantity % size === 0;
    if (saved.quantity && !isUnits) out.quantity = String(saved.quantity);
  } else {
    if (saved.pair) out.pair = saved.pair;
    if (saved.lotSize) out.lotSize = String(saved.lotSize);
  }
  if (saved.strategy) out.strategy = saved.strategy;
  return out;
}
