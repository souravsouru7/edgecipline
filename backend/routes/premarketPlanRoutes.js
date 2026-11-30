const express = require("express");
const router = express.Router();

const { protect } = require("../middleware/authMiddleware");
const { getPremarketPlan } = require("../controllers/premarketPlanController");

router.get("/", protect, getPremarketPlan);

module.exports = router;
