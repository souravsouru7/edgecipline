"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useMarket, MARKETS } from "@/context/MarketContext";
import { cancelUploadJob, getUploadJobStatus, uploadTradeImage } from "@/services/uploadApi";
import { SCREENSHOT_READS_KEY } from "@/features/trade/hooks/useScreenshotReads";
import { compressImage } from "@/utils/imageCompression";
import { readPickedImage } from "@/utils/imageUpload";
import { createTrade, createTradesBatch, findIndianJournalDuplicates } from "@/services/tradeApi";
import { isTradeLimitError, tradeLimitQuota, tradeLimitRequested } from "@/features/trade/lib/tradeLimit";
import {
  SAVE_UNCONFIRMED_MESSAGE,
  isSaveUnconfirmedError,
  submitWithConfirmation,
} from "@/features/trade/lib/confirmedSave";
import { applyQuotaFromResponse } from "@/features/trade/hooks/useTradeQuota";
import { useSetups } from "./useSetups";
import { useToast } from "@/features/shared/components/ui/Toast";
import { useRequireAuth } from "@/features/auth/hooks/useRequireAuth";
import { getTodayInputValue, normalizeDateForInput } from "@/features/trade/lib/dateInput";
import { indianRowKind } from "@/features/trade/utils/indianRowKind.mjs";
import { invalidateTradeDependentQueries } from "@/utils/queryInvalidation";
import { sanitizeNumericField } from "@/features/trade/lib/numericInput";
import { focusTradeField, riskRewardPayload, validateTradeRules } from "@/features/trade/lib/tradeValidation";
import { announceJournalSaved } from "@/features/mind-progress/rewardBus";
import { readLogDefaults, rememberLogDefaults } from "@/features/trade/lib/logDefaults.mjs";
import { clearHandoff, fromChecklist, peekHandoff } from "@/features/trade/lib/logHandoff.mjs";
import { getUserMessage } from "@/utils/userMessage";
import { newIdempotencyKey } from "@/utils/idempotency";
import { markOnboardingStep } from "@/services/api";
import { getDemoExtraction, INDIAN_DEMO_BROKER } from "@/features/trade/data/demoExtractionFixtures.mjs";

const DEFAULT_SETUP_RULES = [];
const OCR_STORAGE_KEY_PATTERN = /(ocr|upload.*trade|trade.*upload|extracted|draft)/i;
// Demo mode replays the pipeline's stages locally so onboarding still shows the
// flow it promises, without an upload behind it. Offsets are cumulative ms and
// paced like a genuine Vision + Gemini run (upload ~1s, queue ~1.5s, extraction
// several seconds) so the demo reads as real work rather than an instant fill.
// Each stage gets a little jitter so back-to-back runs don't look scripted.
const DEMO_STAGE_TIMELINE = [
  { stage: "uploading",  atMs: 0,    jitterMs: 0 },
  { stage: "pending",    atMs: 1100, jitterMs: 400 },
  { stage: "processing", atMs: 2600, jitterMs: 600 },
  { stage: "completed",  atMs: 7200, jitterMs: 1800 },
];
function buildDemoStageSchedule() {
  let last = 0;
  return DEMO_STAGE_TIMELINE.map(({ stage, atMs, jitterMs }) => {
    // Monotonic: jitter must never let a later stage fire before an earlier one.
    last = Math.max(last + 150, atMs + Math.round(Math.random() * jitterMs));
    return { stage, atMs: last };
  });
}
const INDIAN_LOT_SIZES = {
  NIFTY: 25,
  BANKNIFTY: 15,
  "BANK NIFTY": 15,
  FINNIFTY: 25,
  "FIN NIFTY": 25,
  MIDCPNIFTY: 50,
  SENSEX: 10,
  BANKEX: 15,
};

function clearOcrBrowserStorage() {
  if (typeof window === "undefined") return;
  [window.localStorage, window.sessionStorage].forEach((storage) => {
    try {
      for (let i = storage.length - 1; i >= 0; i -= 1) {
        const key = storage.key(i);
        if (key && OCR_STORAGE_KEY_PATTERN.test(key)) {
          storage.removeItem(key);
        }
      }
    } catch {
      // Storage can be unavailable in restricted webviews.
    }
  });
}

// Lets a hard refresh mid-upload reconnect to the still-processing server-side
// job instead of orphaning it. Deliberately kept out of OCR_STORAGE_KEY_PATTERN
// so the sweep in clearOcrBrowserStorage() never touches it — its lifecycle is
// managed explicitly at the call sites below.
const ACTIVE_UPLOAD_JOB_STORAGE_KEY = "et_active_upload_job";
const ACTIVE_UPLOAD_JOB_MAX_AGE_MS = 12 * 60 * 60 * 1000; // well under the 24h server-side OCRJob TTL

// How long we keep polling a job that never reaches a terminal status.
//
// Comfortably above the server's own ceiling: PROCESSING_TIMEOUT_MS caps one
// pipeline run at 5 min, and OCR_JOB_ATTEMPTS (3) × backoff can stretch a
// legitimately-retrying job past that. Anything still non-terminal at 10 min
// means nothing is consuming the queue -- most often no OCR worker is running,
// which the server cannot detect from the status endpoint because the BullMQ
// job still exists (it is `waiting`, just never picked up). Without this
// ceiling the UI polls every 4s forever and the user watches a spinner with no
// way out.
const OCR_POLL_DEADLINE_MS = 10 * 60 * 1000;

const OCR_STALLED_MESSAGE =
  "Extraction is taking longer than expected and may not have started. "
  + "Check again, or upload the screenshot once more.";

function persistActiveUploadJob(jobId, marketType) {
  if (typeof window === "undefined" || !jobId) return;
  try {
    window.sessionStorage.setItem(
      ACTIVE_UPLOAD_JOB_STORAGE_KEY,
      JSON.stringify({ jobId, marketType, savedAt: Date.now() })
    );
  } catch {
    // Storage can be unavailable in restricted webviews.
  }
}

function readActiveUploadJob(marketType) {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(ACTIVE_UPLOAD_JOB_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.jobId || parsed.marketType !== marketType) return null;
    if (Date.now() - Number(parsed.savedAt || 0) > ACTIVE_UPLOAD_JOB_MAX_AGE_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

function clearActiveUploadJob() {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(ACTIVE_UPLOAD_JOB_STORAGE_KEY);
  } catch {
    // Storage can be unavailable in restricted webviews.
  }
}

// Stable per-row id for multi-trade extraction results. React must key the
// trades.map on this — not the array index — because each row now owns real
// local component state (pending evidence files in TradeEvidenceSection).
// Keying by index lets React reuse a card's instance for a different row
// after REMOVE ENTRY shifts everything down, silently carrying that row's
// unsaved evidence/upload state onto the wrong trade.
let rowIdCounter = 0;
const genRowId = () => `row_${Date.now()}_${rowIdCounter++}`;



// ─── helpers ──────────────────────────────────────────────────────────────────

function buildIndianTradeTemplate(imageUrl, t = {}) {
  const sym = (t.symbol || "").toUpperCase();
  const strike = t.strike ? String(t.strike) : "";
  const ot = (t.optionType || "CE").toUpperCase();
  const pairBuilt = sym && strike ? `${sym} ${strike} ${ot}` : sym;
  const resolvedDate   = normalizeDateForInput(t.tradeDate);
  const dateAutoFilled = !resolvedDate;
  const pair = pairBuilt || t.pair || "";
  const lotSize = inferIndianLotSize({ ...t, pair });
  return {
    pair,
    _dateAutoFilled: dateAutoFilled,
    // Option writers sell first; keep the direction the screenshot showed.
    action: String(t.type || t.action || "buy").toLowerCase(),
    quantity: t.quantity != null ? String(t.quantity) : "",
    lotSize: lotSize != null ? String(lotSize) : "",
    profit: t.pnl != null ? String(t.pnl) : (t.profit != null ? String(t.profit) : ""),
    entryPrice: t.entryPrice != null ? String(t.entryPrice) : "",
    exitPrice: t.exitPrice != null ? String(t.exitPrice) : "",
    optionType: ot,
    screenshot: imageUrl,
    segment: "F&O",
    instrumentType: "OPTION",
    strikePrice: strike,
    // Overnight/NRML (and MTF) rows come back as DELIVERY; keep it.
    tradeType: t.tradeType === "DELIVERY" ? "DELIVERY" : "INTRADAY",
    isMtf: t.isMtf === true,
    strategy: "", strategyCustom: "",
    tradeDate: resolvedDate || getTodayInputValue(),
    expiryDate: t.expiryDate || "",
    riskRewardRatio: "", riskRewardCustom: "",
    entryBasis: "Plan", entryBasisCustom: "",
    notes: "", setup: "", mistakeTag: "", lesson: "",
    brokerage: "", sttTaxes: "",
    mood: null, confidence: "", emotionalTags: [], wouldRetake: "", tradeQuality: "",
    setupRules: [], tradeImages: [],
  };
}

// Detect trading session from current upload time (UTC hour)
function detectSessionFromNow() {
  const utcHour = new Date().getUTCHours();
  if (utcHour >= 22 || utcHour < 8)  return "Asia";
  if (utcHour >= 8  && utcHour < 12) return "London";
  if (utcHour >= 12 && utcHour < 17) return "London-NY Overlap";
  return "New York";
}

const toNum = (value) => {
  const n = Number.parseFloat(String(value ?? "").replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : null;
};
const parseOptionalNumber = (value) => {
  if (value == null) return undefined;
  const n = Number.parseFloat(String(value).replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : undefined;
};

const hasValue = (value) => value !== undefined && value !== null && String(value).trim() !== "";
const hasNumericValue = (value) => {
  if (!hasValue(value)) return false;
  const n = Number.parseFloat(String(value).replace(/,/g, "").trim());
  return Number.isFinite(n);
};

const normalizeText = (value) => String(value ?? "").trim().toUpperCase();

function inferIndianUnderlying(trade = {}) {
  const explicit = normalizeText(trade.underlying || trade.symbol || trade.stockSymbol);
  if (explicit) return explicit.replace(/\s+/g, " ");
  const pair = normalizeText(trade.pair);
  if (!pair) return "";
  if (pair.startsWith("BANK NIFTY") || pair.startsWith("BANKNIFTY")) return "BANKNIFTY";
  if (pair.startsWith("FIN NIFTY") || pair.startsWith("FINNIFTY")) return "FINNIFTY";
  if (pair.startsWith("MIDCPNIFTY")) return "MIDCPNIFTY";
  if (pair.startsWith("SENSEX")) return "SENSEX";
  if (pair.startsWith("BANKEX")) return "BANKEX";
  if (pair.startsWith("NIFTY")) return "NIFTY";
  return pair.split(/\s+/)[0] || "";
}

function inferIndianLotSize(trade = {}) {
  const explicit = parseOptionalNumber(trade.lotSize);
  if (explicit != null && explicit > 0) return explicit;
  return INDIAN_LOT_SIZES[inferIndianUnderlying(trade)] || undefined;
}

function hasPositiveNumber(value) {
  const n = parseOptionalNumber(value);
  return n != null && n > 0;
}

const makeTradeDedupKey = (trade = {}) => {
  const pair = normalizeText(trade.pair || trade.symbol);
  const action = normalizeText(trade.action || trade.type);
  const entry = toNum(trade.entryPrice);
  const exit = toNum(trade.exitPrice);
  const pnl = toNum(trade.pnl ?? trade.profit);
  const quantity = toNum(trade.quantity ?? trade.lotSize);
  const strike = toNum(trade.strikePrice ?? trade.strike);
  const optionType = normalizeText(trade.optionType);
  const tradeDate = normalizeDateForInput(trade.tradeDate);

  return JSON.stringify({
    pair,
    action,
    entry,
    exit,
    pnl,
    quantity,
    strike,
    optionType,
    tradeDate,
  });
};

const dedupeParsedTrades = (rawTrades) => {
  if (!Array.isArray(rawTrades) || rawTrades.length <= 1) return rawTrades || [];
  const seen = new Set();
  const unique = [];
  for (const t of rawTrades) {
    const key = makeTradeDedupKey(t);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(t);
  }
  return unique;
};

const inferIndianTradeSubTypeFromPayload = (payload) => {
  const rows = [
    payload?.parsedData?.parsedTrade || payload?.parsedTrade || null,
    ...(payload?.parsedData?.parsedTrades || payload?.parsedTrades || []),
  ].filter(Boolean);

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
};

function buildEquityTradeTemplate(imageUrl, t = {}) {
  return {
    pair: t.stockSymbol || t.pair || "",
    stockSymbol: t.stockSymbol || "",
    // Name as printed on the screenshot; shown as a hint, never saved.
    displayName: t.displayName || "",
    exchange: t.exchange || "NSE",
    sharesQty: t.sharesQty != null ? String(t.sharesQty) : "",
    action: (t.type || t.action || "buy").toLowerCase(),
    entryPrice: t.entryPrice != null ? String(t.entryPrice) : "",
    exitPrice: t.exitPrice != null ? String(t.exitPrice) : "",
    profit: t.profit != null ? String(t.profit) : "",
    sector: t.sector || "",
    screenshot: imageUrl,
    instrumentType: "EQUITY",
    segment: "EQUITY",
    tradeType: t.tradeType || "INTRADAY",
    // Bought on margin (MTF): saved as delivery, labelled on the review card.
    isMtf: t.isMtf === true,
    strategy: "", strategyCustom: "",
    tradeDate: normalizeDateForInput(t.tradeDate) || getTodayInputValue(),
    brokerage: "", sttTaxes: "",
    entryBasis: "Plan", entryBasisCustom: "",
    setup: "", mistakeTag: "", lesson: "", notes: "",
    mood: null, confidence: "", emotionalTags: [], wouldRetake: "", tradeQuality: "",
    setupRules: [], tradeImages: [],
  };
}

function buildForexTradeTemplate(imageUrl, t = {}) {
  const resolvedDate  = normalizeDateForInput(t.tradeDate);
  const dateAutoFilled = !resolvedDate; // true when AI gave no usable date
  return {
    pair: t.pair || t.symbol || "",
    _dateAutoFilled: dateAutoFilled,
    action: (t.action || t.type || "buy").toString().toLowerCase(),
    lotSize: t.lotSize != null ? String(t.lotSize) : "",
    entryPrice: t.entryPrice != null ? String(t.entryPrice) : "",
    exitPrice: t.exitPrice != null ? String(t.exitPrice) : "",
    stopLoss: t.stopLoss != null ? String(t.stopLoss) : "",
    takeProfit: t.takeProfit != null ? String(t.takeProfit) : "",
    profit: t.profit != null ? String(t.profit) : (t.pnl != null ? String(t.pnl) : ""),
    commission: t.commission != null ? String(t.commission) : "",
    swap: t.swap != null ? String(t.swap) : "",
    balance: t.balance != null ? String(t.balance) : "",
    session: t.session || detectSessionFromNow(),
    strategy: "", strategyCustom: "",
    tradeDate: resolvedDate || getTodayInputValue(),
    notes: "", screenshot: imageUrl,
    segment: t.segment || "Major FX",
    instrumentType: t.instrumentType || "Spot",
    quantity: t.quantity != null ? String(t.quantity) : "",
    strikePrice: t.strikePrice != null ? String(t.strikePrice) : "",
    expiryDate: t.expiryDate || "",
    brokerage: "", sttTaxes: "",
    entryBasis: "Plan", entryBasisCustom: "",
    mood: null, confidence: "", emotionalTags: [], wouldRetake: "", tradeQuality: "",
    setupRules: [], tradeImages: [],
  };
}

// Inputs the screenshot review actually renders (app/upload-trade/page.js),
// per market. The shared rules only report fields in this list, so a
// message never points at a box the trader can't see (e.g. commission, which
// is read from the screenshot but has no input here).
const COMMON_REVIEW_FIELDS = ["pair", "tradeDate", "entryPrice", "exitPrice", "profit", "riskRewardRatio",
  "riskRewardCustom", "entryBasis", "entryBasisCustom", "notes"];
const REVIEW_FIELDS = {
  Forex: [...COMMON_REVIEW_FIELDS, "lotSize", "stopLoss", "takeProfit", "session"],
  OPTION: [...COMMON_REVIEW_FIELDS, "quantity", "lotSize", "strikePrice", "expiryDate"],
  EQUITY: [...COMMON_REVIEW_FIELDS, "stockSymbol", "sharesQty"],
};
function reviewFieldsFor(isInd, trade) {
  if (!isInd) return REVIEW_FIELDS.Forex;
  return String(trade?.instrumentType || "").toUpperCase() === "EQUITY" ? REVIEW_FIELDS.EQUITY : REVIEW_FIELDS.OPTION;
}

// Only the fields the server compares on (services/journalDuplicateService).
// Editing any of them makes an "already in your journal" note stale.
const DUPLICATE_KEY_FIELDS = new Set(["tradeDate", "profit", "pair", "stockSymbol", "strikePrice", "optionType"]);
function toDuplicateCheckRow(trade = {}) {
  return {
    instrumentType: trade.instrumentType || "",
    pair: trade.pair || "",
    underlying: trade.underlying || "",
    stockSymbol: trade.stockSymbol || "",
    optionType: trade.optionType || "",
    strikePrice: trade.strikePrice ?? "",
    profit: trade.profit ?? "",
    tradeDate: trade.tradeDate || "",
  };
}

function buildTradePayload(trade, isInd, setupRules, tradeDateOverride) {
  const tradeDate =
    normalizeDateForInput(tradeDateOverride ?? trade?.tradeDate) || undefined;
  const activeRules = setupRules.filter(r => r.label && r.label.trim().length > 0);
  const followedCount = activeRules.filter(r => r.followed).length;
  const setupScore = activeRules.length > 0 ? Math.round((followedCount / activeRules.length) * 100) : null;

  const base = {
    pair: trade.pair,
    type: String(trade.action || trade.type || "BUY").toUpperCase(),
    entryPrice: parseOptionalNumber(trade.entryPrice),
    exitPrice: parseOptionalNumber(trade.exitPrice),
    profit: parseOptionalNumber(trade.profit),
    strategy: trade.strategy === "Custom" ? (trade.strategyCustom?.trim() || "Custom") : (trade.strategy || undefined),
    tradeDate,
    entryBasis: trade.entryBasis || "Plan",
    entryBasisCustom: trade.entryBasis === "Custom" ? trade.entryBasisCustom : undefined,
    notes: trade.notes || undefined,
    screenshot: trade.screenshot || undefined,
    tradeImages: Array.isArray(trade.tradeImages) ? trade.tradeImages : undefined,
    mood: trade.mood ?? undefined,
    confidence: trade.confidence || undefined,
    emotionalTags: Array.isArray(trade.emotionalTags) ? trade.emotionalTags : undefined,
    wouldRetake: trade.wouldRetake || undefined,
    tradeQuality: trade.tradeQuality || undefined,
    // Custom text only when "custom" is the selected ratio.
    ...(trade.riskRewardRatio ? riskRewardPayload(trade.riskRewardRatio, trade.riskRewardCustom) : {}),
    setupRules: activeRules.map(({ label, followed }) => ({ label: String(label).trim(), followed })),
    setupScore,
  };

  if (isInd && trade.instrumentType === "EQUITY") {
    Object.assign(base, {
      instrumentType: "EQUITY",
      segment: "EQUITY",
      tradeType: trade.tradeType || "INTRADAY",
      stockSymbol: (trade.stockSymbol || trade.pair || "").toUpperCase(),
      exchange: trade.exchange || "NSE",
      sharesQty: parseOptionalNumber(trade.sharesQty),
      sector: trade.sector || undefined,
      setup: trade.setup || undefined,
      mistakeTag: trade.mistakeTag || undefined,
      lesson: trade.lesson || undefined,
      brokerage: trade.brokerage ? parseFloat(trade.brokerage) : undefined,
      sttTaxes: trade.sttTaxes ? parseFloat(trade.sttTaxes) : undefined,
    });
  } else if (isInd) {
    Object.assign(base, {
      optionType: (trade.optionType || "CE").toUpperCase(),
      quantity: parseOptionalNumber(trade.quantity),
      lotSize: inferIndianLotSize(trade),
      strikePrice: parseOptionalNumber(trade.strikePrice),
      underlying: trade.pair ? trade.pair.replace(/\s+\d+\s*(CE|PE)$/i, "").trim() : undefined,
      tradeType: trade.tradeType || undefined,
      expiryDate: trade.expiryDate || undefined,
      setup: trade.setup || undefined,
      mistakeTag: trade.mistakeTag || undefined,
      lesson: trade.lesson || undefined,
      brokerage: trade.brokerage ? parseFloat(trade.brokerage) : undefined,
      sttTaxes: trade.sttTaxes ? parseFloat(trade.sttTaxes) : undefined,
    });
  } else {
    Object.assign(base, {
      stopLoss: trade.stopLoss ? parseFloat(trade.stopLoss) : undefined,
      takeProfit: trade.takeProfit ? parseFloat(trade.takeProfit) : undefined,
      balance: trade.balance ? parseFloat(trade.balance) : undefined,
      session: trade.session || undefined,
      lotSize: trade.lotSize ? parseFloat(trade.lotSize) : undefined,
      commission: trade.commission ? parseFloat(trade.commission) : undefined,
      swap: trade.swap ? parseFloat(trade.swap) : undefined,
    });
  }

  return base;
}

function getFriendlyUploadError(err) {
  // A free-tier refusal arrives as 402 TRADE_LIMIT_REACHED and already carries
  // a sentence naming the real numbers ("You've used your 2 free Forex
  // trades..."), so there is nothing to substitute here.
  return String(err?.message || "").trim() || "Upload failed. Please try again.";
}

function isTransientPollingError(error) {
  if (!error) return false;
  const status = error?.status;
  const message = String(error?.message || "").toLowerCase();
  return (
    !status ||
    status === 408 ||
    status === 429 ||
    status >= 500 ||
    message.includes("timed out") ||
    message.includes("timeout") ||
    message.includes("network")
  );
}

// ─── hook ─────────────────────────────────────────────────────────────────────

/**
 * useUploadTrade
 * Refactored to use TanStack Query for orchestration and useToast for feedback.
 */
const OCR_STAGE_ORDER = {
  "": 0,
  uploading: 1,
  cancelling: 1,
  pending: 2,
  processing: 3,
  completed: 4,
};

function normalizeOcrStage(status, { isUploading = false, hasJob = false, isCancelling = false } = {}) {
  if (isCancelling) return "cancelling";
  if (isUploading) return "uploading";

  const normalized = String(status || "").toLowerCase();
  if (normalized === "completed" || normalized === "confirmed") return "completed";
  if (normalized === "processing") return "processing";
  if (normalized === "pending") return "pending";
  if (hasJob) return "pending";
  return "";
}

function keepProgressMovingForward(currentStage, nextStage) {
  if (!nextStage) return "";
  if (nextStage === "cancelling") return "cancelling";
  if (!currentStage || currentStage === "cancelling") return nextStage;

  const currentOrder = OCR_STAGE_ORDER[currentStage] || 0;
  const nextOrder = OCR_STAGE_ORDER[nextStage] || 0;
  return nextOrder >= currentOrder ? nextStage : currentStage;
}

export function useUploadTrade({ accountCreatedDate = "" } = {}) {
  const router        = useRouter();
  const searchParams  = useSearchParams();
  const pathname      = usePathname();
  const queryClient   = useQueryClient();
  const { currentMarket } = useMarket();
  const { addToast, removeToast } = useToast();

  // 1. Determine local context
  const marketType = pathname?.startsWith("/indian-market")
    ? MARKETS.INDIAN_MARKET
    : (searchParams.get("market") || searchParams.get("marketType") || currentMarket);
  const isInd = marketType === MARKETS.INDIAN_MARKET;

  // Demo mode: entered from onboarding for users without their own broker
  // screenshot. We pre-load the bundled sample and run real extraction, but
  // every save path is blocked so a demo trade never reaches the journal.
  //
  // `demoExited` flips true the first time the user manually touches the
  // upload zone (picks their own file, or clears the sample) — see
  // `handleFileSelect` below. Without it, `?demo=1` stays on the URL for the
  // rest of the session, so swapping the sample for a real screenshot still
  // rendered the "DEMO — NOT SAVED" banner/button and blocked the save the
  // user was actually trying to make.
  const rawIsDemo = searchParams?.get("demo") === "1";
  const [demoExited, setDemoExited] = useState(false);
  const isDemo = rawIsDemo && !demoExited;

  // 2. Local UI/Form state
  const { ready: mounted }                    = useRequireAuth();
  const [file, setFile]                       = useState(null);
  const [error, setErrorMessage]              = useState(null);
  // The API error behind `error`, kept intact (status + body). The upload
  // screen has to tell a free-tier refusal from any other failure, and the
  // only reliable signal is the 402 TRADE_LIMIT_REACHED envelope — matching on
  // the sentence is how the screen ended up contradicting the quota pill.
  const [errorDetail, setErrorDetail]         = useState(null);
  const setError = useCallback((message, detail = null) => {
    setErrorMessage(message);
    setErrorDetail(message ? detail : null);
  }, []);
  // Non-null while a save is blocked by the free-tier allowance.
  const [limitBlock, setLimitBlock]           = useState(null);
  // Post-save "you've used your free trades" sheet. While it is up the
  // journal redirect is parked in `pendingRedirectRef` and fires on close.
  const [lastFreeTradeSheet, setLastFreeTradeSheet] = useState(null);
  const pendingRedirectRef = useRef(null);
  // Single save: the reward sheet (create response + where "Done" goes).
  const [loggedSheet, setLoggedSheet] = useState(null);
  // Where the saved screen goes next (journal, or /onboarding in onboarding).
  const [redirectDest, setRedirectDest] = useState(null);

  // Single place that decides "redirect now, or after the sheet closes".
  const scheduleRedirect = (res, dest) => {
    setRedirectDest(dest);
    const quota = applyQuotaFromResponse(queryClient, marketType, res);
    if (res?.showLastFreeTradeSheet && quota) {
      pendingRedirectRef.current = dest;
      setLastFreeTradeSheet({ quota });
      return;
    }
    setTimeout(() => router.push(dest), 1200);
  };
  const [jobId, setJobId]                     = useState("");
  const [uploadedJobId, setUploadedJobId]     = useState(null);
  // True once polling has passed OCR_POLL_DEADLINE_MS without a terminal
  // status. Drives the "check again / re-upload" affordance instead of
  // leaving the user on an endless spinner.
  const [ocrStalled, setOcrStalled]           = useState(false);
  const [broker, setBroker]                   = useState("AUTO");
  const [tradeSubType, setTradeSubType]       = useState(
    searchParams?.get("type") === "EQUITY" ? "EQUITY" : "OPTION"
  );
  const [trade, setTrade]                     = useState(null);
  const [trades, setTrades]                   = useState([]);
  const [savedTrades, setSavedTrades]         = useState([]);
  const [saved, setSaved]                     = useState(false);
  const [isBatchSaving, setIsBatchSaving]     = useState(false);
  // A save attempt went unanswered and is being re-sent to learn its outcome.
  const [confirmingSave, setConfirmingSave]   = useState(false);
  const [isRedirecting, setIsRedirecting]     = useState(false);
  const [showCustomRR, setShowCustomRR]       = useState(false);
  const [setupRules, setSetupRules]           = useState(DEFAULT_SETUP_RULES);
  const [extractedText, setExtractedText]     = useState("");
  const [extractionInsights, setExtractionInsights] = useState(null);
  const [activeToastId, setActiveToastId]     = useState(null);
  const [visibleOcrStage, setVisibleOcrStage] = useState("");
  const [preExtractDate, setPreExtractDate]   = useState(getTodayInputValue());
  const [isCancellingUpload, setIsCancellingUpload] = useState(false);
  const [demoRunning, setDemoRunning]         = useState(false);
  // Bumped on every start/cancel so a timer from an abandoned demo run can't
  // land its result into a session that has moved on.
  const demoRunIdRef                          = useRef(0);
  const demoTimersRef                         = useRef([]);
  const processedTradeIdRef                   = useRef(null);
  const saveAllLockRef                        = useRef(false);
  const uploadedJobIdRef                      = useRef(null);
  const savedRef                              = useRef(false);
  const uploadSessionRef                      = useRef(0);
  const pendingUploadCancelRef                = useRef(null);
  // Aborts the in-flight upload request when the user cancels before a jobId exists.
  const uploadAbortRef                        = useRef(null);
  // Used to compute OCR_DURATION — set when the upload returns a jobId
  // (server-side OCR starts now), read when the polling reaches COMPLETED.
  const ocrStartedAtRef                       = useRef(null);
  // Wall-clock start of the current polling run, against OCR_POLL_DEADLINE_MS.
  // Deliberately separate from ocrStartedAtRef: that one is performance.now()
  // for duration telemetry and is nulled on completion, while this must
  // survive a resumed job and carry its *original* start so a 12h-old restored
  // job does not get a fresh 10-minute budget.
  const pollStartedAtRef                      = useRef(null);
  const stalledNotifiedRef                    = useRef(false);
  // One idempotency key per logical submission, held until that submission
  // actually succeeds. Re-minting per attempt would make the header useless:
  // the whole point is that a double-tap, an interceptor retry, and a manual
  // retry after a false timeout all arrive carrying the SAME key, so the
  // server writes once. Keyed per row because multi-trade saves each row
  // separately. Cleared on success (a later deliberate re-save is a new write)
  // and whenever the OCR session resets.
  const submissionKeysRef                     = useRef(new Map());

  const getSubmissionKey = (slot) => {
    const existing = submissionKeysRef.current.get(slot);
    if (existing) return existing;
    const minted = newIdempotencyKey();
    submissionKeysRef.current.set(slot, minted);
    return minted;
  };
  const clearSubmissionKey = (slot) => {
    submissionKeysRef.current.delete(slot);
  };

  // Clamp preExtractDate to [accountCreatedDate, today] whenever accountCreatedDate
  // arrives late (profile query resolves after mount) or preExtractDate drifts out of range.
  useEffect(() => {
    const today = getTodayInputValue();
    const min = accountCreatedDate || "";
    if (preExtractDate > today) {
      setPreExtractDate(today);
    } else if (min && preExtractDate < min) {
      setPreExtractDate(today);
    }
  }, [accountCreatedDate]); // eslint-disable-line react-hooks/exhaustive-deps
  const userEditedFormRef                     = useRef(false);

  useEffect(() => {
    uploadedJobIdRef.current = uploadedJobId;
  }, [uploadedJobId]);

  useEffect(() => {
    savedRef.current = saved;
  }, [saved]);

  // 4. Setups Query
  const { strategies, setupsLoading } = useSetups(marketType);

  // Point the UI at a server-side OCR job and start polling it. Used both for
  // a fresh upload and for reconnecting to one the server tells us we already
  // have (see the duplicate branch in onError).
  const attachToUploadJob = (nextJobId, toastMessage) => {
    ocrStartedAtRef.current = performance.now();
    pollStartedAtRef.current = Date.now();
    stalledNotifiedRef.current = false;
    setOcrStalled(false);
    processedTradeIdRef.current = null;
    userEditedFormRef.current = false;
    setVisibleOcrStage((current) => keepProgressMovingForward(current, "pending"));
    setJobId(nextJobId);
    setUploadedJobId(nextJobId);
    persistActiveUploadJob(nextJobId, marketType);
    setError(null);
    const tid = addToast(toastMessage, "loading", Infinity);
    setActiveToastId(tid);
  };

  // Abandon any in-flight demo replay. Invalidating the run id matters more
  // than clearing the timers: a timer that already fired is past cancelling,
  // and its callback has to know the session moved on.
  const stopDemoExtraction = () => {
    demoRunIdRef.current += 1;
    demoTimersRef.current.forEach(clearTimeout);
    demoTimersRef.current = [];
    setDemoRunning(false);
  };

  // Demo mode's stand-in for the upload + OCR round trip. Walks the same stages
  // the real pipeline reports, then hands the bundled fixture to the same
  // applyProcessedTradeData the polling effect uses -- so every downstream
  // behaviour (templates, multi-trade UI, setup defaults, save blocking) is the
  // real one. Deliberately never sets jobId/uploadedJobId or persists an active
  // job: those are what would start polling for a server job that doesn't exist.
  const runDemoExtraction = () => {
    stopDemoExtraction();
    const runId = demoRunIdRef.current;

    uploadSessionRef.current += 1;
    processedTradeIdRef.current = null;
    userEditedFormRef.current = false;
    ocrStartedAtRef.current = performance.now();
    setError(null);
    setDemoRunning(true);

    // Same toast copy and timing as the real pipeline (the "AI processing
    // started" toast appears once the upload stage hands off to the job) -- the
    // demo banner and blocked Save button already say nothing is persisted.
    let tid = addToast("Uploading screenshot...", "loading", Infinity);
    setActiveToastId(tid);

    demoTimersRef.current = buildDemoStageSchedule().map(({ stage, atMs }) =>
      setTimeout(() => {
        if (demoRunIdRef.current !== runId) return;
        setVisibleOcrStage((current) => keepProgressMovingForward(current, stage));
        if (stage === "pending") {
          removeToast(tid);
          tid = addToast(
            `Correct ${isInd ? "Indian" : "Forex"} image uploaded. AI processing started...`,
            "loading",
            Infinity
          );
          setActiveToastId(tid);
        }
        if (stage !== "completed") return;

        applyProcessedTradeData(getDemoExtraction(marketType));
        removeToast(tid);
        setActiveToastId(null);
        addToast("Trade details extracted successfully!", "success");
        setDemoRunning(false);
        demoTimersRef.current = [];
      }, atMs)
    );
  };

  // A demo replay outlives the component if the user navigates mid-progress.
  // The first-render closure is fine here: it only touches refs and a setter.
  useEffect(() => stopDemoExtraction, []);

  // 5. Initial Image Upload Mutation
  const uploadJobMutation = useMutation({
    mutationFn: ({ fileObj, signal }) => uploadTradeImage({
      file: fileObj,
      marketType,
      broker: isInd ? broker : "",
      tradeSubType: isInd ? tradeSubType : undefined,
      tradeDate: preExtractDate,
      signal,
    }),
    onSuccess: (res, variables) => {
      if (variables?.sessionId !== uploadSessionRef.current) {
        if (res?.jobId) {
          cancelUploadJob(res.jobId)
            .then(() => {
              const pendingClear = pendingUploadCancelRef.current;
              pendingUploadCancelRef.current = null;
              if (pendingClear) {
                addToast("Upload cancelled.", "success");
                clearOcrSession({ ...pendingClear, cancelJob: false });
              }
            })
            .catch((cancelError) => {
              const message = cancelError?.message || "Could not cancel upload. Please try again.";
              pendingUploadCancelRef.current = null;
              setError(message);
              addToast(message, "error");
            })
            .finally(() => setIsCancellingUpload(false));
        } else if (pendingUploadCancelRef.current) {
          const pendingClear = pendingUploadCancelRef.current;
          pendingUploadCancelRef.current = null;
          setIsCancellingUpload(false);
          clearOcrSession({ ...pendingClear, cancelJob: false });
        }
        return;
      }
      const nextJobId = String(res.jobId || "");

      // Upload finished — backend has the file. Server-side OCR starts now.
      if (variables?.uploadStartedAt != null) {
        console.info("IMAGE_UPLOAD_DURATION", {
          jobId: nextJobId,
          durationMs: Math.round(performance.now() - variables.uploadStartedAt),
        });
      }

      attachToUploadJob(
        nextJobId,
        `Correct ${isInd ? "Indian" : "Forex"} image uploaded. AI processing started...`
      );
    },
    // Free reads left: one was just used (or the 429 says none are left).
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: [SCREENSHOT_READS_KEY] });
    },
    onError: (err, variables) => {
      if (variables?.sessionId !== uploadSessionRef.current && pendingUploadCancelRef.current) {
        const pendingClear = pendingUploadCancelRef.current;
        pendingUploadCancelRef.current = null;
        setIsCancellingUpload(false);
        addToast("Upload cancelled.", "success");
        clearOcrSession({ ...pendingClear, cancelJob: false });
        return;
      }
      if (variables?.sessionId !== uploadSessionRef.current) return;

      // The server recognised this screenshot as one it is already working on
      // (or has already extracted) — typically because a refresh or a dropped
      // response lost our handle on it. Reconnect instead of reporting an
      // error the user can do nothing about.
      const duplicate = err?.status === 409 ? err?.data?.details : null;
      if (duplicate?.resumable && duplicate.jobId) {
        attachToUploadJob(String(duplicate.jobId), "Reconnecting to your previous upload...");
        return;
      }

      const friendlyMessage = getFriendlyUploadError(err);
      setError(friendlyMessage, err);
      addToast(friendlyMessage, "error");
    }
  });

  const clearOcrSession = async ({
    nextFile = null,
    keepFile = false,
    clearError = true,
    cancelJob = true,
    resetDate = false,
  } = {}) => {
    stopDemoExtraction();
    // The form is being torn down, so no key here belongs to a submission that
    // can still be retried. Holding them would dedupe a genuinely new trade
    // against an abandoned one.
    submissionKeysRef.current.clear();
    const activeJobId = uploadedJobIdRef.current || jobId;
    if (cancelJob && !activeJobId && uploadJobMutation.isPending) {
      pendingUploadCancelRef.current = { nextFile, keepFile, clearError, resetDate };
      setIsCancellingUpload(true);
      // Mark the in-flight request stale so onSuccess/onError finish this cancel
      // instead of treating its result as current, and stop it now rather than
      // waiting out the upload.
      uploadSessionRef.current += 1;
      uploadAbortRef.current?.abort();
      return false;
    }

    if (cancelJob && activeJobId && !savedRef.current) {
      setIsCancellingUpload(true);
      try {
        await cancelUploadJob(activeJobId);
        addToast("Upload cancelled.", "success");
      } catch (cancelError) {
        const message = cancelError?.message || "Could not cancel upload. Please try again.";
        setError(message);
        addToast(message, "error");
        return false;
      } finally {
        setIsCancellingUpload(false);
      }
    }

    if (activeToastId) {
      removeToast(activeToastId);
      setActiveToastId(null);
    }

    clearOcrBrowserStorage();
    clearActiveUploadJob();
    queryClient.removeQueries({ queryKey: ["uploadStatus"], exact: false });
    uploadJobMutation.reset();
    saveTradeMutation.reset();

    processedTradeIdRef.current = null;
    userEditedFormRef.current = false;
    saveAllLockRef.current = false;
    setVisibleOcrStage("");
    setJobId("");
    setUploadedJobId(null);
    setTrade(null);
    setTrades([]);
    setSavedTrades([]);
    setSaved(false);
    setSetupRules(DEFAULT_SETUP_RULES);
    setExtractedText("");
    setExtractionInsights(null);
    if (clearError) setError(null);
    if (resetDate) setPreExtractDate(getTodayInputValue());
    if (!keepFile) setFile(nextFile);
    return true;
  };

  const handleFileSelect = async (nextFile) => {
    // Any manual touch of the upload zone — picking a real screenshot, or
    // clearing the sample — is the user moving on from the guided demo.
    // Stop treating this session as a demo so extraction and save behave
    // like a normal upload from here on.
    if (rawIsDemo) setDemoExited(true);
    uploadSessionRef.current += 1;
    await clearOcrSession({ nextFile, cancelJob: true });
  };

  // Demo mode: fetch the bundled sample screenshot and drop it into the
  // upload zone as if the user had selected it. Runs once after mount. The
  // user still clicks "Extract" themselves, and Save stays blocked (below).
  const demoSampleLoadedRef = useRef(false);
  useEffect(() => {
    if (!rawIsDemo || !mounted || demoSampleLoadedRef.current) return;
    demoSampleLoadedRef.current = true;
    const samplePath = isInd ? "/sample_indianmarket.jpeg" : "/sample.webp";
    const sampleName = isInd ? "sample_indianmarket.jpeg" : "sample.png";
    (async () => {
      try {
        const res = await fetch(samplePath);
        if (!res.ok) throw new Error(`Sample fetch failed (${res.status})`);
        const blob = await res.blob();
        const sampleFile = new File([blob], sampleName, { type: blob.type || "image/jpeg" });
        // Indian extraction requires a broker; pre-select the one the sample
        // was actually captured from so the dropdown matches the screenshot.
        if (isInd) setBroker(INDIAN_DEMO_BROKER);
        uploadSessionRef.current += 1;
        await clearOcrSession({ nextFile: sampleFile, cancelJob: false });
      } catch (err) {
        console.warn("[Demo] Failed to load sample screenshot", err);
        addToast("Couldn't load the demo sample. Please try uploading your own screenshot.", "error");
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawIsDemo, mounted, isInd]);

  // Reconnect to a still-processing job after a hard refresh. The upload
  // itself is fire-and-forget server-side (OCRJob keeps running independent
  // of this tab), but without this the page would otherwise show an empty
  // upload form with no way back to the job that's already in flight.
  const resumeAttemptedRef = useRef(false);
  useEffect(() => {
    if (!mounted || isDemo || resumeAttemptedRef.current) return;
    resumeAttemptedRef.current = true;
    const persisted = readActiveUploadJob(marketType);
    if (!persisted) return;
    ocrStartedAtRef.current = performance.now();
    // Carry the original upload time, not now: a job resumed after the
    // deadline has already elapsed must report as stalled immediately rather
    // than earn another full polling budget on every remount.
    pollStartedAtRef.current = Number(persisted.savedAt) || Date.now();
    stalledNotifiedRef.current = false;
    setOcrStalled(false);
    processedTradeIdRef.current = null;
    setJobId(persisted.jobId);
    setUploadedJobId(persisted.jobId);
    setVisibleOcrStage((current) => keepProgressMovingForward(current, "pending"));
    const tid = addToast("Resuming your previous upload...", "loading", Infinity);
    setActiveToastId(tid);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted, isDemo, marketType]);

  // A reload tears this component down the same way navigating away does, but
  // the two need opposite handling: leaving the page should cancel the job,
  // while refreshing should keep it so the resume effect above can reconnect.
  // Without this flag the cleanup below wiped the stored jobId on every
  // refresh (and fired a cancel request that died with the page), so the
  // extraction finished server-side with no way back to it.
  const isUnloadingRef = useRef(false);
  useEffect(() => {
    const markUnloading = () => { isUnloadingRef.current = true; };
    window.addEventListener("pagehide", markUnloading);
    window.addEventListener("beforeunload", markUnloading);
    return () => {
      window.removeEventListener("pagehide", markUnloading);
      window.removeEventListener("beforeunload", markUnloading);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (isUnloadingRef.current) {
        // Page is going away, not the user abandoning the upload — leave the
        // job (and its stored id) alone so the reloaded page can pick it up.
        queryClient.removeQueries({ queryKey: ["uploadStatus"], exact: false });
        return;
      }
      const activeJobId = uploadedJobIdRef.current;
      if (activeJobId && !savedRef.current) {
        cancelUploadJob(activeJobId).catch(() => {});
      }
      // Only drop the stored handle if this instance actually owns a job.
      // React StrictMode runs mount/unmount/mount in development, so an
      // unconditional clear here wipes the handle a *previous* page load left
      // behind before the resume effect ever gets to read it.
      if (activeJobId) {
        clearActiveUploadJob();
      }
      clearOcrBrowserStorage();
  
      queryClient.removeQueries({ queryKey: ["uploadStatus"], exact: false });
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  
  const detectMarketMismatch = (payload) => {
    const pair = String(payload?.pair || payload?.stockSymbol || "").trim().toUpperCase();
    if (isInd) {
      // On Indian market page — flag Forex data
      const MAJOR_CCY = "USD|EUR|GBP|JPY|CHF|AUD|NZD|CAD|CNH|CNY|SGD|HKD|ZAR|TRY|MXN|SEK|NOK|DKK|INR|XAU|XAG";
      const forexPair = new RegExp(`^(?:(?:${MAJOR_CCY})(?:${MAJOR_CCY})(?:\\.[A-Z]+)?)$`).test(pair) ||
        /^(GOLD|SILVER|OIL|BRENT|US30|US100|US500|NASDAQ100|NAS100|DAX|FTSE|SP500|CRUDE)$/.test(pair);
      const forexBroker = /metatrader|mt4|mt5|ctrader/i.test(String(payload?.broker || ""));
      const noIndianSignals = !/CE$|PE$/.test(pair) && !payload?.strikePrice;
      if ((forexPair || forexBroker) && noIndianSignals) {
        return "This looks like a Forex/MT5 screenshot. Please go back and use the Forex upload page instead.";
      }
    } else {
      // On Forex page — flag Indian market data
      const indianPair = /CE$|PE$/.test(pair) || payload?.strikePrice != null;
      const indianBroker = /zerodha|upstox|angel|groww|dhan|fyers|kite|5paisa|kotak/i.test(String(payload?.broker || ""));
      if (indianPair || indianBroker) {
        return "This looks like an Indian broker screenshot. Please go back and use the Indian Market upload page instead.";
      }
    }
    return null;
  };

  // ─ apply default setup: the one used last time (smart defaults), else the first saved ─
  const applyDefaultSetup = (tradeObj, savedStrategies) => {
    // Rules just ticked on the Checklist win: they aren't ticked twice.
    const fromList = fromChecklist(peekHandoff("checklist", marketType));
    if (fromList?.setupRules?.length) {
      return { ...tradeObj, strategy: fromList.strategy || tradeObj.strategy, setupRules: fromList.setupRules };
    }
    if (!savedStrategies?.length) return tradeObj;
    const remembered = readLogDefaults(marketType).strategy;
    const first = savedStrategies.find((s) => s.name === remembered) || savedStrategies[0];
    const rules = first.rules?.length
      ? first.rules.map((r, i) => ({ id: r.id ?? i + 1, label: r.label, followed: false }))
      : [];
    return { ...tradeObj, strategy: first.name, setupRules: rules };
  };

  // Rows already in the journal (same day, instrument and P&L) get a calm
  // note on their card; the trader decides. A failed check shows nothing.
  // Results are matched back by _rowId, so a row removed or a new upload in
  // the meantime is never flagged by a stale answer.
  const flagJournalDuplicates = (rows, { single = false } = {}) => {
    if (isDemo || !Array.isArray(rows) || rows.length === 0) return;
    findIndianJournalDuplicates(rows.map(toDuplicateCheckRow))
      .then((res) => {
        const hit = new Set((res?.duplicates || []).map((d) => d.index));
        const ids = new Set(rows.filter((_, i) => hit.has(i)).map((r) => r._rowId));
        if (ids.size === 0) return;
        if (single) {
          setTrade((prev) => (prev && ids.has(prev._rowId) ? { ...prev, _alreadyInJournal: true } : prev));
        } else {
          setTrades((prev) => prev.map((t) => (ids.has(t._rowId) ? { ...t, _alreadyInJournal: true } : t)));
        }
      })
      .catch(() => {});
  };

  // ─ apply parsed data helper ─
  const applyProcessedTradeData = (payload) => {
    if (userEditedFormRef.current) return;

    // Check for market type mismatch before populating the form
    const mismatchMessage = detectMarketMismatch(payload);
    if (mismatchMessage) {
      clearOcrSession({ nextFile: null, clearError: false, cancelJob: true });
      setError(mismatchMessage);
      addToast(mismatchMessage, "error");
      return;
    }

    const p = payload?.parsedData?.parsedTrade || payload?.parsedTrade || {};
    const parsedTradesPayload = dedupeParsedTrades(
      payload?.parsedData?.parsedTrades || payload?.parsedTrades || []
    );
    const imageUrl = payload?.imageUrl || payload?.screenshot || "";
    setExtractionInsights({
      brokerType: payload?.brokerType || null,
      detectedMarket: payload?.detectedMarket || null,
      imageQuality: payload?.imageQuality || null,
      confidenceReport: payload?.confidenceReport || null,
      needsReview: Boolean(payload?.needsReview),
      extractedValues: parsedTradesPayload.length ? parsedTradesPayload : p,
    });
    const withStatusTradeDate = (row = {}) => ({
      ...row,
      tradeDate: row.tradeDate || preExtractDate || undefined,
    });
    setExtractedText(payload?.extractedText || "");

    if (isInd) {
      const backendSubType = String(payload?.tradeSubType || "").toUpperCase();
      const inferredSubType = inferIndianTradeSubTypeFromPayload(payload);
      const resolvedSubType =
        backendSubType === "EQUITY" || backendSubType === "OPTION"
          ? backendSubType
          : inferredSubType || tradeSubType;

      if (resolvedSubType !== tradeSubType) {
        setTradeSubType(resolvedSubType);
      }

      const multiTrades = parsedTradesPayload || [];
      // A mixed screenshot (options next to stocks) tags every row with its
      // own kind; each row gets the form for that kind, not the page's.
      const kindOf = (row) => indianRowKind(row) || resolvedSubType;
      const isEquity = kindOf(multiTrades[0] || p) === "EQUITY";
      const templateFor = (row) => (kindOf(row) === "EQUITY" ? buildEquityTradeTemplate : buildIndianTradeTemplate);
      if (multiTrades.length > 1) {
        const tradeArr = multiTrades.map(t => ({ ...applyDefaultSetup(templateFor(t)(imageUrl, withStatusTradeDate(t)), strategies), _rowId: genRowId() }));
        setTrades(tradeArr);
        setSavedTrades(new Array(tradeArr.length).fill(false));
        setTrade(tradeArr[0]);
        if (strategies?.[0]?.rules?.length) {
          setSetupRules(strategies[0].rules.map((r, i) => ({ id: r.id ?? i + 1, label: r.label, followed: false })));
        }
        flagJournalDuplicates(tradeArr);
      } else {
        setTrades([]);
        setSavedTrades([]);
        const row = multiTrades[0] || {};
        // Merge row-level data (entryPrice from "Avg") with top-level parsedTrade
        // (profit from "+₹1,618.50"). The row wins for per-position fields;
        // parsedTrade fills in anything the row missed — except exitPrice which
        // on open-position screens is the market/LTP price, not an actual exit.
        const single = withStatusTradeDate({
          ...p,
          ...row,
          profit: row.pnl ?? row.profit ?? p.profit ?? null,
          entryPrice: row.entryPrice ?? p.entryPrice ?? null,
        });
        let singleTrade;
        if (isEquity) {
          const base = buildEquityTradeTemplate(imageUrl, single);
          singleTrade = { ...applyDefaultSetup(base, strategies), _rowId: genRowId() };
        } else {
          const pairStr = (single.pair || "").trim().toUpperCase();
          const ot = pairStr.endsWith(" PE") ? "PE" : pairStr.endsWith(" CE") ? "CE" : (single.optionType || "CE");
          const base = { ...buildIndianTradeTemplate(imageUrl, single), optionType: ot.toUpperCase() };
          singleTrade = { ...applyDefaultSetup(base, strategies), _rowId: genRowId() };
        }
        setTrade(singleTrade);
        flagJournalDuplicates([singleTrade], { single: true });
        if (strategies?.[0]?.rules?.length) {
          setSetupRules(strategies[0].rules.map((r, i) => ({ id: r.id ?? i + 1, label: r.label, followed: false })));
        }
      }
    } else {
      const multiTrades = parsedTradesPayload || [];
      if (multiTrades.length > 1) {
        const tradeArr = multiTrades.map(t => ({ ...applyDefaultSetup(buildForexTradeTemplate(imageUrl, withStatusTradeDate(t)), strategies), _rowId: genRowId() }));
        setTrades(tradeArr);
        setSavedTrades(new Array(tradeArr.length).fill(false));
        setTrade(tradeArr[0]);
        if (strategies?.[0]?.rules?.length) {
          setSetupRules(strategies[0].rules.map((r, i) => ({ id: r.id ?? i + 1, label: r.label, followed: false })));
        }
      } else {
        setTrades([]);
        setSavedTrades([]);
        const base = buildForexTradeTemplate(imageUrl, withStatusTradeDate(p));
        setTrade(applyDefaultSetup(base, strategies));
        if (strategies?.[0]?.rules?.length) {
          setSetupRules(strategies[0].rules.map((r, i) => ({ id: r.id ?? i + 1, label: r.label, followed: false })));
        }
      }
    }
  };

  const hasPassedPollDeadline = () => {
    const startedAt = pollStartedAtRef.current;
    if (!startedAt) return false;
    return Date.now() - startedAt >= OCR_POLL_DEADLINE_MS;
  };

  // 6. Polling Query for status
  const jobStatusQuery = useQuery({
    queryKey: ["uploadStatus", jobId],
    queryFn: () => getUploadJobStatus(jobId),
    enabled: !!jobId,
    // Retry transient network/server errors with exponential backoff.
    // Don't retry 404 (trade not found) — that's a definitive failure.
    retry: (failureCount, error) => [404, 429].includes(error?.status) ? false : failureCount < 3,
    retryDelay: (attempt) => Math.min(1000 * Math.pow(2, attempt) + Math.random() * 500, 10000),
    refetchInterval: (query) => {
      if (query.state.error) {
        if (!isTransientPollingError(query.state.error)) return false;
        return hasPassedPollDeadline() ? false : 5000;
      }
      const status = query.state.data?.status;
      if (["COMPLETED", "FAILED", "CANCELLED", "CONFIRMED", "completed", "failed"].includes(status)) return false;
      // Nothing is moving this job along — stop rather than poll forever.
      if (hasPassedPollDeadline()) return false;
      // Most extractions finish within ~10s, so check briskly at first and
      // back off once it's clearly a slow one.
      const startedAt = pollStartedAtRef.current;
      return startedAt && Date.now() - startedAt < 30_000 ? 2000 : 4000;
    },
  });

  // Effect to process data when polling finishes (once per upload id)
  useEffect(() => {
    const currentStatus = String(jobStatusQuery.data?.status || "").toUpperCase();
    const completedPayload = jobStatusQuery.data?.data;

    // A terminal status arrived, so the watchdog is moot — retire it before
    // any branch below returns, or a late timer would overwrite a real result
    // with the stalled message.
    if (["COMPLETED", "FAILED", "CANCELLED", "CONFIRMED"].includes(currentStatus)) {
      // A failed or cancelled read may have been given back.
      if (currentStatus === "FAILED" || currentStatus === "CANCELLED") {
        queryClient.invalidateQueries({ queryKey: [SCREENSHOT_READS_KEY] });
      }
      stalledNotifiedRef.current = true;
      pollStartedAtRef.current = null;
      setOcrStalled(false);
    }

    if (currentStatus === "COMPLETED" && completedPayload) {
      const sourceId = uploadedJobId || jobId;
      if (!sourceId || processedTradeIdRef.current === sourceId) return;

      if (ocrStartedAtRef.current != null) {
        console.info("OCR_DURATION", {
          jobId: sourceId,
          durationMs: Math.round(performance.now() - ocrStartedAtRef.current),
        });
        ocrStartedAtRef.current = null;
      }

      processedTradeIdRef.current = sourceId;
      applyProcessedTradeData(completedPayload);
      setJobId("");
      clearActiveUploadJob();
      if (activeToastId) {
        removeToast(activeToastId);
        setActiveToastId(null);
      }
      addToast("Trade details extracted successfully!", "success");
      return;
    }

    if (currentStatus === "COMPLETED" && !completedPayload) {
      clearOcrSession({ nextFile: null, clearError: false, cancelJob: false });
      const message = "Extraction completed but no trade data was returned. Please upload a clearer broker screenshot and try again.";
      setError(message);
      addToast(message, "error");
      return;
    }

    if (currentStatus === "FAILED" || currentStatus === "CANCELLED") {
      const rawError = jobStatusQuery.data.error || "Processing failed.";
      const normalizedRawError = String(rawError || "Processing failed.");
      const lc = normalizedRawError.toLowerCase();

      const isNotTradeImage =
        lc.includes("not appear to be a trade") ||
        lc.includes("could not extract any trade") ||
        lc.includes("not a trade");

      const isWrongMarket =
        lc.includes("wrong screenshot type") ||
        lc.includes("forex upload page") ||
        lc.includes("indian market upload page");

      const isSystemBusy =
        lc.includes("currently busy") ||
        lc.includes("high demand") ||
        lc.includes("timed out") ||
        lc.includes("429") ||
        lc.includes("resource_exhausted") ||
        lc.includes("quota");

      // Anything not matched above is unclassified. The backend maps what it
      // can (see getFriendlyProcessingError), but this string is persisted
      // server-side and rendered verbatim, so it gets the same guard every
      // other surface uses rather than being trusted to be user-readable --
      // that is how a raw provider error (e.g. a Gemini 403 naming the project
      // and API) used to reach the screen.
      const fallbackMessage = getUserMessage(
        { message: normalizedRawError },
        "We couldn't process this screenshot. Please try again, or upload a clearer broker screenshot."
      );

      const userMessage = isWrongMarket
        ? normalizedRawError
        : isNotTradeImage
        ? "This doesn't look like a trade screenshot. Please upload a screenshot directly from your broker platform (MT5, Zerodha Kite, etc.) showing the trade details."
        : isSystemBusy
        ? "Our AI is currently busy due to high demand. Please wait a moment and try uploading again."
        : fallbackMessage;

      clearOcrSession({ nextFile: null, clearError: false, cancelJob: false });
      setError(userMessage);
      addToast(
        isWrongMarket
          ? normalizedRawError
          : isNotTradeImage
          ? "Not a valid trade screenshot — please upload from your broker app"
          : isSystemBusy
          ? "AI busy — please try again in a few minutes"
          : fallbackMessage,
        "error"
      );
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobStatusQuery.data?.status, jobStatusQuery.data?.data]);

  // Deadline watchdog. refetchInterval stops the polling, but it is a pure
  // scheduling callback — it cannot raise UI state, and nothing else observes
  // that the loop went quiet. This timer is what turns the silence into a
  // message and a retry affordance.
  useEffect(() => {
    if (!jobId || stalledNotifiedRef.current) return;

    const announce = () => {
      if (stalledNotifiedRef.current) return;
      stalledNotifiedRef.current = true;
      setOcrStalled(true);
      setError(OCR_STALLED_MESSAGE);
      if (activeToastId) {
        removeToast(activeToastId);
        setActiveToastId(null);
      }
      addToast("Extraction is taking longer than expected", "error");
      console.warn("[OCR] polling deadline reached", {
        jobId,
        deadlineMs: OCR_POLL_DEADLINE_MS,
        lastStatus: jobStatusQuery.data?.status || null,
      });
    };

    if (hasPassedPollDeadline()) {
      announce();
      return;
    }

    const remaining = OCR_POLL_DEADLINE_MS - (Date.now() - (pollStartedAtRef.current || Date.now()));
    const timer = setTimeout(announce, Math.max(0, remaining));
    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId]);

  // Resume polling a job the deadline gave up on. Worth offering rather than
  // forcing a re-upload: by now the server-side reaper has usually reconciled
  // the job to FAILED, so one more fetch reveals the real outcome — and if the
  // worker simply came back late, the extraction is sitting there COMPLETED.
  const recheckOcrStatus = () => {
    if (!jobId) return;
    pollStartedAtRef.current = Date.now();
    stalledNotifiedRef.current = false;
    setOcrStalled(false);
    setError(null);
    jobStatusQuery.refetch();
  };

  // Stop polling only for definitive status errors. Transient mobile/network
  // timeouts should not discard an active OCR job after upload has succeeded.
  useEffect(() => {
    if (jobStatusQuery.error) {
      const msg = jobStatusQuery.error?.message || "Failed to check processing status.";
      if (isTransientPollingError(jobStatusQuery.error)) {
        console.warn("[OCR] status polling transient error; keeping job active", {
          jobId,
          message: msg,
          status: jobStatusQuery.error?.status || 0,
        });
        return;
      }
      clearOcrSession({ nextFile: null, clearError: false, cancelJob: false });
      setError(msg);
      addToast(msg, "error");
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobStatusQuery.error]);

  // `!!jobId` keeps the spinner up for the whole life of a server-side job, so
  // a stalled job has to drop out of it explicitly — otherwise the deadline
  // fires, the message appears, and the spinner carries on underneath it.
  const loading =
    uploadJobMutation.isPending
    || (!!jobId && !ocrStalled)
    || isCancellingUpload
    || demoRunning;
  const serverOcrStage = normalizeOcrStage(jobStatusQuery.data?.status, {
    isUploading: uploadJobMutation.isPending,
    hasJob: Boolean(jobId),
    isCancelling: isCancellingUpload,
  });

  useEffect(() => {
    // A demo replay drives the stage itself and has no server job, so
    // serverOcrStage is "" here -- and keepProgressMovingForward resets to ""
    // on a falsy next stage, which would wipe the demo's progress every render.
    if (demoRunning) return;
    setVisibleOcrStage((current) => keepProgressMovingForward(current, serverOcrStage));
  }, [serverOcrStage, demoRunning]);

  const processingStatus = visibleOcrStage || serverOcrStage;

  // 7. Save Mutation
  const saveTradeMutation = useMutation({
    mutationFn: async ({ idx = null, tradeSnapshot, setupRulesSnapshot, tradeDate }) => {
      const t = tradeSnapshot ?? (idx !== null ? trades[idx] : trade);
      const rules = setupRulesSnapshot ?? (idx !== null ? (t.setupRules || []) : setupRules);
      const selectedTradeDate = normalizeDateForInput(tradeDate ?? t?.tradeDate);
      const tradeData = buildTradePayload(t, isInd, rules, selectedTradeDate);
      const slot = t?._rowId ? `row:${t._rowId}` : idx !== null ? `idx:${idx}` : "single";
      const idempotencyKey = getSubmissionKey(slot);
      const payload = { ...tradeData, ocrJobId: uploadedJobId || jobId || undefined };
      // An unanswered attempt (timeout, dropped connection) is re-sent with the
      // same key until the server tells us what happened — see confirmedSave.
      const { res } = await submitWithConfirmation(
        () => createTrade(payload, marketType, { idempotencyKey }),
        { onRetrying: () => setConfirmingSave(true) }
      );
      return res;
    },
    onSettled: () => setConfirmingSave(false),
    onSuccess: (res, variables) => {
      const { idx, tradeSnapshot } = variables;
      // Retire the key: this submission is done, and any later save of this
      // row is a new write that must not be deduplicated against it.
      const t = tradeSnapshot ?? (idx !== null ? trades[idx] : trade);
      clearSubmissionKey(t?._rowId ? `row:${t._rowId}` : idx !== null ? `idx:${idx}` : "single");
      invalidateTradeDependentQueries(queryClient);

      rememberLogDefaults(marketType, res && typeof res === "object" && res.pair ? res : t);
      clearHandoff("checklist", marketType);
      // Multi-row review keeps the toast + one Mind Score reward; a single
      // save gets the reward sheet instead.
      if (idx !== null) {
        addToast("Trade saved to your Journal!", "success");
        announceJournalSaved("trade");
      } else {
        announceJournalSaved("trade", { handled: true });
      }

      if (idx !== null) {
        setSavedTrades(prev => {
          const updated = [...prev];
          updated[idx] = true;
          if (updated.every(Boolean)) {
            savedRef.current = true;
            setIsRedirecting(true);
            markOnboardingStep("tradeAdded", true).catch(() => {});
            const onboardingMode = searchParams?.get("onboarding") === "1";
            const journalRoute = isInd ? "/indian-market/trades" : "/trades";
            // Onboarding continues with the free Leak Scan.
            const dest = onboardingMode ? "/onboarding" : journalRoute;
            scheduleRedirect(res, dest);
          } else {
            // Not the last row: still refresh the quota pill from the response.
            applyQuotaFromResponse(queryClient, marketType, res);
          }
          return updated;
        });
      } else {
        savedRef.current = true;
        setSaved(true);
        setIsRedirecting(true);
        setUploadedJobId(null);
        processedTradeIdRef.current = null;
        userEditedFormRef.current = false;
        markOnboardingStep("tradeAdded", true).catch(() => {});
        const onboardingMode = searchParams?.get("onboarding") === "1";
        const journalRoute = isInd ? "/indian-market/trades" : "/trades";
        // Onboarding continues with the free Leak Scan.
        const dest = onboardingMode ? "/onboarding" : journalRoute;
        const quota = applyQuotaFromResponse(queryClient, marketType, res);
        setRedirectDest(dest);
        setLoggedSheet({
          trade: res && typeof res === "object" ? res : {},
          dest,
          viewDest: res?._id ? `${journalRoute}/view?id=${res._id}` : dest,
          lastFree: res?.showLastFreeTradeSheet && quota ? { quota } : null,
        });
      }
    },
    onError: (err) => {
      if (isTradeLimitError(err)) {
        setLimitBlock({ quota: tradeLimitQuota(err), requested: tradeLimitRequested(err) });
        return;
      }
      // Outcome unknown: the trade may be saved. Keep the key (not cleared on
      // error), so a manual retry still dedupes against the first attempt.
      if (isSaveUnconfirmedError(err)) {
        addToast(SAVE_UNCONFIRMED_MESSAGE, "error", 9000);
        return;
      }
      addToast(err.message || "Failed to save trade", "error");
    }
  });

  // 8. Actions
  const handleUpload = async () => {
    if (uploadJobMutation.isPending || jobId || isCancellingUpload || demoRunning) return;
    if (!file) return setError("Select file");
    if (isInd && broker === "AUTO") return setError("Select broker");

    // Demo runs entirely in the browser. Nothing is uploaded, so it can't count
    // against the free trade allowance, hit the paywall, collide with the
    // duplicate-image check, or leave a screenshot in cloud storage.
    if (isDemo) return runDemoExtraction();

    // Make sure the bytes are actually readable. An unreadable Android
    // content:// file would otherwise fail inside the request and show a
    // misleading "Network error". readPickedImage returns an in-memory copy.
    let fileToUpload;
    try {
      fileToUpload = await readPickedImage(file);
    } catch (err) {
      return setError(err.message);
    }

    // Compress BEFORE upload. PDFs and small images pass through unchanged.
    // Failures degrade gracefully — the original file is uploaded.
    try {
      const compressStart = performance.now();
      console.info("IMAGE_ORIGINAL_SIZE", { bytes: file.size, type: file.type, name: file.name });

      const result = await compressImage(fileToUpload);
      const compressMs = Math.round(performance.now() - compressStart);

      if (result.skipped) {
        console.info("IMAGE_COMPRESSION_SKIPPED", {
          reason: result.reason,
          originalSizeBytes: result.originalSize,
          durationMs: compressMs,
        });
      } else {
        console.info("IMAGE_COMPRESSED_SIZE", { bytes: result.compressedSize });
        console.info("IMAGE_COMPRESSION_RATIO", {
          ratio: result.compressionRatio,
          originalBytes: result.originalSize,
          compressedBytes: result.compressedSize,
          sourceDims: { w: result.sourceWidth, h: result.sourceHeight },
          targetDims: { w: result.targetWidth, h: result.targetHeight },
          durationMs: compressMs,
        });
        fileToUpload = result.file;
      }
    } catch (err) {
      console.warn("IMAGE_COMPRESSION_ERROR", { error: err?.message || String(err) });
      // Fall through with original file — never block the user on a
      // compression failure.
    }

    const sessionId = uploadSessionRef.current + 1;
    uploadSessionRef.current = sessionId;
    const cleared = await clearOcrSession({ nextFile: fileToUpload, cancelJob: true });
    if (!cleared) return;

    setVisibleOcrStage("uploading");
    const abortController = new AbortController();
    uploadAbortRef.current = abortController;
    uploadJobMutation.mutate({
      fileObj: fileToUpload,
      signal: abortController.signal,
      sessionId,
      uploadStartedAt: performance.now(),
    });
  };

  const handleChange = (e) => {
    userEditedFormRef.current = true;
    // Number boxes drop letters as they're typed or pasted.
    const update = { [e.target.name]: sanitizeNumericField(e.target.name, e.target.value) };
    if (e.target.name === "tradeDate") update._dateAutoFilled = false;
    if (DUPLICATE_KEY_FIELDS.has(e.target.name)) update._alreadyInJournal = false;
    setTrade(prev => ({ ...prev, ...update }));
  };
  const handleStrategyChange = (e) => {
    const value = e.target.value;
    setTrade(p => ({ ...p, strategy: value }));
    const select = strategies.find(s => s.name === value);
    setSetupRules(select?.rules?.length ? select.rules.map((r, i) => ({ id: r.id ?? i + 1, label: r.label, followed: false })) : []);
  };

  const handleTradeChange = (idx, e) => {
    userEditedFormRef.current = true;
    const fieldUpdate = { [e.target.name]: sanitizeNumericField(e.target.name, e.target.value) };
    if (e.target.name === "tradeDate") fieldUpdate._dateAutoFilled = false;
    if (DUPLICATE_KEY_FIELDS.has(e.target.name)) fieldUpdate._alreadyInJournal = false;
    setTrades(prev => {
      const copy = [...prev];
      copy[idx] = { ...copy[idx], ...fieldUpdate };
      return copy;
    });
  };

  const handleMultiTradeStrategyChange = (idx, e) => {
    const value = e.target.value;
    const select = strategies.find(s => s.name === value);
    const rules = select?.rules?.length ? select.rules.map((r, i) => ({ id: r.id ?? i + 1, label: r.label, followed: false })) : [];
    setTrades(prev => {
      const copy = [...prev];
      copy[idx] = { ...copy[idx], strategy: value, setupRules: rules };
      return copy;
    });
  };

  const tradeCount = trades.length > 1 ? trades.length : trade ? 1 : 0;

  const canSaveTrade = (tradeToSave) => {
    if (!tradeToSave?.pair || !String(tradeToSave.pair).trim()) {
      addToast(`Please enter a ${isInd ? "Symbol" : "Pair"} before saving`, "info");
      return false;
    }
    if (!tradeToSave?.tradeDate) {
      addToast("Trade date is required before saving", "info");
      return false;
    }
    if (accountCreatedDate && tradeToSave.tradeDate < accountCreatedDate) {
      addToast(`Trade date cannot be before your account creation date (${accountCreatedDate})`, "info");
      return false;
    }
    if (tradeToSave.tradeDate > getTodayInputValue()) {
      addToast("Trade date cannot be in the future", "info");
      return false;
    }
    if (!isInd) {
      const requiredForexFields = [
        ["entryPrice", "Entry price is required before saving"],
        ["exitPrice", "Exit price is required before saving"],
        ["lotSize", "Lot size is required before saving"],
        ["profit", "P&L is required before saving"],
        ["stopLoss", "Stop loss is required before saving"],
        ["takeProfit", "Take profit is required before saving"],
      ];

      for (const [field, message] of requiredForexFields) {
        if (!hasNumericValue(tradeToSave?.[field])) {
          addToast(message, "info");
          return false;
        }
      }

      if (!hasValue(tradeToSave?.riskRewardRatio)) {
        addToast("Planned R:R is required before saving", "info");
        return false;
      }
      if (tradeToSave?.riskRewardRatio === "custom" && !hasValue(tradeToSave?.riskRewardCustom)) {
        addToast("Custom R:R is required before saving", "info");
        return false;
      }
      if (strategies?.length > 0 && !hasValue(tradeToSave?.strategy)) {
        addToast("Strategy / setup is required before saving", "info");
        return false;
      }
      if (tradeToSave?.strategy === "Custom" && !hasValue(tradeToSave?.strategyCustom)) {
        addToast("Custom setup name is required before saving", "info");
        return false;
      }
      if (!hasValue(tradeToSave?.entryBasis)) {
        addToast("Entry basis is required before saving", "info");
        return false;
      }
      if (tradeToSave?.entryBasis === "Custom" && !hasValue(tradeToSave?.entryBasisCustom)) {
        addToast("Custom entry basis is required before saving", "info");
        return false;
      }
      if (!hasValue(tradeToSave?.session)) {
        addToast("Session is required before saving", "info");
        return false;
      }
      if (!hasValue(tradeToSave?.notes)) {
        addToast("Notes are required before saving", "info");
        return false;
      }
      if (!hasNumericValue(tradeToSave?.mood)) {
        addToast("Emotional state is required before saving", "info");
        return false;
      }
      if (!hasValue(tradeToSave?.confidence)) {
        addToast("Trade confidence is required before saving", "info");
        return false;
      }
      if (!Array.isArray(tradeToSave?.emotionalTags) || tradeToSave.emotionalTags.length === 0) {
        addToast("At least one emotional tag is required before saving", "info");
        return false;
      }
      if (!hasValue(tradeToSave?.wouldRetake)) {
        addToast("Would you retake this trade? is required before saving", "info");
        return false;
      }
    }
    if (isInd) {
      const isEquityTrade = String(tradeToSave?.instrumentType || "").toUpperCase() === "EQUITY";
      const hasOcrBackedProfit = Boolean(uploadedJobId || jobId) && hasNumericValue(tradeToSave?.profit);

      // P&L is always required, but entry/exit price are only required when
      // there's no P&L to fall back on. Many closed Indian positions (Avg =
      // 0.00 on the broker screenshot) never show a per-unit entry/exit
      // price — only the aggregate P&L — so don't force a fabricated price
      // just to pass validation when the real P&L was already extracted.
      if (!hasNumericValue(tradeToSave?.profit)) {
        addToast("P&L is required before saving", "info");
        return false;
      }

      // Entry/exit are validated as a pair only when at least one is filled
      // in — a partially-filled pair (e.g. a hallucinated placeholder in one
      // field) is worse than leaving both blank, so require both or neither.
      const hasEntry = hasNumericValue(tradeToSave?.entryPrice);
      const hasExit = hasNumericValue(tradeToSave?.exitPrice);
      if (hasEntry || hasExit) {
        if (!hasPositiveNumber(tradeToSave?.entryPrice)) {
          addToast("Entry price must be greater than 0", "info");
          return false;
        }
        if (!hasPositiveNumber(tradeToSave?.exitPrice)) {
          addToast("Exit price must be greater than 0", "info");
          return false;
        }
      }

      if (isEquityTrade) {
        if (!hasOcrBackedProfit && !hasPositiveNumber(tradeToSave?.sharesQty)) {
          addToast("Shares quantity is required for equity trades", "info");
          return false;
        }
      } else {
        if (!hasOcrBackedProfit && !hasPositiveNumber(tradeToSave?.quantity)) {
          addToast("Quantity/lots is required for option trades", "info");
          return false;
        }
        if (!hasOcrBackedProfit && !hasPositiveNumber(tradeToSave?.lotSize) && !inferIndianLotSize(tradeToSave)) {
          addToast("Lot size is required for option trades", "info");
          return false;
        }
      }

      if (!hasValue(tradeToSave?.entryBasis)) {
        addToast("Entry basis is required before saving", "info");
        return false;
      }
      if (tradeToSave?.entryBasis === "Custom" && !hasValue(tradeToSave?.entryBasisCustom)) {
        addToast("Custom entry basis is required before saving", "info");
        return false;
      }
      if (!hasNumericValue(tradeToSave?.mood)) {
        addToast("Mood is required before saving", "info");
        return false;
      }
      if (!hasValue(tradeToSave?.confidence)) {
        addToast("Confidence is required before saving", "info");
        return false;
      }
      if (!Array.isArray(tradeToSave?.emotionalTags) || tradeToSave.emotionalTags.length === 0) {
        addToast("At least one emotional tag is required before saving", "info");
        return false;
      }
      if (!hasValue(tradeToSave?.tradeQuality)) {
        addToast("Trade quality is required before saving", "info");
        return false;
      }
      // The server requires a strike and an expiry on every option trade,
      // including ones read from a screenshot.
      if (String(tradeToSave?.instrumentType || "").toUpperCase() !== "EQUITY") {
        if (!(Number(tradeToSave?.strikePrice) > 0)) {
          addToast("Strike price is required for option trades", "info");
          focusTradeField("strikePrice");
          return false;
        }
        if (!tradeToSave?.expiryDate) {
          addToast("Expiry date is required for option trades", "info");
          focusTradeField("expiryDate");
          return false;
        }
      }
    }
    // Rules shared by every trade form (R:R format, take-profit side, custom
    // entry basis, expiry vs trade date, number sanity).
    const ruleProblem = validateTradeRules(
      { ...tradeToSave, type: tradeToSave?.action || tradeToSave?.type },
      {
        market: isInd ? "Indian_Market" : "Forex",
        instrumentType: tradeToSave?.instrumentType,
        // A screenshot import keeps the broker's P&L when the server can't price the symbol.
        hasTrustedPnl: true,
        fields: reviewFieldsFor(isInd, tradeToSave),
      }
    );
    if (ruleProblem) {
      addToast(ruleProblem.message, "info");
      focusTradeField(ruleProblem.field);
      return false;
    }
    return true;
  };

  const handlePreExtractDateChange = (val) => {
    const today = getTodayInputValue();
    const min = accountCreatedDate || "";
    if (!val || val > today) {
      setPreExtractDate(today);
      return;
    }
    if (min && val < min) {
      setPreExtractDate(today);
      return;
    }
    setPreExtractDate(val);
  };

  // Safety net: the saved screen must never be a dead end. With no sheet
  // waiting for a tap, move on even if the scheduled redirect was lost.
  useEffect(() => {
    if (!isRedirecting || loggedSheet || lastFreeTradeSheet || !redirectDest) return undefined;
    const id = setTimeout(() => router.push(redirectDest), 4000);
    return () => clearTimeout(id);
  }, [isRedirecting, loggedSheet, lastFreeTradeSheet, redirectDest, router]);

  return {
    file, setFile: handleFileSelect, trade, setTrade, trades, savedTrades, loading, error, errorDetail, setError,
    extractedText, extractionInsights, strategies, setupsLoading, jobId, processingStatus, mounted, saved, isRedirecting,
    redirectDest,
    // True while the saved screen waits on a sheet tap rather than a timer.
    awaitingSheet: Boolean(loggedSheet || lastFreeTradeSheet),
    showCustomRR, setShowCustomRR, broker, setBroker, setupRules, isInd, marketType,
    tradeCount, tradeSubType, setTradeSubType,
    limitBlock,
    dismissLimitBlock: () => setLimitBlock(null),
    loggedTrade: loggedSheet?.trade || null,
    viewLoggedTrade: () => {
      const next = loggedSheet;
      setLoggedSheet(null);
      if (next) router.push(next.viewDest);
    },
    doneLoggedTrade: () => {
      const next = loggedSheet;
      setLoggedSheet(null);
      if (!next) return;
      if (next.lastFree) {
        pendingRedirectRef.current = next.dest;
        setLastFreeTradeSheet(next.lastFree);
        return;
      }
      router.push(next.dest);
    },
    lastFreeTradeSheet,
    closeLastFreeTradeSheet: () => {
      setLastFreeTradeSheet(null);
      const dest = pendingRedirectRef.current;
      pendingRedirectRef.current = null;
      if (dest) router.push(dest);
    },
    savingAll: saveTradeMutation.isPending || isBatchSaving,
    confirmingSave,
    // Polling gave up on a job that never reached a terminal status. The screen
    // should offer recheckOcrStatus() instead of an indefinite spinner.
    ocrStalled,
    recheckOcrStatus,
    handleUpload,
    clearOcrSession: async () => {
      uploadSessionRef.current += 1;
      await clearOcrSession({ nextFile: null, cancelJob: true, resetDate: true });
    },
    handleChange,
    handleStrategyChange,
    handleTradeChange,
    handleMultiTradeStrategyChange,
    isDemo,
    // `overrides` lets the caller pass freshly-committed data (e.g. tradeImages
    // just uploaded via TradeEvidenceSection) that bypasses setState's async
    // closure — mirrors the tradeOverrides pattern in useAddTrade.
    saveTrade: (overrides) => {
      if (isDemo) { addToast("Demo trade — not saved. Upload your own screenshot to save real trades to your Journal.", "info"); return; }
      if (saveTradeMutation.isPending || saved) return;
      const tradeToSave = overrides ? { ...trade, ...overrides } : trade;
      if (!canSaveTrade(tradeToSave)) return;
      saveTradeMutation.mutate({
        idx: null,
        tradeSnapshot: tradeToSave,
        setupRulesSnapshot: setupRules,
        tradeDate: tradeToSave.tradeDate,
      });
    },
    saveExtractedTrade: (idx, overrides) => {
      if (isDemo) { addToast("Demo trade — not saved. Upload your own screenshot to save real trades to your Journal.", "info"); return; }
      if (saveTradeMutation.isPending || savedTrades[idx]) return;
      const row = overrides ? { ...trades[idx], ...overrides } : trades[idx];
      if (!canSaveTrade(row)) return;
      saveTradeMutation.mutate({
        idx,
        tradeSnapshot: row,
        tradeDate: row.tradeDate,
      });
    },
    preExtractDate, handlePreExtractDateChange,
    todayInputMax: getTodayInputValue(),
    // `evidenceOverridesByIdx` is an optional { [tradeIndex]: tradeImages[] }
    // map — same async-closure workaround as saveExtractedTrade above, applied
    // per-row for the batch path.
    saveAllTrades: async (evidenceOverridesByIdx) => {
      if (isDemo) { addToast("Demo trades — not saved. Upload your own screenshot to save real trades to your Journal.", "info"); return; }
      // Edge #1: prevent double-tap from creating duplicate trades
      if (saveAllLockRef.current || saveTradeMutation.isPending) return;
      saveAllLockRef.current = true;

      try {
        // Edge #2: guard against saving when every trade was removed
        const unsaved = trades.filter((_, i) => !savedTrades[i]);
        if (unsaved.length === 0) {
          addToast("No trades to save — all entries have been removed.", "info");
          return;
        }

        // Edge #4: validate all trades first and report a single grouped summary
        // instead of firing one toast per failing trade.
        const failingIndices = [];
        const validIndices   = [];
        for (let i = 0; i < trades.length; i++) {
          if (savedTrades[i]) continue;
          // canSaveTrade fires individual toasts — suppress them during batch check
          // by running a silent version then showing one summary.
          const t = evidenceOverridesByIdx?.[i] ? { ...trades[i], tradeImages: evidenceOverridesByIdx[i] } : trades[i];
          const missingFields = [];
          if (!t?.pair || !String(t.pair).trim())                                          missingFields.push("Pair");
          if (!t?.tradeDate)                                                                missingFields.push("Trade Date");
          if (isInd) {
            const isEquityTrade = String(t?.instrumentType || "").toUpperCase() === "EQUITY";
            const hasOcrBackedProfit = Boolean(uploadedJobId || jobId) && hasNumericValue(t?.profit);
            // Entry/exit are only mandatory as a pair when at least one is
            // filled in — a closed position with no per-unit price (Avg =
            // 0.00) can save on P&L alone.
            const hasEntry = hasNumericValue(t?.entryPrice);
            const hasExit = hasNumericValue(t?.exitPrice);
            if (hasEntry || hasExit) {
              if (!hasPositiveNumber(t?.entryPrice))                                       missingFields.push("Entry Price");
              if (!hasPositiveNumber(t?.exitPrice))                                        missingFields.push("Exit Price");
            }
            if (!hasNumericValue(t?.profit))                                               missingFields.push("P&L");
            if (isEquityTrade) {
              if (!hasOcrBackedProfit && !hasPositiveNumber(t?.sharesQty))                 missingFields.push("Shares Quantity");
            } else {
              if (!hasOcrBackedProfit && !hasPositiveNumber(t?.quantity))                  missingFields.push("Quantity/Lots");
              if (!hasOcrBackedProfit && !hasPositiveNumber(t?.lotSize) && !inferIndianLotSize(t)) missingFields.push("Lot Size");
            }
            if (!hasValue(t?.entryBasis))                                                  missingFields.push("Entry Basis");
            if (t?.entryBasis === "Custom" && !hasValue(t?.entryBasisCustom))              missingFields.push("Custom Entry Basis");
            if (!hasNumericValue(t?.mood))                                                 missingFields.push("Mood");
            if (!hasValue(t?.confidence))                                                  missingFields.push("Confidence");
            if (!Array.isArray(t?.emotionalTags) || t.emotionalTags.length === 0)          missingFields.push("Emotional Tags");
            if (!hasValue(t?.tradeQuality))                                                missingFields.push("Trade Quality");
          } else {
            if (!hasNumericValue(t?.entryPrice))                                           missingFields.push("Entry Price");
            if (!hasNumericValue(t?.exitPrice))                                            missingFields.push("Exit Price");
            if (!hasNumericValue(t?.lotSize))                                              missingFields.push("Lot Size");
            if (!hasNumericValue(t?.profit))                                               missingFields.push("P&L");
            if (!hasNumericValue(t?.stopLoss))                                             missingFields.push("Stop Loss");
            if (!hasNumericValue(t?.takeProfit))                                           missingFields.push("Take Profit");
            if (!hasValue(t?.riskRewardRatio))                                             missingFields.push("R:R Ratio");
            if (!hasValue(t?.session))                                                     missingFields.push("Session");
            if (!hasValue(t?.notes))                                                       missingFields.push("Notes");
            if (!hasNumericValue(t?.mood))                                                 missingFields.push("Mood");
            if (!hasValue(t?.confidence))                                                  missingFields.push("Confidence");
            if (!Array.isArray(t?.emotionalTags) || t.emotionalTags.length === 0)         missingFields.push("Emotional Tags");
            if (!hasValue(t?.wouldRetake))                                                 missingFields.push("Would Retake");
            if (t?.riskRewardRatio === "custom" && !hasValue(t?.riskRewardCustom))         missingFields.push("Custom R:R");
            if (!hasValue(t?.entryBasis))                                                  missingFields.push("Entry Basis");
            if (t?.entryBasis === "Custom" && !hasValue(t?.entryBasisCustom))              missingFields.push("Custom Entry Basis");
          }
          // Checks the single-trade save already had and this path skipped.
          if (t?.tradeDate && accountCreatedDate && t.tradeDate < accountCreatedDate)      missingFields.push(`Trade Date (not before ${accountCreatedDate})`);
          if (t?.tradeDate && t.tradeDate > getTodayInputValue())                           missingFields.push("Trade Date (not in the future)");
          if (isInd && String(t?.instrumentType || "").toUpperCase() !== "EQUITY") {
            if (!(Number(t?.strikePrice) > 0))                                             missingFields.push("Strike Price");
            if (!t?.expiryDate)                                                            missingFields.push("Expiry Date");
          }
          const ruleProblem = validateTradeRules(
            { ...t, type: t?.action || t?.type },
            { market: isInd ? "Indian_Market" : "Forex", instrumentType: t?.instrumentType, hasTrustedPnl: true, fields: reviewFieldsFor(isInd, t) }
          );
          if (ruleProblem)                                                                 missingFields.push(ruleProblem.message);
          if (missingFields.length > 0) {
            failingIndices.push({ i, missingFields });
          } else {
            validIndices.push(i);
          }
        }

        if (failingIndices.length > 0) {
          const tradeLabels = failingIndices
            .map(({ i, missingFields }) => `Trade #${i + 1}: ${missingFields.join(", ")}`)
            .join(" · ");
          addToast(`Cannot save — missing fields: ${tradeLabels}`, "error");
          // Block the whole save: saving only the complete trades used to
          // redirect away and silently leave the rest of the screenshot unsaved.
          return;
        }

        const batchPayload = validIndices.map((i) => {
          const row = evidenceOverridesByIdx?.[i] ? { ...trades[i], tradeImages: evidenceOverridesByIdx[i] } : trades[i];
          return buildTradePayload(row, isInd, row.setupRules || [], normalizeDateForInput(row.tradeDate));
        });

        setIsBatchSaving(true);
        const toastId = addToast(`Saving ${batchPayload.length} trades...`, "loading", Infinity);
        try {
          const batchKey = getSubmissionKey("batch");
          const batchBody = { trades: batchPayload, ocrJobId: uploadedJobId || jobId || undefined };
          const { res: batchRes } = await submitWithConfirmation(
            () => createTradesBatch(batchBody, marketType, { idempotencyKey: batchKey }),
            { onRetrying: () => setConfirmingSave(true) }
          );

          clearSubmissionKey("batch");
          setSavedTrades(prev => {
            const updated = [...prev];
            validIndices.forEach((i) => { updated[i] = true; });
            return updated;
          });
          savedRef.current = true;
          setSaved(true);
          setIsRedirecting(true);
          setUploadedJobId(null);
          processedTradeIdRef.current = null;
          userEditedFormRef.current = false;
          invalidateTradeDependentQueries(queryClient);
          removeToast(toastId);
          addToast(`${batchPayload.length} trades imported successfully!`, "success");
          announceJournalSaved("import");
          markOnboardingStep("tradeAdded", true).catch(() => {});
          const onboardingMode = searchParams?.get("onboarding") === "1";
          const journalRoute = isInd ? "/indian-market/trades" : "/trades";
          // Onboarding continues with the free Leak Scan.
          const dest = onboardingMode ? "/onboarding" : journalRoute;
          scheduleRedirect(batchRes, dest);
        } catch (err) {
          removeToast(toastId);
          if (isTradeLimitError(err)) {
            // The server refuses the batch as a unit, so nothing was written.
            // The dialog states that explicitly — a bare toast would leave the
            // user unsure whether some of the import landed.
            setLimitBlock({ quota: tradeLimitQuota(err), requested: tradeLimitRequested(err) });
          } else if (isSaveUnconfirmedError(err)) {
            addToast(SAVE_UNCONFIRMED_MESSAGE, "error", 9000);
          } else {
            addToast(err?.message || "Batch import failed. Please review and try again.", "error");
          }
        } finally {
          setIsBatchSaving(false);
          setConfirmingSave(false);
        }
      } finally {
        saveAllLockRef.current = false;
      }
    },
    toggleSetupRule: id => setSetupRules(p => p.map(r => r.id === id ? { ...r, followed: !r.followed } : r)),
    updateSetupRuleLabel: (id, val) => setSetupRules(p => p.map(r => r.id === id ? { ...r, label: val } : r)),
    addSetupRule: () => setSetupRules(p => [...p, { id: Date.now(), label: "", followed: false }]),
    clearSetupRules: () => setSetupRules(p => p.map(r => ({ ...r, followed: false }))),
    toggleSetupRuleMulti: (tIdx, rId) => setTrades(p => p.map((t, i) => i !== tIdx ? t : { ...t, setupRules: t.setupRules.map(r => r.id === rId ? { ...r, followed: !r.followed } : r) })),
    updateSetupRuleLabelMulti: (tIdx, rId, v) => setTrades(p => p.map((t, i) => i !== tIdx ? t : { ...t, setupRules: t.setupRules.map(r => r.id === rId ? { ...r, label: v } : r) })),
    addSetupRuleMulti: (tIdx) => setTrades(p => p.map((t, i) => i !== tIdx ? t : { ...t, setupRules: [...(t.setupRules || []), { id: Date.now(), label: "", followed: false }] })),
    clearSetupRulesMulti: (tIdx) => setTrades(p => p.map((t, i) => i !== tIdx ? t : { ...t, setupRules: t.setupRules.map(r => ({ ...r, followed: false })) })),
    deleteTrade: (idx) => {
      // Edge #3: compute next arrays from the current closure values and call
      // each setter independently — calling setSavedTrades inside a setTrades
      // updater is a side-effect that React does not guarantee will be batched
      // atomically, which can leave the two arrays briefly out of sync.
      const nextTrades = trades.filter((_, i) => i !== idx);
      const nextSaved  = savedTrades.filter((_, i) => i !== idx);
      setTrades(nextTrades);
      setSavedTrades(nextSaved);

      // When multi-entry drops to a single remaining trade, hydrate single-trade mode
      // from that remaining row so calculations/UI stay aligned.
      if (nextTrades.length <= 1) {
        const remainingTrade = nextTrades[0] || null;
        setTrade(remainingTrade);
        setSaved(false);
        setSetupRules(remainingTrade?.setupRules || DEFAULT_SETUP_RULES);
      }
    },
  };
}
