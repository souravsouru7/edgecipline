"use client";

// AI Pre-market Plan card (build-plan job 25) — above "Today's plan" on the
// Forex and Indian dashboards. Pro and up see today's headline (numbers from
// code) and three short AI plan lines. Free and Starter never get a plan from
// the server; their lock blurs a warning built from their own top leak.

import { useQuery } from "@tanstack/react-query";
import { Sunrise } from "lucide-react";
import { Card, CardHeader, FeatureGuide, Placeholder, PlanBadge } from "@/features/shared/components/ui";
import { getPremarketPlan } from "@/services/reportsApi";
import { premarketView } from "@/features/dashboard/utils/premarketPlan.mjs";
import LockedFeature from "@/features/premium/components/LockedFeature";
import { premarketInsight } from "@/features/premium/utils/lockedInsights.mjs";

function Body({ headline, bullets, blurred = false }) {
  const blur = blurred ? { filter: "blur(5px)", userSelect: "none" } : null;
  return (
    <div style={blur || undefined} aria-hidden={blurred || undefined}>
      <p style={{ margin: 0, fontSize: 15, fontWeight: 800, lineHeight: 1.4, color: "var(--ec-text)" }}>{headline}</p>
      {bullets.length > 0 && (
        <ul style={{ margin: "10px 0 0", paddingLeft: 18, listStyle: "disc", display: "grid", gap: 6, fontSize: 14, lineHeight: 1.45, color: "var(--ec-text-2)" }}>
          {bullets.map((b) => <li key={b}>{b}</li>)}
        </ul>
      )}
    </div>
  );
}

export default function PremarketPlanCard({ market, enabled = true, topLeaks, currency = "$" }) {
  const query = useQuery({
    queryKey: ["premarket-plan", market],
    queryFn: () => getPremarketPlan(market),
    enabled,
    staleTime: 30 * 60 * 1000,
    retry: false,
  });
  const view = premarketView(query.data, { loading: query.isLoading && enabled, failed: query.isError });
  if (view.kind === "hidden") return null;
  const locked = view.kind === "locked" ? premarketInsight(topLeaks, currency) : null;

  const title = (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <Sunrise size={17} aria-hidden="true" /> Pre-market plan
      <PlanBadge feature="premarketPlan" />
      <FeatureGuide id="premarketPlan" />
    </span>
  );

  return (
    <Card className="ec-premarket" style={{ marginBottom: 16 }}>
      <CardHeader title={title} subtitle={view.kind === "ready" ? "From your own last 60 days" : undefined} />
      {view.kind === "loading" && (
        <div style={{ display: "grid", gap: 8 }}><Placeholder height={22} /><Placeholder height={44} /></div>
      )}
      {view.kind === "ready" && <Body headline={view.headline} bullets={view.bullets} />}
      {view.kind === "info" && <p style={{ margin: 0, fontSize: 14, color: "var(--ec-text-2)" }}>{view.text}</p>}
      {view.kind === "locked" && (
        <LockedFeature
          tierLabel="Pro"
          from="premarket-plan"
          title="Your plan for today"
          text="Pro builds your plan every morning from your own losses."
        >
          {locked && <Body headline={locked.headline} bullets={locked.bullets} />}
        </LockedFeature>
      )}
    </Card>
  );
}
