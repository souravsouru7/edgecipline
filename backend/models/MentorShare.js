"use strict";

const mongoose = require("mongoose");

// Mentor Share (build-plan job 29, Elite): a read-only link for a mentor.
// Only the sha256 of the link's token is stored — the token itself is shown
// to the owner once and never kept, so a database leak exposes no live link.
const mentorShareSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    tokenHash: { type: String, required: true, unique: true },
    // Last 4 characters, so the owner can tell links apart.
    tokenHint: { type: String, required: true, maxlength: 8 },
    mentorName: { type: String, required: true, trim: true, maxlength: 60 },
    markets: { type: [String], enum: ["Forex", "Indian_Market"], required: true },
    includeNotes: { type: Boolean, default: false },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    lastViewedAt: { type: Date, default: null },
    viewCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

mentorShareSchema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.model("MentorShare", mentorShareSchema);
