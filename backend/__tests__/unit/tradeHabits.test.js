"use strict";

// One reader for a trade's habits. "Not filled in" must always be null.

const h = require("../../utils/tradeHabits");

const dayKey = (d) => new Date(d).toISOString().slice(0, 10);
const at = (time, day = "2026-12-10") => new Date(`${day}T${time}:00Z`);
const noon = (day = "2026-12-10") => at("12:00", day);

describe("nothing filled in is not known, never bad", () => {
  test("empty trade", () => {
    expect(h.planFollowed({})).toBeNull();
    expect(h.confidenceOf({})).toBeNull();
    expect(h.moodOf({})).toBeNull();
    expect(h.riskRewardOf({})).toBeNull();
    expect(h.setupScoreOf({ setupScore: null })).toBeNull();
    expect(h.riskPercentOf({}, 1000)).toBeNull();
    expect(h.lessonWritten({})).toBeNull();
    expect(h.isFomo({})).toBe(false);
  });
  test("a quick log never asked for a stop or a checklist", () => {
    expect(h.stopLossSet({ logMode: "quick" })).toBeNull();
    expect(h.checklistUsed({ logMode: "quick" })).toBeNull();
    expect(h.stopLossSet({ logMode: "full" })).toBe(false);
    expect(h.stopLossSet({ stopLoss: 0 })).toBe(false);
    expect(h.stopLossSet({ logMode: "quick", stopLoss: 1.1 })).toBe(true);
    expect(h.checklistUsed({ setupRules: [{ label: "a", followed: false }] })).toBe(true);
    expect(h.checklistUsed({ setupRules: [] })).toBe(false);
  });
});

describe("plan, confidence, mood: the trade first, then the day's reflection", () => {
  const day = { followedPlan: "no", confidence: 2, mood: 1 };
  test("the trade's own answer wins", () => {
    expect(h.planFollowed({ followedPlan: "yes" }, day)).toBe(true);
    expect(h.planFollowed({ followedPlan: "no", entryBasis: "Plan" })).toBe(false);
    expect(h.planFollowed({ entryBasis: "Plan" }, day)).toBe(true);
    expect(h.planFollowed({ entryBasis: "Impulsive" })).toBe(false);
    expect(h.confidenceOf({ confidence: "High" }, day)).toBe(4);
    expect(h.moodOf({ mood: 5 }, day)).toBe(5);
  });
  test("falls back to the reflection; a skipped one says nothing", () => {
    expect(h.planFollowed({ entryBasis: "Custom" }, day)).toBe(false);
    expect(h.planFollowed({}, { followedPlan: "partly" })).toBe(false);
    expect(h.planFollowed({}, { followedPlan: "no_trades" })).toBeNull();
    expect(h.confidenceOf({ confidence: "" }, day)).toBe(2);
    expect(h.moodOf({}, day)).toBe(1);
    expect(h.moodOf({}, { ...day, skipped: true })).toBeNull();
  });
});

test("risk:reward reads prices, the saved ratio and a custom ratio", () => {
  expect(h.riskRewardOf({ entryPrice: 100, stopLoss: 90, takeProfit: 130 })).toBe(3);
  expect(h.riskRewardOf({ riskRewardRatio: "1:2" })).toBe(2);
  expect(h.riskRewardOf({ riskRewardRatio: "custom", riskRewardCustom: "1:1.2" })).toBe(1.2);
});

test("FOMO: tag or note; lesson: lesson box or notes, losses only", () => {
  expect(h.isFomo({ emotionalTags: ["FOMO"] })).toBe(true);
  expect(h.isFomo({ notes: "pure fomo entry" })).toBe(true);
  expect(h.isFomo({ notes: "fomorian" })).toBe(false);
  expect(h.lessonWritten({ profit: -5, lesson: "Wait for the close" })).toBe(true);
  expect(h.lessonWritten({ profit: -5, notes: "Entered too early" })).toBe(true);
  expect(h.lessonWritten({ profit: -5 })).toBe(false);
  expect(h.lessonWritten({ profit: 5 })).toBeNull();
});

describe("risk %", () => {
  const long = { type: "BUY", entryPrice: 100, exitPrice: 95, stopLoss: 90, profit: -50 };
  test("from entry, stop, exit and P&L against the account size", () => {
    expect(h.riskMoneyOf(long)).toBe(100);
    expect(h.riskPercentOf(long, 10000)).toBe(1);
    expect(h.riskPercentOf({ ...long, type: "SELL", exitPrice: 105, stopLoss: 110 }, 5000)).toBe(2);
    expect(h.riskPercentOf({ profit: -300, rMultiple: -1.5 }, 20000)).toBe(1);
  });
  test("the account size wins over a balance read from a screenshot", () => {
    expect(h.riskPercentOf({ ...long, balance: 1000 }, 10000)).toBe(1);
    expect(h.riskPercentOf({ ...long, balance: 1000 })).toBe(10);
  });
  test("not known: no account, no stop, break-even, stop on the wrong side, odd P&L", () => {
    expect(h.riskPercentOf(long)).toBeNull();
    expect(h.riskPercentOf({ ...long, stopLoss: null }, 10000)).toBeNull();
    expect(h.riskPercentOf({ ...long, exitPrice: 100, profit: 0 }, 10000)).toBeNull();
    expect(h.riskPercentOf({ ...long, stopLoss: 105 }, 10000)).toBeNull();
    expect(h.riskPercentOf({ ...long, profit: 50 }, 10000)).toBeNull();
  });
});

describe("revenge trades", () => {
  const loss = { pair: "EURUSD", lotSize: 0.1, profit: -20, tradeDate: noon(), createdAt: at("09:00") };
  const next = { pair: "EURUSD", lotSize: 0.3, profit: -60, tradeDate: noon(), createdAt: at("09:20") };
  const find = (...list) => [...h.findRevengeTrades(list, dayKey)];

  test("bigger size on the same pair right after a loss", () => {
    expect(find(next, loss)).toEqual([next]);
  });
  test("two normal trades on one day are not revenge", () => {
    expect(find(loss, { ...next, lotSize: 0.1 })).toEqual([]);
    expect(find(loss, { ...next, pair: "GBPUSD" })).toEqual([]);
    expect(find({ ...loss, profit: 20 }, next)).toEqual([]);
    expect(find(loss, { ...next, lotSize: null })).toEqual([]);
  });
  test("logged later or imported together: the order is unknown, so only tags count", () => {
    const old = { ...loss, tradeDate: noon("2026-12-01") };
    const oldNext = { ...next, tradeDate: noon("2026-12-01") };
    expect(find(old, oldNext)).toEqual([]);
    expect(find(loss, { ...next, createdAt: at("09:00") })).toEqual([]);
    const tagged = { ...oldNext, mistakeTag: "Revenge trade" };
    expect(find(old, tagged)).toEqual([tagged]);
    const feeling = { ...oldNext, emotionalTags: ["Revenge"] };
    expect(find(old, feeling)).toEqual([feeling]);
  });
});
