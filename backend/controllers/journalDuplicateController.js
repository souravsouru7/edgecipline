"use strict";

const asyncHandler = require("../utils/asyncHandler");
const { findJournalDuplicates } = require("../services/journalDuplicateService");

// POST /api/indian/trades/duplicates  { trades: [...review rows] }
// → { duplicates: [{ index, tradeId }] }. Read-only; it never blocks a save.
exports.findDuplicates = asyncHandler(async (req, res) => {
  const duplicates = await findJournalDuplicates(req.user._id, req.body.trades);
  res.json({ duplicates });
});
