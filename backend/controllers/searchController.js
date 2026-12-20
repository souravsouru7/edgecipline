"use strict";

const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const { success } = require("../utils/apiResponse");
const { searchTrades } = require("../services/tradeSearch.service");

// MongoDB's "operation exceeded time limit" (maxTimeMS).
const MAX_TIME_EXPIRED = 50;

const searchTradesHandler = asyncHandler(async (req, res) => {
  const { q, market, limit } = req.validated.query;
  try {
    return success(res, await searchTrades(req.user._id, { q, market, limit }));
  } catch (error) {
    if (error?.code === MAX_TIME_EXPIRED || error?.codeName === "MaxTimeMSExpired") {
      throw new ApiError(503, "Search is taking too long. Try a more specific word.", "SEARCH_TIMEOUT");
    }
    throw error;
  }
});

module.exports = { searchTradesHandler };
