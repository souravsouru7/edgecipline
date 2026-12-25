require("dotenv").config();

function normalizePrivateKey(value) {
  return value ? value.replace(/\\n/g, "\n") : "";
}

function maskSecret(value, visiblePrefix = 4, visibleSuffix = 4) {
  const raw = String(value || "");
  if (!raw) return "[missing]";
  if (raw.length <= visiblePrefix + visibleSuffix) return "***";
  return `${raw.slice(0, visiblePrefix)}***${raw.slice(-visibleSuffix)}`;
}

function readBoolean(name, fallback = false) {
  const value = process.env[name];
  if (value == null || value === "") return fallback;
  return value === "true" || value === "1" || value === "yes";
}

function readNumber(name, fallback) {
  const value = process.env[name];
  if (value == null || value === "") return fallback;

  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid numeric env var ${name}`);
  }
  return parsed;
}

function readList(name) {
  const value = process.env[name];
  if (value == null || value === "") return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function requireEnv(name) {
  const value = process.env[name];
  if (value == null || String(value).trim() === "") {
    throw new Error(`Missing required env var: ${name}`);
  }
  return value;
}

function requireSecret(name) {
  const value = requireEnv(name);
  if (String(value).length < 32) {
    throw new Error(`${name} must be at least 32 characters`);
  }
  return value;
}

function requireDistinctSecrets(leftName, rightName) {
  const left = requireSecret(leftName);
  const right = requireSecret(rightName);
  if (left === right) {
    throw new Error(`${leftName} and ${rightName} must be different secrets`);
  }
  return { left, right };
}

function normalizeMongoUri(value) {
  const raw = String(value || "").trim();
  if (!raw) {
    throw new Error("Missing required env var: MONGO_URI");
  }
  if (raw.startsWith("mongodb://") || raw.startsWith("mongodb+srv://")) {
    return raw;
  }
  return `mongodb://${raw.replace(/^\/+/, "")}`;
}

const jwtSecrets = requireDistinctSecrets("JWT_SECRET", "ADMIN_JWT_SECRET");
const { parseTrustProxy } = require("./trustProxy");

const appConfig = {
  env: process.env.NODE_ENV || "development",
  port: readNumber("PORT", 5000),
  logLevel: process.env.LOG_LEVEL || "info",
  proxy: {
    trust: parseTrustProxy(process.env.TRUST_PROXY, {
      isProduction: (process.env.NODE_ENV || "development") === "production",
    }),
  },
  // A local development URI takes precedence when explicitly configured.
  // This avoids a later MONGO_URI entry (for example an Atlas URI kept for
  // deployment) silently routing a local backend to production data.
  mongoUri: normalizeMongoUri(process.env.MONGO_URI_LOCAL || requireEnv("MONGO_URI")),
  mongoDnsServers: readList("MONGO_DNS_SERVERS"),
  jwt: {
    secret: jwtSecrets.left,
    expiresIn: process.env.JWT_EXPIRES_IN || "15m",
    // Dedicated admin signing secret. Never use the user JWT secret here.
    adminSecret: jwtSecrets.right,
  },
  cloudinary: {
    cloudName: requireEnv("CLOUD_NAME"),
    apiKey: requireEnv("CLOUD_API_KEY"),
    apiSecret: requireEnv("CLOUD_API_SECRET"),
  },
  redis: {
    url: process.env.REDIS_URL || "redis://localhost:6379",
  },
  ocrQueue: {
    name: process.env.OCR_QUEUE_NAME || "ocrQueue",
    attempts: readNumber("OCR_JOB_ATTEMPTS", 3),
    backoffMs: readNumber("OCR_JOB_BACKOFF_MS", 5000),
    initialDelayMs: readNumber("OCR_JOB_INITIAL_DELAY_MS", 0),
    completedRetentionAgeSeconds: readNumber("OCR_COMPLETED_RETENTION_AGE_SECONDS", 24 * 60 * 60),
    completedRetentionCount: readNumber("OCR_COMPLETED_RETENTION_COUNT", 10000),
    failedRetentionAgeSeconds: readNumber("OCR_FAILED_RETENTION_AGE_SECONDS", 7 * 24 * 60 * 60),
    failedRetentionCount: readNumber("OCR_FAILED_RETENTION_COUNT", 10000),
    maxRecoveryAttempts: readNumber("OCR_QUEUE_RECOVERY_ATTEMPTS", 2),
  },
  ocrWorker: {
    concurrency: readNumber("OCR_WORKER_CONCURRENCY", 5),
    lockDurationMs: readNumber("OCR_WORKER_LOCK_DURATION_MS", 300000),
    maxStalledCount: readNumber("OCR_WORKER_MAX_STALLED_COUNT", 2),
  },
  smartNotificationQueue: {
    name:           process.env.SMART_NOTIFICATION_QUEUE_NAME || "smartNotificationsQueue",
    attempts:       readNumber("SMART_NOTIFICATION_ATTEMPTS", 3),
    backoffMs:      readNumber("SMART_NOTIFICATION_BACKOFF_MS", 3000),
    concurrency:    readNumber("SMART_NOTIFICATION_WORKER_CONCURRENCY", 8),
    lockDurationMs: readNumber("SMART_NOTIFICATION_LOCK_DURATION_MS", 60000),
  },
  tradingDnaQueue: {
    name:                         process.env.TRADING_DNA_QUEUE_NAME || "tradingDnaQueue",
    attempts:                     readNumber("TRADING_DNA_JOB_ATTEMPTS", 2),
    backoffMs:                    readNumber("TRADING_DNA_JOB_BACKOFF_MS", 10000),
    // Keep completed jobs for 5 min — long enough for the frontend to poll
    // the final state once, short enough that the queue doesn't accumulate.
    // Final report is persisted in Mongo regardless.
    completedRetentionAgeSeconds: readNumber("TRADING_DNA_COMPLETED_RETENTION_AGE_SECONDS", 300),
    completedRetentionCount:      readNumber("TRADING_DNA_COMPLETED_RETENTION_COUNT", 1000),
    failedRetentionAgeSeconds:    readNumber("TRADING_DNA_FAILED_RETENTION_AGE_SECONDS", 7 * 24 * 60 * 60),
    failedRetentionCount:         readNumber("TRADING_DNA_FAILED_RETENTION_COUNT", 1000),
  },
  tradingDnaWorker: {
    // Concurrency 2 by default — each job calls Gemini, which is the real
    // bottleneck. Bump per-replica if Gemini quota allows.
    concurrency:    readNumber("TRADING_DNA_WORKER_CONCURRENCY", 2),
    // Generation takes 30–90s; keep the lock comfortably above the upper end
    // so a slow Gemini response does not mark the job as stalled.
    lockDurationMs: readNumber("TRADING_DNA_WORKER_LOCK_DURATION_MS", 180000),
    maxStalledCount: readNumber("TRADING_DNA_WORKER_MAX_STALLED_COUNT", 1),
  },
  upload: {
    maxFileSizeBytes: readNumber("UPLOAD_MAX_FILE_SIZE_BYTES", 2 * 1024 * 1024),
    // Decoded-pixel ceiling, checked from the image header before anything
    // decodes the file. A compressed "image bomb" is small on the wire but
    // expands to gigabytes in memory; broker screenshots never come close to
    // this, so anything above it is rejected rather than stored and processed.
    maxImagePixels: readNumber("UPLOAD_MAX_IMAGE_PIXELS", 50 * 1000 * 1000),
  },
  mongodb: {
    maxPoolSize: readNumber("MONGO_MAX_POOL_SIZE", 50),
    minPoolSize: readNumber("MONGO_MIN_POOL_SIZE", 5),
    // Log any database command slower than this (ms). 0 turns it off.
    slowQueryMs: readNumber("MONGO_SLOW_QUERY_MS", 500),
  },
  // Run the scheduled jobs inside the API. Off where workers/cronWorker.js runs.
  embeddedCronsEnabled: readBoolean("ENABLE_EMBEDDED_CRONS", true),
  cleanup: {
    enabled: readBoolean("ENABLE_DATA_CLEANUP_CRON", true),
    schedule: process.env.DATA_CLEANUP_CRON_SCHEDULE || "0 3 * * *",
    rawOCRTextDays: readNumber("CLEANUP_RAW_OCR_DAYS", 7),
    aiRawResponseDays: readNumber("CLEANUP_AI_RESPONSE_DAYS", 7),
    imageCleanupDays: readNumber("CLEANUP_IMAGES_DAYS", 0),
    batchSize: readNumber("CLEANUP_BATCH_SIZE", 100),
  },
  weeklyReports: {
    enabled: readBoolean("ENABLE_WEEKLY_REPORTS_CRON", true),
    schedule: process.env.WEEKLY_REPORTS_CRON || "0 9 * * *",
  },
  sessionReminders: {
    enabled: readBoolean("ENABLE_SESSION_REMINDERS_CRON", true),
    schedule: process.env.SESSION_REMINDERS_CRON || "*/15 * * * *",
    timezone: process.env.SESSION_REMINDERS_TIMEZONE || "Asia/Kolkata",
  },
  morningMentor: {
    enabled: readBoolean("ENABLE_MORNING_MENTOR_CRON", true),
    schedule: process.env.MORNING_MENTOR_CRON || "0 7 * * *",
    // Sent at this time in EACH USER's timezone (jobs tick every 15 min).
    localTime: process.env.MORNING_MENTOR_LOCAL_TIME || "07:00",
    timezone: process.env.MORNING_MENTOR_TIMEZONE || "Asia/Kolkata",
    timezoneOffsetHours: readNumber("MORNING_MENTOR_TIMEZONE_OFFSET_HOURS", 5.5),
  },
  subscriptionExpiry: {
    enabled: readBoolean("ENABLE_SUBSCRIPTION_EXPIRY_CRON", true),
    schedule: process.env.SUBSCRIPTION_EXPIRY_CRON || "0 * * * *",
    batchSize: readNumber("SUBSCRIPTION_EXPIRY_BATCH_SIZE", 500),
  },
  // Safety net for Razorpay webhooks whose processing kept throwing until the
  // provider stopped retrying. Without it, a transient Mongo/Razorpay outage
  // during delivery means money taken and no subscription granted.
  webhookReconciliation: {
    enabled: readBoolean("ENABLE_WEBHOOK_RECONCILIATION_CRON", true),
    schedule: process.env.WEBHOOK_RECONCILIATION_CRON || "*/15 * * * *",
    batchSize: readNumber("WEBHOOK_RECONCILIATION_BATCH_SIZE", 50),
  },
  // Safety net for captured Razorpay payments whose client /verify never
  // arrived (tab closed, app killed) and whose webhook did not activate them.
  // Re-checks recent unpaid CheckoutSessions with Razorpay and activates paid
  // orders through the normal, idempotent activation path.
  checkoutReconciliation: {
    enabled: readBoolean("ENABLE_CHECKOUT_RECONCILE_CRON", true),
    schedule: process.env.CHECKOUT_RECONCILE_CRON || "*/15 * * * *",
    batchSize: readNumber("CHECKOUT_RECONCILE_BATCH_SIZE", 50),
    minAgeMs: readNumber("CHECKOUT_RECONCILE_MIN_AGE_MS", 10 * 60 * 1000),
    maxAgeMs: readNumber("CHECKOUT_RECONCILE_MAX_AGE_MS", 72 * 60 * 60 * 1000),
    maxAttempts: readNumber("CHECKOUT_RECONCILE_MAX_ATTEMPTS", 8),
  },
  // Google auto-refunds a subscription purchase that is not acknowledged
  // within three days. The verify path acknowledges inline; this sweep is
  // the retry for the ones where that call failed and nothing (no RTDN, no
  // app open) has re-synced the token since.
  playAckSweep: {
    enabled: readBoolean("ENABLE_PLAY_ACK_SWEEP_CRON", true),
    schedule: process.env.PLAY_ACK_SWEEP_SCHEDULE || "*/30 * * * *",
    batchSize: readNumber("PLAY_ACK_SWEEP_BATCH_SIZE", 100),
    // Leave freshly verified rows alone: the inline acknowledgement may still
    // be in flight, and Google needs a moment before the purchase is visible.
    minAgeMinutes: readNumber("PLAY_ACK_SWEEP_MIN_AGE_MINUTES", 30),
    // Past this age a row is one retry away from Google's 72h refund, so it
    // pages someone rather than just being retried again.
    alertAfterHours: readNumber("PLAY_ACK_SWEEP_ALERT_AFTER_HOURS", 48),
  },
  // Drops stored webhook payloads after the retention window. Never deletes
  // the event document itself — eventId is the replay-protection key.
  webhookRetention: {
    enabled: readBoolean("ENABLE_WEBHOOK_RETENTION_CRON", true),
    schedule: process.env.WEBHOOK_RETENTION_CRON || "30 3 * * *",
    days: readNumber("WEBHOOK_RETENTION_DAYS", 90),
    batchSize: readNumber("WEBHOOK_RETENTION_BATCH_SIZE", 500),
    // Bearer material (Play purchase tokens) on PERMANENTLY FAILED events,
    // which keep their payload forever. Much shorter than `days`.
    secretsDays: readNumber("WEBHOOK_SECRETS_RETENTION_DAYS", 30),
  },
  // Hourly rescue funnel — checks all 7 touchpoint windows on each run.
  // Idempotency is enforced by the RescueDispatch unique index, so multiple
  // instances are safe; the distributed lock is only an efficiency win.
  subscriptionRescue: {
    enabled: readBoolean("ENABLE_SUBSCRIPTION_RESCUE_CRON", true),
    schedule: process.env.SUBSCRIPTION_RESCUE_CRON || "15 * * * *",
    batchSize: readNumber("SUBSCRIPTION_RESCUE_BATCH_SIZE", 200),
  },
  // Hourly free-tier nudge funnel (D+1/D+3/D+7/D+14 after the last free
  // trade). Same idempotency story as subscriptionRescue: the RescueDispatch
  // unique index is the guarantee, the lock is an efficiency win. Offset
  // from the rescue cron's minute so the two never contend for the queue.
  freeTierNudge: {
    enabled: readBoolean("ENABLE_FREE_TIER_NUDGE_CRON", true),
    schedule: process.env.FREE_TIER_NUDGE_CRON || "35 * * * *",
    batchSize: readNumber("FREE_TIER_NUDGE_BATCH_SIZE", 200),
  },
  streakProtector: {
    enabled: readBoolean("ENABLE_STREAK_PROTECTOR_CRON", true),
    // Default 21:00 IST — late enough that an active trader has logged,
    // early enough to act before midnight breaks the streak.
    schedule: process.env.STREAK_PROTECTOR_CRON || "0 21 * * *",
    localTime: process.env.STREAK_PROTECTOR_LOCAL_TIME || "21:00",
    timezone: process.env.STREAK_PROTECTOR_TIMEZONE || "Asia/Kolkata",
    // Minimum streak length that qualifies for a protective nudge. We don't
    // nag users with a 1- or 2-day streak — premature reminders erode trust.
    minStreak: readNumber("STREAK_PROTECTOR_MIN_STREAK", 3),
  },
  missions: {
    enabled: readBoolean("ENABLE_MISSION_CRON", true),
  },
  reflectionReminder: {
    enabled: readBoolean("ENABLE_REFLECTION_REMINDER_CRON", true),
    // Default 19:30 IST — markets are closed, dinner crowd, before the user
    // disengages for the night. Window the next cron firing must beat: 23:59.
    schedule: process.env.REFLECTION_REMINDER_CRON || "30 19 * * *",
    localTime: process.env.REFLECTION_REMINDER_LOCAL_TIME || "19:30",
    timezone: process.env.REFLECTION_REMINDER_TIMEZONE || "Asia/Kolkata",
    concurrency: readNumber("REFLECTION_REMINDER_CRON_CONCURRENCY", 0),
  },
  // Mind Score (services/mindProgress.service.js). Every key has a safe
  // default: a server .env that lags .env.example must never crash-loop PM2.
  mindProgress: {
    enabled: readBoolean("MIND_PROGRESS_ENABLED", true),
    // Post-save recompute hooks. Off under Jest so suites that exercise the
    // trade/reflection services don't start real Mongo work in the background.
    hooksEnabled: readBoolean("MIND_PROGRESS_HOOKS", process.env.NODE_ENV !== "test"),
    cronEnabled: readBoolean("ENABLE_MIND_PROGRESS_CRON", true),
    // Daily finalise + at most one push, in each user's own timezone.
    localTime: process.env.MIND_PROGRESS_LOCAL_TIME || "08:00",
    concurrency: readNumber("MIND_PROGRESS_CRON_CONCURRENCY", 10),
    aiEnabled: readBoolean("MIND_PROGRESS_AI_ENABLED", true),
  },
  cron: {
    // Default 50; per-cron override via {CRON_NAME}_CONCURRENCY env vars.
    concurrency:              readNumber("CRON_CONCURRENCY", 50),
    morningMentorConcurrency: readNumber("MORNING_MENTOR_CRON_CONCURRENCY", 0),
    weeklyReportsConcurrency: readNumber("WEEKLY_REPORTS_CRON_CONCURRENCY", 0),
    sessionReminderConcurrency: readNumber("SESSION_REMINDER_CRON_CONCURRENCY", 0),
    streakProtectorConcurrency: readNumber("STREAK_PROTECTOR_CRON_CONCURRENCY", 0),
    reflectionReminderConcurrency: readNumber("REFLECTION_REMINDER_CRON_CONCURRENCY", 0),
  },
  cors: {
    allowedOrigins: (process.env.ALLOWED_ORIGINS || "")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
    debug: readBoolean("CORS_DEBUG", false),
  },
  timezoneOffsetHours: readNumber("TIMEZONE_OFFSET_HOURS", 5.5),
  firebase: {
    projectId: process.env.FIREBASE_PROJECT_ID || "",
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL || "",
    privateKey: normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY),
  },
  googleVision: {
    projectId: process.env.GOOGLE_VISION_PROJECT_ID || process.env.FIREBASE_PROJECT_ID || "",
    clientEmail: process.env.GOOGLE_VISION_CLIENT_EMAIL || "",
    privateKey: normalizePrivateKey(process.env.GOOGLE_VISION_PRIVATE_KEY),
  },
  ai: {
    openaiApiKey: process.env.OPENAI_API_KEY || "",
    openaiModel: process.env.OPENAI_TRADE_MODEL || "gpt-4o-mini",
    geminiApiKey: process.env.GEMINI_API_KEY || "",
    // gemini-2.5-flash is closed to new API projects: a fresh key gets a 404
    // telling it to move on. gemini-3.8-flash is the name Google suggests but
    // it returned 503 "high demand" on 1 of every 5 calls in testing, where
    // gemini-3.5-flash answered 5/5 at roughly half the latency.
    geminiModel: process.env.GEMINI_MODEL || "gemini-3.5-flash",
    geminiTradeModel: process.env.GEMINI_TRADE_MODEL || process.env.GEMINI_MODEL || "gemini-3.5-flash",
    // Cost controls. Every value has a safe default so a server .env that
    // lags behind .env.example never crash-loops on a missing var.
    coachFreeWeeklyLimit: readNumber("COACH_FREE_WEEKLY_LIMIT", 5),
    // Premium fair use: no real trader asks 40 questions a day; a script does.
    coachPremiumDailyLimit: readNumber("COACH_PREMIUM_DAILY_LIMIT", 40),
    // Questions a day refunded after the connection dropped mid-answer. Past
    // this they count, so closing the tab cannot get around the caps.
    coachDisconnectRefundsPerDay: readNumber("COACH_DISCONNECT_REFUNDS_PER_DAY", 5),
    // Request deadline for a streamed coach answer. The global API timeout
    // (15s) destroys the socket once headers are sent, which cut long answers
    // mid-sentence. Covers 2 attempts x 60s SDK timeout plus context build.
    coachStreamTimeoutMs: readNumber("COACH_STREAM_TIMEOUT_MS", 150_000),
    uploadPremiumDailyLimit: readNumber("UPLOAD_PREMIUM_DAILY_LIMIT", 50),
    // Free-tier upload allowance (Step 2, Task 6). PROVISIONAL values: final
    // numbers are a product decision and become tier parameters later.
    // Mode: "off" | "observe" (log would-block, never block) | "enforce".
    // Enforce only after the shipped-app staging check and explicit approval.
    freeUploadCapMode: process.env.FREE_UPLOAD_CAP_MODE || "observe",
    freeUploadDailyLimit: readNumber("FREE_UPLOAD_DAILY_LIMIT", 10),
    // Free AI screenshot reads per calendar month (UTC). Always enforced for
    // Free (the paid-for part of logging); typing a trade in is unlimited.
    freeAiReadsPerMonth: readNumber("FREE_AI_READS_PER_MONTH", 10),
    // The Free screenshot allowance: this many AI screenshot reads in EACH
    // market (Forex, Indian) for the life of the account. Then a plan. Typing
    // a trade in stays unlimited. Counted in UsageCounter (uploadQuotaService),
    // not from OCRJob rows, which expire after 24h.
    freeScreenshotReadsPerMarket: readNumber("FREE_SCREENSHOT_READS_PER_MARKET", 2),
    freeUnsavedExtractionLimit: readNumber("FREE_UNSAVED_EXTRACTION_LIMIT", 5),
    // Tokens a day across all users. Over it, Free-plan AI pauses (coach,
    // reflection, mind progress, screenshot reads, Leak Scan, Trading DNA)
    // and paying users are never blocked. 20M is far above real use (~30k a
    // day on 2026-12-06), so it only trips on abuse such as farmed Free
    // accounts. 0 = off. Redis down counts as under budget.
    dailyTokenBudget: readNumber("GEMINI_DAILY_TOKEN_BUDGET", 20_000_000),
    // Screenshot extraction: ~1 in 4 Gemini calls hangs. Send a backup
    // request after hedgeAfterMs; give up on both at extractionTimeoutMs.
    hedgeAfterMs: readNumber("GEMINI_HEDGE_AFTER_MS", 8_000),
    extractionTimeoutMs: readNumber("GEMINI_EXTRACTION_TIMEOUT_MS", 25_000),
    // Per-feature model override (GEMINI_MODEL_<FEATURE>, e.g.
    // GEMINI_MODEL_REFLECTION). Unset = today's model. Read through
    // utils/geminiConfig#modelFor.
    featureModels: {
      coach: process.env.GEMINI_MODEL_COACH || "",
      coach_summary: process.env.GEMINI_MODEL_COACH_SUMMARY || "",
      // Flash-Lite for the simple jobs (2026-12-06). Screenshot first read:
      // same accuracy as 3.6 Flash on 31 real screenshots (74.2% fully
      // correct, same misses), 54% cheaper, 1.8s vs 3.2s. Indian reads that
      // fail the checks still get the 3.8 Flash second look.
      trade_vision: process.env.GEMINI_MODEL_TRADE_VISION || "gemini-3.5-flash-lite",
      // Second, careful read of an Indian screenshot that failed the checks.
      // Newest Flash, same price as 3.6. 5/5 calls answered on 2026-12-03 at
      // 2-6s (3.6: ~1.4s); it runs only on the few reads that fail the
      // checks. If it errors, the first read is kept.
      trade_vision_strong: process.env.GEMINI_MODEL_TRADE_VISION_STRONG || "gemini-3.8-flash",
      trade_text: process.env.GEMINI_MODEL_TRADE_TEXT || "",
      weekly_report: process.env.GEMINI_MODEL_WEEKLY_REPORT || "",
      trading_dna: process.env.GEMINI_MODEL_TRADING_DNA || "",
      // runInsightEval 2026-12-06: reflection line 3 win / 1 loss vs 3.6
      // Flash at half the cost; Mind Score line 2 win / 1 loss, all usable.
      reflection: process.env.GEMINI_MODEL_REFLECTION || "gemini-3.5-flash-lite",
      mind_progress: process.env.GEMINI_MODEL_MIND_PROGRESS || "gemini-3.5-flash-lite",
      // Stays on the main model: on 8 real losing trades Flash-Lite was
      // vaguer 3 times ("log the trade details", blamed price action) for
      // ~₹0.07 a debrief. GEMINI_MODEL_LOSS_DEBRIEF=gemini-3.5-flash-lite to switch.
      loss_debrief: process.env.GEMINI_MODEL_LOSS_DEBRIEF || "",
      premarket_plan: process.env.GEMINI_MODEL_PREMARKET_PLAN || "",
      coach_letter: process.env.GEMINI_MODEL_COACH_LETTER || "",
    },
    // Indian screenshots: when the fast read fails the sanity checks
    // (utils/indianExtractionChecks), read once more with thinking on.
    // Logged as AI feature "trade_vision_escalation". Lower the thinking cap
    // to cut cost; TRADE_VISION_ESCALATION=off turns the second read off.
    visionEscalation: {
      enabled: process.env.TRADE_VISION_ESCALATION !== "off",
      thinkingBudget: readNumber("TRADE_VISION_ESCALATION_THINKING", 2048),
    },
    // Thinking per feature: GEMINI_THINKING_<FEATURE> = off | minimal | low |
    // medium | high | <budget number> | default. Read via
    // utils/geminiConfig#applyFeatureThinking, which maps the level to what
    // each model accepts. Unset = the value below (today's behaviour).
    // Gemini 3 ignores a non-zero budget (it thinks fully), so "1024" here
    // means "model default"; only 0 / levels actually limit thinking.
    featureThinking: {
      // Coach: 512 behaves as full thinking (~870 tokens). runCoachEval
      // 2026-12-06: "low" -19% cost but judge 6 win / 6 tie / 11 loss;
      // "minimal" -63% but invented numbers twice. Kept until one is as good.
      coach: process.env.GEMINI_THINKING_COACH ?? process.env.COACH_THINKING_BUDGET ?? "512",
      coach_summary: process.env.GEMINI_THINKING_COACH_SUMMARY ?? "off",
      trade_vision: process.env.GEMINI_THINKING_TRADE_VISION ?? "off",
      trade_text: process.env.GEMINI_THINKING_TRADE_TEXT ?? "off",
      reflection: process.env.GEMINI_THINKING_REFLECTION ?? "off",
      mind_progress: process.env.GEMINI_THINKING_MIND_PROGRESS ?? "off",
      loss_debrief: process.env.GEMINI_THINKING_LOSS_DEBRIEF ?? "off",
      premarket_plan: process.env.GEMINI_THINKING_PREMARKET_PLAN ?? "off",
      coach_letter: process.env.GEMINI_THINKING_COACH_LETTER ?? "off",
      // Long JSON reports: thinking kept, capped at "low" (runInsightEval
      // 2026-12-06: 1 win / 1 tie vs the old 1024, grounded 100%). The old
      // 1024 was not a cap on Gemini 3; Trading DNA used ~1.7k thinking.
      weekly_report: process.env.GEMINI_THINKING_WEEKLY_REPORT ?? process.env.GEMINI_THINKING_BUDGET_WEEKLY_REPORT ?? "low",
      trading_dna: process.env.GEMINI_THINKING_TRADING_DNA ?? process.env.GEMINI_THINKING_BUDGET_TRADING_DNA ?? "low",
      monthly_review: process.env.GEMINI_THINKING_MONTHLY_REVIEW ?? "low",
    },
    // Output cap per feature: GEMINI_MAX_OUTPUT_<FEATURE> (tokens, thinking
    // included). Unset = the service's default, which sits well above real
    // answers (max seen 2026-12-06: coach 1,869 incl. thinking of 2,048;
    // Trading DNA 4,092 of 4,096 before thinking was capped; short features
    // under 100). A cap only guards against runaway answers: tokens are
    // billed as generated, so a lower cap does not cut normal cost. An answer
    // that hits its cap falls back (utils/geminiCircuit, AI_OUTPUT_CUT_OFF).
    featureMaxOutput: Object.fromEntries(
      ["coach_summary", "trade_vision", "trade_text", "reflection", "mind_progress", "loss_debrief",
        "premarket_plan", "coach_letter", "weekly_report", "trading_dna", "monthly_review"]
        .map((f) => [f, process.env[`GEMINI_MAX_OUTPUT_${f.toUpperCase()}`] || ""])
    ),
    // Spend alerts (Sentry, throttled). Alert only: nothing is blocked.
    // 0 = off.
    spendAlerts: {
      // On by default (2026-12-06): an alert only, it never blocks. The
      // heaviest real Pro day is ~$0.20 (40 questions + 50 screenshots).
      dailyUsd: readNumber("AI_DAILY_SPEND_ALERT_USD", 5),
      userDailyUsd: readNumber("AI_USER_DAILY_SPEND_ALERT_USD", 0.5),
    },
    // Coach history: "full" = last 10 turns (today). "summary" = last 4 turns
    // plus a rolling summary of older turns. Off until the eval passes.
    coachHistoryMode: process.env.COACH_HISTORY_MODE === "summary" ? "summary" : "full",
    // Coach thinking cap (tokens). 512 = today. Thinking was ~60% of a reply's
    // cost in the 2026-11-28 eval; lower only after runCoachEval passes.
    coachThinkingBudget: readNumber("COACH_THINKING_BUDGET", 512),
    // Coach prompt size. "compact" sends a short summary + the last 5 trades
    // (about 1.7k input tokens a question); "full" sends the whole 20-trade
    // snapshot (3.3-4k). Set COACH_CONTEXT_MODE=full to roll back.
    coachContextMode: process.env.COACH_CONTEXT_MODE === "full" ? "full" : "compact",
    // Turns (question + answer) of the thread sent in full with each
    // question. The trader's own older messages are still sent, short.
    coachHistoryTurns: readNumber("COACH_HISTORY_TURNS", 4),
    // Older coach answers in that window are cut to this many characters;
    // the trader's own messages are always sent whole.
    coachHistoryReplyChars: readNumber("COACH_HISTORY_REPLY_CHARS", 600),
    // Includes thinking tokens. gemini-3.6-flash thinks ~700-800 tokens a
    // reply whatever the thinking cap (runCoachEval 2026-12-06), so 1,200 cut
    // answers mid-sentence. Answers are held to ~220 words by the prompt.
    coachMaxOutputTokens: readNumber("COACH_MAX_OUTPUT_TOKENS", 2048),
    circuit: {
      failureThreshold: readNumber("GEMINI_CIRCUIT_FAILURE_THRESHOLD", 5),
      windowMs: readNumber("GEMINI_CIRCUIT_WINDOW_MS", 60_000),
      openMs: readNumber("GEMINI_CIRCUIT_OPEN_MS", 60_000),
    },
  },
  entitlementLedger: {
    // Razorpay/manual expiry derived from the Payment + EntitlementAdjustment
    // ledger (services/entitlementLedgerService.js). "shadow" computes and logs
    // divergence without writing; "enforce" makes the ledger authoritative.
    // Switch to enforce only after the baseline migration and a clean
    // divergence period.
    mode: process.env.ENTITLEMENT_LEDGER_MODE || "shadow",
  },
  trial: {
    // The 7-day free trial is retired: the free tier is now the 2-trades-per-
    // market allowance and nothing else. Flipping this back to true restores
    // the old behaviour wholesale — granting on signup, the countdown banner,
    // and trial users counting as premium.
    enabled: readBoolean("TRIAL_ENABLED", false),
    days: readNumber("TRIAL_DAYS", 7),
  },
  trades: {
    // Free accounts may log this many trades in EACH market. Premium — an
    // active paid plan, the 7-day trial, or an admin — is unlimited.
    freeLimit: readNumber("FREE_TRADE_LIMIT", 2),
    // Off by default: logging a trade is never paywalled (product rule — a
    // journal that stops at trade 3 can't build the habit). The Free
    // allowance lives on AI screenshot reads instead (ai.freeAiReadsPerMonth).
    // Kept as a switch only; turning it on paywalls logging again.
    freeLimitEnforced: readBoolean("FREE_TRADE_LIMIT_ENFORCED", false),
  },
  // ── Customer support ──────────────────────────────────────────────────────
  // Centralised so the WhatsApp number and support address exist in exactly
  // one place. The frontend reads these from GET /api/support/config rather
  // than NEXT_PUBLIC_* build vars, because /support is a store-submitted URL
  // in a STATIC export — a number baked into the bundle cannot be corrected
  // without shipping a new build to both app stores.
  support: {
    // E.164 digits only, no "+" and no spaces. wa.me rejects anything else,
    // and normalising here means callers never have to think about it.
    whatsappNumber: String(process.env.SUPPORT_WHATSAPP_NUMBER || "917510606322").replace(/[^\d]/g, ""),
    whatsappEnabled: readBoolean("SUPPORT_WHATSAPP_ENABLED", true),
    email: process.env.SUPPORT_EMAIL || "dream@edgecipline.com",
    // Kill switch for the ticket surface. With this off, the Help Center still
    // renders articles and the WhatsApp/email CTAs — self-service and the
    // external channels must never depend on the ticket system being healthy.
    ticketsEnabled: readBoolean("SUPPORT_TICKETS_ENABLED", true),
    maxAttachmentsPerMessage: readNumber("SUPPORT_MAX_ATTACHMENTS", 5),
    maxAttachmentBytes: readNumber("SUPPORT_MAX_ATTACHMENT_BYTES", 5 * 1024 * 1024),
    // Signed-URL lifetime for attachment downloads. Long enough for a browser
    // to follow the redirect and fetch the image, short enough that a URL
    // copied out of devtools is useless within the minute.
    attachmentUrlTtlSeconds: readNumber("SUPPORT_ATTACHMENT_URL_TTL_SECONDS", 60),
    // Cap on open tickets one customer may hold at once. Stops a loop or an
    // abusive account from flooding the queue without punishing a customer
    // who genuinely has several unrelated problems.
    maxOpenTicketsPerUser: readNumber("SUPPORT_MAX_OPEN_TICKETS_PER_USER", 10),
    // Nightly job that closes resolved tickets past the reopen window.
    autoClose: {
      enabled: readBoolean("ENABLE_SUPPORT_AUTO_CLOSE_CRON", true),
      schedule: process.env.SUPPORT_AUTO_CLOSE_CRON || "0 2 * * *",
      batchSize: readNumber("SUPPORT_AUTO_CLOSE_BATCH_SIZE", 500),
    },
    // Email notifications for ticket events. Independent of push: a customer
    // with notifications disabled on their phone still needs the reply.
    emailNotificationsEnabled: readBoolean("SUPPORT_EMAIL_NOTIFICATIONS_ENABLED", true),
    // Absolute base for links inside support emails.
    appBaseUrl: process.env.SUPPORT_APP_BASE_URL || process.env.APP_BASE_URL || "https://app.edgecipline.com",
    // Salt for the anonymous article-feedback fingerprint. Falls back to the
    // admin JWT secret so a missing env var degrades to "still salted with
    // something secret" rather than to an unsalted, rainbow-tableable hash of
    // a visitor's IP address.
    feedbackFingerprintSalt:
      process.env.SUPPORT_FEEDBACK_FINGERPRINT_SALT || jwtSecrets.right,
  },
  smtp: {
    host: process.env.SMTP_HOST || "smtp.gmail.com",
    port: readNumber("SMTP_PORT", 587),
    secure: readBoolean("SMTP_SECURE", false),
    user: process.env.SMTP_USER || "",
    pass: process.env.SMTP_PASS || "",
    from: process.env.SMTP_FROM || process.env.SMTP_USER || "no-reply@edgecipline.com",
  },
  razorpay: {
    keyId: (process.env.RAZORPAY_KEY_ID || "").trim(),
    keySecret: (process.env.RAZORPAY_KEY_SECRET || "").trim(),
    webhookSecret: (process.env.RAZORPAY_WEBHOOK_SECRET || "").trim(),
    // "live" | "test" | "unset", read off the key prefix rather than a
    // separate env var so the two can never disagree. Razorpay itself decides
    // whether money moves purely from which key signed the order, so this is
    // the only honest source of truth for "are we charging real cards".
    mode: razorpayModeOf(process.env.RAZORPAY_KEY_ID),
    // Sandbox payments activate a REAL subscription against the REAL database
    // from a fabricated payment ID. Any authenticated user can self-grant
    // premium. Keying that purely on NODE_ENV was too weak: a staging box that
    // forgets to set NODE_ENV=production points at a real database and becomes
    // a free-premium faucet. This now requires deliberate, explicit opt-in AND
    // a non-production environment — both, never either.
    allowSandboxPayments:
      readBoolean("ALLOW_SANDBOX_PAYMENTS", false) &&
      (process.env.NODE_ENV || "development") !== "production",
  },
  // ── Google Play Billing ───────────────────────────────────────────────────
  // Android subscriptions. Razorpay stays the web processor; Play's own
  // billing is mandatory for digital goods inside the Android app, so the two
  // coexist and feed the same entitlement.
  //
  // Credentials follow the same PROJECT/CLIENT_EMAIL/PRIVATE_KEY triple as
  // `firebase` and `googleVision` above rather than a service-account JSON
  // file: a file has to exist somewhere on disk, which is how key material
  // ends up baked into an image or committed by accident. These are BACKEND
  // ONLY — never NEXT_PUBLIC_*, never shipped in the APK. The Android app
  // never talks to the Play Developer API; it only hands us a purchase token.
  googlePlay: {
    // Must equal the APK's applicationId. Verified against the value Google
    // echoes back, so a token minted against another app cannot be replayed.
    packageName: process.env.GOOGLE_PLAY_PACKAGE_NAME || "com.edgecipline",
    clientEmail: process.env.GOOGLE_PLAY_CLIENT_EMAIL || "",
    privateKey: normalizePrivateKey(process.env.GOOGLE_PLAY_PRIVATE_KEY),
    // Service account for the Pub/Sub push subscription that delivers RTDNs.
    // Google signs each push with an OIDC token whose email claim must equal
    // this; without it any host on the internet could POST fake lifecycle
    // events at the webhook. Required in production.
    rtdnServiceAccountEmail: process.env.GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT || "",
    // The exact https URL configured as the Pub/Sub push endpoint. Google
    // includes it as the OIDC `aud` claim; checking it stops a token minted
    // for some other service from being replayed here.
    rtdnAudience: process.env.GOOGLE_PLAY_RTDN_AUDIENCE || "",
    // HMAC key behind the obfuscatedAccountId that binds a Play purchase to an
    // Edgecipline account. Falls back to the admin JWT secret so a missing var
    // still salts the hash — same degradation as support.feedbackFingerprintSalt.
    // APPEND-ONLY: rotating this breaks the identity check for restores of
    // purchases we have not already bound. See utils/playAccountIdentity.
    accountSalt: process.env.GOOGLE_PLAY_ACCOUNT_SALT || "",
    // Master switch. Off by default so the endpoints 503 rather than
    // half-work until Play Console and the service account are actually set
    // up. Turning this on with credentials missing fails at boot, not at the
    // first purchase.
    enabled: readBoolean("GOOGLE_PLAY_BILLING_ENABLED", false),
    // Play API calls sit in the request path of a user who has already been
    // charged, so this is deliberately generous — a timeout here means a
    // retry, never a lost purchase.
    apiTimeoutMs: readNumber("GOOGLE_PLAY_API_TIMEOUT_MS", 15000),
  },
  appStore: {
    // Must equal the iOS app's bundle identifier. SignedDataVerifier rejects
    // any transaction signed for a different app.
    bundleId: process.env.APPLE_BUNDLE_ID || "com.edgecipline",
    // The numeric Apple ID from App Store Connect (App Information). Required
    // by Apple's verifier for Production-signed data.
    appAppleId: readNumber("APPLE_APP_APPLE_ID", 0) || undefined,
    // App Store Server API key (App Store Connect → Users and Access →
    // Integrations → In-App Purchase). Optional: without it, entitlement is
    // taken from the signed transaction and Server Notifications alone.
    issuerId: process.env.APPLE_IAP_ISSUER_ID || "",
    keyId: process.env.APPLE_IAP_KEY_ID || "",
    privateKey: normalizePrivateKey(process.env.APPLE_IAP_PRIVATE_KEY),
    // App Review and TestFlight buy with Sandbox accounts against the
    // production build, so production must accept Sandbox-signed data.
    allowSandbox: readBoolean("APPLE_IAP_ALLOW_SANDBOX", true),
    // Xcode/StoreKit-config transactions are NOT signed by Apple (the library
    // skips chain verification for them), so they are only ever accepted
    // outside production, regardless of this flag.
    allowXcode: readBoolean("APPLE_IAP_ALLOW_XCODE", false),
    // HMAC key behind the appAccountToken that binds an Apple purchase to an
    // Edgecipline account. Falls back to the admin JWT secret, like
    // googlePlay.accountSalt. APPEND-ONLY: rotating it breaks restores.
    accountSalt: process.env.APPLE_IAP_ACCOUNT_SALT || "",
    // Master switch, off by default so the endpoints 503 until App Store
    // Connect products are set up.
    enabled: readBoolean("APPLE_IAP_ENABLED", false),
  },
  resend: {
    apiKey: process.env.RESEND_API_KEY || "",
    // edgecipline.com is the domain verified in the Resend account (DNS
    // verified 2026-09-14, region ap-northeast-1). Any other domain — and any
    // public mailbox domain such as gmail.com, which Resend can never verify —
    // makes every send fail with 403 "domain is not verified".
    from: process.env.RESEND_FROM || "Edgecipline <noreply@edgecipline.com>",
  },
  email: {
    // Local testing of password reset without a verified Resend domain: the
    // email (OTP included) is printed to the backend terminal instead of being
    // sent. Same opt-in-AND-non-production gate as sandbox payments — a
    // production box that sets this by mistake must still send real mail,
    // otherwise every reset code would land in the server log.
    consoleOnly:
      readBoolean("EMAIL_CONSOLE_ONLY", false) &&
      (process.env.NODE_ENV || "development") !== "production",
    // Where a customer lands when they hit "reply" on a transactional email.
    // noreply@edgecipline.com is send-only (Resend receiving is disabled on the
    // domain), so without this every reply to an OTP or ticket email vanishes.
    replyTo: process.env.EMAIL_REPLY_TO || "dream@edgecipline.com",
    // Upper bound on one provider call. The forgot-password request awaits the
    // send, so a hung Resend/SMTP connection would otherwise pin the user's
    // request until the HTTP timeout and surface as a generic 5xx.
    sendTimeoutMs: readNumber("EMAIL_SEND_TIMEOUT_MS", 15000),
    // Absolute URL of the logo lockup in branded emails. Empty = served from
    // the frontend's /public at support.appBaseUrl. Must be an https PNG/JPG:
    // Gmail strips data: URIs and most clients will not render SVG.
    logoUrl: process.env.EMAIL_LOGO_URL || "",
  },
  rateLimit: {
    globalWindowMs: readNumber("RATE_LIMIT_WINDOW_MS", 15 * 60 * 1000),
    globalMaxRequests: readNumber("RATE_LIMIT_MAX_REQUESTS", 100),
    // Signed-in users get their own, larger budget: one Home load is ~10
    // requests, so 100 per 15 min locked real users out mid-session (seen
    // as "Couldn't load your journal" right after saving a trade). Anonymous
    // / per-IP traffic keeps the strict limit above.
    globalUserMaxRequests: readNumber("RATE_LIMIT_USER_MAX_REQUESTS", 600),
    authWindowMs: readNumber("AUTH_RATE_LIMIT_WINDOW_MS", 60 * 1000),
    authMaxRequests: readNumber("AUTH_RATE_LIMIT_MAX_REQUESTS", 5),
    uploadWindowMs: readNumber("UPLOAD_RATE_LIMIT_WINDOW_MS", 60 * 1000),
    uploadMaxRequests: readNumber("UPLOAD_RATE_LIMIT_MAX_REQUESTS", 20),
    statusWindowMs: readNumber("STATUS_RATE_LIMIT_WINDOW_MS", 60 * 1000),
    statusMaxRequests: readNumber("STATUS_RATE_LIMIT_MAX_REQUESTS", 30),
  },
  timeouts: {
    apiTimeout: readNumber("API_REQUEST_TIMEOUT_MS", 15000),
    ocrTimeout: readNumber("OCR_SERVICE_TIMEOUT_MS", 90000),        // 90s — Tesseract on large images needs time
    aiTimeout: readNumber("AI_SERVICE_TIMEOUT_MS", 45000),          // 45s for AI call
    dbTimeout: readNumber("DB_OPERATION_TIMEOUT_MS", 10000),
    externalApiTimeout: readNumber("EXTERNAL_API_TIMEOUT_MS", 10000),
    processingTimeoutMs: readNumber("PROCESSING_TIMEOUT_MS", 300000), // 5 min overall job limit
  },
};

// rzp_live_* signs real charges, rzp_test_* signs nothing. Anything else is a
// key that was pasted wrong (a whole "key_id:secret" pair, a quoted value, a
// truncated copy) and must not be treated as either.
function razorpayModeOf(keyId) {
  const value = String(keyId || "").trim();
  if (!value) return "unset";
  if (/^rzp_live_[A-Za-z0-9]+$/.test(value)) return "live";
  if (/^rzp_test_[A-Za-z0-9]+$/.test(value)) return "test";
  return "invalid";
}

function assertFirebaseAdminConfig() {
  if (!appConfig.firebase.projectId || !appConfig.firebase.clientEmail || !appConfig.firebase.privateKey) {
    const error = new Error(
      "Missing Firebase Admin env vars. Set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, and FIREBASE_PRIVATE_KEY."
    );
    error.code = "FIREBASE_CONFIG_MISSING";
    throw error;
  }
  return appConfig.firebase;
}

function assertGoogleVisionConfig() {
  if (
    !appConfig.googleVision.projectId ||
    !appConfig.googleVision.clientEmail ||
    !appConfig.googleVision.privateKey
  ) {
    const error = new Error(
      "Missing Google Vision env vars. Set GOOGLE_VISION_PROJECT_ID, GOOGLE_VISION_CLIENT_EMAIL, and GOOGLE_VISION_PRIVATE_KEY."
    );
    error.code = "GOOGLE_VISION_CONFIG_MISSING";
    throw error;
  }
  return appConfig.googleVision;
}

// Fail CLOSED. Every caller of this sits upstream of granting a paid
// entitlement, so a missing credential must raise rather than be treated as
// "verification skipped". The message names the exact env vars because the
// person hitting it is an operator mid-deploy, not a user.
function assertGooglePlayConfig() {
  const { packageName, clientEmail, privateKey, enabled } = appConfig.googlePlay;

  if (!enabled) {
    const error = new Error(
      "Google Play billing is disabled. Set GOOGLE_PLAY_BILLING_ENABLED=true once " +
      "the Play Console products and service account are configured."
    );
    error.code = "GOOGLE_PLAY_DISABLED";
    throw error;
  }

  if (!packageName || !clientEmail || !privateKey) {
    const error = new Error(
      "Missing Google Play env vars. Set GOOGLE_PLAY_PACKAGE_NAME, " +
      "GOOGLE_PLAY_CLIENT_EMAIL, and GOOGLE_PLAY_PRIVATE_KEY."
    );
    error.code = "GOOGLE_PLAY_CONFIG_MISSING";
    throw error;
  }

  return appConfig.googlePlay;
}

// The RTDN webhook authenticates by verifying Google's OIDC push token, so
// these two are as load-bearing as the signing secret is for Razorpay. Checked
// separately from the API credentials because the webhook can be stood up
// before or after the purchase path.
function assertGooglePlayRtdnConfig() {
  const { rtdnServiceAccountEmail, rtdnAudience } = appConfig.googlePlay;

  if (!rtdnServiceAccountEmail || !rtdnAudience) {
    const error = new Error(
      "Missing Google Play RTDN env vars. Set GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT and " +
      "GOOGLE_PLAY_RTDN_AUDIENCE to the Pub/Sub push subscription's service account " +
      "and endpoint URL."
    );
    error.code = "GOOGLE_PLAY_RTDN_CONFIG_MISSING";
    throw error;
  }

  return appConfig.googlePlay;
}

// Everything about the payment configuration that an operator needs to see in
// the boot log, as human sentences. Warnings only — the hard failures live in
// assertRazorpayProductionConfig() below, which runs before the server binds.
// Nothing here prints key material.
function getRazorpayConfigWarnings() {
  const warnings = [];
  const isProduction = appConfig.env === "production";
  const { mode, keySecret, webhookSecret, keyId } = appConfig.razorpay;

  if (mode === "unset") {
    warnings.push(
      "RAZORPAY_KEY_ID is empty: checkout returns 503 RAZORPAY_CONFIG_MISSING. " +
      "Only manual admin activation can grant premium."
    );
  } else if (mode === "invalid") {
    warnings.push(
      "RAZORPAY_KEY_ID is neither rzp_live_* nor rzp_test_*. Paste ONLY the Key Id " +
      "from Razorpay Dashboard > Account & Settings > API Keys — not the key:secret pair, " +
      "and without quotes."
    );
  } else if (mode === "test" && !isProduction) {
    warnings.push("Razorpay is in TEST mode: no card is ever charged. Use Razorpay's test cards.");
  }

  if (mode !== "unset" && !keySecret) {
    warnings.push("RAZORPAY_KEY_SECRET is empty while RAZORPAY_KEY_ID is set; every order creation and signature check fails.");
  }
  // The Key Secret is issued together with the Key Id, so a live id paired
  // with the old test secret is the single most likely go-live mistake: order
  // creation 401s and every payment looks like a Razorpay outage.
  if (mode === "live" && keySecret && /^rzp_test_/i.test(keySecret)) {
    warnings.push("RAZORPAY_KEY_SECRET looks like a test secret while RAZORPAY_KEY_ID is live. Both must come from the same Live-mode key pair.");
  }
  if (keySecret && keySecret === keyId) {
    warnings.push("RAZORPAY_KEY_SECRET is identical to RAZORPAY_KEY_ID; the secret is a separate value shown once when the key is generated.");
  }
  if (!webhookSecret) {
    warnings.push(
      (isProduction ? "PRODUCTION: " : "") +
      "RAZORPAY_WEBHOOK_SECRET is empty — every webhook returns 503, so a payment whose " +
      "browser tab closed mid-checkout is never activated. Create the webhook at " +
      "Razorpay Dashboard > Settings > Webhooks and copy its secret here."
    );
  } else if (webhookSecret === keySecret) {
    warnings.push("RAZORPAY_WEBHOOK_SECRET must not equal RAZORPAY_KEY_SECRET; it is generated separately when you create the webhook endpoint.");
  }

  return warnings;
}

// Fail CLOSED at boot, in production only. Same reasoning as
// assertGooglePlayConfig: everything below sits upstream of granting a paid
// entitlement, and a test key against a production database is worse than a
// down server — Razorpay's test cards would mint real premium accounts for
// free. Called from server.js before the listener binds, so a misconfigured
// deploy dies in the logs instead of at a customer's first checkout.
function assertRazorpayProductionConfig() {
  if (appConfig.env !== "production") return appConfig.razorpay;

  const { mode, keySecret } = appConfig.razorpay;
  const fail = (message, code) => {
    const error = new Error(message);
    error.code = code;
    throw error;
  };

  if (mode === "test") {
    fail(
      "RAZORPAY_KEY_ID is a TEST key (rzp_test_*) with NODE_ENV=production. Razorpay's " +
      "test cards would activate real subscriptions against the production database. " +
      "Set the Live key pair from Razorpay Dashboard > Account & Settings > API Keys.",
      "RAZORPAY_TEST_KEY_IN_PRODUCTION"
    );
  }
  if (mode === "invalid") {
    fail(
      "RAZORPAY_KEY_ID is malformed. Expected the Key Id alone, starting with rzp_live_.",
      "RAZORPAY_KEY_MALFORMED"
    );
  }
  if (mode === "live" && !keySecret) {
    fail(
      "RAZORPAY_KEY_SECRET is empty while a live Key Id is set. Both halves of the live " +
      "key pair are required before the server may accept payments.",
      "RAZORPAY_CONFIG_MISSING"
    );
  }

  return appConfig.razorpay;
}

// Mailbox providers whose domains Resend can never verify. RESEND_FROM on one
// of these is a guaranteed 403 on every send — the single most common way the
// forgot-password flow has been broken, so it is called out by name at boot.
const PUBLIC_MAILBOX_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.in", "outlook.com",
  "hotmail.com", "live.com", "icloud.com", "proton.me", "protonmail.com", "rediffmail.com",
]);

function senderDomainOf(address) {
  const match = String(address || "").match(/@([^>\s]+)/);
  return (match?.[1] || "").toLowerCase();
}

// Every way the email config can be silently broken, as human sentences for
// the boot log. Warnings, not throws: support/rescue email is optional, and a
// misconfigured password reset already tells the user to contact support
// rather than crashing. Nothing here is a secret.
function getEmailConfigWarnings() {
  const warnings = [];
  const isProduction = appConfig.env === "production";
  const smtpReady = Boolean(appConfig.smtp.user && appConfig.smtp.pass);

  if (readBoolean("EMAIL_CONSOLE_ONLY", false) && isProduction) {
    warnings.push("EMAIL_CONSOLE_ONLY=true is ignored in production; emails are sent for real.");
  }
  if (appConfig.email.consoleOnly) {
    warnings.push("EMAIL_CONSOLE_ONLY=true: emails (including OTPs) are printed to this terminal, nothing is sent.");
  }
  if ((appConfig.smtp.user && !appConfig.smtp.pass) || (!appConfig.smtp.user && appConfig.smtp.pass)) {
    warnings.push("SMTP_USER and SMTP_PASS must both be set for SMTP to be used; only one is set, so mail falls back to Resend.");
  }
  if (!smtpReady && !appConfig.resend.apiKey && !appConfig.email.consoleOnly) {
    warnings.push(
      "No email provider configured (RESEND_API_KEY empty, SMTP_USER/SMTP_PASS empty). " +
      "Password reset and support emails cannot be sent."
    );
  }
  if (!smtpReady && appConfig.resend.apiKey) {
    const domain = senderDomainOf(appConfig.resend.from);
    if (!domain) {
      warnings.push(`RESEND_FROM="${appConfig.resend.from}" has no @domain; Resend will reject every send.`);
    } else if (PUBLIC_MAILBOX_DOMAINS.has(domain)) {
      warnings.push(
        `RESEND_FROM uses ${domain}, which Resend cannot verify — every send will fail with 403. ` +
        "Use an address on the verified domain (noreply@edgecipline.com) or set SMTP_USER/SMTP_PASS to send through Gmail."
      );
    } else if (domain === "resend.dev") {
      warnings.push(
        (isProduction ? "PRODUCTION: " : "") +
        "RESEND_FROM is the Resend sandbox sender (onboarding@resend.dev), which only delivers to the " +
        "Resend account owner's inbox. Real users will not receive password resets. Set RESEND_FROM=Edgecipline <noreply@edgecipline.com>."
      );
    }
  }
  if (!senderDomainOf(appConfig.email.replyTo)) {
    warnings.push(`EMAIL_REPLY_TO="${appConfig.email.replyTo}" is not an email address; replies to transactional mail will bounce.`);
  }
  return warnings;
}

function getMaskedConfigSnapshot() {
  return {
    env: appConfig.env,
    port: appConfig.port,
    mongoUri: maskSecret(appConfig.mongoUri, 12, 6),
    cloudinaryCloudName: appConfig.cloudinary.cloudName,
    cloudinaryApiKey: maskSecret(appConfig.cloudinary.apiKey),
    redisConfigured: Boolean(appConfig.redis.url),
    firebaseProjectId: appConfig.firebase.projectId || "[missing]",
    firebaseClientEmail: appConfig.firebase.clientEmail || "[missing]",
    googleVisionProjectId: appConfig.googleVision.projectId || "[missing]",
    googleVisionClientEmail: appConfig.googleVision.clientEmail || "[missing]",
    openaiConfigured: Boolean(appConfig.ai.openaiApiKey),
    geminiConfigured: Boolean(appConfig.ai.geminiApiKey),
    // Password reset lives or dies on these. SMTP (user + pass) takes priority
    // over Resend in mailService; the Resend sender is printed in full because
    // its domain has to be verified at resend.com/domains — a boot log that
    // only says "configured: true" hides the one setting that breaks it.
    emailProvider: appConfig.email.consoleOnly
      ? "console (DEV ONLY — nothing is actually sent)"
      : appConfig.smtp.user && appConfig.smtp.pass
        ? "smtp"
        : appConfig.resend.apiKey ? "resend" : "[none]",
    smtpUser: appConfig.smtp.user ? maskSecret(appConfig.smtp.user, 3, 8) : "[missing]",
    resendConfigured: Boolean(appConfig.resend.apiKey),
    resendFrom: appConfig.resend.from || "[missing]",
    emailReplyTo: appConfig.email.replyTo || "[missing]",
    emailWarnings: getEmailConfigWarnings(),
    // Play billing is the Android revenue path; if it is enabled but the
    // service account is absent, every purchase fails verification and the
    // user is charged without being activated. Print enough to spot that at
    // boot — the package name and the client email, never the private key.
    // Which mode Razorpay is in decides whether a checkout moves real money;
    // the Key Id is printed masked because support tickets need to identify
    // the key, and the secret is never printed at all.
    razorpayMode: appConfig.razorpay.mode,
    razorpayKeyId: appConfig.razorpay.keyId ? maskSecret(appConfig.razorpay.keyId, 12, 4) : "[missing]",
    razorpaySecretConfigured: Boolean(appConfig.razorpay.keySecret),
    razorpayWebhookConfigured: Boolean(appConfig.razorpay.webhookSecret),
    razorpayWarnings: getRazorpayConfigWarnings(),
    googlePlayEnabled: appConfig.googlePlay.enabled,
    googlePlayPackageName: appConfig.googlePlay.packageName || "[missing]",
    googlePlayClientEmail: appConfig.googlePlay.clientEmail || "[missing]",
    googlePlayRtdnConfigured: Boolean(
      appConfig.googlePlay.rtdnServiceAccountEmail && appConfig.googlePlay.rtdnAudience
    ),
  };
}

module.exports = {
  appConfig,
  assertFirebaseAdminConfig,
  assertGooglePlayConfig,
  assertGooglePlayRtdnConfig,
  assertGoogleVisionConfig,
  assertRazorpayProductionConfig,
  getEmailConfigWarnings,
  getRazorpayConfigWarnings,
  getMaskedConfigSnapshot,
  maskSecret,
};
