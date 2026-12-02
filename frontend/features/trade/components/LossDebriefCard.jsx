"use client";

// AI Loss Debrief card (build-plan job 24) for the Forex and Indian trade
// detail pages. Losing trades only. Pro and up see "Why it happened" / "What
// to do next"; Free and Starter see a blurred sample with "Unlock with Pro"
// (the server never sends them real lines). While the debrief is still being
// made after a save, it checks again a few times.

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Lock, Sparkles } from "lucide-react";
import { getLossDebrief } from "@/services/tradeApi";
import { DetailSection } from "@/features/trade/components/TradeDetailParts";
import { PENDING_MAX_TRIES, PENDING_RETRY_MS, debriefView, isLosingTrade } from "@/features/trade/lib/lossDebrief.mjs";
import { pricingHref } from "@/features/premium/utils/pricingLink.mjs";

function Line({ label, text, blurred = false }) {
  return (
    <div className="ec-detail__block">
      <span className="ec-detail__label">{label}</span>
      <p style={{ margin: "4px 0 0", fontSize: 14, lineHeight: 1.5, color: "var(--ec-text)", filter: blurred ? "blur(5px)" : "none", userSelect: blurred ? "none" : "auto" }}>
        {text}
      </p>
    </div>
  );
}

export default function LossDebriefCard({ tradeId, marketType = "Forex", profit }) {
  const losing = isLosingTrade(profit);
  const query = useQuery({
    queryKey: ["loss-debrief", marketType, tradeId],
    queryFn: () => getLossDebrief(tradeId, marketType),
    enabled: Boolean(tradeId) && losing,
    staleTime: 5 * 60 * 1000,
    retry: false,
    refetchInterval: (q) => (q.state.data?.status === "pending" && q.state.dataUpdateCount < PENDING_MAX_TRIES ? PENDING_RETRY_MS : false),
  });

  if (!losing) return null;
  const view = debriefView(query.data, { loading: query.isLoading, failed: query.isError });
  if (view.kind === "hidden") return null;

  const title = (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <Sparkles size={16} aria-hidden="true" /> AI Loss Debrief
    </span>
  );

  if (view.kind === "loading") {
    return (
      <DetailSection title={title}>
        <p className="ec-detail__empty">Your coach is looking at this loss…</p>
      </DetailSection>
    );
  }
  if (view.kind === "error") {
    return (
      <DetailSection title={title}>
        <p className="ec-detail__empty">
          Couldn&apos;t load the debrief.{" "}
          <button type="button" onClick={() => query.refetch()} style={{ border: 0, background: "none", color: "var(--ec-accent-text)", fontWeight: 700, cursor: "pointer", padding: 0 }}>Try again</button>
        </p>
      </DetailSection>
    );
  }
  if (view.kind === "locked") {
    return (
      <DetailSection title={title}>
        <Line label="Why it happened" text={view.why} blurred />
        <Line label="What to do next" text={view.next} blurred />
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 10, padding: 12, borderRadius: 12, background: "var(--ec-accent-soft)", color: "var(--ec-accent-text)", fontSize: 13, fontWeight: 600 }}>
          <Lock size={16} aria-hidden="true" />
          <span style={{ flex: "1 1 180px" }}>Pro explains every losing trade in 2 lines.</span>
          <Link href={pricingHref("pro", "loss-debrief")} style={{ padding: "8px 14px", borderRadius: 10, background: "var(--ec-accent)", color: "#fff", fontWeight: 800, textDecoration: "none" }}>Unlock with Pro</Link>
        </div>
      </DetailSection>
    );
  }
  return (
    <DetailSection title={title}>
      <Line label="Why it happened" text={view.why} />
      <Line label="What to do next" text={view.next} />
      {view.note && <p className="ec-detail__empty" style={{ marginTop: 8 }}>{view.note}</p>}
    </DetailSection>
  );
}
