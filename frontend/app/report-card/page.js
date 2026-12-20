"use client";

// Monthly Report Card (Strategy PDF Section 3, Starter and up; Section 5
// "share cards → free marketing on Instagram"). Shows the month's card for the
// current market and shares it as a PNG: Web Share / download on the web, the
// system share sheet in the Android and iOS apps.

import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Download, Share2 } from "lucide-react";
import { useRequireAuth } from "@/features/auth/hooks/useRequireAuth";
import PageHeader from "@/features/shared/components/PageHeader";
import { FeatureGuide, FeatureHint, Placeholder as Skeleton, PlanBadge } from "@/features/shared/components/ui";
import { useTrialStatus } from "@/features/shared/hooks/useTrialStatus";
import { useMarket, MARKETS } from "@/context/MarketContext";
import { getReportCard } from "@/services/reportsApi";
import ReportCardImage from "@/features/report-card/ReportCardImage";
import { monthOptions, previousMonth, reportCardFilename } from "@/features/report-card/reportCardView.mjs";
import { downloadDataUrl, renderNodePng, shareImage } from "@/features/shared/utils/shareImage";
import { hasFeature } from "@/features/premium/utils/entitlement.mjs";
import LockedFeature from "@/features/premium/components/LockedFeature";

// The card is drawn at 1080×1350 for a sharp export and scaled down on screen.
const PREVIEW_WIDTH = 360;
const SCALE = PREVIEW_WIDTH / 1080;

// A sample card behind the blur for Free users (no request is made for them).
const SAMPLE = {
  month: "2026-11", monthLabel: "November 2026", inProgress: false, currency: "₹",
  trades: 24, winRate: 46, mindScore: 71, mindScoreChange: 8, disciplinePct: 63,
  emotionsCost: 8400, headline: "Emotions cost you ₹8,400",
  topEmotion: { tag: "Revenge", cost: 5000, trades: 3 }, insufficient: false,
};

function ScaledCard({ card, cardRef, blurred = false }) {
  return (
    <div style={{ width: PREVIEW_WIDTH, height: 1350 * SCALE, overflow: "hidden", borderRadius: 18, boxShadow: "0 18px 50px -18px rgba(15,25,35,0.5)", filter: blurred ? "blur(6px)" : "none", margin: "0 auto" }}>
      <div style={{ transform: `scale(${SCALE})`, transformOrigin: "top left" }}>
        <ReportCardImage ref={cardRef} card={card} />
      </div>
    </div>
  );
}

export default function ReportCardPage() {
  const { ready } = useRequireAuth();
  const trialStatus = useTrialStatus();
  const { currentMarket } = useMarket();
  const marketType = currentMarket === MARKETS.INDIAN_MARKET ? "Indian_Market" : "Forex";
  const [month, setMonth] = useState(() => previousMonth());
  const [status, setStatus] = useState({ kind: null, message: "" });
  const [busy, setBusy] = useState(null);
  const cardRef = useRef(null);

  // Locked by the server's entitlement (monthlyReportCard), not by tier name.
  // An older server without the features map falls back to "Free is locked".
  const reportCardFeature = trialStatus.entitlements?.features?.monthlyReportCard;
  const locked = !trialStatus.loading && (
    reportCardFeature === undefined ? trialStatus.tier === "free" : !hasFeature(trialStatus.entitlements, "monthlyReportCard")
  );

  const query = useQuery({
    queryKey: ["reports", "report-card", marketType, month],
    queryFn: () => getReportCard({ month, marketType }),
    enabled: ready && !trialStatus.loading && !locked,
    staleTime: 60 * 1000,
    retry: false,
  });
  const card = query.data || null;
  const tierError = query.error && (query.error.status === 403 || query.error?.data?.errorCode === "TIER_REQUIRED");

  const run = useCallback(async (kind) => {
    if (!cardRef.current || !card) return;
    setBusy(kind);
    setStatus({ kind: "info", message: "Making the image…" });
    try {
      const dataUrl = await renderNodePng(cardRef.current);
      const filename = reportCardFilename(card);
      if (kind === "download") {
        downloadDataUrl(dataUrl, filename);
        setStatus({ kind: "success", message: "Image saved." });
        return;
      }
      const outcome = await shareImage(dataUrl, filename, {
        title: `My ${card.monthLabel} report card`,
        text: `${card.headline}. Tracked with Edgecipline.`,
        dialogTitle: "Share your report card",
      });
      setStatus(outcome === "downloaded"
        ? { kind: "success", message: "This device can't share images directly, so it was saved instead." }
        : outcome === "shared" ? { kind: "success", message: "Shared." } : { kind: null, message: "" });
    } catch (err) {
      console.error("[ReportCard] export failed", err);
      setStatus({ kind: "error", message: "Couldn't make the image. Please try again." });
    } finally {
      setBusy(null);
    }
  }, [card]);

  return (
    <div className="rc-root ec-app">
      <style>{`
        .rc-root { min-height: 100vh; background: var(--ec-bg); color: var(--ec-text); font-family: var(--ec-font-sans); }
        .rc-main { max-width: 720px; margin: 0 auto; padding: 24px 16px 64px; }
        .rc-title { margin: 0; font-size: 28px; font-weight: 700; letter-spacing: -0.025em; }
        .rc-sub { margin: 6px 0 18px; font-size: 15px; color: var(--ec-text-2); }
        .rc-bar { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin-bottom: 18px; }
        .rc-select { min-height: 40px; border-radius: 10px; border: 1px solid var(--ec-border); background: var(--ec-surface); color: var(--ec-text); padding: 0 10px; font-size: 14px; }
        .rc-btn { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 18px; border-radius: 12px; border: 1px solid var(--ec-border); background: var(--ec-surface); color: var(--ec-text); font-size: 15px; font-weight: 700; cursor: pointer; }
        .rc-btn--primary { background: var(--ec-accent); border-color: var(--ec-accent); color: var(--ec-on-accent); }
        .rc-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .rc-actions { display: flex; gap: 10px; justify-content: center; margin-top: 18px; flex-wrap: wrap; }
        .rc-status { text-align: center; margin-top: 10px; font-size: 13px; color: var(--ec-text-2); }
        .rc-status--error { color: var(--ec-danger, #D63B3B); }
        .rc-note { text-align: center; font-size: 13px; color: var(--ec-text-2); margin-top: 12px; }
        .rc-lock { position: relative; }
        .rc-lock-panel { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; text-align: center; padding: 24px; }
        .rc-lock-box { background: var(--ec-surface); border: 1px solid var(--ec-border); border-radius: 16px; padding: 20px; max-width: 300px; box-shadow: var(--ec-shadow-1); }
      `}</style>

      <PageHeader themed title="Report Card" titleBadge={<PlanBadge feature="monthlyReportCard" />} />

      <main className="rc-main">
        <h1 className="rc-title">Report Card<FeatureGuide id="reportCard" /></h1>
        <FeatureHint id="reportCard" />
        <p className="rc-sub">Your month in one image — Mind Score, discipline and what emotions cost you. Share it on Instagram.</p>
        {/* Elite only: no upsell link for a feature the user can't open. */}
        {hasFeature(trialStatus.entitlements, "coachLetter") && (
          <p style={{ margin: "-8px 0 16px" }}>
            <Link href="/coach-letter" style={{ fontSize: 13, fontWeight: 800, color: "var(--ec-accent-text)", textDecoration: "none" }}>Coach Letter →</Link>
          </p>
        )}

        <div className="rc-bar">
          <select className="rc-select" aria-label="Month" value={month} onChange={(e) => { setStatus({ kind: null, message: "" }); setMonth(e.target.value); }} disabled={locked}>
            {monthOptions().map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <span style={{ fontSize: 13, color: "var(--ec-text-2)" }}>{marketType === "Indian_Market" ? "Indian market (₹)" : "Forex ($)"}</span>
        </div>

        {locked || tierError ? (
          <LockedFeature
            tierLabel="Starter"
            from="report-card"
            title="Your Report Card"
            text="See what your emotions cost you each month, and share it."
          >
            <ScaledCard card={SAMPLE} />
          </LockedFeature>
        ) : query.isLoading || !ready || trialStatus.loading ? (
          <Skeleton width={PREVIEW_WIDTH} height={1350 * SCALE} radius={18} style={{ display: "block", margin: "0 auto" }} />
        ) : query.isError || !card ? (
          <div className="rc-note">
            Couldn&apos;t load the report card. <button type="button" className="rc-btn" onClick={() => query.refetch()}>Try again</button>
          </div>
        ) : (
          <>
            <ScaledCard card={card} cardRef={cardRef} />
            {card.insufficient && <p className="rc-note">Only {card.trades} trade{card.trades === 1 ? "" : "s"} this month — log more for a fuller card.</p>}
            <div className="rc-actions">
              <button type="button" className="rc-btn rc-btn--primary" onClick={() => run("share")} disabled={Boolean(busy)}>
                <Share2 size={18} /> {busy === "share" ? "Preparing…" : "Share"}
              </button>
              <button type="button" className="rc-btn" onClick={() => run("download")} disabled={Boolean(busy)}>
                <Download size={18} /> {busy === "download" ? "Saving…" : "Download"}
              </button>
            </div>
            {status.message && <p className={`rc-status${status.kind === "error" ? " rc-status--error" : ""}`} role="status">{status.message}</p>}
          </>
        )}
      </main>
    </div>
  );
}
