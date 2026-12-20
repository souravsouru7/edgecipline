"use strict";

const express = require("express");
const router = express.Router();

const { protect } = require("../middleware/authMiddleware");
const { tradeSearchRateLimiter } = require("../middleware/rateLimiter");
const { validateRequest } = require("../middleware/validateRequest");
const { searchSchemas } = require("../validation/schemas");
const { searchTradesHandler } = require("../controllers/searchController");

// GET /api/search/trades?q=&market=Forex|Indian_Market&limit=
router.get("/trades", protect, tradeSearchRateLimiter, validateRequest(searchSchemas.trades), searchTradesHandler);

module.exports = router;
