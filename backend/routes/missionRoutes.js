const express = require("express");
const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const {
  getTemplates,
  getActiveMissions,
  getMissionHistory,
  getMission,
  getMissionStats,
  acceptMission,
  archiveMission,
  getRecommendations,
  getBehaviorProfile,
  createCustomMission,
} = require("../controllers/missionController");
const { createRedisRateLimiter } = require("../middleware/rateLimiter");

const customMissionLimiter = createRedisRateLimiter({
  scope: "mission-custom",
  windowMs: 60 * 1000,
  maxRequests: 10,
  message: "Too many custom mission requests. Please slow down.",
});

// Templates (browsable by user)
router.get("/templates", protect, getTemplates);

// Active missions + stats
router.get("/", protect, getActiveMissions);
router.get("/stats", protect, getMissionStats);
router.get("/history", protect, getMissionHistory);
router.get("/profile", protect, getBehaviorProfile);

// AI Recommendations
router.post("/recommend", protect, getRecommendations);

// Elite custom missions (before /:id)
router.post("/custom", protect, customMissionLimiter, createCustomMission);

// Single mission
router.get("/:id", protect, getMission);

// Lifecycle
router.post("/:id/accept", protect, acceptMission);
router.post("/:id/archive", protect, archiveMission);

module.exports = router;
