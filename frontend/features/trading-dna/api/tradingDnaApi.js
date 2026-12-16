import apiClient from "@/services/apiClient";
import { API_URL } from "@/config/api";

// apiClient already unwraps the server's { success, data } envelope, so each
// call returns the payload itself (reading `.data` again gave undefined).

const BASE = "/trading-dna";

export const TRADING_DNA_PERIODS = ["30d", "90d", "365d"];
export const TRADING_DNA_MARKETS = ["Forex", "Indian_Market"];

export function normalizePeriod(period) {
  return TRADING_DNA_PERIODS.includes(period) ? period : "90d";
}

export function normalizeMarket(marketType) {
  return TRADING_DNA_MARKETS.includes(marketType) ? marketType : "Forex";
}

/**
 * Fetch the most recent Trading DNA report for this user / market / period.
 * Returns null when no report has been generated yet.
 */
export async function getLatestTradingDna({ marketType, period } = {}, signal) {
  const res = await apiClient.get(BASE, {
    params: {
      marketType: normalizeMarket(marketType),
      period: normalizePeriod(period),
    },
    signal,
  });
  return res;
}

/**
 * Settled trades in each window: { "30d", "90d", "365d", lastTradeDate }.
 * Lets the empty state say "no trades here" instead of offering a build.
 */
export async function getTradingDnaCoverage({ marketType } = {}, signal) {
  return apiClient.get(`${BASE}/coverage`, {
    params: { marketType: normalizeMarket(marketType) },
    signal,
  });
}

/**
 * Elite: the latest 30d / 90d / 365d reports side by side
 * ({ marketType, periods: [{ periodType, reportId, sample, performance, … }] }).
 */
export async function getTradingDnaCompare({ marketType } = {}, signal) {
  return apiClient.get(`${BASE}/compare`, {
    params: { marketType: normalizeMarket(marketType) },
    signal,
  });
}

/**
 * List recent Trading DNA reports across periods for this user / market.
 */
export async function listTradingDnaReports({ marketType, limit = 12 } = {}, signal) {
  const res = await apiClient.get(`${BASE}/list`, {
    params: { marketType: normalizeMarket(marketType), limit },
    signal,
  });
  return res;
}

/**
 * Mint a signed public share token for an existing report. The server
 * returns the token, a ready-to-share URL, and the expiry timestamp.
 */
export async function createTradingDnaShareToken({ reportId, ttlDays } = {}) {
  if (!reportId) throw new Error("reportId is required");
  const res = await apiClient.post(
    `${BASE}/${encodeURIComponent(reportId)}/share-token`,
    ttlDays ? { ttlDays } : {}
  );
  return res;
}

/**
 * Public — fetch a sanitized shared report by token. No auth required.
 * The backend strips raw P&L and the trade-level bundle before returning.
 */
export async function getSharedTradingDna(token, signal) {
  if (!token) throw new Error("token is required");
  // Plain fetch, not apiClient: the viewer may be logged out (or someone
  // else), and an expired link answers 401. Through apiClient that 401 set off
  // a session refresh and could log the viewer out or bounce them to /login
  // instead of showing "this link has expired".
  const res = await fetch(`${API_URL}${BASE}/share/${encodeURIComponent(token)}`, {
    signal,
    credentials: "omit",
    headers: { Accept: "application/json" },
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok || body?.success === false) {
    const err = new Error(
      body?.error?.message || body?.message || `Request failed with status ${res.status}`
    );
    err.status = res.status;
    throw err;
  }
  return body?.success === true && "data" in body ? body.data : body;
}

/**
 * Trigger generation of a Trading DNA report. Server enforces a 24h lockout
 * unless force=true. Returns the generated report.
 */
export async function generateTradingDna({ marketType, period, force = false } = {}) {
  const res = await apiClient.post(
    `${BASE}/generate`,
    {},
    {
      params: {
        marketType: normalizeMarket(marketType),
        period: normalizePeriod(period),
        force: force ? "true" : undefined,
      },
      // Gemini can take 30–90s; bump the per-request timeout above the
      // default 10s in apiClient so axios doesn't abort mid-generation.
      timeout: 120000,
    }
  );
  return res;
}
