"use strict";

// Account deletion — required by Google Play's User Data policy and Apple
// App Store Review Guideline 5.1.1(v) for any app that lets users create an
// account. Both stores require that the user can start this from inside the
// app; Play additionally requires a publicly reachable web URL describing it.
//
// Design notes:
//
//   * The user is locked out FIRST (status flipped + refresh tokens revoked)
//     and the Users document is removed LAST. If a step in between throws, the
//     failure mode is a disabled account that can be retried — never a live,
//     usable account whose data has been half-erased.
//
//     "Can be retried" is load-bearing and does not come for free: the lockout
//     would otherwise block the retry itself, since protect() rejects disabled
//     accounts. That is why step 1 also sets `pendingDeletion` — authMiddleware
//     reads it to re-admit this user for THIS endpoint alone. Never drop that
//     flag from the lockout write, or a failed purge becomes a permanent limbo
//     where the account is unusable and the data is still there.
//
//   * Cloudinary public IDs are collected BEFORE the trades are deleted.
//     Deleting the rows first would lose the only pointer to the stored
//     images and orphan them in the asset account forever.
//
//   * Payment records are deliberately RETAINED. They carry no personal data
//     beyond the (now dangling) user ObjectId, and financial records are
//     subject to statutory retention. Deleting the Users document is what
//     makes them anonymous.

const Users = require("../models/Users");
const Trade = require("../models/Trade");
const IndianTrade = require("../models/IndianTrade");
const RefreshToken = require("../models/RefreshToken");
// Needed by collectImageRefs as well as the purge table below. Mongoose
// caches models, so this is the same object the table's inline require returns.
const SupportMessage = require("../models/SupportMessage");
// Detached rather than purged; see detachPlaySubscriptions below.
const PlaySubscription = require("../models/PlaySubscription");
// Same treatment for Apple purchases; see detachAppStoreSubscriptions below.
const AppStoreSubscription = require("../models/AppStoreSubscription");

const { getFirebaseAdmin } = require("../config/firebaseAdmin");
const { destroyImages } = require("../utils/cloudinaryHelpers");
const { filterDestroyable } = require("../utils/assetOwnership");
const { logger } = require("../utils/logger");
const { grantsEntitlement } = require("../constants/googlePlay");
const { fingerprintPurchaseToken } = require("../utils/playAccountIdentity");

// Where a user cancels a Play subscription. Deep-links straight to our product
// in the Play Store's Subscriptions screen.
const PLAY_MANAGE_SUBSCRIPTION_URL =
  "https://play.google.com/store/account/subscriptions?sku=edgecipline_pro&package=com.edgecipline";

// Every collection that stores data belonging to a user, paired with the field
// that holds the owner's _id.
//
// Models are required directly rather than looked up via mongoose.model(name).
// A string lookup only resolves models that some other module happened to
// require first, so a collection nobody else imports would be silently skipped
// and the user's data would survive deletion — a compliance hole that would
// not surface in testing. A bad path here is a startup crash instead.
//
// Payment, WebhookEvent, CheckoutSession and CouponRedemption are
// deliberately absent: they hold no personal data
// beyond the (now dangling) user id and are subject to statutory retention.
//
// PlaySubscription is absent for a DIFFERENT and stronger reason: deleting it
// would be a security hole, not merely a retention question. The row is keyed
// on a Google Play purchase token, and that unique key is the only thing
// stopping the same token from later being presented by a different account
// and looking brand new. Delete the row and a live subscription can be
// transferred to a stranger. It is detached instead — see detachPlaySubscriptions.
//
// Each entry must be the MODEL ITSELF, not the module that holds it. Most model
// files `module.exports = mongoose.model(...)`, but a few export a bag of named
// values instead (OCRJob ships its status enum alongside the model), so those
// have to be unwrapped here. Getting this wrong throws
// "Model.deleteMany is not a function" mid-purge, which aborts the deletion
// after the account has already been locked out — see accountDeletionModels
// in the unit tests, which asserts every entry is a real model.
const USER_OWNED_COLLECTIONS = [
  // Per-call Gemini token metering.
  ["user",   require("../models/AiUsage")],
  ["user",   require("../models/AnalyticsEvent")],
  ["user",   require("../models/AttributionTouch")],
  ["user",   require("../models/ChecklistNotificationSetting")],
  ["user",   require("../models/ChecklistTracking")],
  ["user",   require("../models/CoachConversation")],
  ["user",   require("../models/CoachMessage")],
  // Derived per-user coupon counter; the retained ledger is CouponRedemption.
  ["user",   require("../models/CouponUserUsage")],
  ["user",   require("../models/DailyDisciplineEntry")],
  ["user",   require("../models/DailyReflection")],
  ["user",   require("../models/DeviceToken")],
  // Admin time grants for the entitlement ledger. Unlike Payment they are
  // not financial records, so they go with the account.
  ["user",   require("../models/EntitlementAdjustment")],
  // Cloudinary ownership records (utils/assetOwnership). Purged before the
  // image sweep: the user's own unreferenced images still pass as legacy,
  // while other accounts' records keep protecting their files.
  ["user",   require("../models/UserAsset")],
  // Free-tier trade slot claims (tradeQuotaService.enforceFreeTradeSlots).
  ["user",   require("../models/FreeTradeSlot")],
  // Tier usage counters (coach/OCR allowances).
  ["user",   require("../models/UsageCounter")],
  // Phase 3: Elite monthly reviews, and Elite custom-mission templates
  // (private templates owned by the user; system templates have no owner).
  ["user",   require("../models/MonthlyReview")],
  ["user",   require("../models/LeakScan")],
  ["user",   require("../models/PremarketPlan")],
  ["user",   require("../models/DisciplineProgramme")],
  ["user",   require("../models/CoachLetter")],
  ["user",   require("../models/MentorShare")],
  ["ownerUser", require("../models/MissionTemplate")],
  ["user",   require("../models/ExtractionLog")],
  ["user",   require("../models/Feedback")],
  // Write-dedupe keys. They hold a copy of the response body — which for a
  // trade create is the trade itself — so they are user data, not plumbing,
  // and they must not outlive the account.
  ["user",   require("../models/IdempotencyRecord")],
  ["user",   IndianTrade],
  ["user",   require("../models/IssueReport")],
  // Mind Score: derived from the trader's journal, so it goes with it.
  ["user",   require("../models/MindInsight")],
  ["user",   require("../models/MindMilestone")],
  ["user",   require("../models/MindProfile")],
  ["user",   require("../models/MindScoreDaily")],
  ["user",   require("../models/MindTarget")],
  ["user",   require("../models/MissionAssignment")],
  ["user",   require("../models/NotificationDebugLog")],
  ["user",   require("../models/NotificationHistory")],
  ["user",   require("../models/NotificationPreference")],
  ["user",   require("../models/OCRJob").OCRJob],
  ["user",   require("../models/RescueDispatch")],
  ["user",   require("../models/SetupStrategy")],
  // Customer support. Messages and the audit trail are keyed on `ticketUser`
  // (the customer) rather than the author/actor, so an agent's reply on this
  // customer's ticket goes with the ticket instead of surviving it.
  ["user",       require("../models/SupportTicket")],
  ["ticketUser", require("../models/SupportMessage")],
  ["ticketUser", require("../models/SupportAuditLog")],
  ["user",       require("../models/ArticleFeedback")],
  ["user",   Trade],
  ["user",   require("../models/TradingDnaReport")],
  ["user",   require("../models/WeeklyReport")],
  ["userId", require("../models/Notification")],
  ["userId", RefreshToken],
];

// Fail at startup, not halfway through a user's deletion. Same reasoning as the
// direct requires above: a broken entry here is invisible until someone deletes
// their account, and by then the account is already locked out and the purge has
// aborted. A boot crash is loud, immediate, and costs nobody their data.
for (const [field, Model] of USER_OWNED_COLLECTIONS) {
  if (typeof Model?.deleteMany !== "function") {
    throw new Error(
      `accountDeletionService: entry ["${field}", ...] is not a mongoose model. ` +
      `Check whether that model file exports the model directly or as a named property.`
    );
  }
}

// Pull every Cloudinary public ID referenced by this user's records.
//
// Trade image ids come from the client (they are resent on every edit), so
// they are only destroyed after filterDestroyable has checked ownership —
// otherwise a user could plant someone else's id on a trade and delete their
// own account to destroy the victim's file. Support attachment ids are
// written by the server alone and are destroyed as before.
async function collectImageRefs(userId) {
  const tradeImageIds = [];
  const supportAttachmentIds = [];

  const push = (docs) => {
    for (const doc of docs) {
      for (const img of doc.tradeImages || []) {
        if (img?.publicId) tradeImageIds.push(img.publicId);
      }
    }
  };

  push(await Trade.find({ user: userId }).select("tradeImages").lean());
  push(await IndianTrade.find({ user: userId }).select("tradeImages").lean());

  // Support attachments live on Cloudinary under a different shape (a flat
  // `attachments` array on each message, keyed by publicId). They are private
  // customer data — screenshots of statements, invoices, error dialogs — so
  // leaving them behind after a deletion request would defeat the point.
  const supportMessages = await SupportMessage.find({
    ticketUser: userId,
    "attachments.0": { $exists: true },
  })
    .select("attachments")
    .lean();

  for (const message of supportMessages) {
    for (const attachment of message.attachments || []) {
      if (attachment?.publicId) supportAttachmentIds.push(attachment.publicId);
    }
  }

  return {
    tradeImageIds: [...new Set(tradeImageIds)],
    supportAttachmentIds: [...new Set(supportAttachmentIds)],
  };
}

// Remove the Firebase Auth user so the same Google account can register fresh
// afterwards. Looked up by email rather than the stored googleId: that field
// holds either the google.com identity sub or the Firebase uid depending on
// the sign-in path, so it is not a reliable key.
//
// Best-effort by design — a Firebase outage must not strand a half-deleted
// account. The Mongo purge is the part that carries the compliance weight.
async function deleteFirebaseUser(email) {
  if (!email) return { deleted: false, reason: "no-email" };

  try {
    const admin = getFirebaseAdmin();
    const record = await admin.auth().getUserByEmail(email);
    await admin.auth().deleteUser(record.uid);
    return { deleted: true };
  } catch (err) {
    if (err?.code === "auth/user-not-found") {
      return { deleted: false, reason: "not-found" };
    }
    logger.warn("Firebase user deletion failed during account deletion", {
      error: err.message,
      code: err.code,
    });
    return { deleted: false, reason: err.code || "error" };
  }
}

/**
 * Sever a deleted user from their Google Play purchases WITHOUT deleting the
 * rows.
 *
 * Erasing the user id is what satisfies the deletion request — nothing
 * personal survives, and the row is anonymous afterwards. Keeping the row is
 * what keeps the purchase token spent forever: googlePlayBillingService
 * refuses to bind a token whose PlaySubscription carries `detachedAt`, so a
 * device that still holds the purchase cannot re-attach it to a new account.
 *
 * `detachedAt` is load-bearing, not bookkeeping. A row with a null user and NO
 * detachedAt is a purchase we first heard about from Google (RTDN before the
 * app's verify call) and it must remain bindable by the buyer. Nulling the
 * user alone would make the two cases identical.
 *
 * Deleting the rows instead would mean a user could delete their account, sign
 * up again, hit "Restore purchases", and reclaim a subscription that Google
 * has already stopped billing them for — or, worse, that someone else is now
 * paying for on a shared device.
 */
async function detachPlaySubscriptions(userId) {
  const result = await PlaySubscription.updateMany(
    { user: userId },
    { $set: { user: null, detachedAt: new Date() } }
  );
  return result.modifiedCount || result.nModified || 0;
}

/**
 * Whether this user still holds a live Google Play subscription. Deleting the
 * Edgecipline account does NOT cancel it — Google keeps charging the Google
 * account that bought it — so the caller surfaces a warning with the Play
 * "manage subscriptions" link instead of silently orphaning a paid agreement.
 */
async function findLivePlaySubscription(userId) {
  const now = Date.now();
  const rows = await PlaySubscription.find({ user: userId, supersededAt: null })
    .select("purchaseToken state expiryTime")
    .lean();
  return rows.find((row) => grantsEntitlement(row.state, row.expiryTime, now)) || null;
}

// Where a user cancels an App Store subscription. Apple has no per-app deep
// link that works from outside the App Store app, so this is the account-wide
// Subscriptions screen.
const APP_STORE_MANAGE_SUBSCRIPTION_URL = "https://apps.apple.com/account/subscriptions";

/**
 * Apple twin of detachPlaySubscriptions. The row is keyed on Apple's
 * originalTransactionId, and keeping it (detached) is what stops a deleted
 * account's purchase from being restored onto a new account.
 */
async function detachAppStoreSubscriptions(userId) {
  const result = await AppStoreSubscription.updateMany(
    { user: userId },
    { $set: { user: null, detachedAt: new Date() } }
  );
  return result.modifiedCount || result.nModified || 0;
}

/**
 * Whether this user still holds a live App Store subscription. Deleting the
 * Edgecipline account does not cancel it — Apple keeps billing the Apple ID.
 */
async function findLiveAppStoreSubscription(userId) {
  const now = Date.now();
  const rows = await AppStoreSubscription.find({ user: userId })
    .select("originalTransactionId state expiryTime")
    .lean();
  return rows.find((row) => grantsEntitlement(row.state, row.expiryTime, now)) || null;
}

async function purgeUserDocuments(userId) {
  const deleted = {};

  for (const [field, Model] of USER_OWNED_COLLECTIONS) {
    const result = await Model.deleteMany({ [field]: userId });
    if (result.deletedCount) deleted[Model.modelName] = result.deletedCount;
  }

  return deleted;
}

/**
 * Permanently delete a user and all of their personal data.
 *
 * @param {string|import("mongoose").Types.ObjectId} userId
 * @returns {Promise<{email: string, documentsDeleted: object, images: object, firebase: object}>}
 */
async function deleteAccount(userId) {
  const user = await Users.findById(userId).select("email name").lean();
  if (!user) {
    const err = new Error("User not found");
    err.code = "USER_NOT_FOUND";
    throw err;
  }

  logger.info("Account deletion started", { userId: String(userId) });

  // 0. A live Play subscription survives the account. Google keeps billing the
  //    Google account that bought it and nobody can restore it (the row is
  //    detached below), so record it loudly and tell the caller so the UI can
  //    point the user at Play's cancel screen. Never blocks the deletion —
  //    the store policies require deletion to succeed regardless.
  const livePlaySubscription = await findLivePlaySubscription(userId).catch(() => null);
  const liveAppStoreSubscription = await findLiveAppStoreSubscription(userId).catch(() => null);
  if (liveAppStoreSubscription) {
    logger.warn("APP_STORE_SUBSCRIPTION_ORPHANED_ON_DELETE", {
      userId: String(userId),
      state: liveAppStoreSubscription.state,
      expiryTime: liveAppStoreSubscription.expiryTime
        ? new Date(liveAppStoreSubscription.expiryTime).toISOString()
        : null,
    });
  }
  if (livePlaySubscription) {
    logger.warn("PLAY_SUBSCRIPTION_ORPHANED_ON_DELETE", {
      userId: String(userId),
      purchaseRef: fingerprintPurchaseToken(livePlaySubscription.purchaseToken),
      state: livePlaySubscription.state,
      expiryTime: livePlaySubscription.expiryTime
        ? new Date(livePlaySubscription.expiryTime).toISOString()
        : null,
    });
  }

  // 1. Lock the account out immediately. If anything below fails, the user
  //    cannot keep using a partially-erased account.
  //
  //    `pendingDeletion` records WHY the account was disabled. Without it the
  //    lockout is indistinguishable from an admin ban, and authMiddleware would
  //    reject the retry with ACCOUNT_DISABLED before the controller ever ran —
  //    leaving the account permanently locked but NOT deleted, which is the
  //    worst of both outcomes. The flag is what lets protect() re-admit this
  //    user for the deletion endpoint alone.
  await Users.updateOne(
    { _id: userId },
    { $set: { accountStatus: "disabled", pendingDeletion: true } }
  );
  await RefreshToken.deleteMany({ userId });

  // 2. Capture image pointers before the rows that hold them are removed.
  const imageRefs = await collectImageRefs(userId);

  // 3. Drop the Firebase Auth identity.
  const firebase = await deleteFirebaseUser(user.email);

  // 4. Purge every user-scoped collection.
  const documentsDeleted = await purgeUserDocuments(userId);

  // 4b. Detach — never delete — Google Play purchases. See the function's
  //     comment: the row is what keeps the purchase token from being reused.
  const playSubscriptionsDetached = await detachPlaySubscriptions(userId);
  const appStoreSubscriptionsDetached = await detachAppStoreSubscriptions(userId);

  // 5. Remove the account record itself — last, so the operation stays
  //    retryable if any earlier step threw.
  await Users.deleteOne({ _id: userId });

  // 6. Storage cleanup. Runs after the account is gone: a Cloudinary failure
  //    leaves orphaned blobs to sweep later, which is far better than leaving
  //    the account alive because an image delete timed out.
  //    Ownership is checked now, after the purge: ids still referenced by
  //    another account's records (planted or shared) are left in place.
  const { allowed: ownedTradeImageIds } = await filterDestroyable(userId, imageRefs.tradeImageIds);
  const images = await destroyImages([...new Set([...ownedTradeImageIds, ...imageRefs.supportAttachmentIds])]);

  logger.info("Account deletion completed", {
    userId: String(userId),
    documentsDeleted,
    playSubscriptionsDetached,
    appStoreSubscriptionsDetached,
    imagesDestroyed: images.destroyed,
    imagesFailed: images.failed,
    firebaseDeleted: firebase.deleted,
  });

  return {
    email: user.email,
    documentsDeleted,
    playSubscriptionsDetached,
    playSubscriptionActive: Boolean(livePlaySubscription),
    playManageUrl: livePlaySubscription ? PLAY_MANAGE_SUBSCRIPTION_URL : null,
    appStoreSubscriptionsDetached,
    appStoreSubscriptionActive: Boolean(liveAppStoreSubscription),
    appStoreManageUrl: liveAppStoreSubscription ? APP_STORE_MANAGE_SUBSCRIPTION_URL : null,
    images,
    firebase,
  };
}

// USER_OWNED_COLLECTIONS is exported for the coverage guard in the unit tests,
// which asserts every model referenced here is real and purged on the right field.
module.exports = {
  deleteAccount,
  USER_OWNED_COLLECTIONS,
  detachPlaySubscriptions,
  findLivePlaySubscription,
  PLAY_MANAGE_SUBSCRIPTION_URL,
  detachAppStoreSubscriptions,
  findLiveAppStoreSubscription,
  APP_STORE_MANAGE_SUBSCRIPTION_URL,
};
