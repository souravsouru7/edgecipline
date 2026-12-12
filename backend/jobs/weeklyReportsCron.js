const cron = require("node-cron");
const { appConfig } = require("../config");
const userRepository = require("../repositories/user.repository");
const notificationService = require("../services/notificationService");
const { resolveActiveMarketsForUsers } = require("../services/userMarketService");
const { logger } = require("../utils/logger");
const { runCronWithMetrics } = require("../utils/cronMetrics");
const { withCronLock, isoWeekKey } = require("../utils/distributedLock");
const Trade = require("../models/Trade");
const IndianTrade = require("../models/IndianTrade");
const { idFromDate } = require("../utils/objectId");

const CRON_NAME = "weeklyReportsCron";
const LOCK_NAME = "weekly-report";
// 1-hour TTL — weekly reminder is a small notification fan-out; well under
// 1h even at 100K users with concurrency 50. Weekly cron fires once per
// scheduled day so stale-lock blocking time is bounded by that interval.
const LOCK_TTL_SECONDS = 60 * 60;
const MARKET_TYPES = ["Forex", "Indian_Market"];

let isRunning = false;

function resolveConcurrency() {
  return appConfig.cron.weeklyReportsConcurrency || appConfig.cron.concurrency;
}

function getWeeklyReminderKey(date = new Date()) {
  const start = new Date(date);
  start.setUTCHours(0, 0, 0, 0);
  const day = start.getUTCDay();
  const diff = day === 0 ? 6 : day - 1;
  start.setUTCDate(start.getUTCDate() - diff);
  return start.toISOString().slice(0, 10);
}

// Sends a reminder for each market the user is actually active in. Per-market
// errors are caught individually so one failure does not poison the other
// reminder for that user. A user with no market signal gets nothing (logged).
async function sendRemindersForUser(user, weekKey, activeMarkets = new Set(MARKET_TYPES)) {
  const markets = MARKET_TYPES.filter((marketType) => activeMarkets.has(marketType));
  if (!markets.length) {
    logger.info("WEEKLY_REMINDER_DECISION", {
      notificationType: "weekly_report_reminder",
      userId: user._id?.toString?.(),
      weekKey,
      eligible: false,
      reason: "MARKET_NOT_ENABLED",
    });
    return;
  }
  const results = await Promise.allSettled(
    markets.map((marketType) =>
      notificationService.notifyUser(user._id, {
        type: "weekly_report_reminder",
        title: "Weekly review is ready",
        body: "Your weekly trading review is ready. Generate it when you want AI feedback.",
        sourceType: "cron",
        dedupeKey: `weekly-report-reminder:${user._id}:${marketType}:${weekKey}`,
        // The reports page reads `market`; `marketType` was ignored and the
        // page opened whichever market the app happened to be on.
        deepLink: `/weekly-reports?market=${encodeURIComponent(marketType)}`,
        data: {
          screen: "weekly-report",
          marketType,
          action: "generate_on_demand",
        },
      })
    )
  );

  const failed = results.filter((r) => r.status === "rejected");
  if (failed.length > 0) {
    // Throw so the metrics layer counts this user as a failure. Log the
    // per-market detail so we can see WHICH market failed.
    results.forEach((r, idx) => {
      if (r.status !== "rejected") return;
      logger.error(`[${CRON_NAME}] market reminder failed`, {
        userId: user._id?.toString?.(),
        marketType: markets[idx],
        error: r.reason?.message,
      });
    });
    const err = new Error(`weekly reminder failed for ${failed.length}/${markets.length} markets`);
    err.failedMarkets = failed.length;
    throw err;
  }
}

async function usersWhoTradedLastWeek(now = new Date()) {
  const since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  // Only trades saved in the last week (the _id range uses the _id index
  // instead of reading every trade). A trade saved earlier but dated inside
  // the week would be one logged ahead of time — not "traded last week".
  const recent = {
    _id: { $gte: idFromDate(since) },
    $or: [{ tradeDate: { $gte: since } }, { tradeDate: null, createdAt: { $gte: since } }],
  };
  const [forex, indian] = await Promise.all([
    Trade.distinct("user", { deletedAt: null, "parsedData.multiTradeGhost": { $ne: true }, ...recent }),
    IndianTrade.distinct("user", { deletedAt: null, ...recent }),
  ]);
  return { Forex: new Set(forex.map(String)), Indian_Market: new Set(indian.map(String)) };
}

async function runWeeklyReportsJob() {
  if (isRunning) {
    logger.warn(`[${CRON_NAME}] previous run still in progress; skipping`);
    return null;
  }
  isRunning = true;

  try {
    // ISO week-of-year — same key for every cron tick that lands in the same
    // week, so even if the schedule overlaps a week boundary the second tick
    // in the new week always re-acquires.
    const lockSuffix = isoWeekKey(new Date());
    const lockResult = await withCronLock(
      { name: LOCK_NAME, lockSuffix, ttlSeconds: LOCK_TTL_SECONDS },
      async () => {
        let users;
        let marketsByUser;
        try {
          users = await userRepository.findUsersForSessionReminders();
          marketsByUser = await resolveActiveMarketsForUsers(users);
          // "Your weekly review is ready" only for a market the user actually
          // traded in the last 7 days — it went to everyone with a market
          // signal, including weeks with zero trades.
          const traded = await usersWhoTradedLastWeek();
          for (const [userId, markets] of marketsByUser) {
            marketsByUser.set(userId, new Set([...markets].filter((m) => traded[m]?.has(userId))));
          }
        } catch (error) {
          logger.error(`[${CRON_NAME}] failed to fetch users`, {
            error: error.message,
            stack: error.stack,
          });
          return null;
        }

        const concurrency = resolveConcurrency();
        const weekKey = getWeeklyReminderKey();
        logger.info(`[${CRON_NAME}] starting`, {
          totalUsers: users.length,
          concurrency,
          weekKey,
        });

        return runCronWithMetrics({
          name:        CRON_NAME,
          items:       users,
          concurrency,
          work:        (user) => sendRemindersForUser(user, weekKey, marketsByUser.get(String(user._id)) || new Set()),
        });
      }
    );

    if (lockResult.skipped) {
      logger.info(`[${CRON_NAME}] lock held by peer; skipping`, { key: lockResult.key });
      return null;
    }
    return lockResult.result;
  } finally {
    isRunning = false;
  }
}

function startWeeklyReportsCron() {
  const enabled = appConfig.weeklyReports.enabled;
  if (!enabled) {
    logger.info(`[${CRON_NAME}] disabled by ENABLE_WEEKLY_REPORTS_CRON`);
    return;
  }

  const schedule = appConfig.weeklyReports.schedule;

  if (!cron.validate(schedule)) {
    logger.warn(`[${CRON_NAME}] invalid cron schedule, skipping`, { schedule });
    return;
  }

  cron.schedule(schedule, () => {
    logger.info(`[${CRON_NAME}] triggered`);
    runWeeklyReportsJob().catch((e) =>
      logger.error(`[${CRON_NAME}] job error`, { error: e?.message, stack: e?.stack })
    );
  });

  logger.info(`[${CRON_NAME}] scheduled`, { schedule, concurrency: resolveConcurrency() });
}

module.exports = { startWeeklyReportsCron, runWeeklyReportsJob, sendRemindersForUser };
