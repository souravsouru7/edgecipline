"use strict";

function makeModel(modelName) {
  return {
    modelName,
    deleteMany: jest.fn().mockResolvedValue({ deletedCount: 0 }),
  };
}

function queryResult(value) {
  const query = {
    select: jest.fn(() => query),
    lean: jest.fn().mockResolvedValue(value),
  };
  return query;
}

describe("account deletion storage cleanup", () => {
  beforeEach(() => {
    jest.resetModules();
  });

  test("collects trade image public IDs before purging records and destroys them", async () => {
    const models = new Map();
    const modelNames = [
      "AnalyticsEvent",
      "ChecklistNotificationSetting",
      "ChecklistTracking",
      "CoachConversation",
      "CoachMessage",
      "AiUsage",
      "CouponUserUsage",
      "DailyDisciplineEntry",
      "DailyReflection",
      "DeviceToken",
      "EntitlementAdjustment",
      "UserAsset",
      "FreeTradeSlot",
      "UsageCounter",
      "MonthlyReview",
      "LeakScan",
      "PremarketPlan",
      "DisciplineProgramme",
      "CoachLetter",
      "MentorShare",
      "MissionTemplate",
      "ExtractionLog",
      "Feedback",
      "IdempotencyRecord",
      "IssueReport",
      "MindInsight",
      "MindMilestone",
      "MindProfile",
      "MindScoreDaily",
      "MindTarget",
      "MissionAssignment",
      "NotificationDebugLog",
      "NotificationHistory",
      "NotificationPreference",
      "RescueDispatch",
      "SetupStrategy",
      "SupportTicket",
      "SupportAuditLog",
      "ArticleFeedback",
      "AttributionTouch",
      "TradingDnaReport",
      "WeeklyReport",
      "Notification",
    ];

    for (const name of modelNames) {
      const model = makeModel(name);
      models.set(name, model);
      jest.doMock(`../../models/${name}`, () => model);
    }

    const userId = "507f1f77bcf86cd799439011";
    const Users = {
      findById: jest.fn(() => queryResult({ email: "deleted@example.com", name: "Deleted User" })),
      updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      deleteOne: jest.fn().mockResolvedValue({ deletedCount: 1 }),
    };
    const Trade = {
      ...makeModel("Trade"),
      find: jest.fn(() => queryResult([
        { tradeImages: [{ publicId: "trade/a" }, { publicId: "shared/dup" }] },
      ])),
    };
    const IndianTrade = {
      ...makeModel("IndianTrade"),
      find: jest.fn(() => queryResult([
        { tradeImages: [{ publicId: "indian/b" }, { publicId: "shared/dup" }] },
      ])),
    };
    const RefreshToken = makeModel("RefreshToken");
    // Detached rather than purged, so it needs updateMany rather than the
    // deleteMany makeModel() provides.
    const PlaySubscription = {
      modelName: "PlaySubscription",
      updateMany: jest.fn().mockResolvedValue({ modifiedCount: 2 }),
      // The pre-deletion "is a Play subscription still live?" check. One
      // active row here means the response must carry the manage link.
      find: jest.fn(() => ({
        select: () => ({
          lean: () => Promise.resolve([
            { purchaseToken: "edgecipline-test-purchase-token-000000000000000000", state: "active", expiryTime: new Date(Date.now() + 86400000) },
          ]),
        }),
      })),
    };
    // Apple twin of the above. No live row here, so no App Store manage link.
    const AppStoreSubscription = {
      modelName: "AppStoreSubscription",
      updateMany: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      find: jest.fn(() => ({
        select: () => ({ lean: () => Promise.resolve([]) }),
      })),
    };
    const OCRJob = makeModel("OCRJob");
    // Support attachments are private customer data stored on Cloudinary under
    // a different shape to trade images, so they need their own sweep.
    const SupportMessage = {
      ...makeModel("SupportMessage"),
      find: jest.fn(() => queryResult([
        { attachments: [{ publicId: "support/c" }, { publicId: "shared/dup" }] },
        { attachments: [] },
      ])),
    };
    const destroyImages = jest.fn().mockResolvedValue({ destroyed: 4, failed: 0 });

    jest.doMock("../../models/Users", () => Users);
    jest.doMock("../../models/Trade", () => Trade);
    jest.doMock("../../models/IndianTrade", () => IndianTrade);
    jest.doMock("../../models/RefreshToken", () => RefreshToken);
    jest.doMock("../../models/PlaySubscription", () => PlaySubscription);
    jest.doMock("../../models/AppStoreSubscription", () => AppStoreSubscription);
    jest.doMock("../../models/SupportMessage", () => SupportMessage);
    jest.doMock("../../models/OCRJob", () => ({ OCRJob }));
    jest.doMock("../../utils/cloudinaryHelpers", () => ({ destroyImages }));
    // Trade image ids are client-supplied: only the ones that pass the
    // ownership check are destroyed. "indian/b" is refused here (e.g. owned by
    // another account), so it must survive the deletion.
    const filterDestroyable = jest.fn().mockResolvedValue({
      allowed: ["trade/a", "shared/dup"],
      refused: [{ publicId: "indian/b", reason: "owned_by_another_user" }],
    });
    jest.doMock("../../utils/assetOwnership", () => ({ filterDestroyable }));
    jest.doMock("../../config/firebaseAdmin", () => ({
      getFirebaseAdmin: jest.fn(() => ({
        auth: () => ({
          getUserByEmail: jest.fn().mockRejectedValue({ code: "auth/user-not-found" }),
          deleteUser: jest.fn(),
        }),
      })),
    }));
    jest.doMock("../../utils/logger", () => ({
      logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
    }));

    const { deleteAccount } = require("../../services/accountDeletionService");

    const result = await deleteAccount(userId);

    // Detached, never deleted — the row is what keeps the purchase token spent.
    // `detachedAt` is what tells a deleted owner's row apart from a row an
    // RTDN created before the buyer verified (which must stay bindable).
    expect(PlaySubscription.updateMany).toHaveBeenCalledWith(
      { user: userId },
      { $set: { user: null, detachedAt: expect.any(Date) } }
    );
    expect(PlaySubscription.deleteMany).toBeUndefined();
    expect(result.playSubscriptionsDetached).toBe(2);
    expect(AppStoreSubscription.updateMany).toHaveBeenCalledWith(
      { user: userId },
      { $set: { user: null, detachedAt: expect.any(Date) } }
    );
    expect(result.appStoreSubscriptionsDetached).toBe(1);
    expect(result.appStoreManageUrl).toBeNull();
    // A live Play subscription outlives the account; the caller is told so it
    // can point the user at Play's cancel screen.
    expect(result.playSubscriptionActive).toBe(true);
    expect(result.playManageUrl).toContain("play.google.com/store/account/subscriptions");

    expect(Trade.find).toHaveBeenCalledWith({ user: userId });
    expect(IndianTrade.find).toHaveBeenCalledWith({ user: userId });
    // Keyed on ticketUser (the customer), not author — an agent's reply on
    // this customer's ticket carries attachments that belong to the customer.
    expect(SupportMessage.find).toHaveBeenCalledWith({
      ticketUser: userId,
      "attachments.0": { $exists: true },
    });
    expect(filterDestroyable).toHaveBeenCalledWith(userId, ["trade/a", "shared/dup", "indian/b"]);
    // Support attachments are server-recorded and always swept.
    expect(destroyImages).toHaveBeenCalledWith([
      "trade/a",
      "shared/dup",
      "support/c",
    ]);
    // The ownership check runs after the purge, so the user's own records no
    // longer count as references.
    const purgeOrder = models.get("UserAsset").deleteMany.mock.invocationCallOrder[0];
    expect(filterDestroyable.mock.invocationCallOrder[0]).toBeGreaterThan(purgeOrder);
    expect(Users.deleteOne).toHaveBeenCalledWith({ _id: userId });
    expect(result.images).toEqual({ destroyed: 4, failed: 0 });
  });
});
