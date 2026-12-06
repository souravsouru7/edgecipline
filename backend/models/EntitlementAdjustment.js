"use strict";

const mongoose = require("mongoose");

// Ledger entries for Razorpay/manual entitlement time that is NOT backed by a
// Payment row. Together with Payment rows these are the inputs to
// entitlementLedgerService.computeRazorpayExpiry, which derives
// User.subscriptionExpiry instead of letting each writer nudge the date.
//
//   admin_extend     an admin granted (+days) from the admin console
//   admin_revoke     an admin removed time (-days)
//   legacy_baseline  one-time migration entry: time a user held before the
//                    ledger existed that no Payment row explains (past admin
//                    extensions, pre-ledger data). Written only by
//                    scripts/entitlementLedgerBaseline.js after review.
const ENTITLEMENT_ADJUSTMENT_SOURCES = ["admin_extend", "admin_revoke", "legacy_baseline"];

const entitlementAdjustmentSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    // Signed whole days for admin entries; legacy_baseline may carry a
    // fractional value (it is a measured surplus, converted from ms).
    days: {
      type: Number,
      required: true,
      validate: {
        validator: (value) => Number.isFinite(value) && value !== 0,
        message: "days must be a non-zero number",
      },
    },
    effectiveAt: {
      type: Date,
      required: true,
    },
    source: {
      type: String,
      enum: ENTITLEMENT_ADJUSTMENT_SOURCES,
      required: true,
    },
    // Tier the granted time is at (Phase 3). Absent = continue the user's
    // current tier (legacy_baseline rows, pre-tier admin grants).
    tier: {
      type: String,
      enum: ["starter", "pro", "elite"],
    },
    adminId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    reason: {
      type: String,
      default: "",
      maxlength: 200,
    },
  },
  { timestamps: true }
);

entitlementAdjustmentSchema.index({ user: 1, effectiveAt: 1 });

const EntitlementAdjustment = mongoose.model("EntitlementAdjustment", entitlementAdjustmentSchema);

module.exports = EntitlementAdjustment;
module.exports.ENTITLEMENT_ADJUSTMENT_SOURCES = ENTITLEMENT_ADJUSTMENT_SOURCES;
