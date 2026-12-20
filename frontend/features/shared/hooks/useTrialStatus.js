"use client";

import { useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getTrialStatus } from "@/services/api";
import { invalidatePlanDependentQueries } from "@/utils/queryInvalidation";

// Last tier seen by any mounted useTrialStatus. Shared at module level so the
// many callers of this hook refresh the app once per plan change, not once each.
let lastSeenTier = null;

/**
 * useTrialStatus
 *
 * Single source of truth for the trial countdown banner + paywall decisions.
 *
 * Returns:
 *   { loading, isPremium, planSource, trial, subscription, config, refresh }
 *
 * - `trial` is `null` for legacy users who never had a trial (UI should hide
 *   the banner in that case).
 * - `planSource` is `"admin" | "subscription" | "trial" | "free"`.
 * - The hook polls every 60s while mounted so the countdown stays fresh
 *   without a manual refresh. Polling is paused when the tab is hidden.
 *
 * If `initial` is provided (e.g. from the dashboard response), the hook
 * skips the first network roundtrip and uses it as the seed.
 */
const POLL_MS = 60 * 1000;

export function useTrialStatus({ initial = null } = {}) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["trial", "status"],
    queryFn: getTrialStatus,
    initialData: initial || undefined,
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    retry: false,
    refetchOnReconnect: false,
    // A tab backgrounded at payment time otherwise wouldn't see the upgrade
    // until its next 60s poll tick after regaining focus -- refetch on focus
    // so returning to the tab is enough to pick up a state change made
    // elsewhere (another tab, or this tab's own paywall after checkout).
    refetchOnWindowFocus: true,
    refetchInterval: () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        return false;
      }
      return POLL_MS;
    },
  });

  const state = useMemo(() => {
    const data = query.data || {};
    return {
      loading: query.isLoading,
      // False when the status call failed: `tier` below is then only a default.
      ready: Boolean(query.data),
      isPremium: Boolean(data?.isPremium),
      planSource: data?.planSource || "free",
      trial: data?.trial || null,
      subscription: data?.subscription || null,
      config: data?.config || null,
      // Effective tier (Phase 3): "free" | "starter" | "pro" | "elite".
      tier: data?.tier || "free",
      tierLabel: data?.tierLabel || "Free",
      // The plan the user pays for, without the 7-day Pro taste (plan badges).
      // Null from older servers; features/premium/utils/planLabel.mjs copes.
      paidTier: data?.paidTier || null,
      paidTierLabel: data?.paidTierLabel || null,
      // { tier, limits, features } from config/entitlements.js (server).
      entitlements: data?.entitlements || null,
      // 7-day Pro taste: { active, endsAt, daysLeft } or null.
      proTaste: data?.proTaste || null,
    };
  }, [query.data, query.isLoading]);

  // The plan changed (paid here, in another tab, on the phone, or it lapsed):
  // every plan-gated screen may now be wrong, so refetch them all once.
  const seenTier = query.data?.tier || null;
  useEffect(() => {
    if (!seenTier) return;
    if (lastSeenTier && lastSeenTier !== seenTier) invalidatePlanDependentQueries(queryClient);
    lastSeenTier = seenTier;
  }, [seenTier, queryClient]);

  return { ...state, refresh: query.refetch };
}
