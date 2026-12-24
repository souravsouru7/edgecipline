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

const { ENTITLEMENT_MATRIX, LEAK_SCAN } = require("../config/entitlements");
const { appConfig } = require("../config");

// Logging trades is only capped for Free when the trade switch is on (off on
// the live server: a journal that stops at trade 3 can't build the habit).
const freeTradesCapped = () => appConfig.trades?.freeLimitEnforced === true;

// Trades a tier can log: null = unlimited.
function tradeCapFor(tier) {
  const cap = ENTITLEMENT_MATRIX[tier].limits.tradesLifetimePerMarket;
  if (cap === null || cap === undefined) return null;
  return tier === TIERS.FREE && !freeTradesCapped() ? null : cap;
}
const { TIER_LABELS, TIERS, tierRank } = require("../constants/plans");
const { activeMissions } = require("./missionCatalog");
const { MAX_ACTIVE_MISSIONS, canUseLevel, templateLevel } = require("./missionTiers");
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
// Counts the missions that are switched on, by the same level rule
// missionService enforces on accept, so the card and the page agree.
function missionCountFor(tier) {
  const level = ENTITLEMENT_MATRIX[tier]?.features?.missions;
  return activeMissions().filter((m) => canUseLevel(level, templateLevel(m))).length;
}

function coachLine(tier) {
  const { coach } = ENTITLEMENT_MATRIX[tier].limits;
  return `AI Coach ${coach.daily}/day (${inr(coach.monthly)}/month)`;
}

function screenshotLine(tier) {
  const { ocr } = ENTITLEMENT_MATRIX[tier].limits;
  if (ocr.perMarket) return `${ocr.perMarket} in each market`;
  return ocr.monthly ? `${ocr.daily}/day (${inr(ocr.monthly)}/month)` : `${ocr.daily}/day`;
}

// "1 every 30 days", "4 every 30 days"
const leakScanLine = (tier) => `${ENTITLEMENT_MATRIX[tier].limits.leakScan.scans} every ${LEAK_SCAN.windowDays} days`;

// Strategy PDF Section 3, ✓ lines only (built). Each paid tier lists what it
// adds on top of the tier below ("Everything in Free / Starter / Pro").
// Free is shown as a card on the Plans page (never sold) so users can see
// what they already have.
const TIER_CARD_COPY = Object.freeze({
  [TIERS.FREE]: {
    promise: "Try the journal",
    valueLine: () => "Free forever — no card needed",
    everythingIn: null,
    features: () => {
      const { limits } = ENTITLEMENT_MATRIX.free;
      return [
        tradeCapFor(TIERS.FREE) === null
          ? "Unlimited journal — type in every trade"
          : `Journal ${limits.tradesLifetimePerMarket} trades in each market — enough to try every screen`,
        `Screenshot auto-fill — ${limits.ocr.perMarket} in each market`,
        "P&L analytics, Mind Score, streaks and pre-trade checklist",
        `AI Coach — ${limits.coach.weekly} questions a week`,
        `AI Leak Scan — ${leakScanLine(TIERS.FREE)}`,
        "CSV export — your data is always yours",
      ];
    },
  },
  [TIERS.STARTER]: {
    promise: "See your real trading",
    // "₹11 a day" follows the real price (₹349 / 30 days).
    valueLine: (plan) => `₹${Math.floor(plan.amount / (plan.days || 30))} a day — less than brokerage on one F&O trade`,
    everythingIn: TIERS.FREE,
    features: () => [
      `Unlimited journal · screenshot auto-fill ${screenshotLine(TIERS.STARTER)}`,
      "Full P&L analytics: calendar, equity curve, drawdown, win rate, R:R",
      "Mind Score, streaks, Today's plan, pre-trade checklist, loss-limit alerts",
      "Psychology cost: total + top 3 leaks · basic DNA, patterns, weekly report",
      coachLine(TIERS.STARTER),
      `AI Leak Scan — ${leakScanLine(TIERS.STARTER)}`,
      "Monthly Report Card — share your month on Instagram",
    ],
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
      `Full Leak Scan — what each leak cost and which trades did it, ${leakScanLine(TIERS.PRO)}`,
      `Full Trading DNA and weekly report (refresh every ${cooldownHoursFor("full")}h)`,
      "Personalised Morning Mentor, reflection score breakdown",
      `All ${missionCountFor(TIERS.PRO)} missions (${MAX_ACTIVE_MISSIONS} at a time), data-driven weekly targets, advanced execution report`,
      `${coachLine(TIERS.PRO)} · screenshots ${screenshotLine(TIERS.PRO)}`,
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
      `Full Leak Scan — ${leakScanLine(TIERS.ELITE)}`,
      "Download reports as PDF — keep them or send to a mentor",
      "30-Day Discipline Programme — 4 guided weeks and a badge",
      "AI Monthly Coach Letter — a personal letter on your progress",
      "Mentor Share — a read-only link to your journal and reports",
      `${coachLine(TIERS.ELITE)} · screenshots ${screenshotLine(TIERS.ELITE)}`,
    ],
  },
});

// "Tilt Guard — after 2 losses…" → { title: "Tilt Guard", detail: "after 2 losses…" }
// so the Plans page can bold the name and dim the explanation.
function featureItem(line) {
  const at = line.indexOf(" — ");
  return at === -1
    ? { title: line, detail: null }
    : { title: line.slice(0, at), detail: line.slice(at + 3) };
}

// The strategy copy for one card. `features` is left out of light cards.
function cardCopyFor(plan, { withFeatures = true } = {}) {
  const copy = TIER_CARD_COPY[plan.tier];
  if (!copy) return {};
  const features = withFeatures ? copy.features() : null;
  return {
    promise: copy.promise,
    valueLine: copy.valueLine(plan),
    everythingIn: copy.everythingIn,
    everythingInLabel: copy.everythingIn ? TIER_LABELS[copy.everythingIn] : null,
    ...(features ? { features, featureItems: features.map(featureItem) } : {}),
  };
}

// The Free card for the Plans page: never sold, never ordered — it only shows
// what a user already has without paying.
function buildFreeCard(currentTier = TIERS.FREE) {
  const plan = { tier: TIERS.FREE, amount: 0, perMonth: 0, days: 30 };
  return {
    ...plan,
    planType: null,
    tierLabel: TIER_LABELS[TIERS.FREE],
    rank: tierRank(TIERS.FREE),
    ...cardCopyFor(plan),
    current: currentTier === TIERS.FREE,
    isUpgrade: false,
    isDowngrade: tierRank(currentTier) > tierRank(TIERS.FREE),
    sellable: false,
  };
}

// ── "Compare all features" table ─────────────────────────────────────────
// Every cell is read from the entitlement matrix (or the code that enforces
// it), so the table can never promise more than the server gives. A cell is
// true (included), false (not included) or a short text (included, with a
// limit or a level).
const COMPARE_TIERS = Object.freeze([TIERS.FREE, TIERS.STARTER, TIERS.PRO, TIERS.ELITE]);

const LEVEL_TEXT = Object.freeze({
  psychologyCost: { basic: "Total + top 3 leaks", full: "Every emotion & mistake", deep: "+ trade drill-down" },
  tradingDna: { basic: "Overview", full: "Complete", multi_period: "+ 30/90/365 compare" },
  patterns: { basic: "Core patterns", advanced: "All modules" },
  weeklyReport: { basic: "Summary, weekly", full: "Full, every 24h", deep: "+ week-over-week" },
  reflections: { basic: "Daily reflection", full: "+ score breakdown", advanced: "+ pattern insights" },
  morningMentor: { basic: "Daily nudge", personalised: "Personalised", advanced: "+ daily priorities" },
  executionReport: { basic: "Overview", advanced: "By setup & session", detailed: "Trade-by-trade" },
});

const feat = (tier) => ENTITLEMENT_MATRIX[tier].features;
const lim = (tier) => ENTITLEMENT_MATRIX[tier].limits;
const level = (feature) => (tier) => LEVEL_TEXT[feature][feat(tier)[feature]] || false;
const flag = (feature) => (tier) => feat(tier)[feature] === true;
const always = () => true;

function missionsCell(tier) {
  const count = missionCountFor(tier);
  if (feat(tier).missions === "custom") return `All ${count} + your own`;
  const total = activeMissions().length;
  return count === total ? `All ${count}` : `${count} of ${total}`;
}

const COMPARISON_SPEC = [
  {
    group: "Journal & import",
    rows: [
      ["Trades you can log", (t) => (tradeCapFor(t) === null ? "Unlimited" : `${tradeCapFor(t)} per market`)],
      ["Screenshot auto-fill", (t) => screenshotLine(t)],
      ["CSV export", always],
    ],
  },
  {
    group: "Analytics",
    rows: [
      ["P&L calendar, equity curve, drawdown, win rate, R:R", always],
      ["Mind Score, streaks, pre-trade checklist", always],
      ["P&L without mistakes", flag("pnlWithoutMistakes")],
      ["Rule-by-rule results", flag("setupRuleStats")],
      ["Execution report", level("executionReport")],
    ],
  },
  {
    group: "Psychology",
    rows: [
      ["Psychology cost", level("psychologyCost")],
      ["Pattern detection", level("patterns")],
      ["Trading DNA", level("tradingDna")],
      ["AI Leak Scan", (t) => `${feat(t).leakScanDetails ? "Full breakdown" : "Total only"}, ${leakScanLine(t)}`],
      ["Tilt Guard", flag("tiltGuard")],
    ],
  },
  {
    group: "AI coaching",
    rows: [
      ["AI Coach", (t) => {
        const { weekly, daily, monthly } = lim(t).coach;
        if (weekly) return `${weekly}/week`;
        // Same wording as the plan card, so the two never disagree.
        return monthly ? `${daily}/day (${inr(monthly)}/month)` : `${daily}/day`;
      }],
      ["AI Loss Debrief", (t) => {
        const cap = lim(t).lossDebrief;
        if (!feat(t).lossDebrief || !cap) return false;
        // The server enforces both caps, so the table shows both (like AI Coach).
        return cap.monthly ? `${cap.daily}/day (${inr(cap.monthly)}/month)` : `${cap.daily}/day`;
      }],
      ["AI Pre-market Plan", flag("premarketPlan")],
      ["Morning Mentor", level("morningMentor")],
      ["AI Monthly Coach Letter", flag("coachLetter")],
    ],
  },
  {
    group: "Growth",
    rows: [
      ["Missions", missionsCell],
      ["Weekly AI report", level("weeklyReport")],
      ["Reflections", level("reflections")],
      ["30-Day Discipline Programme", flag("disciplineProgramme")],
    ],
  },
  {
    group: "Reports & sharing",
    rows: [
      ["Monthly Report Card", flag("monthlyReportCard")],
      ["Monthly review", flag("monthlyReview")],
      ["Download reports as PDF", flag("pdfExport")],
      ["Mentor Share link", flag("mentorShare")],
      ["Priority support", flag("prioritySupport")],
    ],
  },
];

function buildComparison() {
  return {
    tiers: COMPARE_TIERS.map((tier) => ({ tier, label: TIER_LABELS[tier] })),
    groups: COMPARISON_SPEC.map(({ group, rows }) => ({
      group,
      rows: rows.map(([label, cell]) => ({
        label,
        values: Object.fromEntries(COMPARE_TIERS.map((tier) => [tier, cell(tier)])),
      })),
    })),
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

module.exports = {
  TIER_CARD_COPY,
  TIER_ORDER,
  buildComparison,
  buildFreeCard,
  buildTierPlanCards,
  cardCopyFor,
  defaultCardFor,
  featureItem,
  missionCountFor,
  perksFor,
};
