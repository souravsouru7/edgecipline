import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildTradePayload, emptyTrade, profitIsTyped, tradeFromServer, withDerivedProfit,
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
  assert.equal(opt.lotSize, 25);
  assert.equal(opt.instrumentType, "OPTION");

  const eq = buildTradePayload({ ...emptyTrade("Indian_Market"), stockSymbol: "tcs", sharesQty: "10" },
    { market: "Indian_Market", instrumentType: "EQUITY", mode: "add" });
  assert.equal(eq.pair, "TCS");
  assert.equal(eq.segment, "EQUITY");
});

test("edit keeps a stored lot size and normalises comma tags", () => {
  const form = tradeFromServer({ underlying: "NIFTY", lotSize: 75, strikePrice: 26000, emotionalTags: "Fear, Calm", tradeDate: "2026-11-30T10:00:00Z" }, "Indian_Market");
  assert.deepEqual(form.emotionalTags, ["Fear", "Calm"]);
  assert.equal(form.tradeDate, "2026-11-30");
  const payload = buildTradePayload(form, { market: "Indian_Market", instrumentType: "OPTION", mode: "edit" });
  assert.equal(payload.lotSize, 75);
  const changed = buildTradePayload({ ...form, underlying: "BANK NIFTY" }, { market: "Indian_Market", instrumentType: "OPTION", mode: "edit" });
  assert.equal(changed.lotSize, 15);
});
