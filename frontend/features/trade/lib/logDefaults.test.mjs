import { test } from "node:test";
import assert from "node:assert/strict";
import { formDefaultsFrom, readLogDefaults, rememberLogDefaults, rememberRiskUnit } from "./logDefaults.mjs";

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
}

test("Forex remembers pair, lot size and setup", () => {
  const s = memoryStorage();
  rememberLogDefaults("Forex", { pair: "eurusd", lotSize: 0.5, strategy: "Breakout" }, s);
  assert.deepEqual(formDefaultsFrom("Forex", readLogDefaults("Forex", s)), { pair: "EURUSD", lotSize: "0.5", strategy: "Breakout" });
});

test("markets are kept apart; Indian options and stocks", () => {
  const s = memoryStorage();
  rememberLogDefaults("Forex", { pair: "XAUUSD", lotSize: 1 }, s);
  rememberLogDefaults("Indian_Market", { instrumentType: "OPTION", underlying: "BANK NIFTY", quantity: 3 }, s);
  assert.equal(readLogDefaults("Forex", s).pair, "XAUUSD");
  assert.deepEqual(formDefaultsFrom("Indian_Market", readLogDefaults("Indian_Market", s)), { underlying: "BANK NIFTY", quantity: "3" });
  rememberLogDefaults("Indian_Market", { instrumentType: "EQUITY", pair: "TCS", sharesQty: 10 }, s);
  const d = readLogDefaults("Indian_Market", s);
  assert.equal(d.stockSymbol, "TCS");
  assert.equal(d.underlying, "BANK NIFTY", "the option default survives a stock trade");
});

test("custom setup and junk values are not remembered", () => {
  const s = memoryStorage();
  rememberLogDefaults("Forex", { pair: "GBPUSD", lotSize: -2, strategy: "Custom" }, s);
  assert.deepEqual(readLogDefaults("Forex", s), { pair: "GBPUSD" });
  assert.deepEqual(formDefaultsFrom("Forex", readLogDefaults("Forex", s)), { pair: "GBPUSD" });
});

test("unknown underlying becomes Other + symbol; 1R amount is kept", () => {
  const s = memoryStorage();
  rememberLogDefaults("Indian_Market", { underlying: "RELIANCE", quantity: 1 }, s);
  rememberRiskUnit("Indian_Market", 500, s);
  const d = readLogDefaults("Indian_Market", s);
  assert.equal(d.riskUnit, 500);
  assert.deepEqual(formDefaultsFrom("Indian_Market", d), { underlying: "Other", underlyingOther: "RELIANCE", quantity: "1" });
  // A screenshot's units, remembered by an older version, are not lots.
  assert.deepEqual(formDefaultsFrom("Indian_Market", { underlying: "NIFTY", quantity: 65 }), { underlying: "NIFTY" });
  assert.deepEqual(formDefaultsFrom("Indian_Market", { underlying: "NIFTY", quantity: 70 }), { underlying: "NIFTY", quantity: "70" });
});

test("broken or blocked storage gives no defaults and never throws", () => {
  const broken = { getItem: () => "{not json", setItem: () => { throw new Error("full"); } };
  assert.deepEqual(readLogDefaults("Forex", broken), {});
  assert.doesNotThrow(() => rememberLogDefaults("Forex", { pair: "EURUSD" }, broken));
});
