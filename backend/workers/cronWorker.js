// Runs every scheduled job in its own process: node workers/cronWorker.js
// The API must then run with ENABLE_EMBEDDED_CRONS=false (see ecosystem.config.js).

const dns = require("dns");
dns.setDefaultResultOrder("ipv4first");

require("dotenv").config();
const { bindFatalHandlers, captureOperationalError, flushSentry, initSentry } = require("../config/sentry");
initSentry({ processName: "cron-worker" });

const cron = require("node-cron");
const mongoose = require("mongoose");
const connectDB = require("../config/db");
const { client, connectRedis } = require("../config/redis");
const { startAllCrons } = require("../jobs");
const { logger } = require("../utils/logger");

let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${signal} received — cron worker shutting down`);
  setTimeout(() => process.exit(1), 15_000).unref();
  for (const task of cron.getTasks().values()) task.stop();
  try {
    await mongoose.connection.close();
    if (client.status === "ready") await client.quit();
    await flushSentry(2000);
  } catch (error) {
    logger.error("Cron worker shutdown error", { error: error.message });
  }
  process.exit(0);
}

async function startCronWorker() {
  bindFatalHandlers({ logger, processName: "cron-worker" });
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  await connectDB();
  await connectRedis();
  startAllCrons();
  logger.info("Cron worker started", { pid: process.pid, tasks: cron.getTasks().size });
  console.log(`Cron worker running (${cron.getTasks().size} schedules).`);
}

if (require.main === module) {
  startCronWorker().catch((error) => {
    captureOperationalError(error, { level: "fatal", subsystem: "cron", tags: { event: "bootstrap_failed" } });
    logger.error("Failed to start cron worker", { error: error.message, stack: error.stack });
    process.exit(1);
  });
}

module.exports = { startCronWorker };
