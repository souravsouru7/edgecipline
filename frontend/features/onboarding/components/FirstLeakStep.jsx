"use client";

import "./onboarding.css";
import { Placeholder } from "@/features/shared/components/ui";
import LockedFeature from "@/features/premium/components/LockedFeature";

// "Here's your first leak": the top leak from their free Leak Scan, or —
// with no scan — the pain they told us about. `view` is firstLeakView().
export default function FirstLeakStep({ view, loading }) {
  if (loading) return <Placeholder height={120} radius={12} />;
  if (!view) return null;

  if (view.kind === "scan") {
    return (
      <div className="ec-onb-leak">
        <span className="ec-onb-leak__kicker">Your biggest leak</span>
        <span className="ec-onb-leak__name">{view.name}</span>
        <span className="ec-onb-leak__meta">{view.count} · emotions cost you {view.total} in this scan</span>
        {view.cost && <span className="ec-onb-leak__cost">−{view.cost}</span>}
        {view.locked && (
          <LockedFeature
            compact
            tierLabel="Pro"
            from="onboarding-first-leak"
            title="What it cost you"
            text="See the amount for this leak and which trades did it."
          />
        )}
      </div>
    );
  }

  if (view.kind === "clean") {
    return (
      <div className="ec-onb-leak">
        <span className="ec-onb-leak__name">No big leak in this scan</span>
        <span className="ec-onb-leak__meta">Good start. Keep logging and we&apos;ll tell you when one shows up.</span>
      </div>
    );
  }

  return (
    <div className="ec-onb-leak">
      <span className="ec-onb-leak__kicker">What we&apos;ll watch for</span>
      <span className="ec-onb-leak__name">{view.name}</span>
      <span className="ec-onb-leak__meta">{view.watch}</span>
    </div>
  );
}
