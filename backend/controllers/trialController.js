"use strict";

const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const User = require("../models/Users");
const Trade = require("../models/Trade");
const IndianTrade = require("../models/IndianTrade");
const NotificationHistory = require("../models/NotificationHistory");
const { listOrderablePlans } = require("../services/paymentService");
const { entitlementPayload, getPaidTier } = require("../services/entitlementService");
const { FOUNDING_MEMBER } = require("../config/entitlements");
const { TIER_LABELS } = require("../constants/plans");
const { buildComparison, buildFreeCard, buildTierPlanCards, defaultCardFor } = require("../utils/tierCatalog");
const tradeQuotaService = require("../services/tradeQuotaService");
const freeTierFunnelService = require("../services/freeTierFunnelService");
const WeeklyReport = require("../models/WeeklyReport");
const {
  isPremium,
  getTrialState,
  getPlanSource,
  getBillingProvider,
  getEffectiveExpiry,
  buildTrialStart,
  TRIAL_DAYS,
  TRIAL_ENABLED,
} = require("../utils/premium");
const { invalidateAuthCache } = require("../services/authCacheService");
const analytics = require("../services/analyticsEventService");
const { logger } = require("../utils/logger");
const { appConfig } = require("../config");
const { toObjectId } = require("../utils/objectId");

// In-memory dedupe so we only emit `trial_expired` once per user per process
// lifecycle, even if /status is polled every 60s. Re-emits after restart are
// fine — downstream analytics can dedupe by (userId, event) at query time.
const EXPIRED_EVENT_SENT = new Set();

// Founding Member spots left for the Plans page; null if the count can't be
// read (the page then simply hides the offer).
async function foundingSeatsLeftSafe() {
  try {
    return await require("../services/foundingMemberService").seatsLeft();
  } catch (error) {
    logger.warn("FOUNDING_SEATS_READ_FAILED", { error: error?.message });
    return null;
  }
}
// Cap memory in case of long-lived processes + millions of expired users.
const EXPIRED_EVENT_CAP = 50000;

// GET /api/trial/status
// Lightweight call for the countdown banner / app shell. Returns enough state
// to decide: show banner? show paywall? open upgrade flow?
exports.getStatus = asyncHandler(async (req, res) => {
  const user = req.user;
  const trial = getTrialState(user);
  // Same catalogue the paywall renders from, so the shell can never quote a
  // price the order endpoint would refuse.
  const statusPlans = listOrderablePlans();
  const statusPlan = statusPlans.find((plan) => plan.planType === "pro_monthly") || statusPlans[0] || null;
  const freeTradeLimit = tradeQuotaService.FREE_TRADE_LIMIT;

  // Lazy `trial_expired` emission — fires the first time we observe a user
  // whose trial.endsAt has crossed. Without a cron this is our only signal
  // for users who churn without ever opening the paywall.
  if (trial?.expired) {
    const uidKey = String(user._id);
    if (!EXPIRED_EVENT_SENT.has(uidKey)) {
      if (EXPIRED_EVENT_SENT.size >= EXPIRED_EVENT_CAP) EXPIRED_EVENT_SENT.clear();
      EXPIRED_EVENT_SENT.add(uidKey);
      analytics.track("trial_expired", {
        userId: user._id,
        properties: {
          endsAt: trial.endsAt,
          extendedBy: user.trial?.extendedBy || 0,
          neverPaid: user.subscriptionStatus !== "active",
        },
      });
    }
  }

  const tierInfo = entitlementPayload(user);
  const paidTier = getPaidTier(user);

  res.json({
    isPremium: isPremium(user),
    planSource: getPlanSource(user),
    tier: tierInfo.tier,
    tierLabel: tierInfo.tierLabel,
    // The plan the user pays for, without the 7-day Pro taste. Plan badges
    // show this; `tier` above stays the effective tier for feature access.
    paidTier,
    paidTierLabel: TIER_LABELS[paidTier],
    entitlements: tierInfo.entitlements,
    proTaste: tierInfo.proTaste,
    foundingMember: tierInfo.foundingMember,
    trial,
    subscription: {
      status: user.subscriptionStatus,
      plan: user.subscriptionPlan,
      // The furthest-out date across every provider. A Google Play subscriber
      // has no subscriptionExpiry at all — that field is the Razorpay prepaid
      // ledger — so reading it directly would show them "Active until —".
      expiresAt: getEffectiveExpiry(user),
      // Which processor is funding access right now, so the UI can send the
      // user to the correct place to cancel or update payment. Google requires
      // that a Play subscription be managed through Play, and pointing an
      // Android subscriber at a Razorpay flow would be both broken and a
      // policy problem.
      provider: getBillingProvider(user),
      // Kept for any caller that specifically wants the prepaid ledger date
      // rather than the union.
      prepaidExpiresAt: user.subscriptionExpiry || null,
    },
    // Derived from PLAN_CONFIG rather than hardcoded — these were still
    // advertising the retired ₹50/₹150 pricing after the tiers changed.
    config: {
      trialEnabled: TRIAL_ENABLED,
      trialDays: TRIAL_ENABLED ? TRIAL_DAYS : 0,
      freeTradeLimit,
      priceMonthlyInr: statusPlan?.perMonth ?? null,
      planPriceInr: statusPlan?.amount ?? null,
      planMonths: statusPlan ? Math.round(statusPlan.days / 30) : null,
      // The three tier plans (Phase 3), lightweight — perks live on the
      // paywall context.
      // Cards mark the PAID tier: during the 7-day Pro taste the user is
      // still on Starter, and Pro is still an upgrade.
      plans: buildTierPlanCards({ plans: statusPlans, currentTier: getPaidTier(user), withPerks: false }),
    },
  });
});

// GET /api/trial/paywall-context
// Personalized data for the SmartPaywall. Heavier than /status; only call when
// the paywall is about to render. All queries are user-scoped and capped.
exports.getPaywallContext = asyncHandler(async (req, res) => {
  const userId = req.user._id;

  const [
    forexTradeCount,
    indianTradeCount,
    bestSetupAgg,
    aiInsightsCount,
    weeklyReportsCount,
    freeTierContext,
    forexQuota,
    indianQuota,
  ] = await Promise.all([
    Trade.countDocuments({ user: userId, deletedAt: null }).catch(() => 0),
    IndianTrade.countDocuments({ user: userId, deletedAt: null }).catch(() => 0),
    Trade.aggregate([
      // toObjectId: aggregation does not cast, so a cached (string) userId
      // would match nothing here while the countDocuments above still worked.
      { $match: { user: toObjectId(userId), deletedAt: null, strategy: { $nin: [null, ""] } } },
      {
        $group: {
          _id: "$strategy",
          trades: { $sum: 1 },
          wins:   { $sum: { $cond: [{ $gt: ["$pnl", 0] }, 1, 0] } },
        },
      },
      { $match: { trades: { $gte: 3 } } },
      { $addFields: { winRate: { $divide: ["$wins", "$trades"] } } },
      { $sort: { winRate: -1, trades: -1 } },
      { $limit: 1 },
    ]).catch(() => []),
    NotificationHistory.countDocuments({
      user: userId,
      type: { $in: ["ai_insight", "coach_insight", "weekly_insight", "tradingDNA", "selfAwareness"] },
    }).catch(() => 0),
    WeeklyReport.countDocuments({ user: userId }).catch(() => 0),
    // Live trades + rule-based teaser for the personalised trade-limit copy.
    // Never throws — a failed query degrades to generic copy, not a 500.
    freeTierFunnelService.buildFreeTierContext(req.user).catch((err) => {
      logger.warn("[trial] free-tier context failed", { userId: String(userId), error: err?.message });
      return null;
    }),
    tradeQuotaService.getQuota({ user: req.user, market: tradeQuotaService.FOREX }).catch(() => null),
    tradeQuotaService.getQuota({ user: req.user, market: tradeQuotaService.INDIAN }).catch(() => null),
  ]);

  // Lazy T0 stamp for accounts exhausted before the funnel shipped. Both
  // markets are checked because the paywall is not market-scoped.
  await Promise.all([
    freeTierFunnelService.backfillExhaustedState({ user: req.user, market: tradeQuotaService.FOREX, quota: forexQuota }),
    freeTierFunnelService.backfillExhaustedState({ user: req.user, market: tradeQuotaService.INDIAN, quota: indianQuota }),
  ]);

  const tradesLogged = forexTradeCount + indianTradeCount;
  const bestSetup = bestSetupAgg[0]
    ? {
        name: bestSetupAgg[0]._id,
        trades: bestSetupAgg[0].trades,
        winRate: Math.round((bestSetupAgg[0].winRate || 0) * 100),
      }
    : null;

  // Discipline score: prefer journal streak, fall back to rule streak.
  const streaks = req.user.streaks || {};
  const disciplineScore = Math.max(
    Number(streaks?.journal?.current) || 0,
    Number(streaks?.rule?.current) || 0,
  );

  const trial = getTrialState(req.user);

  // Fire-and-forget — knowing the paywall was seen is the top-of-funnel metric
  // for our conversion analytics.
  analytics.track("paywall_viewed", {
    userId,
    properties: {
      tradesLogged,
      hasBestSetup: Boolean(bestSetup),
      disciplineScore,
      planSource: getPlanSource(req.user),
      trialExpired: Boolean(trial?.used && !trial?.active),
    },
  });

  // Copy depends on how the user reached the paywall. With trials retired
  // that is always "you filled your free trade allowance", never "your trial
  // ended" — naming a trial nobody was given reads as a bug to the user.
  //
  // The free-trade copy is market-aware and counts only LIVE trades: a user
  // who deleted one of their two free Forex trades still has an exhausted
  // allowance, but must not be told "you've logged your 2 free Forex trades".
  const freeTradeLimit = tradeQuotaService.FREE_TRADE_LIMIT;
  const exhaustedMarkets = [forexQuota, indianQuota]
    .filter((q) => q && !q.premium && q.exhausted)
    .map((q) => q.market);
  const liveTrades = freeTierContext?.recentTrades || [];
  let headline;
  let subheadline;
  if (TRIAL_ENABLED && trial?.used && !trial?.active) {
    headline = "Your 7-day Premium trial has ended";
    subheadline = tradesLogged > 0
      ? `You've already built ${tradesLogged} trades of evidence. Keep the momentum going.`
      : "Start logging trades and unlock pattern-level insights about your edge.";
  } else if (exhaustedMarkets.length > 0) {
    const label = exhaustedMarkets.length === 1
      ? freeTierFunnelService.marketLabel(exhaustedMarkets[0])
      : null;
    const liveInMarket = label
      ? liveTrades.filter((t) => t.market === exhaustedMarkets[0]).length
      : liveTrades.length;
    if (label && liveInMarket >= freeTradeLimit) {
      headline = `You've logged your ${freeTradeLimit} free ${label} trades.`;
    } else if (label) {
      headline = `You've used your free ${label} trades.`;
    } else {
      headline = "You've used your free trades in both markets.";
    }
    subheadline = freeTierContext?.teaserInsight?.text
      || "Upgrade to keep logging and unlock the full picture.";
  } else if (tradesLogged > 0) {
    // Logging is never blocked, so never say "you've used your free trades".
    // What Free runs out of is screenshot reads (2 per market).
    const readQuotas = await Promise.all(
      [tradeQuotaService.FOREX, tradeQuotaService.INDIAN].map((market) =>
        require("../services/uploadQuotaService").getUploadQuota(req.user, undefined, market).catch(() => null)
      )
    );
    const readsUsedUp = readQuotas.some((q) => q?.free && q.free.remaining === 0);
    headline = readsUsedUp ? "You've used your free screenshot reads" : "Unlock your full edge";
    subheadline = readsUsedUp
      ? `You've logged ${tradesLogged} trades. You can keep typing trades in for free, or upgrade to read more screenshots.`
      : `You've logged ${tradesLogged} trades. Upgrade to unlock the full picture.`;
  } else {
    headline = "Unlock your full edge";
    subheadline = `Log up to ${freeTradeLimit} trades in each market for free, then upgrade to keep going.`;
  }

  // Tier cards (Phase 3): every field the old plan list had, plus tier,
  // perks and where each card sits relative to the user's current tier. The
  // pre-selected plan is the next tier up.
  const tierInfo = entitlementPayload(req.user);
  const paidTier = getPaidTier(req.user);
  const plans = buildTierPlanCards({ plans: listOrderablePlans(), currentTier: paidTier });
  const defaultPlan = defaultCardFor(plans, paidTier)
    || plans.find((plan) => plan.planType === "pro_monthly")
    || plans[0];

  res.json({
    headline,
    subheadline,
    tier: tierInfo.tier,
    tierLabel: tierInfo.tierLabel,
    entitlements: tierInfo.entitlements,
    proTaste: tierInfo.proTaste,
    foundingMember: tierInfo.foundingMember,
    currentTier: tierInfo.tier,
    currentTierLabel: tierInfo.tierLabel,
    // Additive: the tier actually paid for (differs only during the taste).
    paidTier,
    // Founding Member spots still open (build-plan job 14).
    foundingSeatsLeft: await foundingSeatsLeftSafe(),
    foundingOffer: { seats: FOUNDING_MEMBER.seats, priceLockMonths: FOUNDING_MEMBER.priceLockMonths },
    metrics: {
      disciplineScore,
      tradesLogged,
      bestSetup,                            // { name, trades, winRate } | null
      aiInsightsGenerated: aiInsightsCount,
      weeklyReports: weeklyReportsCount,
    },
    // Served from PLAN_CONFIG so the paywall can never advertise a price the
    // order endpoint would refuse to charge.
    plans,
    // Plans page: the Free card (what a user has without paying) and the
    // "Compare all features" table, both read from the entitlement matrix.
    freeCard: buildFreeCard(paidTier),
    comparison: buildComparison(),
    cta: {
      label: "Continue improving",
      priceLabel: `₹${defaultPlan.perMonth}/month`,
      orderableLabel: `₹${defaultPlan.amount} for ${defaultPlan.label}`,
      planType: defaultPlan.planType,
      tier: defaultPlan.tier || null,
    },
    trialEnded: Boolean(trial?.used && !trial?.active),
    // Free-tier personalisation. `recentTrades` are the user's own live
    // trades (display fields only), `teaserInsight` is the locked rule-based
    // line, and `offer` stays null until the first-purchase offer ships.
    recentTrades: liveTrades,
    teaserInsight: freeTierContext?.teaserInsight || freeTierFunnelService.buildTeaserInsight([]),
    freeTier: {
      limit: freeTradeLimit,
      exhaustedMarkets,
      quotas: {
        [tradeQuotaService.FOREX]: forexQuota,
        [tradeQuotaService.INDIAN]: indianQuota,
      },
    },
    offer: null,
  });
});

// POST /api/trial/free-tier/sheet-dismissed
// Persists the "Maybe later" on the post-save free-trade sheet so another
// device does not show it again. Idempotent; suppresses only the sheet.
exports.dismissLastFreeTradeSheet = asyncHandler(async (req, res) => {
  const result = await freeTierFunnelService.dismissLastFreeTradeSheet(req.user._id);
  res.json({ ok: true, ...result });
});

// POST /api/trial/event
// Lightweight beacon for client-side analytics (e.g. paywall_cta_clicked).
// Whitelisted events only — never accept arbitrary strings from a browser.
const CLIENT_EVENT_ALLOWLIST = new Set([
  "paywall_cta_clicked",
  "paywall_dismissed",
  "trial_banner_clicked",
  "trial_extension_requested",
  // Free-tier funnel: the post-save sheet and the personalised trade-limit
  // paywall both beacon their CTA here with a `surface` property.
  "free_nudge_cta_clicked",
  "free_sheet_viewed",
  "free_sheet_dismissed",
]);

exports.recordEvent = asyncHandler(async (req, res) => {
  const { event, properties } = req.body || {};
  if (typeof event !== "string" || !CLIENT_EVENT_ALLOWLIST.has(event)) {
    throw new ApiError(400, "Unknown analytics event", "VALIDATION_ERROR");
  }
  analytics.track(event, {
    userId: req.user._id,
    source: "client",
    properties: properties && typeof properties === "object" ? properties : {},
  });
  res.json({ ok: true });
});

// POST /api/admin/trials/:userId/extend  { days: number, reason?: string }
// Admin-only. Extends an existing trial OR grants a fresh one when none has
// been used (handy for promo grants to legacy users).
exports.adminExtendTrial = asyncHandler(async (req, res) => {
  const { userId } = req.params;
  const days = Math.floor(Number(req.body?.days));
  const reason = String(req.body?.reason || "").slice(0, 200);

  if (!Number.isFinite(days) || days <= 0 || days > 90) {
    throw new ApiError(400, "days must be between 1 and 90", "VALIDATION_ERROR");
  }

  // With trials retired (TRIAL_ENABLED=false) isTrialActive() is always false,
  // so anything written here was silently ignored while the admin saw
  // "success". Say so, and point at the tool that does grant time.
  if (!appConfig.trial?.enabled) {
    throw new ApiError(
      409,
      "Trials are disabled. Use Extend plan to grant this user time.",
      "TRIALS_DISABLED"
    );
  }

  const user = await User.findById(userId);
  if (!user) throw new ApiError(404, "User not found", "NOT_FOUND");

  const now = new Date();
  const additionMs = days * 24 * 60 * 60 * 1000;

  if (!user.trial?.startedAt) {
    // First-time grant for a legacy account that never had a trial: honour
    // the requested length rather than the default trial length.
    const fresh = buildTrialStart({ source: "manual_grant", now });
    user.trial = {
      ...fresh.trial,
      endsAt: new Date(now.getTime() + additionMs),
      extendedBy: 0,
    };
  } else {
    const currentEnd = user.trial.endsAt
      ? new Date(user.trial.endsAt).getTime()
      : now.getTime();
    const base = Math.max(currentEnd, now.getTime());
    user.trial.endsAt = new Date(base + additionMs);
    user.trial.used = true;
    user.trial.extendedBy = (user.trial.extendedBy || 0) + days;
    if (!user.trial.source) user.trial.source = "manual_grant";
  }

  await user.save();
  await invalidateAuthCache(user._id).catch(() => {});

  analytics.track("trial_extended", {
    userId: user._id,
    source: "admin",
    properties: {
      days,
      reason,
      adminId: req.user?._id ? String(req.user._id) : null,
      newEndsAt: user.trial.endsAt,
    },
  });

  logger.info("[trial] admin extend", {
    adminId: String(req.user._id),
    userId: String(user._id),
    days,
    reason,
  });

  res.json({
    success: true,
    trial: getTrialState(user),
  });
});
