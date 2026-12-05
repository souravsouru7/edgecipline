"use client";

// Small "Starter" / "Pro" / "Elite" label next to a paid feature's title, so a
// trader can see which plan gave them (or would give them) the feature. The
// plan comes from the server (entitlements.requiredTiers, built from
// config/entitlements.js); this file keeps no list of its own.
//
//   <PlanBadge feature="premarketPlan" />            // level true
//   <PlanBadge feature="tradingDna" level="full" />
//
// Nothing renders while loading, for features every plan has, or if the
// server didn't say.

import "./planBadge.css";
import Badge from "./Badge";
import { useTrialStatus } from "@/features/shared/hooks/useTrialStatus";

const LABELS = Object.freeze({ starter: "Starter", pro: "Pro", elite: "Elite" });

export function planLabelFor(entitlements, feature, level = true) {
  const tier = entitlements?.requiredTiers?.[feature]?.[String(level)];
  return LABELS[tier] || null;
}

export default function PlanBadge({ feature, level = true, className }) {
  const { entitlements } = useTrialStatus();
  const label = planLabelFor(entitlements, feature, level);
  if (!label) return null;
  return (
    <Badge className={["ec-plan-badge", className].filter(Boolean).join(" ")} aria-label={`Part of ${label}`} title={`Part of ${label}`}>
      {label}
    </Badge>
  );
}
