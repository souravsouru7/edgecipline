"use client";

import { useQuery } from "@tanstack/react-query";
import { getUploadQuota } from "@/services/uploadApi";
import { MARKETS } from "@/context/MarketContext";

// Free screenshot reads left in ONE market (2 per market, for life).
// null for paid plans, in demo mode, or when the call fails — the server
// still enforces the limit, the counter is only a heads-up.
export const SCREENSHOT_READS_KEY = "upload-quota";

export const screenshotReadsQueryKey = (marketType) => [
  SCREENSHOT_READS_KEY,
  marketType === MARKETS.INDIAN_MARKET ? MARKETS.INDIAN_MARKET : MARKETS.FOREX,
];

export function useScreenshotReads(marketType, { enabled = true } = {}) {
  const query = useQuery({
    queryKey: screenshotReadsQueryKey(marketType),
    queryFn: async () => {
      const res = await getUploadQuota(marketType);
      const free = res?.quota?.free;
      if (!free || !Number.isFinite(Number(free.limit))) return null;
      return {
        market: free.market,
        limit: Number(free.limit),
        used: Number(free.used) || 0,
        remaining: Math.max(0, Number(free.remaining) || 0),
      };
    },
    enabled,
    staleTime: 30 * 1000,
    retry: false,
    refetchOnWindowFocus: true,
  });
  return { reads: query.data || null, loading: query.isLoading };
}

// "1 of 2 free screenshot reads left · Forex". null = show nothing.
export function screenshotReadsLabel(reads, marketName) {
  if (!reads) return null;
  const where = marketName ? ` · ${marketName}` : "";
  if (reads.remaining <= 0) return `No free screenshot reads left${where}`;
  return `${reads.remaining} of ${reads.limit} free screenshot ${reads.limit === 1 ? "read" : "reads"} left${where}`;
}
