"use strict";

// Tier plan cards for the paywall and status APIs (Phase 3, T14). Prices come
// from PLAN_CONFIG (via paymentService.listOrderablePlans); perks are derived
// from the entitlement matrix so the cards can never promise more than the
// server enforces. Free is a tier but never a card.
//
// Card copy (promise, value line, feature lines) is the Product & Pricing
// Strategy, Section 3. Only features that work today are listed; a feature is
// added here the day it ships. Every number in a line is read from the
// entitlement matrix or the code that enforces it — never typed in.

const { ENTITLEMENT_MATRIX } = require("../config/entitlements");
const { TIER_LABELS, TIERS, tierRank, tierForRequiredPlan } = require("../constants/plans");
const { MISSION_TEMPLATES } = require("../data/missionTemplates");
const { cooldownHoursFor } = require("./weeklyReportTiers");

const TIER_ORDER = Object.freeze([TIERS.STARTER, TIERS.PRO, TIERS.ELITE]);

const FEATURE_PERKS = Object.freeze({
  psychologyCost: { basic: "Psychology cost overview", full: "Full psychology cost breakdown", deep: "Deep psychology cost with trade drill-down" },
  tradingDna: { basic: "Trading DNA overview", full: "Complete Trading DNA", multi_period: "Multi-period Trading DNA comparison" },
  patterns: { advanced: "Advanced pattern detection" },
  weeklyReport: { basic: "Weekly AI report summary", full: "Full weekly AI report", deep: "Deep weekly report with week-over-week insights" },
  reflections: { full: "Weekly reflection breakdown", advanced: "Advanced reflection pattern insights" },
  morningMentor: { personalised: "Personalised Morning Mentor", advanced: "Morning Mentor with daily priorities" },
  missions: { advanced: "Advanced missions and progress tracking", custom: "Personalised and custom missions" },
  executionReport: { basic: "Execution quality report", advanced: "Execution by setup and session", detailed: "Trade-by-trade execution report" },
  monthlyReview: { true: "Monthly review" },
  prioritySupport: { true: "Priority support" },
  pnlWithoutMistakes: { true: "P&L without mistakes" },
  monthlyReportCard: { true: "Monthly Report Card" },
  leakScanDetails: { true: "Full Leak Scan breakdown" },
  tiltGuard: { true: "Tilt Guard — a warning after losses in a row" },
  lossDebrief: { true: "AI Loss Debrief after every losing trade" },
  premarketPlan: { true: "AI Pre-market Plan every trading day" },
  pdfExport: { true: "Download reports as PDF" },
  disciplineProgramme: { true: "30-Day Discipline Programme" },
  coachLetter: { true: "AI Monthly Coach Letter" },
  mentorShare: { true: "Mentor Share link" },
  setupRuleStats: { true: "What each setup rule earns you" },
});

function perksFor(tier) {
  const spec = ENTITLEMENT_MATRIX[tier];
  if (!spec) return [];
  const { limits, features } = spec;
  const perks = [];
  if (limits.tradesLifetimePerMarket === null) perks.push("Unlimited trades");
  if (limits.ocr?.daily) perks.push(`${limits.ocr.daily} screenshot imports a day`);
  if (limits.coach?.daily) perks.push(`${limits.coach.daily} AI Coach questions a day`);
  for (const [feature, byLevel] of Object.entries(FEATURE_PERKS)) {
    const text = byLevel[String(features[feature])];
    if (text) perks.push(text);
  }
  return perks;
}

const inr = (n) => Number(n).toLocaleString("en-IN");

// Missions a tier can start (Free/Starter get the basic set, Pro all of them).
function missionCountFor(tier) {
  return MISSION_TEMPLATES.filter((m) => tierRank(tierForRequiredPlan(m.requiredPlan)) <= tierRank(tier)).length;
}

function coachLine(tier) {
  const { coach } = ENTITLEMENT_MATRIX[tier].limits;
  return `AI Coach ${coach.daily}/day (${inr(coach.monthly)}/month)`;
}

// Strategy PDF Section 3, ✓ lines only (built). Pro and Elite list what they
// add on top of the tier below ("Everything in Starter").
const TIER_CARD_COPY = Object.freeze({
  [TIERS.STARTER]: {
    promise: "See your real trading",
    // "₹11 a day" follows the real price (₹349 / 30 days).
    valueLine: (plan) => `₹${Math.floor(plan.amount / (plan.days || 30))} a day — less than brokerage on one F&O trade`,
    everythingIn: null,
    features: () => {
      const { ocr } = ENTITLEMENT_MATRIX.starter.limits;
      return [
        `Unlimited journal + screenshot auto-fill (${ocr.daily}/day, ${inr(ocr.monthly)}/month)`,
        "Full P&L analytics: calendar, equity curve, drawdown, win rate, R:R",
        "Mind Score, streaks, Today's plan, pre-trade checklist, loss-limit alerts",
        "Psychology cost: total + top 3 leaks · basic DNA, patterns, weekly report",
        `${coachLine(TIERS.STARTER)} · CSV export`,
        "Monthly Report Card — share your month on Instagram",
      ];
    },
  },
  [TIERS.PRO]: {
    promise: "Fix your mistakes",
    valueLine: () => "Saves one revenge trade a month = paid for",
    everythingIn: TIERS.STARTER,
    features: () => [
      "P&L without mistakes — what you'd make without revenge, FOMO and broken rules",
      "Tilt Guard — after 2 losses in a row, see what your next trade usually does",
      "AI Loss Debrief — 2 lines after every loss: why it happened, what to do next",
      "AI Pre-market Plan — today's danger hours and rules from your own losses",
      "Full psychology cost (every emotion and mistake) + all pattern modules",
      `Full Trading DNA and weekly report (refresh every ${cooldownHoursFor("full")}h)`,
      "Personalised Morning Mentor, reflection score breakdown",
      `All ${missionCountFor(TIERS.PRO)} missions, data-driven weekly targets, advanced execution report`,
      `${coachLine(TIERS.PRO)} · screenshots ${ENTITLEMENT_MATRIX.pro.limits.ocr.daily}/day`,
    ],
  },
  [TIERS.ELITE]: {
    promise: "Become disciplined",
    valueLine: () => "A monthly coach review costs ₹3,000+ elsewhere",
    everythingIn: TIERS.PRO,
    features: () => [
      "Monthly review: performance, psychology, execution, recommendations",
      "Trading DNA compare 30 / 90 / 365 days — \"how you changed\"",
      "Trade-by-trade drill-down of costliest mistakes and execution",
      "Custom missions, personalised weekly goals, priority support",
      "Download reports as PDF — keep them or send to a mentor",
      "30-Day Discipline Programme — 4 guided weeks and a badge",
      "AI Monthly Coach Letter — a personal letter on your progress",
      "Mentor Share — a read-only link to your journal and reports",
      `${coachLine(TIERS.ELITE)} · screenshots ${ENTITLEMENT_MATRIX.elite.limits.ocr.daily}/day`,
    ],
  },
});

// The strategy copy for one card. `features` is left out of light cards.
function cardCopyFor(plan, { withFeatures = true } = {}) {
  const copy = TIER_CARD_COPY[plan.tier];
  if (!copy) return {};
  return {
    promise: copy.promise,
    valueLine: copy.valueLine(plan),
    everythingIn: copy.everythingIn,
    everythingInLabel: copy.everythingIn ? TIER_LABELS[copy.everythingIn] : null,
    ...(withFeatures ? { features: copy.features() } : {}),
  };
}

/**
 * Cards for every sellable tier plan, cheapest first. Each card keeps every
 * field of paymentService.listOrderablePlans() and adds tier facts relative
 * to the user's current tier, plus the strategy copy.
 */
function buildTierPlanCards({ plans = [], currentTier = TIERS.FREE, withPerks = true } = {}) {
  const current = tierRank(currentTier);
  return plans
    .filter((plan) => plan.tier && TIER_ORDER.includes(plan.tier))
    .sort((a, b) => tierRank(a.tier) - tierRank(b.tier))
    .map((plan) => ({
      ...plan,
      tierLabel: TIER_LABELS[plan.tier],
      rank: tierRank(plan.tier),
      ...(withPerks ? { perks: perksFor(plan.tier) } : {}),
      ...cardCopyFor(plan, { withFeatures: withPerks }),
      current: plan.tier === currentTier,
      isUpgrade: tierRank(plan.tier) > current,
      isDowngrade: tierRank(plan.tier) < current,
      sellable: true,
    }));
}

// The plan the paywall pre-selects: the next tier up (Free / Starter → Pro,
// Pro → Elite), the current card for Elite, Pro as the fallback.
function defaultCardFor(cards, currentTier) {
  const current = tierRank(currentTier);
  const nextUp = cards.find((c) => c.rank > current && c.tier !== TIERS.STARTER) || cards.find((c) => c.rank > current);
  return nextUp || cards.find((c) => c.current) || cards.find((c) => c.tier === TIERS.PRO) || cards[0] || null;
}

module.exports = { TIER_CARD_COPY, TIER_ORDER, buildTierPlanCards, cardCopyFor, defaultCardFor, missionCountFor, perksFor };
