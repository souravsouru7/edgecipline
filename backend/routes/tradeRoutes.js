const express = require("express");
const router = express.Router();

const {
    createTrade,
    createTradesBatch,
    getTradeQuota,
    getTrades,
    getTrade,
    getTradeStatus,
    updateTrade,
    deleteTrade,
    restoreTrade,
} = require("../controllers/tradeController");

const { getForexLossDebrief } = require("../controllers/lossDebriefController");
const { protect } = require("../middleware/authMiddleware");
const { statusRateLimiter } = require("../middleware/rateLimiter");
const { validateRequest } = require("../middleware/validateRequest");
const { idempotency } = require("../middleware/idempotency");
const { tradeSchemas } = require("../validation/schemas");

// Lets the client show the remaining free allowance and open the paywall
// before the user fills in a form that would be rejected on submit.
router.get("/quota", protect, getTradeQuota);

// `idempotency` runs after validation so a malformed body never burns a key,
// and before the controller so a replay never re-enters the quota gate.
router.post("/", protect, validateRequest(tradeSchemas.create), idempotency, createTrade);
router.post("/batch", protect, validateRequest(tradeSchemas.batchCreate), idempotency, createTradesBatch);

router.get("/", protect, validateRequest(tradeSchemas.list), getTrades);

router.get("/status/:id", protect, statusRateLimiter, validateRequest(tradeSchemas.getById), getTradeStatus);

// AI Loss Debrief (Pro and up): two lines on a losing trade.
router.get("/:id/debrief", protect, validateRequest(tradeSchemas.getById), getForexLossDebrief);

router.get("/:id", protect, validateRequest(tradeSchemas.getById), getTrade);

router.put("/:id", protect, validateRequest(tradeSchemas.update), updateTrade);

router.post("/:id/restore", protect, validateRequest(tradeSchemas.getById), restoreTrade);

router.delete("/:id", protect, validateRequest(tradeSchemas.getById), deleteTrade);


module.exports = router;
