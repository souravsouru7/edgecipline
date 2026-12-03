"use strict";

// Turns the stock name printed on a broker screenshot into its NSE ticker,
// using NSE's own list (data/nseEquities.json, refreshed by
// scripts/updateNseSymbols.js). The AI copies the name it sees; this code
// picks the ticker. A ticker the AI guessed is kept only when the list agrees
// with the printed name, so "Hitachi Energy" can never be saved as HONAUT.

const { stocks } = require("../data/nseEquities.json");

// Words that say nothing about which company it is. Dropped from both sides
// so "Data Patterns (I)" and "Data Patterns (India) Limited" match.
const FILLER = new Set(["LIMITED", "LTD", "INDIA", "I", "THE", "OF", "CORPORATION", "CORP", "CO", "COMPANY"]);

// Short names brokers show that the list can't match on its own.
const NICKNAMES = {
  "L AND T": "LT",
  "LANDT": "LT",
  "SBI": "SBIN",
  "STATE BANK": "SBIN",
  "RIL": "RELIANCE",
  "RELIANCE": "RELIANCE",
  "AIRTEL": "BHARTIARTL",
  "KOTAK BANK": "KOTAKBANK",
  "BAJAJ AUTO": "BAJAJ-AUTO",
  "M AND M": "M&M",
};

function normalizeName(name) {
  return String(name || "")
    .toUpperCase()
    .replace(/&/g, " AND ")
    .replace(/[^A-Z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w && !FILLER.has(w))
    .join(" ");
}

// Ticker-shaped: "M&M", "BAJAJ-AUTO", "HDFC BANK" → "HDFCBANK".
function compact(name) {
  return String(name || "").toUpperCase().replace(/[^A-Z0-9&-]+/g, "");
}

const nameBySymbol = new Map();
const symbolsByName = new Map();
for (const [symbol, company] of stocks) {
  nameBySymbol.set(symbol, normalizeName(company));
  const key = normalizeName(company);
  if (!symbolsByName.has(key)) symbolsByName.set(key, []);
  symbolsByName.get(key).push(symbol);
}

function isKnownSymbol(symbol) {
  return nameBySymbol.has(compact(symbol));
}

function matchPrintedName(printed) {
  const norm = normalizeName(printed);
  if (!norm) return null;

  if (NICKNAMES[norm]) return NICKNAMES[norm];

  const exact = symbolsByName.get(norm);
  if (exact && exact.length === 1) return exact[0];

  const asTicker = compact(printed);
  if (nameBySymbol.has(asTicker)) return asTicker;

  // Broker cut the name short ("Hindustan Aero"): accept only one candidate.
  const starts = [];
  for (const [name, symbols] of symbolsByName) {
    if (name.startsWith(norm)) starts.push(...symbols);
    if (starts.length > 1) return null;
  }
  return starts.length === 1 ? starts[0] : null;
}

// The AI's ticker is trusted only if its company starts with the same word
// as the printed name.
function modelSymbolFits(symbol, printed) {
  const company = nameBySymbol.get(symbol);
  if (!company) return false;
  const firstWord = normalizeName(printed).split(" ")[0];
  return !firstWord || company.split(" ")[0] === firstWord;
}

/**
 * @param {{ printedName?: string|null, modelSymbol?: string|null }} input
 * @returns {string|null} NSE ticker, or the printed name in capitals when it
 *   is not on the list. Never an unchecked AI guess when a name was printed.
 */
function resolveSymbol({ printedName, modelSymbol } = {}) {
  const printed = String(printedName || "").trim();
  const model = compact(modelSymbol);

  if (!printed) return model || null;

  const matched = matchPrintedName(printed);
  if (matched) return matched;

  if (model && modelSymbolFits(model, printed)) return model;

  // Not on the list (new listing, SME stock): keep what the screen says.
  return compact(printed.replace(/\((I|INDIA)\)/gi, "")) || null;
}

module.exports = { resolveSymbol, isKnownSymbol, normalizeName, NICKNAMES };
