const express = require("express");
const router = express.Router();

const { protect } = require("../middleware/authMiddleware");
const { createRedisRateLimiter } = require("../middleware/rateLimiter");
const { validateObjectId } = require("../middleware/validateObjectId");
const {
  listWeeklyReports,
  getWeeklyReport,
  generateNowOnce,
} = require("../controllers/weeklyReportController");
const { getExecutionReport } = require("../controllers/executionReportController");
const { getReportCard } = require("../controllers/reportCardController");
const { getCoachLetter } = require("../controllers/coachLetterController");
const { generateMonthlyReview, getMonthlyReview } = require("../controllers/monthlyReviewController");
const cacheMiddleware = require("../middleware/cacheMiddleware");

// Redis-backed so the budget is shared across all API processes/replicas.
// The previous express-rate-limit instance used the in-memory default store
// and silently lost counts on restart and never coordinated across workers.
const generateLimiter = createRedisRateLimiter({
  scope: "weekly-generate",
  windowMs: 60 * 1000,
  maxRequests: 5,
  message: "Too many generate attempts. Please slow down.",
});

// Execution report (Phase 3): deterministic, tier-shaped. The cache key holds
// user, trade-data version, tier, path and query (market, period).
router.get(
  "/execution",
  protect,
  cacheMiddleware({ namespace: "reports", scope: "execution", ttlSeconds: 120 }),
  getExecutionReport
);

// Monthly Report Card (Starter and up): deterministic, shareable. Same cache
// pattern as /execution (user, trade-data version, tier, path and query).
router.get(
  "/report-card",
  protect,
  cacheMiddleware({ namespace: "reports", scope: "report-card", ttlSeconds: 120 }),
  getReportCard
);

// Elite Monthly Review (Phase 3). GET reads stored reviews / history; POST
// generates (Elite only; one AI summary per month).
const monthlyGenerateLimiter = createRedisRateLimiter({
  scope: "monthly-generate",
  windowMs: 60 * 1000,
  maxRequests: 5,
  message: "Too many generate attempts. Please slow down.",
});
// AI Monthly Coach Letter (Elite; a saved letter stays readable).
router.get("/coach-letter", protect, getCoachLetter);
router.get("/monthly", protect, getMonthlyReview);
router.post("/monthly", protect, monthlyGenerateLimiter, generateMonthlyReview);

router.get("/weekly", protect, listWeeklyReports);
router.get("/weekly/:id", protect, validateObjectId("id"), getWeeklyReport);
// `protect` runs before the limiter so unauthenticated/forged requests are
// rejected at auth and do not consume the limit budget.
router.post("/weekly/generate-now", protect, generateLimiter, generateNowOnce);

module.exports = router;

