const express = require("express");
const router = express.Router();

const { protect } = require("../middleware/authMiddleware");
const { createRedisRateLimiter } = require("../middleware/rateLimiter");
const { createLink, listLinks, revokeLink, viewShared } = require("../controllers/mentorShareController");

// Public, unauthenticated: keyed by IP (no token user), so link guessing is
// throttled hard. 192-bit tokens make guessing hopeless anyway.
const publicViewLimiter = createRedisRateLimiter({
  scope: "mentor-share-view",
  windowMs: 10 * 60 * 1000,
  maxRequests: 30,
  message: "Too many requests. Please try again in a few minutes.",
});

const ownerWriteLimiter = createRedisRateLimiter({
  scope: "mentor-share-write",
  windowMs: 60 * 1000,
  maxRequests: 10,
  message: "Too many requests. Please slow down.",
});

router.get("/view", publicViewLimiter, viewShared);

router.get("/", protect, listLinks);
router.post("/", protect, ownerWriteLimiter, createLink);
router.delete("/:id", protect, ownerWriteLimiter, revokeLink);

module.exports = router;
