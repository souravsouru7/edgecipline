"use strict";

const mongoose = require("mongoose");

// AI Pre-market Plan (build-plan job 25): one plan per user, market and local
// day. The unique index is also the AI cost cap (one call per day per
// market). Rows expire on their own.
const RETENTION_DAYS = 14;

const premarketPlanSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    market: { type: String, enum: ["Forex", "Indian_Market"], required: true },
    // YYYY-MM-DD in the user's timezone.
    dateKey: { type: String, required: true },
    headline: { type: String, required: true, maxlength: 300 },
    bullets: { type: [String], default: [] },
    // The computed patterns the plan was built from (numbers come from code).
    patterns: { type: mongoose.Schema.Types.Mixed, default: [] },
    tradesRead: { type: Number, default: 0 },
    model: { type: String, default: "" },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

premarketPlanSchema.index({ user: 1, market: 1, dateKey: 1 }, { unique: true });
premarketPlanSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

premarketPlanSchema.statics.RETENTION_DAYS = RETENTION_DAYS;

module.exports = mongoose.model("PremarketPlan", premarketPlanSchema);
