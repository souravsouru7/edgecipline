const dns = require("dns");
const mongoose = require("mongoose");
const { appConfig, maskSecret } = require("./index");

const SLOW_QUERY_PATCHED = Symbol.for("edgecipline.slowQueryPatched");

/**
 * Log Mongoose queries and aggregations slower than `thresholdMs`: operation,
 * collection and duration only — never the filter values (they can hold
 * emails or ids). Wraps Query/Aggregate exec, so it works for every model
 * whenever it was compiled. (Driver command monitoring was tried first: it
 * re-parses every reply and made large reads ~50% slower.)
 *
 * Returns a function that removes the wrapper (used by tests).
 */
function watchSlowQueries(thresholdMs, { m = mongoose } = {}) {
  if (!(thresholdMs > 0)) return () => {};
  const targets = [
    [m.Query.prototype, (q) => ({ command: q.op, collection: q.mongooseCollection?.name || q.model?.collection?.name })],
    [m.Aggregate.prototype, (a) => ({ command: "aggregate", collection: a._model?.collection?.name })],
  ];
  const restore = [];
  for (const [proto, describe] of targets) {
    if (proto[SLOW_QUERY_PATCHED]) continue;
    const original = proto.exec;
    proto.exec = async function timedExec(...args) {
      const startedAt = performance.now();
      let failed = false;
      try {
        return await original.apply(this, args);
      } catch (error) {
        failed = true;
        throw error;
      } finally {
        const durationMs = performance.now() - startedAt;
        if (durationMs >= thresholdMs) {
          const { logger } = require("../utils/logger");
          logger.warn("MONGO_SLOW_QUERY", { ...describe(this), durationMs: Math.round(durationMs), failed });
        }
      }
    };
    proto[SLOW_QUERY_PATCHED] = true;
    restore.push(() => {
      proto.exec = original;
      delete proto[SLOW_QUERY_PATCHED];
    });
  }
  return () => restore.forEach((fn) => fn());
}

const MAX_RETRIES = 5;
const BASE_DELAY_MS = 2000; // 2s → 4s → 8s → 16s → 32s

const connectDB = async () => {
  if (appConfig.mongoDnsServers.length > 0) {
    dns.setServers(appConfig.mongoDnsServers);
    console.log(`Using custom MongoDB DNS servers: ${appConfig.mongoDnsServers.join(", ")}`);
  }

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      console.log(
        `MongoDB connection attempt ${attempt}/${MAX_RETRIES} — URI: ${maskSecret(appConfig.mongoUri, 20, 8)}`
      );

      const conn = await mongoose.connect(appConfig.mongoUri, {
        serverSelectionTimeoutMS: 10000,
        family: 4,
        maxPoolSize: appConfig.mongodb.maxPoolSize,
        minPoolSize: appConfig.mongodb.minPoolSize,
        socketTimeoutMS: 30000,
      });
      watchSlowQueries(appConfig.mongodb.slowQueryMs);

      console.log(`MongoDB Connected: ${conn.connection.host}`);
      return;
    } catch (error) {
      console.error(`MongoDB connection attempt ${attempt} failed: ${error.message}`);

      if (error.message.includes("querySrv")) {
        console.error(
          [
            "MongoDB SRV lookup failed before authentication.",
            "If you are using MongoDB Atlas, either:",
            '1. Set MONGO_DNS_SERVERS=8.8.8.8,1.1.1.1 in backend/.env and retry, or',
            "2. Replace the mongodb+srv:// URI with the standard mongodb:// host list from Atlas.",
          ].join(" ")
        );
      }

      if (attempt === MAX_RETRIES) {
        console.error("MongoDB connection failed after all retries. Exiting.");
        process.exit(1);
      }

      const delay = BASE_DELAY_MS * Math.pow(2, attempt - 1);
      console.log(`Retrying in ${delay / 1000}s…`);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
};

module.exports = connectDB;
module.exports.watchSlowQueries = watchSlowQueries;
