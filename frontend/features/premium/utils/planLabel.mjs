// The plan name shown next to the user (phone menu, sidebar, You page).
// Pure, for `node --test`.
//
// `status` is useTrialStatus(). Its `tier` is the EFFECTIVE tier, which the
// 7-day Pro taste lifts from Starter to Pro. A badge must name the plan the
// user pays for, so it reads `paidTier` and only falls back to `tier`.
//
// Returns { label, note } or null while the status is still loading (so a
// paying user never sees "Free" flash first).

import { TIER_LABELS } from "./entitlement.mjs";

export function planLabel(status, profile) {
  if (!status || status.loading) return null;
  // The status call failed: its tier is only a "free" default, so go by the profile.
  if (status.ready === false) return { label: profile?.isPremium ? "Paid plan" : "Free", note: null };

  const taste = status.proTaste?.active ? status.proTaste : null;
  // Older servers don't send paidTier. The taste only ever lifts Starter.
  const paidTier = status.paidTier || (taste ? "starter" : status.tier);

  let label;
  if (status.planSource === "trial") {
    label = `${TIER_LABELS[paidTier] || "Pro"} trial`;
  } else {
    label = TIER_LABELS[paidTier] || (status.isPremium || profile?.isPremium ? "Paid plan" : "Free");
  }

  let note = null;
  if (taste) {
    const days = Math.max(1, Number(taste.daysLeft) || 1);
    note = `Pro free · ${days} day${days === 1 ? "" : "s"} left`;
  }

  return { label, note };
}
