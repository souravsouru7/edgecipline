"use strict";

const mongoose = require("mongoose");

// Last Free AI Leak Scan result per user (Strategy PDF Section 5), so the
// page can show it again after a reload — a scan is limited, so losing the
// result would waste it. Only the computed numbers are kept: no images, no
// saved trades. Rows expire on their own.
const RETENTION_DAYS = 90;

const leakScanSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    marketType: { type: String, enum: ["Forex", "Indian_Market"], required: true },
    currency: { type: String, enum: ["INR", "USD"], required: true },
    imagesRead: { type: Number, default: 0 },
    tradesFromScreenshots: { type: Number, default: 0 },
    tradesFromJournal: { type: Number, default: 0 },
    // Output of utils/leakScan.computeLeakScan (full detail; shaped per tier
    // when it is served).
    result: { type: mongoose.Schema.Types.Mixed, required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

leakScanSchema.index({ user: 1, createdAt: -1 });
leakScanSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

leakScanSchema.statics.RETENTION_DAYS = RETENTION_DAYS;

module.exports = mongoose.model("LeakScan", leakScanSchema);
