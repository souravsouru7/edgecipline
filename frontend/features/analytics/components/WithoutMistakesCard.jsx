"use client";

// "P&L without mistakes" (Pro hero feature, Strategy PDF Section 3), shared by
// the Forex (/analytics) and Indian market (/indian-market/analytics) pages.
// `data` is `psychologyCost.withoutMistakes` from the analytics snapshot. Below
// Pro the server sends no numbers, only a teaser. The lock blurs what the
// trader already has: their top leak and what it cost (`topLeaks`).

import "./withoutMistakes.css";
import { withoutMistakesView } from "@/features/analytics/utils/withoutMistakes.mjs";
import LockedFeature from "@/features/premium/components/LockedFeature";
import { FeatureGuide, PlanBadge } from "@/features/shared/components/ui";
import { withoutMistakesInsight } from "@/features/premium/utils/lockedInsights.mjs";

const C = {
  bull: "var(--lg-green, #0D9E6E)",
  purple: "var(--ec-accent)",
  primary: "var(--lg-ink, #0F1923)",
  muted: "var(--lg-muted, #94A3B8)",
};

// Word joiner: keeps "+" on the same line as its amount.
const keepSign = (text) => text.replace(/([+−])(?=[$₹])/g, "$1\u2060");

export default function WithoutMistakesCard({ data, topLeaks, currency = "$", style }) {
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
    const insight = withoutMistakesInsight(topLeaks, currency);
    return (
      <LockedFeature
        tierLabel="Pro"
        from="without-mistakes"
        title={insight?.title || view.title}
        text={insight?.text || view.text}
        className="ec-wm-lock"
      >
        {insight && <div className="ec-wm-lock__value">{insight.preview}</div>}
      </LockedFeature>
    );
  }

  return (
    <div style={{ borderRadius: 12, border: "1px solid var(--lg-green-soft, #C6F6D5)", background: "var(--lg-green-soft, #F0FFF4)", padding: "14px 16px", marginBottom: 10, ...style }}>
      <div style={{ fontSize: "var(--fs-2xs)", fontWeight: 800, color: C.bull, marginBottom: 4 }}>
        P&L without mistakes
        <PlanBadge feature="pnlWithoutMistakes" />
        <FeatureGuide id="pnlWithoutMistakes" />
      </div>
      <div style={{ fontSize: 16, fontWeight: 900, color: C.primary, lineHeight: 1.35 }}>{keepSign(view.headline)}</div>
      {view.others.length > 0 && (
        <ul style={{ listStyle: "none", margin: "8px 0 0", padding: 0, display: "flex", flexDirection: "column", gap: 3 }}>
          {view.others.map((o) => (
            <li key={o.key} style={{ fontSize: 12, color: C.primary }}>
              {keepSign(o.text)} <span style={{ color: C.muted }}>({keepSign(o.saved)})</span>
            </li>
          ))}
        </ul>
      )}
      <div style={{ fontSize: 12, fontWeight: 700, color: C.bull, marginTop: 6 }}>{keepSign(view.allLine)}</div>
    </div>
  );
}
