"use client";

import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { useUpsellSlot } from "@/features/premium/hooks/useUpsellSlot";
import { AlarmClock, Gift, Hourglass } from "lucide-react";
import { useTrialStatus } from "@/features/shared/hooks/useTrialStatus";
import { recordTrialEvent } from "@/services/api";
import { canShowPurchaseUI } from "@/config/payments";

// Sticky top banner that surfaces trial state. Renders only for users who
// are actively in a trial — paid users, admins, and users whose trial has
// already expired see nothing here (expired users get the SmartPaywall
// instead). Visuals adapt as the trial nears expiry:
//   days 7..4  → calm green (no urgency)
//   days 3..2  → amber (gentle nudge)
//   day  1     → red (last call)
//
// Props:
//   initial  — optional seed payload from server-rendered dashboard
//   onUpgrade — invoked when CTA is tapped (open SmartPaywall)
function pickTone(daysRemaining) {
  if (daysRemaining <= 1) return { bg: "linear-gradient(90deg, #FEE2E2 0%, #FECACA 100%)", text: "#991B1B", accent: "#DC2626", urgency: "Last day" };
  if (daysRemaining <= 3) return { bg: "linear-gradient(90deg, #FEF3C7 0%, #FDE68A 100%)", text: "#92400E", accent: "#D97706", urgency: "Ending soon" };
  return { bg: "linear-gradient(90deg, #D1FAE5 0%, #A7F3D0 100%)", text: "#065F46", accent: "#059669", urgency: "Premium trial" };
}

const HIDDEN_KEY = "ec:trialBanner:hiddenOn";
const todayKey = () => new Date().toISOString().slice(0, 10);
function readHiddenOn() {
  try { return window.localStorage.getItem(HIDDEN_KEY); } catch { return null; }
}
function writeHiddenOn(day) {
  try { window.localStorage.setItem(HIDDEN_KEY, day); } catch { /* per-viewer convenience only */ }
}

export default function TrialCountdownBanner({ initial = null, onUpgrade }) {
  const { trial, planSource, loading, config } = useTrialStatus({ initial });

  const tone = useMemo(
    () => pickTone(trial?.daysRemaining ?? 7),
    [trial?.daysRemaining]
  );

  // Closable: hidden for the rest of today, back tomorrow.
  const [hiddenToday, setHiddenToday] = useState(true);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setHiddenToday(readHiddenOn() === todayKey()));
    return () => cancelAnimationFrame(frame);
  }, []);
  const wanted = canShowPurchaseUI() && !loading && planSource === "trial" && Boolean(trial?.active) && !hiddenToday;
  // One upsell banner per session (upsellBudget).
  const allowed = useUpsellSlot("banner", "trial", wanted);

  // Hide for: loading, no trial, paid users, admins, expired trial.
  // No purchase surface -> no upgrade prompt. A countdown whose only CTA is
  // dead is worse than no countdown at all.
  if (!canShowPurchaseUI()) return null;
  if (loading) return null;
  if (planSource !== "trial") return null;
  if (!trial?.active) return null;
  if (!allowed) return null;

  const daysLeft = Math.max(0, trial.daysRemaining || 0);
  const totalDays = 7;
  const elapsed = Math.max(0, Math.min(totalDays, totalDays - daysLeft));
  const progressPct = Math.round((elapsed / totalDays) * 100);

  const handleClick = () => {
    recordTrialEvent("trial_banner_clicked", { daysRemaining: daysLeft });
    if (typeof onUpgrade === "function") onUpgrade();
  };

  return (
    <div
      role="region"
      aria-label="Trial status"
      style={{
        position: "sticky",
        // Pins below the status bar, matching the sticky header. PageHeader's
        // spacer handles the initial offset; this is only about where the banner
        // comes to rest once the page scrolls. 0px everywhere but iOS.
        top: "env(safe-area-inset-top, 0px)",
        zIndex: 50,
        background: tone.bg,
        color: tone.text,
        padding: "10px 16px",
        display: "flex",
        alignItems: "center",
        gap: 12,
        fontFamily: "var(--ec-font-sans)",
        fontSize: 13,
        fontWeight: 600,
        boxShadow: "0 2px 8px rgba(0,0,0,0.04)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
        <span aria-hidden="true" style={{ display: "inline-flex", lineHeight: 0 }}>
          {daysLeft <= 1 ? <AlarmClock size={16} /> : daysLeft <= 3 ? <Hourglass size={16} /> : <Gift size={16} />}
        </span>
        <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 6, flexWrap: "wrap" }}>
            <span style={{ fontWeight: 800, letterSpacing: "-0.01em" }}>
              {tone.urgency}
            </span>
            <span style={{ color: tone.accent, fontWeight: 800 }}>
              {daysLeft === 1 ? "1 day left" : `${daysLeft} days left`}
            </span>
          </div>
          <div
            aria-hidden="true"
            style={{
              marginTop: 6,
              height: 4,
              width: 160,
              maxWidth: "30vw",
              background: "rgba(0,0,0,0.08)",
              borderRadius: 99,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                height: "100%",
                width: `${progressPct}%`,
                background: tone.accent,
                transition: "width 400ms ease-out",
              }}
            />
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={handleClick}
        style={{
          background: tone.accent,
          color: "#fff",
          border: "none",
          padding: "8px 16px",
          borderRadius: 99,
          fontSize: 13,
          fontWeight: 800,
          cursor: "pointer",
          whiteSpace: "nowrap",
          boxShadow: "0 4px 10px rgba(0,0,0,0.12)",
          flexShrink: 0,
        }}
      >
        {/* Server-derived so a price change cannot leave a stale figure on a
            button. "from" because priceMonthlyInr is the best effective
            monthly rate (the multi-month plan), not the 1-month price. */}
        {config?.priceMonthlyInr ? `See plans from ₹${config.priceMonthlyInr}/mo` : "See plans"}
      </button>
      <button
        type="button"
        aria-label="Close for today"
        title="Close for today"
        onClick={() => { writeHiddenOn(todayKey()); setHiddenToday(true); }}
        className="ec-focusable"
        style={{ display: "grid", placeItems: "center", width: 40, height: 40, minWidth: 40, flexShrink: 0, border: "none", background: "transparent", color: "inherit", cursor: "pointer", borderRadius: 999 }}
      >
        <X size={18} aria-hidden="true" />
      </button>
    </div>
  );
}
