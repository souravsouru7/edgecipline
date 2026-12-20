"use client";

// The Monthly Report Card image: 1080×1350 (Instagram portrait). Inline
// styles only, so html-to-image captures it exactly (same approach as the
// Trading DNA ShareableCard). Fixed dark palette: the image is posted, so it
// must look the same whatever theme the app is in. No net P&L.

import { forwardRef } from "react";
import { reportCardView } from "./reportCardView.mjs";

const C = {
  bg: "linear-gradient(165deg,#0E1621 0%,#0A1016 60%,#080D12 100%)",
  ink: "#F5F7FA",
  muted: "#8B97A8",
  dim: "#4A5565",
  bull: "#2ECF95",
  bear: "#F27A7A",
  amber: "#E8B65A",
  line: "rgba(255,255,255,0.08)",
  frame: "rgba(255,255,255,0.06)",
};
const FONT = "Inter, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

const toneColor = (tone) => (tone === "up" ? C.bull : tone === "mid" ? C.amber : tone === "down" ? C.bear : C.ink);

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
        padding: "96px 96px 88px",
        background: C.bg,
        color: C.ink,
        fontFamily: FONT,
        position: "relative",
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        WebkitFontSmoothing: "antialiased",
      }}
    >
      {/* One soft glow and a hairline inner frame. */}
      <div aria-hidden style={{ position: "absolute", top: -340, right: -300, width: 900, height: 900, borderRadius: "50%", background: "radial-gradient(circle, rgba(46,207,149,0.16) 0%, rgba(46,207,149,0.04) 40%, transparent 65%)" }} />
      <div aria-hidden style={{ position: "absolute", inset: 40, borderRadius: 36, border: `1px solid ${C.frame}` }} />

      {/* Top bar: real logo + wordmark, label pill. */}
      <div style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <img src="/logo.png" alt="" width={76} height={76} style={{ display: "block", width: 76, height: 76, margin: "-8px -4px -8px -10px" }} />
          <div style={{ fontSize: 34, fontWeight: 600, letterSpacing: "-0.02em" }}>Edgecipline</div>
        </div>
        <div style={{ fontSize: 22, fontWeight: 500, color: C.muted, border: `1px solid ${C.line}`, background: "rgba(255,255,255,0.03)", borderRadius: 999, padding: "12px 24px" }}>
          Report Card
        </div>
      </div>

      {/* Hero: the one big thing. */}
      <div style={{ position: "relative", marginTop: "auto", marginBottom: "auto" }}>
        <div style={{ fontSize: 30, fontWeight: 500, color: C.muted, letterSpacing: "-0.01em" }}>{v.title}</div>
        <div style={{ fontSize: 100, fontWeight: 700, lineHeight: 1.02, letterSpacing: "-0.045em", marginTop: 24, color: v.emotionsCostPositive ? C.bull : C.ink }}>
          {v.headline}
        </div>
        {v.subline && (
          <div style={{ fontSize: 30, fontWeight: 400, color: C.muted, marginTop: 28 }}>{v.subline}</div>
        )}
        {v.footnote && (
          <div style={{ display: "flex", alignItems: "center", gap: 14, marginTop: 36, fontSize: 26, fontWeight: 500, color: C.amber }}>
            <span aria-hidden style={{ width: 10, height: 10, borderRadius: "50%", background: C.amber }} />
            {v.footnote}
          </div>
        )}
      </div>

      {/* Stats: one row split by hairlines. */}
      <div style={{ position: "relative", display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", borderTop: `1px solid ${C.line}`, borderBottom: `1px solid ${C.line}` }}>
        {v.stats.map((s, i) => (
          <div key={s.key} style={{ padding: "40px 0 40px", paddingLeft: i === 0 ? 0 : 36, borderLeft: i === 0 ? "none" : `1px solid ${C.line}` }}>
            <div style={{ fontSize: 24, fontWeight: 500, color: C.muted }}>{s.label}</div>
            <div style={{
              fontSize: 72,
              fontWeight: s.empty ? 400 : 600,
              letterSpacing: "-0.03em",
              lineHeight: 1,
              marginTop: 18,
              fontVariantNumeric: "tabular-nums",
              color: s.empty ? C.dim : toneColor(s.key === "mind" ? "flat" : s.tone),
            }}>
              {s.value}
            </div>
            <div style={{ fontSize: 22, lineHeight: 1.35, marginTop: 14, minHeight: 30, color: s.key === "mind" && !s.empty ? toneColor(s.tone) : C.muted }}>
              {s.sub || " "}
            </div>
          </div>
        ))}
      </div>

      {/* Footer. */}
      <div style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 40, fontSize: 24 }}>
        <div style={{ fontWeight: 600, color: C.ink, letterSpacing: "-0.01em" }}>
          Discipline <span style={{ color: C.bull }}>over</span> emotion
        </div>
        <div style={{ fontWeight: 500, color: C.muted }}>edgecipline.com</div>
      </div>
    </div>
  );
});

export default ReportCardImage;
