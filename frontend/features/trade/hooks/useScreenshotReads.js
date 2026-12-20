"use client";

import { useQuery } from "@tanstack/react-query";
import { getUploadQuota } from "@/services/uploadApi";
import { MARKETS } from "@/context/MarketContext";
import { readsFromQuota, screenshotReadsLabel } from "@/features/trade/lib/screenshotReads.mjs";

// Screenshot reads left: Free per market (for life), paid plans per day /
// month. null in demo mode or when the call fails — the server still
// enforces the limit, the counter is only a heads-up.
export const SCREENSHOT_READS_KEY = "upload-quota";

export const screenshotReadsQueryKey = (marketType) => [
  SCREENSHOT_READS_KEY,
  marketType === MARKETS.INDIAN_MARKET ? MARKETS.INDIAN_MARKET : MARKETS.FOREX,
];

export function useScreenshotReads(marketType, { enabled = true } = {}) {
  const query = useQuery({
    queryKey: screenshotReadsQueryKey(marketType),
    queryFn: async () => readsFromQuota((await getUploadQuota(marketType))?.quota),
    enabled,
    staleTime: 30 * 1000,
    retry: false,
    refetchOnWindowFocus: true,
  });
  return { reads: query.data || null, loading: query.isLoading };
}

export { screenshotReadsLabel };
