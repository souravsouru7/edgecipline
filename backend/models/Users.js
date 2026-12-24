const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    password: {
      type: String,
      required: false,
      select: false
    },
    authProvider: {
      type: String,
      enum: ["local", "google", "apple"],
      default: "local"
    },
    googleId: {
      type: String
    },
    // Apple's stable subject for this user, from the Firebase identity for
    // apple.com. This is the ONLY reliable key for an Apple account: Apple
    // returns name and email just once, at first authorization, and on later
    // sign-ins may send neither — so email cannot be relied on to find them
    // again. See appleLogin in controllers/authController.js.
    appleId: {
      type: String
    },
    // True when the address on this account is one of Apple's Hide My Email
    // relays (@privaterelay.appleid.com). Mail to it reaches the user, but it is
    // specific to this app and the user can disable forwarding at any time, so
    // it is worth knowing before treating the address as a durable contact.
    appleEmailIsPrivateRelay: {
      type: Boolean,
      default: false
    },
    role: {
      type: String,
      enum: ["user", "admin"],
      default: "user"
    },
    // Customer-support capability, layered ON TOP of `role` rather than
    // replacing it — every existing consumer of `role` keeps working. null
    // means "not support staff". Admins hold every support capability
    // regardless of this field; see constants/support resolveCapabilities.
    //
    // In this first release a support agent must also be role:"admin" to sign
    // in, because adminAuthController only issues tokens to admins. supportAuth
    // already accepts `role === "admin" || supportRole`, so enabling dedicated
    // non-admin agent logins later is a change to the login controller alone.
    supportRole: {
      type: String,
      enum: ["agent", "lead", null],
      default: null,
    },
    accountStatus: {
      type: String,
      enum: ["active", "disabled"],
      default: "active",
    },
    // Set when account deletion starts, cleared only by the account document
    // itself being removed. Distinguishes "disabled because the user asked us
    // to delete this" from "disabled by an admin" — the deletion endpoint
    // re-admits the former so a failed purge stays retryable, and must not
    // re-admit the latter. See accountDeletionService + authMiddleware.
    pendingDeletion: {
      type: Boolean,
      default: false,
    },
    // Set when an admin blocks the account (accountStatus "disabled" without
    // pendingDeletion); cleared on unblock. See services/accountBlockService.
    blockedAt: { type: Date, default: null },
    blockedReason: { type: String, default: null, maxlength: 300 },
    blockedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    avatar: {
      type: String
    },
    resetPasswordOTP: {
      type: String
    },
    resetPasswordOTPExpires: {
      type: Date
    },
    // Short-lived opaque token issued by verifyOTP; consumed by resetPassword.
    resetPasswordToken: {
      type: String
    },
    resetPasswordTokenExpires: {
      type: Date
    },
    otpAttempts: {
      type: Number,
      default: 0,
      min: 0,
      max: 10,
    },
    otpLockUntil: {
      type: Date,
    },
    subscriptionStatus: {
      type: String,
      enum: ["inactive", "active", "expired"],
      default: "inactive"
    },
    subscriptionPlan: {
      type: String,
      enum: ["free", "monthly", "yearly", "custom"],
      default: "free"
    },
    subscriptionExpiry: {
      type: Date
    },
    totalPaid: {
      type: Number,
      default: 0
    },
    // Google Play entitlement, kept apart from subscriptionExpiry on purpose.
    // The three fields above are the PREPAID ledger: Razorpay/manual purchases
    // push subscriptionExpiry out and nothing ever pulls it back. Play is a
    // renewing agreement whose expiry Google owns and moves in both directions
    // (renewal, cancellation, hold, revoke). Merging them would let a Play
    // cancellation eat days a user paid Razorpay for.
    //
    // Written ONLY by services/googlePlayBillingService, and only from state
    // returned by Google's own API. utils/premium.isPremium() takes the union.
    // Undefined on every pre-existing account, which is why this needs no
    // migration — `undefined` is simply never in the future.
    playEntitlementExpiry: {
      type: Date,
      default: null,
    },
    // Apple In-App Purchase entitlement. Same contract as playEntitlementExpiry:
    // written ONLY by appStoreBillingService from a state Apple signed, never
    // from anything the iOS client claims, and never touching the Razorpay
    // fields. Undefined on existing accounts, so no migration.
    appStoreEntitlementExpiry: {
      type: Date,
      default: null,
    },
    // Subscription tier windows (Phase 3, services/entitlementService.js).
    // Each payment source writes only its own windows; the per-source expiry
    // fields above stay the authority for WHETHER a source is active, these
    // say WHICH tier. Empty on pre-tier accounts: an active legacy source
    // with no window resolves to PRO (the only paid level that existed).
    entitlements: {
      type: [
        new mongoose.Schema(
          {
            source: { type: String, enum: ["razorpay", "google_play", "app_store"], required: true },
            tier: { type: String, enum: ["starter", "pro", "elite"], required: true },
            startsAt: { type: Date, default: null },
            expiresAt: { type: Date, required: true },
            ref: { type: String, default: null },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    // 7-day Pro taste (Strategy PDF Section 5 #2): granted once per account
    // on the first Starter purchase from any store; lifts an ACTIVE Starter
    // to Pro until endsAt (entitlementService.resolveTier). Absent = never had.
    proTaste: {
      type: new mongoose.Schema(
        {
          startsAt: { type: Date, required: true },
          endsAt: { type: Date, required: true },
          source: { type: String, enum: ["razorpay", "google_play", "app_store"], required: true },
        },
        { _id: false }
      ),
      default: undefined,
    },
    // Founding Member (build-plan job 14): seat N of the first 200 buyers,
    // with the prices they bought at locked until `lockedUntil`.
    // Absent = not a founding member.
    foundingMember: {
      type: new mongoose.Schema(
        {
          seat: { type: Number, required: true, min: 1 },
          since: { type: Date, required: true },
          lockedUntil: { type: Date, required: true },
          lockedPrices: {
            starter: { type: Number },
            pro: { type: Number },
            elite: { type: Number },
          },
          source: { type: String, enum: ["razorpay", "google_play", "app_store"], required: true },
        },
        { _id: false }
      ),
      default: undefined,
    },
    // 7-day premium trial. Layered on top of subscriptionStatus — isPremium()
    // returns true whenever trial.endsAt is in the future, regardless of plan.
    // trial.used prevents a second trial after expiry; admins can extend via
    // adminTrialController without resetting used.
    trial: {
      startedAt:  { type: Date,    default: null },
      endsAt:     { type: Date,    default: null },
      used:       { type: Boolean, default: false },
      source:     { type: String,  enum: ["auto_register", "manual_grant", "promo", null], default: null },
      extendedBy: { type: Number,  default: 0, min: 0 },
    },
    lastLogin: {
      type: Date
    },
    // Free-tier conversion funnel state. Written ONLY by
    // services/freeTierFunnelService — every write there is a conditional,
    // idempotent update so a retried request or a stale auth-cache read can
    // never move a timestamp that has already been set.
    //
    // `lastFreeTradeAt` is T0 for the nudge funnel: the moment the user's
    // first market ran out of free trades. It is set once and never moved,
    // even when the second market runs out later — moving it would restart
    // the D+1/D+3/D+7/D+14 sequence. The lifetime trade count in
    // tradeQuotaService stays the authority on whether a market is exhausted;
    // this is purely funnel bookkeeping.
    freeTier: {
      lastFreeTradeAt:  { type: Date, default: null },
      exhaustedMarkets: { type: [String], default: [], enum: ["Forex", "Indian_Market"] },
      // First time a create was refused with 402 TRADE_LIMIT_REACHED.
      firstBlockedAt:   { type: Date, default: null },
      // Reserved for the first-purchase offer (not issued yet). Present so
      // that adding the offer later is a service change, not a migration.
      offerCouponId:    { type: mongoose.Schema.Types.ObjectId, ref: "Coupon", default: null },
      // The post-save "you've used your free trades" sheet is shown once per
      // account, not once per device, so the dismissal lives here.
      lastFreeTradeSheetDismissedAt: { type: Date, default: null },
    },
    // DEPRECATED. The one-shot free AI import this flag gated is gone: uploads
    // and manual entries now share the per-market FREE_TRADE_LIMIT counted from
    // trade rows (services/tradeQuotaService). Nothing reads or writes it; kept
    // so existing documents need no migration. Safe to drop in a later cleanup.
    freeUploadUsed: {
      type: Boolean,
      default: false
    },
    // Set (atomically, before sending) when the signup welcome email is
    // claimed by services/welcomeEmailService. Absent = never sent.
    welcomeEmailSentAt: {
      type: Date,
    },
    hasSeenWelcomeGuide: {
      type: Boolean,
      default: false
    },
    isOnboardingCompleted: {
      type: Boolean,
      default: false
    },
    preferredMarket: {
      type: String,
      enum: ["Forex", "Indian_Market"],
      default: null,
    },
    // Limits the trader sets for themselves, per market because the currencies
    // differ. Alerts and the "Protect Your Daily Limit" mission read these
    // instead of guessing from today's trades. null = not set.
    riskLimits: {
      Forex: {
        dailyLossLimit:   { type: Number, default: null, min: 0 },
        maxTradesPerDay:  { type: Number, default: null, min: 1 },
        accountSize:      { type: Number, default: null, min: 0 },
        promptAnsweredAt: { type: Date, default: null },
      },
      Indian_Market: {
        dailyLossLimit:   { type: Number, default: null, min: 0 },
        maxTradesPerDay:  { type: Number, default: null, min: 1 },
        accountSize:      { type: Number, default: null, min: 0 },
        promptAnsweredAt: { type: Date, default: null },
      },
    },
    // Trader profile signal captured during onboarding. Drives the suggested
    // setup template, the first-insight phrasing, and (later) coaching tone.
    // Kept on the root user record because it survives past the onboarding
    // flow — analytics + coach prompts should be able to reference it.
    tradingStyle: {
      type: String,
      enum: ["scalper", "intraday", "swing", "position", "investor", null],
      default: null,
    },
    // Asked during onboarding: how long they've traded and what hurts them
    // most. Shapes the first-leak screen and what the coach watches for.
    experienceLevel: {
      type: String,
      enum: ["new", "under_1y", "1_3y", "over_3y", null],
      default: null,
    },
    biggestPain: {
      type: String,
      enum: ["overtrading", "revenge", "no_stop", "exit_early", null],
      default: null,
    },
    onboarding: {
      welcomeSeen:        { type: Boolean, default: false },
      // New step granularity for the 7-step linear flow (Welcome → Market →
      // Style → Setup → First Trade → Insight → Done). Older flags
      // (setupAdded/tradeAdded/etc.) stay so the legacy GettingStartedCard
      // and dashboard derivations keep working.
      marketSelected:     { type: Boolean, default: false },
      styleSelected:      { type: Boolean, default: false },
      setupAdded:         { type: Boolean, default: false },
      tradeAdded:         { type: Boolean, default: false },
      // Set when the user explicitly says "I haven't traded yet" / "Just
      // exploring". Treated as a completed funnel step (the user has made an
      // intentional choice) but does NOT imply tradeAdded — analytics can
      // distinguish "trader who logged" from "explorer/paper trader".
      tradeSkipped:       { type: Boolean, default: false },
      // Experience + biggest pain answered.
      profileSet:         { type: Boolean, default: false },
      // Free Leak Scan run or skipped during onboarding.
      leakScanSeen:       { type: Boolean, default: false },
      firstInsightSeen:   { type: Boolean, default: false },
      journalSeen:        { type: Boolean, default: false },
      analyticsSeen:      { type: Boolean, default: false },
      notificationsSeen:  { type: Boolean, default: false },
      tourCompleted:      { type: Boolean, default: false },
      checklistDismissed: { type: Boolean, default: false },
      // Funnel timestamps — used by analytics to compute time-to-value
      // (signup → first trade → first insight). Optional and never blocking.
      startedAt:               { type: Date, default: null },
      firstTradeAt:            { type: Date, default: null },
      firstScreenshotUploadAt: { type: Date, default: null },
      firstInsightAt:          { type: Date, default: null },
      completedAt:             { type: Date, default: null },
      // When onboardingBackfillService last mirrored this account's real data
      // (trades / setups / preferredMarket) onto the funnel flags. That
      // migration is for accounts created before the funnel shipped, so it
      // only ever needs to run once — but it used to re-run on EVERY
      // GET /onboarding and GET /dashboard/snapshot, five count/sort queries
      // deep, because its short-circuit only covered fully-activated users.
      // Mid-onboarding users — exactly the ones hitting these endpoints most
      // — paid for it on every request. Set means "already migrated, skip".
      backfilledAt:            { type: Date, default: null },
    },
    termsAcceptance: {
      acceptedTerms: { type: Boolean, default: false },
      acceptedPrivacy: { type: Boolean, default: false },
      acceptedAt: { type: Date, default: null },
      termsVersion: { type: String, default: null }
    },
    tokenVersion: {
      type: Number,
      default: 0,
    },
    // Discipline streaks. Denormalized for cheap dashboard reads; source of
    // truth is DailyDisciplineEntry — these fields can be rebuilt at any time
    // via streakService.recomputeStreaks.
    streaks: {
      journal: {
        current:            { type: Number, default: 0, min: 0 },
        longest:            { type: Number, default: 0, min: 0 },
        // 'YYYY-MM-DD' in the user's timezone. String avoids TZ drift on read.
        lastQualifyingDate: { type: String, default: null },
        lastBrokenAt:       { type: Date,   default: null },
        // 24h grace recoveries used in the trailing 30 days. Capped at 1/30d.
        recoveredCount:     { type: Number, default: 0, min: 0 },
        lastRecoveryAt:     { type: Date,   default: null },
      },
      checklist: {
        current:            { type: Number, default: 0, min: 0 },
        longest:            { type: Number, default: 0, min: 0 },
        lastQualifyingDate: { type: String, default: null },
      },
      rule: {
        current:     { type: Number, default: 0, min: 0 },
        longest:     { type: Number, default: 0, min: 0 },
        threshold:   { type: Number, default: 70, min: 0, max: 100 },
        lastTradeAt: { type: Date,   default: null },
      },
      // Highest journal-streak milestone the user has been notified about.
      // Prevents re-firing the milestone push if the user dips and recovers.
      lastMilestoneNotified: { type: Number, default: 0 },
      // IANA timezone used for day-boundary math. Falls back to the
      // notification quiet-hours TZ if blank.
      timezone: { type: String, default: "Asia/Kolkata" },
    },
    attribution: {
      anonymousId: { type: String, default: null, maxlength: 80 },
      firstTouch: {
        source: { type: String, default: null },
        refSlug: { type: String, default: "" },
        influencer: { type: mongoose.Schema.Types.ObjectId, ref: "Influencer", default: null },
        campaign: { type: mongoose.Schema.Types.ObjectId, ref: "Campaign", default: null },
        at: { type: Date, default: null },
      },
      signupTouch: {
        source: { type: String, default: null },
        refSlug: { type: String, default: "" },
        influencer: { type: mongoose.Schema.Types.ObjectId, ref: "Influencer", default: null },
        campaign: { type: mongoose.Schema.Types.ObjectId, ref: "Campaign", default: null },
        at: { type: Date, default: null },
      },
    },
    loginAttempts: {
      type: Number,
      default: 0,
      select: false,
    },
    loginLockedUntil: {
      type: Date,
      select: false,
    },
  },
  { timestamps: true }
);

// Agent picker + "assignable agents" fan-out. Partial so the index holds only
// the handful of staff rows rather than every user in the database.
userSchema.index(
  { supportRole: 1 },
  {
    name: "support_staff",
    partialFilterExpression: { supportRole: { $type: "string" } },
  }
);

userSchema.index({ role: 1, subscriptionExpiry: -1 });
userSchema.index({ role: 1, createdAt: -1 });
userSchema.index({ role: 1, subscriptionStatus: 1, subscriptionExpiry: -1 });
// M16: Supports expiry-notification cron and subscription-gate queries
userSchema.index({ subscriptionStatus: 1, subscriptionExpiry: -1 });
// Play entitlement sweeps + admin "who is on Play" queries. Partial so the
// overwhelming majority of accounts, which have never bought on Android, stay
// out of the index entirely.
userSchema.index(
  { playEntitlementExpiry: -1 },
  {
    name: "play_entitlement",
    partialFilterExpression: { playEntitlementExpiry: { $type: "date" } },
  }
);
userSchema.index(
  { appStoreEntitlementExpiry: -1 },
  {
    name: "app_store_entitlement",
    partialFilterExpression: { appStoreEntitlementExpiry: { $type: "date" } },
  }
);
// Trial expiry cron + day-5/6 warning queries — sparse so legacy users
// without trial data don't bloat the index.
userSchema.index({ "trial.endsAt": 1 }, { sparse: true });
// Local-time crons (every 15 min): distinct timezones + users per timezone.
userSchema.index({ "streaks.timezone": 1, role: 1, accountStatus: 1, pendingDeletion: 1 });
// Evening streak-protector push.
userSchema.index({ "streaks.journal.current": 1 });
// Free-tier nudge cron window scans. Partial so only accounts that have
// actually run out of free trades are in the index.
userSchema.index(
  { "freeTier.lastFreeTradeAt": 1 },
  {
    name: "free_tier_funnel",
    partialFilterExpression: { "freeTier.lastFreeTradeAt": { $type: "date" } },
  }
);
// `sparse` and `partialFilterExpression` can't be combined -- MongoDB
// rejects the index outright, so it silently never got created (Mongoose's
// background ensureIndexes() only logs the failure, it doesn't crash).
// The partial filter alone already achieves what sparse was for here.
userSchema.index(
  { googleId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      googleId: { $type: "string" },
    },
  }
);

// Mirrors the googleId index. Partial rather than sparse so the uniqueness
// applies only to documents that actually carry an appleId, and this is also the
// lookup path for an Apple sign-in that arrives with no email.
userSchema.index(
  { appleId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      appleId: { $type: "string" },
    },
  }
);

module.exports = mongoose.model("User", userSchema);
