"use client";

import Link from "next/link";
import { pricingHref } from "@/features/premium/utils/pricingLink.mjs";
import { canShowPurchaseUI } from "@/config/payments";
import { marketLabel } from "@/features/trade/lib/tradeLimit";

// Shown when a create is refused for exceeding the free allowance.
//
// The fork: offer checkout where checkout exists, and otherwise say plainly
// what happened and what they can do instead. Routing a blocked user into a
// paywall that is compiled out would leave them clicking Save against total
// silence, so this component owns that decision explicitly.
//
// PaywallGate, not SmartPaywall. This imported SmartPaywall directly, which was
// correct when Razorpay was the only processor and canShowPurchaseUI() meant
// "Razorpay is available". Once Play Billing landed, canShowPurchaseUI() became
// true on Android as well — while an Android build aliases SmartPaywall to its
// inert stub, so Android users who hit the limit got an empty dialog. Going
// through PaywallGate is what picks the processor per platform:
//
//   web      Razorpay      android  Play Billing      ios  the fork below
export default function TradeLimitDialog({ open, onClose, quota, requested = null }) {
  if (!open) return null;

  // Only reachable if the free trade limit switch is turned back on.
  // Upgrades go through /pricing (plan picked), never a sheet opened here.
  const label = marketLabel(quota?.market);
  const limit = quota?.limit ?? 2;
  const remaining = quota?.remaining ?? 0;
  const overAsk = requested && remaining > 0 && requested > remaining;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="trade-limit-title"
      onClick={onClose}
      style={{
        position: "fixed", inset: 0, zIndex: 1000,
        background: "rgba(15,25,35,0.55)",
        display: "flex", alignItems: "center", justifyContent: "center",
        // See SmartPaywall: max() so a tall dialog cannot reach under the Island.
        padding: "max(20px, env(safe-area-inset-top, 0px)) max(20px, env(safe-area-inset-right, 0px)) max(20px, env(safe-area-inset-bottom, 0px)) max(20px, env(safe-area-inset-left, 0px))",
      }}
    >
      <div
        onClick={(event) => event.stopPropagation()}
        style={{
          background: "var(--lg-card, #FFFFFF)", borderRadius: 20, padding: 28,
          width: "100%", maxWidth: 460,
          border: "1px solid rgba(226,232,240,0.8)",
          boxShadow: "0 40px 100px -20px rgba(0,0,0,0.35)",
          fontFamily: "var(--ec-font-sans)",
        }}
      >
        <div style={{
          display: "inline-block", fontSize: 11, fontWeight: 800, letterSpacing: "0.06em",
          color: "var(--lg-gold, #B8860B)", background: "rgba(184,134,11,0.12)",
          borderRadius: 999, padding: "4px 10px", marginBottom: 12,
        }}>
          Free plan limit
        </div>

        <h2 id="trade-limit-title" style={{ fontSize: 19, fontWeight: 800, color: "var(--lg-ink, #0F1923)", margin: "0 0 8px" }}>
          {overAsk
            ? `That import needs ${requested} entries`
            : `You've used your ${limit} free ${label} trades`}
        </h2>

        <p style={{ fontSize: 13, color: "var(--lg-sub, #475569)", lineHeight: 1.65, margin: "0 0 8px" }}>
          {overAsk
            ? `Only ${remaining} free ${label} ${remaining === 1 ? "entry" : "entries"} remain, so none of them were saved — nothing is half-imported.`
            : `Free accounts can log ${limit} ${label} trades. Your existing trades and analytics stay fully available to read.`}
        </p>

        <p style={{ fontSize: 13, color: "var(--lg-sub, #475569)", lineHeight: 1.65, margin: "0 0 20px" }}>
          {/* Shown only where no in-app purchase exists — i.e. inside a store
              build — so it must not point at buying elsewhere (App Store 3.1.1). */}
          Upgrades aren&apos;t available right now. Contact support if you think this is wrong.
        </p>

        <button
          type="button"
          onClick={onClose}
          style={{
            width: "100%", padding: 14,
            background: "linear-gradient(135deg, var(--lg-ink, #0F1923) 0%, var(--lg-ink, #1e293b) 100%)",
            color: "var(--lg-card, #FFFFFF)", border: "none", borderRadius: 12,
            fontSize: 14, fontWeight: 800, cursor: "pointer",
            fontFamily: "inherit",
          }}
        >
          Got it
        </button>
        {canShowPurchaseUI() && (
          <Link href={pricingHref("pro", "trade-limit")} onClick={onClose} className="ec-focusable" style={{ display: "block", marginTop: 10, textAlign: "center", fontWeight: 600, color: "var(--ec-accent-text)" }}>
            See plans
          </Link>
        )}
      </div>
    </div>
  );
}
