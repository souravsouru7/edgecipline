import { API_URL } from "@/config/api";
import { getValidToken, hydrateAuthToken } from "@/utils/auth";
import { silentRefresh } from "@/services/apiClient";
import { readCoachEventStream } from "@/features/coach-chat/lib/coachStreamReader";

// SSE wire format we negotiated with the backend:
//   event: meta     -> { conversationId, userMessageId, quota }
//   event: context  -> { cached, sourceHash, tradeCount, ... }
//   event: delta    -> { text }
//   event: status   -> { state: "reconnecting", attempt }
//   event: done     -> { ok: true }
//   event: error    -> { code, message }
//
// We can't use EventSource because it doesn't support POST + custom headers;
// instead we fetch with the auth header and parse the body as a ReadableStream.

function buildHeaders(token) {
  const headers = { "Content-Type": "application/json", Accept: "text/event-stream" };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function resolveToken() {
  let token = getValidToken();
  if (!token) token = await hydrateAuthToken();
  if (!token) {
    try { token = await silentRefresh(); } catch { /* handled below */ }
  }
  return token;
}

export async function streamCoachMessage({
  conversationId,
  content,
  retryOfUserMessageId,
  signal,
  onMeta,
  onContext,
  onDelta,
  onStatus,
  onDone,
  onError,
}) {
  if (!conversationId) throw new Error("conversationId is required");
  const token = await resolveToken();

  const response = await fetch(`${API_URL}/coach/conversations/${conversationId}/messages`, {
    method: "POST",
    headers: buildHeaders(token),
    credentials: "include",
    body: JSON.stringify({
      content,
      stream: true,
      ...(retryOfUserMessageId ? { retryOfUserMessageId } : {}),
    }),
    signal,
  });

  // Quota-exhausted and validation errors short-circuit to a JSON body.
  if (response.status === 402) {
    const body = await response.json().catch(() => ({}));
    const err = new Error(body?.error?.message || "Coach quota exhausted");
    err.code = body?.error?.code || "COACH_QUOTA_EXHAUSTED";
    err.details = body?.error?.details || null;
    // The next tier with a bigger allowance (server, additive), for the
    // upgrade banner.
    err.upgrade = body?.error?.upgrade || null;
    err.quotaExhausted = true;
    onError?.(err);
    throw err;
  }
  if (!response.ok || !response.body) {
    const body = await response.text().catch(() => "");
    const err = new Error(
      response.status >= 500
        ? "Coach is unavailable right now. We're on it."
        : "Coach couldn't process that question. Try rephrasing it."
    );
    err.code = response.status >= 500 ? "COACH_UNAVAILABLE" : "COACH_BAD_REQUEST";
    err.retryable = response.status >= 500;
    err.status = response.status;
    err.body = body;
    onError?.(err);
    throw err;
  }

  await readCoachEventStream({
    reader: response.body.getReader(),
    signal,
    onMeta,
    onContext,
    onDelta,
    onStatus,
    onDone,
    onError,
  });
}
