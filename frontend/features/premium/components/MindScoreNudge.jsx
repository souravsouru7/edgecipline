"use client";

// "Mind Score opened often" upgrade prompt (Strategy PDF Section 6). Counts
// opens of the Mind Score page on this device; on the 4th open in 7 days a
// Free / Starter user sees a short banner. "Not now" hides it for 7 days.
// localStorage only holds this per-device convenience; failures are ignored.

import { useEffect, useState } from "react";
import { useUpsellSlot } from "@/features/premium/hooks/useUpsellSlot";
import Link from "next/link";
import { useTrialStatus } from "@/features/shared/hooks/useTrialStatus";
import {
  MIND_NUDGE_COPY,
  isPromptEligible,
  recordMindView,
  shouldShowMindNudge,
  snoozeMindNudge,
} from "@/features/premium/utils/upgradePrompts.mjs";
import { pricingHref } from "@/features/premium/utils/pricingLink.mjs";

const KEY = "ec.mindScoreViews.v1";

function readState() {
  try {
    return JSON.parse(window.localStorage.getItem(KEY) || "null");
  } catch {
    return null;
  }
}

function writeState(state) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Private mode / blocked storage: the nudge simply never shows.
  }
}

export default function MindScoreNudge() {
  const { entitlements, loading } = useTrialStatus();
  const [viewState, setViewState] = useState(null);

  // Count this open once per mount.
  useEffect(() => {
    const next = recordMindView(readState());
    writeState(next);
    const t = setTimeout(() => setViewState(next), 0);
    return () => clearTimeout(t);
  }, []);

  const wanted = !loading && Boolean(viewState) && shouldShowMindNudge(viewState, { eligible: isPromptEligible(entitlements) });
  // One upsell banner per session (upsellBudget).
  const allowed = useUpsellSlot("banner", "mind-nudge", wanted);
  if (!wanted || !allowed) return null;

  const dismiss = () => {
    const next = snoozeMindNudge(viewState);
    writeState(next);
    setViewState(next);
  };

  return (
    <div
      role="status"
      style={{
        display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap",
        padding: "12px 14px", marginBottom: 14, borderRadius: 14,
        background: "var(--ec-accent-soft)", border: "1px solid var(--ec-accent-soft)",
      }}
    >
      <div style={{ flex: 1, minWidth: 200 }}>
        <div style={{ fontSize: 14, fontWeight: 800 }}>{MIND_NUDGE_COPY.title}</div>
        <div style={{ fontSize: 13, color: "var(--ec-text-2, #475569)", marginTop: 2 }}>{MIND_NUDGE_COPY.text}</div>
      </div>
      <button
        type="button"
        onClick={dismiss}
        style={{ minHeight: 36, padding: "0 12px", borderRadius: 10, border: "1px solid var(--ec-border, #E2E8F0)", background: "transparent", color: "var(--ec-text-2, #475569)", fontWeight: 700, cursor: "pointer" }}
      >
        Not now
      </button>
      <Link
        href={pricingHref("pro", "mind-score")}
        style={{ minHeight: 36, display: "inline-flex", alignItems: "center", padding: "0 14px", borderRadius: 10, background: "var(--ec-accent)", color: "var(--ec-on-accent)", fontWeight: 800, fontSize: 13, textDecoration: "none" }}
      >
        {MIND_NUDGE_COPY.cta}
      </Link>
    </div>
  );
}
