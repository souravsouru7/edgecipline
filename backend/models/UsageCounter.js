"use strict";

const mongoose = require("mongoose");

// Durable, atomic usage counters for tier limits (Phase 3). One row per
// (user, key) — e.g. "ocr:day:2026-11-29", "ocr:month:2026-11". Increments are
// conditional on the limit inside the write (services/usageCounterService),
// and the unique index arbitrates a concurrent first increment, so no number
// of parallel requests can pass a cap. Rows expire on their own.
const usageCounterSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    key: { type: String, required: true },
    count: { type: Number, default: 0, min: 0 },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

usageCounterSchema.index({ user: 1, key: 1 }, { unique: true });
usageCounterSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("UsageCounter", usageCounterSchema);
