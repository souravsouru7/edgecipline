"use strict";

// Backfill UserAsset ownership for images uploaded before ownership was
// recorded (Step 2, Task 5).
//
// Every publicId referenced by Trade / IndianTrade (tradeImages) or
// SetupStrategy (referenceImages) is attributed to a user ONLY when exactly
// one user references it. Ids referenced by several users are never
// attributed: they are either legitimately shared (rare) or evidence of the
// planting attack this fix closes — they go to a review CSV.
//
// Without a backfill the system is still safe (unrecorded ids are treated as
// legacy: destroyable only when nothing references them); the backfill makes
// ownership explicit so a legacy id can no longer be adopted by anyone.
//
//   node scripts/backfillUserAssets.js            dry-run: counts + review CSV
//   node scripts/backfillUserAssets.js --apply    write ownership rows
//
// Idempotent: existing UserAsset rows are never changed ($setOnInsert).

require("dotenv").config();

const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");

function collectReferences(docs, field, into) {
  for (const doc of docs) {
    for (const img of doc[field] || []) {
      const id = typeof img?.publicId === "string" ? img.publicId.trim() : "";
      if (!id) continue;
      if (!into.has(id)) into.set(id, new Set());
      into.get(id).add(String(doc.user));
    }
  }
}

/** Pure: split references into single-owner attributions and shared ids. */
function planAttribution(references) {
  const attribute = [];
  const shared = [];
  for (const [publicId, users] of references) {
    if (users.size === 1) attribute.push({ publicId, user: [...users][0] });
    else shared.push({ publicId, users: [...users] });
  }
  return { attribute, shared };
}

async function main() {
  const apply = process.argv.includes("--apply");
  const connectDB = require("../config/db");
  const Trade = require("../models/Trade");
  const IndianTrade = require("../models/IndianTrade");
  const SetupStrategy = require("../models/SetupStrategy");
  const UserAsset = require("../models/UserAsset");
  await connectDB();
  try {
    const references = new Map();
    const withImages = { "tradeImages.0": { $exists: true } };
    for await (const doc of Trade.find(withImages).select("user tradeImages.publicId").lean().cursor()) {
      collectReferences([doc], "tradeImages", references);
    }
    for await (const doc of IndianTrade.find(withImages).select("user tradeImages.publicId").lean().cursor()) {
      collectReferences([doc], "tradeImages", references);
    }
    for await (const doc of SetupStrategy.find({ "referenceImages.0": { $exists: true } }).select("user referenceImages.publicId").lean().cursor()) {
      collectReferences([doc], "referenceImages", references);
    }

    const { attribute, shared } = planAttribution(references);
    const existing = new Set((await UserAsset.find({ publicId: { $in: attribute.map((a) => a.publicId) } }).select("publicId").lean()).map((r) => r.publicId));
    const toWrite = attribute.filter((a) => !existing.has(a.publicId));

    const reviewPath = path.resolve(process.cwd(), `user-assets-shared-${new Date().toISOString().replace(/[:.]/g, "-")}.csv`);
    fs.writeFileSync(reviewPath, ["publicId,users", ...shared.map((s) => `${s.publicId},${s.users.join(" ")}`)].join("\n") + "\n");

    console.log("[user-asset-backfill] mode:", apply ? "APPLY" : "DRY-RUN");
    console.log("[user-asset-backfill] referenced ids:", references.size);
    console.log("[user-asset-backfill] single-owner (to attribute):", toWrite.length, "already recorded:", existing.size);
    console.log("[user-asset-backfill] shared by several users (review, never attributed):", shared.length, "→", reviewPath);

    if (apply && toWrite.length) {
      const ops = toWrite.map((a) => ({
        updateOne: {
          filter: { publicId: a.publicId },
          update: { $setOnInsert: { publicId: a.publicId, user: a.user, folder: a.publicId.split("/")[0] || "", deliveryType: "upload" } },
          upsert: true,
        },
      }));
      for (let i = 0; i < ops.length; i += 500) {
        await UserAsset.bulkWrite(ops.slice(i, i + 500), { ordered: false });
      }
      console.log("[user-asset-backfill] written:", toWrite.length);
    }
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error("[user-asset-backfill] failed:", error);
    process.exit(1);
  });
}

module.exports = { collectReferences, planAttribution };
