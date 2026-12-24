"use strict";

const mongoose = require("mongoose");

// AI Monthly Coach Letter (build-plan job 28, Elite): one personal letter per
// user, market and finished month. Saved once and never regenerated, so
// reading it again costs no AI.
const coachLetterSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    marketType: { type: String, enum: ["Forex", "Indian_Market"], required: true },
    month: { type: String, required: true, match: /^\d{4}-(0[1-9]|1[0-2])$/ },
    greetingName: { type: String, default: "" },
    opening: { type: String, required: true, maxlength: 600 },
    wins: { type: String, required: true, maxlength: 600 },
    leaks: { type: String, required: true, maxlength: 600 },
    focus: { type: String, required: true, maxlength: 600 },
    closing: { type: String, required: true, maxlength: 600 },
    model: { type: String, default: "" },
    // The month's figures the letter was written from (utils/coachLetter
    // letterStats). Kept with it, so a later trade edit can't make them disagree.
    stats: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);

coachLetterSchema.index({ user: 1, marketType: 1, month: 1 }, { unique: true });

module.exports = mongoose.model("CoachLetter", coachLetterSchema);
