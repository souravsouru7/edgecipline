import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildTradePayload, emptyTrade, profitIsTyped, tradeFromServer, withDerivedProfit, withLotSize,
} from "./tradeFormState.mjs";
import { firstErrorField, validateTradeForm } from "./validateTradeForm.mjs";

const TODAY = "2026-12-01";
const forexReady = () => ({
  ...emptyTrade("Forex"),
  pair: "EURUSD", type: "BUY", lotSize: "1", entryPrice: "1.1000", exitPrice: "1.1010", profit: "100",
  tradeDate: TODAY, riskRewardRatio: "1:2", mood: 4, confidence: "Medium", emotionalTags: ["Calm"],
});

test("a complete Forex add has no errors", () => {
  assert.deepEqual(validateTradeForm(forexReady(), { market: "Forex", mode: "add", today: TODAY }), {});
});

test("an empty add reports every missing field at once, in screen order", () => {
  const errors = validateTradeForm({ ...emptyTrade("Forex"), tradeDate: TODAY }, { market: "Forex", mode: "add", today: TODAY });
  const fields = Object.keys(errors);
  for (const f of ["pair", "lotSize", "entryPrice", "exitPrice", "riskRewardRatio", "mood", "confidence", "emotionalTags"]) {
    assert.ok(fields.includes(f), `missing error for ${f}`);
  }
  assert.equal(firstErrorField(errors), "pair");
  assert.ok(fields.indexOf("entryPrice") < fields.indexOf("riskRewardRatio"));
  assert.ok(fields.indexOf("riskRewardRatio") < fields.indexOf("mood"));
});

test("dates: not before joining, not in the future", () => {
  const t = forexReady();
  assert.ok(validateTradeForm({ ...t, tradeDate: "2027-01-01" }, { market: "Forex", today: TODAY }).tradeDate);
  assert.ok(validateTradeForm({ ...t, tradeDate: "2025-01-01" }, { market: "Forex", today: TODAY, accountCreatedDate: "2026-01-01" }).tradeDate);
});

test("shared rules are reported under their field (take-profit side)", () => {
  const errors = validateTradeForm({ ...forexReady(), stopLoss: "1.0950", takeProfit: "1.0900" }, { market: "Forex", today: TODAY });
  assert.ok(errors.takeProfit, JSON.stringify(errors));
});

test("Indian option add needs strike, lots and expiry", () => {
  const t = { ...emptyTrade("Indian_Market"), tradeDate: TODAY, riskRewardRatio: "1:2", mood: 3, confidence: "Low", emotionalTags: ["Fear"] };
  const errors = validateTradeForm(t, { market: "Indian_Market", instrumentType: "OPTION", mode: "add", today: TODAY });
  for (const f of ["strikePrice", "quantity", "expiryDate", "entryPrice"]) assert.ok(errors[f], f);
});

test("edit: psychology optional, P&L-only trade allowed", () => {
  const t = { ...emptyTrade("Indian_Market"), stockSymbol: "TCS", profit: "-500", tradeDate: TODAY, mood: null, emotionalTags: [] };
  const errors = validateTradeForm(t, { market: "Indian_Market", instrumentType: "EQUITY", mode: "edit", today: TODAY });
  assert.deepEqual(errors, {});
});

test("P&L is calculated from prices on add and typed only on edit without prices", () => {
  const next = withDerivedProfit({ ...forexReady(), profit: "" }, "exitPrice", "Forex", undefined, "add");
  assert.ok(Number(next.profit) > 0);
  const bare = { ...emptyTrade("Indian_Market"), stockSymbol: "TCS", profit: "-500" };
  assert.equal(profitIsTyped(bare, "Indian_Market", "EQUITY", "edit"), true);
  assert.equal(profitIsTyped(bare, "Indian_Market", "EQUITY", "add"), false);
});

test("payloads keep each market's shape", () => {
  const fx = buildTradePayload(forexReady(), { market: "Forex", mode: "add", setupRules: [{ label: "Trend", followed: true }, { label: "Level", followed: false }] });
  assert.equal(fx.pair, "EURUSD");
  assert.equal(fx.lotSize, 1);
  assert.equal(fx.setupScore, 50);
  assert.equal(fx.entryBasis, "Plan");

  const opt = buildTradePayload({ ...emptyTrade("Indian_Market"), strikePrice: "26100", quantity: "2", optionType: "PE", entryPrice: "80", exitPrice: "100", tradeDate: TODAY },
    { market: "Indian_Market", instrumentType: "OPTION", mode: "add" });
  assert.equal(opt.pair, "NIFTY 26100 PE");
  assert.equal(opt.lotSize, 65);
  assert.equal(opt.instrumentType, "OPTION");

  const eq = buildTradePayload({ ...emptyTrade("Indian_Market"), stockSymbol: "tcs", sharesQty: "10" },
    { market: "Indian_Market", instrumentType: "EQUITY", mode: "add" });
  assert.equal(eq.pair, "TCS");
  assert.equal(eq.segment, "EQUITY");
});

const pick = (form, change) => withLotSize(form, { ...form, ...change }, "Indian_Market");
const option = (extra = {}) => ({ ...emptyTrade("Indian_Market"), strikePrice: "26100", quantity: "1", entryPrice: "100", exitPrice: "110", ...extra });

test("the lot size fills in, follows the index and expiry, and keeps a typed one", () => {
  const form = option();
  assert.equal(form.lotSize, "65");
  assert.equal(withDerivedProfit(form, "exitPrice", "Indian_Market", "OPTION").profit, "650");
  assert.equal(withDerivedProfit({ ...form, type: "SELL" }, "type", "Indian_Market", "OPTION").profit, "-650");

  const sensex = pick({ ...form, expiryDate: "2026-12-31" }, { underlying: "SENSEX" });
  assert.equal(sensex.lotSize, "20");
  assert.equal(pick(sensex, { expiryDate: "2027-01-07" }).lotSize, "25");
  assert.equal(pick({ ...sensex, lotSize: "40" }, { expiryDate: "2027-01-07" }).lotSize, "40");
  assert.equal(emptyTrade("Indian_Market", { defaults: { underlying: "BANK NIFTY" } }).lotSize, "30");
  assert.equal(emptyTrade("Forex").lotSize, "");
});

test("a stock option needs its own lot size, and uses it for the P&L", () => {
  const ctx = { market: "Indian_Market", instrumentType: "OPTION", mode: "add" };
  const stock = pick(option(), { underlying: "Other" });
  assert.equal(stock.lotSize, "");
  assert.equal(withDerivedProfit(stock, "exitPrice", "Indian_Market", "OPTION").profit, "");
  assert.ok(validateTradeForm(stock, ctx).lotSize);
  assert.ok(validateTradeForm({ ...stock, lotSize: "500.5" }, ctx).lotSize);
  // Typing the symbol after the size must not clear it.
  const typed = pick({ ...stock, lotSize: "500" }, { underlyingOther: "RELIANCE" });
  assert.equal(typed.lotSize, "500");
  assert.equal(validateTradeForm(typed, ctx).lotSize, undefined);
  assert.equal(buildTradePayload(withDerivedProfit(typed, "lotSize", "Indian_Market", "OPTION"), ctx).profit, 5000);
});

test("a screenshot trade saved in units opens as lots", () => {
  const saved = { underlying: "NIFTY", pair: "NIFTY 25850 CE", quantity: 65, lotSize: 25, entryPrice: 103.25, exitPrice: 234.95, profit: 8560.5, expiryDate: "2026-12-15" };
  const form = tradeFromServer(saved, "Indian_Market");
  assert.deepEqual([form.quantity, form.lotSize, form.profit], ["1", "65", "8560.5"]);
  const bare = tradeFromServer({ ...saved, entryPrice: null, exitPrice: null, ocrJobId: "j" }, "Indian_Market");
  assert.equal(bare.quantity, "1");
});

test("edit keeps a stored lot size and normalises comma tags", () => {
  const form = tradeFromServer({ underlying: "NIFTY", lotSize: 75, strikePrice: 26000, emotionalTags: "Fear, Calm", tradeDate: "2026-11-30T10:00:00Z" }, "Indian_Market");
  assert.deepEqual(form.emotionalTags, ["Fear", "Calm"]);
  assert.equal(form.tradeDate, "2026-11-30");
  const payload = buildTradePayload(form, { market: "Indian_Market", instrumentType: "OPTION", mode: "edit" });
  assert.equal(payload.lotSize, 75);
  assert.equal(pick(form, { expiryDate: "2026-12-29" }).lotSize, "75");
  assert.equal(pick(form, { underlying: "BANK NIFTY" }).lotSize, "30");
});
