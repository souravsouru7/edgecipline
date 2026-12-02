"use client";

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  createPaymentOrder,
  verifyPayment,
  getPaywallContext,
  recordTrialEvent,
  validateCoupon,
} from "@/services/api";
import { validateEnvironment } from "@/config/environment";
import { canShowRazorpayCheckout } from "@/config/payments";
import FocusTrap from "@/features/shared/components/FocusTrap";
import PremiumWelcome from "@/features/premium/components/PremiumWelcome";
import RecentTradeCards, { LockedInsightTeaser } from "@/features/trade/components/RecentTradeCards";
import { useTrialStatus } from "@/features/shared/hooks/useTrialStatus";
import { planCardAction } from "@/features/premium/utils/planCardAction.mjs";

let razorpayCheckoutPromise = null;

function isNativeAndroidApp() {
  if (typeof window === "undefined") return false;
  const capacitor = window.Capacitor;
  if (!capacitor) return false;
  if (typeof capacitor.getPlatform === "function") {
    return capacitor.getPlatform() === "android";
  }
  return Boolean(capacitor.isNativePlatform?.()) && /Android/i.test(window.navigator?.userAgent || "");
}

function isSandboxCheckout() {
  return isNativeAndroidApp() || !String(process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || "").trim();
}

function loadRazorpayCheckout() {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Checkout is only available in the browser."));
  }
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  if (razorpayCheckoutPromise) return razorpayCheckoutPromise;

  if (process.env.NODE_ENV !== "production" && isSandboxCheckout()) {
    razorpayCheckoutPromise = import("@/utils/mockRazorpay")
      .then(({ injectMockRazorpay }) => {
        injectMockRazorpay();
        if (!window.Razorpay) throw new Error("Sandbox checkout failed to initialize.");
        return window.Razorpay;
      })
      .catch((error) => {
        razorpayCheckoutPromise = null;
        throw error;
      });
    return razorpayCheckoutPromise;
  }

  razorpayCheckoutPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector("script[data-razorpay-checkout='true']");
    if (existing) {
      existing.addEventListener("load", () => resolve(window.Razorpay), { once: true });
      existing.addEventListener("error", () => reject(new Error("Razorpay Checkout could not be loaded.")), { once: true });
      return;
    }

    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.dataset.razorpayCheckout = "true";
    script.onload = () => {
      if (window.Razorpay) resolve(window.Razorpay);
      else reject(new Error("Razorpay Checkout loaded without exposing Razorpay."));
    };
    script.onerror = () => reject(new Error("Razorpay Checkout could not be loaded."));
    document.body.appendChild(script);
  }).catch((error) => {
    razorpayCheckoutPromise = null;
    throw error;
  });

  return razorpayCheckoutPromise;
}

// SmartPaywall — opens after trial expiry OR when a user explicitly upgrades.
// Unlike a generic price card, every label here references the user's own
// progress so the offer feels earned, not extracted.
//
// Props:
//   isOpen     — controls visibility
//   onClose    — callback to dismiss
//   onSuccess  — invoked after Razorpay verifies the payment
//   variant    — "trade-limit" | "upgrade" (default). Adjusts headline copy.

const METRIC_TILES = [
  { key: "disciplineScore",     label: "Your Discipline Score", emptyHint: "Log a trade to start your streak" },
  { key: "tradesLogged",        label: "Trades Logged",         emptyHint: "Add your first trade" },
  { key: "bestSetup",           label: "Best Setup",            emptyHint: "Tag setups to discover yours" },
  { key: "aiInsightsGenerated", label: "AI Insights Generated", emptyHint: "Unlock after trial" },
  { key: "weeklyReports",       label: "Weekly Reports",        emptyHint: "Earn one each Sunday" },
];

function formatTile(key, metrics) {
  if (key === "bestSetup") {
    const bs = metrics?.bestSetup;
    if (bs?.name) return { value: bs.name, sub: `${bs.winRate}% win · ${bs.trades} trades` };
    return null;
  }
  const v = metrics?.[key];
  if (typeof v !== "number" || v <= 0) return null;
  return { value: String(v), sub: null };
}

// `initialTier` + `confirmOnly` (from /pricing?plan=…): the sheet shows only
// that plan — the Plans page already did the choosing; this confirms and pays.
export default function SmartPaywall({ isOpen, onClose, onSuccess, variant = "upgrade", initialPlanType = null, initialTier = null, confirmOnly = false }) {
  const queryClient = useQueryClient();
  const trialStatus = useTrialStatus();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [ctx, setCtx] = useState(null);
  const [ctxLoading, setCtxLoading] = useState(true);
  const [selectedPlanType, setSelectedPlanType] = useState(null);
  // Set on a verified payment so the celebration can replace the paywall
  // instead of the modal just vanishing.
  const [celebrating, setCelebrating] = useState(null);
  const [couponInput, setCouponInput] = useState("");
  const [couponBusy, setCouponBusy] = useState(false);
  const [couponError, setCouponError] = useState("");
  const [appliedQuote, setAppliedQuote] = useState(null);

  // Hard gate. Callers are already guarded, but this is the last line of
  // defence: with payments off there is no purchase surface in the build at
  // all, which is what Apple 3.1.1 and the Play payments policy require.
  //
  // Specifically canShowRazorpayCheckout(), NOT the provider-agnostic
  // canShowPurchaseUI(): that one is now true on Android too (Play Billing),
  // and this component must never render there.
  const purchaseAllowed = canShowRazorpayCheckout();
  const active = isOpen && purchaseAllowed;

  // Razorpay SDK — loads real SDK when key is set, injects sandbox mock otherwise.
  useEffect(() => {
    if (!active) return;
    loadRazorpayCheckout().catch(() => {});
  }, [active]);

  // Personalized context — loaded each time the modal opens.
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setCtxLoading(true);
    setError("");
    getPaywallContext()
      .then((data) => {
        if (cancelled) return;
        setCtx(data);
        // A caller (the Plans page) may open the paywall on a specific card;
        // only honour it when the server actually offers that plan.
        const list = Array.isArray(data?.plans) ? data.plans : [];
        const requested = list.some((plan) => plan.planType === initialPlanType)
          ? initialPlanType
          : list.find((plan) => initialTier && plan.tier === initialTier)?.planType || null;
        setSelectedPlanType(requested || data?.cta?.planType || null);
      })
      .catch(() => { if (!cancelled) setCtx(null); })
      .finally(() => { if (!cancelled) setCtxLoading(false); });
    return () => { cancelled = true; };
  }, [active, initialPlanType, initialTier]);

  // Server-driven catalog; the selection defaults to whatever the paywall
  // context pre-selects so the price on screen is always one the order
  // endpoint will honour.
  const plans = Array.isArray(ctx?.plans) ? ctx.plans : [];
  const confirmTier = confirmOnly ? (plans.find((p) => p.planType === selectedPlanType)?.tier || initialTier) : null;
  const pickerPlans = confirmTier && plans.some((p) => p.tier === confirmTier)
    ? plans.filter((p) => p.tier === confirmTier)
    : plans;
  const selectedPlan =
    plans.find((plan) => plan.planType === selectedPlanType)
    || plans.find((plan) => plan.planType === ctx?.cta?.planType)
    || plans[0]
    || null;

  // What the selected card allows right now (current / upgrade / a lower tier
  // that can only start when the running plan ends / store subscriber). Keeps
  // the Pay button from offering an order the server is certain to refuse.
  const statusForCards = {
    tier: trialStatus.tier,
    tierLabel: trialStatus.tierLabel,
    subscription: trialStatus.subscription,
  };
  const selectedAction = planCardAction(selectedPlan, { status: statusForCards, platform: "web" });

  const payableAmount =
    appliedQuote?.planType === selectedPlan?.planType && Number.isFinite(appliedQuote?.payableAmount)
      ? appliedQuote.payableAmount
      : selectedPlan?.amount;
  const couponDiscount =
    appliedQuote?.planType === selectedPlan?.planType ? Number(appliedQuote?.discountAmount) || 0 : 0;

  useEffect(() => {
    setAppliedQuote(null);
    setCouponError("");
  }, [selectedPlanType]);

  const handlePayment = async () => {
    if (!selectedPlan) {
      setError("Plans couldn't be loaded. Close this and try again.");
      return;
    }
    if (selectedAction.disabled) {
      setError(selectedAction.note || "This plan can't be bought right now.");
      return;
    }
    try {
      setLoading(true);
      setError("");
      recordTrialEvent("paywall_cta_clicked", {
        variant,
        trialEnded: Boolean(ctx?.trialEnded),
      });
      if (variant === "trade-limit") {
        recordTrialEvent("free_nudge_cta_clicked", {
          surface: "trade_limit_paywall",
          provider: "razorpay",
          teaser: ctx?.teaserInsight?.code || null,
        });
      }

      const environment = validateEnvironment();
      const isSandbox = isSandboxCheckout();
      const RazorpayCheckout = await loadRazorpayCheckout();

      // Send the code the server actually quoted, never the raw input: the
      // field may have been edited since Apply, and the price on the button
      // is the quoted one.
      const order = await createPaymentOrder(
        selectedPlan?.planType,
        appliedQuote?.code && appliedQuote.planType === selectedPlan?.planType
          ? appliedQuote.code
          : undefined
      );
      const options = {
        key: isSandbox ? "rzp_sandbox_demo" : environment.razorpayKeyId,
        amount: order.amount,
        currency: order.currency,
        name: "Edgecipline",
        description: selectedPlan
          ? `Edgecipline ${selectedPlan.tierLabel || selectedPlan.label}`
          : (ctx?.cta?.orderableLabel || "Edgecipline plan"),
        image: "/mainlogo1.webp",
        order_id: order.id,
        handler: async (response) => {
          try {
            setLoading(true);
            const result = await verifyPayment({
              razorpay_order_id:   response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature:  response.razorpay_signature,
              planType:            selectedPlan?.planType,
            });
            if (result.success) {
              // useTrialStatus polls every 60s and only refetches on focus,
              // so without this the tab that just paid keeps showing the
              // pre-upgrade paywall state until the next tick.
              queryClient.invalidateQueries({ queryKey: ["trial", "status"] });
              // userProfile has a 10-minute staleTime, so without this the
              // settings page keeps showing "Free / Inactive" for ten minutes
              // after a successful upgrade.
              queryClient.invalidateQueries({ queryKey: ["userProfile"] });
              // The charge went through but entitlement is still settling
              // server-side. Say so plainly and keep the modal open — closing
              // it silently would look like the payment did nothing, and
              // "try again" would charge them twice.
              if (result.pending) {
                setError(result.message || "Payment received — activating your plan. Please don't pay again.");
                return;
              }
              // Celebrate before closing. Dismissing the celebration is what
              // fires onSuccess/onClose, so the paywall never blinks out with
              // no acknowledgement that the money landed.
              setLoading(false);
              setCelebrating({
                planLabel: selectedPlan?.tierLabel
                  ? `${selectedPlan.tierLabel} · Monthly`
                  : selectedPlan?.label || undefined,
                expiresAt: result.expiryDate || null,
              });
              return;
            }
            setError("Payment could not be confirmed. Please try again.");
          } catch (verifyError) {
            setError(verifyError?.message || "Payment verification failed. Please contact support.");
          } finally {
            setLoading(false);
          }
        },
        prefill: {
          name:  (typeof window !== "undefined" && localStorage.getItem("userName"))  || "",
          email: (typeof window !== "undefined" && localStorage.getItem("userEmail")) || "",
        },
        theme: { color: "var(--ec-accent-text)" },
        modal: {
          ondismiss: () => setLoading(false),
        },
      };
      const rzp1 = new RazorpayCheckout(options);
      rzp1.on("payment.failed", (resp = {}) => {
        setLoading(false);
        setError(resp.error?.description || "Payment failed. Please try again.");
      });
      rzp1.open();
    } catch (err) {
      setError(err.message || "Failed to initialize payment");
      setLoading(false);
    }
  };

  const handleClose = () => {
    recordTrialEvent("paywall_dismissed", { variant, trialEnded: Boolean(ctx?.trialEnded) });
    if (typeof onClose === "function") onClose();
  };

  if (celebrating) {
    return (
      <PremiumWelcome
        open
        planLabel={celebrating.planLabel}
        expiresAt={celebrating.expiresAt}
        onClose={() => {
          setCelebrating(null);
          if (typeof onSuccess === "function") onSuccess();
          if (typeof onClose === "function") onClose();
        }}
      />
    );
  }

  if (!active) return null;

  const sandboxMode = isSandboxCheckout();
  const headline =
    ctx?.headline ||
    // The 7-day trial is retired; the paywall is now reached by filling the
    // free trade allowance. The server supplies the real headline — this is
    // only the fallback when that fetch fails.
    (variant === "trade-limit" ? "You've used your free trades" : "Unlock your full edge");
  const subheadline =
    ctx?.subheadline ||
    "Keep improving with AI insights, weekly reports and the coach.";

  const tiles = METRIC_TILES
    .map((t) => ({ ...t, payload: formatTile(t.key, ctx?.metrics) }))
    .filter((t) => t.payload !== null);

  // Trade-limit variant: the user's own live trades + the locked read on
  // them replace the metric grid, which is mostly empty for a two-trade
  // account. Falls back to the grid when no live trades came back.
  const recentTrades = Array.isArray(ctx?.recentTrades) ? ctx.recentTrades : [];
  const personalised = variant === "trade-limit" && recentTrades.length > 0;

  return (
    <div
      style={{
        position: "fixed", inset: 0, zIndex: 1000,
        display: "flex", alignItems: "center", justifyContent: "center",
        background: "var(--ec-overlay)",
        // max(), not a sum: the 20px gutter is already most of what a notch
        // needs, so adding the inset on top would over-pad. This keeps the
        // dialog clear of the Island when it is tall enough to reach the edge
        // (short viewport, landscape) and stays exactly 20px off iOS.
        padding: "max(20px, env(safe-area-inset-top, 0px)) max(20px, env(safe-area-inset-right, 0px)) max(20px, env(safe-area-inset-bottom, 0px)) max(20px, env(safe-area-inset-left, 0px))",
      }}
    >
      <FocusTrap>
        <div
          role="dialog"
          aria-modal="true"
          aria-label="See plans"
          style={{
            background: "var(--ec-surface)",
            // The dialog is a light design; stop the dark app theme from
            // turning its native fields dark (dark text on dark box).
            colorScheme: "light",
            borderRadius: 28,
            width: "100%",
            maxWidth: 520,
            // A short viewport (landscape phone, a small/split desktop
            // window) can't fit headline + metrics + plans + coupon + CTA
            // without this — the dialog used to just run off the bottom of
            // the screen with no way to scroll down to the pay button.
            maxHeight: "min(680px, calc(100vh - 40px))",
            display: "flex",
            flexDirection: "column",
            border: "1px solid var(--ec-border)",
            boxShadow: "0 40px 100px -20px rgba(0,0,0,0.35)",
            position: "relative",
            overflow: "hidden",
            animation: "modalFadeIn 0.4s cubic-bezier(0.16, 1, 0.3, 1)",
            fontFamily: "var(--ec-font-sans)",
          }}
        >
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            style={{
              position: "absolute", top: 20, right: 20,
              background: "var(--ec-surface-2)", border: "none",
              width: 34, height: 34, borderRadius: "50%",
              display: "flex", alignItems: "center", justifyContent: "center",
              cursor: "pointer", color: "var(--ec-text-3)", zIndex: 10,
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>

          {/* Scrolls independently of the close button above, which stays
              pinned to the dialog's corner regardless of scroll position. */}
          <div style={{ padding: "40px 32px 32px", overflowY: "auto", WebkitOverflowScrolling: "touch", minHeight: 0 }}>
            <div style={{
              display: "inline-block",
              padding: "6px 12px",
              background: ctx?.trialEnded ? "var(--ec-loss-soft)" : "var(--ec-accent-soft)",
              color: ctx?.trialEnded ? "var(--ec-loss)" : "var(--ec-accent-text)",
              borderRadius: 99,
              fontSize: 11,
              fontWeight: 800,
              letterSpacing: "0.06em",

              marginBottom: 16,
            }}>
              {ctx?.trialEnded ? "Trial Ended" : variant === "trade-limit" ? "Free plan limit" : "Keep your edge"}
            </div>

            <h2 style={{
              fontSize: 26,
              fontWeight: 800,
              color: "var(--ec-text)",
              margin: 0,
              letterSpacing: "-0.03em",
              lineHeight: 1.2,
            }}>
              {headline}
            </h2>
            <p style={{
              fontSize: 14,
              color: "var(--ec-text-3)",
              lineHeight: 1.55,
              marginTop: 10,
              marginBottom: 24,
            }}>
              {subheadline}
            </p>

            {/* Personalized metric grid — or the user's own trades on the
                trade-limit path */}
            {ctxLoading ? (
              <MetricsSkeleton />
            ) : personalised ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 24 }}>
                <RecentTradeCards trades={recentTrades} compact />
                <LockedInsightTeaser teaser={ctx?.teaserInsight} compact />
              </div>
            ) : tiles.length > 0 ? (
              <div style={{
                display: "grid",
                gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                gap: 10,
                marginBottom: 24,
              }}>
                {tiles.map((t) => (
                  <MetricTile key={t.key} label={t.label} value={t.payload.value} sub={t.payload.sub} />
                ))}
              </div>
            ) : (
              <ColdStartCallout />
            )}

            {/* Price */}
            <div role="radiogroup" aria-label="Choose a plan" style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 18 }}>
              {pickerPlans.map((plan) => {
                const isSelected = plan.planType === selectedPlan?.planType;
                return (
                  <button
                    key={plan.planType}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() => setSelectedPlanType(plan.planType)}
                    style={{
                      textAlign: "left",
                      cursor: "pointer",
                      background: isSelected
                        ? "var(--ec-accent-soft)"
                        : "var(--ec-surface-2)",
                      borderRadius: 16,
                      padding: "14px 16px",
                      border: isSelected ? "2px solid var(--ec-accent)" : "1px solid var(--ec-border)",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 12,
                      transition: "border-color 0.15s, background 0.15s",
                    }}
                  >
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span style={{ fontSize: 13, fontWeight: 800, color: "var(--ec-text)", letterSpacing: "0.01em" }}>
                          {plan.tierLabel || plan.label}
                        </span>
                        {(() => {
                          const badge = planCardAction(plan, { status: statusForCards, platform: "web" }).badge;
                          if (!badge || (badge === "Upgrade" && trialStatus.tier === "free")) return null;
                          const isCurrent = badge === "Current plan";
                          return (
                            <span style={{
                              fontSize: "var(--fs-2xs)", fontWeight: 800, letterSpacing: "0.04em",
                              color: isCurrent ? "var(--ec-text-2)" : "var(--ec-text-2)",
                              background: isCurrent ? "var(--ec-surface-3)" : "var(--ec-surface-2)",
                              borderRadius: 999, padding: "2px 8px",
                            }}>
                              {badge.toUpperCase()}
                            </span>
                          );
                        })()}
                        {plan.savingsPct > 0 && (
                          <span style={{
                            fontSize: "var(--fs-2xs)", fontWeight: 800, letterSpacing: "0.04em",
                            color: "var(--ec-accent-text)", background: "var(--ec-accent-soft)",
                            borderRadius: 999, padding: "2px 8px",
                          }}>
                            SAVE {plan.savingsPct}%
                          </span>
                        )}
                      </div>
                      {plan.promise && (
                        <div style={{ fontSize: 13, fontWeight: 700, color: "var(--ec-accent-text)", marginTop: 2 }}>
                          {plan.promise}
                        </div>
                      )}
                      <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginTop: 4 }}>
                        {plan.listPerMonth && (
                          <span style={{ fontSize: 14, color: "var(--ec-text-3)", fontWeight: 600, textDecoration: "line-through" }}>
                            ₹{plan.listPerMonth}
                          </span>
                        )}
                        <span style={{ fontSize: 26, fontWeight: 800, color: "var(--ec-text)", letterSpacing: "-0.02em" }}>
                          ₹{plan.perMonth}
                        </span>
                        <span style={{ fontSize: 13, color: "var(--ec-text-3)", fontWeight: 600 }}>/month</span>
                      </div>
                      <div style={{ fontSize: 11, color: "var(--ec-text-3)", marginTop: 2 }}>
                        {plan.listAmount && (
                          <span style={{ textDecoration: "line-through", marginRight: 5 }}>₹{plan.listAmount}</span>
                        )}
                        Billed ₹{plan.amount} {plan.days === 30 ? "monthly" : `every ${plan.label}`} · Cancel anytime
                      </div>
                      {plan.valueLine && (
                        <div style={{ fontSize: 11, color: "var(--ec-text-2)", marginTop: 4, fontStyle: "italic" }}>
                          {plan.valueLine}
                        </div>
                      )}
                    </div>
                    <div aria-hidden="true" style={{
                      width: 24, height: 24, borderRadius: 999, flexShrink: 0,
                      border: isSelected ? "none" : "2px solid var(--ec-border)",
                      background: isSelected ? "var(--ec-accent)" : "transparent",
                      display: "flex", alignItems: "center", justifyContent: "center",
                      color: "var(--ec-on-accent)",
                    }}>
                      {isSelected && (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* What the selected plan includes (Strategy PDF Section 3). */}
            {Array.isArray(selectedPlan?.features) && selectedPlan.features.length > 0 && (
              <div style={{
                background: "var(--ec-surface-2)", border: "1px solid var(--ec-border)", borderRadius: 14,
                padding: "12px 14px", marginBottom: 18,
              }}>
                <div style={{ fontSize: 12, fontWeight: 800, color: "var(--ec-text)", marginBottom: 6 }}>
                  {selectedPlan.everythingInLabel
                    ? `Everything in ${selectedPlan.everythingInLabel}, plus:`
                    : `${selectedPlan.tierLabel || selectedPlan.label} includes:`}
                </div>
                <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 4 }}>
                  {selectedPlan.features.map((line) => (
                    <li key={line} style={{ display: "flex", gap: 8, fontSize: 12, color: "var(--ec-text-2)", lineHeight: 1.4 }}>
                      <span aria-hidden="true" style={{ color: "var(--ec-accent-text)", fontWeight: 800 }}>✓</span>
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const code = couponInput.trim();
                if (!code || !selectedPlan) return;
                setCouponBusy(true);
                setCouponError("");
                try {
                  const quote = await validateCoupon(code, selectedPlan.planType);
                  setAppliedQuote(quote);
                } catch (err) {
                  setAppliedQuote(null);
                  setCouponError(err?.message || "This code isn't valid");
                } finally {
                  setCouponBusy(false);
                }
              }}
              style={{ display: "flex", gap: 8, marginBottom: 14 }}
            >
              <input
                type="text"
                value={couponInput}
                onChange={(e) => {
                  setCouponInput(e.target.value);
                  // Editing the field invalidates the applied quote so the
                  // button price cannot drift from what will be charged.
                  setAppliedQuote(null);
                  setCouponError("");
                }}
                placeholder="Have a code?"
                autoCapitalize="characters"
                aria-label="Promotion code"
                style={{
                  flex: 1, padding: "10px 12px", borderRadius: 10,
                  border: "1px solid var(--ec-border)", fontSize: 13, fontWeight: 600,
                  background: "var(--ec-surface-2)", color: "var(--ec-text)", outline: "none",
                }}
              />
              <button
                type="submit"
                disabled={couponBusy || !couponInput.trim()}
                style={{
                  padding: "10px 14px", borderRadius: 10, border: "none",
                  background: "var(--ec-accent)", color: "var(--ec-on-accent)", fontSize: 12, fontWeight: 800,
                  cursor: couponBusy ? "wait" : "pointer", opacity: couponBusy || !couponInput.trim() ? 0.6 : 1,
                }}
              >
                {couponBusy ? "…" : "Apply"}
              </button>
            </form>
            {couponError && (
              <div style={{ color: "var(--ec-loss)", fontSize: 12, fontWeight: 600, marginTop: -8, marginBottom: 12 }}>
                {couponError}
              </div>
            )}
            {couponDiscount > 0 && (
              <div style={{ color: "var(--ec-accent-text)", fontSize: 12, fontWeight: 700, marginTop: -8, marginBottom: 12 }}>
                Code {appliedQuote.code} saves ₹{couponDiscount} — you pay ₹{payableAmount}
              </div>
            )}

            {error && (
              <div style={{
                color: "var(--ec-loss)",
                fontSize: 12,
                marginBottom: 14,
                padding: 10,
                background: "var(--ec-loss-soft)",
                borderRadius: 10,
                border: "1px solid var(--ec-loss-soft)",
                fontWeight: 600,
              }}>
                {error}
              </div>
            )}

            {selectedAction.note && !error && (
              <div role="status" style={{
                color: selectedAction.disabled ? "var(--ec-warning)" : "var(--ec-text-2)",
                fontSize: 12,
                marginBottom: 14,
                padding: 10,
                background: selectedAction.disabled ? "var(--ec-warning-soft)" : "var(--ec-surface-2)",
                borderRadius: 10,
                border: `1px solid ${selectedAction.disabled ? "var(--ec-warning-soft)" : "var(--ec-border)"}`,
                fontWeight: 600,
              }}>
                {selectedAction.note}
              </div>
            )}

            <button
              type="button"
              onClick={handlePayment}
              disabled={loading || !selectedPlan || selectedAction.disabled}
              style={{
                width: "100%",
                padding: 18,
                background: "linear-gradient(135deg, var(--ec-accent) 0%, var(--ec-accent) 100%)",
                color: "var(--ec-accent-text)",
                border: "none",
                borderRadius: 14,
                fontSize: 15,
                fontWeight: 800,
                cursor: loading ? "wait" : (selectedPlan && !selectedAction.disabled ? "pointer" : "not-allowed"),
                letterSpacing: "0.02em",
                boxShadow: "0 16px 36px -10px rgba(15,25,35,0.32)",
                opacity: loading || !selectedPlan || selectedAction.disabled ? 0.7 : 1,
              }}
            >
              {/* The amount rides on the button itself so the figure being
                  charged is on screen at the moment of the click. */}
              {loading
                ? "Processing..."
                : selectedAction.disabled
                  ? selectedAction.label
                  : selectedPlan
                  ? `${ctx?.cta?.label || "Continue improving"} — ₹${payableAmount}`
                  : (ctx?.cta?.label || "Continue improving")}
            </button>

            <div style={{
              marginTop: 16,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              color: "var(--ec-text-3)",
              fontSize: 11,
            }}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
              <span>{sandboxMode ? "Sandbox demo - no real charge" : "Secure payment via Razorpay - Your data stays yours"}</span>
            </div>
          </div>

          <style>{`
            @keyframes modalFadeIn {
              from { opacity: 0; transform: scale(0.95) translateY(12px); }
              to   { opacity: 1; transform: scale(1) translateY(0); }
            }
          `}</style>
        </div>
      </FocusTrap>
    </div>
  );
}

function MetricTile({ label, value, sub }) {
  return (
    <div style={{
      background: "var(--ec-surface)",
      border: "1px solid var(--ec-border)",
      borderRadius: 14,
      padding: "12px 14px",
    }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: "var(--ec-text-3)",}}>
        {label}
      </div>
      <div style={{ fontSize: 22, fontWeight: 800, color: "var(--ec-text)", marginTop: 2, letterSpacing: "-0.02em" }}>
        {value}
      </div>
      {sub && (
        <div style={{ fontSize: 11, color: "var(--ec-text-3)", marginTop: 2 }}>{sub}</div>
      )}
    </div>
  );
}

function MetricsSkeleton() {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10, marginBottom: 24 }}>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} style={{
          height: 70, borderRadius: 14, background: "linear-gradient(90deg, var(--ec-surface-2) 0%, var(--ec-surface-3) 50%, var(--ec-surface-2) 100%)",
          backgroundSize: "200% 100%", animation: "shimmer 1.4s linear infinite",
        }} />
      ))}
      <style>{`@keyframes shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }`}</style>
    </div>
  );
}

// Shown when the user has no measurable activity yet — never make them feel
// like they're being charged for something they didn't earn. Reframe the
// offer as "this is what's waiting".
function ColdStartCallout() {
  return (
    <div style={{
      background: "var(--ec-surface-2)",
      border: "1px dashed var(--ec-border)",
      borderRadius: 14,
      padding: 16,
      marginBottom: 24,
      color: "var(--ec-text-2)",
      fontSize: 13,
      lineHeight: 1.55,
    }}>
      You haven&apos;t logged enough data yet — but a paid plan unlocks the moment you do:
      AI screenshot extractions, weekly behavioral recaps, and your personal
      Trading DNA. Start with a single trade and see the difference.
    </div>
  );
}
