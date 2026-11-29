"use strict";

// Cloudinary ownership checks (Step 2, Task 5).
//
// Clients send image `publicId`s back on trade and setup saves, and every
// destroy path used to delete whatever id disappeared from the list. Folders
// are shared by all users, so a user could plant another user's id on their
// own record, remove it, and have the server delete the victim's file — or
// any public asset in the account whose URL they had seen.
//
// Two defences:
//   1. sanitizeImagePublicIds — on save, a publicId is kept only if the caller
//      owns it (UserAsset) or it is already on the record being edited.
//      Anything else keeps its URL but loses its publicId, so it can never be
//      destroyed through this record. No 400: shipped apps resend existing
//      images on every edit and must keep working.
//   2. filterDestroyable — a destroy goes ahead only for ids that are
//      (a) inside an allowlisted folder, (b) owned by the caller, or legacy
//      (no ownership record) and (c) no longer referenced by ANY document.
//      Call it after the write that dropped the reference.
// When in doubt the image is left in place: an orphan is harmless, a wrong
// delete is not.

const UserAsset = require("../models/UserAsset");
const { logger } = require("./logger");

const DESTROYABLE_PREFIXES = ["trades/", "trade-evidence/", "setup-references/"];

function uniqueIds(publicIds) {
  return [...new Set((publicIds || []).filter((id) => typeof id === "string" && id.trim()).map((id) => id.trim()))];
}

function hasDestroyablePrefix(publicId) {
  return DESTROYABLE_PREFIXES.some((prefix) => publicId.startsWith(prefix));
}

async function recordUserAsset({ userId, publicId, folder = "", deliveryType = "upload" }) {
  if (!userId || !publicId) return false;
  try {
    await UserAsset.updateOne(
      { publicId },
      { $setOnInsert: { publicId, user: userId, folder, deliveryType } },
      { upsert: true }
    );
    return true;
  } catch (error) {
    if (error?.code === 11000) return true; // concurrent insert, first writer won
    logger.warn("USER_ASSET_RECORD_FAILED", { publicId, error: error?.message });
    return false;
  }
}

async function ownersOf(publicIds) {
  if (!publicIds.length) return new Map();
  const rows = await UserAsset.find({ publicId: { $in: publicIds } }).select("publicId user").lean();
  return new Map(rows.map((row) => [row.publicId, String(row.user)]));
}

// Models are required lazily: trade/setup models are heavy and some callers
// (upload middleware) never need them.
async function stillReferenced(publicIds) {
  if (!publicIds.length) return new Set();
  const Trade = require("../models/Trade");
  const IndianTrade = require("../models/IndianTrade");
  const SetupStrategy = require("../models/SetupStrategy");
  const [trades, indianTrades, setups] = await Promise.all([
    Trade.find({ "tradeImages.publicId": { $in: publicIds } }).select("tradeImages.publicId").lean(),
    IndianTrade.find({ "tradeImages.publicId": { $in: publicIds } }).select("tradeImages.publicId").lean(),
    SetupStrategy.find({ "referenceImages.publicId": { $in: publicIds } }).select("referenceImages.publicId").lean(),
  ]);
  const wanted = new Set(publicIds);
  const referenced = new Set();
  for (const doc of [...trades, ...indianTrades]) {
    for (const img of doc.tradeImages || []) if (wanted.has(img?.publicId)) referenced.add(img.publicId);
  }
  for (const doc of setups) {
    for (const img of doc.referenceImages || []) if (wanted.has(img?.publicId)) referenced.add(img.publicId);
  }
  return referenced;
}

/**
 * Which of `publicIds` may be destroyed on behalf of `userId`.
 * Returns { allowed: string[], refused: [{ publicId, reason }] }.
 */
async function filterDestroyable(userId, publicIds) {
  const ids = uniqueIds(publicIds);
  const refused = [];
  const inFolder = ids.filter((id) => {
    if (hasDestroyablePrefix(id)) return true;
    refused.push({ publicId: id, reason: "outside_allowed_folders" });
    return false;
  });
  const [owners, referenced] = await Promise.all([ownersOf(inFolder), stillReferenced(inFolder)]);
  const allowed = [];
  for (const id of inFolder) {
    const owner = owners.get(id);
    if (owner && owner !== String(userId)) refused.push({ publicId: id, reason: "owned_by_another_user" });
    else if (referenced.has(id)) refused.push({ publicId: id, reason: "still_referenced" });
    else allowed.push(id);
  }
  const foreign = refused.filter((r) => r.reason === "owned_by_another_user");
  if (foreign.length) {
    logger.warn("CLOUDINARY_FOREIGN_DESTROY_REFUSED", {
      userId: String(userId),
      publicIds: foreign.map((r) => r.publicId),
    });
  }
  return { allowed, refused };
}

/**
 * Strip publicIds the caller may not attach. `keepPublicIds` are ids already
 * on the record being edited (legitimately there, possibly pre-ownership).
 * Returns a new array; images without a publicId are passed through.
 */
async function sanitizeImagePublicIds(userId, images, { keepPublicIds = [] } = {}) {
  if (!Array.isArray(images) || !images.length) return images;
  const keep = new Set(uniqueIds(keepPublicIds));
  const candidates = uniqueIds(images.map((img) => img?.publicId)).filter((id) => !keep.has(id));
  if (!candidates.length) return images;
  const owners = await ownersOf(candidates);
  const stripped = [];
  const result = images.map((img) => {
    const id = typeof img?.publicId === "string" ? img.publicId.trim() : "";
    if (!id || keep.has(id) || owners.get(id) === String(userId)) return img;
    stripped.push(id);
    return { ...img, publicId: "" };
  });
  if (stripped.length) {
    logger.warn("IMAGE_PUBLIC_ID_STRIPPED", { userId: String(userId), publicIds: stripped });
  }
  return result;
}

/** Destroy, keeping only ids that pass filterDestroyable. */
async function destroyOwnedImages(userId, publicIds, destroyFn) {
  const { allowed, refused } = await filterDestroyable(userId, publicIds);
  if (!allowed.length) return { destroyed: 0, failed: 0, refused: refused.length };
  const outcome = await destroyFn(allowed);
  await UserAsset.deleteMany({ publicId: { $in: allowed } }).catch(() => {});
  return { ...(outcome || {}), refused: refused.length };
}

module.exports = {
  DESTROYABLE_PREFIXES,
  destroyOwnedImages,
  filterDestroyable,
  recordUserAsset,
  sanitizeImagePublicIds,
};
