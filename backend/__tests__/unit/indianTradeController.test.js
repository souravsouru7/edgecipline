// Atomic slot claims (Task 11) are exercised against a real MongoDB in
// __tests__/integration/freeTradeSlots.test.js; here the write is stubbed.
jest.mock("../../models/FreeTradeSlot", () => ({
  create: jest.fn().mockResolvedValue({}),
  findOne: jest.fn(() => ({ lean: () => Promise.resolve(null) })),
  findOneAndUpdate: jest.fn(() => ({ lean: () => Promise.resolve(null) })),
  deleteMany: jest.fn().mockResolvedValue({}),
}));
jest.mock("../../models/IndianTrade", () => ({
  // The free-trade gate counts existing entries before every create.
  countDocuments: jest.fn().mockResolvedValue(0),
  create: jest.fn(),
  findOne: jest.fn(),
  findOneAndUpdate: jest.fn(),
}));

jest.mock("../../services/tradeLifecycle.service", () => ({
  softDeleteTrade: jest.fn(),
}));

jest.mock("../../utils/cacheUtils", () => ({
  TRADE_CACHE_EVENTS: {
    CREATE: "create",
    OCR_SAVE: "ocr_save",
    BULK_IMPORT: "bulk_import",
  },
  invalidateTradeCaches: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("../../services/smartNotificationEvaluator", () => ({
  evaluateSmartNotifications: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("../../services/streak.service", () => ({
  recordTradeAndRecompute: jest.fn().mockResolvedValue({ events: [] }),
  recordTradeEvent: jest.fn().mockResolvedValue(undefined),
  recomputeStreaks: jest.fn().mockResolvedValue({ events: [] }),
}));

jest.mock("../../services/onboardingService", () => ({
  markTradeLogged: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("../../services/streakNotification.service", () => ({
  handleStreakEvents: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("../../services/ocrJob.service", () => ({
  getOcrConfirmationTrades: jest.fn().mockResolvedValue([]),
  claimOcrJobForConfirmation: jest.fn().mockResolvedValue({ extractedData: {} }),
  releaseOcrJobClaim: jest.fn().mockResolvedValue(undefined),
  extractConfirmationTrades: jest.fn(() => []),
  markOcrJobConfirmed: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("../../utils/cloudinaryHelpers", () => ({
  destroyImages: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("../../utils/logger", () => ({
  logger: {
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

const IndianTrade = require("../../models/IndianTrade");
const tradeLifecycleService = require("../../services/tradeLifecycle.service");
const { extractConfirmationTrades } = require("../../services/ocrJob.service");
const {
  createTrade,
  getTrade,
  updateTrade,
  deleteTrade,
} = require("../../controllers/indianTradeController");

function createReq(body, params = {}) {
  return {
    user: {
      _id: "user-1",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    },
    body,
    params,
  };
}

function createRes() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
  };
}

describe("indian trade controller", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("rejects option trades that do not have a positive lot quantity", async () => {
    const req = createReq({
      pair: "NIFTY 24100 PE",
      type: "BUY",
      optionType: "PE",
      strikePrice: 24100,
      expiryDate: "2026-07-31",
      tradeDate: "2026-07-13",
      quantity: 0,
      lotSize: 25,
      entryPrice: 100,
      exitPrice: 120,
      profit: 500,
    });
    const res = createRes();
    const next = jest.fn();

    await createTrade(req, res, next);

    expect(IndianTrade.create).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 400,
      errorCode: "VALIDATION_ERROR",
      message: "Quantity must be greater than 0",
    }));
  });

  it("derives and saves Indian option profit when prices, quantity, and lot size are valid", async () => {
    IndianTrade.create.mockImplementation(async (doc) => ({ _id: "trade-1", ...doc }));
    const req = createReq({
      pair: "NIFTY 24100 PE",
      type: "BUY",
      optionType: "PE",
      strikePrice: 24100,
      expiryDate: "2026-07-31",
      tradeDate: "2026-07-13",
      quantity: 1,
      lotSize: 65,
      entryPrice: 100,
      exitPrice: 120,
      mood: 3,
      confidence: "Medium",
      emotionalTags: ["Calm"],
      tradeQuality: "Great",
    });
    const res = createRes();
    const next = jest.fn();

    await createTrade(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(IndianTrade.create).toHaveBeenCalledWith(expect.objectContaining({
      quantity: 1,
      lotSize: 65,
      entryPrice: 100,
      exitPrice: 120,
      profit: 1300,
      instrumentType: "OPTION",
    }));
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ profit: 1300 }));
  });

  describe("lot sizes", () => {
    const option = (extra = {}) => ({
      pair: "NIFTY 26000 CE", underlying: "NIFTY", type: "BUY", optionType: "CE", strikePrice: 26000,
      expiryDate: "2026-07-31", tradeDate: "2026-07-13", quantity: 1, lotSize: 65, entryPrice: 100, exitPrice: 110, ...extra,
    });
    const save = async (body) => {
      IndianTrade.create.mockImplementation(async (doc) => ({ _id: "t", ...doc }));
      const next = jest.fn();
      await createTrade(createReq(body), createRes(), next);
      return { doc: IndianTrade.create.mock.calls[0]?.[0], error: next.mock.calls[0]?.[0] };
    };
    const edit = async (saved, body) => {
      IndianTrade.findOne.mockReturnValue({ select: () => ({ lean: async () => ({ ...saved }) }) });
      IndianTrade.findOneAndUpdate.mockResolvedValue({ _id: "t" });
      const next = jest.fn();
      await updateTrade(createReq(body, { id: "t" }), createRes(), next);
      expect(next).not.toHaveBeenCalled();
      return IndianTrade.findOneAndUpdate.mock.calls[0][1];
    };

    it("an older app sending 25 still saves, with the right size and P&L", async () => {
      const { doc } = await save(option({ lotSize: 25, profit: 250 }));
      expect(doc).toMatchObject({ quantity: 1, lotSize: 65, profit: 650 });
      jest.clearAllMocks();
      expect((await save(option({ lotSize: 25, type: "SELL" }))).doc).toMatchObject({ lotSize: 65, profit: -650 });
    });

    it("accepts a size that is not on our list, but not half a unit", async () => {
      expect((await save(option({ lotSize: 75 }))).doc).toMatchObject({ lotSize: 75, profit: 750 });
      jest.clearAllMocks();
      expect((await save(option({ pair: "RELIANCE 1400 CE", underlying: "RELIANCE", lotSize: 500 }))).doc).toMatchObject({ lotSize: 500, profit: 5000 });
      jest.clearAllMocks();
      const { doc, error } = await save(option({ lotSize: 65.5 }));
      expect(doc).toBeUndefined();
      expect(error).toMatchObject({ statusCode: 400, message: "Lot size must be a whole number" });
    });

    it("a screenshot's 65 units are saved as 1 lot and keep the broker's P&L", async () => {
      extractConfirmationTrades.mockReturnValueOnce([{ pair: "NIFTY 26000 CE", type: "BUY", pnl: 8555.1 }]);
      const { doc } = await save(option({ ocrJobId: "job", quantity: 65, lotSize: 25, entryPrice: 103.25, exitPrice: 234.95, profit: 8555.1 }));
      expect(doc).toMatchObject({ quantity: 1, lotSize: 65, profit: 8555.1 });
    });

    it("adding a note never changes the P&L of a saved trade", async () => {
      const typed = { ...option({ lotSize: 25 }), profit: 250 };
      expect(await edit(typed, { ...option({ lotSize: 25 }), notes: "x" })).not.toHaveProperty("profit");
      jest.clearAllMocks();
      const shot = { ...option({ quantity: 65, lotSize: 25, entryPrice: 103.25, exitPrice: 234.95 }), profit: 8555.1, ocrJobId: "j" };
      const update = await edit(shot, { ...option({ quantity: 65, lotSize: 25, entryPrice: 103.25, exitPrice: 234.95 }), notes: "x" });
      expect(update).toMatchObject({ quantity: 1, lotSize: 65, notes: "x" });
      expect(update).not.toHaveProperty("profit");
    });

    it("a changed price, size or index is worked out with the right lots", async () => {
      const shot = { ...option({ quantity: 65, lotSize: 25 }), profit: 650, ocrJobId: "j" };
      expect(await edit(shot, { exitPrice: 120 })).toMatchObject({ quantity: 1, lotSize: 65, profit: 1300 });
      jest.clearAllMocks();
      const typed = { ...option(), profit: 650 };
      expect(await edit(typed, { quantity: 2 })).toMatchObject({ profit: 1300 });
      jest.clearAllMocks();
      expect(await edit(typed, { underlying: "BANK NIFTY", pair: "BANK NIFTY 52000 CE", lotSize: 15 })).toMatchObject({ lotSize: 30, profit: 300 });
    });
  });

  it("stores broker-printed negative charges as positive costs instead of rejecting", async () => {
    IndianTrade.create.mockImplementation(async (doc) => ({ _id: "trade-2", ...doc }));
    const req = createReq({
      pair: "NIFTY 24100 PE",
      type: "BUY",
      optionType: "PE",
      strikePrice: 24100,
      expiryDate: "2026-07-31",
      tradeDate: "2026-07-13",
      quantity: 1,
      lotSize: 25,
      entryPrice: 100,
      exitPrice: 120,
      brokerage: -20,
      sttTaxes: -3.5,
    });
    const res = createRes();
    const next = jest.fn();

    await createTrade(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(IndianTrade.create).toHaveBeenCalledWith(expect.objectContaining({ brokerage: 20, sttTaxes: 3.5 }));
  });

  it("scopes Indian trade reads to the authenticated user", async () => {
    IndianTrade.findOne.mockResolvedValue(null);
    const req = createReq({}, { id: "trade-a" });
    const res = createRes();
    const next = jest.fn();

    await getTrade(req, res, next);

    expect(IndianTrade.findOne).toHaveBeenCalledWith({
      _id: "trade-a",
      user: "user-1",
      deletedAt: null,
    });
    expect(res.json).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 404,
      errorCode: "NOT_FOUND",
    }));
  });

  it("scopes Indian trade updates to the authenticated user", async () => {
    IndianTrade.findOneAndUpdate.mockResolvedValue(null);
    const req = createReq({ notes: "changed" }, { id: "trade-a" });
    const res = createRes();
    const next = jest.fn();

    await updateTrade(req, res, next);

    expect(IndianTrade.findOneAndUpdate).toHaveBeenCalledWith(
      {
        _id: "trade-a",
        user: "user-1",
        deletedAt: null,
      },
      expect.objectContaining({ notes: "changed" }),
      { returnDocument: "after", runValidators: true }
    );
    expect(res.json).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 404,
      errorCode: "NOT_FOUND",
    }));
  });

  it("scopes Indian trade deletes to the authenticated user", async () => {
    tradeLifecycleService.softDeleteTrade.mockResolvedValue(null);
    const req = createReq({}, { id: "trade-a" });
    const res = createRes();
    const next = jest.fn();

    await deleteTrade(req, res, next);

    expect(tradeLifecycleService.softDeleteTrade).toHaveBeenCalledWith(
      IndianTrade,
      expect.objectContaining({
        tradeId: "trade-a",
        userId: "user-1",
        deletedBy: "user-1",
        deletedSource: "user",
      })
    );
    expect(res.json).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 404,
      errorCode: "NOT_FOUND",
    }));
  });
});
