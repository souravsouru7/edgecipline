import apiClient from "./apiClient";
import { IDEMPOTENCY_HEADER } from "@/utils/idempotency";
import { publishUpgradePrompt } from "@/features/premium/upgradePromptBus";
import { publishTiltGuard } from "@/features/premium/tiltGuardBus";

// A save may come back with an upgrade prompt (revenge trade / big loss, Free
// and Starter). Hand it to the app-wide host; the caller gets the response
// unchanged.
const withUpgradePrompt = (res) => {
  if (res?.upgradePrompt) publishUpgradePrompt(res.upgradePrompt);
  // Tilt Guard (Pro and up): "2 losses in a row ... Take a break."
  if (res?.tiltGuard) publishTiltGuard(res.tiltGuard);
  return res;
};

// Helper to get URL path prefix based on market
const getMarketPath = (marketType) => {
  if (marketType === 'Indian_Market') {
    return `/indian`;
  }
  return ``;
};

// Attaches the dedupe header when the caller supplies a key. Optional on
// purpose: the server treats a keyless request exactly as before, so no call
// site breaks, but any path that can be submitted twice should pass one. See
// utils/idempotency.js for the one-key-per-submission contract.
const idempotent = (idempotencyKey) =>
  idempotencyKey ? { headers: { [IDEMPOTENCY_HEADER]: idempotencyKey } } : undefined;

export const createTrade = async (tradeData, marketType = 'Forex', { idempotencyKey } = {}) => {
  const path = getMarketPath(marketType);
  // apiClient handles the 'Authorization' header and response data returning!
  return withUpgradePrompt(await apiClient.post(`${path}/trades`, tradeData, idempotent(idempotencyKey)));
};

export const createTradesBatch = async (
  { trades, ocrJobId } = {},
  marketType = 'Forex',
  { idempotencyKey } = {}
) => {
  const path = getMarketPath(marketType);
  return withUpgradePrompt(await apiClient.post(
    `${path}/trades/batch`,
    { trades, ocrJobId },
    idempotent(idempotencyKey)
  ));
};

// Screenshot review (Indian market): which rows are already in the journal.
// → { duplicates: [{ index, tradeId }] }. Only warns; never blocks a save.
export const findIndianJournalDuplicates = async (trades) => {
  return await apiClient.post(`/indian/trades/duplicates`, { trades }, { skipRateLimitRetry: true });
};

// Remaining free-tier allowance for this market. Lets the form warn before a
// user fills it in, rather than rejecting them on submit.
export const getTradeQuota = async (marketType = 'Forex') => {
  const path = getMarketPath(marketType);
  return await apiClient.get(`${path}/trades/quota`);
};

export const getTrades = async (marketType = 'Forex', options = {}) => {
  const path = getMarketPath(marketType);
  const params = new URLSearchParams();
  if (options.period) params.set("period", options.period);
  const qs = params.toString();
  return await apiClient.get(`${path}/trades${qs ? `?${qs}` : ""}`, options.signal ? { signal: options.signal } : undefined);
};

// One page of the trade list, normalised to { items, pagination } for both
// markets so screens can append pages instead of asking for everything.
//
//   Forex  — offset paging: GET /trades?page=N&limit=50 → envelope with
//            { data, pagination: { page, total, hasNextPage } }
//   Indian — cursor paging: GET /indian/trades?cursor=&cursorId=&limit=50 →
//            { trades, nextCursor, nextCursorId, hasMore }
//
// `pagination.next` is an opaque token to pass back as `after` for the next
// page (page number for Forex, cursor pair for Indian).
export const getTradesPage = async (
  marketType = 'Forex',
  { period, after = null, limit = 50, direction = null, search = "", signal, forExport = false } = {}
) => {
  const path = getMarketPath(marketType);
  const params = new URLSearchParams();
  if (period) params.set("period", period);
  params.set("limit", String(limit));
  // Direction and symbol search are resolved in the database. Filtering in the
  // browser only ever saw the pages already scrolled in, so a search for an
  // old pair came back empty until the user scrolled to it.
  if (direction && direction !== "ALL") params.set("direction", direction);
  if (search) params.set("q", search);
  // Full trade fields for the CSV export instead of the slim journal row.
  if (forExport) params.set("export", "1");
  const opts = signal ? { signal } : {};

  if (marketType === 'Indian_Market') {
    // An (empty) cursor param opts into the cursor response shape on page 1.
    params.set("cursor", after?.cursor || "");
    if (after?.cursorId) params.set("cursorId", after.cursorId);
    const res = await apiClient.get(`${path}/trades?${params.toString()}`, opts);
    const items = Array.isArray(res) ? res : (Array.isArray(res?.trades) ? res.trades : []);
    const hasNextPage = Boolean(res?.hasMore && res?.nextCursor && res?.nextCursorId);
    return {
      items,
      pagination: {
        hasNextPage,
        next: hasNextPage ? { cursor: res.nextCursor, cursorId: String(res.nextCursorId) } : null,
        total: null,
      },
      // { EQUITY, OPTION } totals over the whole period; first page only.
      summary: res?.summary || null,
    };
  }

  // Forex now uses the same keyset cursor as the Indian list. Sending the
  // (possibly empty) cursor is what opts into it; `page` stays supported
  // server-side for clients that predate this.
  params.set("cursor", after?.cursor || "");
  const envelope = await apiClient.get(`${path}/trades?${params.toString()}`, { rawEnvelope: true, ...opts });
  // Tolerate a bare array (older responses).
  if (Array.isArray(envelope)) return { items: envelope, pagination: { hasNextPage: false, next: null, total: envelope.length } };
  const items = Array.isArray(envelope?.data) ? envelope.data : [];
  const p = envelope?.pagination || {};
  return {
    items,
    pagination: {
      hasNextPage: Boolean(p.hasNextPage),
      next: p.hasNextPage && p.nextCursor ? { cursor: p.nextCursor } : null,
      total: Number.isFinite(p.total) ? p.total : null,
    },
    // Totals over the whole filtered list, not just this page. Absent from
    // servers that predate it; callers fall back to summing loaded rows.
    summary: envelope?.summary || null,
  };
};

export const getTrade = async (id, marketType = 'Forex') => {
  const path = getMarketPath(marketType);
  return await apiClient.get(`${path}/trades/${id}`);
};

// AI Loss Debrief (Pro and up): two lines on a losing trade. May make one AI
// call on the server the first time, so it gets a longer timeout.
export const getLossDebrief = async (id, marketType = 'Forex') => {
  const path = getMarketPath(marketType);
  return await apiClient.get(`${path}/trades/${id}/debrief`, { timeout: 35000 });
};

export const getTradeStatus = async (id) => {
  return await apiClient.get(`/trade/status/${id}`);
};

export const deleteTrade = async (id, marketType = 'Forex') => {
  const path = getMarketPath(marketType);
  return await apiClient.delete(`${path}/trades/${id}`);
};

export const restoreTrade = async (id, marketType = 'Forex') => {
  const path = getMarketPath(marketType);
  return await apiClient.post(`${path}/trades/${id}/restore`);
};

export const updateTrade = async (id, tradeData, marketType = 'Forex') => {
  const path = getMarketPath(marketType);
  return await apiClient.put(`${path}/trades/${id}`, tradeData);
};
