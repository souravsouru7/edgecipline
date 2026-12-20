import apiClient from "./apiClient";

// GET /search/trades — the signed-in trader's own trades in one market.
// → { items: [{ id, market, symbol, side, date, profit, setup, matchedOn }], hasMore }
export const searchTrades = ({ q, market = "Forex", limit = 5 }, signal) => {
  const params = new URLSearchParams({ q, market, limit: String(limit) });
  return apiClient.get(`/search/trades?${params}`, signal ? { signal } : undefined);
};
