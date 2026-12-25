const { logger } = require("../utils/logger");

// The only analytics paths the current app calls. Everything else on the two
// analytics routers is kept for older installed app versions.
const LIVE_PATHS = new Set(["/snapshot", "/ai-coach-feed", "/psychology-timeline", "/discipline"]);

/**
 * Log each successful call to an old analytics endpoint. Once the logs show no
 * LEGACY_ANALYTICS_HIT for 30 days, those endpoints can be deleted.
 */
function logLegacyAnalytics(market) {
  return (req, res, next) => {
    const path = req.path.replace(/\/+$/, "");
    if (!LIVE_PATHS.has(path)) {
      res.on("finish", () => {
        if (res.statusCode >= 400) return;
        logger.info("LEGACY_ANALYTICS_HIT", {
          market,
          path,
          platform: String(req.get("x-client-platform") || "unknown").slice(0, 20),
        });
      });
    }
    next();
  };
}

module.exports = { LIVE_PATHS, logLegacyAnalytics };
