const express = require("express");

const router = express.Router();
const { protect } = require("../middleware/authMiddleware");
const { validateRequest } = require("../middleware/validateRequest");
const { onboardingSchemas } = require("../validation/onboardingSchemas");
const {
  complete,
  firstInsight,
  getState,
  leakScanSeen,
  seedSetup,
  selectMarket,
  selectStyle,
  setProfile,
  skipTrade,
} = require("../controllers/onboardingController");

router.get("/",         protect, getState);
router.post("/market",  protect, validateRequest(onboardingSchemas.selectMarket), selectMarket);
router.post("/profile", protect, validateRequest(onboardingSchemas.profile),    setProfile);
router.post("/leak-scan-seen", protect, validateRequest(onboardingSchemas.leakScanSeen), leakScanSeen);
router.post("/style",   protect, validateRequest(onboardingSchemas.selectStyle),  selectStyle);
router.post("/setup",   protect, validateRequest(onboardingSchemas.seedSetup),    seedSetup);
router.post("/skip-trade", protect, validateRequest(onboardingSchemas.skipTrade), skipTrade);
router.post("/insight", protect, validateRequest(onboardingSchemas.insight),      firstInsight);
router.post("/complete",protect, validateRequest(onboardingSchemas.complete),     complete);

module.exports = router;
