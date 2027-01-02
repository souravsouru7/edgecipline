const { GoogleGenerativeAI } = require("@google/generative-ai");
const CoachConversation = require("../models/CoachConversation");
const CoachMessage = require("../models/CoachMessage");
const coachContextService = require("./coachContextService");
const coachPromptService = require("./coachPromptService");
const coachQuotaService = require("./coachQuotaService");
const coachSummaryService = require("./coachSummaryService");
const { isPremium } = require("../utils/premium");
const usageCounterService = require("./usageCounterService");
const { appConfig } = require("../config");
const ApiError = require("../utils/ApiError");
const { logger } = require("../utils/logger");
const geminiCircuit = require("../utils/geminiCircuit");
const { isOverDailyBudget, recordAiUsage } = require("../utils/aiUsage");
const { modelFor, supportsThinkingConfig, thinkingFor, withThinking } = require("../utils/geminiConfig");

// Turns (question + answer) of the thread sent with each question.
// COACH_HISTORY_TURNS, default 4.
const HISTORY_TURNS = Math.max(1, Math.floor(Number(appConfig.ai.coachHistoryTurns) || 4));
// Older turns read from the thread so the trader's own earlier messages
// (rules they set, how they felt) can still be sent, short.
const HISTORY_LOOKBACK_TURNS = 12;
const OLDER_USER_MESSAGES = 8;
const OLDER_USER_CHARS = 300;
const MAX_USER_QUESTION_CHARS = 1200;

// A healthy coach reply lands in ~5s. Without an upper bound a hung upstream
// connection would keep the SSE pipe heartbeating forever without ever
// answering, and the browser would sit on a spinner until the user gave up.
const REQUEST_TIMEOUT_MS = 60_000;
// Google answered with an error (rate limit, overload): one more try is enough.
const MAX_STREAM_ATTEMPTS = 2;
// The connection itself dropped ("fetch failed"). These blips usually clear
// in seconds, so it is worth a few more tries before bothering the trader.
const MAX_NETWORK_ATTEMPTS = 4;
// Wait before attempt 2, 3, 4.
const RETRY_BACKOFF_MS = [1_000, 3_000, 5_000];
// Stop retrying once this much time has passed, so the whole wait stays under
// a minute (each failed connect can itself take ~10s).
const RETRY_DEADLINE_MS = 45_000;
// Google's own transient failures: rate limit, overload, gateway blips.
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const NETWORK_ERROR_PATTERN = /fetch failed|ECONNRESET|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|UND_ERR|socket hang up|network error/i;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// gemini-2.5-* charges its internal "thinking" tokens against maxOutputTokens.
// At 700 the model routinely spent ~670 of them thinking and returned a reply
// truncated mid-sentence (finishReason MAX_TOKENS), so bound the thinking and
// leave real room for the answer.
function buildGenerationConfig(
  modelName,
  thinking = thinkingFor("coach", "512"),
  maxOutputTokens = appConfig.ai.coachMaxOutputTokens ?? 1200
) {
  // GEMINI_THINKING_COACH: a level (off/minimal/low/medium/high) or a budget.
  const budget = typeof thinking === "number" ? thinking : Number(thinking);
  const room = Number.isFinite(budget) && budget > 0 ? budget : 0;
  // Thinking counts against this cap, so it never goes below thinking + room
  // for a full ~220-word answer.
  const cap = Number.isFinite(Number(maxOutputTokens)) && Number(maxOutputTokens) > 0
    ? Math.max(Math.floor(Number(maxOutputTokens)), room + 512)
    : 1200;
  if (!supportsThinkingConfig(modelName)) return { temperature: 0.35, maxOutputTokens: cap };
  return withThinking(modelName, { temperature: 0.35, maxOutputTokens: cap }, thinking);
}

// History sent to the model. The last `turns` turns go in full, with coach
// answers cut to `replyChars` (each full answer is ~250 tokens and the gist
// is enough). Before that, only the trader's own messages are kept, short, in
// one "earlier in this chat" turn: that is where the rules they set and the
// feelings they shared live, and dropping them made the coach forget
// (runCoachEval 2026-12-06). Older coach answers are dropped.
function trimHistoryForModel(
  history,
  replyChars = appConfig.ai.coachHistoryReplyChars ?? 600,
  turns = HISTORY_TURNS
) {
  const list = Array.isArray(history) ? history : [];
  const limit = Math.floor(Number(replyChars));
  const cut = Math.max(0, list.length - Math.max(1, Math.floor(Number(turns) || HISTORY_TURNS)) * 2);
  const recent = list.slice(cut).map((msg) => {
    if (msg?.role !== "assistant" || !Number.isFinite(limit) || limit <= 0) return msg;
    const text = String(msg.content || "");
    return text.length > limit ? { ...msg, content: `${text.slice(0, limit).trimEnd()}…` } : msg;
  });
  const older = list.slice(0, cut)
    .filter((msg) => msg?.role === "user" && String(msg.content || "").trim())
    .slice(-OLDER_USER_MESSAGES)
    .map((msg) => {
      const text = String(msg.content).replace(/\s+/g, " ").trim();
      return `- ${text.length > OLDER_USER_CHARS ? `${text.slice(0, OLDER_USER_CHARS)}…` : text}`;
    });
  if (!older.length) return recent;
  return [
    { role: "user", content: `Earlier in this chat I said:\n${older.join("\n")}` },
    { role: "assistant", content: "Noted. I'll keep what you said earlier in mind." },
    ...recent,
  ];
}

// What the model reads, as buildModelInput params. Compact (default): a
// summary of all trades + up to 10 trades picked for this question.
// COACH_CONTEXT_MODE=full: the old 20-trade JSON snapshot.
function contextForModel(context, question = "") {
  if (appConfig.ai.coachContextMode === "full") return { context: coachContextService.fullView(context) };
  const { contextText, tradesText } = coachContextService.compactPromptParts(context, question);
  return { contextText, tradesText };
}

function getGeminiModel() {
  if (!appConfig.ai.geminiApiKey) {
    throw new ApiError(503, "Coach AI is not configured", "COACH_UNAVAILABLE");
  }
  const genAI = new GoogleGenerativeAI(appConfig.ai.geminiApiKey);
  return genAI.getGenerativeModel(
    { model: modelFor("coach") },
    { timeout: REQUEST_TIMEOUT_MS }
  );
}

// Undici surfaces connection-level failures as a bare "fetch failed", which is
// what killed live coach replies even though the API itself was healthy.
// Google's 429/5xx are just as transient and just as worth one more attempt.
function isNetworkError(error) {
  const message = `${error?.message || ""} ${error?.cause?.code || ""} ${error?.cause?.message || ""}`;
  return NETWORK_ERROR_PATTERN.test(message);
}

function isRetryableError(error) {
  if (RETRYABLE_STATUS.has(error?.status)) return true;
  const message = String(error?.message || "");
  if (/\[(429|500|502|503|504)\s/.test(message)) return true;
  return isNetworkError(error);
}

const NETWORK_MESSAGE = "Couldn't reach the coach just now. Your question wasn't counted — try again.";
const BUSY_MESSAGE = "Coach is busy right now. Your question wasn't counted — try again in a minute.";

// The SDK puts the HTTP status on the error for most failures and only in the
// "[403 Forbidden] ..." message prefix for others, so check both.
function statusOf(error) {
  const direct = Number(error?.status ?? error?.statusCode);
  if (Number.isFinite(direct) && direct >= 400) return direct;
  const match = /\[(\d{3})\s/.exec(String(error?.message || ""));
  return match ? Number(match[1]) : 0;
}

// Failures that are our fault, not the trader's. These refund the quota slot
// and are worth a retry button; everything else is not.
const REFUNDABLE_CODES = new Set([
  "COACH_UNAVAILABLE",
  "COACH_BUSY",
  "COACH_STREAM_ERROR",
  "COACH_EMPTY_RESPONSE",
  // The connection dropped before the answer finished. Generation is aborted,
  // so the trader never received a complete answer — not charged.
  "COACH_CLIENT_DISCONNECTED",
]);

function isAbortError(error, signal) {
  return Boolean(signal?.aborted) || error?.name === "AbortError" || error?.code === "ABORT_ERR";
}

// Operator-actionable failures: a dead API key or a model name that no longer
// exists is a config problem that will break every request until someone fixes
// it, so it must page louder than a one-off upstream blip.
const ALERTING_CODES = new Set(["COACH_UNAVAILABLE"]);

// A credential or billing problem reads identically to the trader whether it's
// a revoked key, a disabled project, or a model that was retired — there is
// nothing they can do, so say so without leaking which it was.
const UNAVAILABLE_MESSAGE = "Coach is unavailable right now. We're on it.";

// Turn an upstream failure into something the trader can act on. Everything
// used to surface as a flat "Coach response failed", which told them nothing
// about whether to retry, rephrase, or wait.
function describeFailure(error, { signal } = {}) {
  if (error instanceof ApiError) return error;
  if (isAbortError(error, signal)) {
    return new ApiError(499, "The connection closed before the coach finished answering.", "COACH_CLIENT_DISCONNECTED");
  }
  const message = String(error?.message || "");
  const status = statusOf(error);

  if (/SAFETY|RECITATION|blocked/i.test(message)) {
    return new ApiError(502, "Coach couldn't answer that one. Try rephrasing the question.", "COACH_BLOCKED");
  }
  // Checked before the hard-status branches: 429 and 5xx are transient.
  if (isNetworkError(error)) {
    return new ApiError(503, NETWORK_MESSAGE, "COACH_BUSY");
  }
  if (isRetryableError(error)) {
    return new ApiError(503, BUSY_MESSAGE, "COACH_BUSY");
  }
  // 401/403: revoked or restricted key, or a project denied access to the API.
  if (status === 401 || status === 403 ||
      /API[_ ]?key|permission denied|denied access|PERMISSION_DENIED|UNAUTHENTICATED/i.test(message)) {
    return new ApiError(503, UNAVAILABLE_MESSAGE, "COACH_UNAVAILABLE", null, true);
  }
  // 404: the configured model name was retired or never existed.
  if (status === 404 || /no longer available|is not found for API version|NOT_FOUND/i.test(message)) {
    return new ApiError(503, UNAVAILABLE_MESSAGE, "COACH_UNAVAILABLE", null, true);
  }
  // 400: we built a request this model won't accept. The trader's wording is
  // the only part they control, so point at that.
  if (status === 400 || /invalid[_ ]argument|INVALID_ARGUMENT/i.test(message)) {
    return new ApiError(400, "Coach couldn't process that question. Try rephrasing it.", "COACH_BAD_REQUEST");
  }
  return new ApiError(502, "Coach response failed", "COACH_STREAM_ERROR");
}

function isRefundable(errorCode) {
  return REFUNDABLE_CODES.has(String(errorCode || ""));
}

// Clear the quota charge for a question that never got an answer. Mongo is the
// authority for the weekly count, so flipping `billable` is what actually
// refunds it; the Redis decrement just stops the cached number reading one too
// high until the key expires.
async function refundTurn({ user, userMessageId }) {
  if (!userMessageId) return false;
  try {
    await CoachMessage.updateOne({ _id: userMessageId, user: user._id }, { $set: { billable: false } });
    await coachQuotaService.refundUsage(user);
    if (isPremium(user)) {
      await coachQuotaService.refundDailyUsage(user);
      await coachQuotaService.refundMonthlyUsage(user);
    }
    return true;
  } catch (error) {
    // A failed refund must never mask the original failure the caller is
    // reporting, so log and move on.
    logger.warn("COACH_QUOTA_REFUND_FAILED", {
      userId: String(user._id),
      userMessageId: String(userMessageId),
      error: error?.message,
    });
    return false;
  }
}

// Retiring the failed pair behind a retry. They stay in the collection for
// debugging but drop out of the thread, the model's history window, and the
// quota count.
async function supersedeTurn({ user, conversationId, userMessageId }) {
  if (!userMessageId) return false;
  const original = await CoachMessage.findOne({
    _id: userMessageId,
    user: user._id,
    conversation: conversationId,
  }).lean();
  if (!original || original.role !== "user") return false;

  // A retry may only retire a turn that FAILED. Without this check any
  // answered question could be named as "retried", flipping it non-billable
  // — a free-quota bypass whenever the quota is recounted from Mongo.
  const reply = await CoachMessage.findOne({
    conversation: conversationId,
    user: user._id,
    role: "assistant",
    superseded: { $ne: true },
    createdAt: { $gte: original.createdAt },
  })
    .sort({ createdAt: 1, _id: 1 })
    .select("status")
    .lean();
  if (reply?.status === "complete") {
    logger.warn("COACH_RETRY_OF_ANSWERED_TURN_IGNORED", {
      userId: String(user._id),
      conversationId: String(conversationId),
      userMessageId: String(userMessageId),
    });
    return false;
  }

  const tail = {
    conversation: conversationId,
    user: user._id,
    createdAt: { $gte: original.createdAt },
    // Only the failed tail of the thread is retired. A successful turn that
    // happened to come later must never be swept up by a retry.
    $or: [{ _id: original._id }, { role: "assistant", status: "error" }],
  };
  // A question charged after a dropped connection (refundDenied) stays
  // charged: otherwise "disconnect, then retry" would make it free again.
  await CoachMessage.updateMany({ ...tail, refundDenied: { $ne: true } }, { $set: { superseded: true, billable: false } });
  await CoachMessage.updateMany({ ...tail, refundDenied: true }, { $set: { superseded: true } });
  return true;
}

// Free refunds a day for questions whose connection dropped after the model
// had started answering (COACH_DISCONNECT_REFUNDS_PER_DAY, default 5).
const DISCONNECT_CODE = "COACH_CLIENT_DISCONNECTED";

function disconnectRefundsPerDay() {
  const n = Number(appConfig.ai.coachDisconnectRefundsPerDay);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 5;
}

// Refunds a failed turn when that is fair, and returns whether it did.
//   - Our failures (Google down, busy, empty answer): always refunded.
//   - Connection dropped before Gemini was called: refunded (nothing paid).
//   - Connection dropped after Gemini was called: refunded up to the daily
//     allowance. Past it the question counts, so "ask, read most of the
//     answer, close the tab" can no longer get around the caps.
// If the allowance counter itself fails, the trader is refunded: our own
// error must never cost them a question.
async function refundFailedTurn({ user, userMessageId, code, geminiCalled = true, now = new Date() }) {
  if (!isRefundable(code)) return false;
  if (code !== DISCONNECT_CODE || geminiCalled === false) return refundTurn({ user, userMessageId });

  const limit = disconnectRefundsPerDay();
  let allowed = true;
  if (limit <= 0) {
    allowed = false;
  } else {
    try {
      const day = now.toISOString().slice(0, 10);
      const expiresAt = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000);
      const { ok } = await usageCounterService.tryIncrement(user._id, `coach-disconnect-refund:${day}`, limit, expiresAt);
      allowed = ok;
    } catch (error) {
      logger.warn("COACH_DISCONNECT_REFUND_COUNTER_FAILED", { userId: String(user._id), error: error?.message });
      allowed = true;
    }
  }
  if (allowed) return refundTurn({ user, userMessageId });

  logger.warn("COACH_DISCONNECT_REFUND_LIMIT", { userId: String(user._id), userMessageId: String(userMessageId || ""), limit });
  if (userMessageId) {
    await CoachMessage.updateOne({ _id: userMessageId, user: user._id }, { $set: { refundDenied: true } })
      .catch((error) => logger.warn("COACH_REFUND_DENIED_MARK_FAILED", { userId: String(user._id), error: error?.message }));
  }
  return false;
}

// Retries only when the failure happened before any token reached the client —
// replaying a partially streamed reply would duplicate visible text. A dropped
// connection gets more tries than an error Google answered with, and all of it
// stops at RETRY_DEADLINE_MS so the trader never waits more than a minute.
async function streamWithRetry({ model, request, onChunk, onRetry, onComplete, signal, now = Date.now, wait = delay }) {
  const startedAt = now();
  let lastError;
  for (let attempt = 1; attempt <= MAX_NETWORK_ATTEMPTS; attempt += 1) {
    let text = "";
    try {
      // The signal aborts the upstream request when the client disconnects, so
      // an answer nobody is reading stops generating (and billing).
      const result = signal
        ? await model.generateContentStream(request, { signal })
        : await model.generateContentStream(request);
      for await (const chunk of result.stream) {
        if (signal?.aborted) {
          throw Object.assign(new Error("Coach stream aborted: client disconnected"), { name: "AbortError" });
        }
        const piece = typeof chunk.text === "function" ? chunk.text() : "";
        if (!piece) continue;
        text += piece;
        if (onChunk) onChunk(piece);
      }
      // The aggregated response carries usageMetadata (token counts).
      if (onComplete) {
        const response = await Promise.resolve(result.response).catch(() => null);
        onComplete(response);
      }
      return text;
    } catch (error) {
      lastError = error;
      const maxAttempts = isNetworkError(error) ? MAX_NETWORK_ATTEMPTS : MAX_STREAM_ATTEMPTS;
      const backoff = RETRY_BACKOFF_MS[attempt - 1] ?? RETRY_BACKOFF_MS[RETRY_BACKOFF_MS.length - 1];
      const outOfTime = now() - startedAt + backoff > RETRY_DEADLINE_MS;
      if (text || attempt >= maxAttempts || outOfTime || isAbortError(error, signal) || !isRetryableError(error)) {
        error.partialText = text;
        throw error;
      }
      if (onRetry) onRetry(error, { attempt: attempt + 1 });
      await wait(backoff);
      if (signal?.aborted) {
        throw Object.assign(new Error("Coach stream aborted: client disconnected"), { name: "AbortError", partialText: "" });
      }
    }
  }
  throw lastError;
}

// Text up to its last complete sentence (or line); the whole text if none.
function toLastSentence(text) {
  const value = String(text || "");
  const match = value.match(/^[\s\S]*[.!?…)\]](?=\s|$)|^[\s\S]*\n/);
  const cut = match ? match[0].trimEnd() : "";
  return cut.length >= 40 ? cut : value;
}

function previewOf(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

async function recordAssistantMessage({ conversationId, userId, content, status, error, model, latencyMs, contextDigest, streamed }) {
  return CoachMessage.create({
    conversation: conversationId,
    user: userId,
    role: "assistant",
    content,
    status,
    error: error || "",
    model: model || "",
    latencyMs: latencyMs || 0,
    streamed: Boolean(streamed),
    contextDigest: contextDigest || {},
  });
}

async function loadHistory(conversationId, { limit = Math.max(HISTORY_TURNS, HISTORY_LOOKBACK_TURNS) } = {}) {
  // Last N turns of either role, chronological. +1 because the caller has
  // already saved the new question and filters it out again.
  const messages = await CoachMessage.find({
    conversation: conversationId,
    superseded: { $ne: true },
  })
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit * 2 + 1)
    .lean();
  return messages.reverse();
}

async function ensureConversation({ user, conversationId, anchor, market }) {
  if (conversationId) {
    const convo = await CoachConversation.findOne({
      _id: conversationId,
      user: user._id,
      deletedAt: null,
    });
    if (!convo) throw new ApiError(404, "Conversation not found", "COACH_NOT_FOUND");
    return convo;
  }
  return CoachConversation.create({
    user: user._id,
    anchor: anchor || { kind: "freeform" },
    market: market || "any",
  });
}

function deriveTitle({ existingTitle, anchor, firstUserMessage }) {
  if (existingTitle) return existingTitle;
  // General chats are named after the first question. Their label ("Home",
  // "New coach session") gave every row in the list the same name.
  const general = !anchor?.kind || ["dashboard", "freeform"].includes(anchor.kind);
  if (anchor?.label && !general) return anchor.label.slice(0, 80);
  const seed = String(firstUserMessage || "").trim();
  if (!seed) return "Coach session";
  return seed.length > 60 ? `${seed.slice(0, 57)}…` : seed;
}

async function persistUserMessage({ conversation, user, content }) {
  const trimmed = String(content || "").trim().slice(0, MAX_USER_QUESTION_CHARS);
  if (!trimmed) throw new ApiError(400, "Message is empty", "VALIDATION_ERROR");
  return CoachMessage.create({
    conversation: conversation._id,
    user: user._id,
    role: "user",
    content: trimmed,
    status: "complete",
  });
}

async function bumpConversation(conversation, lastMessagePreview) {
  await CoachConversation.updateOne(
    { _id: conversation._id },
    {
      $inc: { messageCount: 1 },
      $set: {
        lastMessageAt: new Date(),
        lastMessagePreview: previewOf(lastMessagePreview),
        ...(conversation.title ? {} : {
          title: deriveTitle({ existingTitle: "", anchor: conversation.anchor, firstUserMessage: lastMessagePreview }),
        }),
      },
    }
  );
}

const DAILY_LIMIT_MESSAGE =
  "You've reached today's coaching limit. Coach will be ready again tomorrow.";

function monthlyLimitError(quota) {
  // Same 402 shape as the daily limit, so every shipped client renders it.
  return new ApiError(
    402,
    `You've reached this month's coaching limit on your ${quota?.tierLabel || "current"} plan. It resets on the 1st, or upgrade for more.`,
    "COACH_MONTHLY_LIMIT",
    { quota }
  );
}

function dailyLimitError(quota) {
  // 402 with its own code: shipped apps (iOS 1.0 / Android 1.1.2) print the
  // message as-is and show no upgrade banner to a premium user.
  return new ApiError(402, DAILY_LIMIT_MESSAGE, "COACH_DAILY_LIMIT", { quota });
}

// Quota check + atomic increment. Free: weekly cap. Premium: fair-use daily
// cap. Everyone also increments the weekly counter so the dashboard can show
// "questions this week".
// Paid tiers (Phase 3): the tier's daily cap AND its monthly fair-use
// ceiling. Each counter is an atomic INCR, and a request that crosses a cap
// gives back every slot it took, so concurrent sends can never squeeze past
// either limit.
async function enforceAndCountQuota(user) {
  const quota = await coachQuotaService.getQuota(user);
  if (!quota.premium && quota.remaining <= 0) {
    throw new ApiError(
      402,
      `You've used your ${coachQuotaService.FREE_WEEKLY_LIMIT} free coach questions for this week. Upgrade for daily coaching.`,
      "COACH_QUOTA_EXHAUSTED",
      { quota }
    );
  }
  if (quota.premium) {
    if (quota.daily && quota.daily.remaining <= 0) throw dailyLimitError(quota);
    if (quota.monthly && quota.monthly.remaining <= 0) throw monthlyLimitError(quota);
    const dailyCount = await coachQuotaService.incrementDailyUsage(user);
    if (quota.daily && dailyCount > quota.daily.limit) {
      await coachQuotaService.refundDailyUsage(user);
      throw dailyLimitError({ ...quota, daily: { ...quota.daily, used: dailyCount - 1, remaining: 0 } });
    }
    if (quota.monthly) {
      const monthlyCount = await coachQuotaService.incrementMonthlyUsage(user);
      if (monthlyCount > quota.monthly.limit) {
        await coachQuotaService.refundMonthlyUsage(user);
        await coachQuotaService.refundDailyUsage(user);
        throw monthlyLimitError({ ...quota, monthly: { ...quota.monthly, used: monthlyCount - 1, remaining: 0 } });
      }
    }
  }
  const newCount = await coachQuotaService.incrementUsage(user);
  // Defensive second check: if the increment took us past the limit because
  // a parallel request also passed the initial getQuota, deny this one.
  if (!quota.premium && newCount > coachQuotaService.FREE_WEEKLY_LIMIT) {
    throw new ApiError(
      402,
      "Weekly coach question quota reached.",
      "COACH_QUOTA_EXHAUSTED",
      { quota: { ...quota, used: newCount, remaining: 0 } }
    );
  }
  return { quota, newCount };
}

// Streaming entry point. The controller wraps this with an SSE response; on
// each chunk we both forward the token AND accumulate into `fullText` so the
// final assistant message persists exactly what the user saw.
async function streamCompletion({ conversation, user, history, userMessage, onChunk, onMeta, onStatus, signal }) {
  const started = Date.now();
  // "any" is the default for a thread opened before we knew which book it was
  // about. Resolving it (rather than defaulting to Forex) is what keeps an
  // Indian-market trader from being coached on an empty Forex snapshot.
  const market = await coachContextService.resolveMarket({
    market: conversation.market,
    user,
  });
  if (conversation.market !== market) {
    // Pin the thread to the resolved market so later turns stay consistent.
    conversation.market = market;
    await CoachConversation.updateOne({ _id: conversation._id }, { $set: { market } });
  }

  const { context, digest, cached } = await coachContextService.getContext({
    userId: user._id,
    market,
  });

  // Summary mode (off by default): last 4 turns + a running summary.
  const summaryMode = coachSummaryService.isEnabled();
  const window = summaryMode
    ? coachSummaryService.selectWindow(history, conversation)
    : { recent: history, summary: "" };

  const input = coachPromptService.buildModelInput({
    ...contextForModel(context, userMessage.content),
    anchor: conversation.anchor,
    history: trimHistoryForModel(window.recent),
    nextUserMessage: userMessage.content,
    conversationSummary: window.summary,
  });

  if (onMeta) {
    onMeta({
      cached,
      sourceHash: digest.sourceHash,
      contextBytes: digest.bytes,
      tradeCount: digest.tradeCount,
      reflectionDays: digest.reflectionDays,
      hasWeeklyReport: digest.hasWeeklyReport,
      market,
    });
  }

  const model = getGeminiModel();
  const coachModel = modelFor("coach");
  let fullText = "";
  let attemptNo = 1;
  let geminiCalled = false;
  // Set when the reply stopped at its output cap (finishReason MAX_TOKENS).
  let cutOff = false;

  try {
    // Fail fast instead of making the trader wait out retries and a 60s
    // timeout when Gemini is known to be down. COACH_BUSY is refundable, so
    // the question isn't charged.
    if (await geminiCircuit.isOpen()) {
      throw new ApiError(503, BUSY_MESSAGE, "COACH_BUSY");
    }
    // Over the daily token budget, free-tier questions pause so the remaining
    // headroom goes to paying traders.
    if (!isPremium(user) && await isOverDailyBudget()) {
      throw new ApiError(503, "Coach is taking a short break. Your question wasn't counted — try again later.", "COACH_BUSY");
    }

    // Gone before we asked: nothing was sent, so nothing is charged and the
    // refund allowance is not touched.
    if (signal?.aborted) {
      throw Object.assign(new Error("Coach stream aborted: client disconnected"), { name: "AbortError" });
    }
    geminiCalled = true;
    fullText = await streamWithRetry({
      signal,
      model,
      request: {
        systemInstruction: input.systemInstruction,
        contents: input.contents,
        generationConfig: buildGenerationConfig(coachModel),
      },
      onComplete: (response) => {
        cutOff = geminiCircuit.isCutOff(response);
        geminiCircuit.recordSuccess().catch(() => {});
        recordAiUsage({
          userId: user._id,
          feature: "coach",
          model: coachModel,
          response,
          ok: true,
          attempt: attemptNo,
          operationId: String(userMessage._id || ""),
          latencyMs: Date.now() - started,
        });
      },
      onChunk,
      onRetry: (error, info) => {
        // Let the trader see we're still working on it, not frozen.
        if (onStatus) onStatus({ state: "reconnecting", attempt: info?.attempt || attemptNo + 1 });
        // The failed attempt is a request too: meter it before retrying.
        recordAiUsage({
          userId: user._id,
          feature: "coach",
          model: coachModel,
          ok: false,
          attempt: attemptNo,
          operationId: String(userMessage._id || ""),
          errorCode: describeFailure(error).errorCode,
          latencyMs: Date.now() - started,
        });
        attemptNo += 1;
        logger.warn("COACH_STREAM_RETRY", {
          userId: String(user._id),
          conversationId: String(conversation._id),
          error: error?.message,
        });
      },
    });

    // A blocked or empty completion used to resolve as "done", leaving the
    // trader watching an assistant bubble that never filled in. Fail loudly
    // instead so the UI shows a retry affordance.
    // A reply that hit its cap is saved up to its last full sentence, so the
    // thread never keeps a half sentence (the stream itself cannot be undone).
    if (cutOff) {
      logger.warn("COACH_REPLY_CUT_OFF", { userId: String(user._id), conversationId: String(conversation._id), chars: fullText.length });
      fullText = toLastSentence(fullText);
    }

    if (!fullText.trim()) {
      throw new ApiError(502, "Coach returned an empty response. Try asking again.", "COACH_EMPTY_RESPONSE");
    }

    const persisted = await recordAssistantMessage({
      conversationId: conversation._id,
      userId: user._id,
      content: fullText.trim(),
      status: "complete",
      error: "",
      model: coachModel,
      latencyMs: Date.now() - started,
      streamed: true,
      contextDigest: digest,
    });

    await bumpConversation(conversation, fullText || userMessage.content);
    if (summaryMode) {
      coachSummaryService.refreshIfNeeded({ conversation, userId: user._id }).catch(() => {});
    }

    return { messageId: String(persisted._id), latencyMs: Date.now() - started };
  } catch (error) {
    // Only a stream failure carries partial text; a later persistence failure
    // must not discard what the client already saw.
    if (typeof error?.partialText === "string") fullText = error.partialText;

    const described = describeFailure(error, { signal });
    const aborted = described.errorCode === "COACH_CLIENT_DISCONNECTED";

    // Only real upstream failures feed the circuit and the metering; a
    // fast-fail from the open circuit or the budget guard is not a new signal.
    // A client disconnect is metered (the request was made) but is not an
    // upstream failure, so it never trips the shared circuit.
    if (geminiCalled && aborted) {
      recordAiUsage({
        userId: user._id,
        feature: "coach",
        model: coachModel,
        ok: false,
        aborted: true,
        attempt: attemptNo,
        operationId: String(userMessage._id || ""),
        errorCode: described.errorCode,
        latencyMs: Date.now() - started,
      });
    } else if (geminiCalled && !(error instanceof ApiError)) {
      geminiCircuit.recordFailure(error).catch(() => {});
      recordAiUsage({
        userId: user._id,
        feature: "coach",
        model: coachModel,
        ok: false,
        attempt: attemptNo,
        operationId: String(userMessage._id || ""),
        errorCode: described.errorCode,
        latencyMs: Date.now() - started,
      });
    }
    if (described.errorCode === "COACH_BUSY" || described.errorCode === "COACH_STREAM_ERROR") {
      geminiCircuit.noteUserFacingFailure(described.errorCode).catch(() => {});
    }
    // The raw upstream text never reaches the client, so this log is the only
    // place the real cause ("[403] project denied", a retired model name) is
    // recorded. Config failures break every request until an operator acts, so
    // they go out at error level where alerting can see them.
    const logFailure = ALERTING_CODES.has(described.errorCode) ? logger.error : logger.warn;
    logFailure.call(logger, "COACH_STREAM_FAILED", {
      userId: String(user._id),
      conversationId: String(conversation._id),
      market,
      model: coachModel,
      errorCode: described.errorCode,
      status: statusOf(error),
      error: error?.message,
    });

    // Always persist a failure marker so the thread shows the user something
    // went wrong instead of silently truncating.
    await recordAssistantMessage({
      conversationId: conversation._id,
      userId: user._id,
      content: fullText.trim() || described.message,
      status: "error",
      error: `${described.errorCode}: ${error?.message || "unknown"}`,
      model: coachModel,
      latencyMs: Date.now() - started,
      streamed: true,
      contextDigest: digest,
    });

    // Lets the caller tell a disconnect that cost nothing from one that did.
    described.geminiCalled = geminiCalled;
    throw described;
  }
}

module.exports = {
  HISTORY_TURNS,
  MAX_USER_QUESTION_CHARS,
  ensureConversation,
  enforceAndCountQuota,
  loadHistory,
  persistUserMessage,
  streamCompletion,
  isRefundable,
  refundFailedTurn,
  refundTurn,
  supersedeTurn,
  ALERTING_CODES,
  // Exported for testing
  buildGenerationConfig,
  contextForModel,
  describeFailure,
  toLastSentence,
  trimHistoryForModel,
  isNetworkError,
  isRetryableError,
  RETRY_DEADLINE_MS,
  statusOf,
  streamWithRetry,
  supportsThinkingConfig,
};
