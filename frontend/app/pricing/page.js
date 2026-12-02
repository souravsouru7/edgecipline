"use client";

// Plans page (build-plan job 3): the three tier cards side by side with the
// strategy copy (promise, value line, features) served by
// GET /trial/paywall-context. Buying always goes through PricingModal →
// PaywallGate, so each platform keeps its own checkout (Razorpay on web,
// Play / App Store in the apps). What each card's button may do comes from
// planCardAction, which mirrors the server's purchase rules.

import { Suspense, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Check } from "lucide-react";
import { useRequireAuth } from "@/features/auth/hooks/useRequireAuth";
import PageHeader from "@/features/shared/components/PageHeader";
import { Placeholder as Skeleton } from "@/features/shared/components/ui";
import { useTrialStatus } from "@/features/shared/hooks/useTrialStatus";
import { planCardAction } from "@/features/premium/utils/planCardAction.mjs";
import { proTasteBanner } from "@/features/premium/utils/proTaste.mjs";
import { foundingBadge, foundingLockLine, foundingOfferLine } from "@/features/premium/utils/foundingMember.mjs";
import { getPaywallContext } from "@/services/api";
import { canShowPurchaseUI } from "@/config/payments";
import { getNativePlatform } from "@/utils/platform";
import PricingModal from "@/components/PricingModal";
import { requestedTier } from "@/features/premium/utils/pricingLink.mjs";

const NEVER_CHANGES = () => () => {};
const UNKNOWN_PLATFORM = () => null;

function PlanCard({ plan, action, highlighted, purchaseAllowed, onChoose }) {
  return (
    <section className={`pr-card${highlighted ? " pr-card--hl" : ""}`} aria-label={`${plan.tierLabel} plan`}>
      <div className="pr-card-top">
        <span className="pr-tier">{plan.tierLabel}</span>
        {action.badge ? (
          <span className={`pr-badge${action.badge === "Current plan" ? " pr-badge--current" : ""}`}>{action.badge}</span>
        ) : highlighted ? (
          <span className="pr-badge">Recommended</span>
        ) : null}
      </div>
      {plan.promise && <p className="pr-promise">{plan.promise}</p>}
      <div className="pr-price">
        <span className="pr-amount">₹{plan.perMonth}</span>
        <span className="pr-per">/month</span>
      </div>
      {plan.valueLine && <p className="pr-value">{plan.valueLine}</p>}

      {purchaseAllowed && (
        <button
          type="button"
          className={`pr-btn${highlighted && !action.disabled ? " pr-btn--primary" : ""}`}
          disabled={action.disabled}
          onClick={() => onChoose(plan.planType)}
        >
          {action.label}
        </button>
      )}
      {action.note && <p className={`pr-note${action.disabled ? " pr-note--warn" : ""}`}>{action.note}</p>}

      {Array.isArray(plan.features) && plan.features.length > 0 && (
        <div className="pr-features">
          <div className="pr-features-head">
            {plan.everythingInLabel ? `Everything in ${plan.everythingInLabel}, plus:` : "Includes:"}
          </div>
          <ul>
            {plan.features.map((line) => (
              <li key={line}>
                <Check size={15} strokeWidth={2.6} aria-hidden="true" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

export default function PricingPage() {
  // useSearchParams needs a Suspense boundary in a static export.
  return <Suspense><PricingContent /></Suspense>;
}

function PricingContent() {
  const { ready } = useRequireAuth();
  // /pricing?plan=pro — every upgrade button sends the plan it was about.
  const askedTier = requestedTier(useSearchParams());
  const trialStatus = useTrialStatus();
  const platform = useSyncExternalStore(NEVER_CHANGES, getNativePlatform, UNKNOWN_PLATFORM);
  // { planType, tier } of the card whose button was tapped.
  const [openPlan, setOpenPlan] = useState(null);
  const purchaseAllowed = canShowPurchaseUI();
  const tasteBanner = proTasteBanner(trialStatus.proTaste);

  const contextQuery = useQuery({
    queryKey: ["paywall", "context"],
    queryFn: getPaywallContext,
    enabled: ready,
    staleTime: 60 * 1000,
    retry: false,
  });
  const ctx = contextQuery.data || null;
  const loading = contextQuery.isLoading;
  const loadError = contextQuery.isError;
  const load = () => contextQuery.refetch();

  const plans = Array.isArray(ctx?.plans) ? ctx.plans : [];
  const founder = ctx?.foundingMember || null;
  const founderBadge = foundingBadge(founder);
  const founderLock = foundingLockLine(founder);
  const founderOffer = founder ? null : foundingOfferLine(ctx?.foundingSeatsLeft, ctx?.foundingOffer);
  const preselected = plans.find((p) => askedTier && p.tier === askedTier)?.planType || ctx?.cta?.planType || null;
  const status = {
    tier: trialStatus.tier,
    tierLabel: trialStatus.tierLabel,
    subscription: trialStatus.subscription,
  };

  return (
    <div className="pr-root ec-app">
      <style>{`
        .pr-root { min-height: 100vh; background: var(--ec-bg); color: var(--ec-text); font-family: var(--ec-font-sans); }
        .pr-root *, .pr-root *::before, .pr-root *::after { box-sizing: border-box; }
        .pr-main { max-width: 1040px; margin: 0 auto; padding: 24px 16px 64px; }
        .pr-title { margin: 0; font-size: 28px; font-weight: 700; letter-spacing: -0.025em; }
        .pr-sub { margin: 6px 0 22px; font-size: 15px; color: var(--ec-text-2); }
        .pr-current { margin: 0 0 18px; font-size: 14px; color: var(--ec-text-2); }
        .pr-taste { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin: 0 0 18px; padding: 14px 16px; border-radius: 14px; background: var(--ec-accent-soft); border: 1px solid var(--ec-accent); }
        .pr-taste-title { font-size: 15px; font-weight: 800; color: var(--ec-accent-text); }
        .pr-taste-text { font-size: 13px; color: var(--ec-text-2); margin-top: 2px; }
        .pr-current b { color: var(--ec-text); }
        .pr-founder { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin: 0 0 18px; }
        .pr-founder-chip { font-size: 12px; font-weight: 800; letter-spacing: 0.03em; padding: 4px 12px; border-radius: 999px; background: linear-gradient(90deg, #F5C542, #E0A526); color: #3B2A00; }
        .pr-founder-text { font-size: 13px; color: var(--ec-text-2); }
        .pr-offer { margin: 0 0 18px; padding: 14px 16px; border-radius: 14px; border: 1px dashed #E0A526; background: rgba(245, 197, 66, 0.1); }
        .pr-offer-title { font-size: 15px; font-weight: 800; }
        .pr-offer-text { font-size: 13px; color: var(--ec-text-2); margin-top: 2px; }
        .pr-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; align-items: start; }
        .pr-card { background: var(--ec-surface); border: 1px solid var(--ec-border); border-radius: 16px; box-shadow: var(--ec-shadow-1); padding: 20px; display: flex; flex-direction: column; gap: 8px; }
        .pr-card--hl { border: 2px solid var(--ec-accent); }
        .pr-card-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
        .pr-tier { font-size: 18px; font-weight: 800; }
        .pr-badge { font-size: 11px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; padding: 3px 10px; border-radius: 999px; background: var(--ec-accent-soft); color: var(--ec-accent-text); white-space: nowrap; }
        .pr-badge--current { background: var(--ec-surface-2, #E2E8F0); color: var(--ec-text-2); }
        .pr-promise { margin: 0; font-size: 15px; font-weight: 700; color: var(--ec-accent-text); }
        .pr-price { display: flex; align-items: baseline; gap: 4px; margin-top: 4px; }
        .pr-amount { font-size: 32px; font-weight: 800; letter-spacing: -0.02em; }
        .pr-per { font-size: 14px; color: var(--ec-text-2); font-weight: 600; }
        .pr-value { margin: 0; font-size: 13px; color: var(--ec-text-2); font-style: italic; }
        .pr-btn { margin-top: 8px; width: 100%; min-height: 44px; border-radius: 12px; border: 1px solid var(--ec-border); background: var(--ec-surface); color: var(--ec-text); font-size: 15px; font-weight: 700; cursor: pointer; }
        .pr-btn--primary { background: var(--ec-accent); border-color: var(--ec-accent); color: #fff; }
        .pr-btn:disabled { cursor: not-allowed; opacity: 0.6; }
        .pr-note { margin: 0; font-size: 12px; color: var(--ec-text-2); }
        .pr-note--warn { color: var(--ec-warning, #92400E); }
        .pr-features { margin-top: 8px; padding-top: 12px; border-top: 1px solid var(--ec-border); }
        .pr-features-head { font-size: 13px; font-weight: 700; margin-bottom: 8px; }
        .pr-features ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
        .pr-features li { display: flex; gap: 8px; font-size: 13px; line-height: 1.4; color: var(--ec-text-2); }
        .pr-features li svg { flex-shrink: 0; margin-top: 2px; color: var(--ec-accent); }
        .pr-empty { padding: 24px; text-align: center; color: var(--ec-text-2); }
        .pr-empty button { margin-top: 10px; }
        .pr-footnote { margin-top: 18px; font-size: 12px; color: var(--ec-text-3); text-align: center; }
      `}</style>

      <PageHeader themed title="Plans" showMarketSwitcher={false} />

      <main className="pr-main">
        <h1 className="pr-title">Choose your plan</h1>
        <p className="pr-sub">Your emotions are costing you money. Pick the plan that helps you stop it.</p>
        <p className="pr-current">
          Not sure? <Link href="/leak-scan" style={{ fontWeight: 700, color: "var(--ec-accent-text)" }}>Run a free Leak Scan</Link> — see what emotions cost you last month.
        </p>

        {tasteBanner ? (
          <div className="pr-taste" role="status">
            <div>
              <div className="pr-taste-title">{tasteBanner.title}</div>
              <div className="pr-taste-text">{tasteBanner.text}</div>
            </div>
            {purchaseAllowed && (
              <button type="button" className="pr-btn pr-btn--primary" style={{ width: "auto", marginTop: 0, padding: "0 18px" }} onClick={() => setOpenPlan({ planType: "pro_monthly", tier: "pro" })}>
                {tasteBanner.cta}
              </button>
            )}
          </div>
        ) : trialStatus.tier && trialStatus.tier !== "free" && (
          <p className="pr-current">You&apos;re on <b>{trialStatus.tierLabel}</b>.</p>
        )}

        {founderBadge && (
          <div className="pr-founder" role="status">
            <span className="pr-founder-chip">{founderBadge}</span>
            {founderLock && <span className="pr-founder-text">{founderLock}</span>}
          </div>
        )}
        {founderOffer && (
          <div className="pr-offer">
            <div className="pr-offer-title">{founderOffer.title}</div>
            <div className="pr-offer-text">{founderOffer.text}</div>
          </div>
        )}

        {loading || !ready ? (
          <div className="pr-grid" aria-busy="true">
            {[0, 1, 2].map((i) => <Skeleton key={i} height={420} radius={16} style={{ display: "block" }} />)}
          </div>
        ) : loadError || plans.length === 0 ? (
          <div className="pr-card pr-empty">
            Plans couldn&apos;t be loaded.
            <button type="button" className="pr-btn" onClick={load}>Try again</button>
          </div>
        ) : (
          <div className="pr-grid">
            {plans.map((plan) => (
              <PlanCard
                key={plan.planType}
                plan={plan}
                action={planCardAction(plan, { status, platform: platform || "web" })}
                highlighted={plan.planType === preselected}
                purchaseAllowed={purchaseAllowed}
                onChoose={(planType) => setOpenPlan({ planType, tier: plan.tier })}
              />
            ))}
          </div>
        )}

        {!purchaseAllowed && plans.length > 0 && (
          <p className="pr-footnote">Purchases aren&apos;t available in this version of the app.</p>
        )}
        {purchaseAllowed && plans.length > 0 && (
          <p className="pr-footnote">Monthly plans · prices include GST · cancel anytime</p>
        )}
      </main>

      {purchaseAllowed && (
        <PricingModal
          isOpen={Boolean(openPlan)}
          initialPlanType={openPlan?.planType || null}
          initialTier={openPlan?.tier || null}
          confirmOnly
          onClose={() => setOpenPlan(null)}
          onSuccess={() => {
            setOpenPlan(null);
            trialStatus.refresh?.();
            load();
          }}
        />
      )}
    </div>
  );
}
