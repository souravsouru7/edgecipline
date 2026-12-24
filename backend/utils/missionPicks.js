"use strict";

// Which missions fit this trader, from their own trades (no AI, no database).
//
// For each habit a mission trains: how often did it slip, and did the trades
// where it slipped lose money? The costliest and most frequent slips come
// first, each with its proof ("7 of 20 trades had no stop loss ...").
//
// ₹ and $ are never added together: each market is judged on its own.

const { validateTradeForMission } = require("./missionGrading");
const { findRevengeTrades, isFomo } = require("./tradeHabits");
const { setupScoreMinFor } = require("./missionTiers");
const { money } = require("./tiltGuard");

const MIN_TRADES = 3; // below this there is nothing to look at
const MIN_KNOWN = 5; // trades that must say something about a habit
const DONE_REST_DAYS = 30;
const SKIP_REST_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
const MARKETS = Object.freeze({
  Forex: { label: "Forex", currency: "$" },
  Indian_Market: { label: "the Indian market", currency: "₹" },
});

// per validationType:
//   minRate  share of trades that must slip before it is worth a mission
//   costs    the slip can lose money (a missing note can't, so it never claims to)
//   soft     a matter of degree (mood, confidence, score), not a broken rule: it
//            is only blamed for money when those trades did worse than the others
//   text     what the slipped trades did
const HABITS = Object.freeze({
  stop_loss_required: { key: "stop_loss", minRate: 0.1, costs: true, text: () => "had no stop loss" },
  risk_per_trade: { key: "risk", minRate: 0.2, costs: true, text: (c) => `risked more than ${c.riskPercentMax ?? 1}% of your account` },
  risk_reward_minimum: { key: "risk_reward", minRate: 0.3, costs: true, text: (c) => `had a risk:reward below 1:${c.rrMin ?? 1.5}` },
  no_revenge_trade: { key: "revenge", minRate: 0.05, costs: true, text: () => "were revenge trades" },
  no_fomo_trade: { key: "fomo", minRate: 0.05, costs: true, text: () => "were FOMO trades" },
  plan_adherence: { key: "plan", minRate: 0.2, costs: true, text: () => "did not follow your plan" },
  checklist_every_trade: { key: "checklist", minRate: 0.3, costs: true, text: () => "had no checklist" },
  high_confidence_only: { key: "confidence", minRate: 0.3, costs: true, soft: true, text: (c) => (c.confidenceMin <= 3 ? "were taken with low confidence" : "were taken without high confidence") },
  calm_mood_percentage: { key: "mood", minRate: 0.4, costs: true, soft: true, text: () => "were taken without a calm mood" },
  lesson_on_loss: { key: "lesson", minRate: 0.4, costs: false, noun: "losing trades", text: () => "have no lesson written" },
  psychology_fields_complete: { key: "psychology", minRate: 0.4, costs: false, text: () => "have no mood or confidence filled in" },
  daily_loss_limit: { key: "daily_limit", minRate: 0.05, minSlips: 1, costs: true, noun: "trading days", text: () => "went past your daily loss limit" },
  daily_reflection: { key: "reflection", minRate: 0.5, costs: false, noun: "trading days", text: () => "have no reflection" },
  trade_logged: { key: "journal", minRate: 0.3, costs: false, text: () => "were logged a day or more late" },
  weekly_review_completed: { key: "weekly", minRate: 0.5, minKnown: 2, costs: false, noun: "weeks", text: () => "had no weekly report" },
});
const SCORE_HABIT = Object.freeze({ key: "setup_score", minRate: 0.3, costs: true, soft: true, text: (_c, min) => `scored below ${min}% on your setup rules` });

/** The habit a mission trains. Two missions with the same key train the same one. */
function habitOf(mission = {}) {
  if (mission.validationType === "checklist_every_trade" && setupScoreMinFor(mission) !== null) return SCORE_HABIT;
  return HABITS[mission.validationType] || null;
}

const pnl = (t) => (Number.isFinite(t.profit) ? t.profit : 0);
const sum = (list) => list.reduce((s, t) => s + pnl(t), 0);

// Did the slipped trades do worse than the rest? Needs a few of each to say so.
const MIN_COMPARE = 3;
function didWorse(slipped, all) {
  const rest = all.filter((t) => !slipped.includes(t));
  if (slipped.length < MIN_COMPARE || rest.length < MIN_COMPARE) return false;
  return sum(slipped) / slipped.length < sum(rest) / rest.length;
}

function daysOf(trades, dayOf) {
  const days = new Map();
  for (const t of trades) days.set(dayOf(t), [...(days.get(dayOf(t)) || []), t]);
  return days;
}

/**
 * Everything the readers below need about one market.
 * ctx: { reflections: Map(day → reflection), dayKey(date), limits }
 */
function marketView(trades, market, ctx) {
  const dayOf = (t) => ctx.dayKey(t.tradeDate || t.createdAt);
  const limits = ctx.limits?.[market] || {};
  return {
    market, trades, dayOf,
    days: daysOf(trades, dayOf),
    revenge: findRevengeTrades(trades, ctx.dayKey),
    accountSize: Number(limits.accountSize) > 0 ? Number(limits.accountSize) : null,
    lossLimit: Number(limits.dailyLossLimit) > 0 ? Number(limits.dailyLossLimit) : null,
    reflectionFor: (t) => ctx.reflections?.get(dayOf(t)) || null,
  };
}

/** → { known, slipped: [trades], slips } for one mission in one market, or null. */
function measure(mission, view, ctx) {
  const perTrade = (grade) => {
    const graded = view.trades.map((t) => [t, grade(t)]).filter(([, ok]) => ok !== null);
    const slipped = graded.filter(([, ok]) => !ok).map(([t]) => t);
    return { known: graded.length, slips: slipped.length, slipped };
  };
  switch (mission.validationType) {
    case "no_revenge_trade": return perTrade((t) => !view.revenge.has(t));
    case "no_fomo_trade": return perTrade((t) => !isFomo(t));
    case "trade_logged": return perTrade((t) => (t.tradeDate && t.createdAt ? ctx.dayKey(t.createdAt) <= view.dayOf(t) : null));
    case "daily_reflection": {
      const missing = [...view.days.keys()].filter((d) => !ctx.reflections?.has(d));
      return { known: view.days.size, slips: missing.length, slipped: [] };
    }
    case "daily_loss_limit": {
      if (!view.lossLimit) return null;
      const over = [...view.days.values()].filter((list) => sum(list) < -view.lossLimit);
      return { known: view.days.size, slips: over.length, slipped: over.flat() };
    }
    default:
      return perTrade((t) => validateTradeForMission(t, mission, { reflection: view.reflectionFor(t), accountSize: view.accountSize }).passed);
  }
}

function judge(mission, view, ctx, namesMarket) {
  const habit = habitOf(mission);
  const m = measure(mission, view, ctx);
  if (!m || m.known < (habit.minKnown ?? MIN_KNOWN) || m.slips < (habit.minSlips ?? 2)) return null;
  const rate = m.slips / m.known;
  if (rate < habit.minRate) return null;
  // Net, not only the losers: "those trades lost" must be true as a whole.
  const blamed = habit.costs && (!habit.soft || didWorse(m.slipped, view.trades));
  const cost = blamed ? Math.max(0, -sum(m.slipped)) : 0;
  const allLosses = -sum(view.trades.filter((t) => pnl(t) < 0));
  const costShare = allLosses > 0 ? Math.min(1, cost / allLosses) : 0;
  const meta = MARKETS[view.market];
  const noun = habit.noun || "trades";
  const where = namesMarket ? ` in ${meta.label}` : "";
  const proof = `${m.slips} of ${m.known} ${noun}${where} ${habit.text(mission.validationConfig || {}, setupScoreMinFor(mission))} in the last ${ctx.lookbackDays} days.`;
  const lost = Math.round(cost) > 0
    ? ` Those ${habit.noun === "trading days" ? "days" : "trades"} lost ${money(cost, meta.currency)} overall.`
    : "";
  return {
    habit: habit.key, market: view.market, slips: m.slips, known: m.known, rate,
    cost: Math.round(cost * 100) / 100,
    score: 0.6 * costShare + 0.4 * rate,
    reason: `${proof}${lost}`,
  };
}

/** The strongest finding for one mission across the trader's markets, or null. */
function judgeMission(mission, views, ctx) {
  if (!habitOf(mission)) return null;
  if (mission.validationType === "weekly_review_completed") {
    const { done = 0, expected = 0 } = ctx.weekly || {};
    const slips = Math.max(0, expected - done);
    if (expected < 2 || slips / expected < HABITS.weekly_review_completed.minRate) return null;
    return {
      habit: "weekly", market: null, slips, known: expected, rate: slips / expected, cost: 0, score: 0.4 * (slips / expected),
      reason: `${slips} of ${expected} weeks had no weekly report in the last ${ctx.lookbackDays} days.`,
    };
  }
  const traded = views.filter((v) => v.trades.length > 0);
  return traded.map((v) => judge(mission, v, ctx, traded.length > 1)).filter(Boolean)
    .sort((a, b) => (b.cost > 0) - (a.cost > 0) || b.score - a.score)[0] || null;
}

// Easier first: a lower bar, then a shorter run.
const strictness = (m) => (m.validationConfig?.confidenceMin || setupScoreMinFor(m) || 0);
const easierFirst = (a, b) => strictness(a) - strictness(b) || a.target - b.target || (a.sortOrder || 0) - (b.sortOrder || 0);

/**
 * @param {object} input
 *   templates   missions this trader may start (already filtered by plan)
 *   trades      { Forex: [], Indian_Market: [] } from the lookback window
 *   history     [{ mission: snapshot, templateId, status: "open"|"completed"|"archived", at }]
 *   ctx         { reflections, dayKey, limits, weekly, lookbackDays, now }
 *   max         how many picks
 * @returns {{ tradeCount, insufficient, needed, foundWeakSpot, picks: [{ template, reason, rate, ... }] }}
 */
function pickMissions({ templates, trades, history = [], ctx, max = 3 }) {
  const views = Object.keys(MARKETS).map((m) => marketView(trades[m] || [], m, ctx));
  const tradeCount = views.reduce((s, v) => s + v.trades.length, 0);
  if (tradeCount < MIN_TRADES) {
    return { tradeCount, insufficient: true, needed: MIN_TRADES - tradeCount, foundWeakSpot: false, picks: [] };
  }

  const now = ctx.now ? new Date(ctx.now).getTime() : Date.now();
  const within = (h, days) => h.at && now - new Date(h.at).getTime() < days * DAY_MS;
  const keysWhere = (test) => new Set(history.filter(test).map((h) => habitOf(h.mission)?.key).filter(Boolean));
  const busy = keysWhere((h) => h.status === "open");
  const resting = keysWhere((h) => h.status === "archived" && within(h, SKIP_REST_DAYS));
  const doneEver = new Set(history.filter((h) => h.status === "completed").map((h) => String(h.templateId)));
  const doneLately = new Set(history.filter((h) => h.status === "completed" && within(h, DONE_REST_DAYS)).map((h) => String(h.templateId)));

  // One list per habit; missions that can't be tracked yet are never offered.
  const byHabit = new Map();
  for (const t of [...templates].sort(easierFirst)) {
    const key = habitOf(t)?.key;
    if (!key || busy.has(key) || resting.has(key)) continue;
    if (t.validationType === "risk_per_trade" && !views.some((v) => v.trades.length && v.accountSize)) continue;
    byHabit.set(key, [...(byHabit.get(key) || []), t]);
  }

  const found = [];
  for (const list of byHabit.values()) {
    const fresh = list.filter((t) => !doneLately.has(String(t._id)));
    // The next step up, or the hardest again once every step was done long ago.
    const steps = fresh.filter((t) => !doneEver.has(String(t._id)));
    for (const template of steps.length ? steps : fresh.slice(-1)) {
      const finding = judgeMission(template, views, ctx);
      if (finding) { found.push({ template, ...finding }); break; }
    }
  }
  // Habits that lost money first, then the ones that only slip.
  found.sort((a, b) => (b.cost > 0) - (a.cost > 0) || b.score - a.score || (a.template.sortOrder || 0) - (b.template.sortOrder || 0));
  if (found.length) return { tradeCount, insufficient: false, needed: 0, foundWeakSpot: true, picks: found.slice(0, max) };

  // Nothing stands out: say so, and offer one easy habit instead of inventing a weakness.
  const starter = [...byHabit.values()].flat()
    .filter((t) => !doneEver.has(String(t._id)))
    .sort((a, b) => (b.difficulty === "beginner") - (a.difficulty === "beginner") || (a.sortOrder || 0) - (b.sortOrder || 0))[0];
  const reason = tradeCount < MIN_KNOWN
    ? `${tradeCount} trades are too few to spot a pattern yet. This is a good habit to build meanwhile.`
    : `No weak spot in your last ${ctx.lookbackDays} days of trades. This is a good habit to build.`;
  return {
    tradeCount, insufficient: false, needed: 0, foundWeakSpot: false,
    picks: starter ? [{ template: starter, habit: habitOf(starter).key, market: null, slips: 0, known: 0, rate: 0, cost: 0, score: 0, reason }] : [],
  };
}

module.exports = { MIN_KNOWN, MIN_TRADES, habitOf, pickMissions };
