import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyQuickLog, quickLogPayload, quickLogToFormDraft, quickProfit, validateQuickLog } from "./quickLog.mjs";
import { clearHandoff, peekHandoff, putHandoff } from "./logHandoff.mjs";

const ready = (over = {}) => ({ ...emptyQuickLog("Forex"), symbol: "eurusd", profit: "120", emotion: "Calm", followedPlan: "yes", ...over });

test("starts from remembered instrument and 1R", () => {
  assert.equal(emptyQuickLog("Forex", { pair: "XAUUSD", riskUnit: 50 }).symbol, "XAUUSD");
  assert.equal(emptyQuickLog("Forex", { riskUnit: 50 }).riskUnit, "50");
  const eq = emptyQuickLog("Indian_Market", { instrumentType: "EQUITY", stockSymbol: "TCS", underlying: "NIFTY" });
  assert.deepEqual([eq.instrumentType, eq.symbol], ["EQUITY", "TCS"]);
});

test("everything required is reported at once", () => {
  const errors = validateQuickLog(emptyQuickLog("Forex"), { market: "Forex" });
  assert.deepEqual(Object.keys(errors), ["symbol", "profit", "emotion", "followedPlan"]);
  assert.deepEqual(validateQuickLog(ready(), { market: "Forex" }), {});
});

test("R mode needs R and the value of 1R; P&L = R x 1R", () => {
  const errors = validateQuickLog(ready({ resultMode: "r", r: "", riskUnit: "" }), { market: "Forex" });
  assert.ok(errors.r && errors.riskUnit && !errors.profit);
  assert.equal(quickProfit(ready({ resultMode: "r", r: "-1.5", riskUnit: "40" })), -60);
});

test("payload: Forex and Indian shapes, quick mode, plan + emotion", () => {
  const fx = quickLogPayload(ready({ side: "SELL" }), { market: "Forex", tradeDate: "2026-12-01" });
  assert.deepEqual(fx, {
    logMode: "quick", type: "SELL", tradeDate: "2026-12-01", profit: 120, rMultiple: null,
    emotionalTags: ["Calm"], followedPlan: "yes", pair: "EURUSD",
  });
  const opt = quickLogPayload(ready({ symbol: "nifty" }), { market: "Indian_Market", tradeDate: "2026-12-01" });
  assert.equal(opt.instrumentType, "OPTION");
  assert.equal(opt.underlying, "NIFTY");
  const eq = quickLogPayload(ready({ symbol: "tcs", instrumentType: "EQUITY", resultMode: "r", r: "2", riskUnit: "500" }), { market: "Indian_Market", tradeDate: "2026-12-01" });
  assert.deepEqual([eq.stockSymbol, eq.profit, eq.rMultiple], ["TCS", 1000, 2]);
});

test("Add more detail carries the basics into the full form", () => {
  assert.deepEqual(quickLogToFormDraft(ready(), "Forex").draft, { type: "BUY", emotionalTags: ["Calm"], followedPlan: "yes", pair: "EURUSD" });
  const { draft, instrumentType } = quickLogToFormDraft(ready({ symbol: "banknifty" }), "Indian_Market");
  assert.equal(instrumentType, "OPTION");
  assert.deepEqual([draft.underlying, draft.underlyingOther], ["Other", "BANKNIFTY"]);
});

test("hand-offs expire and clear", () => {
  const m = new Map();
  const storage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  putHandoff("draft", "Forex", { pair: "EURUSD" }, { storage, now: 1000 });
  assert.deepEqual(peekHandoff("draft", "Forex", { storage, now: 2000 }), { pair: "EURUSD" });
  assert.equal(peekHandoff("draft", "Indian_Market", { storage, now: 2000 }), null);
  assert.equal(peekHandoff("draft", "Forex", { storage, now: 1000 + 31 * 60 * 1000 }), null);
  putHandoff("draft", "Forex", { a: 1 }, { storage });
  clearHandoff("draft", "Forex", { storage });
  assert.equal(peekHandoff("draft", "Forex", { storage }), null);
});

test("checklist hand-off: rules carried, plan preset only at 80%+", async () => {
  const { fromChecklist } = await import("./logHandoff.mjs");
  const a = fromChecklist({ setupName: "Breakout", rules: [{ label: "Trend", followed: true }, { label: "Level", followed: true }, { label: "", followed: true }], score: 100 });
  assert.equal(a.strategy, "Breakout");
  assert.equal(a.setupRules.length, 2);
  assert.equal(a.followedPlan, "yes");
  assert.equal(a.note, "From your checklist: 2 of 2 rules ticked");
  const b = fromChecklist({ setupName: "Breakout", rules: [{ label: "Trend", followed: true }, { label: "Level", followed: false }] });
  assert.equal(b.followedPlan, "");
  assert.equal(fromChecklist(null), null);
});
