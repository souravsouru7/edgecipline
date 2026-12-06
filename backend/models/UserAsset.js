"use strict";

const mongoose = require("mongoose");

// Who uploaded each Cloudinary asset. Written by the upload middleware the
// moment an upload succeeds, first writer wins ($setOnInsert), and never
// reassigned. utils/assetOwnership.js uses it to refuse to destroy, or to
// accept onto a record, an image the caller does not own.
//
// Cloudinary folders are shared by all users (trades/, trade-evidence/,
// setup-references/), so the public id alone says nothing about ownership.
const userAssetSchema = new mongoose.Schema(
  {
    publicId: { type: String, required: true, unique: true, trim: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    folder: { type: String, default: "" },
    deliveryType: { type: String, default: "upload" },
  },
  { timestamps: true }
);

module.exports = mongoose.model("UserAsset", userAssetSchema);
