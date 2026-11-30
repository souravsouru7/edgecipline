"use client";

// The Monthly Report Card image: 1080×1350 (Instagram portrait). Inline
// styles only, so html-to-image captures it exactly (same approach as the
// Trading DNA ShareableCard). No net P&L — the card is made to be posted.

import { forwardRef } from "react";
import { reportCardView } from "./reportCardView.mjs";

const COLORS = {
  bg: "linear-gradient(160deg,#0F1923 0%,#1A2538 55%,#0F1923 100%)",
  ink: "#F8FAFC",
  muted: "#94A3B8",
  bull: "#22C78E",
  bear: "#F87171",
  gold: "#FBBF24",
  panel: "rgba(255,255,255,0.06)",
  line: "rgba(255,255,255,0.12)",
};
const FONT = "'Plus Jakarta Sans',sans-serif";
const MONO = "'JetBrains Mono',monospace";

const toneColor = (tone) => (tone === "up" ? COLORS.bull : tone === "mid" ? COLORS.gold : tone === "down" ? COLORS.bear : COLORS.ink);

const ReportCardImage = forwardRef(function ReportCardImage({ card }, ref) {
  const v = reportCardView(card);
  if (!v) return null;
  return (
    <div
      ref={ref}
      data-report-card
      style={{
        width: 1080,
        height: 1350,
        boxSizing: "border-box",
        padding: "90px 84px",
        background: COLORS.bg,
        color: COLORS.ink,
        fontFamily: FONT,
        position: "relative",
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
      }}
    >
      <div aria-hidden style={{ position: "absolute", top: -260, right: -220, width: 760, height: 760, borderRadius: "50%", background: "radial-gradient(circle, rgba(34,199,142,0.22) 0%, transparent 62%)" }} />
      <div aria-hidden style={{ position: "absolute", bottom: -260, left: -240, width: 700, height: 700, borderRadius: "50%", background: "radial-gradient(circle, rgba(139,92,246,0.18) 0%, transparent 62%)" }} />

      <div style={{ position: "relative" }}>
        <div style={{ fontSize: 30, fontWeight: 800, letterSpacing: "0.14em", textTransform: "uppercase", color: COLORS.bull }}>
          Monthly Report Card
        </div>
        <div style={{ fontSize: 46, fontWeight: 800, marginTop: 10 }}>{v.title}</div>
      </div>

      <div style={{ position: "relative" }}>
        <div style={{ fontSize: 34, fontWeight: 700, color: COLORS.muted, marginBottom: 12 }}>
          This month
        </div>
        <div style={{ fontSize: 92, fontWeight: 900, lineHeight: 1.05, letterSpacing: "-0.03em", color: v.emotionsCostPositive ? COLORS.bull : COLORS.ink }}>
          {v.headline}
        </div>
        {v.footnote && (
          <div style={{ fontSize: 32, color: COLORS.gold, marginTop: 22, fontWeight: 700 }}>{v.footnote}</div>
        )}
      </div>

      <div style={{ position: "relative", display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 24 }}>
        {v.stats.map((s) => (
          <div key={s.key} style={{ background: COLORS.panel, border: `2px solid ${COLORS.line}`, borderRadius: 28, padding: "34px 28px" }}>
            <div style={{ fontSize: 26, fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase", color: COLORS.muted }}>{s.label}</div>
            <div style={{ fontSize: 76, fontWeight: 900, fontFamily: MONO, marginTop: 10, color: toneColor(s.key === "mind" ? "flat" : s.tone) }}>{s.value}</div>
            {s.sub && <div style={{ fontSize: 24, color: s.key === "mind" ? toneColor(s.tone) : COLORS.muted, marginTop: 8, fontWeight: 600 }}>{s.sub}</div>}
          </div>
        ))}
      </div>

      <div style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "space-between", borderTop: `2px solid ${COLORS.line}`, paddingTop: 36 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          <div aria-hidden style={{ width: 56, height: 56, borderRadius: 16, background: COLORS.bull, color: "#0F1923", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 34, fontWeight: 900 }}>E</div>
          <div style={{ fontSize: 40, fontWeight: 800 }}>Edgecipline</div>
        </div>
        <div style={{ fontSize: 28, color: COLORS.muted, fontWeight: 600 }}>Stop paying for your emotions</div>
      </div>
    </div>
  );
});

export default ReportCardImage;
