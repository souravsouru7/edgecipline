// Covers the two behaviours that decide what a trader sees when the coach
// can't answer: which upstream failure maps to which message, and whether the
// question is refunded.
jest.mock("@google/generative-ai", () => ({ GoogleGenerativeAI: jest.fn() }));

jest.mock("../../models/CoachConversation", () => ({
  findOne: jest.fn(), create: jest.fn(), updateOne: jest.fn(),
}));
jest.mock("../../models/CoachMessage", () => ({
  create: jest.fn(), find: jest.fn(), findOne: jest.fn(),
  updateOne: jest.fn(), updateMany: jest.fn(), countDocuments: jest.fn(),
}));
jest.mock("../../services/coachContextService", () => ({
  resolveMarket: jest.fn(), getContext: jest.fn(), invalidate: jest.fn(),
}));
jest.mock("../../services/coachPromptService", () => ({
  buildModelInput: jest.fn(), getQuickPrompts: jest.fn(),
}));
jest.mock("../../services/coachQuotaService", () => ({
  FREE_WEEKLY_LIMIT: 5,
  getQuota: jest.fn(),
  incrementUsage: jest.fn(),
  refundUsage: jest.fn(),
}));
jest.mock("../../services/usageCounterService", () => ({ tryIncrement: jest.fn() }));
jest.mock("../../utils/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const CoachMessage = require("../../models/CoachMessage");
const coachQuotaService = require("../../services/coachQuotaService");
const coachChatService = require("../../services/coachChatService");

const { describeFailure, statusOf, isRefundable, refundTurn, supersedeTurn } = coachChatService;

// The SDK reports a hard failure as a status plus a bracketed message prefix.
function upstream(status, text) {
  const err = new Error(
    `[GoogleGenerativeAI Error]: Error fetching from https://example: [${status} X] ${text}`
  );
  err.status = status;
  return err;
}

describe("statusOf", () => {
  it("prefers the status the SDK set on the error", () => {
    expect(statusOf({ status: 403, message: "whatever" })).toBe(403);
  });

  it("falls back to the bracketed status in the message", () => {
    expect(statusOf({ message: "[404 Not Found] gone" })).toBe(404);
  });

  it("returns 0 when there is no status to find", () => {
    expect(statusOf({ message: "socket hang up" })).toBe(0);
    expect(statusOf(null)).toBe(0);
  });
});

describe("describeFailure", () => {
  it("maps a denied project (403) to COACH_UNAVAILABLE", () => {
    // This is the live failure: the key lists models fine but generation is
    // refused project-wide.
    const mapped = describeFailure(upstream(403, "Your project has been denied access. Please contact support."));
    expect(mapped.errorCode).toBe("COACH_UNAVAILABLE");
    expect(mapped.statusCode).toBe(503);
    expect(mapped.message).toBe("Coach is unavailable right now. We're on it.");
  });

  it("maps an unauthenticated key (401) to COACH_UNAVAILABLE", () => {
    expect(describeFailure(upstream(401, "API key not valid")).errorCode).toBe("COACH_UNAVAILABLE");
  });

  it("maps a retired model (404) to COACH_UNAVAILABLE", () => {
    const mapped = describeFailure(upstream(404, "This model is no longer available."));
    expect(mapped.errorCode).toBe("COACH_UNAVAILABLE");
    expect(mapped.message).toBe("Coach is unavailable right now. We're on it.");
  });

  it("maps a malformed request (400) to COACH_BAD_REQUEST", () => {
    const mapped = describeFailure(upstream(400, "Invalid argument: thinkingConfig"));
    expect(mapped.errorCode).toBe("COACH_BAD_REQUEST");
    expect(mapped.statusCode).toBe(400);
  });

  it("still maps 429 and 5xx to COACH_BUSY, ahead of the hard-status branches", () => {
    expect(describeFailure(upstream(429, "quota")).errorCode).toBe("COACH_BUSY");
    expect(describeFailure(upstream(503, "overloaded")).errorCode).toBe("COACH_BUSY");
  });

  it("still maps a safety block to COACH_BLOCKED", () => {
    expect(describeFailure(new Error("response blocked for SAFETY")).errorCode).toBe("COACH_BLOCKED");
  });

  it("keeps the catch-all for anything unrecognised", () => {
    expect(describeFailure(new Error("something odd")).errorCode).toBe("COACH_STREAM_ERROR");
  });

  it("passes an ApiError through untouched", () => {
    const ApiError = require("../../utils/ApiError");
    const original = new ApiError(402, "quota gone", "COACH_QUOTA_EXHAUSTED");
    expect(describeFailure(original)).toBe(original);
  });

  it("never leaks the upstream text to the user", () => {
    const mapped = describeFailure(upstream(403, "project 12345 denied, contact support"));
    expect(mapped.message).not.toMatch(/12345|denied/);
  });
});

describe("isRefundable", () => {
  it("refunds our own failures", () => {
    for (const code of ["COACH_UNAVAILABLE", "COACH_BUSY", "COACH_STREAM_ERROR", "COACH_EMPTY_RESPONSE"]) {
      expect(isRefundable(code)).toBe(true);
    }
  });

  it("does not refund a blocked question, a bad request, or an exhausted quota", () => {
    for (const code of ["COACH_BLOCKED", "COACH_BAD_REQUEST", "COACH_QUOTA_EXHAUSTED"]) {
      expect(isRefundable(code)).toBe(false);
    }
  });
});

describe("refundTurn", () => {
  const user = { _id: "user-1" };
  beforeEach(() => jest.clearAllMocks());

  it("clears the charge in Mongo and corrects the Redis cache", async () => {
    CoachMessage.updateOne.mockResolvedValue({ matchedCount: 1 });
    coachQuotaService.refundUsage.mockResolvedValue(0);

    await expect(refundTurn({ user, userMessageId: "msg-1" })).resolves.toBe(true);

    expect(CoachMessage.updateOne).toHaveBeenCalledWith(
      { _id: "msg-1", user: "user-1" },
      { $set: { billable: false } }
    );
    expect(coachQuotaService.refundUsage).toHaveBeenCalledWith(user);
  });

  it("only refunds the caller's own message", async () => {
    CoachMessage.updateOne.mockResolvedValue({ matchedCount: 0 });
    coachQuotaService.refundUsage.mockResolvedValue(0);
    await refundTurn({ user, userMessageId: "someone-elses" });
    expect(CoachMessage.updateOne.mock.calls[0][0].user).toBe("user-1");
  });

  it("does nothing without a message id", async () => {
    await expect(refundTurn({ user, userMessageId: null })).resolves.toBe(false);
    expect(coachQuotaService.refundUsage).not.toHaveBeenCalled();
  });

  it("swallows a refund failure so it can't mask the original error", async () => {
    CoachMessage.updateOne.mockRejectedValue(new Error("mongo down"));
    await expect(refundTurn({ user, userMessageId: "msg-1" })).resolves.toBe(false);
  });
});

function replyQuery(value) {
  const q = { sort: () => q, select: () => q, lean: () => Promise.resolve(value) };
  return q;
}

describe("client disconnect", () => {
  it("maps an abort to a refundable COACH_CLIENT_DISCONNECTED", () => {
    const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
    const described = describeFailure(abort);
    expect(described.errorCode).toBe("COACH_CLIENT_DISCONNECTED");
    expect(isRefundable("COACH_CLIENT_DISCONNECTED")).toBe(true);
    const controller = new AbortController();
    controller.abort();
    expect(describeFailure(new Error("fetch failed"), { signal: controller.signal }).errorCode).toBe("COACH_CLIENT_DISCONNECTED");
  });

  it("streamWithRetry passes the signal upstream and never retries an abort", async () => {
    const { streamWithRetry } = coachChatService;
    const controller = new AbortController();
    const model = {
      generateContentStream: jest.fn(async () => {
        controller.abort();
        throw Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
      }),
    };
    await expect(streamWithRetry({ model, request: { contents: [] }, signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(model.generateContentStream).toHaveBeenCalledTimes(1);
    expect(model.generateContentStream).toHaveBeenCalledWith({ contents: [] }, { signal: controller.signal });
  });

  it("stops consuming chunks once the client is gone", async () => {
    const { streamWithRetry } = coachChatService;
    const controller = new AbortController();
    const seen = [];
    const model = {
      generateContentStream: jest.fn(async () => ({
        stream: (async function* gen() {
          yield { text: () => "first " };
          controller.abort();
          yield { text: () => "second" };
        })(),
        response: Promise.resolve({}),
      })),
    };
    await expect(streamWithRetry({ model, request: {}, signal: controller.signal, onChunk: (c) => seen.push(c) }))
      .rejects.toMatchObject({ name: "AbortError" });
    expect(seen).toEqual(["first "]);
  });
});

describe("network blips", () => {
  const { streamWithRetry } = coachChatService;
  const dropped = () => new Error("[GoogleGenerativeAI Error]: Error fetching from https://x: fetch failed");
  const ok = (text) => ({
    stream: (async function* gen() { yield { text: () => text }; })(),
    response: Promise.resolve({}),
  });
  const noWait = jest.fn(async () => {});
  beforeEach(() => noWait.mockClear());

  it("says the connection dropped and the question wasn't counted", () => {
    const mapped = describeFailure(dropped());
    expect(mapped.errorCode).toBe("COACH_BUSY");
    expect(mapped.message).toMatch(/Couldn't reach the coach/);
    expect(mapped.message).toMatch(/wasn't counted/);
    expect(describeFailure(upstream(503, "overloaded")).message).toMatch(/busy.*wasn't counted/);
  });

  it("retries a dropped connection up to 4 times, with growing waits", async () => {
    const model = { generateContentStream: jest.fn().mockRejectedValueOnce(dropped()).mockRejectedValueOnce(dropped()).mockRejectedValueOnce(dropped()).mockResolvedValueOnce(ok("Answer")) };
    const onRetry = jest.fn();
    await expect(streamWithRetry({ model, request: {}, onRetry, wait: noWait })).resolves.toBe("Answer");
    expect(model.generateContentStream).toHaveBeenCalledTimes(4);
    expect(noWait.mock.calls.map((c) => c[0])).toEqual([1000, 3000, 5000]);
    expect(onRetry.mock.calls.map((c) => c[1].attempt)).toEqual([2, 3, 4]);
  });

  it("gives up after 4 dropped connections", async () => {
    const model = { generateContentStream: jest.fn().mockRejectedValue(dropped()) };
    await expect(streamWithRetry({ model, request: {}, wait: noWait })).rejects.toThrow(/fetch failed/);
    expect(model.generateContentStream).toHaveBeenCalledTimes(4);
  });

  it("tries an error Google answered with only twice", async () => {
    const model = { generateContentStream: jest.fn().mockRejectedValue(upstream(503, "overloaded")) };
    await expect(streamWithRetry({ model, request: {}, wait: noWait })).rejects.toMatchObject({ status: 503 });
    expect(model.generateContentStream).toHaveBeenCalledTimes(2);
  });

  it("stops retrying once the time limit would be passed", async () => {
    let clock = 0;
    const model = { generateContentStream: jest.fn(async () => { clock += 20_000; throw dropped(); }) };
    await expect(streamWithRetry({ model, request: {}, wait: noWait, now: () => clock })).rejects.toThrow(/fetch failed/);
    // 20s + 1s wait fits, 40s + 3s fits, 60s is past the limit.
    expect(model.generateContentStream).toHaveBeenCalledTimes(3);
  });

  it("never retries once text reached the trader", async () => {
    const model = {
      generateContentStream: jest.fn(async () => ({
        stream: (async function* gen() { yield { text: () => "half " }; throw dropped(); })(),
        response: Promise.resolve({}),
      })),
    };
    await expect(streamWithRetry({ model, request: {}, wait: noWait })).rejects.toMatchObject({ partialText: "half " });
    expect(model.generateContentStream).toHaveBeenCalledTimes(1);
  });

  it("stops if the trader leaves during the wait", async () => {
    const controller = new AbortController();
    const model = { generateContentStream: jest.fn().mockRejectedValue(dropped()) };
    const wait = jest.fn(async () => controller.abort());
    await expect(streamWithRetry({ model, request: {}, wait, signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(model.generateContentStream).toHaveBeenCalledTimes(1);
  });
});

describe("supersedeTurn", () => {
  const user = { _id: "user-1" };
  beforeEach(() => jest.clearAllMocks());

  it("retires the failed pair and stops it counting", async () => {
    const createdAt = new Date("2026-10-08T10:00:00Z");
    CoachMessage.findOne
      .mockReturnValueOnce({ lean: () => Promise.resolve({ _id: "msg-1", role: "user", createdAt }) })
      .mockReturnValueOnce(replyQuery({ status: "error" }));
    CoachMessage.updateMany.mockResolvedValue({ modifiedCount: 2 });

    await expect(supersedeTurn({ user, conversationId: "c-1", userMessageId: "msg-1" })).resolves.toBe(true);

    const [filter, update] = CoachMessage.updateMany.mock.calls[0];
    expect(update).toEqual({ $set: { superseded: true, billable: false } });
    // A question charged after a dropped connection stays charged on retry.
    expect(filter.refundDenied).toEqual({ $ne: true });
    expect(CoachMessage.updateMany.mock.calls[1]).toEqual([expect.objectContaining({ refundDenied: true }), { $set: { superseded: true } }]);
    // Nothing before the failed question may be swept up by a retry.
    expect(filter.createdAt).toEqual({ $gte: createdAt });
    expect(filter.user).toBe("user-1");
  });

  it("refuses to retire a question that was answered (quota bypass)", async () => {
    const createdAt = new Date("2026-10-08T10:00:00Z");
    CoachMessage.findOne
      .mockReturnValueOnce({ lean: () => Promise.resolve({ _id: "msg-1", role: "user", createdAt }) })
      .mockReturnValueOnce(replyQuery({ status: "complete" }));
    await expect(supersedeTurn({ user, conversationId: "c-1", userMessageId: "msg-1" })).resolves.toBe(false);
    expect(CoachMessage.updateMany).not.toHaveBeenCalled();
  });

  it("allows a retry when the question never got any reply", async () => {
    CoachMessage.findOne
      .mockReturnValueOnce({ lean: () => Promise.resolve({ _id: "msg-1", role: "user", createdAt: new Date() }) })
      .mockReturnValueOnce(replyQuery(null));
    CoachMessage.updateMany.mockResolvedValue({ modifiedCount: 1 });
    await expect(supersedeTurn({ user, conversationId: "c-1", userMessageId: "msg-1" })).resolves.toBe(true);
  });

  it("refuses an assistant message id", async () => {
    CoachMessage.findOne.mockReturnValueOnce({ lean: () => Promise.resolve({ _id: "a-1", role: "assistant", createdAt: new Date() }) });
    await expect(supersedeTurn({ user, conversationId: "c-1", userMessageId: "a-1" })).resolves.toBe(false);
    expect(CoachMessage.updateMany).not.toHaveBeenCalled();
  });

  it("is a no-op when the message isn't the caller's", async () => {
    CoachMessage.findOne.mockReturnValue({ lean: () => Promise.resolve(null) });
    await expect(supersedeTurn({ user, conversationId: "c-1", userMessageId: "nope" })).resolves.toBe(false);
    expect(CoachMessage.updateMany).not.toHaveBeenCalled();
  });
});

describe("refundFailedTurn (dropped connections)", () => {
  const usageCounterService = require("../../services/usageCounterService");
  const user = { _id: "user-1" };
  const now = new Date("2026-12-06T10:00:00Z");
  beforeEach(() => {
    jest.clearAllMocks();
    CoachMessage.updateOne.mockResolvedValue({});
    coachQuotaService.refundUsage.mockResolvedValue();
  });

  it("refunds our own failures without touching the allowance", async () => {
    await expect(coachChatService.refundFailedTurn({ user, userMessageId: "m1", code: "COACH_BUSY", now })).resolves.toBe(true);
    expect(usageCounterService.tryIncrement).not.toHaveBeenCalled();
  });

  it("never refunds a failure the trader caused", async () => {
    await expect(coachChatService.refundFailedTurn({ user, userMessageId: "m1", code: "COACH_BLOCKED", now })).resolves.toBe(false);
    expect(CoachMessage.updateOne).not.toHaveBeenCalled();
  });

  it("refunds a disconnect before Gemini was called, without using the allowance", async () => {
    await expect(coachChatService.refundFailedTurn({ user, userMessageId: "m1", code: "COACH_CLIENT_DISCONNECTED", geminiCalled: false, now })).resolves.toBe(true);
    expect(usageCounterService.tryIncrement).not.toHaveBeenCalled();
  });

  it("refunds a mid-answer disconnect while the day's allowance lasts", async () => {
    usageCounterService.tryIncrement.mockResolvedValue({ ok: true, count: 3 });
    await expect(coachChatService.refundFailedTurn({ user, userMessageId: "m1", code: "COACH_CLIENT_DISCONNECTED", geminiCalled: true, now })).resolves.toBe(true);
    expect(usageCounterService.tryIncrement).toHaveBeenCalledWith("user-1", "coach-disconnect-refund:2026-12-06", 5, expect.any(Date));
    expect(CoachMessage.updateOne).toHaveBeenCalledWith({ _id: "m1", user: "user-1" }, { $set: { billable: false } });
  });

  it("charges the question once the allowance is used up, and marks it", async () => {
    usageCounterService.tryIncrement.mockResolvedValue({ ok: false, count: 5 });
    await expect(coachChatService.refundFailedTurn({ user, userMessageId: "m1", code: "COACH_CLIENT_DISCONNECTED", geminiCalled: true, now })).resolves.toBe(false);
    expect(coachQuotaService.refundUsage).not.toHaveBeenCalled();
    expect(CoachMessage.updateOne).toHaveBeenCalledWith({ _id: "m1", user: "user-1" }, { $set: { refundDenied: true } });
  });

  it("refunds when the allowance counter itself fails", async () => {
    usageCounterService.tryIncrement.mockRejectedValue(new Error("mongo down"));
    await expect(coachChatService.refundFailedTurn({ user, userMessageId: "m1", code: "COACH_CLIENT_DISCONNECTED", geminiCalled: true, now })).resolves.toBe(true);
  });
});
