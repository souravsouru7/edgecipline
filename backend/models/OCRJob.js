const mongoose = require("mongoose");

// Bump when a change to screenshot reading makes earlier unsaved results
// wrong. Re-uploading such a screenshot then reads it again instead of
// reopening the old result.
//   1: Indian tickers come from NSE's list, not the AI's memory (2026-12-03)
const EXTRACTION_VERSION = 1;

const OCR_JOB_STATUSES = [
  "PENDING",
  "PROCESSING",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
  "CONFIRMED",
];

const ocrJobSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    marketType: {
      type: String,
      enum: ["Forex", "Indian_Market"],
      required: true,
    },
    tradeSubType: {
      type: String,
      enum: ["OPTION", "EQUITY", ""],
      default: "",
    },
    broker: {
      type: String,
      default: "",
      maxlength: 50,
    },
    uploadedImage: {
      imageUrl: { type: String, required: true },
      publicId: { type: String, default: "" },
      originalName: { type: String, default: "" },
      mimeType: { type: String, default: "" },
      bytes: { type: Number, default: 0 },
    },
    imageHash: {
      type: String,
      default: "",
    },
    requestedTradeDate: {
      type: Date,
      default: null,
    },
    status: {
      type: String,
      enum: OCR_JOB_STATUSES,
      default: "PENDING",
      index: true,
    },
    queueJobId: {
      type: String,
      default: "",
    },
    queueJobName: {
      type: String,
      default: "processOcrJob",
    },
    attemptsMade: {
      type: Number,
      default: 0,
    },
    processingStartedAt: {
      type: Date,
      default: null,
    },
    processedAt: {
      type: Date,
      default: null,
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
    confirmedAt: {
      type: Date,
      default: null,
    },
    confirmedTradeId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    confirmedTradeCollection: {
      type: String,
      enum: ["forex", "indian", ""],
      default: "",
    },
    error: {
      type: String,
      default: null,
    },
    // Why a FAILED job failed, for the free-tier upload allowance: "user"
    // (not a trade screenshot, unreadable image — the paid OCR call was made
    // on the user's input) counts against the daily cap; "system" (queue down,
    // worker crash, stalled, provider outage) never does.
    failureKind: {
      type: String,
      enum: ["user", "system", null],
      default: null,
    },
    // Paid-tier upload slot this job holds (Phase 3, uploadQuotaService):
    // the counter keys it was charged to. Refunded once (quotaRefundedAt)
    // when the job fails for a system reason or is cancelled.
    quotaReservation: {
      type: new mongoose.Schema(
        { dayKey: String, monthKey: String, tier: String },
        { _id: false }
      ),
      default: null,
    },
    quotaRefundedAt: {
      type: Date,
      default: null,
    },
    extractedData: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    extractionConfidence: {
      type: Number,
      default: 0,
    },
    // EXTRACTION_VERSION the result was read with. A re-upload of the same
    // screenshot reads it again when this is older (see upload.service).
    extractionVersion: {
      type: Number,
      default: 0,
    },
    legacyDraftFailureRetryCount: {
      type: Number,
      default: 0,
    },
    queueRecoveryAttempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: { expires: 0 },
    },
  },
  { timestamps: true }
);

ocrJobSchema.index({ user: 1, createdAt: -1 });
ocrJobSchema.index({ user: 1, status: 1, createdAt: -1 });
ocrJobSchema.index({ user: 1, imageHash: 1 });

module.exports = {
  EXTRACTION_VERSION,
  OCR_JOB_STATUSES,
  OCRJob: mongoose.model("OCRJob", ocrJobSchema),
};
