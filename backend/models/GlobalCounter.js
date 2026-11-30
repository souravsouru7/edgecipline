"use strict";

const mongoose = require("mongoose");

// App-wide counters that are not per user, e.g. "founding_member" (seats
// handed out). Increments are conditional inside the write, so concurrent
// requests can never pass a limit or hand out the same number twice.
const globalCounterSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    count: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true, versionKey: false }
);

module.exports = mongoose.model("GlobalCounter", globalCounterSchema);
