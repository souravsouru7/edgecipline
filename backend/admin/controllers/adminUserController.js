const User = require("../../models/Users");
const EntitlementAdjustment = require("../../models/EntitlementAdjustment");
const { nextRazorpayStateForUser, syncRazorpayEntitlement } = require("../../services/entitlementLedgerService");
const { LEGACY_PAID_TIER, normalizeTier } = require("../../constants/plans");
const Trade = require("../../models/Trade");
const IndianTrade = require("../../models/IndianTrade");
const ApiError = require("../../utils/ApiError");
const asyncHandler = require("../../utils/asyncHandler");
const { logger } = require("../../utils/logger");
const { invalidateAuthCache } = require("../../services/authCacheService");
const { runWithOptionalTransaction } = require("../../utils/optionalTransaction");
const {
  adminTierFields,
  getTierSummary,
  parseTierQuery,
  userIdFilterForTier,
} = require("../../services/adminTierService");
const accountBlockService = require("../../services/accountBlockService");

/**
 * @desc    Get all users with their statistics
 * @route   GET /api/admin/users
 * @access  Private/Admin
 */
exports.getAllUsers = asyncHandler(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
  const skip = (page - 1) * limit;

  // Optional ?tier=free|starter|pro|elite (T15). Tier is computed, not
  // stored, so it is resolved to a user-id filter before paginating.
  const tierQuery = parseTierQuery(req.query.tier);
  if (tierQuery === undefined) {
    throw new ApiError(400, "tier must be free, starter, pro or elite", "VALIDATION_ERROR");
  }
  const now = new Date();
  const filter = { role: "user", ...(tierQuery ? await userIdFilterForTier(tierQuery, now) : {}) };
  // Optional ?status=blocked|active (blocked = disabled by an admin, not a
  // deletion in progress).
  const status = String(req.query.status || "").trim().toLowerCase();
  if (status && !["blocked", "active"].includes(status)) {
    throw new ApiError(400, "status must be blocked or active", "VALIDATION_ERROR");
  }
  if (status === "blocked") {
    filter.accountStatus = "disabled";
    filter.pendingDeletion = { $ne: true };
  } else if (status === "active") {
    filter.accountStatus = { $ne: "disabled" };
  }
  // Optional ?q= : part of a name or email, any case.
  const search = String(req.query.q || "").trim().slice(0, 100);
  if (search) {
    const pattern = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    filter.$or = [{ name: pattern }, { email: pattern }];
  }
  const [users, total] = await Promise.all([
    User.find(filter).select("-password").sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    User.countDocuments(filter),
  ]);

  const userIds = users.map(u => u._id);
  const [forexCounts, indianCounts] = await Promise.all([
    Trade.aggregate([{ $match: { user: { $in: userIds } } }, { $group: { _id: "$user", count: { $sum: 1 } } }]),
    IndianTrade.aggregate([{ $match: { user: { $in: userIds } } }, { $group: { _id: "$user", count: { $sum: 1 } } }]),
  ]);

  const forexMap = Object.fromEntries(forexCounts.map(r => [String(r._id), r.count]));
  const indianMap = Object.fromEntries(indianCounts.map(r => [String(r._id), r.count]));

  const enrichedUsers = users.map(user => ({
    ...user,
    tradeCount: (forexMap[String(user._id)] || 0) + (indianMap[String(user._id)] || 0),
    forexTradeCount: forexMap[String(user._id)] || 0,
    indianTradeCount: indianMap[String(user._id)] || 0,
    ...adminTierFields(user, now.getTime()),
  }));

  res.json({ users: enrichedUsers, total, page, limit, tier: tierQuery, q: search, status: status || null });
});

/**
 * @desc    Delete a user and all their data
 * @route   DELETE /api/admin/users/:id
 * @access  Private/Admin
 */
exports.deleteUser = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) {
    throw new ApiError(404, "User not found", "NOT_FOUND");
  }

  if (user.role === "admin") {
    throw new ApiError(403, "Cannot delete an admin user", "FORBIDDEN");
  }

  // The same deletion as self-service: every user-owned collection is purged,
  // Play/App Store subscription rows are DETACHED (deleting them would let the
  // purchase token be re-bound to another account), and images go through the
  // ownership check. The old hand-rolled list here deleted only trades and
  // missions and left store rows bound to a dead user id.
  const { deleteAccount } = require("../../services/accountDeletionService");
  const deletion = await deleteAccount(user._id);

  // Drop the auth cache — any in-flight JWT for this user must now fail.
  await invalidateAuthCache(user._id);

  // M17: Structured audit log for destructive admin action
  logger.warn("Admin deleted user", {
    adminId: req.user?._id,
    adminEmail: req.user?.email,
    deletedUserId: user._id,
    deletedUserEmail: user.email,
    documentsDeleted: deletion?.documentsDeleted,
    playSubscriptionsDetached: deletion?.playSubscriptionsDetached,
    appStoreSubscriptionsDetached: deletion?.appStoreSubscriptionsDetached,
  });

  res.json({ message: "User and all associated data deleted successfully" });
});

/**
 * @desc    Toggle user active/inactive status
 * @route   PATCH /api/admin/users/:id/status
 * @access  Private/Admin
 */
exports.toggleUserStatus = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) {
    throw new ApiError(404, "User not found", "NOT_FOUND");
  }

  const before = user.subscriptionStatus;
  const next = before === "active" ? "inactive" : "active";

  // Activating without a future expiry granted UNLIMITED Pro: hasActiveSubscription()
  // treats a null expiry as never-ending. Time must be granted through
  // "Extend plan" (which records it in the entitlement ledger) instead.
  if (next === "active") {
    const expiry = user.subscriptionExpiry ? new Date(user.subscriptionExpiry) : null;
    if (!expiry || expiry.getTime() <= Date.now()) {
      throw new ApiError(
        400,
        "This user has no remaining paid time. Use Extend plan to grant days.",
        "SUBSCRIPTION_EXPIRY_REQUIRED"
      );
    }
  }

  user.subscriptionStatus = next;
  await user.save();
  await invalidateAuthCache(user._id).catch(() => {});

  logger.warn("[Admin] subscription status toggled", {
    adminId: String(req.user?._id),
    userId: String(user._id),
    before,
    after: next,
    expiry: user.subscriptionExpiry || null,
  });

  res.json({
    message: `User status updated to ${user.subscriptionStatus}`,
    user: {
      _id: user._id,
      subscriptionStatus: user.subscriptionStatus
    }
  });
});

/**
 * @desc    Extend user subscription plan
 * @route   PATCH /api/admin/users/:id/extend
 * @access  Private/Admin
 */
exports.extendUserPlan = asyncHandler(async (req, res) => {
  const { days } = req.body;
  const parsed = parseInt(days, 10);
  if (!parsed || parsed <= 0) {
    throw new ApiError(400, "days must be a positive integer", "VALIDATION_ERROR");
  }
  // Which tier the granted days are at (Phase 3). Default PRO keeps the
  // pre-tier meaning of "extend plan" for any caller that does not send it.
  const tier = req.body?.tier === undefined || req.body?.tier === null || req.body?.tier === ""
    ? LEGACY_PAID_TIER
    : normalizeTier(req.body.tier);
  if (!tier || tier === "free") {
    throw new ApiError(400, "tier must be starter, pro or elite", "VALIDATION_ERROR");
  }
  const extensionDays = Math.min(parsed, 365); // cap at 1 year per single extension
  const reason = String(req.body?.reason || "").trim().slice(0, 200);
  const now = new Date();

  // The extension is recorded as a ledger entry (EntitlementAdjustment) so the
  // ledger-derived expiry keeps it; the pipeline update below keeps the legacy
  // stored value in step until the ledger is enforced. Both happen in one
  // transaction so a ledger entry never exists without its effect, or vice
  // versa.
  //
  // The pipeline computes the extension from whatever value is committed AT
  // WRITE TIME (a read -> mutate -> save() raced with payment webhooks), and
  // labels a never-paid account "custom": hasActiveSubscription() treats
  // plan "free" as not subscribed, so without the label the extension was a
  // silent no-op for exactly the users admins grant time to.
  //
  // Local MongoDB without a replica set has no transactions: outside
  // production the body runs again without one. That is safe because the
  // first call (the read below) is what fails, before anything is written.
  const before = await runWithOptionalTransaction(async (txn) => {
    const { session } = txn;
    let found;
    try {
      found = await User.findById(req.params.id)
        .select("subscriptionExpiry subscriptionStatus subscriptionPlan entitlements trial")
        .session(session)
        .lean();
      if (!found) {
        throw new ApiError(404, "User not found", "NOT_FOUND");
      }
  
      await EntitlementAdjustment.create([{
        user: req.params.id,
        days: extensionDays,
        effectiveAt: now,
        source: "admin_extend",
        tier,
        adminId: req.user?._id || null,
        reason,
      }], { session });
  
      // Same tier rule as a purchase (entitlementLedgerService.applyGrant):
      // same tier stacks, a higher tier starts now with remaining time
      // converted, a lower tier is queued after the running plan. Computed
      // inside the transaction, so a concurrent payment write aborts this one
      // (WriteConflict) instead of being overwritten.
      const nextExpiry = nextRazorpayStateForUser(found, { at: now, days: extensionDays, tier }).expiry;
  
      await User.findByIdAndUpdate(
        req.params.id,
        [
          {
            $set: {
              subscriptionExpiry: { $literal: nextExpiry },
              subscriptionStatus: "active", // Reactivate if it was expired/inactive
              subscriptionPlan: {
                $cond: [
                  { $eq: [{ $ifNull: ["$subscriptionPlan", "free"] }, "free"] },
                  "custom",
                  "$subscriptionPlan",
                ],
              },
            },
          },
        ],
        { session, updatePipeline: true }
      );
      await syncRazorpayEntitlement(req.params.id, { session, source: "admin_extend", now });
      await txn.commit();
    } catch (error) {
      await txn.abort();
      throw error;
    } finally {
      await txn.end();
    }
    return found;
  }, { logEvent: "ADMIN_EXTEND_TRANSACTION_UNAVAILABLE" });

  await invalidateAuthCache(req.params.id).catch(() => {});
  const user = await User.findById(req.params.id)
    .select("subscriptionExpiry subscriptionStatus subscriptionPlan")
    .lean();

  logger.warn("[Admin] subscription extended", {
    adminId: String(req.user?._id),
    userId: String(req.params.id),
    days: extensionDays,
    tier,
    reason,
    before: {
      expiry: before.subscriptionExpiry || null,
      status: before.subscriptionStatus || null,
      plan: before.subscriptionPlan || null,
    },
    after: {
      expiry: user?.subscriptionExpiry || null,
      status: user?.subscriptionStatus || null,
      plan: user?.subscriptionPlan || null,
    },
  });

  res.json({
    message: `Plan extended by ${extensionDays} days`,
    expiry: user?.subscriptionExpiry,
    status: user?.subscriptionStatus
  });
});

/**
 * @desc    Get all users whose plans have expired
 * @route   GET /api/admin/users/expired
 * @access  Private/Admin
 */
// The tier of the user's most recent web (Razorpay) plan. Records from before
// tiers have no window; they were the single paid level that is Pro now.
function lastWebTier(user) {
  const windows = (Array.isArray(user?.entitlements) ? user.entitlements : [])
    .filter((w) => w && w.source === "razorpay" && ["starter", "pro", "elite"].includes(normalizeTier(w.tier)))
    .sort((a, b) => new Date(b.expiresAt || 0) - new Date(a.expiresAt || 0));
  if (windows.length) return normalizeTier(windows[0].tier);
  return user?.subscriptionPlan && user.subscriptionPlan !== "free" ? LEGACY_PAID_TIER : null;
}

exports.getExpiredUsers = asyncHandler(async (req, res) => {
  // Hard cap. Response stays a flat array (frontend depends on Array.isArray)
  // but no longer pulls every expired user in one query. Optional ?page=&limit=
  // for a future paginated UI.
  const MAX_PAGE_SIZE = 200;
  const limit = Math.min(
    Math.max(parseInt(req.query.limit, 10) || MAX_PAGE_SIZE, 1),
    MAX_PAGE_SIZE
  );
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);

  const now = new Date();
  const expiredUsers = await User.find({
    role: { $ne: "admin" },
    subscriptionExpiry: { $lt: now }
  })
    .sort({ subscriptionExpiry: -1 })
    .skip((page - 1) * limit)
    .limit(limit)
    .lean();

  // Additive tier fields (T15): a lapsed web plan can still sit beside a live
  // Play or App Store subscription, which these rows now make visible.
  res.json(
    expiredUsers.map((user) => ({
      ...user,
      ...adminTierFields(user, now.getTime()),
      lastPaidTier: lastWebTier(user),
    }))
  );
});

/**
 * @desc    Users per tier and paying source (T15)
 * @route   GET /api/admin/users/tier-summary
 * @access  Private/Admin
 */
exports.getUserTierSummary = asyncHandler(async (req, res) => {
  res.json(await getTierSummary(new Date()));
});

/**
 * @desc    Send renewal reminder email to a user
 * @route   POST /api/admin/users/:id/remind
 * @access  Private/Admin
 */
const { sendRenewalReminder } = require("../../services/mailService");

exports.sendRenewalReminderAction = async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) {
    throw new ApiError(404, "User not found", "NOT_FOUND");
  }

  if (!user.subscriptionExpiry) {
    throw new ApiError(400, "User has no subscription history", "VALIDATION_ERROR");
  }

  await sendRenewalReminder(user.email, user.name, user.subscriptionExpiry);
  res.json({ message: `Renewal reminder sent to ${user.email}` });
};

exports.sendRenewalReminderAction = asyncHandler(exports.sendRenewalReminderAction);


/**
 * @desc    Block a user: signs them out everywhere and stops every login.
 * @route   POST /api/admin/users/:id/block   body { reason? }
 * @access  Private/Admin
 */
exports.blockUser = asyncHandler(async (req, res) => {
  const out = await accountBlockService.blockUser({ adminId: req.user?._id, userId: req.params.id, reason: req.body?.reason });
  res.json({ message: out.changed ? "User blocked" : "User was already blocked", ...out });
});

/**
 * @desc    Unblock a user. They sign in again (block revoked their sessions).
 * @route   POST /api/admin/users/:id/unblock
 * @access  Private/Admin
 */
exports.unblockUser = asyncHandler(async (req, res) => {
  const out = await accountBlockService.unblockUser({ adminId: req.user?._id, userId: req.params.id });
  res.json({ message: out.changed ? "User unblocked" : "User was not blocked", ...out });
});
