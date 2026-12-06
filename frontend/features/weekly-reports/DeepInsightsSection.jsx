"use client";

// Elite weekly report extras (aiFeedback.deepInsights): this week against the
// last, behaviour linked to P&L, a verdict per setup, and detailed
// recommendations. Below Elite a one-line lock (the report has none of it).

import LockedFeature from "@/features/premium/components/LockedFeature";
import { useEntitlement } from "@/features/premium/hooks/useEntitlement";

const box = { background: "var(--lg-card, #FFFFFF)", borderRadius: 14, border: "1px solid var(--lg-line, #E8EDF2)", padding: "18px 22px", marginTop: 16 };
const head = { fontSize: 11, color: "var(--lg-muted, #94A3B8)", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 12 };
const item = { padding: "10px 12px", borderRadius: 10, background: "var(--lg-soft, #F8FAFC)", border: "1px solid var(--lg-line, #E8EDF2)" };
const title = { fontSize: 13, fontWeight: 800, color: "var(--lg-ink, #0F1923)" };
const text = { margin: "4px 0 0", fontSize: 12, lineHeight: 1.6, color: "var(--lg-sub, #475569)" };

function hasDeep(deep) {
  return Boolean(deep && (deep.weekOverWeek || deep.behaviouralInsights?.length || deep.setupReview?.length || deep.detailedRecommendations?.length));
}

export default function DeepInsightsSection({ deep }) {
  const access = useEntitlement("weeklyReport", "deep");

  if (!hasDeep(deep)) {
    if (access.loading || access.allowed) return null;
    return (
      <div style={{ marginTop: 16 }}>
        <LockedFeature
          compact
          tierLabel={access.requiredTierLabel || "Elite"}
          title="Deep weekly report"
          text="This week against last week, behaviour linked to P&L, a verdict on each setup and detailed next steps."
        />
      </div>
    );
  }

  return (
    <div style={box}>
      <div style={head}>Deep dive · Elite</div>
      <div style={{ display: "grid", gap: 12 }}>
        {deep.weekOverWeek && (
          <div>
            <div style={title}>This week vs last week</div>
            <p style={text}>{deep.weekOverWeek}</p>
          </div>
        )}
        {deep.behaviouralInsights?.length > 0 && (
          <div>
            <div style={title}>Behaviour and P&amp;L</div>
            <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
              {deep.behaviouralInsights.map((b, i) => (
                <div key={i} style={item}>
                  <div style={{ ...title, fontSize: 12 }}>{b.title}</div>
                  {b.evidence && <p style={text}>{b.evidence}</p>}
                  {b.impact && <p style={{ ...text, color: "var(--lg-ink, #0F1923)" }}>Impact: {b.impact}</p>}
                </div>
              ))}
            </div>
          </div>
        )}
        {deep.setupReview?.length > 0 && (
          <div>
            <div style={title}>Setup review</div>
            <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
              {deep.setupReview.map((s, i) => (
                <div key={i} style={item}>
                  <div style={{ ...title, fontSize: 12 }}>{s.setup}{s.verdict ? ` — ${s.verdict}` : ""}</div>
                  {s.evidence && <p style={text}>{s.evidence}</p>}
                </div>
              ))}
            </div>
          </div>
        )}
        {deep.detailedRecommendations?.length > 0 && (
          <div>
            <div style={title}>Next steps</div>
            <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
              {deep.detailedRecommendations.map((r, i) => (
                <div key={i} style={item}>
                  <div style={{ ...title, fontSize: 12 }}>{r.title}</div>
                  {r.why && <p style={text}>Why: {r.why}</p>}
                  {r.how && <p style={text}>How: {r.how}</p>}
                  {r.successMetric && <p style={{ ...text, color: "var(--lg-ink, #0F1923)" }}>Success: {r.successMetric}</p>}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
