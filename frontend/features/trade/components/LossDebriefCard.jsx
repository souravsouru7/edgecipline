"use client";

// AI Loss Debrief card (build-plan job 24) for the Forex and Indian trade
// detail pages. Losing trades only. Pro and up see "Why it happened" / "What
// to do next"; Free and Starter see their real loss in the lock's title
// (the server never sends them the lines, so nothing is shown blurred). While the debrief is still being
// made after a save, it checks again a few times.

import { useQuery } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { getLossDebrief } from "@/services/tradeApi";
import { DetailSection } from "@/features/trade/components/TradeDetailParts";
import { PENDING_MAX_TRIES, PENDING_RETRY_MS, debriefView, isLosingTrade } from "@/features/trade/lib/lossDebrief.mjs";
import LockedFeature from "@/features/premium/components/LockedFeature";
import { FeatureGuide, PlanBadge } from "@/features/shared/components/ui";
import { lossDebriefTitle } from "@/features/premium/utils/lockedInsights.mjs";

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
      <PlanBadge feature="lossDebrief" />
      <FeatureGuide id="lossDebrief" />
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
        <LockedFeature
          tierLabel="Pro"
          from="loss-debrief"
          title={lossDebriefTitle(profit, marketType === "Indian_Market" ? "₹" : "$")}
          text="Pro explains every losing trade in two lines: why, and what to do next."
        />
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
