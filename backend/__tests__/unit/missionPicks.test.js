"use strict";

// Picks come from the trader's own trades: the right mission first, with
// numbers that are true.

const { habitOf, pickMissions } = require("../../utils/missionPicks");
const { MISSION_TEMPLATES } = require("../../data/missionTemplates");
const { templateLevel } = require("../../utils/missionTiers");

const NOW = new Date("2026-12-20T12:00:00Z");
const ALL = MISSION_TEMPLATES.map((t) => ({ ...t, _id: t.name }));
const BASIC = ALL.filter((t) => templateLevel(t) === "basic");
const dayKey = (d) => new Date(d).toISOString().slice(0, 10);
const day = (n) => `2026-12-${String(n).padStart(2, "0")}`;

// A trader with no weak spot: 10 trades on 10 days, half of them losses.
const clean = (i, over = {}) => ({
  id: i, pair: "EURUSD", type: "BUY", lotSize: 0.1, entryPrice: 100, exitPrice: i % 2 ? 95 : 105, stopLoss: 90, takeProfit: 130,
  profit: i % 2 ? -50 : 50, setupRules: [{ label: "a", followed: true }], setupScore: 100, followedPlan: "yes",
  mood: 4, confidence: "High", lesson: "Wait for the close", emotionalTags: ["Calm"],
  tradeDate: new Date(`${day(i + 1)}T12:00:00Z`), createdAt: new Date(`${day(i + 1)}T10:00:00Z`), ...over,
});
const many = (n, over = () => ({})) => Array.from({ length: n }, (_, i) => clean(i, over(i)));
const allReflected = new Map(Array.from({ length: 28 }, (_, i) => [day(i + 1), { followedPlan: "yes", mood: 4, confidence: 4 }]));

const pick = ({ forex = [], indian = [], templates = ALL, history = [], reflections = allReflected, weekly = { done: 2, expected: 2 }, limits = {}, max = 3 } = {}) =>
  pickMissions({ templates, trades: { Forex: forex, Indian_Market: indian }, history, max, ctx: { reflections, dayKey, limits, weekly, lookbackDays: 30, now: NOW } });
const names = (r) => r.picks.map((p) => p.template.name);

test("every built-in mission trains a known habit", () => {
  expect(ALL.filter((t) => !habitOf(t))).toEqual([]);
});

describe("one clear weakness → that mission first, with the right numbers", () => {
  test.each([
    ["no stop loss", () => ({ stopLoss: 0, takeProfit: null, riskRewardRatio: "1:2" }), "Stop Loss on Every Trade", "had no stop loss"],
    ["revenge", () => ({ mistakeTag: "Revenge trade" }), "No Revenge Trades — 14 Days", "were revenge trades"],
    ["FOMO", () => ({ emotionalTags: ["FOMO"] }), "No FOMO Trades — 7 Days", "were FOMO trades"],
    ["low risk:reward", () => ({ takeProfit: 105 }), "Risk:Reward Discipline", "had a risk:reward below 1:1.5"],
    ["breaks the plan", () => ({ followedPlan: "no" }), "Follow Your Plan — 20 Trades", "did not follow your plan"],
    ["no checklist", () => ({ setupRules: [], setupScore: null }), "Checklist Every Trade", "had no checklist"],
    ["off setup", () => ({ setupScore: 50 }), "A+ Setups Only — This Week", "scored below 80% on your setup rules"],
    ["low confidence", () => ({ confidence: "Low" }), "Avoid Low-Confidence Setups", "were taken with low confidence"],
  ])("%s", (_label, weak, name, words) => {
    // Trades 1, 3, 5, 7 (four of the five losses) carry the weakness.
    const r = pick({ forex: many(10, (i) => (i % 2 && i < 9 ? weak() : {})) });
    expect(names(r)[0]).toBe(name);
    expect(r.picks[0].reason).toBe(`4 of 10 trades ${words} in the last 30 days. Those trades lost $200 overall.`);
    expect(r.foundWeakSpot).toBe(true);
  });

  test("habits that cost no money never claim they did", () => {
    const r = pick({ forex: many(10), reflections: new Map() });
    expect(names(r)).toEqual(["Daily Reflection Streak"]);
    expect(r.picks[0].reason).toBe("10 of 10 trading days have no reflection in the last 30 days.");
    const lesson = pick({ forex: many(20, (i) => ({ profit: -50, exitPrice: 95, lesson: i % 2 ? "" : "Wait for the close" })) });
    expect(lesson.picks[0].reason).toBe("10 of 20 losing trades have no lesson written in the last 30 days.");
  });

  test("weekly reports, late logging, daily limit, risk %", () => {
    expect(pick({ forex: many(10), weekly: { done: 1, expected: 4 } }).picks[0].reason).toBe("3 of 4 weeks had no weekly report in the last 30 days.");
    expect(names(pick({ forex: many(10, (i) => ({ createdAt: new Date(`${day(i + 3)}T10:00:00Z`) })) }))).toEqual(["14-Day Trade Journal Streak"]);
    const limit = pick({ forex: many(10), limits: { Forex: { dailyLossLimit: 40 } } });
    expect(limit.picks[0].reason).toBe("5 of 10 trading days went past your daily loss limit in the last 30 days. Those days lost $250 overall.");
    const risk = pick({ forex: many(10), limits: { Forex: { accountSize: 5000 } } });
    expect(names(risk)[0]).toBe("1% Risk Discipline");
    expect(names(pick({ forex: many(10), limits: { Forex: { accountSize: 50000 } } }))).not.toContain("1% Risk Discipline");
  });
});

test("the costliest habit comes first, not the first in the list", () => {
  const r = pick({
    forex: many(10, (i) => {
      if (i < 3) return { stopLoss: 0, takeProfit: null, riskRewardRatio: "1:2", profit: -10 };
      if (i < 6) return { emotionalTags: ["FOMO"], profit: -400 };
      return { profit: 50 };
    }),
  });
  expect(names(r).slice(0, 2)).toEqual(["No FOMO Trades — 7 Days", "Stop Loss on Every Trade"]);
});

test("a habit that lost money comes before one that only slips more often", () => {
  const r = pick({ forex: many(10, (i) => (i === 1 || i === 3 ? { emotionalTags: ["FOMO"] } : {})), reflections: new Map(), weekly: { done: 0, expected: 4 } });
  expect(names(r)).toEqual(["No FOMO Trades — 7 Days", "Daily Reflection Streak", "4 Weekly Reviews"]);
});

test("mood, confidence and score are blamed for money only when those trades did worse", () => {
  const all = pick({ forex: many(10, () => ({ mood: 3, profit: -50, exitPrice: 95 })) });
  expect(all.picks.find((p) => p.habit === "mood").reason).toBe("10 of 10 trades were taken without a calm mood in the last 30 days.");
  const worse = pick({ forex: many(10, (i) => (i % 2 ? { mood: 2 } : {})) });
  expect(worse.picks[0].reason).toBe("5 of 10 trades were taken without a calm mood in the last 30 days. Those trades lost $250 overall.");
});

test("slipped trades that made money overall are not called a loss", () => {
  const r = pick({ forex: many(10, (i) => (i < 4 ? { stopLoss: 0, takeProfit: null, riskRewardRatio: "1:2", profit: 100 } : {})) });
  expect(r.picks[0].reason).toBe("4 of 10 trades had no stop loss in the last 30 days.");
});

describe("nothing made up", () => {
  test("a clean trader: no weak spot, one good habit", () => {
    const r = pick({ forex: many(10) });
    expect(r).toMatchObject({ foundWeakSpot: false, insufficient: false });
    expect(r.picks).toHaveLength(1);
    expect(r.picks[0].reason).toBe("No weak spot in your last 30 days of trades. This is a good habit to build.");
  });
  test("empty fields and quick logs are not weaknesses", () => {
    const r = pick({
      templates: ALL.filter((t) => t.validationType !== "psychology_fields_complete"),
      forex: many(10, () => ({ logMode: "quick", stopLoss: null, takeProfit: null, setupRules: [], setupScore: null, followedPlan: "", mood: null, confidence: "", lesson: "x lesson" })),
      reflections: new Map([...allReflected.keys()].map((k) => [k, {}])),
    });
    expect(r.foundWeakSpot).toBe(false);
  });
  test("one slip is not a pattern", () => {
    expect(pick({ forex: many(10, (i) => (i === 1 ? { mistakeTag: "Revenge trade" } : {})) }).foundWeakSpot).toBe(false);
  });
  test("two normal trades on one day are not revenge", () => {
    const pairs = Array.from({ length: 10 }, (_, i) => clean(Math.floor(i / 2), {
      profit: i % 2 ? 50 : -50, exitPrice: i % 2 ? 105 : 95, createdAt: new Date(`${day(Math.floor(i / 2) + 1)}T1${i % 2}:00:00Z`),
    }));
    expect(pick({ forex: pairs }).foundWeakSpot).toBe(false);
  });
  test("0, 2, 3 and 4 trades", () => {
    expect(pick()).toMatchObject({ insufficient: true, needed: 3, picks: [] });
    expect(pick({ forex: many(2) })).toMatchObject({ insufficient: true, needed: 1, tradeCount: 2 });
    for (const n of [3, 4]) {
      const r = pick({ forex: many(n, () => ({ stopLoss: 0 })) });
      expect(r).toMatchObject({ insufficient: false, foundWeakSpot: false });
      expect(r.picks[0].reason).toMatch(new RegExp(`^${n} trades are too few`));
    }
  });
});

describe("two markets", () => {
  test("judged apart, named, in their own currency, never added", () => {
    const r = pick({
      forex: many(6),
      indian: many(6, (i) => (i % 2 ? { emotionalTags: ["FOMO"], profit: -1400 } : { profit: 100 })),
    });
    expect(r.picks[0].reason).toBe("3 of 6 trades in the Indian market were FOMO trades in the last 30 days. Those trades lost ₹4,200 overall.");
  });
  test("three trades in each market are not five in one", () => {
    const weak = () => ({ emotionalTags: ["FOMO"] });
    expect(pick({ forex: many(3, weak), indian: many(3, weak) }).foundWeakSpot).toBe(false);
  });
});

describe("history", () => {
  const revenge = many(10, (i) => (i % 2 ? { mistakeTag: "Revenge trade" } : {}));
  const short = ALL.find((t) => t.name === "No Revenge Trades — 14 Days");
  const long = ALL.find((t) => t.name === "No Revenge Trades — 30 Days");
  const ago = (days) => new Date(NOW.getTime() - days * 86400000);
  const entry = (mission, status, at = null) => ({ mission, templateId: mission._id, status, at });

  test("one pick per habit", () => {
    expect(names(pick({ forex: revenge, max: 10 })).filter((n) => /Revenge/.test(n))).toEqual([short.name]);
  });
  test("the longer one after the shorter is finished; again once both are old", () => {
    expect(names(pick({ forex: revenge, history: [entry(short, "completed", ago(3))] }))[0]).toBe(long.name);
    const both = (days) => [entry(short, "completed", ago(days)), entry(long, "completed", ago(days))];
    expect(names(pick({ forex: revenge, history: both(5) }))).not.toContain(long.name);
    expect(names(pick({ forex: revenge, history: both(45) }))[0]).toBe(long.name);
  });
  test("a basic plan never gets the longer Pro mission", () => {
    expect(names(pick({ forex: revenge, templates: BASIC, history: [entry(short, "completed", ago(3))] }))).not.toContain(long.name);
  });
  test("running or lately skipped habits are left alone", () => {
    expect(names(pick({ forex: revenge, history: [entry(short, "open")] })).join()).not.toMatch(/Revenge/);
    expect(names(pick({ forex: revenge, history: [entry(short, "archived", ago(5))] })).join()).not.toMatch(/Revenge/);
    expect(names(pick({ forex: revenge, history: [entry(short, "archived", ago(20))] }))[0]).toBe(short.name);
  });
  test("everything running: nothing to pick, nothing invented", () => {
    expect(pick({ forex: many(10), history: ALL.map((t) => entry(t, "open")) }).picks).toEqual([]);
  });
});
