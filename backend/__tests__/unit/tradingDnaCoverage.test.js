jest.mock("../../queues/tradingDnaQueue", () => ({
  enqueueTradingDnaJob: jest.fn(),
  getTradingDnaJobSnapshot: jest.fn(),
}));

jest.mock("../../utils/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const mockCount = jest.fn();
const mockFindOne = jest.fn();
const mockModel = {
  countDocuments: (...args) => mockCount(...args),
  findOne: (...args) => mockFindOne(...args),
};
jest.mock("../../models/Trade", () => mockModel);
jest.mock("../../models/IndianTrade", () => mockModel);

const tradingDnaService = require("../../services/tradingDnaService");

const USER = "6aaa23a48742d4dd52e98b3b";

function latestQuery(doc) {
  const q = { sort: () => q, select: () => q, lean: async () => doc };
  return q;
}

describe("Trading DNA coverage", () => {
  beforeEach(() => jest.clearAllMocks());

  it("counts settled trades per window and returns the last trade date", async () => {
    const last = new Date("2026-09-20T12:00:00Z");
    // 30d, 90d, 365d in PERIOD_DAYS order.
    mockCount.mockResolvedValueOnce(0).mockResolvedValueOnce(2).mockResolvedValueOnce(2);
    mockFindOne.mockReturnValue(latestQuery({ effectiveTradeDate: last }));

    const result = await tradingDnaService.getCoverage(USER, "Forex");

    expect(result).toEqual({ marketType: "Forex", "30d": 0, "90d": 2, "365d": 2, lastTradeDate: last });
  });

  it("only counts settled, non-deleted trades inside the window", async () => {
    mockCount.mockResolvedValue(0);
    mockFindOne.mockReturnValue(latestQuery(null));

    const result = await tradingDnaService.getCoverage(USER, "Forex");

    expect(result.lastTradeDate).toBeNull();
    expect(mockCount).toHaveBeenCalledTimes(3);
    const query = mockCount.mock.calls[0][0];
    expect(query.deletedAt).toBeNull();
    expect(query.status).toEqual({ $in: [null, "completed"] });
    expect(query.effectiveTradeDate.$gte).toBeInstanceOf(Date);
    expect(query.effectiveTradeDate.$lte).toBeInstanceOf(Date);
    const findQuery = mockFindOne.mock.calls[0][0];
    expect(findQuery.effectiveTradeDate).toBeUndefined();
    expect(findQuery.status).toEqual({ $in: [null, "completed"] });
  });
});
