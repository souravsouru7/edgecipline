"use client";

// "Download PDF" (build-plan job 26). Elite: captures `targetRef` and saves a
// PDF. Below Elite: a locked button that explains it is part of Elite. The
// gate is the server's entitlement flag (entitlements.features.pdfExport).

import { useState } from "react";
import Link from "next/link";
import { FileDown, Lock } from "lucide-react";
import { useTrialStatus } from "@/features/shared/hooks/useTrialStatus";
import { exportReportPdf } from "./reportPdf";
import { pricingHref } from "@/features/premium/utils/pricingLink.mjs";

const btn = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  minHeight: 36,
  padding: "0 12px",
  borderRadius: 10,
  border: "1px solid var(--ec-border, #E2E8F0)",
  background: "var(--ec-surface, #FFFFFF)",
  color: "var(--ec-text, #0F1923)",
  fontSize: 13,
  fontWeight: 700,
  cursor: "pointer",
};

export default function DownloadPdfButton({ targetRef, kind, title, subtitle, date, style }) {
  const { entitlements, loading } = useTrialStatus();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const [showLock, setShowLock] = useState(false);
  const allowed = entitlements?.features?.pdfExport === true;

  if (loading) return null;

  const onClick = async () => {
    if (!allowed) {
      setShowLock((v) => !v);
      return;
    }
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const outcome = await exportReportPdf(targetRef?.current, { kind, title, subtitle, date });
      setMessage(outcome === "downloaded" ? "PDF saved." : null);
    } catch (error) {
      if (!/cancel/i.test(String(error?.message || ""))) {
        console.error("[pdf] export failed", error);
        setMessage("Couldn't make the PDF. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <span data-pdf-ignore="" style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end", gap: 6, ...style }}>
      <button type="button" onClick={onClick} disabled={busy} style={{ ...btn, opacity: busy ? 0.6 : 1 }} aria-label={allowed ? "Download PDF" : "Download PDF (Elite)"}>
        {allowed ? <FileDown size={16} aria-hidden="true" /> : <Lock size={14} aria-hidden="true" />}
        {busy ? "Making PDF…" : "Download PDF"}
      </button>
      {showLock && !allowed && (
        <span role="note" style={{ fontSize: 12, color: "var(--ec-text-2, #475569)", maxWidth: 260, textAlign: "right" }}>
          PDF export is part of Elite — keep your reports or send them to a mentor.{" "}
          <Link href={pricingHref("elite", "pdf-export")} style={{ fontWeight: 700, color: "var(--ec-accent-text)" }}>See Elite</Link>
        </span>
      )}
      {message && <span role="status" style={{ fontSize: 12, color: "var(--ec-text-2, #475569)" }}>{message}</span>}
    </span>
  );
}
