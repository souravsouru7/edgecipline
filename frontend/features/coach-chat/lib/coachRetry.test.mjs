import { test } from "node:test";
import assert from "node:assert/strict";
import { isOffline, isAbort, normaliseClientError, shouldAutoRetry, NETWORK_MESSAGE } from "./coachRetry.mjs";

const err = (code, retryable = true) => Object.assign(new Error("x"), { code, retryable });

test("auto-retries our own failures once", () => {
  for (const code of ["COACH_BUSY", "COACH_STREAM_ERROR", "COACH_EMPTY_RESPONSE", "COACH_NETWORK", "COACH_UNAVAILABLE"]) {
    assert.equal(shouldAutoRetry(err(code)), true, code);
  }
});

test("never auto-retries twice, after Stop, or when offline", () => {
  assert.equal(shouldAutoRetry(err("COACH_BUSY"), { isAutoRetry: true }), false);
  assert.equal(shouldAutoRetry(err("COACH_BUSY"), { aborted: true }), false);
  assert.equal(shouldAutoRetry(err("COACH_BUSY"), { offline: true }), false);
});

test("never auto-retries limits, blocked or bad questions", () => {
  for (const code of ["COACH_QUOTA_EXHAUSTED", "COACH_DAILY_LIMIT", "COACH_MONTHLY_LIMIT", "COACH_BLOCKED", "COACH_BAD_REQUEST"]) {
    assert.equal(shouldAutoRetry(err(code, true)), false, code);
  }
  assert.equal(shouldAutoRetry(err("COACH_BUSY", false)), false);
  assert.equal(shouldAutoRetry(null), false);
});

test("a bare fetch failure becomes a calm, retryable network error", () => {
  const out = normaliseClientError(new TypeError("Failed to fetch"));
  assert.equal(out.code, "COACH_NETWORK");
  assert.equal(out.retryable, true);
  assert.equal(out.message, NETWORK_MESSAGE);
  const server = err("COACH_BLOCKED", false);
  assert.equal(normaliseClientError(server), server);
});

test("offline and abort checks", () => {
  assert.equal(isOffline({ onLine: false }), true);
  assert.equal(isOffline({ onLine: true }), false);
  assert.equal(isOffline(undefined), false);
  assert.equal(isAbort({ name: "AbortError" }), true);
  assert.equal(isAbort(new Error("x"), { aborted: true }), true);
  assert.equal(isAbort(new Error("x")), false);
});
