const Trade = require("../models/Trade");
const ExtractionLog = require("../models/ExtractionLog");
const { TRADE_CACHE_EVENTS, invalidateTradeCaches } = require("../utils/cacheUtils");
const { buildCacheKey, setCache } = require("../utils/cache");
const { extractText } = require("./ocrService");
const { extractTextWithVision, isVisionAvailable } = require("./visionOcrService");
const { extractIndianTradeWithAI, extractEquityIntradayWithAI, extractTradeWithAI, extractTradeFromImage } = require("./aiExtractionService");
const {
  parseTrade,
  parseIndianTrade,
  parseTradesFromOCR,
  parseForexTradesFromOCR,
  parseEquityIntradayTrade,
  parseEquityIntradayTrades,
} = require("./parsingService");
const cloudinary = require("../config/cloudinary");
const {
  cleanOcrText,
  detectBrokerPattern,
  validateExtractedTrade,
  validateIndianTrade,
  validateIndianTrades,
  calculateConfidenceScore,
  calculateIndianConfidenceScore,
  isTradeRelatedContent,
} = require("./extractionQualityService");
const { logger } = require("../utils/logger");
const { withTimeout } = require("../utils/withTimeout");
const { captureOperationalError } = require("../config/sentry");
const { appConfig } = require("../config");
const extractionCache = require("../utils/extractionCache");
const { recordAiUsage } = require("../utils/aiUsage");
const { modelFor } = require("../utils/geminiConfig");
const { looksLikeIndexOrOption } = require("../utils/indianRowKind");
const { evaluateSmartNotifications } = require("./smartNotificationEvaluator");
const {
  analyzeImageQuality,
  buildConfidenceReport,
  detectBroker: detectIntelligentBroker,
  detectMarket,
  marketMismatchMessage,
} = require("./ocrIntelligenceService");

const PROCESSING_TIMEOUT_MS = appConfig.timeouts.processingTimeoutMs;
const OCR_TIMEOUT_MS = appConfig.timeouts.ocrTimeout;
const AI_TIMEOUT_MS = appConfig.timeouts.aiTimeout;
const GEMINI_VISION_ATTEMPTS = 1;
// runAiWithRetry's second attempt only starts with at least this much of the
// shared AI budget left.
const MIN_SECOND_AI_ATTEMPT_MS = 10_000;
const CONFIDENCE_ZONES = {
  rejectMax: 9,
  reviewMax: 59,
};
const MAX_OCR_TEXT_LENGTH = 50_000;
const MAX_AI_RESPONSE_LENGTH = 50_000;
// Below this the OCR text cannot describe a trade: too little to parse, and
// handing it to a text model only invites the prompt's worked example back as
// a fake extraction. Single source of truth for "is this text usable at all".
const MIN_USABLE_OCR_CHARS = 20;
// JSON-byte cap on the parsedData payload written to ExtractionLog. Without
// this a multi-trade page can produce 100K+ doc and bloat BSON storage.
const MAX_PARSED_DATA_BYTES = 200_000;

function createProcessingCancelledError(message = "OCR job cancelled") {
  const error = new Error(message);
  error.code = "OCR_JOB_CANCELLED";
  return error;
}

async function runCancellationCheck(checkCancellation, stage) {
  if (typeof checkCancellation !== "function") return;
  const cancelled = await checkCancellation(stage);
  if (cancelled) {
    throw createProcessingCancelledError();
  }
}

function truncateField(value, maxLength) {
  const s = String(value || "");
  return s.length > maxLength ? s.slice(0, maxLength) : s;
}

// Returns the value if its serialised size is within the cap; otherwise
// returns a small marker explaining the truncation. Prevents oversized
// parsedData payloads from being written to ExtractionLog / OCRJob.
function capJsonPayload(value, maxBytes) {
  if (value == null) return value;
  let serialised;
  try {
    serialised = JSON.stringify(value);
  } catch {
    return { truncated: true, reason: "unserialisable" };
  }
  if (serialised.length <= maxBytes) return value;
  return {
    truncated: true,
    reason: "size_cap_exceeded",
    bytes: serialised.length,
    sample: serialised.slice(0, 1000),
  };
}

function logExtractedTrades({ tradeId, stage, parsedTrade, parsedTrades }) {
  const multiTrades = Array.isArray(parsedTrades) ? parsedTrades.filter(Boolean) : [];

  if (multiTrades.length > 0) {
    logger.info(`${stage} | tradeId=${tradeId} | extractedTrades=${multiTrades.length}`, {
      tradeId,
      stage,
      count: multiTrades.length,
      trades: multiTrades,
    });
    return;
  }

  if (parsedTrade && Object.keys(parsedTrade).length > 0) {
    logger.info(`${stage} | tradeId=${tradeId}`, {
      tradeId,
      stage,
      trade: parsedTrade,
    });
  } else {
    logger.warn(`${stage} | tradeId=${tradeId} | no structured trade extracted`, {
      tradeId,
      stage,
    });
  }
}

function logIndianOptionExtractionDebug({ tradeId, stage, cleanedText = "", aiRawResponse = "", parsedTrade = {}, parsedTrades = [] }) {
  const multiTrades = Array.isArray(parsedTrades) ? parsedTrades.filter(Boolean) : [];
  logger.warn(`Indian options debug | tradeId=${tradeId} | ${stage}`, {
    tradeId,
    stage,
    ocrPreview: cleanedText ? cleanedText.slice(0, 1200) : "",
    aiPreview: aiRawResponse ? aiRawResponse.slice(0, 1200) : "",
    parsedTrade,
    parsedTrades: multiTrades,
    parsedTradesCount: multiTrades.length,
  });
}

function normalizeTradeType(type) {
  const normalized = String(type || "").toUpperCase();
  return normalized === "BUY" || normalized === "SELL" ? normalized : undefined;
}


function isWeakOcrText(text) {
  const cleaned = cleanOcrText(text);
  return !cleaned || cleaned.length < MIN_USABLE_OCR_CHARS;
}

/**
 * Extracts a Cloudinary public_id from a secure_url.
 * e.g. https://res.cloudinary.com/cloud/image/upload/v123/trades/abc.jpg → trades/abc
 */
function extractCloudinaryPublicId(url) {
  try {
    const match = String(url || "").match(/\/upload\/(?:v\d+\/)?(.+?)(?:\.[^./]+)?$/);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

/**
 * Marks a trade as failed with NOT_A_TRADE_IMAGE and deletes its Cloudinary image.
 * Called when we're confident the uploaded image is not a broker screenshot.
 */
async function rejectNonTradeImage(tradeId, trade, userMessage) {
  await Trade.findByIdAndUpdate(tradeId, {
    status: "failed",
    error: userMessage,
    processedAt: new Date(),
  });

  // Delete from Cloudinary so it doesn't consume storage
  const imageUrl = trade.imageUrl || trade.screenshot;
  const publicId = extractCloudinaryPublicId(imageUrl);
  if (publicId) {
    await cloudinary.uploader.destroy(publicId, { resource_type: "image" }).catch((err) => {
      logger.warn("Failed to delete non-trade image from Cloudinary", { publicId, error: err.message });
    });
  }

  await logExtraction({
    trade,
    extractedText: "",
    parsedTrade: null,
    parsedTrades: [],
    aiUsed: false,
    errorMessage: userMessage,
  });

  await invalidateTradeCaches({
    userId: trade.user,
    event: TRADE_CACHE_EVENTS.DELETE,
    market: trade.marketType || "Forex",
    tradeId,
    source: "ocr_reject",
  });

  logger.warn("Non-trade image rejected and deleted", { tradeId, publicId, userMessage });
}

function safeParseTrade(text) {
  try {
    const result = parseTrade(text || "");
    return { data: result, error: null };
  } catch (error) {
    logger.warn("Trade parse error", { error: error.message });
    return { data: null, error: error.message };
  }
}

function safeParseIndianTrade(text, options) {
  try {
    return parseIndianTrade(text || "", options || {});
  } catch (error) {
    logger.error("Safe parseIndianTrade failed", {
      error: error.message,
      stack: error.stack,
    });
    return {};
  }
}

function safeParseTradesFromOCR(text, options) {
  try {
    return parseTradesFromOCR(text || "", options || {});
  } catch (error) {
    logger.error("Safe parseTradesFromOCR failed", {
      error: error.message,
      stack: error.stack,
    });
    return [];
  }
}

function safeParseForexTradesFromOCR(text) {
  try {
    return parseForexTradesFromOCR(text || "");
  } catch (error) {
    logger.error("Safe parseForexTradesFromOCR failed", {
      error: error.message,
      stack: error.stack,
    });
    return [];
  }
}

function safeParseEquityTrade(text, options) {
  try {
    return parseEquityIntradayTrade(text || "", options || {});
  } catch (error) {
    logger.error("Safe parseEquityIntradayTrade failed", { error: error.message });
    return {};
  }
}

function safeParseEquityTrades(text, options) {
  try {
    return parseEquityIntradayTrades(text || "", options || {});
  } catch (error) {
    logger.error("Safe parseEquityIntradayTrades failed", { error: error.message });
    return [];
  }
}

// MTF (bought on margin) is held overnight like delivery — never intraday.
function isHeldProduct(productType) {
  return productType === "DELIVERY" || productType === "MTF";
}

function mergeEquityAiData(parsedTrade, aiData) {
  if (!aiData) return parsedTrade;
  const merged = { ...parsedTrade };
  // AI (Gemini Vision / text AI) takes precedence over OCR regex — it reads the image
  // directly and understands context; OCR regex is a dumb pattern match.
  const aiSymbol = String(aiData.stockSymbol || "").trim().toUpperCase();
  const parsedSymbol = String(parsedTrade?.stockSymbol || "").trim().toUpperCase();
  const aiSymbolLooksTruncated =
    aiSymbol &&
    parsedSymbol &&
    aiSymbol.length <= 3 &&
    parsedSymbol.length > aiSymbol.length &&
    parsedSymbol.endsWith(aiSymbol);
  const parsedSymbolIsBetterRowMatch =
    aiSymbol &&
    parsedSymbol &&
    aiSymbol.length <= 3 &&
    parsedSymbol.length > 3;
  if (aiSymbol && !aiSymbolLooksTruncated && !parsedSymbolIsBetterRowMatch) merged.stockSymbol = aiSymbol;
  else if (parsedSymbol) merged.stockSymbol = parsedSymbol;
  if (aiData.displayName && merged.stockSymbol === aiSymbol) merged.displayName = aiData.displayName;
  if (aiData.exchange) merged.exchange = aiData.exchange;
  if (aiData.sharesQty != null && aiData.sharesQty > 0) merged.sharesQty = aiData.sharesQty;
  if (aiData.type) merged.type = aiData.type;
  if (aiData.entryPrice != null && aiData.entryPrice > 0) merged.entryPrice = aiData.entryPrice;
  if (aiData.exitPrice != null && aiData.exitPrice > 0) merged.exitPrice = aiData.exitPrice;
  const parsedHasBetterSymbol =
    parsedSymbol &&
    aiSymbol &&
    aiSymbol.length <= 3 &&
    parsedSymbol.length > aiSymbol.length;
  if (aiData.profit != null && !parsedHasBetterSymbol) merged.profit = aiData.profit;
  if (aiData.broker) merged.broker = aiData.broker;
  if (aiData.sector) merged.sector = aiData.sector;
  if (aiData.tradeDate) merged.tradeDate = aiData.tradeDate;
  merged.instrumentType = "EQUITY";
  merged.segment = "EQUITY";
  merged.tradeType = isHeldProduct(aiData.productType) ? "DELIVERY" : (parsedTrade.tradeType || "INTRADAY");
  if (aiData.productType === "MTF") merged.isMtf = true;
  if (merged.stockSymbol && !merged.pair) {
    merged.pair = merged.stockSymbol;
  }
  return merged;
}

// Cloudinary hostnames the worker is allowed to fetch from. Only these hosts
// can deliver image bytes to the OCR pipeline — without an allowlist a crafted
// job payload could point the worker at cloud-metadata endpoints (e.g.
// 169.254.169.254) or arbitrary internal hosts (SSRF).
const ALLOWED_IMAGE_HOSTS = new Set([
  "res.cloudinary.com",
  "cloudinary.com",
]);

function assertSafeImageUrl(imageUrl) {
  let parsed;
  try {
    parsed = new URL(imageUrl);
  } catch {
    throw new Error("Image URL is not a valid URL");
  }
  if (parsed.protocol !== "https:") {
    throw new Error(`Image URL must use https (got ${parsed.protocol})`);
  }
  if (!ALLOWED_IMAGE_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Image host not allowed: ${parsed.hostname}`);
  }
  return parsed.toString();
}

async function downloadImageBuffer(imageUrl) {
  const safeUrl = assertSafeImageUrl(imageUrl);
  const res = await withTimeout(fetch(safeUrl), "Image download", 30000);
  if (!res.ok) throw new Error(`Image download failed: ${res.status}`);
  const mimeType = res.headers.get("content-type")?.split(";")[0] || "image/jpeg";
  const arrayBuffer = await res.arrayBuffer();
  return { buffer: Buffer.from(arrayBuffer), mimeType };
}

// Returns { text, buffer, mimeType, ocrFailed } — always returns the image buffer so
// Gemini Vision can reuse it without a second download, even when OCR itself fails.
async function runOcrWithRetry(imagePath, preloadedImage = null, meter = {}) {
  // Download the image once upfront — separate from OCR so the buffer is always
  // available to the caller even if Tesseract/Vision times out.
  let imageBuffer, imageMimeType;
  try {
    const result = preloadedImage || await downloadImageBuffer(imagePath);
    imageBuffer = result.buffer;
    imageMimeType = result.mimeType;
  } catch (error) {
    // Image itself is unreachable — nothing downstream can help.
    throw error;
  }

  // 1. Google Cloud Vision — most accurate, handles complex broker UIs
  if (isVisionAvailable()) {
    try {
      logger.info("OCR: trying Google Cloud Vision (primary)");
      const visionStarted = Date.now();
      const result = await withTimeout(
        extractTextWithVision(imageBuffer),
        "Google Vision OCR timeout",
        OCR_TIMEOUT_MS
      );
      if (result && result.units) {
        recordAiUsage({
          userId: meter.userId,
          feature: "ocr_vision",
          model: "cloud-vision",
          operationId: meter.operationId,
          units: result.units,
          ok: true,
          latencyMs: Date.now() - visionStarted,
        });
      }
      if (result?.text && result.text.trim().length > 20) {
        logger.info("OCR: Google Cloud Vision succeeded", { textLength: result.text.length });
        return { text: result.text, buffer: imageBuffer, mimeType: imageMimeType };
      }
      logger.warn("OCR: Google Cloud Vision returned empty text, falling back to Tesseract");
    } catch (error) {
      logger.warn("OCR: Google Cloud Vision failed, falling back to Tesseract", {
        error: error.message,
      });
    }
  }

  // 2. Tesseract — skip if Gemini Vision is configured (it runs as primary downstream
  //    and is faster + more accurate; Tesseract only adds latency here).
  if (!appConfig.ai.geminiApiKey) {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        logger.info(`OCR: Tesseract attempt ${attempt}`);
        const text = await withTimeout(extractText(imageBuffer), "Tesseract OCR timeout", OCR_TIMEOUT_MS);
        return { text, buffer: imageBuffer, mimeType: imageMimeType };
      } catch (error) {
        logger.error(`OCR: Tesseract attempt ${attempt} failed`, { attempt, error: error.message });
      }
    }
  } else {
    logger.info("OCR: Tesseract skipped — Gemini Vision will handle extraction");
  }

  // OCR exhausted — return empty text but keep the buffer for Gemini Vision
  logger.warn("OCR failed after all attempts — returning buffer for Gemini Vision fallback");
  return { text: "", buffer: imageBuffer, mimeType: imageMimeType, ocrFailed: true };
}

// One shared budget (AI_TIMEOUT_MS) for both attempts. It used to be 45s per
// attempt around an inner chain that could itself run 50s, so the outer
// timeout fired while requests were still in flight and they kept running
// (and billing) unobserved. Now the deadline and abort signal reach every
// request, and the second attempt only runs if there is time for it.
async function runAiWithRetry({ marketType, tradeSubType = "OPTION", text, includeRawResponse = true, brokerHint = "", expectedMultiple = false, userId = null, operationId = null }) {
  const isEquity = marketType === "Indian_Market" && tradeSubType === "EQUITY";
  let lastError = null;
  const deadlineAt = Date.now() + AI_TIMEOUT_MS;
  const controller = new AbortController();
  const budgetTimer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);
  const budget = { userId, operationId, deadlineAt, signal: controller.signal };

  try {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const remainingMs = deadlineAt - Date.now();
    if (attempt > 1 && remainingMs < MIN_SECOND_AI_ATTEMPT_MS) {
      logger.warn(`AI attempt ${attempt} skipped: ${remainingMs}ms of budget left | marketType=${marketType}`);
      break;
    }
    try {
      logger.info(`AI attempt ${attempt} started | marketType=${marketType}`, {
        attempt,
        marketType,
      });
      const result = await withTimeout(
        isEquity
          ? extractEquityIntradayWithAI(text, { includeRawResponse, brokerHint, ...budget })
          : marketType === "Indian_Market"
          ? extractIndianTradeWithAI(text, {
              includeRawResponse,
              improvedPrompt: attempt === 2,
              brokerHint,
              expectedMultiple,
              ...budget,
            })
          : extractTradeWithAI(text, {
              marketType,
              includeRawResponse,
              ...budget,
            }),
        "AI extraction timeout",
        Math.max(1, remainingMs)
      );

      // If AI returned nothing or couldn't be parsed, we treat it as non-fatal.
      // The pipeline can continue using OCR-only extraction and mark for review.
      if (!result) {
        lastError = new Error("Empty AI response");
        logger.warn(`AI returned empty result | marketType=${marketType} | attempt=${attempt}`, {
          marketType,
          attempt,
        });
        continue;
      }

      return result;
    } catch (error) {
      lastError = error;
      logger.error(`AI attempt ${attempt} failed`, {
        attempt,
        marketType,
        error: error.message,
        stack: error.stack,
      });
    }
  }
  } finally {
    clearTimeout(budgetTimer);
    // Cancel anything still in flight; nothing may outlive this call.
    controller.abort();
  }

  // Non-fatal: let the caller continue with OCR-only values.
  logger.warn(`AI extraction failed after retries | marketType=${marketType}`, {
    marketType,
    lastError: lastError?.message,
  });
  captureOperationalError(lastError || new Error("AI extraction returned no result"), {
    subsystem: "ai",
    tags: { market_type: marketType, event: "retries_exhausted" },
  });
  return null;
}

function mergeIndianAiData(parsedTrade, aiData) {
  if (!aiData) return parsedTrade;

  const merged = { ...parsedTrade };
  // AI overrides OCR — wrong strike/optionType from OCR regex must not survive
  if (aiData.pair) merged.pair = aiData.pair;
  if (aiData.profit != null) merged.profit = aiData.profit;
  if (aiData.quantity != null && aiData.quantity > 0) merged.quantity = aiData.quantity;
  if (aiData.strikePrice != null && aiData.strikePrice > 0) merged.strikePrice = aiData.strikePrice;
  if (aiData.optionType) merged.optionType = aiData.optionType;
  if (aiData.underlying) merged.underlying = aiData.underlying;
  if (aiData.entryPrice != null && aiData.entryPrice > 0) merged.entryPrice = aiData.entryPrice;
  if (aiData.exitPrice != null && aiData.exitPrice > 0) merged.exitPrice = aiData.exitPrice;
  if (aiData.broker) merged.broker = aiData.broker;
  // Only when the screen showed them; otherwise the trader's own value stays.
  if (aiData.type === "BUY" || aiData.type === "SELL") merged.type = aiData.type;
  if (aiData.expiry) merged.expiryDate = aiData.expiry;
  if (aiData.tradeDate) merged.tradeDate = aiData.tradeDate;
  return merged;
}

// Fields the Vision read adds to a row only when the screen showed them.
function visionRowExtras(aiTrade = {}) {
  return {
    ...(aiTrade.exitPrice != null && aiTrade.exitPrice > 0 ? { exitPrice: aiTrade.exitPrice } : {}),
    ...(aiTrade.type === "BUY" || aiTrade.type === "SELL" ? { type: aiTrade.type } : {}),
    ...(aiTrade.expiry ? { expiryDate: aiTrade.expiry } : {}),
    ...(aiTrade.tradeDate ? { tradeDate: aiTrade.tradeDate } : {}),
    ...(aiTrade.productType === "MTF" ? { isMtf: true } : {}),
  };
}

function mergeIndianAiTrades(parsedTrades = [], aiTrades = [], broker = "") {
  const existingTrades = Array.isArray(parsedTrades) ? parsedTrades : [];
  const incomingTrades = Array.isArray(aiTrades) ? aiTrades : [];

  if (incomingTrades.length === 0) {
    return existingTrades;
  }

  if (existingTrades.length === 0) {
    return incomingTrades.map((trade) => ({
      symbol: trade.underlying || trade.pair?.split(" ")[0] || "",
      strike: trade.strikePrice ?? null,
      optionType: trade.optionType || null,
      quantity: trade.quantity ?? null,
      entryPrice: trade.entryPrice ?? null,
      pnl: trade.profit ?? null,
      broker: trade.broker || broker || "",
      tradeType: isHeldProduct(trade.productType) ? "DELIVERY" : "INTRADAY",
      ...visionRowExtras(trade),
    }));
  }

  return existingTrades.map((trade, index) => {
    const aiTrade = incomingTrades[index];
    if (!aiTrade) {
      return {
        ...trade,
        ...(broker && !trade.broker ? { broker } : {}),
      };
    }

    // AI overrides OCR per-row — AI reads context, OCR regex misses expiry/strike typos
    return {
      ...trade,
      symbol: aiTrade.underlying || aiTrade.pair?.split(" ")[0] || trade.symbol,
      strike: (aiTrade.strikePrice != null && aiTrade.strikePrice > 0) ? aiTrade.strikePrice : trade.strike ?? null,
      optionType: aiTrade.optionType || trade.optionType || null,
      quantity: (aiTrade.quantity != null && aiTrade.quantity > 0) ? aiTrade.quantity : trade.quantity ?? null,
      entryPrice: (aiTrade.entryPrice != null && aiTrade.entryPrice > 0) ? aiTrade.entryPrice : trade.entryPrice ?? null,
      pnl: aiTrade.profit ?? trade.pnl ?? null,
      broker: aiTrade.broker || trade.broker || broker || "",
      tradeType: isHeldProduct(aiTrade.productType) ? "DELIVERY" : (trade.tradeType || "INTRADAY"),
      ...visionRowExtras(aiTrade),
    };
  });
}

function buildIndianTradeFromParsedRow(row = {}, fallbackBroker = "") {
  const symbol = String(row.symbol || "").trim().toUpperCase();
  const optionType = String(row.optionType || "").trim().toUpperCase();
  const strike = row.strike ?? null;
  return {
    pair: symbol && strike != null && optionType ? `${symbol} ${strike} ${optionType}` : null,
    underlying: symbol || null,
    optionType: optionType === "CE" || optionType === "PE" ? optionType : null,
    strikePrice: strike,
    quantity: row.quantity ?? null,
    entryPrice: row.entryPrice ?? null,
    profit: row.pnl ?? null,
    broker: row.broker || fallbackBroker || "",
    tradeType: row.tradeType || "INTRADAY",
  };
}

function inferIndianTradeSubType(data) {
  if (data?.primaryKind === "OPTION" || data?.primaryKind === "EQUITY") return data.primaryKind;
  const rows = [data, ...(Array.isArray(data?.trades) ? data.trades : [])].filter(Boolean);
  if (rows.length === 0) return null;

  const hasOptionSignals = rows.some((row) => {
    const pair = String(row?.pair || "").toUpperCase();
    const optionType = String(row?.optionType || "").toUpperCase();
    return (
      optionType === "CE" ||
      optionType === "PE" ||
      row?.strikePrice != null ||
      /\b(CE|PE|CALL|PUT|FUT)\b/.test(pair)
    );
  });
  if (hasOptionSignals) return "OPTION";

  const hasEquitySignals = rows.some((row) => {
    const instrumentType = String(row?.instrumentType || "").toUpperCase();
    return (
      instrumentType === "EQUITY" ||
      !!row?.stockSymbol ||
      row?.sharesQty != null ||
      row?.exchange === "NSE" ||
      row?.exchange === "BSE"
    );
  });
  if (hasEquitySignals) return "EQUITY";

  return null;
}

// A single option parsedTrade ({ pair, strikePrice, profit }) in the row
// shape the review form reads ({ symbol, strike, pnl }).
function indianOptionRowFromParsedTrade(trade = {}) {
  return {
    symbol: trade.underlying || String(trade.pair || "").split(" ")[0] || "",
    pair: trade.pair || null,
    strike: trade.strikePrice ?? null,
    optionType: trade.optionType || null,
    quantity: trade.quantity ?? null,
    entryPrice: trade.entryPrice ?? null,
    pnl: trade.profit ?? null,
    broker: trade.broker || "",
    tradeType: trade.tradeType || "INTRADAY",
    ...(trade.exitPrice != null && trade.exitPrice > 0 ? { exitPrice: trade.exitPrice } : {}),
    ...(trade.type === "BUY" || trade.type === "SELL" ? { type: trade.type } : {}),
    ...(trade.expiryDate ? { expiryDate: trade.expiryDate } : {}),
    ...(trade.tradeDate ? { tradeDate: trade.tradeDate } : {}),
  };
}

/**
 * A mixed screenshot (options + stocks) keeps every row. The primary kind's
 * rows come first, then the other kind's, each tagged with instrumentType so
 * the review form and the save use the right journal per row.
 */
function withCrossKindRows({ parsedTrade, parsedTrades, crossKindRows, primaryKind, broker = "" }) {
  const extra = Array.isArray(crossKindRows) ? crossKindRows.filter(Boolean) : [];
  if (extra.length === 0) return parsedTrades;

  let base = Array.isArray(parsedTrades) && parsedTrades.length > 0 ? parsedTrades : [];
  if (base.length === 0 && parsedTrade && Object.keys(parsedTrade).length > 0) {
    base = [primaryKind === "EQUITY" ? parsedTrade : indianOptionRowFromParsedTrade(parsedTrade)];
  }
  const primary = base.map((row) => ({ ...row, instrumentType: primaryKind }));

  const other = primaryKind === "EQUITY"
    ? mergeIndianAiTrades([], extra, broker).map((row) => ({ ...row, instrumentType: "OPTION" }))
    : extra.map((row) => mergeEquityAiData({}, row));

  return [...primary, ...other];
}

function isIndianExtractionWeak({ parsedTrade, parsedTrades }) {
  const singleValidation = validateIndianTrade(parsedTrade);
  const multiValidation = validateIndianTrades(parsedTrades);

  if (multiValidation.totalCount > 0) {
    return multiValidation.validCount === 0 || multiValidation.validCount < multiValidation.totalCount;
  }

  return !singleValidation.isValid;
}

function mergeGenericAiData(parsedTrade, aiData) {
  if (!aiData) return parsedTrade;

  // AI overrides OCR — pair names and prices from Gemini are more reliable than regex
  return {
    ...parsedTrade,
    pair: aiData.pair || parsedTrade?.pair || null,
    type: aiData.type || parsedTrade?.type || parsedTrade?.action || null,
    quantity: aiData.quantity ?? parsedTrade?.quantity ?? parsedTrade?.lotSize ?? null,
    lotSize: parsedTrade?.lotSize ?? aiData.quantity ?? null,
    entryPrice: (aiData.entryPrice != null && aiData.entryPrice > 0) ? aiData.entryPrice : parsedTrade?.entryPrice ?? null,
    exitPrice: (aiData.exitPrice != null && aiData.exitPrice > 0) ? aiData.exitPrice : parsedTrade?.exitPrice ?? null,
    profit: aiData.profit ?? parsedTrade?.profit ?? null,
    stopLoss: (aiData.stopLoss != null && aiData.stopLoss > 0) ? aiData.stopLoss : parsedTrade?.stopLoss ?? null,
    takeProfit: (aiData.takeProfit != null && aiData.takeProfit > 0) ? aiData.takeProfit : parsedTrade?.takeProfit ?? null,
    broker: aiData.broker || parsedTrade?.broker || null,
    strikePrice: (aiData.strikePrice != null && aiData.strikePrice > 0) ? aiData.strikePrice : parsedTrade?.strikePrice ?? null,
    optionType: aiData.optionType || parsedTrade?.optionType || null,
    underlying: aiData.underlying || parsedTrade?.underlying || null,
  };
}

function isStrongForexOcrTrade(trade) {
  if (!trade || typeof trade !== "object") return false;
  const hasPair = Boolean(trade.pair);
  const hasAction = Boolean(normalizeTradeType(trade.type || trade.action));
  const hasLot = Number.isFinite(Number(trade.lotSize ?? trade.quantity)) && Number(trade.lotSize ?? trade.quantity) > 0;
  const hasEntry = Number.isFinite(Number(trade.entryPrice)) && Number(trade.entryPrice) > 0;
  const hasExit = Number.isFinite(Number(trade.exitPrice)) && Number(trade.exitPrice) > 0;
  const hasPnl = trade.profit != null && Number.isFinite(Number(trade.profit));
  return hasPair && hasAction && hasLot && hasEntry && hasExit && hasPnl;
}

function shouldPreferForexOcrRows(ocrTrades, visionTrades, visionTrade) {
  const strongOcrTrades = Array.isArray(ocrTrades) ? ocrTrades.filter(isStrongForexOcrTrade) : [];
  if (strongOcrTrades.length === 0) return false;

  const strongVisionTrades = Array.isArray(visionTrades) ? visionTrades.filter(isStrongForexOcrTrade) : [];
  if (strongOcrTrades.length > 1 && strongOcrTrades.length >= strongVisionTrades.length) return true;

  const ocrPair = String(strongOcrTrades[0]?.pair || "").toUpperCase();
  const visionPair = String(visionTrade?.pair || strongVisionTrades[0]?.pair || "").toUpperCase();
  return Boolean(ocrPair && visionPair && ocrPair !== visionPair);
}

function addForexBrokerHint(trade, broker) {
  if (!trade) return trade;
  return {
    ...trade,
    broker: trade.broker || broker || "",
  };
}

function omitUndefinedFields(obj) {
  return Object.fromEntries(
    Object.entries(obj).filter(([, value]) => value !== undefined)
  );
}

function buildTradeUpdate({
  trade,
  parsedTrade,
  parsedTrades,
  extractedText,
  aiRawResponse,
  confidenceScore,
  isValid,
  needsReview,
  validationFailures,
}) {
  const resolvedTradeDate = parsedTrade?.tradeDate || trade.tradeDate;
  const tradeDateUpdate = resolvedTradeDate
    ? { tradeDate: resolvedTradeDate, effectiveTradeDate: resolvedTradeDate }
    : {};

  return omitUndefinedFields({
    pair: parsedTrade?.pair || trade.pair || undefined,
    type: normalizeTradeType(parsedTrade?.type || parsedTrade?.action) || trade.type || undefined,
    quantity: parsedTrade?.quantity ?? trade.quantity ?? undefined,
    lotSize: parsedTrade?.lotSize ?? trade.lotSize ?? undefined,
    entryPrice: parsedTrade?.entryPrice ?? trade.entryPrice ?? undefined,
    exitPrice: parsedTrade?.exitPrice ?? trade.exitPrice ?? undefined,
    stopLoss: parsedTrade?.stopLoss ?? trade.stopLoss ?? undefined,
    takeProfit: parsedTrade?.takeProfit ?? trade.takeProfit ?? undefined,
    profit: parsedTrade?.profit ?? trade.profit ?? undefined,
    commission: parsedTrade?.commission ?? trade.commission ?? undefined,
    swap: parsedTrade?.swap ?? trade.swap ?? undefined,
    balance: parsedTrade?.balance ?? trade.balance ?? undefined,
    session: parsedTrade?.session ?? trade.session ?? undefined,
    ...tradeDateUpdate,
    broker: parsedTrade?.broker || trade.broker || "",
    segment: parsedTrade?.segment || trade.segment || "",
    instrumentType: parsedTrade?.instrumentType || trade.instrumentType || "",
    strikePrice: parsedTrade?.strikePrice ?? trade.strikePrice ?? undefined,
    expiryDate: parsedTrade?.expiryDate || trade.expiryDate || "",
    // Equity intraday fields
    stockSymbol: parsedTrade?.stockSymbol || trade.stockSymbol || undefined,
    exchange: parsedTrade?.exchange || trade.exchange || undefined,
    sharesQty: parsedTrade?.sharesQty ?? trade.sharesQty ?? undefined,
    sector: parsedTrade?.sector || trade.sector || undefined,
    tradeType: parsedTrade?.tradeType || trade.tradeType || undefined,
    tradeSubType: trade.tradeSubType || undefined,
    extractedText: truncateField(extractedText, MAX_OCR_TEXT_LENGTH),
    rawOCRText: truncateField(extractedText, MAX_OCR_TEXT_LENGTH),
    aiRawResponse: truncateField(aiRawResponse, MAX_AI_RESPONSE_LENGTH),
    extractionConfidence: confidenceScore ?? 0,
    isValid,
    needsReview,
    parsedData: capJsonPayload({
      parsedTrade,
      validation: {
        isValid,
        failures: validationFailures,
        confidenceScore: confidenceScore ?? 0,
      },
      ...(Array.isArray(parsedTrades) && parsedTrades.length > 0 ? { parsedTrades } : {}),
    }, MAX_PARSED_DATA_BYTES),
    status: "completed",
    error: needsReview ? (validationFailures.join(", ") || "Needs manual review") : null,
    processedAt: new Date(),
  });
}

async function logExtraction({ trade, extractedText, parsedTrade, parsedTrades, aiUsed, errorMessage, broker = "", extractionConfidence = 0, needsReview = true }) {
  try {
    await ExtractionLog.create({
      user: trade.user,
      imageUrl: trade.imageUrl || trade.screenshot || trade.uploadedImage?.imageUrl,
      marketType: trade.marketType || "Forex",
      broker,
      extractionConfidence,
      needsReview,
      extractedText,
      parsedData: capJsonPayload(
        parsedTrades && parsedTrades.length > 0 ? { parsedTrade, parsedTrades } : parsedTrade,
        MAX_PARSED_DATA_BYTES
      ),
      isSuccess: !errorMessage,
      aiUsed: !!aiUsed,
      errorMessage: errorMessage || undefined,
    });
    logger.info(`Extraction log saved | tradeId=${trade._id}`, {
      tradeId: trade._id,
      success: !errorMessage,
      aiUsed,
    });
  } catch (error) {
    logger.error("Failed to save extraction log", {
      error: error.message,
      stack: error.stack,
      tradeId: trade._id,
    });
  }
}

async function findTradeWithRetry(tradeId) {
  const delays = [500, 1000, 2000];
  for (const delay of delays) {
    const trade = await Trade.findById(tradeId);
    if (trade) return trade;
    await new Promise((r) => setTimeout(r, delay));
  }
  return Trade.findById(tradeId);
}

async function processTradeUpload({
  tradeId,
  ocrJobId,
  imageUrl,
  imagePath,
  jobId,
  attempt = 1,
  tradeRecord = null,
  persistTrade = true,
  checkCancellation = null,
}) {
  const processingId = tradeId || ocrJobId || tradeRecord?._id?.toString?.() || jobId || "unknown";
  if (persistTrade && !tradeId) {
    const error = new Error("OCR payload missing tradeId");
    error.code = "OCR_INVALID_PAYLOAD";
    error.nonRetryable = true;
    throw error;
  }
  if (!persistTrade && !tradeRecord) {
    const error = new Error("OCR payload missing OCR job record");
    error.code = "OCR_INVALID_PAYLOAD";
    error.nonRetryable = true;
    throw error;
  }
  tradeId = processingId;

  const trade = tradeRecord || await findTradeWithRetry(tradeId);
  if (!trade) {
    const error = new Error(persistTrade ? "Trade not found" : "OCR job not found");
    error.code = persistTrade ? "TRADE_NOT_FOUND" : "OCR_JOB_NOT_FOUND";
    error.nonRetryable = true;
    throw error;
  }

  const sourceImage =
    imageUrl ||
    imagePath ||
    trade.imageUrl ||
    trade.screenshot ||
    trade.uploadedImage?.imageUrl;
  if (!sourceImage) {
    const error = new Error("No image URL available for OCR processing");
    error.code = "OCR_INVALID_PAYLOAD";
    error.nonRetryable = true;
    throw error;
  }

  await runCancellationCheck(checkCancellation, "before-status-update");

  if (persistTrade) {
    await Trade.findByIdAndUpdate(tradeId, {
      status: "processing",
      ocrJobId: jobId || trade.ocrJobId || tradeId,
      ocrAttempts: attempt,
      processingStartedAt: trade.processingStartedAt || new Date(),
      error: null,
    });
  }

  return withTimeout((async () => {
    const marketType = trade.marketType || "Forex";
    let tradeSubType = trade.tradeSubType || "OPTION";
    let isEquityIntraday = marketType === "Indian_Market" && tradeSubType === "EQUITY";
    let extractedText = "";
    let ocrSkipped = false;
    let ocrImageBuffer = null;
    let ocrImageMimeType = "image/jpeg";
    let imageQuality = null;
    let imageHash = "";

    await runCancellationCheck(checkCancellation, "before-ocr");
    try {
      const downloadedImage = await downloadImageBuffer(sourceImage);
      imageQuality = await analyzeImageQuality(downloadedImage.buffer);
      if (!imageQuality.acceptable) {
        const qualityError = new Error(
          "Screenshot quality is poor. Please upload a clear, uncropped screenshot with the complete trade details visible."
        );
        qualityError.code = "IMAGE_QUALITY_TOO_LOW";
        qualityError.nonRetryable = true;
        qualityError.details = imageQuality;
        throw qualityError;
      }

      imageHash = extractionCache.imageHash(downloadedImage.buffer);
      const cachedOcr = await extractionCache.get(processingId, imageHash, "ocr");
      let ocrResult;
      if (cachedOcr && typeof cachedOcr.text === "string") {
        logger.info(`OCR: reusing cached text from an earlier attempt | tradeId=${processingId}`, { tradeId: processingId });
        ocrResult = { text: cachedOcr.text, buffer: downloadedImage.buffer, mimeType: downloadedImage.mimeType };
      } else {
        ocrResult = await runOcrWithRetry(sourceImage, downloadedImage, { userId: trade.user, operationId: processingId });
        if (!ocrResult.ocrFailed && ocrResult.text) {
          await extractionCache.set(processingId, imageHash, "ocr", { text: ocrResult.text });
        }
      }
      await runCancellationCheck(checkCancellation, "after-ocr");
      extractedText = ocrResult.text;
      ocrImageBuffer = ocrResult.buffer;
      ocrImageMimeType = ocrResult.mimeType;
      if (ocrResult.ocrFailed) {
        ocrSkipped = true;
        logger.warn(`OCR text extraction failed | tradeId=${processingId} | image buffer retained for Gemini Vision`, { tradeId: processingId });
      }
    } catch (error) {
      if (error.code === "IMAGE_QUALITY_TOO_LOW") throw error;
      // Image download itself failed — no buffer available
      ocrSkipped = true;
      logger.warn(`OCR failed (image unreachable) | tradeId=${processingId} | falling back to AI-only extraction`, {
        tradeId: processingId,
        reason: error.message,
      });
    }

    // Not const: the last-resort Tesseract pass below can still recover text
    // after Gemini Vision fails, and these three describe that text.
    let cleanedText = cleanOcrText(extractedText);
    await runCancellationCheck(checkCancellation, "before-parsing");
    // Treat as weak if OCR was skipped or produced too little text
    let weakOcr = ocrSkipped || isWeakOcrText(cleanedText);
    let broker = detectIntelligentBroker(
      cleanedText,
      detectBrokerPattern(cleanedText, trade.broker || undefined)
    );
    const marketDetection = detectMarket(cleanedText);
    const mismatch = marketMismatchMessage(marketType, marketDetection.market);
    if (mismatch && marketDetection.confidence >= 60) {
      const marketError = new Error(mismatch);
      marketError.code = "WRONG_MARKET_TYPE";
      marketError.nonRetryable = true;
      marketError.details = marketDetection;
      throw marketError;
    }

    logger.info(`OCR output | tradeId=${processingId}`, {
      tradeId: processingId,
      textLength: cleanedText.length,
      broker,
      weakOcr: weakOcr,
    });
    if (marketType === "Indian_Market" && !isEquityIntraday) {
      logIndianOptionExtractionDebug({ tradeId, stage: "ocr-output", cleanedText });
    }

    if (cleanedText.length < 1000) {
      logger.debug(`OCR text preview | tradeId=${tradeId}`, { text: cleanedText });
    } else {
      logger.debug(`OCR text preview | tradeId=${tradeId}`, { text: cleanedText.slice(0, 1000) });
    }

    // Early rejection: if OCR produced text but it contains zero trading signals,
    // this is almost certainly not a trade screenshot. Skip AI (saves API credits)
    // and reject immediately with a clear error.
    if (!ocrSkipped && !isTradeRelatedContent(cleanedText, marketType)) {
      logger.warn(`Non-trade image detected (no trading keywords) | tradeId=${tradeId}`, { tradeId, textLength: cleanedText.length });
      if (!persistTrade) {
        const err = new Error("Image does not appear to be a trade screenshot. Please upload a screenshot from your broker platform.");
        err.code = "NOT_A_TRADE_IMAGE";
        throw err;
      }
      await rejectNonTradeImage(tradeId, trade, "Image does not appear to be a trade screenshot. Please upload a screenshot from your broker platform.");
      return { tradeId, status: "failed", reason: "NOT_A_TRADE_IMAGE" };
    }

    let aiData = null;
    let aiRawResponse = "";
    let parsedTrade = {};
    let parsedTrades = [];
    let geminiVisionUsed = false;
    // Rows of the other Indian kind on the same screenshot (options next to
    // stocks). Added back after validation, which checks the primary kind only.
    let crossKindRows = [];
    let quality = null;

    if (!weakOcr) {
      if (isEquityIntraday) {
        parsedTrade = safeParseEquityTrade(cleanedText, { broker });
        parsedTrades = safeParseEquityTrades(cleanedText, { broker });
      } else if (marketType === "Indian_Market") {
        parsedTrade = safeParseIndianTrade(cleanedText, { broker });
        parsedTrades = safeParseTradesFromOCR(cleanedText, { broker });
      } else {
        const { data: parsed, error: parseError } = safeParseTrade(cleanedText);
        if (parseError || !parsed) {
          logger.warn("OCR parse error or empty result", { parseError });
          parsedTrade = {};
        } else {
          parsedTrade = parsed;
        }
        parsedTrades = safeParseForexTradesFromOCR(cleanedText);
      }

      logExtractedTrades({ tradeId, stage: "OCR-first extraction", parsedTrade, parsedTrades });
      if (marketType === "Indian_Market" && !isEquityIntraday) {
        logIndianOptionExtractionDebug({
          tradeId,
          stage: "ocr-first",
          cleanedText,
          parsedTrade,
          parsedTrades,
        });
      }
    }

    quality = marketType === "Indian_Market"
      ? calculateIndianConfidenceScore({ parsedTrade, parsedTrades, ocrText: cleanedText, broker })
      : calculateConfidenceScore({ parsedTrade, ocrText: cleanedText });

    const shouldAttemptGeminiVision =
      weakOcr ||
      (marketType === "Indian_Market" ? isIndianExtractionWeak({ parsedTrade, parsedTrades }) : false) ||
      !quality.validation.isValid ||
      quality.isLowConfidence;

    logger.info(`OCR-first confidence score | tradeId=${tradeId}`, {
      tradeId,
      score: quality.score,
      isValid: quality.validation.isValid,
      isLowConfidence: quality.isLowConfidence,
      shouldAttemptGeminiVision,
    });

    // ── Primary extraction: Gemini Vision reads the image directly ──────────
    // Runs on every upload regardless of OCR quality. Direct image → JSON is
    // more accurate than OCR text → AI because it avoids all OCR corruption.
    // One attempt: the call is hedged inside extractTradeWithGeminiVision (a
    // backup request goes out if the first hangs), so a second full attempt
    // here would only double the wait when Gemini is genuinely down.
    if (shouldAttemptGeminiVision) {
    try {
      let visionData = null;
      for (let vAttempt = 1; vAttempt <= GEMINI_VISION_ATTEMPTS; vAttempt++) {
        await runCancellationCheck(checkCancellation, "before-gemini-vision");
        try {
          const visionStage = `vision:${modelFor("trade_vision")}:${marketType}:${tradeSubType}:${broker || ""}`;
          visionData = await extractionCache.get(processingId, imageHash, visionStage);
          if (visionData) {
            logger.info(`Gemini Vision: reusing cached result from an earlier attempt | tradeId=${tradeId}`, { tradeId });
          } else {
            visionData = await withTimeout(
              // Indian screenshots get a careful second read inside this
              // call when the first one fails the sanity checks.
              extractTradeFromImage(sourceImage, {
                marketType,
                tradeSubType,
                imageBuffer: ocrImageBuffer,
                imageMimeType: ocrImageMimeType,
                brokerHint: broker,
                userId: trade.user,
                operationId: processingId,
                budgetMs: AI_TIMEOUT_MS,
              }),
              "Gemini Vision timeout",
              AI_TIMEOUT_MS
            );
            if (visionData) await extractionCache.set(processingId, imageHash, visionStage, visionData);
          }
          await runCancellationCheck(checkCancellation, "after-gemini-vision");
          if (visionData) break;
          logger.warn(`Gemini Vision returned null | tradeId=${tradeId} | attempt=${vAttempt}`, { tradeId, vAttempt });
        } catch (vErr) {
          if (vErr.code === "WRONG_MARKET_TYPE") throw vErr;
          logger.warn(`Gemini Vision attempt ${vAttempt} failed | tradeId=${tradeId}`, { tradeId, vAttempt, error: vErr.message });
          if (vAttempt === GEMINI_VISION_ATTEMPTS) visionData = null;
        }
      }

      if (visionData) {
        if (marketType === "Indian_Market") {
          const inferredSubType = inferIndianTradeSubType(visionData);
          if (inferredSubType && inferredSubType !== tradeSubType) {
            logger.warn(`Indian subtype mismatch corrected by AI | tradeId=${tradeId}`, {
              tradeId,
              requestedSubType: tradeSubType,
              inferredSubType,
            });
            tradeSubType = inferredSubType;
            isEquityIntraday = tradeSubType === "EQUITY";
          }
        }

        aiData = visionData;
        aiRawResponse = visionData.rawResponse || "";
        crossKindRows = marketType === "Indian_Market" && Array.isArray(visionData.otherTrades) ? visionData.otherTrades : [];
        geminiVisionUsed = true;
        logger.info(`Gemini Vision primary extraction succeeded | tradeId=${tradeId}`, { tradeId, marketType });

        if (isEquityIntraday) {
          const ocrEquityTrade = safeParseEquityTrade(cleanedText, { broker });
          // On a mixed screen OCR can read "NIFTY 23500 PE" as a stock line;
          // drop those so OCR rows stay aligned with the Vision stock rows.
          const ocrEquityTrades = crossKindRows.length > 0
            ? safeParseEquityTrades(cleanedText, { broker }).filter((t) => !looksLikeIndexOrOption(t))
            : safeParseEquityTrades(cleanedText, { broker });
          parsedTrade = mergeEquityAiData(ocrEquityTrade, aiData);
          parsedTrades = ocrEquityTrades.length > 0
            ? ocrEquityTrades.map((t, index) => mergeEquityAiData(t, aiData?.trades?.[index] || {}))
            : Array.isArray(aiData?.trades) ? aiData.trades.map((t) => mergeEquityAiData(ocrEquityTrade, t)) : [];
          if (parsedTrades.length > 0) parsedTrade = parsedTrades[0];
        } else if (marketType === "Indian_Market") {
          parsedTrade = mergeIndianAiData({}, aiData);
          parsedTrades = mergeIndianAiTrades([], aiData?.trades || [], broker || aiData.broker || "");
        } else {
          parsedTrade = mergeGenericAiData({}, aiData);
          parsedTrades = Array.isArray(aiData?.trades) && aiData.trades.length > 0
            ? aiData.trades.map((t) => mergeGenericAiData({}, t))
            : [];

          const ocrForexTrades = safeParseForexTradesFromOCR(cleanedText);
          if (shouldPreferForexOcrRows(ocrForexTrades, parsedTrades, parsedTrade)) {
            logger.warn(`Forex OCR override applied over Gemini Vision | tradeId=${tradeId}`, {
              tradeId,
              ocrCount: ocrForexTrades.length,
              visionCount: parsedTrades.length,
              ocrFirstPair: ocrForexTrades[0]?.pair || null,
              visionPair: parsedTrade?.pair || null,
            });
            parsedTrades = ocrForexTrades.map((t) => addForexBrokerHint(t, aiData?.broker || broker));
            parsedTrade = parsedTrades[0];
            geminiVisionUsed = false;
          }
        }

        logExtractedTrades({ tradeId, stage: "Gemini Vision extraction", parsedTrade, parsedTrades });
        if (marketType === "Indian_Market" && !isEquityIntraday) {
          logIndianOptionExtractionDebug({
            tradeId,
            stage: "gemini-vision",
            cleanedText,
            aiRawResponse,
            parsedTrade,
            parsedTrades,
          });
        }
      }
    } catch (err) {
      if (err.code === "WRONG_MARKET_TYPE") throw err;
      logger.warn(`Gemini Vision step error | tradeId=${tradeId}`, { error: err.message });
    }
    }

    // ── Last-resort OCR (Tesseract) ────────────────────────────────────────
    // runOcrWithRetry skips Tesseract whenever a Gemini key is configured, to
    // keep it off the latency path. That is right until Gemini Vision fails:
    // then there is no text, nothing downstream can parse or cross-check, and
    // the run has no fallback left. Doing it here instead of up front costs
    // nothing on the happy path and only runs when we would otherwise have
    // nothing at all.
    if (!geminiVisionUsed && !cleanedText.trim() && ocrImageBuffer) {
      try {
        await runCancellationCheck(checkCancellation, "before-last-resort-ocr");
        logger.info(`Last-resort Tesseract OCR | tradeId=${tradeId} | Gemini Vision produced nothing`, { tradeId });
        const lateText = await withTimeout(extractText(ocrImageBuffer), "Tesseract OCR timeout", OCR_TIMEOUT_MS);
        await runCancellationCheck(checkCancellation, "after-last-resort-ocr");
        cleanedText = cleanOcrText(lateText);
        if (cleanedText.trim()) {
          weakOcr = isWeakOcrText(cleanedText);
          broker = detectIntelligentBroker(cleanedText, detectBrokerPattern(cleanedText, trade.broker || undefined));
          logger.info(`Last-resort Tesseract OCR recovered text | tradeId=${tradeId}`, {
            tradeId,
            textLength: cleanedText.length,
            weakOcr,
            broker,
          });
        }
      } catch (error) {
        // A cancellation must abort the run, not be logged as an OCR failure.
        if (error.code === "OCR_JOB_CANCELLED") throw error;
        logger.warn(`Last-resort Tesseract OCR failed | tradeId=${tradeId}`, { tradeId, error: error.message });
      }
    }

    // ── OCR-based parsing (runs when Gemini Vision unavailable or failed) ───
    if (!geminiVisionUsed && Object.keys(parsedTrade || {}).length === 0 && parsedTrades.length === 0) {
      if (isEquityIntraday && !weakOcr) {
        parsedTrade = safeParseEquityTrade(cleanedText, { broker });
        parsedTrades = safeParseEquityTrades(cleanedText, { broker });
      } else if (marketType === "Indian_Market" && !weakOcr) {
        parsedTrade = safeParseIndianTrade(cleanedText, { broker });
        parsedTrades = safeParseTradesFromOCR(cleanedText, { broker });
      } else if (!weakOcr) {
        const { data: parsed, error: parseError } = safeParseTrade(cleanedText);
        if (parseError || !parsed) {
          logger.warn("OCR parse error or empty result", { parseError });
          parsedTrade = {};
        } else {
          parsedTrade = parsed;
        }
        parsedTrades = safeParseForexTradesFromOCR(cleanedText);
      } else {
        logger.warn(`Weak OCR detected | tradeId=${tradeId} | switching to text AI fallback`, {
          tradeId,
          textLength: cleanedText.length,
        });
      }

      logExtractedTrades({ tradeId, stage: "OCR-based extraction", parsedTrade, parsedTrades });
      if (marketType === "Indian_Market" && !isEquityIntraday) {
        logIndianOptionExtractionDebug({
          tradeId,
          stage: "ocr-parsed",
          cleanedText,
          parsedTrade,
          parsedTrades,
        });
      }
    }

    if (marketType === "Indian_Market" && !isEquityIntraday && !weakOcr) {
      const ocrParsedTrade = safeParseIndianTrade(cleanedText, { broker });
      const ocrParsedTrades = safeParseTradesFromOCR(cleanedText, { broker });
      const hasOcrMultiOptions = Array.isArray(ocrParsedTrades) && ocrParsedTrades.length > 1;
      const hasVisionMultiOptions = Array.isArray(parsedTrades) && parsedTrades.length > 1;

      // Only let OCR override Vision when OCR found more trades AND every one of those
      // trades has a valid symbol + strike + optionType. A partial OCR result (missing
      // strike or CE/PE) is worse than a single-trade Vision result — don't clobber it.
      const ocrTradesAreValid = Array.isArray(ocrParsedTrades) &&
        ocrParsedTrades.every((t) => t.symbol && t.strike > 0 && (t.optionType === "CE" || t.optionType === "PE"));

      if (hasOcrMultiOptions && !hasVisionMultiOptions && ocrTradesAreValid) {
        logger.warn(`Indian options OCR override applied (validated) | tradeId=${tradeId}`, {
          tradeId,
          ocrCount: ocrParsedTrades.length,
          visionCount: Array.isArray(parsedTrades) ? parsedTrades.length : 0,
        });

        parsedTrades = mergeIndianAiTrades(ocrParsedTrades, aiData?.trades || [], broker || aiData?.broker || "");
        parsedTrade = mergeIndianAiData(
          ocrParsedTrade,
          buildIndianTradeFromParsedRow(parsedTrades[0], broker || aiData?.broker || "")
        );
        geminiVisionUsed = false;
      } else if (hasOcrMultiOptions && !hasVisionMultiOptions && !ocrTradesAreValid) {
        logger.warn(`Indian options OCR override skipped — OCR trades failed validation | tradeId=${tradeId}`, {
          tradeId,
          ocrCount: ocrParsedTrades.length,
          invalidTrades: ocrParsedTrades.filter((t) => !t.symbol || !t.strike || !t.optionType).length,
        });
      } else if ((!parsedTrade?.pair || !parsedTrade?.optionType || parsedTrade?.strikePrice == null) && ocrParsedTrade?.pair) {
        parsedTrade = mergeIndianAiData(ocrParsedTrade, aiData);
        if ((!parsedTrades || parsedTrades.length === 0) && ocrParsedTrades.length > 0) {
          parsedTrades = mergeIndianAiTrades(ocrParsedTrades, aiData?.trades || [], broker || aiData?.broker || "");
        }
      }
    }

    quality = marketType === "Indian_Market"
      ? calculateIndianConfidenceScore({ parsedTrade, parsedTrades, ocrText: cleanedText, broker })
      : calculateConfidenceScore({ parsedTrade, ocrText: cleanedText });

    logger.info(`Confidence score | tradeId=${tradeId}`, {
      tradeId,
      score: quality.score,
      isValid: quality.validation.isValid,
      isLowConfidence: quality.isLowConfidence,
      source: geminiVisionUsed ? "gemini-vision" : "ocr",
    });

    // ── Text AI fallback (only when Gemini Vision failed AND quality is low) ─
    // Requires real OCR text. The text prompts carry a worked example, and a
    // model handed nothing to read returns that example as if it were the
    // answer — which is how a NAS100 screenshot came back as the EURUSD
    // sample trade. With no text there is nothing to extract, so failing here
    // is correct: the near-zero confidence gate below turns it into "couldn't
    // read this screenshot" instead of a fabricated trade.
    const hasOcrTextToRead = cleanedText.trim().length >= MIN_USABLE_OCR_CHARS;
    const shouldUseTextAi =
      !geminiVisionUsed &&
      hasOcrTextToRead &&
      (weakOcr ||
        (marketType === "Indian_Market" ? isIndianExtractionWeak({ parsedTrade, parsedTrades }) : false) ||
        !quality.validation.isValid ||
        quality.isLowConfidence);

    if (!geminiVisionUsed && !hasOcrTextToRead) {
      logger.warn(`Text AI fallback skipped — no OCR text to read | tradeId=${tradeId}`, {
        tradeId,
        textLength: cleanedText.trim().length,
      });
    }

    await runCancellationCheck(checkCancellation, "before-text-ai-decision");
    if (shouldUseTextAi) {
      try {
        await runCancellationCheck(checkCancellation, "before-text-ai");
        const textStage = `text:${modelFor("trade_text")}:${marketType}:${tradeSubType}:${extractionCache.imageHash(Buffer.from(cleanedText))}`;
        aiData = await extractionCache.get(processingId, imageHash, textStage);
        if (aiData) {
          logger.info(`Text AI: reusing cached result from an earlier attempt | tradeId=${tradeId}`, { tradeId });
        } else {
          aiData = await runAiWithRetry({
          marketType,
          tradeSubType,
          text: cleanedText,
          includeRawResponse: true,
          brokerHint: broker,
          userId: trade.user,
          operationId: processingId,
          expectedMultiple: marketType === "Indian_Market" && (isEquityIntraday ? /INTRADAY|POSITIONS|HOLDINGS|CLOSED/i.test(cleanedText) : ((parsedTrades && parsedTrades.length > 1) || /POSITIONS|HOLDINGS|CLOSED/i.test(cleanedText))),
          });
          if (aiData) await extractionCache.set(processingId, imageHash, textStage, aiData);
        }
        await runCancellationCheck(checkCancellation, "after-text-ai");
        aiRawResponse = aiData?.rawResponse || "";

        if (aiRawResponse.length < 1000) {
          logger.info(`Text AI output | tradeId=${tradeId}`, { response: aiRawResponse });
        } else {
          logger.info(`Text AI output | tradeId=${tradeId}`, { response: aiRawResponse.slice(0, 1000) });
        }

        if (isEquityIntraday) {
          const ocrEquityTrade = safeParseEquityTrade(cleanedText, { broker });
          const ocrEquityTrades = safeParseEquityTrades(cleanedText, { broker });
          parsedTrade = mergeEquityAiData(ocrEquityTrade, aiData);
          parsedTrades = ocrEquityTrades.length > 0
            ? ocrEquityTrades.map((t, index) => mergeEquityAiData(t, aiData?.trades?.[index] || {}))
            : Array.isArray(aiData?.trades) && aiData.trades.length > 1
            ? aiData.trades.map((t) => mergeEquityAiData(ocrEquityTrade, t))
            : [];
          if (parsedTrades.length > 0) parsedTrade = parsedTrades[0];
        } else if (marketType === "Indian_Market") {
          parsedTrade = mergeIndianAiData(safeParseIndianTrade(cleanedText, { broker }), aiData);
          parsedTrades = mergeIndianAiTrades(
            safeParseTradesFromOCR(cleanedText, { broker }),
            aiData?.trades || [],
            broker
          );
        } else {
          // safeParseTrade returns a { data, error } envelope — merging the
          // envelope itself dropped every OCR-parsed field on the floor and
          // left the AI's values unchallenged.
          parsedTrade = mergeGenericAiData(safeParseTrade(cleanedText).data || {}, aiData);
          parsedTrades = safeParseForexTradesFromOCR(cleanedText);
        }

        logExtractedTrades({ tradeId, stage: "Text AI extraction", parsedTrade, parsedTrades });
        if (marketType === "Indian_Market" && !isEquityIntraday) {
          logIndianOptionExtractionDebug({
            tradeId,
            stage: "text-ai",
            cleanedText,
            aiRawResponse,
            parsedTrade,
            parsedTrades,
          });
        }
      } catch (error) {
        logger.error(`AI failure | tradeId=${tradeId}`, {
          tradeId,
          reason: error.message,
          stack: error.stack,
        });
        throw error;
      }

      quality = marketType === "Indian_Market"
        ? calculateIndianConfidenceScore({ parsedTrade, parsedTrades, ocrText: cleanedText, broker })
        : calculateConfidenceScore({ parsedTrade, ocrText: cleanedText });

      logger.info(`Confidence score after text AI | tradeId=${tradeId}`, {
        tradeId,
        score: quality.score,
        isValid: quality.validation.isValid,
      });
    }

    const finalValidation = marketType === "Indian_Market"
      ? validateIndianTrade(parsedTrade)
      : validateExtractedTrade(parsedTrade);
    await runCancellationCheck(checkCancellation, "before-validation-save");
    if (!finalValidation.isValid) {
      logger.warn(`Validation failed after processing | tradeId=${tradeId}`, {
        tradeId,
        failures: finalValidation.failures.join("; "),
      });
    }

    const multiIndianValidation = marketType === "Indian_Market" ? validateIndianTrades(parsedTrades) : null;
    if (marketType === "Indian_Market" && multiIndianValidation && !multiIndianValidation.isValid) {
      logger.warn(`Indian multi-trade validation | tradeId=${tradeId}`, {
        tradeId,
        validCount: multiIndianValidation.validCount,
        totalCount: multiIndianValidation.totalCount,
        isValid: multiIndianValidation.isValid,
      });
    }

    if (marketType === "Indian_Market" && crossKindRows.length > 0) {
      parsedTrades = withCrossKindRows({
        parsedTrade,
        parsedTrades,
        crossKindRows,
        primaryKind: isEquityIntraday ? "EQUITY" : "OPTION",
        broker: broker || aiData?.broker || "",
      });
      logger.info(`Mixed Indian screenshot: kept rows of both kinds | tradeId=${tradeId}`, {
        tradeId,
        total: parsedTrades.length,
        otherKind: crossKindRows.length,
      });
    }

    // Post-pipeline rejection: if confidence is still near-zero after both OCR + AI,
    // the image is very likely unrelated to trading (e.g. AI also couldn't find anything).
    // Distinct from needsReview (score 10–60) which is a blurry/partial trade screenshot.
    if (quality.score <= CONFIDENCE_ZONES.rejectMax) {
      logger.warn(`Near-zero confidence after full pipeline | tradeId=${tradeId} | score=${quality.score}`, { tradeId, score: quality.score });
      if (!persistTrade) {
        const err = new Error("Could not extract any trade data from this image. Please upload a clear screenshot from your broker platform.");
        err.code = "NOT_A_TRADE_IMAGE";
        throw err;
      }
      await rejectNonTradeImage(tradeId, trade, "Could not extract any trade data from this image. Please upload a clear screenshot from your broker platform.");
      return { tradeId, status: "failed", reason: "NOT_A_TRADE_IMAGE" };
    }

    const needsReview =
      !finalValidation.isValid ||
      quality.score <= CONFIDENCE_ZONES.reviewMax ||
      (marketType === "Indian_Market" && multiIndianValidation && !multiIndianValidation.isValid);

    const confidenceReport = buildConfidenceReport({
      quality: imageQuality,
      broker,
      marketDetection: {
        ...marketDetection,
        requestedMarket: marketType,
        matches: !mismatch,
      },
      extractionScore: quality.score,
      validation: finalValidation,
      trades: Array.isArray(parsedTrades) && parsedTrades.length ? parsedTrades : [parsedTrade],
    });

    logExtractedTrades({
      tradeId,
      stage: "Final extraction",
      parsedTrade,
      parsedTrades,
    });
    if (marketType === "Indian_Market" && !isEquityIntraday) {
      logIndianOptionExtractionDebug({
        tradeId,
        stage: "final",
        cleanedText,
        aiRawResponse,
        parsedTrade,
        parsedTrades,
      });
    }

    if (!persistTrade) {
      await runCancellationCheck(checkCancellation, "before-result-return");
      const resultJobId = ocrJobId || tradeRecord?._id?.toString?.() || jobId || processingId;
      await logExtraction({
        trade,
        extractedText: cleanedText,
        parsedTrade,
        parsedTrades,
        aiUsed: !!aiData,
        broker: broker || aiData?.broker || parsedTrade?.broker || "",
        extractionConfidence: confidenceReport.score,
        needsReview: needsReview || confidenceReport.decision !== "AUTO_APPROVED",
      });
      return {
        jobId: resultJobId,
        status: "completed",
        parsedTrade,
        parsedTrades,
        data: {
          parsedData: { parsedTrade, parsedTrades },
          parsedTrade,
          parsedTrades,
          imageUrl: sourceImage,
          screenshot: sourceImage,
          extractedText: cleanedText,
          marketType,
          tradeSubType: marketType === "Indian_Market" ? tradeSubType : trade.tradeSubType || "",
          brokerType: broker || aiData?.broker || parsedTrade?.broker || null,
          detectedMarket: marketDetection.market,
          imageQuality,
          extractionConfidence: confidenceReport.score,
          confidenceReport,
          needsReview: needsReview || confidenceReport.decision !== "AUTO_APPROVED",
          validation: {
            isValid: finalValidation.isValid,
            failures: finalValidation.failures,
            confidenceScore: confidenceReport.score,
          },
        },
      };
    }

    // Legacy compatibility: if an old queue item points at a temporary trade,
    // the user will create individual trades from the frontend after reviewing.
    const isMultiTrade = Array.isArray(parsedTrades) && parsedTrades.length > 1;
    await runCancellationCheck(checkCancellation, "before-trade-write");

    if (isMultiTrade) {
      const bridgePayload = {
        jobId: trade.ocrJobId || tradeId,
        status: "completed",
        attemptsMade: attempt || trade.ocrAttempts || 0,
        error: null,
        data: {
          parsedData: { parsedTrade, parsedTrades },
          parsedTrade,
          parsedTrades,
          imageUrl: trade.imageUrl || trade.screenshot || "",
          screenshot: trade.screenshot || trade.imageUrl || "",
          extractedText: cleanedText,
          marketType: trade.marketType || "Forex",
          tradeSubType: marketType === "Indian_Market" ? tradeSubType : trade.tradeSubType || "",
        },
      };
      const statusBridgeKey = buildCacheKey("trade_status_bridge", trade.user?.toString(), tradeId);
      await setCache(
        statusBridgeKey,
        bridgePayload,
        24 * 60 * 60
      );
      await Trade.findByIdAndDelete(tradeId);
      logger.info(`Temporary OCR trade removed after multi-trade extraction | tradeId=${tradeId} | count=${parsedTrades.length}`, {
        tradeId,
        parsedTradeCount: parsedTrades.length,
      });
    } else {
      const update = buildTradeUpdate({
        trade,
        parsedTrade,
        parsedTrades,
        extractedText: cleanedText,
        aiRawResponse,
        confidenceScore: quality.score,
        isValid: finalValidation.isValid,
        needsReview,
        validationFailures: finalValidation.failures,
      });
      update.tradeSubType = marketType === "Indian_Market" ? tradeSubType : trade.tradeSubType || "";
      const updatedTrade = await Trade.findByIdAndUpdate(tradeId, update, { returnDocument: "after", runValidators: true });
      if (updatedTrade) {
        await evaluateSmartNotifications({
          userId: updatedTrade.user,
          trade: updatedTrade,
          marketType: updatedTrade.marketType || marketType,
          collection: "forex",
        });
      }
    }

    await runCancellationCheck(checkCancellation, "before-extraction-log");
    await logExtraction({ trade, extractedText: cleanedText, parsedTrade, parsedTrades, aiUsed: !!aiData });
    await invalidateTradeCaches({
      userId: trade.user,
      event: TRADE_CACHE_EVENTS.IMPORT,
      market: marketType,
      tradeId,
      count: Array.isArray(parsedTrades) && parsedTrades.length > 0 ? parsedTrades.length : 1,
      source: "ocr_process",
    });

    return {
      tradeId,
      status: "completed",
      parsedTrade,
      parsedTrades,
    };
  })(), "Processing timeout", PROCESSING_TIMEOUT_MS);
}

// Codes whose own message is written for users and must survive verbatim --
// everything else is mapped, because this string is rendered on the upload
// screen and an upstream provider's text is both unreadable and leaky.
const USER_AUTHORED_ERROR_CODES = new Set([
  "WRONG_MARKET_TYPE",
  "IMAGE_QUALITY_TOO_LOW",
  "NOT_A_TRADE_IMAGE",
  "OCR_EMPTY_RESULT",
  "OCR_QUEUE_UNAVAILABLE",
]);

const GENERIC_PROCESSING_ERROR =
  "We couldn't process this screenshot. Please try again in a few minutes.";

function getFriendlyProcessingError(error) {
  const msg = String(error?.message || "").toLowerCase();
  const code = error?.code;

  if (USER_AUTHORED_ERROR_CODES.has(code) || msg.includes("wrong screenshot type")) {
    return error.message;
  }
  if (code === 429 || msg.includes("429") || msg.includes("resource_exhausted") || msg.includes("quota") || msg.includes("rate limit")) {
    return "Our AI is currently busy due to high demand. Please try uploading again in a few minutes.";
  }
  // A provider-side auth/billing refusal. The clearest real case: a Google
  // project whose Billing Tier reads "Unavailable" answers generation with 403
  // PERMISSION_DENIED. Nothing the user did, nothing they can act on, and the
  // raw body names the project and API -- so it never reaches the screen.
  if (
    code === 403 ||
    code === "PERMISSION_DENIED" ||
    error?.status === 403 ||
    msg.includes("permission_denied") ||
    msg.includes("permission denied") ||
    msg.includes("billing") ||
    msg.includes("api key not valid") ||
    msg.includes("api_key_invalid") ||
    msg.includes("is not set")
  ) {
    return "Trade extraction is temporarily unavailable. Please try again in a few minutes.";
  }
  if (msg.includes("timeout") || msg.includes("timed out") || msg.includes("deadline")) {
    return "AI processing timed out due to high load. Please try again shortly.";
  }
  if (code === "OCR_JOB_CANCELLED") {
    return "Upload cancelled.";
  }
  // Deliberately NOT error.message. Anything reaching here is unclassified --
  // a Mongo error, a provider SDK string, a stack-bearing Error -- and this
  // value is persisted to OCRJob.error and rendered verbatim by the client.
  logger.warn("OCR_UNMAPPED_FAILURE", {
    code: code || null,
    status: error?.status ?? null,
    message: error?.message || String(error),
  });
  return GENERIC_PROCESSING_ERROR;
}

async function failTradeProcessing(tradeId, error) {
  const failureMessage = getFriendlyProcessingError(error);
  const trade = await Trade.findByIdAndUpdate(
    tradeId,
    {
      status: "failed",
      error: failureMessage,
      processedAt: null,
    },
    { returnDocument: "after" }
  );

  if (trade) {
    await logExtraction({
      trade,
      extractedText: trade.extractedText || "",
      parsedTrade: trade.parsedData?.parsedTrade || null,
      parsedTrades: trade.parsedData?.parsedTrades || [],
      aiUsed: false,
      errorMessage: failureMessage,
    });
    await invalidateTradeCaches({
      userId: trade.user,
      event: TRADE_CACHE_EVENTS.EDIT,
      market: trade.marketType || "Forex",
      tradeId,
      source: "ocr_fail",
    });
  }
}

module.exports = {
  createProcessingCancelledError,
  getFriendlyProcessingError,
  processTradeUpload,
  failTradeProcessing,
  // Pure helpers, exported for unit tests.
  withCrossKindRows,
  inferIndianTradeSubType,
};
