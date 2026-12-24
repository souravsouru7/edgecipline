const IndianTrade = require("../models/IndianTrade");
const mongoose = require("mongoose");
const { TRADE_CACHE_EVENTS } = require("../utils/cacheUtils");
const ApiError = require("../utils/ApiError");
const asyncHandler = require("../utils/asyncHandler");
const { evaluateSmartNotifications } = require("../services/smartNotificationEvaluator");
const streakService = require("../services/streak.service");
const onboardingService = require("../services/onboardingService");
const { handleStreakEvents } = require("../services/streakNotification.service");
const tradeLifecycleService = require("../services/tradeLifecycle.service");
const tradeQuotaService = require("../services/tradeQuotaService");
const freeTierFunnelService = require("../services/freeTierFunnelService");
const { withQuota } = require("../utils/tradeQuotaResponse");
const { disciplineBounded } = require("../services/disciplineCount.service");
const {
  invalidateTradeCachesBounded,
  recordFunnelBounded,
  runAfterResponse,
  tiltGuardBounded,
  upgradePromptBounded,
} = require("../utils/postCommit");
const { debriefSavedTrades } = require("../services/lossDebriefService");
// Missions and the 30-Day Discipline Programme count Indian trades too.
const { onTradeSaved, onTradeDeleted } = require("../services/missionProgressService");

// Official NSE lot sizes for the major indices, most-specific name first so
// "BANKNIFTY"/"FINNIFTY"/"MIDCPNIFTY" don't get matched by the plain "NIFTY"
// substring check. Individual stock F&O lot sizes vary and change
// periodically, so only these well-known indices are checked -- an unknown
// underlying is left unvalidated rather than guessed at.
const INDIAN_INDEX_LOT_SIZES = [
  ["BANKNIFTY", 15],
  ["FINNIFTY", 25],
  ["MIDCPNIFTY", 50],
  ["NIFTY", 25],
  ["SENSEX", 10],
  ["BANKEX", 15],
];

function expectedLotSizeFor(underlyingOrPair) {
  const normalized = String(underlyingOrPair || "").toUpperCase().replace(/[^A-Z]/g, "");
  for (const [name, size] of INDIAN_INDEX_LOT_SIZES) {
    if (normalized.includes(name)) return size;
  }
  return null;
}

async function updateStreaksForIndianTrade(userId, trade) {
  try {
    const result = await streakService.recordTradeAndRecompute(userId, trade);
    handleStreakEvents(userId, result.events).catch((err) =>
      logger.warn("STREAK_EVENTS_HANDLER_FAILED", { error: err?.message })
    );
  } catch (err) {
    logger.warn("STREAK_UPDATE_FAILED", { userId: String(userId), error: err?.message });
  }
}
const {
  claimOcrJobForConfirmation,
  releaseOcrJobClaim,
  extractConfirmationTrades,
  markOcrJobConfirmed,
} = require("../services/ocrJob.service");
const { normalizeTradeDate, getPeriodStart } = require("../utils/dateUtils");
const { wrapBatchInsertError, requireEntryBasisCustomText,
  applyRiskRewardRules,
  assertOptionContract,
  assertPositiveIfChanged,
  assertTradeLevels, } = require("../utils/tradeValidation");
const { destroyImages } = require("../utils/cloudinaryHelpers");
const { destroyOwnedImages, sanitizeImagePublicIds } = require("../utils/assetOwnership");
const { logger } = require("../utils/logger");
const { pickIndianTradeFields } = require("../utils/tradeFieldAllowlist");
const {
  deriveIndianProfit,
  trustedOcrProfitForTrade,
} = require("../utils/tradeProfit");

function userMatch(userId) {
  const id = userId?.toString?.() || String(userId || "");
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new ApiError(401, "Invalid authenticated user ID", "INVALID_USER_ID");
  }
  return new mongoose.Types.ObjectId(id);
}

const INDIAN_TRADE_LIST_PROJECTION = [
  // Journal rows show setup, checklist score and mistake tag.
  "setup",
  "setupScore",
  "mistakeTag",
  "pair",
  "underlying",
  "type",
  "optionType",
  "quantity",
  "lotSize",
  "entryPrice",
  "exitPrice",
  "profit",
  "strategy",
  "session",
  "entryBasis",
  "entryBasisCustom",
  "createdAt",
  "tradeDate",
  "effectiveTradeDate",
  "instrumentType",
  "segment",
  "tradeType",
  "stockSymbol",
  "sharesQty",
  "exchange",
  "sector",
  "strikePrice",
].join(" ");

// Settings > "Download my trades": row fields plus everything the CSV writes.
const INDIAN_TRADE_EXPORT_PROJECTION = [
  INDIAN_TRADE_LIST_PROJECTION,
  "stopLoss",
  "takeProfit",
  "riskRewardRatio",
  "riskRewardCustom",
  "mood",
  "confidence",
  "emotionalTags",
  "lesson",
  "wouldRetake",
  "tradeQuality",
  "notes",
  "expiryDate",
  "brokerage",
].join(" ");

function parseFiniteNumber(value) {
  if (value == null) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const cleaned = value.replace(/,/g, "").trim();
    if (!cleaned) return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function requirePositiveNumber(value, label) {
  const parsed = parseFiniteNumber(value);
  if (parsed == null || parsed <= 0) {
    throw new ApiError(400, `${label} must be greater than 0`, "VALIDATION_ERROR");
  }
  return parsed;
}

function normalizeOptionalNumber(target, field) {
  const parsed = parseFiniteNumber(target[field]);
  if (parsed == null) {
    delete target[field];
    return null;
  }
  target[field] = parsed;
  return parsed;
}

// Brokerage and STT are charges. Broker statements (and screenshots read
// from them) print them with a minus sign; store the absolute value, the same
// way Forex commission is treated (utils/tradeProfit, metricEngine).
function assertNonNegativeCharges(target) {
  for (const field of ["brokerage", "sttTaxes"]) {
    if (!Object.prototype.hasOwnProperty.call(target, field)) continue;
    const n = parseFiniteNumber(target[field]);
    if (n !== null && n < 0) target[field] = Math.abs(n);
  }
}

/**
 * A quick-logged Indian trade: no strike / expiry / lots / shares / prices
 * required (the trader can add them later from Edit). The symbol is kept as
 * typed in `pair`; option-only fields are dropped unless they were given.
 */
function buildQuickIndianTrade(userId, editablePayload, { accountCreatedAt, typedProfit } = {}) {
  const t = { ...editablePayload };
  const isEquity = String(t.instrumentType || "").toUpperCase() === "EQUITY";
  const symbol = String(t.pair || t.stockSymbol || t.underlying || "").trim().toUpperCase();
  if (!symbol) throw new ApiError(400, "Symbol is required", "VALIDATION_ERROR");
  if (!t.tradeDate) throw new ApiError(400, "Trade date is required", "VALIDATION_ERROR");
  // `profit` isn't an editable field (it is normally derived), so the typed
  // value comes from the request itself.
  const profit = parseFiniteNumber(typedProfit);
  if (profit === null) throw new ApiError(400, "P&L is required", "VALIDATION_ERROR");

  requireEntryBasisCustomText(t.entryBasis, t.entryBasisCustom);
  applyRiskRewardRules(t);
  for (const field of ["entryPrice", "exitPrice", "stopLoss", "takeProfit", "strikePrice", "brokerage", "sttTaxes"]) {
    normalizeOptionalNumber(t, field);
  }
  for (const field of ["quantity", "lotSize", "sharesQty"]) {
    const n = parseFiniteNumber(t[field]);
    if (n === null || n <= 0) delete t[field];
    else t[field] = n;
  }
  if (isEquity || !t.optionType) {
    delete t.optionType;
    delete t.strikePrice;
    delete t.expiryDate;
  }
  const tradeData = {
    ...t,
    pair: symbol,
    ...(isEquity ? { stockSymbol: symbol } : {}),
    type: String(t.type).toUpperCase(),
    instrumentType: isEquity ? "EQUITY" : "OPTION",
    segment: isEquity ? "EQUITY" : "F&O",
    logMode: "quick",
    profit: Math.round(profit * 100) / 100,
    tradeDate: normalizeTradeDate(t.tradeDate, { accountCreatedAt }),
    user: userId,
  };
  tradeData.effectiveTradeDate = tradeData.tradeDate;
  return tradeData;
}

function buildIndianTradeDocument(
  userId,
  payload,
  { accountCreatedAt, extractedTrades = [], tradeIndex = 0 } = {}
) {
  const editablePayload = pickIndianTradeFields(payload);
  const { pair, type, underlying, strikePrice, optionType, tradeDate, instrumentType, stockSymbol, sharesQty } = editablePayload;

  if (!type) {
    throw new ApiError(400, "Type (BUY/SELL) is required", "VALIDATION_ERROR");
  }
  const validTypes = ["BUY", "SELL"];
  if (!validTypes.includes(type.toUpperCase())) {
    throw new ApiError(400, "Type must be BUY or SELL", "VALIDATION_ERROR");
  }

  // "Followed my plan: yes" counts as a plan-based entry when none was given.
  if (editablePayload.followedPlan === "yes" && !editablePayload.entryBasis) editablePayload.entryBasis = "Plan";

  // Quick log (+ sheet): symbol, side, date and a typed P&L are enough.
  if (editablePayload.logMode === "quick" && !extractedTrades.length) {
    return buildQuickIndianTrade(userId, editablePayload, { accountCreatedAt, typedProfit: payload.profit });
  }

  const isEquity = (instrumentType || "").toUpperCase() === "EQUITY";

  let ot = (optionType || "CE").toUpperCase();
  if (!isEquity) {
    const validOptionTypes = ["CE", "PE"];
    if (!validOptionTypes.includes(ot)) {
      throw new ApiError(400, "Option type must be CE or PE", "VALIDATION_ERROR");
    }
    // Previously only enforced when the symbol had to be *built* from
    // underlying+strike (i.e. only when pair was absent) -- a pair given
    // directly (e.g. "NIFTY 24AUG 22500 CE") bypassed both checks entirely
    // even though every real option position has a strike and an expiry.
    if (strikePrice == null || !(Number(strikePrice) > 0)) {
      throw new ApiError(400, "Strike price is required for option trades", "VALIDATION_ERROR");
    }
    if (!editablePayload.expiryDate) {
      throw new ApiError(400, "Expiry date is required for option trades", "VALIDATION_ERROR");
    }
  }

  if (isEquity) {
    if (!stockSymbol && !pair) {
      throw new ApiError(400, "Stock symbol is required for equity trades", "VALIDATION_ERROR");
    }
    const normalizedSharesQty = parseFiniteNumber(sharesQty);
    if (normalizedSharesQty == null || normalizedSharesQty <= 0) {
      throw new ApiError(400, "Shares quantity is required for equity trades", "VALIDATION_ERROR");
    }
    editablePayload.sharesQty = normalizedSharesQty;
  }

  let symbol = pair;
  if (!isEquity) {
    if (!symbol && underlying && strikePrice != null) {
      symbol = `${String(underlying).trim()} ${strikePrice} ${ot}`;
    }
    if (!symbol) {
      throw new ApiError(400, "Symbol is required (provide pair or underlying + strike + optionType)", "VALIDATION_ERROR");
    }
  } else {
    symbol = pair || String(stockSymbol).trim().toUpperCase();
  }

  if (!tradeDate) {
    throw new ApiError(400, "Trade date is required", "VALIDATION_ERROR");
  }

  requireEntryBasisCustomText(editablePayload.entryBasis, editablePayload.entryBasisCustom);
  applyRiskRewardRules(editablePayload);

  const tradeData = {
    ...editablePayload,
    pair: symbol,
    type: type.toUpperCase(),
    tradeDate: normalizeTradeDate(tradeDate, { accountCreatedAt }),
    user: userId,
  };
  tradeData.effectiveTradeDate = tradeData.tradeDate;

  const trustedOcrProfit = trustedOcrProfitForTrade({
    ...payload,
    pair: symbol,
    optionType: ot,
    strikePrice: editablePayload.strikePrice ?? strikePrice,
    underlying: editablePayload.underlying ?? underlying,
  }, extractedTrades, tradeIndex);

  if (!isEquity) {
    tradeData.optionType = ot;
    tradeData.instrumentType = "OPTION";
    tradeData.segment = "F&O";
    if (trustedOcrProfit !== null) {
      const quantity = parseFiniteNumber(tradeData.quantity);
      const lotSize = parseFiniteNumber(tradeData.lotSize);
      if (quantity !== null && quantity < 0) {
        throw new ApiError(400, "Quantity cannot be negative", "VALIDATION_ERROR");
      }
      if (lotSize !== null && lotSize <= 0) {
        throw new ApiError(400, "Lot size must be greater than 0", "VALIDATION_ERROR");
      }
      if (quantity === null) delete tradeData.quantity;
      else tradeData.quantity = quantity;
      if (lotSize === null) delete tradeData.lotSize;
      else tradeData.lotSize = lotSize;
    } else {
      tradeData.quantity = requirePositiveNumber(tradeData.quantity, "Quantity");
      tradeData.lotSize = requirePositiveNumber(tradeData.lotSize, "Lot size");
    }

    // "Quantity" is number of lots, not shares (units = quantity * lotSize
    // in deriveIndianProfit) -- there's no reason lot count would need to be
    // a multiple of lot size. The real compatibility check is whether the
    // submitted lot size matches the underlying's real, official lot size.
    const expectedLotSize = expectedLotSizeFor(underlying || symbol);
    if (expectedLotSize != null) {
      const submittedLotSize = parseFiniteNumber(tradeData.lotSize);
      if (submittedLotSize != null && submittedLotSize !== expectedLotSize) {
        throw new ApiError(
          400,
          `Lot size looks wrong for this underlying: expected ${expectedLotSize}, got ${submittedLotSize}`,
          "VALIDATION_ERROR"
        );
      }
    }
  } else {
    tradeData.instrumentType = "EQUITY";
    tradeData.segment = "EQUITY";
    tradeData.tradeType = "INTRADAY";
    tradeData.sharesQty = requirePositiveNumber(tradeData.sharesQty, "Shares quantity");
    // Option-only fields don't apply to an equity trade -- clear them so an
    // equity trade never ends up carrying CE/PE/strike/expiry data.
    delete tradeData.optionType;
    delete tradeData.strikePrice;
    delete tradeData.expiryDate;
  }

  // entryPrice/exitPrice are only mandatory when we have to *derive* the P&L
  // from them. Many closed Indian positions (Avg = 0.00 on the broker
  // screenshot) legitimately have no per-unit entry/exit price — only an
  // aggregate P&L — so when the caller already submits a trusted profit
  // value, don't force a fabricated price into these fields just to pass
  // validation.
  normalizeOptionalNumber(tradeData, "entryPrice");
  normalizeOptionalNumber(tradeData, "exitPrice");
  normalizeOptionalNumber(tradeData, "brokerage");
  normalizeOptionalNumber(tradeData, "sttTaxes");
  normalizeOptionalNumber(tradeData, "stopLoss");
  normalizeOptionalNumber(tradeData, "takeProfit");
  normalizeOptionalNumber(tradeData, "strikePrice");
  assertNonNegativeCharges(tradeData);
  assertTradeLevels(tradeData);
  assertOptionContract(tradeData);

  const submittedProfit = parseFiniteNumber(tradeData.profit);
  if (trustedOcrProfit !== null) {
    tradeData.profit = trustedOcrProfit;
  } else if (submittedProfit !== null) {
    tradeData.profit = submittedProfit;
  } else {
    tradeData.entryPrice = requirePositiveNumber(tradeData.entryPrice, "Entry price");
    tradeData.exitPrice = requirePositiveNumber(tradeData.exitPrice, "Exit price");
    const derivedProfit = deriveIndianProfit(tradeData);
    if (derivedProfit !== null) {
      tradeData.profit = derivedProfit;
    }
  }

  if (parseFiniteNumber(tradeData.profit) === null) {
    throw new ApiError(400, "P&L is required", "VALIDATION_ERROR");
  }

  return tradeData;
}

exports.getTradeQuota = asyncHandler(async (req, res) => {
  const quota = await tradeQuotaService.getQuota({
    user: req.user,
    market: tradeQuotaService.INDIAN,
  });
  // Lazy T0 stamp for accounts exhausted before the funnel shipped.
  await freeTierFunnelService.backfillExhaustedState({
    user: req.user,
    market: tradeQuotaService.INDIAN,
    quota,
  });
  res.json({ quota });
});

exports.createTrade = asyncHandler(async (req, res) => {
  // Gate before claiming the OCR job: a rejection after the claim would move
  // the job to CONFIRMED with no trade to show for it, stranding the upload.
  await tradeQuotaService.assertCanCreateTrades({
    user: req.user,
    market: tradeQuotaService.INDIAN,
    count: 1,
  });

  const ocrJobId = req.body?.ocrJobId || null;
  let extractedTrades = [];
  if (ocrJobId) {
    const claimedJob = await claimOcrJobForConfirmation(req.user._id, ocrJobId, "Indian_Market");
    extractedTrades = extractConfirmationTrades(claimedJob);
  }
  const tradeData = buildIndianTradeDocument(req.user._id, req.body, {
    accountCreatedAt: req.user.createdAt,
    extractedTrades,
  });
  if (ocrJobId) tradeData.ocrJobId = String(ocrJobId);
  if (Array.isArray(tradeData.tradeImages)) {
    // Only images this user uploaded may carry a publicId (Task 5).
    tradeData.tradeImages = await sanitizeImagePublicIds(req.user._id, tradeData.tradeImages);
  }
  let trade;
  try {
    trade = await IndianTrade.create(tradeData);
  } catch (err) {
    if (ocrJobId) await releaseOcrJobClaim(req.user._id, ocrJobId);
    throw err;
  }
  // Atomic free-tier enforcement: a save that raced past the pre-check is
  // undone before the OCR job is confirmed against it.
  const slotOutcome = await tradeQuotaService.enforceFreeTradeSlots({
    user: req.user,
    market: tradeQuotaService.INDIAN,
    trades: [trade],
  });
  if (!slotOutcome.ok) {
    await tradeQuotaService.rollbackFreeTradeInsert({ user: req.user, market: tradeQuotaService.INDIAN, tradeIds: [trade._id] });
    if (ocrJobId) await releaseOcrJobClaim(req.user._id, ocrJobId);
    throw slotOutcome.error;
  }

  if (ocrJobId) {
    await markOcrJobConfirmed(req.user._id, ocrJobId, {
      tradeId: trade._id,
      collection: "indian",
    });
  }
  await invalidateTradeCachesBounded({
    userId: req.user._id,
    event: ocrJobId ? TRADE_CACHE_EVENTS.OCR_SAVE : TRADE_CACHE_EVENTS.CREATE,
    market: "Indian_Market",
    tradeId: trade._id,
    source: ocrJobId ? "ocr_confirm" : "manual_create",
  });
  // Side effects of the save — not in the response, so they never hold it.
  runAfterResponse("SMART_NOTIFICATION_EVALUATION_FAILED", () => evaluateSmartNotifications({
    userId: req.user._id,
    trade,
    marketType: "Indian_Market",
    collection: "indian",
  }));
  runAfterResponse("STREAK_UPDATE_FAILED", () => updateStreaksForIndianTrade(req.user._id, trade));
  runAfterResponse("MISSION_PROGRESS_TRADE_SAVE_FAILED", () => onTradeSaved(req.user._id, trade, { market: "Indian_Market" }));
  runAfterResponse("ONBOARDING_MARK_FAILED", () =>
    onboardingService.markTradeLogged({ userId: req.user._id, fromScreenshot: Boolean(ocrJobId) })
  );

  // Post-insert allowance snapshot for the client, and the funnel's T0 stamp
  // when this was the last free Indian trade.
  const funnel = await recordFunnelBounded({
    user: req.user,
    market: tradeQuotaService.INDIAN,
  });
  const saved = trade ? [trade] : [];
  const [upgradePrompt, tiltGuard, discipline] = await Promise.all([
    upgradePromptBounded({ user: req.user, market: "Indian_Market", trades: saved }),
    tiltGuardBounded({ user: req.user, market: "Indian_Market", trades: saved }),
    disciplineBounded({ user: req.user, trade }),
  ]);
  res.status(201).json(withQuota(trade, funnel, upgradePrompt, tiltGuard, discipline));
  // AI Loss Debrief (Pro and up) — after the response, never slows the save.
  runAfterResponse("LOSS_DEBRIEF_FAILED", () => debriefSavedTrades({ user: req.user, market: "Indian_Market", trades: saved }));
});

exports.createTradesBatch = asyncHandler(async (req, res) => {
  const trades = Array.isArray(req.body?.trades) ? req.body.trades : [];
  if (trades.length === 0) {
    throw new ApiError(400, "At least one trade is required", "VALIDATION_ERROR");
  }
  if (trades.length > 100) {
    throw new ApiError(400, "Batch trade import cannot exceed 100 trades", "VALIDATION_ERROR");
  }

  // All-or-nothing against the allowance, and again before the OCR claim.
  // Truncating a 5-trade screenshot import to the 1 remaining slot would look
  // like silent data loss to the user.
  await tradeQuotaService.assertCanCreateTrades({
    user: req.user,
    market: tradeQuotaService.INDIAN,
    count: trades.length,
  });

  const ocrJobId = req.body?.ocrJobId || trades.find((trade) => trade?.ocrJobId)?.ocrJobId || null;
  let extractedTrades = [];
  if (ocrJobId) {
    // Claim the job (COMPLETED -> CONFIRMED) before creating any trades, so
    // a second concurrent confirm of the same screenshot is rejected here
    // instead of both requests inserting their own batch of trades.
    const claimedJob = await claimOcrJobForConfirmation(req.user._id, ocrJobId, "Indian_Market", trades.length);
    extractedTrades = extractConfirmationTrades(claimedJob);
  }
  const docs = trades.map((trade, tradeIndex) => {
    const doc = buildIndianTradeDocument(req.user._id, trade, {
      accountCreatedAt: req.user.createdAt,
      extractedTrades,
      tradeIndex,
    });
    if (ocrJobId) doc.ocrJobId = String(ocrJobId);
    return doc;
  });
  for (const doc of docs) {
    if (Array.isArray(doc.tradeImages)) {
      doc.tradeImages = await sanitizeImagePublicIds(req.user._id, doc.tradeImages);
    }
  }

  // Atomic: insertMany + markOcrJobConfirmed in one transaction. If the OCR
  // confirm fails the trades roll back, preventing a half-written batch with
  // an un-confirmed job. Cache invalidation and notification dispatch run
  // AFTER commit since they touch external systems (Redis, queues).
  // Standalone MongoDB (local dev) does not support transactions — falls back
  // to direct inserts when the session rejects the transaction start.
  let createdTrades;
  // Allowance snapshot + free-tier T0 stamp. Inside the transaction the count
  // sees the rows just inserted and the User stamp rolls back with them; on
  // the standalone fallback it runs right after the insert instead.
  let funnel = null;
  const session = await mongoose.startSession();
  try {
    try {
      await session.withTransaction(async () => {
        createdTrades = await IndianTrade.insertMany(docs, { ordered: true, session });
        if (ocrJobId && createdTrades[0]) {
          await markOcrJobConfirmed(req.user._id, ocrJobId, {
            tradeId: createdTrades[0]._id,
            collection: "indian",
            session,
          });
        }
        funnel = await freeTierFunnelService.recordTradesCreated({
          user: req.user,
          market: tradeQuotaService.INDIAN,
          session,
        });
      });
    } catch (txErr) {
      const isStandaloneError =
        txErr?.codeName === "IllegalOperation" ||
        String(txErr?.message || "").includes("Transaction numbers are only allowed") ||
        String(txErr?.message || "").includes("replica set");
      if (!isStandaloneError) throw txErr;
      // Fallback: non-transactional path for standalone MongoDB
      createdTrades = await IndianTrade.insertMany(docs, { ordered: true });
      if (ocrJobId && createdTrades[0]) {
        await markOcrJobConfirmed(req.user._id, ocrJobId, {
          tradeId: createdTrades[0]._id,
          collection: "indian",
        });
      }
      funnel = await freeTierFunnelService.recordTradesCreated({
        user: req.user,
        market: tradeQuotaService.INDIAN,
      });
    }
  } catch (err) {
    // Trade creation failed after the claim above succeeded -- release it
    // back to COMPLETED so the user can retry instead of it being stuck
    // "confirmed" with no trades behind it.
    if (ocrJobId) await releaseOcrJobClaim(req.user._id, ocrJobId);
    // No-op for a transaction-abort error (nothing partially committed);
    // turns a genuine standalone-fallback partial insertMany failure into a
    // clear, actionable error instead of a generic 500.
    throw wrapBatchInsertError(err, docs.length);
  } finally {
    await session.endSession();
  }

  // Atomic free-tier enforcement, all-or-nothing like the pre-check.
  const batchSlotOutcome = await tradeQuotaService.enforceFreeTradeSlots({
    user: req.user,
    market: tradeQuotaService.INDIAN,
    trades: createdTrades,
  });
  if (!batchSlotOutcome.ok) {
    await tradeQuotaService.rollbackFreeTradeInsert({
      user: req.user,
      market: tradeQuotaService.INDIAN,
      tradeIds: createdTrades.map((t) => t._id),
    });
    if (ocrJobId) await releaseOcrJobClaim(req.user._id, ocrJobId);
    throw batchSlotOutcome.error;
  }

  await invalidateTradeCachesBounded({
    userId: req.user._id,
    event: ocrJobId ? TRADE_CACHE_EVENTS.OCR_SAVE : TRADE_CACHE_EVENTS.BULK_IMPORT,
    market: "Indian_Market",
    tradeId: createdTrades[0]?._id || null,
    count: createdTrades.length,
    source: ocrJobId ? "ocr_batch_confirm" : "batch_create",
  });

  const representativeTrade = createdTrades[createdTrades.length - 1];
  if (representativeTrade) {
    runAfterResponse("SMART_NOTIFICATION_EVALUATION_FAILED", () => evaluateSmartNotifications({
      userId: req.user._id,
      trade: representativeTrade,
      marketType: "Indian_Market",
      collection: "indian",
    }));
  }
  runAfterResponse("ONBOARDING_MARK_FAILED", () =>
    onboardingService.markTradeLogged({ userId: req.user._id, fromScreenshot: Boolean(ocrJobId) })
  );
  const userId = req.user._id;
  runAfterResponse("STREAK_BULK_UPDATE_FAILED", async () => {
    for (const t of createdTrades) {
      try { await streakService.recordTradeEvent(userId, t); } catch (e) {
        logger.warn("STREAK_BULK_RECORD_FAILED", { error: e?.message });
      }
    }
    try {
      const recompute = await streakService.recomputeStreaks(userId);
      handleStreakEvents(userId, recompute.events).catch(() => {});
    } catch (e) {
      logger.warn("STREAK_BULK_RECOMPUTE_FAILED", { error: e?.message });
    }
  });
  runAfterResponse("MISSION_PROGRESS_BULK_SAVE_FAILED", async () => {
    for (const t of createdTrades) {
      try { await onTradeSaved(userId, t, { market: "Indian_Market" }); } catch (e) {
        logger.warn("MISSION_PROGRESS_BULK_RECORD_FAILED", { error: e?.message });
      }
    }
  });

  const [upgradePrompt, tiltGuard] = await Promise.all([
    upgradePromptBounded({ user: req.user, market: "Indian_Market", trades: createdTrades || [] }),
    tiltGuardBounded({ user: req.user, market: "Indian_Market", trades: createdTrades || [] }),
  ]);
  res.status(201).json(withQuota({
    success: true,
    count: createdTrades.length,
    trades: createdTrades,
  }, funnel, upgradePrompt, tiltGuard));
  runAfterResponse("LOSS_DEBRIEF_FAILED", () => debriefSavedTrades({ user: req.user, market: "Indian_Market", trades: createdTrades || [] }));
});

// Same maths as tradeRepository.summarizeForexTradesByUser and the client's
// calculatePerformanceMetrics (win = profit > 0, loss < 0), split the way the
// trade log's header is: one block for equity, one for options. The
// equity/option decision mirrors the page's isEquityTrade() — instrumentType
// when present, otherwise option markers (CE/PE, a strike, CE|PE|CALL|PUT|FUT
// in the symbol) mean option — so the server's box matches what the rows
// underneath it would have summed to.
const EQUITY_CLASSIFIER = {
  $cond: [
    { $eq: ["$instrumentType", "EQUITY"] },
    "EQUITY",
    {
      $cond: [
        { $eq: ["$instrumentType", "OPTION"] },
        "OPTION",
        {
          $cond: [
            {
              $or: [
                { $in: [{ $toUpper: { $ifNull: ["$optionType", ""] } }, ["CE", "PE"]] },
                { $ne: [{ $ifNull: ["$strikePrice", null] }, null] },
                {
                  $regexMatch: {
                    input: { $toUpper: { $ifNull: ["$pair", ""] } },
                    regex: "\\b(CE|PE|CALL|PUT|FUT)\\b",
                  },
                },
              ],
            },
            "OPTION",
            "EQUITY",
          ],
        },
      ],
    },
  ],
};

function finishSummary(row) {
  const totalTrades = row?.totalTrades ?? 0;
  const wins = row?.wins ?? 0;
  return {
    totalTrades,
    wins,
    losses: row?.losses ?? 0,
    grossPnL: Math.round((row?.grossPnL ?? 0) * 100) / 100,
    winRate: totalTrades ? Math.round((wins / totalTrades) * 1000) / 10 : 0,
  };
}

async function summarizeIndianTrades(match) {
  const rows = await IndianTrade.aggregate([
    { $match: match },
    {
      $group: {
        _id: EQUITY_CLASSIFIER,
        totalTrades: { $sum: 1 },
        grossPnL: { $sum: { $ifNull: ["$profit", 0] } },
        wins: { $sum: { $cond: [{ $gt: [{ $ifNull: ["$profit", 0] }, 0] }, 1, 0] } },
        losses: { $sum: { $cond: [{ $lt: [{ $ifNull: ["$profit", 0] }, 0] }, 1, 0] } },
      },
    },
  ]);
  const byType = Object.fromEntries(rows.map((r) => [r._id, r]));
  return {
    EQUITY: finishSummary(byType.EQUITY),
    OPTION: finishSummary(byType.OPTION),
  };
}

// Cursor pagination on (effectiveTradeDate DESC, _id DESC).
//
// Client passes ?cursor=<ISO-date>&cursorId=<ObjectId> from the previous
// page's last row. Server returns the page + a {nextCursor, nextCursorId}
// pair if more rows exist. Cost is O(limit) regardless of depth — old
// $skip(page*limit) was O(page*limit) and unusable beyond page ~100.
//
// Backward compat: if neither cursor is provided, the old ?page=N&limit=L
// API is still honoured for page 1 only (page>1 returns first page; clients
// must migrate to cursor for deep paging).
exports.getTrades = asyncHandler(async (req, res) => {
  const period = String(req.query.period || "all").toLowerCase();
  const query = { user: userMatch(req.user._id), deletedAt: null };
  const periodStart = getPeriodStart(period);
  const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));

  if (periodStart) {
    query.effectiveTradeDate = { $gte: periodStart };
  }

  // Cursor: { date: ISO string, id: ObjectId hex } from previous page tail.
  const cursorDate = req.query.cursor ? new Date(req.query.cursor) : null;
  const cursorId = req.query.cursorId && mongoose.Types.ObjectId.isValid(req.query.cursorId)
    ? new mongoose.Types.ObjectId(req.query.cursorId)
    : null;

  // Cursor predicate: strictly past the previous tail on the same sort.
  if (cursorDate && cursorId) {
    query.$or = [
      { effectiveTradeDate: { $lt: cursorDate } },
      { effectiveTradeDate: cursorDate, _id: { $lt: cursorId } },
    ];
  }

  const clientWantsCursor = req.query.cursor !== undefined || req.query.cursorId !== undefined;
  const isFirstPage = !(cursorDate && cursorId);

  // Whole-period totals for the header boxes. The client used to sum the
  // rows it had loaded, so past one page its numbers drifted from the
  // dashboard's. Only the first page pays for the aggregate; the cursor
  // predicate is left out so it covers every trade in the period.
  const summaryQuery = { user: query.user, deletedAt: null };
  if (query.effectiveTradeDate) summaryQuery.effectiveTradeDate = query.effectiveTradeDate;
  const summaryPromise = clientWantsCursor && isFirstPage
    ? summarizeIndianTrades(summaryQuery)
    : Promise.resolve(null);

  const [rows, summary] = await Promise.all([
    IndianTrade.find(query)
      .sort({ effectiveTradeDate: -1, _id: -1 })
      .limit(limit + 1)
      .select(req.query.export === "1" ? INDIAN_TRADE_EXPORT_PROJECTION : INDIAN_TRADE_LIST_PROJECTION)
      .lean(),
    summaryPromise,
  ]);
  const hasMore = rows.length > limit;
  const trades = hasMore ? rows.slice(0, limit) : rows;

  // Backward compat: legacy clients omit ?cursor — return the bare array,
  // matching the previous response shape exactly.
  if (!clientWantsCursor) {
    return res.json(trades);
  }

  const tail = trades[trades.length - 1];
  res.json({
    trades,
    nextCursor:    hasMore && tail ? (tail.effectiveTradeDate || tail.tradeDate || tail.createdAt) : null,
    nextCursorId:  hasMore && tail ? tail._id : null,
    hasMore,
    ...(summary ? { summary } : {}),
  });
});

exports.getTrade = asyncHandler(async (req, res) => {
  const trade = await IndianTrade.findOne({
    _id: req.params.id,
    user: req.user._id,
    deletedAt: null
  });

  if (!trade) {
    throw new ApiError(404, "Trade not found or unauthorized", "NOT_FOUND");
  }

  res.json(trade);
});

exports.updateTrade = asyncHandler(async (req, res) => {
  const { type, tradeDate } = req.body;

  const validTypes = ["BUY", "SELL"];
  if (type && !validTypes.includes(type.toUpperCase())) {
    throw new ApiError(400, "Type must be BUY or SELL", "VALIDATION_ERROR");
  }

  const update = pickIndianTradeFields(req.body);
  delete update.tradeDate;
  if (tradeDate != null && String(tradeDate).trim() !== "") {
    update.tradeDate = normalizeTradeDate(tradeDate, { accountCreatedAt: req.user.createdAt });
    update.effectiveTradeDate = update.tradeDate;
  }
  if (type) {
    update.type = type.toUpperCase();
  }
  if (Object.keys(update).length === 0) {
    throw new ApiError(400, "No editable trade fields provided", "VALIDATION_ERROR");
  }

  const profitBasisFields = [
    "profit", "type", "entryPrice", "exitPrice", "instrumentType",
    "sharesQty", "quantity", "lotSize", "brokerage", "sttTaxes",
  ];
  const shouldDeriveProfit = profitBasisFields.some((field) =>
    Object.prototype.hasOwnProperty.call(req.body, field)
  );

  const touchesEntryBasis = update.entryBasis !== undefined || update.entryBasisCustom !== undefined;
  const touchesRules = [
    "riskRewardRatio", "riskRewardCustom", "stopLoss", "takeProfit", "entryPrice", "exitPrice",
    "strikePrice", "expiryDate", "tradeDate", "type", "brokerage", "sttTaxes", "quantity", "sharesQty",
  ].some((field) => Object.prototype.hasOwnProperty.call(update, field));
  let existing = null;
  if (shouldDeriveProfit || Array.isArray(update.tradeImages) || touchesEntryBasis || touchesRules) {
    existing = await IndianTrade.findOne({
      _id: req.params.id,
      user: req.user._id,
      deletedAt: null,
    })
      .select(
        "type entryPrice exitPrice instrumentType sharesQty quantity lotSize " +
        "brokerage sttTaxes tradeImages entryBasis entryBasisCustom profit " +
        "riskRewardRatio riskRewardCustom stopLoss takeProfit strikePrice expiryDate tradeDate"
      )
      .lean();
  }

  // Only fields whose value changed are held to the rules, so older app
  // builds that resend the whole form can still edit legacy trades.
  if (touchesRules && existing) {
    applyRiskRewardRules(update, existing);
    assertPositiveIfChanged(update, existing, [
      ["entryPrice", "Entry price"], ["exitPrice", "Exit price"], ["quantity", "Quantity"], ["sharesQty", "Shares quantity"],
    ]);
    assertNonNegativeCharges(update);
    assertTradeLevels(update, existing);
    assertOptionContract(update, existing);
  }

  if (touchesEntryBasis) {
    requireEntryBasisCustomText(
      update.entryBasis !== undefined ? update.entryBasis : existing?.entryBasis,
      update.entryBasisCustom !== undefined ? update.entryBasisCustom : existing?.entryBasisCustom
    );
  }

  if (shouldDeriveProfit) {
    const candidate = { ...(existing || {}), ...update };
    const submittedProfit = parseFiniteNumber(update.profit);
    if (submittedProfit !== null) {
      // A trusted P&L was submitted directly — don't force entry/exit price
      // validation for closed positions that never showed a per-unit price.
      update.profit = submittedProfit;
    } else if (
      existing && existing.profit != null &&
      !(Number(candidate.entryPrice) > 0) && !(Number(candidate.exitPrice) > 0)
    ) {
      // A P&L-only position (broker screenshot with no per-unit prices) that
      // still has no prices: keep its recorded P&L instead of demanding
      // made-up entry/exit prices just to save a note or a tag.
    } else {
      const isEquity = String(candidate.instrumentType || "").toUpperCase() === "EQUITY";
      if (isEquity) {
        candidate.sharesQty = requirePositiveNumber(candidate.sharesQty, "Shares quantity");
      } else {
        candidate.quantity = requirePositiveNumber(candidate.quantity, "Quantity");
        candidate.lotSize = requirePositiveNumber(candidate.lotSize, "Lot size");
      }
      candidate.entryPrice = requirePositiveNumber(candidate.entryPrice, "Entry price");
      candidate.exitPrice = requirePositiveNumber(candidate.exitPrice, "Exit price");
      const derivedProfit = deriveIndianProfit(candidate);
      if (derivedProfit === null) {
        throw new ApiError(400, "P&L is required", "VALIDATION_ERROR");
      }
      update.profit = derivedProfit;
    }
  }

  // Diff tradeImages to identify removed Cloudinary assets for cleanup.
  let removedImages = [];
  if (Array.isArray(update.tradeImages)) {
    update.tradeImages = await sanitizeImagePublicIds(req.user._id, update.tradeImages, {
      keepPublicIds: (existing?.tradeImages || []).map((img) => img?.publicId),
    });
    if (existing?.tradeImages?.length) {
      const keepIds = new Set(
        update.tradeImages
          .map(img => img?.publicId)
          .filter(Boolean)
      );
      removedImages = existing.tradeImages.filter(img => img.publicId && !keepIds.has(img.publicId));
    }
  }

  const trade = await IndianTrade.findOneAndUpdate(
    { _id: req.params.id, user: req.user._id, deletedAt: null },
    update,
    {
      returnDocument: "after",
      runValidators: true,
    }
  );

  if (!trade) {
    throw new ApiError(404, "Trade not found or unauthorized", "NOT_FOUND");
  }

  if (removedImages.length > 0) {
    destroyOwnedImages(req.user._id, removedImages.map((img) => img.publicId), destroyImages).catch(err => {
      logger.warn("Indian trade evidence cleanup failed", {
        tradeId: req.params.id,
        error: err.message,
      });
    });
  }

  await invalidateTradeCachesBounded({
    userId: req.user._id,
    event: TRADE_CACHE_EVENTS.EDIT,
    market: "Indian_Market",
    tradeId: req.params.id,
    source: "manual_edit",
  });
  runAfterResponse("SMART_NOTIFICATION_EVALUATION_FAILED", () => evaluateSmartNotifications({
    userId: req.user._id,
    trade,
    marketType: "Indian_Market",
    collection: "indian",
  }));
  runAfterResponse("STREAK_UPDATE_FAILED", () => updateStreaksForIndianTrade(req.user._id, trade));
  runAfterResponse("MISSION_PROGRESS_TRADE_UPDATE_FAILED", () => onTradeSaved(req.user._id, trade, { market: "Indian_Market" }));

  res.json(trade);
});

exports.deleteTrade = asyncHandler(async (req, res) => {
  const trade = await tradeLifecycleService.softDeleteTrade(IndianTrade, {
    tradeId: req.params.id,
    userId: req.user._id,
    deletedBy: req.user._id,
    deleteReason: req.body?.deleteReason || "",
    deletedSource: "user",
    options: { lean: true },
  });

  if (!trade) {
    throw new ApiError(404, "Trade not found or unauthorized", "NOT_FOUND");
  }

  await invalidateTradeCachesBounded({
    userId: req.user._id,
    event: TRADE_CACHE_EVENTS.DELETE,
    market: "Indian_Market",
    tradeId: req.params.id,
    source: "manual_delete",
  });
  onTradeDeleted(req.user._id, trade).catch(err =>
    logger.warn("MISSION_PROGRESS_TRADE_DELETE_FAILED", { error: err?.message })
  );

  res.json({ message: "Trade deleted", tradeId: trade._id, deletedAt: trade.deletedAt });
});

exports.restoreTrade = asyncHandler(async (req, res) => {
  const trade = await tradeLifecycleService.restoreTrade(IndianTrade, {
    tradeId: req.params.id,
    userId: req.user._id,
    options: { lean: true },
  });

  if (!trade) {
    throw new ApiError(404, "Deleted trade not found or unauthorized", "NOT_FOUND");
  }

  await invalidateTradeCachesBounded({
    userId: req.user._id,
    event: TRADE_CACHE_EVENTS.RESTORE,
    market: "Indian_Market",
    tradeId: req.params.id,
    source: "manual_restore",
  });

  res.json({ message: "Trade restored", tradeId: trade._id });
});

// Exposed for unit tests only.
exports._test = { buildIndianTradeDocument, buildQuickIndianTrade };
