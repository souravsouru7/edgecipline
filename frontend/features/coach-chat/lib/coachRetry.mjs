// Decisions about a failed coach answer, kept pure so they can be tested.

// One quiet automatic retry after this long, before showing an error.
export const AUTO_RETRY_DELAY_MS = 3000;

// Our own failures: worth retrying, and the question is refunded.
export const RETRYABLE_CODES = Object.freeze([
  "COACH_UNAVAILABLE",
  "COACH_BUSY",
  "COACH_STREAM_ERROR",
  "COACH_EMPTY_RESPONSE",
  "COACH_NETWORK",
]);

// Never retried: a retry would fail the same way, or the user chose to stop.
const NEVER_RETRY = new Set(["COACH_QUOTA_EXHAUSTED", "COACH_DAILY_LIMIT", "COACH_MONTHLY_LIMIT", "COACH_BLOCKED", "COACH_BAD_REQUEST", "COACH_OFFLINE"]);

export const OFFLINE_MESSAGE = "You're offline. Your question is saved — send it when you're back.";
export const NETWORK_MESSAGE = "Couldn't reach the coach just now. Your question wasn't counted — try again.";

export function isOffline(nav = globalThis.navigator) {
  return Boolean(nav) && nav.onLine === false;
}

export function isAbort(err, signal) {
  return Boolean(signal?.aborted) || err?.name === "AbortError";
}

// The browser's own request failed (wifi off, server down, CORS): there is no
// server error code, just a TypeError from fetch. Give it one so the bubble
// can show a calm message and a retry button.
export function normaliseClientError(err) {
  if (err?.code) return err;
  const out = new Error(NETWORK_MESSAGE);
  out.code = "COACH_NETWORK";
  out.retryable = true;
  out.cause = err;
  return out;
}

export function shouldAutoRetry(err, { isAutoRetry = false, aborted = false, offline = false } = {}) {
  if (isAutoRetry || aborted || offline || !err) return false;
  const code = String(err.code || "");
  if (NEVER_RETRY.has(code)) return false;
  return Boolean(err.retryable) && RETRYABLE_CODES.includes(code);
}
