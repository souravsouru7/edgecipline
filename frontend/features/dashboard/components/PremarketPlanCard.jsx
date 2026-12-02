"use client";

// AI Pre-market Plan card (build-plan job 25) — above "Today's plan" on the
// Forex and Indian dashboards. Pro and up see today's headline (numbers from
// code) and three short AI plan lines; Free and Starter see a blurred sample
// with "Unlock with Pro" (the server never sends them a real plan).

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Lock, Sunrise } from "lucide-react";
import { Card, CardHeader, Placeholder } from "@/features/shared/components/ui";
import { getPremarketPlan } from "@/services/reportsApi";
import { premarketView } from "@/features/dashboard/utils/premarketPlan.mjs";
import { pricingHref } from "@/features/premium/utils/pricingLink.mjs";

function Body({ headline, bullets, blurred = false }) {
  const blur = blurred ? { filter: "blur(5px)", userSelect: "none" } : null;
  return (
    <div style={blur || undefined} aria-hidden={blurred || undefined}>
      <p style={{ margin: 0, fontSize: 15, fontWeight: 800, lineHeight: 1.4, color: "var(--ec-text)" }}>{headline}</p>
      {bullets.length > 0 && (
        <ul style={{ margin: "10px 0 0", paddingLeft: 18, display: "grid", gap: 6, fontSize: 14, lineHeight: 1.45, color: "var(--ec-text-2)" }}>
          {bullets.map((b) => <li key={b}>{b}</li>)}
        </ul>
      )}
    </div>
  );
}

export default function PremarketPlanCard({ market, enabled = true }) {
  const query = useQuery({
    queryKey: ["premarket-plan", market],
    queryFn: () => getPremarketPlan(market),
    enabled,
    staleTime: 30 * 60 * 1000,
    retry: false,
  });
  const view = premarketView(query.data, { loading: query.isLoading && enabled, failed: query.isError });
  if (view.kind === "hidden") return null;

  const title = (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <Sunrise size={17} aria-hidden="true" /> Pre-market plan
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
        <>
          <Body headline={view.headline} bullets={view.bullets} blurred />
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 12, padding: 12, borderRadius: 12, background: "var(--ec-accent-soft)", color: "var(--ec-accent-text)", fontSize: 13, fontWeight: 600 }}>
            <Lock size={16} aria-hidden="true" />
            <span style={{ flex: "1 1 180px" }}>Pro builds your plan every morning from your own losses.</span>
            <Link href={pricingHref("pro", "premarket-plan")} style={{ padding: "8px 14px", borderRadius: 10, background: "var(--ec-accent)", color: "#fff", fontWeight: 800, textDecoration: "none" }}>Unlock with Pro</Link>
          </div>
        </>
      )}
    </Card>
  );
}
