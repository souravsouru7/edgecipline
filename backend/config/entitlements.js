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
  // Free AI Leak Scan: everyone sees the total; the per-leak breakdown is Pro.
  // How many scans each tier gets is limits.leakScan.
  leakScanDetails: [false, true],
  // Tilt Guard: a warning right after losses in a row (Pro and up).
  tiltGuard: [false, true],
  // AI Loss Debrief: 2 lines after every losing trade (Pro and up).
  lossDebrief: [false, true],
  // AI Pre-market Plan: today's danger hours/rules from own losses (Pro+).
  premarketPlan: [false, true],
  // Download reports as PDF (weekly report, analytics): Elite only.
  pdfExport: [false, true],
  // 30-Day Discipline Programme: 4 guided weeks + badge (Elite).
  disciplineProgramme: [false, true],
  // AI Monthly Coach Letter: a personal letter on the month (Elite).
  coachLetter: [false, true],
  // Mentor Share: a read-only link to the journal and reports (Elite).
  mentorShare: [false, true],
  // What each setup rule earns: followed vs skipped P&L (Pro and up).
  setupRuleStats: [false, true],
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
  leakScanDetails: false,
  tiltGuard: false,
  lossDebrief: false,
  premarketPlan: false,
  pdfExport: false,
  disciplineProgramme: false,
  coachLetter: false,
  mentorShare: false,
  setupRuleStats: false,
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
          // Lifetime AI screenshot reads in each market (the real Free cap).
          perMarket: Number(ai.freeScreenshotReadsPerMarket ?? 2),
          unsaved: Number(ai.freeUnsavedExtractionLimit ?? 5),
          mode: String(ai.freeUploadCapMode || "observe"),
        }),
        lossDebrief: null,
        // Leak Scans per LEAK_SCAN.windowDays.
        leakScan: Object.freeze({ scans: 1 }),
      }),
      features: FREE_FEATURES,
    }),
    starter: Object.freeze({
      limits: Object.freeze({
        tradesLifetimePerMarket: null,
        coach: Object.freeze({ period: "day", weekly: null, daily: 10, monthly: 100 }),
        ocr: Object.freeze({ daily: 20, monthly: 300, unsaved: null, mode: "enforce" }),
        lossDebrief: null,
        leakScan: Object.freeze({ scans: 2 }),
      }),
      features: STARTER_FEATURES,
    }),
    pro: Object.freeze({
      limits: Object.freeze({
        tradesLifetimePerMarket: null,
        // The pre-tier premium caps were exactly these; the env overrides keep
        // working for PRO so an operator tweak is not silently dropped.
        coach: Object.freeze({ period: "day", weekly: null, daily: Number(ai.coachPremiumDailyLimit ?? 40), monthly: 200 }),
        ocr: Object.freeze({ daily: Number(ai.uploadPremiumDailyLimit ?? 50), monthly: 500, unsaved: null, mode: "enforce" }),
        // AI Loss Debrief (one Gemini call per losing trade, saved on the trade).
        lossDebrief: Object.freeze({ daily: 15, monthly: 200 }),
        leakScan: Object.freeze({ scans: 4 }),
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
        leakScanDetails: true,
        tiltGuard: true,
        lossDebrief: true,
        premarketPlan: true,
        pdfExport: false,
        disciplineProgramme: false,
        coachLetter: false,
        mentorShare: false,
        setupRuleStats: true,
      }),
    }),
    elite: Object.freeze({
      limits: Object.freeze({
        tradesLifetimePerMarket: null,
        coach: Object.freeze({ period: "day", weekly: null, daily: 80, monthly: 300 }),
        ocr: Object.freeze({ daily: 75, monthly: 700, unsaved: null, mode: "enforce" }),
        lossDebrief: Object.freeze({ daily: 25, monthly: 350 }),
        leakScan: Object.freeze({ scans: 8 }),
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
        leakScanDetails: true,
        tiltGuard: true,
        lossDebrief: true,
        premarketPlan: true,
        pdfExport: true,
        disciplineProgramme: true,
        coachLetter: true,
        mentorShare: true,
        setupRuleStats: true,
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

// Free AI Leak Scan (Strategy PDF Section 5): any signed-up user uploads last
// month's P&L screenshots and sees what emotions cost them. Each screenshot is
// one AI call, so a scan is capped at `maxImages` and an account gets its
// tier's `limits.leakScan.scans` every `windowDays`. The cost itself is plain maths
// (utils/leakScan.js), from these thresholds:
const LEAK_SCAN = Object.freeze({
  maxImages: 10,
  windowDays: 30,
  // Fewer trades than this and the result would be noise.
  minTrades: 5,
  // Saved journal trades from this many days back are added (no AI).
  journalLookbackDays: 30,
  // Held a loser: a loss at least this many times the median loss.
  bigLossMultiple: 2,
  // Revenge: the next trade after a loss, same pair, this many times the
  // usual size for that pair (needs at least `sizeMinHistory` of that pair).
  revengeSizeMultiple: 1.5,
  sizeMinHistory: 3,
  // Overtrading: losing trades after this many trades in one day.
  overtradeAfter: 5,
});

// Founding Member (build-plan job 14): the first `seats` paying buyers (any
// store) get a numbered badge and today's prices locked for
// `priceLockMonths`. Admin grants and trials are not purchases and never
// take a seat. The web checkout honours the lock (promotionQuote.service);
// store prices are kept by the store's own existing-subscriber price rules.
const FOUNDING_MEMBER = Object.freeze({
  seats: 200,
  priceLockMonths: 6,
  sources: Object.freeze(["razorpay", "google_play", "app_store"]),
});

// Tilt Guard (build-plan job 23): after a saved trade makes `streakLosses`
// losses in a row, show what the user's NEXT trade did the last `sampleSize`
// times this happened (needs `minSamples`). Only for trades dated within
// `freshHours` (an old trade typed in later never fires it), at most
// `perDay` warnings a day per market.
const TILT_GUARD = Object.freeze({
  streakLosses: 2,
  sampleSize: 5,
  minSamples: 3,
  freshHours: 24,
  perDay: 3,
  // How many recent trades are read to find past streaks.
  lookbackTrades: 300,
});

// AI Pre-market Plan (build-plan job 25): code finds the trader's danger
// patterns over `lookbackDays` (needs `minTrades`), the AI only phrases them.
// A pattern (a time window, a weekday, trades after the Nth of a day, one
// instrument) needs `minPatternTrades` trades, at least `minLossShare` of the
// loss amount, and a loss share at least `minExcess` above its trade share
// (it hurts more than its size). At most `maxPerDay` AI plan per market per
// local day.
const PREMARKET_PLAN = Object.freeze({
  lookbackDays: 60,
  minTrades: 15,
  minPatternTrades: 5,
  minLossShare: 0.35,
  minExcess: 0.15,
  maxPerDay: 1,
  // Hours considered for "avoid trading after H" (local time).
  cutoffHours: Object.freeze([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]),
  // Overtrading: losses on trades after the Nth of a day (N tried in order).
  overtradeAfter: Object.freeze([3, 4, 5]),
});

// 30-Day Discipline Programme (build-plan job 27): four guided weeks, each one
// habit tracked by the existing mission engine (validation types it already
// supports). Week N opens on its `day`; unfinished weeks stay open. All four
// done -> the badge. Not done by `days + graceDays` -> the programme ends.
const DISCIPLINE_PROGRAMME = Object.freeze({
  days: 30,
  graceDays: 15,
  badge: Object.freeze({ key: "discipline_30", label: "30-Day Discipline", color: "#B7791F" }),
  weeks: Object.freeze([
    Object.freeze({ week: 1, day: 1, title: "Protect your capital", habit: "Set a stop loss on 10 trades", category: "risk_management", validationType: "stop_loss_required", progressMode: "total_trades", target: 10, unit: "trades" }),
    Object.freeze({ week: 2, day: 8, title: "Follow your plan", habit: "Complete your checklist on 10 trades", category: "discipline", validationType: "checklist_every_trade", progressMode: "total_trades", target: 10, unit: "trades" }),
    Object.freeze({ week: 3, day: 15, title: "Stay calm after losses", habit: "5 days with no revenge trade", category: "psychology", validationType: "no_revenge_trade", progressMode: "total_days", target: 5, unit: "days" }),
    Object.freeze({ week: 4, day: 22, title: "Close every day", habit: "Write your daily reflection on 5 days", category: "journal", validationType: "daily_reflection", progressMode: "total_days", target: 5, unit: "days" }),
  ]),
});

// AI Monthly Coach Letter (build-plan job 28): one letter per user, market
// and finished month, saved once. At most `maxAttemptsPerDay` AI calls a day
// per user (failed calls are given back); each letter section is capped.
const COACH_LETTER = Object.freeze({
  maxAttemptsPerDay: 3,
  maxSectionChars: 450,
});

// Trading DNA: AI builds per user, market and UTC day, across all periods,
// by the tier's tradingDna level. On top of the 24h / 7-day lockout, which a
// rebuild after any trade change skips (adding a trade is free), so without
// this a loop of "add a trade, rebuild" was unlimited paid calls. Elite gets
// more because it builds 30 / 90 / 180-day periods. Admins are not capped.
const TRADING_DNA = Object.freeze({
  aiBuildsPerDay: Object.freeze({ basic: 1, full: 3, multi_period: 6 }),
});

// Mentor Share (build-plan job 29): read-only links an Elite trader gives a
// mentor. At most `maxActiveLinks` live links; each lasts one of
// `expiryDays`. The shared view covers the last `lookbackDays`, up to
// `maxTrades` trades and the last `weeklyReports` weekly reports.
const MENTOR_SHARE = Object.freeze({
  maxActiveLinks: 3,
  expiryDays: Object.freeze([7, 30, 90]),
  defaultDays: 30,
  lookbackDays: 90,
  maxTrades: 100,
  weeklyReports: 4,
});

module.exports = { COACH_LETTER, MENTOR_SHARE, TRADING_DNA, ENTITLEMENT_MATRIX, FEATURE_LEVELS, DISCIPLINE_PROGRAMME, FOUNDING_MEMBER, PREMARKET_PLAN, TILT_GUARD, LEAK_SCAN, PRO_TASTE, UPGRADE_PROMPTS, buildMatrix };
