"use client";

// One source of truth for "are we online?".
//
// The phone's own signal (@capacitor/network on Android, browser events on the
// web) is only a hint. On Android the plugin says "not connected" whenever the
// system hasn't *validated* the connection — Private DNS, a VPN, some carrier
// setups — even while WhatsApp and Chrome work fine. Trusting it blindly froze
// the app in "offline" with every request blocked and no way back.
//
// So: an "offline" hint is checked with a real request to our server before we
// believe it. "Online" hints and any answered request are trusted at once.
// While we think we're offline we keep checking, and again on app resume.
// React Query's onlineManager follows the same verdict.

import { onlineManager } from "@tanstack/react-query";

let online = true;
const listeners = new Set();
let wired = false;

// Returns true if our server answered (any status). Set by apiClient so this
// file stays free of config imports. No probe → we fall back to the hint.
let probe = null;
let checking = null;
let retryTimer = null;
const RETRY_MS = 15000;

function setOnline(next) {
  const value = Boolean(next);
  if (value) stopRetry();
  if (value === online) return;
  online = value;
  onlineManager.setOnline(value);
  for (const listener of listeners) listener(value);
}

function stopRetry() {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}

function scheduleRetry() {
  if (retryTimer || typeof window === "undefined") return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void checkConnection();
  }, RETRY_MS);
}

export function isOnline() {
  return online;
}

export function subscribeNetworkStatus(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setReachabilityProbe(fn) {
  probe = typeof fn === "function" ? fn : null;
}

// A request got an answer from the server: we're online, whatever the phone says.
export function reportServerReached() {
  setOnline(true);
}

// A request got no answer at all (not a timeout). Check before going offline.
export function reportServerUnreachable() {
  void checkConnection();
}

// Ask the server once. Concurrent callers share the same check.
export function checkConnection() {
  if (!probe) return Promise.resolve(online);
  if (checking) return checking;
  checking = (async () => {
    let reached = false;
    try {
      reached = Boolean(await probe());
    } catch {
      reached = false;
    }
    setOnline(reached);
    if (!reached) scheduleRetry();
    return reached;
  })().finally(() => {
    checking = null;
  });
  return checking;
}

// The phone says we're offline: verify instead of trusting it.
function onOfflineHint() {
  if (!probe) {
    setOnline(false);
    return;
  }
  void checkConnection();
}

function onOnlineHint() {
  setOnline(true);
}

// Idempotent; called once from Providers on the client.
export async function initNetworkStatus() {
  if (wired || typeof window === "undefined") return;
  wired = true;

  window.addEventListener("online", onOnlineHint);
  window.addEventListener("offline", onOfflineHint);
  if (typeof navigator !== "undefined" && navigator.onLine === false) onOfflineHint();

  const isNative = Boolean(window.Capacitor?.isNativePlatform?.());
  if (!isNative) return;

  try {
    const { Network } = await import("@capacitor/network");
    const status = await Network.getStatus();
    if (!status.connected) onOfflineHint();
    await Network.addListener("networkStatusChange", (s) => (s.connected ? onOnlineHint() : onOfflineHint()));
  } catch {
    // Plugin missing (web bundle) — browser events remain the signal.
  }

  // Back from the background while we thought we were offline: check again.
  try {
    const { App } = await import("@capacitor/app");
    await App.addListener("appStateChange", ({ isActive }) => {
      if (isActive && !online) void checkConnection();
    });
  } catch {
    // No app plugin — the retry timer still runs.
  }
}

export const OFFLINE_ERROR_CODE = "OFFLINE";

export function createOfflineError() {
  const err = new Error("You're offline. Showing the last saved data.");
  err.code = OFFLINE_ERROR_CODE;
  err.isOffline = true;
  err.status = 0;
  return err;
}

export function isOfflineError(error) {
  return Boolean(error?.isOffline || error?.code === OFFLINE_ERROR_CODE);
}
