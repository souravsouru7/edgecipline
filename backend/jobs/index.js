"use strict";

// Every scheduled job starts here. They run in their own process in production
// (workers/cronWorker.js) so a heavy job never slows a user's request, and
// inside the API everywhere else. Each job must take a lock
// (utils/distributedLock), because more than one process can start them.

const { startDataCleanupCron } = require("./dataCleanupCron");
const { startOcrScreenshotRetentionCron } = require("./ocrScreenshotRetentionCron");
const { startOcrStalledJobReaperCron } = require("./ocrStalledJobReaperCron");
const { startWeeklyReportsCron } = require("./weeklyReportsCron");
const { startSessionReminderCron } = require("./sessionReminderCron");
const { startMorningMentorCron } = require("./morningMentorCron");
const { startSubscriptionExpiryCron } = require("./subscriptionExpiryCron");
const { startSubscriptionRescueCron } = require("./subscriptionRescueCron");
const { startFreeTierNudgeCron } = require("./freeTierNudgeCron");
const { startWebhookReconciliationCron } = require("./webhookReconciliationCron");
const { startCheckoutReconciliationCron } = require("./razorpayCheckoutReconciliationCron");
const { startWebhookRetentionCron } = require("./webhookRetentionCron");
const { startPlayAcknowledgementSweepCron } = require("./playAcknowledgementSweepCron");
const { startStreakProtectorCron } = require("./streakProtectorCron");
const { startReflectionReminderCron } = require("./reflectionReminderCron");
const { startMindProgressCron } = require("./mindProgressCron");
const { startMissionProgressCron } = require("./missionProgressCron");
const { startSupportAutoCloseCron } = require("./supportAutoCloseCron");

function startAllCrons() {
  // Weekly AI reports are generated on-demand only (user clicks Generate Report).
  // This cron only sends a lightweight reminder notification; it does not call AI.
  startWeeklyReportsCron();
  startSessionReminderCron();
  startMorningMentorCron();
  startSubscriptionExpiryCron();
  startSubscriptionRescueCron();
  startFreeTierNudgeCron();
  startWebhookReconciliationCron();
  startCheckoutReconciliationCron();
  startWebhookRetentionCron();
  startPlayAcknowledgementSweepCron();
  startStreakProtectorCron();
  startReflectionReminderCron();
  startMindProgressCron();
  startMissionProgressCron();
  startSupportAutoCloseCron();
  startDataCleanupCron();
  startOcrScreenshotRetentionCron();
  startOcrStalledJobReaperCron();
}

module.exports = { startAllCrons };
