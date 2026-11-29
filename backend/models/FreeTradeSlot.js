"use strict";

const mongoose = require("mongoose");

// One row per free-tier trade allowance slot actually used (Step 2, Task 11).
//
// The free limit (2 per market) used to be count-then-insert, so two saves
// racing from the same account both passed and the user ended with 3 trades.
// A transaction cannot close that: snapshot isolation lets both inserts commit.
// This unique index can: each newly saved trade claims the slot equal to its
// rank among the user's lifetime trades, and two trades can never hold the
// same slot. See tradeQuotaService.enforceFreeTradeSlots.
const freeTradeSlotSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    market: { type: String, enum: ["Forex", "Indian_Market"], required: true },
    slot: { type: Number, required: true, min: 1 },
    tradeId: { type: mongoose.Schema.Types.ObjectId, required: true },
  },
  { timestamps: true }
);

freeTradeSlotSchema.index({ user: 1, market: 1, slot: 1 }, { unique: true });

module.exports = mongoose.model("FreeTradeSlot", freeTradeSlotSchema);
