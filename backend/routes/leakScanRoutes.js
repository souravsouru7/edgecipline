const express = require("express");
const router = express.Router();

const { protect } = require("../middleware/authMiddleware");
const { statusRateLimiter, uploadRateLimiter } = require("../middleware/rateLimiter");
const { createMemoryImagesMiddleware } = require("../middleware/upload.middleware");
const { LEAK_SCAN } = require("../config/entitlements");
const { createLeakScan, getLeakScan } = require("../controllers/leakScanController");

// Up to LEAK_SCAN.maxImages vision calls run inside this request, so it gets
// a longer deadline than the 15s API default (the client waits 180s).
const LEAK_SCAN_TIMEOUT_MS = Number(process.env.LEAK_SCAN_REQUEST_TIMEOUT_MS || 150000);
const allowSlowScan = (req, _res, next) => {
  req.timeoutConfig?.extendTimeout?.(LEAK_SCAN_TIMEOUT_MS);
  next();
};

const leakScanImages = createMemoryImagesMiddleware({ fieldName: "images", maxCount: LEAK_SCAN.maxImages });

router.get("/", protect, statusRateLimiter, getLeakScan);
router.post("/", protect, uploadRateLimiter, allowSlowScan, leakScanImages, createLeakScan);

module.exports = router;
