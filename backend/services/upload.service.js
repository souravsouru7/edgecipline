const mongoose = require("mongoose");
const cloudinary = require("../config/cloudinary");
const ApiError = require("../utils/ApiError");
const { cancelOcrJob, createOcrJob, getOcrJobStatus, jobHasUnsavedTrades } = require("./ocrJob.service");
const { OCRJob, EXTRACTION_VERSION } = require("../models/OCRJob");
const { ocrQueue } = require("../queues/ocrQueue");
const { logger } = require("../utils/logger");
const { normalizeTradeDate } = require("../utils/dateUtils");
const { isRedisReady } = require("../config/redis");
const tradeQuotaService = require("./tradeQuotaService");
const { isPremium } = require("../utils/premium");
const { appConfig } = require("../config");
const { getUploadQuota, releaseReservation, reserveUpload } = require("./uploadQuotaService");

// Superseded by the tier allowance (uploadQuotaService.reserveUpload) for
// uploads; kept only for any caller outside the upload path.
async function assertPremiumDailyUploadCap(user) {
  if (!isPremium(user)) return;
  const limit = Number(appConfig.ai.uploadPremiumDailyLimit) || 0;
  if (limit <= 0) return;
  const dayStart = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
  const used = await OCRJob.countDocuments({ user: user._id, createdAt: { $gte: dayStart } });
  if (used >= limit) {
    throw new ApiError(
      429,
      `You've reached today's limit of ${limit} screenshot uploads. You can still add trades manually, and uploads reset at 00:00 UTC.`,
      "UPLOAD_DAILY_LIMIT",
      { limit, used },
      true
    );
  }
}

// Free uploads (Step 2, Task 6). The trade quota is only CHECKED at upload and
// charged when a trade is saved, so a free user who never saves could trigger
// unlimited paid OCR + Gemini calls (only 20/min applied). Two provisional
// limits, both counted from live OCRJob rows:
//   - daily: jobs created since 00:00 UTC, excluding failures that were our
//     fault (failureKind "system") — a non-trade image still counts, its OCR
//     call was paid for;
//   - outstanding unsaved: jobs in flight or extracted-but-not-saved. They
//     expire with the job (24h), so a user is never locked out permanently.
// Mode "observe" (default) only logs FREE_UPLOAD_CAP_WOULD_BLOCK; "enforce"
// answers with the same 429 UPLOAD_DAILY_LIMIT shape shipped apps already
// receive for the premium cap.
const OUTSTANDING_STATUSES = ["PENDING", "PROCESSING", "COMPLETED"];

// The Free allowance: AI screenshot reads per calendar month (UTC). Unlike
// the daily caps above this is always enforced — logging itself is free and
// unlimited, so this is the one Free limit. Same 429 UPLOAD_DAILY_LIMIT shape
// shipped apps already handle ("you can still add trades manually").
async function assertFreeMonthlyReads(user, now = new Date()) {
  const limit = Number(appConfig.ai.freeAiReadsPerMonth) || 0;
  if (limit <= 0) return null;
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const used = await OCRJob.countDocuments({ user: user._id, createdAt: { $gte: monthStart }, failureKind: { $ne: "system" } });
  if (used < limit) return { limit, used, remaining: limit - used };
  throw new ApiError(
    429,
    `You've used this month's ${limit} free screenshot reads. You can still log trades by typing them in, and reads reset on the 1st.`,
    "UPLOAD_DAILY_LIMIT",
    { limit, used, reason: "monthly" },
    true
  );
}

async function assertFreeUploadAllowance(user) {
  if (isPremium(user)) return null;
  // Over the day's AI budget, Free screenshot reads pause (typing a trade in
  // is never blocked). Same 429 shape shipped apps already handle.
  if (await require("../utils/aiUsage").isOverDailyBudget()) {
    throw new ApiError(
      429,
      "AI screenshot reads are paused for today. You can still log the trade by typing it in.",
      "UPLOAD_DAILY_LIMIT",
      { limit: 0, used: 0, reason: "paused" },
      true
    );
  }
  await assertFreeMonthlyReads(user);
  const mode = String(appConfig.ai.freeUploadCapMode || "observe").toLowerCase();
  if (mode === "off") return null;
  const dailyLimit = Number(appConfig.ai.freeUploadDailyLimit) || 0;
  const unsavedLimit = Number(appConfig.ai.freeUnsavedExtractionLimit) || 0;
  if (dailyLimit <= 0 && unsavedLimit <= 0) return null;

  const dayStart = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);
  const [usedToday, outstanding] = await Promise.all([
    dailyLimit > 0
      ? OCRJob.countDocuments({ user: user._id, createdAt: { $gte: dayStart }, failureKind: { $ne: "system" } })
      : 0,
    unsavedLimit > 0
      ? OCRJob.countDocuments({ user: user._id, status: { $in: OUTSTANDING_STATUSES } })
      : 0,
  ]);

  let reason = null;
  if (dailyLimit > 0 && usedToday >= dailyLimit) reason = "daily";
  else if (unsavedLimit > 0 && outstanding >= unsavedLimit) reason = "unsaved";
  if (!reason) return null;

  const details = { limit: reason === "daily" ? dailyLimit : unsavedLimit, used: reason === "daily" ? usedToday : outstanding, reason };
  if (mode !== "enforce") {
    logger.warn("FREE_UPLOAD_CAP_WOULD_BLOCK", { userId: String(user._id), mode, usedToday, outstanding, dailyLimit, unsavedLimit, reason });
    return { wouldBlock: true, ...details };
  }
  const message = reason === "daily"
    ? `You've reached today's limit of ${dailyLimit} screenshot uploads on the free plan. You can still add trades manually, and uploads reset at 00:00 UTC.`
    : `You have ${outstanding} extracted screenshots waiting to be saved. Save them to your journal to upload more (unsaved screenshots clear after 24 hours), or add trades manually.`;
  throw new ApiError(429, message, "UPLOAD_DAILY_LIMIT", details, true);
}

const BROKER_MAX_LENGTH = 50;
const ACTIVE_DUPLICATE_STATUSES = ["PENDING", "PROCESSING", "COMPLETED", "CONFIRMED"];

async function findDuplicateUploadJob(userId, imageHash) {
  if (!imageHash) return null;
  const job = await OCRJob.findOne({
    user: userId,
    imageHash,
    status: { $in: ACTIVE_DUPLICATE_STATUSES },
  })
    .sort({ createdAt: -1 })
    .select("status marketType extractedData confirmedTradeId extractionVersion")
    .lean();
  // An unsaved result read by older extraction code may be wrong (e.g. a
  // guessed ticker). Retire it and read the screenshot again. Saved
  // (CONFIRMED) jobs are left alone: a trade already points at them.
  if (job?.status === "COMPLETED" && (job.extractionVersion || 0) < EXTRACTION_VERSION) {
    await OCRJob.updateOne({ _id: job._id, user: userId, status: "COMPLETED" }, { $set: { status: "CANCELLED" } });
    return null;
  }
  // A confirmed screenshot that still has unsaved trades (one of several was
  // saved, or a saved one was deleted) reopens like a completed one, so the
  // user can save what is left instead of being blocked.
  // The job is set back to COMPLETED because clients only render extracted
  // trades for COMPLETED jobs (shipped app builds included).
  if (job?.status === "CONFIRMED" && (await jobHasUnsavedTrades(userId, job))) {
    await OCRJob.updateOne({ _id: job._id, user: userId, status: "CONFIRMED" }, { $set: { status: "COMPLETED" } });
    return { ...job, status: "COMPLETED" };
  }
  return job;
}

// The job the caller is colliding with is the job they almost certainly want
// to see: a refresh or a dropped response mid-upload leaves the extraction
// running with nothing on screen, and re-uploading the same screenshot is the
// obvious thing to try next. Handing back the id lets the client reconnect to
// it instead of dead-ending on "check your trade log", where nothing was ever
// saved.
function buildDuplicateError(duplicateJob) {
  const stillProcessing =
    duplicateJob.status === "PENDING" || duplicateJob.status === "PROCESSING";

  return new ApiError(
    409,
    stillProcessing
      ? "This screenshot is already being processed. Reconnecting you to it now."
      : duplicateJob.status === "CONFIRMED"
      ? "You already saved this screenshot as a trade. Check your trade log before uploading it again."
      : "You already uploaded this exact screenshot. Reopening the extraction we already have.",
    "DUPLICATE_UPLOAD",
    {
      jobId: duplicateJob._id?.toString?.() || String(duplicateJob._id),
      jobStatus: duplicateJob.status,
      // CONFIRMED means a trade already exists; there is nothing to resume.
      resumable: duplicateJob.status !== "CONFIRMED",
    }
  );
}

async function cleanupFailedUpload({ jobId, uploadedImage, userId, error }) {
  if (!jobId && uploadedImage?.publicId) {
    await cloudinary.uploader.destroy(uploadedImage.publicId, {
      resource_type: "image",
    }).catch((cleanupError) => {
      logger.warn("Failed to delete orphan Cloudinary upload", {
        publicId: uploadedImage.publicId,
        error: cleanupError.message,
      });
    });
  }

  logger.error("Upload enqueue error", {
    userId,
    jobId,
    error: error.message,
    stack: error.stack,
  });
}

async function submitTradeUpload({ user, body, query, uploadedImage, file }) {
  let jobId = null;
  let quotaReservation = null;

  try {
    if (!user) {
      throw new ApiError(401, "Not authorized, user missing", "AUTH_FAILED");
    }

    if (!uploadedImage?.imageUrl) {
      throw new ApiError(400, "Image file is required.", "VALIDATION_ERROR");
    }

    // Checked before the quota gate so a duplicate never reports a limit the
    // user is not actually hitting with this request.
    const duplicateJob = await findDuplicateUploadJob(user._id, uploadedImage.imageHash);
    if (duplicateJob) {
      throw buildDuplicateError(duplicateJob);
    }

    if (!isRedisReady()) {
      throw new ApiError(
        503,
        "OCR queue is temporarily unavailable. Please try again in a moment.",
        "OCR_QUEUE_UNAVAILABLE",
        null,
        true // safe, actionable wording — don't let the 5xx mask hide it
      );
    }

    // Parsed before the gate so the allowance that is checked is the one for
    // the market being uploaded into — the quota is per-market.
    const allowedMarketTypes = new Set(["Forex", "Indian_Market"]);
    const rawMarketType = String(body.marketType || query.marketType || "Forex").trim();
    if (!allowedMarketTypes.has(rawMarketType)) {
      throw new ApiError(400, "Invalid marketType. Allowed: Forex, Indian_Market", "VALIDATION_ERROR");
    }
    const marketType = rawMarketType;

    // One limit governs manual entry and AI upload alike. This counts lifetime
    // trade ROWS, so it consumes nothing: the authoritative charge stays at
    // trade insert (assertCanCreateTrades in the create/confirm controllers),
    // and an upload that never becomes a trade costs the user nothing. Failing
    // here rather than after the extraction means a blocked user is told before
    // we spend a Vision + Gemini call on them.
    await tradeQuotaService.assertCanCreateTrades({
      user,
      market: marketType,
      count: 1,
    });
    // Free: the Step 2 allowance (mode-controlled). Paid tiers: an atomic
    // daily + monthly reservation, taken just before the job is created.
    await assertFreeUploadAllowance(user);

    const tradeSubTypeRaw = String(body.tradeSubType || query.tradeSubType || "").trim().toUpperCase();
    const tradeSubType = marketType === "Indian_Market" && tradeSubTypeRaw === "EQUITY" ? "EQUITY" : "OPTION";

    const brokerOverrideRaw = String(body.broker || query.broker || "")
      .trim()
      .replace(/[^\w\s\-.()/]/g, "")
      .slice(0, BROKER_MAX_LENGTH);
    const brokerOverride =
      brokerOverrideRaw && brokerOverrideRaw.toUpperCase() !== "AUTO"
        ? brokerOverrideRaw
        : null;

    const requestedTradeDateRaw = String(body.tradeDate || query.tradeDate || "").trim();
    const requestedTradeDate = requestedTradeDateRaw
      ? normalizeTradeDate(requestedTradeDateRaw, { accountCreatedAt: user.createdAt })
      : new Date();

    logger.info("OCR image received for processing", {
      originalName: uploadedImage.originalName || file?.originalname,
      mimeType: uploadedImage.mimeType || file?.mimetype,
      bytes: uploadedImage.bytes || file?.size,
      marketType,
      userId: user._id,
    });

    quotaReservation = await reserveUpload(user);
    const job = await createOcrJob({
      user,
      uploadedImage,
      marketType,
      tradeSubType,
      broker: brokerOverride,
      requestedTradeDate,
      quotaReservation,
    });
    jobId = job.jobId;

    return {
      success: true,
      jobId,
      status: "PENDING",
    };
  } catch (error) {
    // A slot reserved for a job that was never created is given back here;
    // once the job exists, its own failure paths refund it.
    if (quotaReservation && !jobId) {
      await releaseReservation(user._id, quotaReservation).catch(() => {});
    }
    await cleanupFailedUpload({
      jobId,
      uploadedImage,
      userId: user?._id?.toString(),
      error,
    });
    throw error;
  }
}

async function getUploadJobStatus(userId, jobId) {
  if (!mongoose.Types.ObjectId.isValid(jobId)) {
    throw new ApiError(404, "Job not found or unauthorized", "NOT_FOUND");
  }
  return getOcrJobStatus(userId, jobId);
}

async function cancelUploadJob(userId, jobId) {
  if (!mongoose.Types.ObjectId.isValid(jobId)) {
    throw new ApiError(404, "Job not found or unauthorized", "NOT_FOUND");
  }
  return cancelOcrJob(userId, jobId);
}

async function getUploadQueueHealth() {
  if (!isRedisReady()) {
    return {
      redisReady: false,
      queueReady: false,
      counts: null,
    };
  }

  const counts = await ocrQueue.getJobCounts(
    "waiting",
    "active",
    "delayed",
    "failed",
    "completed",
    "paused",
    "prioritized"
  );

  return {
    redisReady: true,
    queueReady: true,
    counts,
  };
}

module.exports = {
  assertFreeUploadAllowance,
  assertFreeMonthlyReads,
  getUploadQuota,
  cancelUploadJob,
  getUploadQueueHealth,
  getUploadJobStatus,
  submitTradeUpload,
};
