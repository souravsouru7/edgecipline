"use client";

// "P&L without mistakes" (Pro hero feature, Strategy PDF Section 3), shared by
// the Forex (/analytics) and Indian market (/indian-market/analytics) pages.
// `data` is `psychologyCost.withoutMistakes` from the analytics snapshot. Below
// Pro the server sends no numbers, only a teaser, so the blurred figure here
// is a placeholder and the real one cannot be recovered in the browser.

import Link from "next/link";
import { withoutMistakesView } from "@/features/analytics/utils/withoutMistakes.mjs";

const C = {
  bull: "var(--lg-green, #0D9E6E)",
  purple: "var(--ec-accent)",
  primary: "var(--lg-ink, #0F1923)",
  muted: "var(--lg-muted, #94A3B8)",
};

export default function WithoutMistakesCard({ data, currency = "$", style }) {
  const view = withoutMistakesView(data, currency);
  if (!view) return null;

  if (view.state === "empty") {
    return (
      <div style={{ borderRadius: 12, border: "1px dashed var(--lg-line, #E2E8F0)", padding: "12px 14px", marginBottom: 10, fontSize: 12, color: C.muted, ...style }}>
        <b style={{ color: C.primary }}>P&L without mistakes</b> · {view.text}
      </div>
    );
  }

  if (view.state === "locked") {
    return (
      <div style={{ position: "relative", borderRadius: 12, border: "1px solid var(--lg-line, #E2E8F0)", background: "var(--lg-card, #FFFFFF)", padding: "14px 16px", marginBottom: 10, overflow: "hidden", ...style }}>
        <div style={{ fontSize: "var(--fs-2xs)", fontWeight: 800, letterSpacing: "0.06em", textTransform: "uppercase", color: C.purple, marginBottom: 4 }}>
          P&L without mistakes · Pro
        </div>
        <div aria-hidden="true" style={{ fontSize: 22, fontWeight: 900, color: C.bull, filter: "blur(7px)", userSelect: "none", fontFamily: "var(--lg-mono, 'JetBrains Mono', monospace)" }}>
          {view.placeholder}
        </div>
        <div style={{ fontSize: 13, fontWeight: 800, color: C.primary, marginTop: 6 }}>{view.title}</div>
        <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{view.text}</div>
        <Link
          href="/pricing"
          style={{ display: "inline-block", marginTop: 10, padding: "8px 14px", borderRadius: 10, background: C.purple, color: "#FFFFFF", fontSize: 12, fontWeight: 800, textDecoration: "none" }}
        >
          {view.cta}
        </Link>
      </div>
    );
  }

  return (
    <div style={{ borderRadius: 12, border: "1px solid var(--lg-green-soft, #C6F6D5)", background: "var(--lg-green-soft, #F0FFF4)", padding: "14px 16px", marginBottom: 10, ...style }}>
      <div style={{ fontSize: "var(--fs-2xs)", fontWeight: 800, letterSpacing: "0.06em", textTransform: "uppercase", color: C.bull, marginBottom: 4 }}>
        P&L without mistakes
      </div>
      <div style={{ fontSize: 16, fontWeight: 900, color: C.primary, lineHeight: 1.35 }}>{view.headline}</div>
      {view.others.length > 0 && (
        <ul style={{ listStyle: "none", margin: "8px 0 0", padding: 0, display: "flex", flexDirection: "column", gap: 3 }}>
          {view.others.map((o) => (
            <li key={o.key} style={{ fontSize: 12, color: C.primary }}>
              {o.text} <span style={{ color: C.muted }}>({o.saved})</span>
            </li>
          ))}
        </ul>
      )}
      <div style={{ fontSize: 12, fontWeight: 700, color: C.bull, marginTop: 6 }}>{view.allLine}</div>
    </div>
  );
}
