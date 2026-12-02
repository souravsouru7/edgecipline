"use client";

// AI Monthly Coach Letter (build-plan job 28, Elite): a personal letter on
// last month's progress, written from the trader's own monthly numbers.
// Below Elite a blurred sample with "Unlock with Elite". Elite can also save
// it as a PDF (job 26).

import { useRef, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Lock, Mail } from "lucide-react";
import { useRequireAuth } from "@/features/auth/hooks/useRequireAuth";
import PageHeader from "@/features/shared/components/PageHeader";
import { Placeholder as Skeleton } from "@/features/shared/components/ui";
import { useMarket, MARKETS } from "@/context/MarketContext";
import { getCoachLetter } from "@/services/reportsApi";
import DownloadPdfButton from "@/features/export/DownloadPdfButton";
import { SIGNATURE, finishedMonths, letterView } from "@/features/coach-letter/letterView.mjs";
import { pricingHref } from "@/features/premium/utils/pricingLink.mjs";

function Paper({ view, blurred = false, paperRef }) {
  return (
    <article
      ref={paperRef}
      className="cl-paper"
      style={blurred ? { filter: "blur(5px)", userSelect: "none" } : undefined}
      aria-hidden={blurred || undefined}
    >
      <p className="cl-greeting">{view.greeting}</p>
      {view.paragraphs.map((p, i) => <p key={i} className="cl-par">{p}</p>)}
      <p className="cl-sign">{SIGNATURE}</p>
    </article>
  );
}

export default function CoachLetterPage() {
  const { ready } = useRequireAuth();
  const { currentMarket } = useMarket();
  const marketType = currentMarket === MARKETS.INDIAN_MARKET ? "Indian_Market" : "Forex";
  const months = finishedMonths();
  const [month, setMonth] = useState(months[0].value);
  const paperRef = useRef(null);

  const query = useQuery({
    queryKey: ["coach-letter", marketType, month],
    queryFn: () => getCoachLetter({ month, marketType }),
    enabled: ready,
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
  const view = letterView(query.data, { loading: query.isLoading || !ready, failed: query.isError });
  const monthLabel = months.find((m) => m.value === month)?.label || month;

  return (
    <div className="cl-root ec-app">
      <style>{`
        .cl-root { min-height: 100vh; background: var(--ec-bg); color: var(--ec-text); font-family: var(--ec-font-sans); }
        .cl-main { max-width: 720px; margin: 0 auto; padding: 24px 16px 64px; }
        .cl-title { margin: 0; font-size: 28px; font-weight: 700; letter-spacing: -0.025em; }
        .cl-sub { margin: 6px 0 18px; font-size: 15px; color: var(--ec-text-2); }
        .cl-bar { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; justify-content: space-between; margin-bottom: 16px; }
        .cl-select { min-height: 40px; border-radius: 10px; border: 1px solid var(--ec-border); background: var(--ec-surface); color: var(--ec-text); padding: 0 10px; font-size: 14px; }
        .cl-paper { background: var(--ec-surface); border: 1px solid var(--ec-border); border-radius: 16px; box-shadow: var(--ec-shadow-1); padding: 28px 26px; }
        .cl-greeting { margin: 0 0 14px; font-size: 18px; font-weight: 800; }
        .cl-par { margin: 0 0 14px; font-size: 16px; line-height: 1.7; color: var(--ec-text); }
        .cl-sign { margin: 18px 0 0; font-size: 15px; font-weight: 700; color: var(--ec-accent-text); }
        .cl-note { margin: 10px 0 0; font-size: 13px; color: var(--ec-text-2); }
        .cl-info { padding: 22px; text-align: center; color: var(--ec-text-2); background: var(--ec-surface); border: 1px solid var(--ec-border); border-radius: 16px; }
        .cl-lock { position: relative; }
        .cl-lock-panel { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 20px; }
        .cl-lock-box { background: var(--ec-surface); border: 1px solid var(--ec-border); border-radius: 16px; padding: 20px; max-width: 320px; text-align: center; box-shadow: var(--ec-shadow-1); }
        .cl-btn { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; padding: 0 18px; border-radius: 12px; background: var(--ec-accent); color: #fff; font-weight: 800; text-decoration: none; margin-top: 10px; }
        @media (max-width: 480px) { .cl-paper { padding: 22px 18px; } .cl-par { font-size: 15px; } }
      `}</style>

      <PageHeader themed title="Coach Letter" />

      <main className="cl-main">
        <h1 className="cl-title"><Mail size={24} aria-hidden="true" style={{ verticalAlign: "-3px", marginRight: 8 }} />Coach Letter</h1>
        <p className="cl-sub">A personal letter on your month — what improved, what still costs you, and one focus for next month.</p>

        <div className="cl-bar">
          <select className="cl-select" aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>
            {months.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
          <span style={{ fontSize: 13, color: "var(--ec-text-2)" }}>{marketType === "Indian_Market" ? "Indian market (₹)" : "Forex ($)"}</span>
          {view.kind === "ready" && (
            <DownloadPdfButton targetRef={paperRef} kind="coach-letter" title="Coach letter" subtitle={monthLabel} />
          )}
        </div>

        {view.kind === "loading" && <Skeleton height={380} radius={16} style={{ display: "block" }} />}
        {view.kind === "error" && (
          <div className="cl-info">
            Couldn&apos;t load your letter. <button type="button" onClick={() => query.refetch()} style={{ border: 0, background: "none", color: "var(--ec-accent-text)", fontWeight: 700, cursor: "pointer" }}>Try again</button>
          </div>
        )}
        {view.kind === "info" && <div className="cl-info">{view.text}</div>}
        {view.kind === "ready" && (
          <>
            <Paper view={view} paperRef={paperRef} />
            {view.note && <p className="cl-note">{view.note}</p>}
          </>
        )}
        {view.kind === "locked" && (
          <div className="cl-lock">
            <Paper view={view} blurred />
            <div className="cl-lock-panel">
              <div className="cl-lock-box">
                <Lock size={20} aria-hidden="true" />
                <div style={{ fontWeight: 800, fontSize: 16, marginTop: 6 }}>A personal letter every month</div>
                <div style={{ fontSize: 13, color: "var(--ec-text-2)", marginTop: 6 }}>Your coach reads your month and writes to you. Part of Elite.</div>
                <Link href={pricingHref("elite", "coach-letter")} className="cl-btn">Unlock with Elite</Link>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
