"use strict";

// Admin block / unblock of a user account.
//
// Blocked = accountStatus "disabled" with pendingDeletion false. Everything
// that already honours "disabled" (auth middleware, token refresh, password
// login, support desk, notifications, crons, Mentor Share) treats a blocked
// user as locked out; Google/Apple login check isAccountBlocked themselves.
//
// Block bumps tokenVersion (live access tokens stop working at once) and
// revokes every refresh token, so the user is signed out everywhere.
// Billing is NOT cancelled here — the admin is told when a paid plan is live.

const mongoose = require("mongoose");
const User = require("../models/Users");
const ApiError = require("../utils/ApiError");
const { revokeAllUserTokens } = require("./tokenService");
const { invalidateAuthCache } = require("./authCacheService");
const { getBillingProvider } = require("../utils/premium");
const { isAccountBlocked } = require("../utils/accountStatus");
const { logger } = require("../utils/logger");

const MAX_REASON_LENGTH = 300;
const PAID_PROVIDERS = new Set(["razorpay", "google_play", "app_store"]);

function cleanReason(reason) {
  if (reason === undefined || reason === null) return null;
  if (typeof reason !== "string") throw new ApiError(400, "Reason must be text.", "VALIDATION_ERROR");
  const text = reason.trim();
  if (text.length > MAX_REASON_LENGTH) {
    throw new ApiError(400, `Keep the reason under ${MAX_REASON_LENGTH} characters.`, "VALIDATION_ERROR");
  }
  return text || null;
}

function shape(user) {
  const provider = getBillingProvider(user);
  return {
    _id: user._id,
    accountStatus: user.accountStatus || "active",
    blocked: isAccountBlocked(user),
    blockedAt: user.blockedAt || null,
    blockedReason: user.blockedReason || null,
    // Blocking does not stop store/Razorpay billing; the admin UI warns.
    hasPaidPlan: PAID_PROVIDERS.has(provider),
    billingProvider: provider || null,
  };
}

// Checks shared by block and unblock. Returns the current user document.
async function loadTarget({ adminId, userId }) {
  if (adminId && String(adminId) === String(userId)) {
    throw new ApiError(400, "You can't block or unblock your own account.", "CANNOT_BLOCK_SELF");
  }
  const user = await User.findById(userId).lean();
  if (!user) throw new ApiError(404, "User not found", "NOT_FOUND");
  if (user.role === "admin") {
    throw new ApiError(403, "Admin accounts can't be blocked here.", "CANNOT_BLOCK_ADMIN");
  }
  if (user.pendingDeletion) {
    throw new ApiError(409, "This account is being deleted, so it can't be blocked or unblocked.", "DELETION_IN_PROGRESS");
  }
  return user;
}

async function blockUser({ adminId, userId, reason }) {
  const text = cleanReason(reason);
  const current = await loadTarget({ adminId, userId });
  if (isAccountBlocked(current)) return { changed: false, user: shape(current) };

  // One conditional write: a concurrent block, an admin role change or a
  // deletion that starts in between all make it match nothing.
  const updated = await User.findOneAndUpdate(
    {
      _id: current._id,
      role: { $ne: "admin" },
      pendingDeletion: { $ne: true },
      accountStatus: { $ne: "disabled" },
    },
    {
      $set: {
        accountStatus: "disabled",
        blockedAt: new Date(),
        blockedReason: text,
        blockedBy: adminId && mongoose.isValidObjectId(adminId) ? adminId : null,
      },
      $inc: { tokenVersion: 1 },
    },
    { new: true }
  ).lean();

  if (!updated) {
    // Lost a race: report whatever the account is now.
    const now = await loadTarget({ adminId, userId });
    return { changed: false, user: shape(now) };
  }

  await Promise.all([
    revokeAllUserTokens(updated._id),
    invalidateAuthCache(updated._id).catch(() => {}),
  ]);
  logger.warn("[Admin] user blocked", { adminId: String(adminId || ""), userId: String(updated._id), reason: text });
  return { changed: true, user: shape(updated) };
}

async function unblockUser({ adminId, userId }) {
  const current = await loadTarget({ adminId, userId });
  if (!isAccountBlocked(current)) return { changed: false, user: shape(current) };

  const updated = await User.findOneAndUpdate(
    { _id: current._id, accountStatus: "disabled", pendingDeletion: { $ne: true }, role: { $ne: "admin" } },
    { $set: { accountStatus: "active", blockedAt: null, blockedReason: null, blockedBy: null } },
    { new: true }
  ).lean();

  if (!updated) {
    const now = await loadTarget({ adminId, userId });
    return { changed: false, user: shape(now) };
  }

  await invalidateAuthCache(updated._id).catch(() => {});
  logger.warn("[Admin] user unblocked", { adminId: String(adminId || ""), userId: String(updated._id) });
  return { changed: true, user: shape(updated) };
}

module.exports = { MAX_REASON_LENGTH, blockUser, unblockUser };
