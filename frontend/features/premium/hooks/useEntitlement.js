"use client";

import { useMemo } from "react";
import { useTrialStatus } from "@/features/shared/hooks/useTrialStatus";
import { featureAccess } from "@/features/premium/utils/entitlement.mjs";

/**
 * useEntitlement(feature, level?) → { allowed, requiredTier, requiredTierLabel, loading }
 *
 * Reads the server's entitlement payload (useTrialStatus). While it is still
 * loading, `allowed` is false and `loading` is true — callers should render a
 * placeholder, not a lock, so paying users never see a lock flash.
 */
export function useEntitlement(feature, level) {
  const { entitlements, loading } = useTrialStatus();
  return useMemo(
    () => ({ ...featureAccess(entitlements, feature, level), loading: loading && !entitlements }),
    [entitlements, feature, level, loading],
  );
}
