jest.mock("../../models/ChecklistTracking", () => ({
  create: jest.fn(),
  find: jest.fn(),
}));
jest.mock("../../models/Users", () => ({}));
jest.mock("../../services/streak.service", () => ({
  recordChecklistEvent: jest.fn(),
}));
jest.mock("../../utils/logger", () => ({
  logger: { warn: jest.fn() },
}));

const ChecklistTracking = require("../../models/ChecklistTracking");
const streakService = require("../../services/streak.service");
const { logChecklistResult } = require("../../controllers/checklistController");

function invoke(body) {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const next = jest.fn();
  return logChecklistResult({ user: { _id: "user-a" }, body }, res, next).then(() => ({ res, next }));
}

const base = { market: "Forex", strategyName: "Breakout", totalRules: 5, followedRules: 2, score: 40, isAPlus: false };

describe("checklist decision", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    ChecklistTracking.create.mockResolvedValue({ _id: "t1" });
    streakService.recordChecklistEvent.mockResolvedValue(undefined);
  });

  it("records a skipped trade", async () => {
    const { res, next } = await invoke({ ...base, decision: "skipped" });
    expect(next).not.toHaveBeenCalled();
    expect(ChecklistTracking.create).toHaveBeenCalledWith(expect.objectContaining({ decision: "skipped" }));
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it("records a trade logged below 80%", async () => {
    await invoke({ ...base, decision: "took_anyway" });
    expect(ChecklistTracking.create).toHaveBeenCalledWith(expect.objectContaining({ decision: "took_anyway" }));
  });

  it("defaults to took for older apps that send no decision", async () => {
    await invoke(base);
    expect(ChecklistTracking.create).toHaveBeenCalledWith(expect.objectContaining({ decision: "took" }));
  });

  it("rejects an unknown decision", async () => {
    const { next } = await invoke({ ...base, decision: "maybe" });
    expect(ChecklistTracking.create).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400 }));
  });
});
