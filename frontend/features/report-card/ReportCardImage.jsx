"use client";


import { forwardRef } from "react";
import { BarChart3, Brain, CalendarDays, Crosshair } from "lucide-react";
import { reportCardView } from "./reportCardView.mjs";

const C = {
  ink: "#F4F7F6",
  muted: "#B4BDBC",
  dim: "#6B7776",
  green: "#1EF08F",
  greenSoft: "rgba(30,240,143,0.55)",
  red: "#FF4D5E",
  redSoft: "rgba(255,77,94,0.55)",
  amber: "#F2B84B",
  silver: "rgba(214,224,222,0.55)",
};
const FONT = "Inter, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

// Card accent by meaning: green good, red worse, amber middling, silver neutral.
const ACCENT = {
  up: { line: C.green, soft: C.greenSoft, glow: "rgba(30,240,143,0.35)", tint: "rgba(10,60,40,0.42)" },
  mid: { line: C.amber, soft: "rgba(242,184,75,0.55)", glow: "rgba(242,184,75,0.25)", tint: "rgba(60,45,12,0.40)" },
  down: { line: C.red, soft: C.redSoft, glow: "rgba(255,77,94,0.28)", tint: "rgba(70,16,24,0.40)" },
  flat: { line: C.silver, soft: "rgba(214,224,222,0.35)", glow: "rgba(214,224,222,0.10)", tint: "rgba(24,32,34,0.50)" },
};

// Rising candles, top right (decoration, as in the reference).
const CANDLES = [
  [0, 250, 300, 236, 276, "g"], [22, 236, 290, 248, 270, "w"], [44, 214, 270, 222, 262, "g"],
  [66, 220, 262, 228, 246, "w"], [88, 186, 248, 196, 236, "g"], [110, 172, 226, 184, 214, "g"],
  [132, 178, 218, 186, 204, "w"], [154, 140, 204, 150, 190, "g"], [176, 118, 186, 130, 170, "g"],
  [198, 126, 172, 134, 158, "w"], [220, 92, 160, 104, 144, "g"], [242, 70, 136, 80, 122, "g"],
  [264, 82, 128, 90, 112, "w"], [286, 30, 112, 44, 96, "g"], [308, 22, 80, 30, 62, "w"],
];

function Candles() {
  return (
    <svg width="340" height="310" viewBox="0 0 340 310" style={{ position: "absolute", top: 34, right: 6, filter: "drop-shadow(0 0 10px rgba(30,240,143,0.45))", opacity: 0.92 }} aria-hidden>
      {CANDLES.map(([x, hi, lo, top, bottom, kind], i) => {
        const fill = kind === "g" ? "#1BD67F" : "rgba(170,176,150,0.75)";
        return (
          <g key={i}>
            <rect x={x + 7.5} y={hi} width="2" height={lo - hi} fill={fill} />
            <rect x={x} y={top} width="17" height={Math.max(8, bottom - top)} rx="2" fill={fill} />
          </g>
        );
      })}
    </svg>
  );
}

// Soft wave area at the bottom of each stat card (decoration).
function Wave({ color, variant }) {
  const paths = [
    "M0 118 C40 112 60 96 96 98 C130 100 140 74 176 70 C206 66 214 84 240 62 C262 44 284 40 310 50 L310 140 L0 140 Z",
    "M0 120 C36 116 58 104 92 100 C124 96 132 78 164 80 C196 82 206 66 228 54 C252 40 282 42 310 50 L310 140 L0 140 Z",
    "M0 122 C40 120 62 108 100 104 C132 100 146 86 178 88 C206 90 214 70 240 58 C264 46 286 42 310 52 L310 140 L0 140 Z",
  ];
  const d = paths[variant % paths.length];
  const id = `rc-wave-${variant}`;
  return (
    <svg width="100%" height="140" viewBox="0 0 310 140" preserveAspectRatio="none" style={{ position: "absolute", left: 0, right: 0, bottom: 0 }} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.38" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={d} fill={`url(#${id})`} />
      <path d={d.split(" L310 140")[0]} fill="none" stroke={color} strokeWidth="2.5" strokeOpacity="0.85" />
    </svg>
  );
}

const ICONS = { mind: Brain, discipline: Crosshair, trades: BarChart3 };

function StatCard({ stat, accent, left, variant, valueColor }) {
  const a = ACCENT[accent];
  const Icon = ICONS[stat.key];
  return (
    <div style={{
      position: "absolute", top: 748, left, width: 306, height: 330, boxSizing: "border-box",
      borderRadius: 22, border: `2px solid ${a.line}`, overflow: "hidden",
      background: `linear-gradient(165deg, ${a.tint} 0%, rgba(8,16,18,0.82) 55%, rgba(6,12,14,0.9) 100%)`,
      boxShadow: `0 0 26px ${a.glow}, inset 0 1px 0 rgba(255,255,255,0.10)`,
    }}>
      <Wave color={a.line} variant={variant} />
      <div style={{ position: "relative", padding: "38px 30px 0" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14, fontSize: 27, fontWeight: 600, color: C.ink, whiteSpace: "nowrap" }}>
          <Icon size={34} strokeWidth={1.9} color={accent === "flat" ? "#C9D1D0" : a.line} aria-hidden />
          {stat.label}
        </div>
        <div style={{ fontSize: 80, fontWeight: 800, fontStyle: "italic", letterSpacing: "-0.03em", lineHeight: 1, marginTop: 30, color: stat.empty ? C.dim : valueColor, fontVariantNumeric: "tabular-nums" }}>
          {stat.value}
        </div>
        {stat.sub && (
          <div style={{ fontSize: 24, fontWeight: 500, lineHeight: 1.25, marginTop: 26, color: stat.key === "mind" && accent !== "flat" ? a.line : C.ink, maxWidth: 250 }}>
            {stat.sub}
          </div>
        )}
      </div>
    </div>
  );
}

const ReportCardImage = forwardRef(function ReportCardImage({ card }, ref) {
  const v = reportCardView(card);
  if (!v) return null;
  const [mind, discipline, trades] = v.stats;

  const mindAccent = mind.empty ? "flat" : mind.tone === "up" ? "up" : mind.tone === "down" ? "down" : "flat";
  const discAccent = discipline.empty ? "flat" : discipline.tone;
  // Shrink long amounts ("₹1,24,500.50") so they stay on one line.
  // Width in em: digits/symbol ≈ 0.62, commas/dots ≈ 0.3. Keep it within ~600px,
  // clear of the trader in the photo.
  const amountEm = v.amount ? [...v.amount].reduce((w, ch) => w + (/[,.]/.test(ch) ? 0.3 : 0.62), 0) : 1;
  const amountSize = v.amount ? Math.min(156, Math.floor(600 / amountEm)) : 0;
  const longHeadline = !v.amount && String(v.headline).length > 34;

  return (
    <div
      ref={ref}
      data-report-card
      style={{ width: 1080, height: 1350, position: "relative", overflow: "hidden", background: "#041214", color: C.ink, fontFamily: FONT, WebkitFontSmoothing: "antialiased" }}
    >
      {/* Photo + a dark wash on the left so the text reads. */}
      <img src="/report-card/report-card-bg-v2.jpg" alt="" width={1080} height={1350} style={{ position: "absolute", inset: 0, width: 1080, height: 1350, objectFit: "cover" }} />
      <div aria-hidden style={{ position: "absolute", inset: 0, background: "linear-gradient(90deg, rgba(3,13,15,0.72) 0%, rgba(3,13,15,0.45) 45%, rgba(3,13,15,0) 70%), linear-gradient(180deg, rgba(3,13,15,0.35) 0%, rgba(3,13,15,0) 22%)" }} />
      <Candles />

      {/* Header: logo | MONTHLY REPORT CARD */}
      <div style={{ position: "absolute", top: 56, left: 84, display: "flex", alignItems: "center" }}>
        <img src="/brand-opener-logo-dark.png" alt="Edgecipline" width={330} height={75} style={{ width: 330, height: 75, objectFit: "contain", objectPosition: "left center" }} />
        <div aria-hidden style={{ width: 1, height: 52, background: "rgba(255,255,255,0.35)", margin: "0 40px 0 38px" }} />
        <div style={{ fontSize: 19, fontWeight: 500, letterSpacing: "0.42em", lineHeight: 1.55, color: C.muted }}>
          MONTHLY<br />REPORT CARD
        </div>
      </div>

      {/* Month pill */}
      <div style={{ position: "absolute", top: 196, left: 86, height: 60, boxSizing: "border-box", display: "flex", alignItems: "center", gap: 22, padding: "0 34px 0 26px", borderRadius: 999, border: `2px solid ${C.green}`, background: "rgba(4,22,20,0.72)", boxShadow: "0 0 18px rgba(30,240,143,0.18)" }}>
        <CalendarDays size={32} strokeWidth={1.9} color={C.green} aria-hidden />
        <span style={{ fontSize: 27, fontWeight: 800, letterSpacing: "0.12em", color: C.ink }}>{v.month}</span>
      </div>

      {/* Hero */}
      <div style={{ position: "absolute", top: 296, left: 94, width: 680 }}>
        <div style={{ fontSize: 29, fontWeight: 500, color: C.muted }}>This Month</div>
        {v.amount ? (
          <>
            <div style={{ fontSize: 62, fontWeight: 800, fontStyle: "italic", letterSpacing: "-0.02em", lineHeight: 1.1, marginTop: 14, color: C.ink }}>
              {v.headlineLead}
            </div>
            <div style={{ position: "relative", display: "inline-block", marginTop: 4 }}>
              <div style={{ fontSize: amountSize, fontWeight: 900, fontStyle: "italic", letterSpacing: "-0.04em", lineHeight: 1.02, color: C.green, textShadow: "0 0 28px rgba(30,240,143,0.35)", whiteSpace: "nowrap", paddingRight: 12 }}>
                {v.amount}
              </div>
              <svg width="290" height="30" viewBox="0 0 290 30" style={{ position: "absolute", left: "16%", bottom: -14, width: "76%" }} preserveAspectRatio="none" aria-hidden>
                <path d="M4 20 C60 12 140 8 286 6 C200 12 120 16 30 26 C20 27 8 26 4 20 Z" fill={C.red} />
                <path d="M40 24 C110 18 190 14 270 12" stroke="#FF6B78" strokeWidth="3" fill="none" strokeLinecap="round" opacity="0.8" />
              </svg>
            </div>
          </>
        ) : (
          <div style={{ fontSize: longHeadline ? 58 : 76, fontWeight: 800, fontStyle: "italic", letterSpacing: "-0.03em", lineHeight: 1.08, marginTop: 14, color: C.ink, maxWidth: 640 }}>
            {v.headline}
          </div>
        )}
        {v.subline && <div style={{ fontSize: 28, fontWeight: 500, color: C.muted, marginTop: 22 }}>{v.subline}</div>}
      </div>

      {/* Costliest emotion */}
      {v.emotion && (
        <div style={{ position: "absolute", top: 608, left: 85, maxWidth: 820, height: 70, boxSizing: "border-box", display: "flex", alignItems: "center", padding: "0 34px 0 26px", borderRadius: 20, border: `2px solid ${C.red}`, background: "linear-gradient(90deg, rgba(70,12,20,0.62), rgba(30,8,12,0.55))", boxShadow: "0 0 22px rgba(255,77,94,0.30)" }}>
          <Brain size={38} strokeWidth={1.8} color={C.red} aria-hidden />
          <div aria-hidden style={{ width: 1.5, height: 34, background: "rgba(255,255,255,0.28)", margin: "0 28px 0 26px" }} />
          <span style={{ fontSize: 28, fontWeight: 700, color: C.ink, whiteSpace: "nowrap" }}>Costliest Emotion:</span>
          <span style={{ fontSize: 28, fontWeight: 700, fontStyle: "italic", color: "#FF6070", marginLeft: 26, paddingRight: 12, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {v.emotion.tag} ({v.emotion.trades} trade{v.emotion.trades === 1 ? "" : "s"})
          </span>
        </div>
      )}

      {/* Three stat cards */}
      <StatCard stat={mind} accent={mindAccent} left={64} variant={0} valueColor={C.ink} />
      <StatCard stat={discipline} accent={discAccent} left={399} variant={1} valueColor={ACCENT[discAccent].line === C.silver ? C.ink : ACCENT[discAccent].line} />
      <StatCard stat={trades} accent="flat" left={729} variant={2} valueColor={C.ink} />

      {/* Footer */}
      <div style={{ position: "absolute", top: 1150, left: 0, right: 0, display: "flex", alignItems: "center", justifyContent: "center", gap: 34 }}>
        <div aria-hidden style={{ width: 118, height: 1, background: "rgba(255,255,255,0.28)" }} />
        <div style={{ fontSize: 19, fontWeight: 500, letterSpacing: "0.5em", color: C.ink, opacity: 0.9 }}>STOP PAYING FOR YOUR EMOTIONS</div>
        <div aria-hidden style={{ width: 118, height: 1, background: "rgba(255,255,255,0.28)" }} />
      </div>
    </div>
  );
});

export default ReportCardImage;
