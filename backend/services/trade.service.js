const ApiError = require("../utils/ApiError");
const { buildCacheKey, getCache, rememberCache } = require("../utils/cache");
const { TRADE_CACHE_EVENTS, getTradeCacheVersion } = require("../utils/cacheUtils");
const Trade = require("../models/Trade");
const tradeRepository = require("../repositories/trade.repository");
const { evaluateSmartNotifications } = require("./smartNotificationEvaluator");
const { onTradeSaved, onTradeDeleted, onTradeUpdated } = require("./missionProgressService");
const streakService = require("./streak.service");
const onboardingService = require("./onboardingService");
const { handleStreakEvents } = require("./streakNotification.service");
const tradeLifecycleService = require("./tradeLifecycle.service");
const { normalizeTradeDate, getPeriodStart } = require("../utils/dateUtils");
const { wrapBatchInsertError, requireEntryBasisCustomText,
  applyRiskRewardRules,
  assertTradeLevels,
  assertPositiveIfChanged, } = require("../utils/tradeValidation");
const {
  claimOcrJobForConfirmation,
  releaseOcrJobClaim,
  extractConfirmationTrades,
  markOcrJobConfirmed,
} = require("./ocrJob.service");
const { destroyImages } = require("../utils/cloudinaryHelpers");
const { destroyOwnedImages, sanitizeImagePublicIds } = require("../utils/assetOwnership");
const { logger } = require("../utils/logger");
const { pickForexTradeFields } = require("../utils/tradeFieldAllowlist");
const {
  deriveForexProfit,
  trustedOcrProfitForTrade,
} = require("../utils/tradeProfit");
const { buildPagination } = require("../utils/apiResponse");
const { invalidateTradeCachesBounded, runAfterResponse } = require("../utils/postCommit");

const TRADE_LIST_TTL_SECONDS = 45;
const TRADE_STATUS_TTL_SECONDS = 10;
const TRADE_DETAILS_TTL_SECONDS = 45;

function normalizeTradeType(type) {
  const normalizedType = String(type || "").toUpperCase();
  if (normalizedType !== "BUY" && normalizedType !== "SELL") {
    throw new ApiError(400, "Type must be BUY or SELL", "VALIDATION_ERROR");
  }
  return normalizedType;
}

// Forex trades had no business-rule check on position size at all -- the
// Mongoose schema alone accepts negative/zero quantity and lot size. Mirrors
// the equivalent guard already in indianTradeController.js. Only validates
// when a value is actually provided, since neither field is required.
function requirePositiveIfProvided(value, label) {
  if (value == null || value === "") return undefined;
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    throw new ApiError(400, `${label} must be a positive number`, "VALIDATION_ERROR");
  }
  return num;
}

function requirePositiveNumber(value, label) {
  if (value == null || value === "") {
    throw new ApiError(400, `${label} is required`, "VALIDATION_ERROR");
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    throw new ApiError(400, `${label} must be a positive number`, "VALIDATION_ERROR");
  }
  return num;
}

function enforcePositiveTradeSize(tradePayload) {
  const quantity = requirePositiveIfProvided(tradePayload.quantity, "Quantity");
  if (quantity !== undefined) tradePayload.quantity = quantity;
  const lotSize = requirePositiveIfProvided(tradePayload.lotSize, "Lot size");
  if (lotSize !== undefined) tradePayload.lotSize = lotSize;
}

/**
 * Quick log (+ sheet): instrument, side, P&L, one emotion, plan yes/no.
 * Prices and size are optional; a finite typed P&L is required instead.
 * "Followed my plan: yes" counts as a plan-based entry when none was given.
 */
function applyQuickLogRules(tradePayload, payload) {
  const profit = Number(payload.profit);
  if (payload.profit === undefined || payload.profit === null || payload.profit === "" || !Number.isFinite(profit)) {
    throw new ApiError(400, "P&L is required", "VALIDATION_ERROR");
  }
  tradePayload.profit = Math.round(profit * 100) / 100;
}

function applyFollowedPlan(tradePayload) {
  if (tradePayload.followedPlan === "yes" && !tradePayload.entryBasis) tradePayload.entryBasis = "Plan";
}

function enforceManualForexPricing(tradePayload) {
  tradePayload.entryPrice = requirePositiveNumber(tradePayload.entryPrice, "Entry price");
  tradePayload.exitPrice = requirePositiveNumber(tradePayload.exitPrice, "Exit price");

  if (tradePayload.lotSize == null && tradePayload.quantity == null) {
    throw new ApiError(400, "Lot size is required", "VALIDATION_ERROR");
  }
}

// An OCR-confirmed trade gets its double-submit protection from the atomic
// claimOcrJobForConfirmation() gate above -- but a plain manual trade has no
// ocrJobId to key that off, so a double-click or a client retry after a
// dropped response creates two identical Trade documents with nothing to
// stop it. Fall back to matching on the trade's own content within a short
// window: if the same user just created a trade with the same pair/type/
// date/size/prices/profit, treat this submission as the same one.
const DUPLICATE_TRADE_WINDOW_MS = 10_000;

function buildDuplicateTradeQuery(userId, tradeDoc) {
  const query = {
    user: userId,
    pair: tradeDoc.pair,
    type: tradeDoc.type,
    tradeDate: tradeDoc.tradeDate,
    createdAt: { $gte: new Date(Date.now() - DUPLICATE_TRADE_WINDOW_MS) },
  };
  for (const field of ["quantity", "lotSize", "entryPrice", "exitPrice", "profit"]) {
    if (tradeDoc[field] !== undefined) query[field] = tradeDoc[field];
  }
  return query;
}

async function findRecentDuplicateTrade(userId, tradeDoc) {
  return Trade.findOne(buildDuplicateTradeQuery(userId, tradeDoc)).sort({ createdAt: -1 });
}

async function createTrade(userId, payload, { accountCreatedAt } = {}) {
  if (!payload.pair) {
    throw new ApiError(400, "Pair is required", "VALIDATION_ERROR");
  }
  if (!payload.type) {
    throw new ApiError(400, "Action/Type is required", "VALIDATION_ERROR");
  }
  if (!payload.tradeDate) {
    throw new ApiError(400, "Trade date is required", "VALIDATION_ERROR");
  }

  const ocrJobId = payload.ocrJobId;
  const tradePayload = pickForexTradeFields(payload);
  if (Array.isArray(tradePayload.tradeImages)) {
    // Only images this user uploaded may carry a publicId (Task 5).
    tradePayload.tradeImages = await sanitizeImagePublicIds(userId, tradePayload.tradeImages);
  }
  enforcePositiveTradeSize(tradePayload);
  applyFollowedPlan(tradePayload);
  requireEntryBasisCustomText(tradePayload.entryBasis, tradePayload.entryBasisCustom);
  applyRiskRewardRules(tradePayload);
  assertTradeLevels({ ...tradePayload, type: normalizeTradeType(payload.type) });
  let trustedProfit = null;
  if (ocrJobId) {
    // Claim the job (COMPLETED -> CONFIRMED) before creating the trade, so a
    // second concurrent confirm of the same screenshot is rejected here
    // instead of both requests silently creating separate Trade documents.
    const claimedJob = await claimOcrJobForConfirmation(userId, ocrJobId, "Forex");
    const extractedTrades = extractConfirmationTrades(claimedJob);
    trustedProfit = trustedOcrProfitForTrade(payload, extractedTrades);
  }
  // Quick log: no prices, the trader types the P&L (see applyQuickLogRules).
  const quick = !ocrJobId && tradePayload.logMode === "quick";
  if (quick) applyQuickLogRules(tradePayload, payload);
  if (trustedProfit !== null) {
    tradePayload.profit = trustedProfit;
  } else if (quick) {
    // P&L already set from the typed value.
  } else {
    if (!ocrJobId) enforceManualForexPricing(tradePayload);
    const derivedProfit = deriveForexProfit(tradePayload);
    if (derivedProfit !== null) {
      tradePayload.profit = derivedProfit;
    } else if (!ocrJobId) {
      throw new ApiError(
        400,
        "P&L cannot be derived for this Forex instrument",
        "VALIDATION_ERROR"
      );
    }
  }
  const normalizedTradeDate = normalizeTradeDate(payload.tradeDate, { accountCreatedAt });
  const candidateDoc = {
    ...tradePayload,
    type: normalizeTradeType(payload.type),
    tradeDate: normalizedTradeDate,
    // Links the trade to its screenshot so the OCR job knows how many of its
    // extracted trades are still saved (see countLiveTradesForJob).
    ...(ocrJobId ? { ocrJobId: String(ocrJobId) } : {}),
  };

  if (!ocrJobId) {
    const duplicate = await findRecentDuplicateTrade(userId, candidateDoc);
    if (duplicate) return duplicate;
  }

  let trade;
  try {
    trade = await tradeRepository.createTrade({
      ...candidateDoc,
      effectiveTradeDate: normalizedTradeDate,
      user: userId,
      status: "completed",
      error: null,
      processedAt: new Date(),
    });
  } catch (err) {
    if (ocrJobId) await releaseOcrJobClaim(userId, ocrJobId);
    throw err;
  }

  // Part of the save: the job must point at its trade before we say "saved".
  if (ocrJobId) {
    await markOcrJobConfirmed(userId, ocrJobId, {
      tradeId: trade._id,
      collection: "forex",
    });
  }
  await invalidateTradeCachesBounded({
    userId,
    event: ocrJobId ? TRADE_CACHE_EVENTS.OCR_SAVE : TRADE_CACHE_EVENTS.CREATE,
    market: "Forex",
    tradeId: trade._id,
    source: ocrJobId ? "ocr_confirm" : "manual_create",
  });
  // Everything below is a side effect of the save, not part of it. None of it
  // is in the response, so none of it may hold the response (see postCommit).
  runAfterResponse("SMART_NOTIFICATION_EVALUATION_FAILED", () => evaluateSmartNotifications({
    userId,
    trade,
    marketType: "Forex",
    collection: "forex",
  }));
  runAfterResponse("STREAK_UPDATE_FAILED", () => updateStreaksForTrade(userId, trade));
  runAfterResponse("MISSION_PROGRESS_TRADE_SAVE_FAILED", () => onTradeSaved(userId, trade));
  // Onboarding activation: stamp first-trade timestamps and flip the
  // tradeAdded flag — the dashboard derivation will catch up regardless.
  runAfterResponse("ONBOARDING_MARK_FAILED", () =>
    onboardingService.markTradeLogged({ userId, fromScreenshot: Boolean(ocrJobId) })
  );
  return trade;
}

// Record the trade into the daily discipline index and recompute streaks.
// Side-effects only (push notifications) are fire-and-forget — streak math
// errors should never break a trade save.
async function updateStreaksForTrade(userId, trade) {
  try {
    const result = await streakService.recordTradeAndRecompute(userId, trade);
    handleStreakEvents(userId, result.events).catch((err) =>
      logger.warn("STREAK_EVENTS_HANDLER_FAILED", { error: err?.message })
    );
  } catch (err) {
    logger.warn("STREAK_UPDATE_FAILED", { userId: String(userId), error: err?.message });
  }
}

function buildCreateTradeDocument(
  userId,
  payload,
  { accountCreatedAt, extractedTrades = [], tradeIndex = 0, ocrConfirmed = false, ocrJobId = null } = {}
) {
  if (!payload.pair) {
    throw new ApiError(400, "Pair is required", "VALIDATION_ERROR");
  }
  if (!payload.type) {
    throw new ApiError(400, "Action/Type is required", "VALIDATION_ERROR");
  }
  if (!payload.tradeDate) {
    throw new ApiError(400, "Trade date is required", "VALIDATION_ERROR");
  }

  const tradePayload = pickForexTradeFields(payload);
  enforcePositiveTradeSize(tradePayload);
  requireEntryBasisCustomText(tradePayload.entryBasis, tradePayload.entryBasisCustom);
  applyRiskRewardRules(tradePayload);
  assertTradeLevels({ ...tradePayload, type: normalizeTradeType(payload.type) });
  const trustedProfit = trustedOcrProfitForTrade(payload, extractedTrades, tradeIndex);
  if (trustedProfit !== null) {
    tradePayload.profit = trustedProfit;
  } else {
    if (!ocrConfirmed) enforceManualForexPricing(tradePayload);
    const derivedProfit = deriveForexProfit(tradePayload);
    if (derivedProfit !== null) {
      tradePayload.profit = derivedProfit;
    } else if (!ocrConfirmed) {
      throw new ApiError(
        400,
        "P&L cannot be derived for this Forex instrument",
        "VALIDATION_ERROR"
      );
    }
  }
  const normalizedTradeDate = normalizeTradeDate(payload.tradeDate, { accountCreatedAt });
  return {
    ...tradePayload,
    type: normalizeTradeType(payload.type),
    tradeDate: normalizedTradeDate,
    effectiveTradeDate: normalizedTradeDate,
    ...(ocrJobId ? { ocrJobId: String(ocrJobId) } : {}),
    user: userId,
    status: "completed",
    error: null,
    processedAt: new Date(),
  };
}

async function createTradesBatch(userId, payload, { accountCreatedAt } = {}) {
  const trades = Array.isArray(payload?.trades) ? payload.trades : [];
  if (trades.length === 0) {
    throw new ApiError(400, "At least one trade is required", "VALIDATION_ERROR");
  }
  if (trades.length > 100) {
    throw new ApiError(400, "Batch trade import cannot exceed 100 trades", "VALIDATION_ERROR");
  }

  const ocrJobId = payload.ocrJobId || trades.find((trade) => trade?.ocrJobId)?.ocrJobId || null;
  let extractedTrades = [];
  if (ocrJobId) {
    const claimedJob = await claimOcrJobForConfirmation(userId, ocrJobId, "Forex", trades.length);
    extractedTrades = extractConfirmationTrades(claimedJob);
  }
  const docs = trades.map((trade, tradeIndex) => buildCreateTradeDocument(userId, trade, {
    accountCreatedAt,
    extractedTrades,
    tradeIndex,
    ocrConfirmed: Boolean(ocrJobId),
    ocrJobId,
  }));
  for (const doc of docs) {
    if (Array.isArray(doc.tradeImages)) {
      doc.tradeImages = await sanitizeImagePublicIds(userId, doc.tradeImages);
    }
  }
  let createdTrades;
  try {
    createdTrades = await tradeRepository.createTrades(docs);
  } catch (err) {
    if (ocrJobId) await releaseOcrJobClaim(userId, ocrJobId);
    throw wrapBatchInsertError(err, docs.length);
  }

  if (ocrJobId && createdTrades[0]) {
    await markOcrJobConfirmed(userId, ocrJobId, {
      tradeId: createdTrades[0]._id,
      collection: "forex",
    });
  }

  await invalidateTradeCachesBounded({
    userId,
    event: ocrJobId ? TRADE_CACHE_EVENTS.OCR_SAVE : TRADE_CACHE_EVENTS.BULK_IMPORT,
    market: "Forex",
    tradeId: createdTrades[0]?._id || null,
    count: createdTrades.length,
    source: ocrJobId ? "ocr_batch_confirm" : "batch_create",
  });

  const representativeTrade = createdTrades[createdTrades.length - 1];
  if (representativeTrade) {
    runAfterResponse("SMART_NOTIFICATION_EVALUATION_FAILED", () => evaluateSmartNotifications({
      userId,
      trade: representativeTrade,
      marketType: "Forex",
      collection: "forex",
    }));
  }
  // Index every trade individually for streak purposes — bulk imports may
  // span multiple days and we want each day's entry to reflect reality.
  // Up to 100 sequential writes plus a full recompute: never in the response.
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

  // Missions (and the 30-Day Discipline Programme) count every trade of a
  // multi-trade screenshot, same as a single save.
  runAfterResponse("MISSION_PROGRESS_BULK_SAVE_FAILED", async () => {
    for (const t of createdTrades) {
      try { await onTradeSaved(userId, t); } catch (e) {
        logger.warn("MISSION_PROGRESS_BULK_RECORD_FAILED", { error: e?.message });
      }
    }
  });

  if (createdTrades.length > 0) {
    runAfterResponse("ONBOARDING_MARK_FAILED", () =>
      onboardingService.markTradeLogged({ userId, fromScreenshot: Boolean(ocrJobId) })
    );
  }

  return {
    success: true,
    count: createdTrades.length,
    trades: createdTrades,
  };
}

function logSlowList(duration) {
  if (duration > 500) {
    console.warn(`[Performance] Slow DB query detected in getTrades: ${duration}ms`);
  }
}

const DIRECTIONS = new Set(["LONG", "SHORT"]);

function decodeCursor(raw) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(String(raw), "base64url").toString("utf8"));
    return parsed?.date && parsed?.id ? { date: parsed.date, id: String(parsed.id) } : null;
  } catch {
    // An unreadable cursor means a stale or hand-edited link. Starting from
    // the top beats a 400 the user can do nothing about.
    return null;
  }
}

function encodeCursor(cursor) {
  if (!cursor) return null;
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

function presentTrade(trade) {
  return { ...trade, symbol: trade.pair ?? null, pnl: trade.profit ?? 0 };
}

async function getTrades(userId, query) {
  const period = String(query.period || "all").toLowerCase();
  const limit = Number(query.limit) || 50;
  const periodStart = getPeriodStart(period);
  const direction = DIRECTIONS.has(String(query.direction || "").toUpperCase())
    ? String(query.direction).toUpperCase()
    : null;
  const search = String(query.q || "").trim().slice(0, 64);
  const cursor = decodeCursor(query.cursor);
  const version = await getTradeCacheVersion(userId);
  const forExport = query.export === "1";
  const filters = `period=${period}&dir=${direction || "ALL"}&q=${search.toLowerCase()}${forExport ? "&export=1" : ""}`;
  const startedAt = Date.now();

  // Cursor mode: keyset paging, and the totals ride along on the first page
  // only. The client reads them from page one and ignores every later copy,
  // so recomputing the aggregate per page was pure waste.
  if (query.cursor !== undefined) {
    const key = buildCacheKey(
      "trades", userId, `version=${version}`, "keyset",
      `${filters}&limit=${limit}&cursor=${query.cursor || "start"}`
    );
    const { data: result } = await rememberCache(key, TRADE_LIST_TTL_SECONDS, async () => {
      const isFirstPage = !cursor;
      const [page, summary] = await Promise.all([
        tradeRepository.findForexTradePage(userId, { limit, dateFrom: periodStart, direction, search, cursor, forExport }),
        isFirstPage
          ? tradeRepository.summarizeForexTradesByUser(userId, { dateFrom: periodStart, direction, search })
          : Promise.resolve(null),
      ]);
      return {
        items: page.items.map(presentTrade),
        pagination: {
          limit,
          hasNextPage: page.hasMore,
          nextCursor: encodeCursor(page.nextCursor),
          total: summary ? summary.totalTrades : null,
        },
        summary,
      };
    });
    logSlowList(Date.now() - startedAt);
    return result;
  }

  // Offset mode, kept for older clients that still send ?page=N.
  const page = Number(query.page) || 1;
  const key = buildCacheKey("trades", userId, `version=${version}`, "list", `${filters}&page=${page}&limit=${limit}`);
  const { data: result } = await rememberCache(key, TRADE_LIST_TTL_SECONDS, async () => {
    const [rows, summary] = await Promise.all([
      tradeRepository.findForexTradesByUser(userId, { dateFrom: periodStart, page, limit, direction, search }),
      // Count and totals come from one aggregate so the page count and the
      // header boxes can never disagree with each other.
      tradeRepository.summarizeForexTradesByUser(userId, { dateFrom: periodStart, direction, search }),
    ]);
    return {
      items: rows.map(presentTrade),
      pagination: buildPagination({ page, limit, total: summary.totalTrades }),
      summary,
    };
  });
  logSlowList(Date.now() - startedAt);
  return result;
}

async function getTrade(userId, tradeId) {
  const version = await getTradeCacheVersion(userId);
  const key = buildCacheKey("trades", userId, `version=${version}`, "detail", tradeId);
  const startedAt = Date.now();
  const { data: trade } = await rememberCache(key, TRADE_DETAILS_TTL_SECONDS, () =>
    tradeRepository.findForexTradeByUser(tradeId, userId)
  );
  const duration = Date.now() - startedAt;

  if (duration > 500) {
    console.warn(`[Performance] Slow DB query detected in getTrade: ${duration}ms`);
  }

  if (!trade) {
    throw new ApiError(404, "Trade not found or unauthorized", "NOT_FOUND");
  }

  return trade;
}

async function getTradeStatus(userId, tradeId) {
  const version = await getTradeCacheVersion(userId);
  const key = buildCacheKey("trades", userId, `version=${version}`, "status", tradeId);
  const startedAt = Date.now();
  const { data: trade } = await rememberCache(key, TRADE_STATUS_TTL_SECONDS, () =>
    tradeRepository.findTradeByIdAndUser(tradeId, userId)
  );
  const duration = Date.now() - startedAt;

  if (duration > 500) {
    console.warn(`[Performance] Slow DB query detected in getTradeStatus: ${duration}ms`);
  }

  if (!trade) {
    const bridgeKey = buildCacheKey("trade_status_bridge", userId, tradeId);
    const bridgedStatus = await getCache(bridgeKey);
    if (bridgedStatus) {
      return bridgedStatus;
    }
    throw new ApiError(404, "Trade not found or unauthorized", "NOT_FOUND");
  }

  if (trade?.parsedData?.multiTradeGhost === true) {
    return {
      jobId: trade.ocrJobId || trade._id.toString(),
      status: "completed",
      attemptsMade: trade.ocrAttempts || 0,
      data: {
        parsedData: trade.parsedData,
        parsedTrade: trade.parsedData?.parsedTrade || null,
        parsedTrades: trade.parsedData?.parsedTrades || [],
        imageUrl: trade.imageUrl || trade.screenshot || "",
        screenshot: trade.screenshot || trade.imageUrl || "",
        extractedText: trade.extractedText || "",
        marketType: trade.marketType || "Forex",
        tradeSubType: trade.tradeSubType || "",
        tradeDate: trade.tradeDate || null,
      },
      error: null,
    };
  }

  return {
    jobId: trade.ocrJobId || trade._id.toString(),
    status: trade.status,
    attemptsMade: trade.ocrAttempts || 0,
    data: trade.status === "completed" ? trade : null,
    error: trade.error || null,
  };
}

function resolveTradeDateFromPayload(payload, { accountCreatedAt } = {}) {
  if (payload.tradeDate == null || String(payload.tradeDate).trim() === "") {
    return undefined;
  }
  return normalizeTradeDate(payload.tradeDate, { accountCreatedAt });
}

async function updateTrade(userId, tradeId, payload, { accountCreatedAt } = {}) {
  const update = pickForexTradeFields(payload);
  if (payload.type) {
    update.type = normalizeTradeType(payload.type);
  }
  const normalizedTradeDate = resolveTradeDateFromPayload(payload, { accountCreatedAt });
  if (normalizedTradeDate !== undefined) {
    update.tradeDate = normalizedTradeDate;
    update.effectiveTradeDate = normalizedTradeDate;
  } else {
    delete update.tradeDate;
  }
  if (Object.keys(update).length === 0) {
    throw new ApiError(400, "No editable trade fields provided", "VALIDATION_ERROR");
  }

  const profitBasisFields = [
    "profit", "pair", "type", "entryPrice", "exitPrice",
    "lotSize", "quantity", "commission", "swap",
  ];
  const shouldDeriveProfit = profitBasisFields.some((field) =>
    Object.prototype.hasOwnProperty.call(payload, field)
  );

  const touchesEntryBasis = update.entryBasis !== undefined || update.entryBasisCustom !== undefined;
  const touchesRules = ["riskRewardRatio", "riskRewardCustom", "stopLoss", "takeProfit", "entryPrice", "exitPrice", "lotSize", "quantity", "type"]
    .some((field) => Object.prototype.hasOwnProperty.call(update, field));

  // Load the current calculation inputs when the P&L basis changes. The same
  // query also supplies tradeImages for cleanup when that array is replaced,
  // and entryBasis/entryBasisCustom for the custom-text cross-field check.
  let existing = null;
  if (shouldDeriveProfit || Array.isArray(update.tradeImages) || touchesEntryBasis || touchesRules) {
    existing = await Trade.findOne({ _id: tradeId, user: userId })
      .select("pair type entryPrice exitPrice lotSize quantity commission swap tradeImages entryBasis entryBasisCustom riskRewardRatio riskRewardCustom stopLoss takeProfit")
      .lean();
  }

  // Only fields whose value changed are held to the rules, so older app
  // builds that resend the whole form can still edit legacy trades.
  if (touchesRules && existing) {
    applyRiskRewardRules(update, existing);
    assertPositiveIfChanged(update, existing, [
      ["entryPrice", "Entry price"], ["exitPrice", "Exit price"], ["lotSize", "Lot size"], ["quantity", "Quantity"],
    ]);
    assertTradeLevels(update, existing);
  }

  if (touchesEntryBasis) {
    requireEntryBasisCustomText(
      update.entryBasis !== undefined ? update.entryBasis : existing?.entryBasis,
      update.entryBasisCustom !== undefined ? update.entryBasisCustom : existing?.entryBasisCustom
    );
  }

  let derivedProfit;
  if (shouldDeriveProfit) {
    const computedProfit = deriveForexProfit({ ...(existing || {}), ...update });
    // deriveForexProfit returns null for instruments whose P&L can't be
    // computed in USD (e.g. non-USD crosses like GBPJPY, where the quote
    // currency needs a live conversion rate). Only override when derivation
    // actually produced a number — otherwise keep the profit the client sent
    // (already in `update`) and, failing that, the stored value, rather than
    // clobbering a real OCR/user-provided P&L with null.
    if (computedProfit !== null) {
      derivedProfit = computedProfit;
    }
  }

  // If client is replacing the tradeImages array, diff against the existing
  // array and destroy removed Cloudinary assets. We fire-and-forget so a
  // Cloudinary outage doesn't block the update.
  let removedImages = [];
  if (Array.isArray(update.tradeImages)) {
    // Ids already on this trade stay; anything else must be the caller's own
    // upload, or it loses its publicId and can never be destroyed via here.
    update.tradeImages = await sanitizeImagePublicIds(userId, update.tradeImages, {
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

  const trade = shouldDeriveProfit
    ? await tradeRepository.updateForexTradeByUser(
        tradeId,
        userId,
        update,
        { derivedProfit }
      )
    : await tradeRepository.updateForexTradeByUser(tradeId, userId, update);
  if (!trade) {
    throw new ApiError(404, "Trade not found or unauthorized", "NOT_FOUND");
  }

  if (removedImages.length > 0) {
    // After the update, so this trade no longer counts as a reference. Only
    // ids the caller owns and nothing else references are destroyed.
    destroyOwnedImages(userId, removedImages.map((img) => img.publicId), destroyImages).catch(err => {
      logger.warn("Trade evidence cleanup failed", { tradeId, error: err.message });
    });
  }

  await invalidateTradeCachesBounded({
    userId,
    event: TRADE_CACHE_EVENTS.EDIT,
    market: "Forex",
    tradeId,
    source: "manual_edit",
  });
  runAfterResponse("SMART_NOTIFICATION_EVALUATION_FAILED", () => evaluateSmartNotifications({
    userId,
    trade,
    marketType: "Forex",
    collection: "forex",
  }));
  // Edit may have added a setupScore or changed setupRules — refresh the
  // discipline index for the affected day and recompute. Idempotent.
  runAfterResponse("STREAK_UPDATE_FAILED", () => updateStreaksForTrade(userId, trade));
  runAfterResponse("MISSION_PROGRESS_TRADE_UPDATE_FAILED", () => onTradeSaved(userId, trade));
  return trade;
}

async function deleteTrade(userId, tradeId) {
  const trade = await tradeLifecycleService.softDeleteTrade(Trade, {
    tradeId,
    userId,
    deletedBy: userId,
    deletedSource: "user",
    marketFilter: { marketType: { $ne: "Indian_Market" } },
    options: { lean: true },
  });
  if (!trade) {
    throw new ApiError(404, "Trade not found or unauthorized", "NOT_FOUND");
  }

  await invalidateTradeCachesBounded({
    userId,
    event: TRADE_CACHE_EVENTS.DELETE,
    market: "Forex",
    tradeId,
    source: "manual_delete",
  });
  onTradeDeleted(userId, trade).catch(err =>
    logger.warn("MISSION_PROGRESS_TRADE_DELETE_FAILED", { error: err?.message })
  );
  return { message: "Trade deleted", tradeId: trade._id, deletedAt: trade.deletedAt };
}

async function restoreTrade(userId, tradeId) {
  const trade = await tradeLifecycleService.restoreTrade(Trade, {
    tradeId,
    userId,
    marketFilter: { marketType: { $ne: "Indian_Market" } },
    options: { lean: true },
  });
  if (!trade) {
    throw new ApiError(404, "Deleted trade not found or unauthorized", "NOT_FOUND");
  }

  await invalidateTradeCachesBounded({
    userId,
    event: TRADE_CACHE_EVENTS.RESTORE,
    market: "Forex",
    tradeId,
    source: "manual_restore",
  });
  return { message: "Trade restored", tradeId: trade._id };
}

module.exports = {
  createTrade,
  createTradesBatch,
  deleteTrade,
  getTrade,
  getTrades,
  getTradeStatus,
  restoreTrade,
  updateTrade,
  wrapBatchInsertError,
  // Exposed for unit tests only.
  _test: { applyQuickLogRules, applyFollowedPlan },
};
