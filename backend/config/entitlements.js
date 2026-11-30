"use strict";

// The entitlement matrix (Phase 3) — the ONLY place tier limits and feature
// levels are defined. Every gate reads through services/entitlementService.
//
// FREE keeps its pre-tier allowances (2 lifetime trades per market, 5 coach
// questions per ISO week, the Step 2 free upload allowance) and gets the same
// feature variants as STARTER.
//
// Daily caps are the approved spec; the monthly ceilings are fair-use limits
// added so a user hitting the daily cap every day cannot cost more in AI than
// the plan earns (approved during planning). The same models and the same
// output quality are used for every tier — tiers change scope, never quality.

const { appConfig } = require("./index");

// Ordered levels per feature: a later level includes everything before it.
const FEATURE_LEVELS = Object.freeze({
  psychologyCost: ["basic", "full", "deep"],
  tradingDna: ["basic", "full", "multi_period"],
  patterns: ["basic", "advanced"],
  weeklyReport: ["basic", "full", "deep"],
  reflections: ["basic", "full", "advanced"],
  morningMentor: ["basic", "personalised", "advanced"],
  missions: ["basic", "advanced", "custom"],
  executionReport: ["basic", "advanced", "detailed"],
  monthlyReview: [false, true],
  prioritySupport: [false, true],
  // Pro hero feature: "Without revenge trades you'd be +X, not -Y".
  pnlWithoutMistakes: [false, true],
  // Monthly Report Card (shareable image): Starter and up.
  monthlyReportCard: [false, true],
});

const STARTER_FEATURES = Object.freeze({
  psychologyCost: "basic",
  tradingDna: "basic",
  patterns: "basic",
  weeklyReport: "basic",
  reflections: "basic",
  morningMentor: "basic",
  missions: "basic",
  executionReport: "basic",
  monthlyReview: false,
  prioritySupport: false,
  pnlWithoutMistakes: false,
  monthlyReportCard: true,
});

// Free keeps the Starter variant of every feature except the ones Starter
// is sold on (Strategy PDF Section 3).
const FREE_FEATURES = Object.freeze({
  ...STARTER_FEATURES,
  monthlyReportCard: false,
});

function buildMatrix() {
  const ai = appConfig.ai || {};
  return Object.freeze({
    free: Object.freeze({
      limits: Object.freeze({
        tradesLifetimePerMarket: Number(appConfig.trades?.freeLimit ?? 2),
        coach: Object.freeze({ period: "week", weekly: Number(ai.coachFreeWeeklyLimit ?? 5), daily: null, monthly: null }),
        // Free uploads keep the Step 2 allowance (mode-controlled).
        ocr: Object.freeze({
          daily: Number(ai.freeUploadDailyLimit ?? 10),
          monthly: null,
          unsaved: Number(ai.freeUnsavedExtractionLimit ?? 5),
          mode: String(ai.freeUploadCapMode || "observe"),
        }),
      }),
      features: FREE_FEATURES,
    }),
    starter: Object.freeze({
      limits: Object.freeze({
        tradesLifetimePerMarket: null,
        coach: Object.freeze({ period: "day", weekly: null, daily: 10, monthly: 150 }),
        ocr: Object.freeze({ daily: 20, monthly: 300, unsaved: null, mode: "enforce" }),
      }),
      features: STARTER_FEATURES,
    }),
    pro: Object.freeze({
      limits: Object.freeze({
        tradesLifetimePerMarket: null,
        // The pre-tier premium caps were exactly these; the env overrides keep
        // working for PRO so an operator tweak is not silently dropped.
        coach: Object.freeze({ period: "day", weekly: null, daily: Number(ai.coachPremiumDailyLimit ?? 40), monthly: 400 }),
        ocr: Object.freeze({ daily: Number(ai.uploadPremiumDailyLimit ?? 50), monthly: 750, unsaved: null, mode: "enforce" }),
      }),
      features: Object.freeze({
        psychologyCost: "full",
        tradingDna: "full",
        patterns: "advanced",
        weeklyReport: "full",
        reflections: "full",
        morningMentor: "personalised",
        missions: "advanced",
        executionReport: "advanced",
        monthlyReview: false,
        prioritySupport: false,
        pnlWithoutMistakes: true,
        monthlyReportCard: true,
      }),
    }),
    elite: Object.freeze({
      limits: Object.freeze({
        tradesLifetimePerMarket: null,
        coach: Object.freeze({ period: "day", weekly: null, daily: 80, monthly: 700 }),
        ocr: Object.freeze({ daily: 75, monthly: 1100, unsaved: null, mode: "enforce" }),
      }),
      features: Object.freeze({
        psychologyCost: "deep",
        tradingDna: "multi_period",
        patterns: "advanced",
        weeklyReport: "deep",
        reflections: "advanced",
        morningMentor: "advanced",
        missions: "custom",
        executionReport: "detailed",
        monthlyReview: true,
        prioritySupport: true,
        pnlWithoutMistakes: true,
        monthlyReportCard: true,
      }),
    }),
  });
}

const ENTITLEMENT_MATRIX = buildMatrix();

// Upgrade prompts at the pain moment (Strategy PDF Section 5 #3). Shown only
// to users whose tier lacks `targetFeature` (today: Free and Starter), and
// they always point at the lowest tier that has it (Pro).
const UPGRADE_PROMPTS = Object.freeze({
  targetFeature: "pnlWithoutMistakes",
  // A loss is "big" when it is at least this many times the user's average
  // loss over their recent losing trades...
  bigLossMultiple: 2,
  bigLossLookback: 30,
  // ...and only once there is enough history to know what "usual" is.
  bigLossMinHistory: 5,
  // At most this many prompts of one kind per user per day.
  perKindPerDay: 1,
});

// 7-day Pro taste (Strategy PDF Section 5 #2): a new Starter buyer uses Pro
// free for `days`, once per account. Only lifts an active `forTier`.
const PRO_TASTE = Object.freeze({
  forTier: "starter",
  grantsTier: "pro",
  days: 7,
});

module.exports = { ENTITLEMENT_MATRIX, FEATURE_LEVELS, PRO_TASTE, UPGRADE_PROMPTS, buildMatrix };
