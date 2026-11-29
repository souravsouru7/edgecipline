const mongoose = require("mongoose");

const weeklyReportSchema = new mongoose.Schema(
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
      default: "Forex",
      index: true,
    },
    periodType: {
      type: String,
      enum: ["rolling7d"],
      default: "rolling7d",
      index: true,
    },
    weekStart: { type: Date, required: true, index: true },
    weekEnd: { type: Date, required: true, index: true },

    snapshot: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    aiFeedback: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    aiModel: { type: String, default: "" },
    promptVersion: { type: String, default: "v1" },
    // Phase 3 tiers: the entitlement level the report was generated at
    // (basic | full | deep) and the report format version. Reports are kept
    // exactly as generated and stay readable after a downgrade; pre-tier
    // reports have neither (they were generated as "full", version 1).
    tierLevel: { type: String, default: null },
    reportVersion: { type: Number, default: null },
    // When usable (non-fallback) AI feedback was last written — the start of
    // the regeneration cooldown.
    aiGeneratedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

weeklyReportSchema.index({ user: 1, marketType: 1, periodType: 1, weekStart: 1, weekEnd: 1 }, { unique: true });
weeklyReportSchema.index({ user: 1, marketType: 1, weekStart: -1 });
weeklyReportSchema.index({ user: 1, marketType: 1, periodType: 1, createdAt: -1 });

module.exports = mongoose.model("WeeklyReport", weeklyReportSchema);

