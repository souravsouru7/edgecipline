"use client";

// Plans page: Free + the three paid tier cards, a "Compare all features"
// table and a short FAQ. Every number, feature line and table cell is served
// by GET /trial/paywall-context (built from the backend entitlement matrix),
// so the page can never promise more than the server gives. Buying always
// goes through PricingModal → PaywallGate, so each platform keeps its own
// checkout (Razorpay on web, Play / App Store in the apps). What each card's
// button may do comes from planCardAction, which mirrors the server's
// purchase rules. Styles: app/design-system.css (.pr-*).

import { Suspense, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Check, ChevronDown, Minus, ScanSearch, ShieldCheck, Sparkles } from "lucide-react";
import { useRequireAuth } from "@/features/auth/hooks/useRequireAuth";
import PageHeader from "@/features/shared/components/PageHeader";
import { Placeholder as Skeleton, SegmentedControl } from "@/features/shared/components/ui";
import { useTrialStatus } from "@/features/shared/hooks/useTrialStatus";
import { planCardAction } from "@/features/premium/utils/planCardAction.mjs";
import { proTasteBanner } from "@/features/premium/utils/proTaste.mjs";
import { foundingBadge, foundingLockLine, foundingMemberVisible, foundingOfferLine } from "@/features/premium/utils/foundingMember.mjs";
import { cardItems, comparisonCell, freeCardAction, perDayChip, seatsProgress } from "@/features/premium/utils/pricingView.mjs";
import { getPaywallContext } from "@/services/api";
import { canShowPurchaseUI } from "@/config/payments";
import { getNativePlatform } from "@/utils/platform";
import PricingModal from "@/components/PricingModal";
import { requestedTier } from "@/features/premium/utils/pricingLink.mjs";

const NEVER_CHANGES = () => () => {};
const UNKNOWN_PLATFORM = () => null;

const FAQ = [
  {
    q: "Can I cancel anytime?",
    a: "Yes. Plans are monthly. Cancel whenever you like and you keep your plan until the end of the month you paid for.",
  },
  {
    q: "Is GST included?",
    a: "Yes. The price you see is the price you pay — GST is already included.",
  },
  {
    q: "What happens to my trades if I stop paying?",
    a: "Nothing is deleted. You move to Free, all your trades and reports stay, and you can export everything as CSV at any time.",
  },
  {
    q: "Can I switch plans later?",
    a: "Yes. Upgrade any time and the new features unlock straight away. On the web you can move to a lower plan when your current month ends.",
  },
];

function PlanCard({ plan, action, highlighted, purchaseAllowed, onChoose }) {
  const items = cardItems(plan);
  const perDay = perDayChip(plan);
  const isFree = plan.tier === "free";
  const showButton = isFree || purchaseAllowed;
  const blocked = !isFree && !purchaseAllowed;

  return (
    <section
      className={`pr-card${highlighted ? " pr-card--hl" : ""}${plan.current ? " pr-card--current" : ""}`}
      aria-label={`${plan.tierLabel} plan`}
    >
      {highlighted && (
        <div className="pr-ribbon">
          <Sparkles size={12} aria-hidden="true" /> Recommended for you
        </div>
      )}

      <div className="pr-card-top">
        <h2 className="pr-tier">{plan.tierLabel}</h2>
        {action.badge && (
          <span className={`pr-badge${action.badge === "Current plan" ? " pr-badge--current" : ""}`}>{action.badge}</span>
        )}
      </div>
      {plan.promise && <p className="pr-promise">{plan.promise}</p>}

      <div className="pr-price">
        <span className="pr-amount">₹{plan.perMonth}</span>
        <span className="pr-per">{isFree ? "forever" : "/month"}</span>
        {perDay && <span className="pr-perday">{perDay}</span>}
      </div>
      {plan.valueLine && <p className="pr-value">{plan.valueLine}</p>}

      {showButton ? (
        <button
          type="button"
          className={`pr-btn${highlighted && !action.disabled ? " pr-btn--primary" : ""}`}
          disabled={action.disabled}
          onClick={() => onChoose(plan.planType)}
        >
          {action.label}
        </button>
      ) : blocked ? (
        <button type="button" className="pr-btn" disabled title="Purchases aren't available in this version of the app">
          Not available in this app
        </button>
      ) : null}
      {action.note && <p className={`pr-note${action.disabled ? " pr-note--warn" : ""}`}>{action.note}</p>}

      {items.length > 0 && (
        <div className="pr-features">
          <div className="pr-features-head">
            {plan.everythingInLabel ? `Everything in ${plan.everythingInLabel}, plus` : "What you get"}
          </div>
          <ul>
            {items.map((item) => (
              <li key={item.title}>
                <span className="pr-check" aria-hidden="true"><Check size={12} strokeWidth={3} /></span>
                <span>
                  <span className={item.detail ? "pr-item-title" : "pr-item-plain"}>{item.title}</span>
                  {item.detail && <span className="pr-item-detail"> — {item.detail}</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function Cell({ value }) {
  const cell = comparisonCell(value);
  if (cell.kind === "yes") return <Check size={16} strokeWidth={2.6} className="pr-cmp-yes" aria-label="Included" />;
  if (cell.kind === "no") return <Minus size={16} className="pr-cmp-no" aria-label="Not included" />;
  return <span className="pr-cmp-text">{cell.text}</span>;
}

function Comparison({ comparison, highlightTier, currentTier }) {
  const [mobileTier, setMobileTier] = useState(highlightTier || "pro");
  if (!comparison?.groups?.length) return null;
  const tiers = comparison.tiers;

  return (
    <section className="pr-compare" aria-labelledby="pr-compare-title">
      <h2 id="pr-compare-title" className="pr-section-title">Compare all features</h2>

      {/* Phone: one tier at a time. */}
      <div className="pr-compare-tabs">
        <SegmentedControl
          label="Plan to compare"
          mode="tabs"
          block
          value={mobileTier}
          onChange={setMobileTier}
          options={tiers.map((t) => ({ value: t.tier, label: t.label }))}
        />
      </div>

      <div className="pr-table-wrap">
        <table className="pr-table" data-mobile-tier={mobileTier}>
          <thead>
            <tr>
              <th scope="col" className="pr-table-feature"><span className="pr-sr-only">Feature</span></th>
              {tiers.map((t) => (
                <th
                  key={t.tier}
                  scope="col"
                  data-tier={t.tier}
                  className={`${t.tier === highlightTier ? "is-hl" : ""}${t.tier === mobileTier ? " is-mobile" : ""}`}
                >
                  {t.label}
                  {t.tier === currentTier && <span className="pr-th-you">You</span>}
                </th>
              ))}
            </tr>
          </thead>
          {comparison.groups.map((g) => (
            <tbody key={g.group}>
              <tr className="pr-group-row">
                <th scope="colgroup" colSpan={tiers.length + 1}>{g.group}</th>
              </tr>
              {g.rows.map((r) => (
                <tr key={r.label}>
                  <th scope="row" className="pr-table-feature">{r.label}</th>
                  {tiers.map((t) => (
                    <td
                      key={t.tier}
                      data-tier={t.tier}
                      className={`${t.tier === highlightTier ? "is-hl" : ""}${t.tier === mobileTier ? " is-mobile" : ""}`}
                    >
                      <Cell value={r.values[t.tier]} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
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

  const paidPlans = Array.isArray(ctx?.plans) ? ctx.plans : [];
  const plans = ctx?.freeCard ? [ctx.freeCard, ...paidPlans] : paidPlans;
  // Hidden until NEXT_PUBLIC_SHOW_FOUNDING_MEMBER=true (badge, lock line, offer and seats meter).
  const founder = foundingMemberVisible() ? ctx?.foundingMember || null : null;
  const founderBadge = foundingBadge(founder);
  const founderLock = foundingLockLine(founder);
  const founderOffer = founder || !foundingMemberVisible() ? null : foundingOfferLine(ctx?.foundingSeatsLeft, ctx?.foundingOffer);
  const seats = seatsProgress(ctx?.foundingSeatsLeft, ctx?.foundingOffer);
  // Pro is the recommended plan unless a link asked for another one (?plan=elite).
  const preselected = paidPlans.find((p) => askedTier && p.tier === askedTier)?.planType
    || paidPlans.find((p) => p.tier === "pro")?.planType
    || ctx?.cta?.planType
    || null;
  const highlightTier = paidPlans.find((p) => p.planType === preselected)?.tier || null;
  const currentTier = trialStatus.tier || ctx?.tier || "free";
  const status = {
    tier: trialStatus.tier,
    tierLabel: trialStatus.tierLabel,
    subscription: trialStatus.subscription,
  };

  return (
    <div className="pr-root ec-app">
      <PageHeader themed title="Plans" showMarketSwitcher={false} />

      <main className="pr-main">
        <header className="pr-hero">
          <span className="pr-eyebrow">Plans &amp; pricing</span>
          <h1 className="pr-title">Your emotions are costing you money.</h1>
          <p className="pr-sub">Start free. Upgrade when you want Edgecipline to show you exactly where — and help you stop it.</p>
          <div className="pr-hero-row">
            {trialStatus.tierLabel && (
              <span className="pr-you">You&apos;re on <b>{trialStatus.tierLabel}</b></span>
            )}
            <Link href="/leak-scan" className="pr-pill">
              <ScanSearch size={15} aria-hidden="true" /> {!trialStatus.loading && currentTier === "free" ? "Not sure? Run a free Leak Scan" : "Run a Leak Scan"}
            </Link>
          </div>
        </header>

        {tasteBanner && (
          <div className="pr-taste" role="status">
            <div>
              <div className="pr-taste-title">{tasteBanner.title}</div>
              <div className="pr-taste-text">{tasteBanner.text}</div>
            </div>
            {purchaseAllowed && (
              <button type="button" className="pr-btn pr-btn--primary pr-btn--inline" onClick={() => setOpenPlan({ planType: "pro_monthly", tier: "pro" })}>
                {tasteBanner.cta}
              </button>
            )}
          </div>
        )}

        {founderBadge && (
          <div className="pr-founder" role="status">
            <span className="pr-founder-chip">{founderBadge}</span>
            {founderLock && <span className="pr-founder-text">{founderLock}</span>}
          </div>
        )}
        {founderOffer && (
          <div className="pr-offer">
            <div className="pr-offer-copy">
              <div className="pr-offer-title">{founderOffer.title}</div>
              <div className="pr-offer-text">{founderOffer.text}</div>
            </div>
            {seats && (
              <div className="pr-offer-meter" aria-label={`${seats.taken} of ${seats.total} spots taken`}>
                <div className="pr-offer-bar"><span style={{ width: `${seats.pct}%` }} /></div>
                <div className="pr-offer-count">{seats.left} of {seats.total} left</div>
              </div>
            )}
          </div>
        )}

        {loading || !ready ? (
          <div className="pr-grid" aria-busy="true">
            {[0, 1, 2, 3].map((i) => <Skeleton key={i} height={520} radius={20} style={{ display: "block" }} />)}
          </div>
        ) : loadError || paidPlans.length === 0 ? (
          <div className="pr-card pr-empty">
            Plans couldn&apos;t be loaded.
            <button type="button" className="pr-btn" onClick={load}>Try again</button>
          </div>
        ) : (
          <>
            <div className={`pr-grid pr-grid--${plans.length}`}>
              {plans.map((plan) => (
                <PlanCard
                  key={plan.tier}
                  plan={plan}
                  action={plan.tier === "free"
                    ? freeCardAction(plan)
                    : planCardAction(plan, { status, platform: platform || "web" })}
                  highlighted={Boolean(plan.planType) && plan.planType === preselected}
                  purchaseAllowed={purchaseAllowed}
                  onChoose={(planType) => setOpenPlan({ planType, tier: plan.tier })}
                />
              ))}
            </div>

            <div className="pr-trust">
              <span><ShieldCheck size={15} aria-hidden="true" /> Prices include GST</span>
              <span><Check size={15} aria-hidden="true" /> Cancel anytime</span>
              <span><Check size={15} aria-hidden="true" /> Your data stays yours</span>
            </div>
            {!purchaseAllowed && (
              <p className="pr-footnote">Purchases aren&apos;t available in this version of the app.</p>
            )}

            <Comparison comparison={ctx?.comparison} highlightTier={highlightTier} currentTier={currentTier} />

            <section className="pr-faq" aria-labelledby="pr-faq-title">
              <h2 id="pr-faq-title" className="pr-section-title">Questions</h2>
              {FAQ.map((f) => (
                <details key={f.q} className="pr-faq-item">
                  <summary>
                    <span>{f.q}</span>
                    <ChevronDown size={18} aria-hidden="true" />
                  </summary>
                  <p>{f.a}</p>
                </details>
              ))}
            </section>
          </>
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
