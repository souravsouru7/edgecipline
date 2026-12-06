// Feature access from the server's entitlement payload. Pure, for `node --test`.
// `entitlements` is useTrialStatus().entitlements:
//   { tier, features, limits, levels, requiredTiers }
// levels / requiredTiers come from the server (config/entitlements.js) so the
// app never keeps its own copy of the matrix.

export const TIER_LABELS = Object.freeze({ free: "Free", starter: "Starter", pro: "Pro", elite: "Elite" });

const BOOLEAN_LEVELS = [false, true];

// Can this user use `feature` at `level`? Without `level`, any non-false level
// counts (boolean features: true; level features: anything).
export function hasFeature(entitlements, feature, level) {
  const actual = entitlements?.features?.[feature];
  if (actual === undefined) return false;
  if (level === undefined) return actual !== false && actual !== null;
  const levels = entitlements?.levels?.[feature] || BOOLEAN_LEVELS;
  const have = levels.indexOf(actual);
  const need = levels.indexOf(level);
  if (need === -1) return false;
  return have >= need;
}

// The lowest tier that unlocks `feature` at `level` (default: its top-most
// "on" level for booleans, the next level up for level features).
export function requiredTierFor(entitlements, feature, level) {
  const byLevel = entitlements?.requiredTiers?.[feature];
  if (!byLevel) return null;
  const key = level === undefined ? "true" : String(level);
  return byLevel[key] || null;
}

// Everything a lock needs: { allowed, requiredTier, requiredTierLabel }.
export function featureAccess(entitlements, feature, level) {
  const allowed = hasFeature(entitlements, feature, level);
  const requiredTier = allowed ? null : requiredTierFor(entitlements, feature, level);
  return {
    allowed,
    requiredTier,
    requiredTierLabel: requiredTier ? TIER_LABELS[requiredTier] || null : null,
  };
}

// The server's 403 TIER_REQUIRED (ApiError details) → { requiredTier, label }
// or null when the error is something else.
export function tierRequiredFromError(error) {
  const data = error?.response?.data || error?.data || error;
  const code = data?.errorCode || data?.code || data?.error?.code;
  const details = data?.details || data?.error?.details || data;
  if (code !== "TIER_REQUIRED" && !details?.requiredTier) return null;
  const requiredTier = details?.requiredTier || null;
  return requiredTier ? { requiredTier, label: TIER_LABELS[requiredTier] || requiredTier } : null;
}
