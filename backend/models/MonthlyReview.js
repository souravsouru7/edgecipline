"use strict";

const mongoose = require("mongoose");

// Elite Monthly Review (Phase 3, T12). One per user, market and calendar
// month. The snapshot is deterministic; `summary` is one AI-written narrative
// per month, or a deterministic fallback when the AI could not produce one.
// Stored as generated and never trimmed after a downgrade.
const monthlyReviewSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    marketType: { type: String, enum: ["Forex", "Indian_Market"], required: true },
    month: { type: String, required: true, match: /^\d{4}-(0[1-9]|1[0-2])$/ },
    periodStart: { type: Date, required: true },
    periodEnd: { type: Date, required: true },

    snapshot: { type: mongoose.Schema.Types.Mixed, required: true },
    summary: { type: mongoose.Schema.Types.Mixed, default: null },
    // "ai" | "fallback" (AI failed / unusable) | "insufficient_data"
    summarySource: { type: String, enum: ["ai", "fallback", "insufficient_data"], required: true },
    aiModel: { type: String, default: "" },
    aiGeneratedAt: { type: Date, default: null },

    tier: { type: String, default: null },
    reportVersion: { type: Number, required: true },
    promptVersion: { type: String, default: null },
    // Trade cache version the snapshot was built from (staleness check).
    dataVersion: { type: String, default: "" },
  },
  { timestamps: true }
);

monthlyReviewSchema.index({ user: 1, marketType: 1, month: 1 }, { unique: true });
monthlyReviewSchema.index({ user: 1, marketType: 1, month: -1 });

module.exports = mongoose.model("MonthlyReview", monthlyReviewSchema);
