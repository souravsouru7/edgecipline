"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getAppStoreConfig,
  verifyAppStorePurchase,
  restoreAppStorePurchases,
  getPaywallContext,
  recordTrialEvent,
} from "@/services/api";
import {
  isIOSApp,
  isStoreKitAvailable,
  getStoreKitProducts,
  startStoreKitPurchase,
  finishStoreKitTransaction,
  restoreStoreKitPurchases,
  openStoreKitManageSubscriptions,
  onStoreKitTransactionUpdated,
} from "@/plugins/EdgeStoreKitPlugin";
import FocusTrap from "@/features/shared/components/FocusTrap";
import RecentTradeCards, { LockedInsightTeaser } from "@/features/trade/components/RecentTradeCards";
import PremiumWelcome from "@/features/premium/components/PremiumWelcome";
import {
  PRODUCT_LABELS,
  isLowerTier,
  preselectProduct,
  selectSellableProducts,
  tierForProduct,
} from "@/features/premium/utils/appStorePlan.mjs";

// The iPhone paywall. Apple In-App Purchase only — this component must never
// reference any other payment processor or mention buying elsewhere (App Store
// Guidelines 3.1.1 and 3.1.3).
//
// Prices come from StoreKit, localised, at runtime. Nothing is hard-coded and
// nothing is sent from our backend.
//
// What Guideline 3.1.2 requires on the purchase screen, all present below:
// the plan title and length, the price, that it auto-renews and how to cancel,
// a Restore Purchases control, and links to the Terms of Use and Privacy Policy.

const PHASE = {
  LOADING: "loading",
  READY: "ready",
  UNAVAILABLE: "unavailable",
  PURCHASING: "purchasing",
  VERIFYING: "verifying",
  PENDING: "pending",
  RESTORING: "restoring",
  ERROR: "error",
};

const GREEN = "var(--ec-accent)";

// Plan order, labels and tiers live in features/premium/utils/appStorePlan.mjs
// (Starter / Pro / Elite monthly; legacy 3/6-month recognised, never sold).

function periodText(period) {
  if (!period?.unit) return "";
  const value = Number(period.value) || 1;
  const unit = value === 1 ? period.unit : `${period.unit}s`;
  return value === 1 ? `per ${unit}` : `every ${value} ${unit}`;
}

export default function AppStorePaywall({ isOpen, onClose, onSuccess, variant = "upgrade", initialTier = null, confirmOnly = false }) {
  const queryClient = useQueryClient();
  const [phase, setPhase] = useState(PHASE.LOADING);
  const [error, setError] = useState("");
  const [products, setProducts] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [config, setConfig] = useState(null);
  const [ctx, setCtx] = useState(null);
  const [celebrating, setCelebrating] = useState(null);

  const mountedRef = useRef(true);
  const verifyingRef = useRef(false);

  const active = isOpen && isIOSApp();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const markPremium = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["trial", "status"] });
    queryClient.invalidateQueries({ queryKey: ["userProfile"] });
  }, [queryClient]);

  // ─── Verification ────────────────────────────────────────────────────────

  const verifyAndFinish = useCallback(
    async ({ signedTransaction, transactionId }) => {
      if (verifyingRef.current) return;
      verifyingRef.current = true;
      try {
        setPhase(PHASE.VERIFYING);
        setError("");
        const result = await verifyAppStorePurchase({ signedTransaction });
        // Recorded server-side; only now tell StoreKit it is delivered. If
        // anything above threw, the transaction stays unfinished and StoreKit
        // redelivers it on the next launch — the purchase cannot be lost.
        await finishStoreKitTransaction(transactionId);
        if (!mountedRef.current) return;
        markPremium();
        if (result?.premium || result?.subscription?.entitled) {
          setCelebrating({ expiresAt: result?.expiresAt || null });
          return;
        }
        setPhase(PHASE.ERROR);
        setError("Apple hasn't confirmed this subscription yet. Reopen the app in a few minutes — you won't be charged twice.");
      } catch (err) {
        if (!mountedRef.current) return;
        setPhase(PHASE.ERROR);
        setError(
          err?.message ||
            "We couldn't confirm your purchase. Please don't buy again — reopen the app shortly and it will be restored automatically."
        );
      } finally {
        verifyingRef.current = false;
      }
    },
    [markPremium]
  );

  // ─── Restore ─────────────────────────────────────────────────────────────

  const handleRestore = useCallback(async () => {
    try {
      setPhase(PHASE.RESTORING);
      setError("");
      const { transactions } = await restoreStoreKitPurchases();
      if (!transactions?.length) {
        setPhase(PHASE.READY);
        setError("No active Edgecipline subscription was found for this Apple ID.");
        return;
      }
      const result = await restoreAppStorePurchases(transactions);
      if (!mountedRef.current) return;
      markPremium();
      if (result?.premium) {
        setCelebrating({ expiresAt: result?.expiresAt || null });
        return;
      }
      setPhase(PHASE.READY);
      const ownedElsewhere = (result?.results || []).some(
        (r) => r?.errorCode === "APP_STORE_PURCHASE_OWNED_ELSEWHERE" || r?.errorCode === "APP_STORE_ACCOUNT_MISMATCH"
      );
      setError(
        ownedElsewhere
          ? "This Apple ID's subscription is linked to a different Edgecipline account. Sign in with that account to use it."
          : "We found a purchase but it isn't currently active. If you believe this is wrong, contact support."
      );
    } catch (err) {
      if (!mountedRef.current) return;
      setPhase(PHASE.READY);
      setError(err?.message || "Restore failed. Check your connection and try again.");
    }
  }, [markPremium]);

  // ─── Load catalogue ──────────────────────────────────────────────────────

  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;

    (async () => {
      try {
        setPhase(PHASE.LOADING);
        setError("");

        const availability = await isStoreKitAvailable();
        if (cancelled) return;
        if (!availability?.available) {
          setPhase(PHASE.UNAVAILABLE);
          setError("Purchases are turned off on this device. You can allow them in Settings › Screen Time.");
          return;
        }

        const storeConfig = await getAppStoreConfig();
        if (cancelled) return;
        if (!storeConfig?.available || !storeConfig?.appAccountToken) {
          setPhase(PHASE.UNAVAILABLE);
          setError("In-app purchases are temporarily unavailable. Please try again later.");
          return;
        }
        setConfig(storeConfig);

        const { products: storeProducts } = await getStoreKitProducts(storeConfig.productIds);
        if (cancelled) return;
        // Only what the server sells and StoreKit really returned — a product
        // not yet in App Store Connect just doesn't appear.
        const ordered = selectSellableProducts(storeProducts, storeConfig.productIds);

        if (!ordered.length) {
          setPhase(PHASE.UNAVAILABLE);
          setError("No subscription options are available right now. Please try again later.");
          return;
        }
        setProducts(ordered);
        const current = storeConfig.currentSubscription?.entitled ? storeConfig.currentSubscription.productId : null;
        // /pricing?plan=… asked for a tier: start on it.
        const wanted = initialTier ? ordered.find((p) => tierForProduct(p.productId) === initialTier) : null;
        setSelectedId((wanted || preselectProduct(ordered, current) || ordered[0]).productId);
        setPhase(PHASE.READY);
      } catch (err) {
        if (cancelled) return;
        setPhase(PHASE.ERROR);
        setError(err?.message || "Couldn't load subscription options. Check your connection.");
      }
    })();

    getPaywallContext()
      .then((data) => {
        if (!cancelled) setCtx(data);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [active]);

  // Purchases that complete outside the sheet's promise: Ask to Buy approved
  // later, or a transaction left unfinished by a previous launch.
  useEffect(() => {
    if (!active) return undefined;
    let handle;
    let cancelled = false;
    const subscription = onStoreKitTransactionUpdated((event) => {
      if (!mountedRef.current || !event?.signedTransaction) return;
      verifyAndFinish(event);
    });
    Promise.resolve(subscription)
      .then((h) => {
        if (cancelled) h?.remove?.();
        else handle = h;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      handle?.remove?.();
    };
  }, [active, verifyAndFinish]);

  const selected = products.find((p) => p.productId === selectedId) || products[0] || null;
  // The live App Store plan (server's view), for "Current plan" and the
  // lower-tier note. Apple applies a lower tier at the next renewal.
  const currentProductId = config?.currentSubscription?.entitled ? config.currentSubscription.productId : null;
  const isCurrentSelected = Boolean(currentProductId && selected?.productId === currentProductId);
  const isLowerSelected = Boolean(selected && isLowerTier(currentProductId, selected.productId));
  // Strategy copy (promise, features) per tier, from paywall-context.
  const cardByTier = Object.fromEntries(
    (Array.isArray(ctx?.plans) ? ctx.plans : []).map((card) => [card.tier, card])
  );
  const selectedCard = cardByTier[tierForProduct(selected?.productId)] || null;

  const handleSubscribe = useCallback(async () => {
    if (!selected || !config) return;
    // Already subscribed to exactly this plan: nothing to buy.
    if (isCurrentSelected) return;
    if (phase === PHASE.PURCHASING || phase === PHASE.VERIFYING) return;
    try {
      setPhase(PHASE.PURCHASING);
      setError("");
      recordTrialEvent("paywall_cta_clicked", { variant, provider: "app_store" });
      if (variant === "trade-limit") {
        recordTrialEvent("free_nudge_cta_clicked", {
          surface: "trade_limit_paywall",
          provider: "app_store",
          teaser: ctx?.teaserInsight?.code || null,
        });
      }

      // Switching between plans needs nothing special: all three share one
      // subscription group, so StoreKit treats a different one as a plan change.
      const result = await startStoreKitPurchase({
        productId: selected.productId,
        appAccountToken: config.appAccountToken,
      });

      if (result?.status === "purchased") {
        await verifyAndFinish(result);
        return;
      }
      if (result?.status === "pending") {
        setPhase(PHASE.PENDING);
        return;
      }
      // Cancelled: not an error.
      setPhase(PHASE.READY);
    } catch (err) {
      setPhase(PHASE.ERROR);
      setError(err?.message || "The purchase couldn't be completed. Please try again.");
    }
  }, [selected, config, phase, variant, ctx, verifyAndFinish, isCurrentSelected]);

  const handleClose = useCallback(() => {
    recordTrialEvent("paywall_dismissed", { variant, provider: "app_store" });
    if (typeof onClose === "function") onClose();
  }, [onClose, variant]);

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

  const busy = phase === PHASE.PURCHASING || phase === PHASE.VERIFYING || phase === PHASE.RESTORING;
  const headline = ctx?.headline || "Unlock your full edge";
  const subheadline =
    ctx?.subheadline || "AI insights, weekly reports and the coach.";

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "var(--ec-overlay)",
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
            borderRadius: 28,
            width: "100%",
            maxWidth: 520,
            maxHeight: "min(720px, calc(100vh - 40px))",
            display: "flex",
            flexDirection: "column",
            border: "1px solid var(--ec-border)",
            boxShadow: "0 40px 100px -20px rgba(0,0,0,0.35)",
            position: "relative",
            overflow: "hidden",
            fontFamily: "var(--ec-font-sans)",
          }}
        >
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            disabled={busy}
            style={{
              position: "absolute",
              top: 20,
              right: 20,
              background: "var(--ec-surface-2)",
              border: "none",
              width: 34,
              height: 34,
              borderRadius: "50%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: busy ? "default" : "pointer",
              opacity: busy ? 0.5 : 1,
              color: "var(--ec-text-3)",
              zIndex: 10,
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>

          <div style={{ padding: "40px 32px 28px", overflowY: "auto", WebkitOverflowScrolling: "touch", minHeight: 0 }}>
            <div
              style={{
                display: "inline-block",
                padding: "6px 12px",
                background: "var(--ec-accent-soft)",
                color: GREEN,
                borderRadius: 99,
                fontSize: 11,
                fontWeight: 800,
                letterSpacing: "0.06em",

                marginBottom: 16,
              }}
            >
              {variant === "trade-limit" ? "Free plan limit" : "Keep your edge"}
            </div>

            <h2 style={{ fontSize: 26, fontWeight: 800, color: "var(--ec-text)", margin: 0, letterSpacing: "-0.03em", lineHeight: 1.2 }}>
              {headline}
            </h2>
            <p style={{ fontSize: 14, color: "var(--ec-text-3)", lineHeight: 1.55, marginTop: 10, marginBottom: 24 }}>
              {subheadline}
            </p>

            {variant === "trade-limit" && Array.isArray(ctx?.recentTrades) && ctx.recentTrades.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 20 }}>
                <RecentTradeCards trades={ctx.recentTrades} compact />
                <LockedInsightTeaser teaser={ctx?.teaserInsight} compact />
              </div>
            )}

            {phase === PHASE.LOADING && <PaywallSkeleton />}

            {phase === PHASE.PENDING && (
              <StatusPanel
                tone="info"
                title="Waiting for approval"
                body="This purchase needs approval (for example Ask to Buy). Your plan unlocks automatically once it's approved — you won't be charged twice."
              />
            )}

            {phase === PHASE.UNAVAILABLE && <StatusPanel tone="warn" title="Purchases unavailable" body={error} />}

            {products.length > 0 && phase !== PHASE.PENDING && phase !== PHASE.UNAVAILABLE && (
              <div role="radiogroup" aria-label="Choose a plan" style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 18 }}>
                {(confirmOnly && initialTier && products.some((p) => tierForProduct(p.productId) === initialTier)
                  ? products.filter((p) => tierForProduct(p.productId) === initialTier)
                  : products
                ).map((product) => {
                  const isSelected = product.productId === selected?.productId;
                  return (
                    <button
                      key={product.productId}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      disabled={busy}
                      onClick={() => setSelectedId(product.productId)}
                      style={{
                        textAlign: "left",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 12,
                        padding: "14px 16px",
                        borderRadius: 16,
                        cursor: busy ? "default" : "pointer",
                        border: isSelected ? `2px solid ${GREEN}` : "1px solid var(--ec-border)",
                        background: isSelected ? "var(--ec-accent-soft)" : "var(--ec-surface)",
                      }}
                    >
                      <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                        <span style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <span style={{ fontSize: 15, fontWeight: 700, color: "var(--ec-text)" }}>
                            {PRODUCT_LABELS[product.productId] || product.displayName}
                          </span>
                          {product.productId === currentProductId && (
                            <span style={{
                              fontSize: "var(--fs-2xs)", fontWeight: 800,
                              color: GREEN, background: "var(--ec-accent-soft)", borderRadius: 999, padding: "3px 8px", whiteSpace: "nowrap",
                            }}>
                              Current plan
                            </span>
                          )}
                        </span>
                        {cardByTier[tierForProduct(product.productId)]?.promise && (
                          <span style={{ fontSize: 12, fontWeight: 600, color: GREEN }}>
                            {cardByTier[tierForProduct(product.productId)].promise}
                          </span>
                        )}
                        <span style={{ fontSize: 12, color: "var(--ec-text-3)", marginTop: 2 }}>
                          Auto-renews {periodText(product.period)}
                        </span>
                      </span>
                      <span style={{ fontSize: 16, fontWeight: 800, color: "var(--ec-text)", whiteSpace: "nowrap" }}>
                        {product.displayPrice}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* What the selected tier includes (Strategy PDF Section 3). */}
            {Array.isArray(selectedCard?.features) && selectedCard.features.length > 0
              && phase !== PHASE.PENDING && phase !== PHASE.UNAVAILABLE && (
              <div style={{ background: "var(--ec-surface-2)", border: "1px solid var(--ec-border)", borderRadius: 14, padding: "12px 14px", marginBottom: 16 }}>
                <div style={{ fontSize: 12, fontWeight: 800, color: "var(--ec-text)", marginBottom: 6 }}>
                  {selectedCard.everythingInLabel
                    ? `Everything in ${selectedCard.everythingInLabel}, plus:`
                    : `${selectedCard.tierLabel} includes:`}
                </div>
                <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 4 }}>
                  {selectedCard.features.map((line) => (
                    <li key={line} style={{ display: "flex", gap: 8, fontSize: 12, color: "var(--ec-text-2)", lineHeight: 1.4 }}>
                      <span aria-hidden="true" style={{ color: GREEN, fontWeight: 800 }}>✓</span>
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {isLowerSelected && !busy && (
              <p role="status" style={{ fontSize: 12, color: "var(--ec-warning)", background: "var(--ec-warning-soft)", border: "1px solid var(--ec-warning-soft)", borderRadius: 12, padding: "10px 12px", lineHeight: 1.5, margin: "0 0 12px" }}>
                {`${PRODUCT_LABELS[selected.productId]} starts when your current plan renews. You keep ${PRODUCT_LABELS[currentProductId] || "your current plan"} until then.`}
              </p>
            )}

            {error && phase !== PHASE.UNAVAILABLE && phase !== PHASE.PENDING && (
              <p
                role="alert"
                style={{
                  fontSize: 13,
                  color: "var(--ec-loss)",
                  background: "var(--ec-loss-soft)",
                  borderRadius: 12,
                  padding: "10px 12px",
                  marginBottom: 14,
                  lineHeight: 1.5,
                }}
              >
                {error}
              </p>
            )}

            {phase !== PHASE.UNAVAILABLE && phase !== PHASE.PENDING && (
              <button
                type="button"
                onClick={handleSubscribe}
                disabled={busy || !selected || isCurrentSelected}
                style={{
                  width: "100%",
                  padding: "15px 20px",
                  borderRadius: 16,
                  border: "none",
                  background: busy || !selected || isCurrentSelected ? "var(--ec-surface-3)" : GREEN,
                  color: "var(--ec-on-accent)",
                  fontSize: 15,
                  fontWeight: 800,
                  cursor: busy || !selected || isCurrentSelected ? "default" : "pointer",
                }}
              >
                {phase === PHASE.VERIFYING
                  ? "Confirming your subscription…"
                  : phase === PHASE.PURCHASING
                    ? "Opening the App Store…"
                    : isCurrentSelected
                      ? "This is your current plan"
                    : selected && currentProductId
                      ? `Switch to ${PRODUCT_LABELS[selected.productId]} · ${selected.displayPrice}`
                    : selected
                      ? `Subscribe · ${selected.displayPrice}`
                      : "Subscribe"}
              </button>
            )}

            <button
              type="button"
              onClick={handleRestore}
              disabled={busy}
              style={{
                width: "100%",
                marginTop: 10,
                padding: "12px 20px",
                borderRadius: 16,
                border: "1px solid var(--ec-border)",
                background: "var(--ec-surface)",
                color: "var(--ec-text-2)",
                fontSize: 14,
                fontWeight: 700,
                cursor: busy ? "default" : "pointer",
              }}
            >
              {phase === PHASE.RESTORING ? "Restoring…" : "Restore purchases"}
            </button>

            {/* Guideline 3.1.2 auto-renewal disclosure. */}
            <p style={{ fontSize: 11, color: "var(--ec-text-3)", lineHeight: 1.55, marginTop: 14, textAlign: "center" }}>
              Billed to your Apple ID at confirmation of purchase. The subscription renews
              automatically at the same price unless auto-renew is turned off at least 24 hours
              before the end of the current period. Manage or cancel any time in{" "}
              <button
                type="button"
                onClick={() => openStoreKitManageSubscriptions().catch(() => {})}
                style={{ background: "none", border: "none", padding: 0, color: "var(--ec-text-3)", textDecoration: "underline", fontSize: 11, cursor: "pointer" }}
              >
                Settings › Apple ID › Subscriptions
              </button>
              .
            </p>
            <p style={{ fontSize: 11, color: "var(--ec-text-3)", marginTop: 8, textAlign: "center" }}>
              <Link href="/terms" style={{ color: "var(--ec-text-3)", textDecoration: "underline" }}>
                Terms of Use
              </Link>
              {"  ·  "}
              <Link href="/privacy-policy" style={{ color: "var(--ec-text-3)", textDecoration: "underline" }}>
                Privacy Policy
              </Link>
            </p>
          </div>
        </div>
      </FocusTrap>
    </div>
  );
}

function StatusPanel({ tone, title, body }) {
  const palette =
    tone === "warn"
      ? { bg: "var(--ec-warning-soft)", fg: "var(--ec-warning)" }
      : { bg: "var(--ec-accent-soft)", fg: "var(--ec-accent-text)" };
  return (
    <div style={{ background: palette.bg, borderRadius: 16, padding: "16px 18px", marginBottom: 18 }}>
      <p style={{ margin: 0, fontSize: 14, fontWeight: 800, color: palette.fg }}>{title}</p>
      <p style={{ margin: "6px 0 0", fontSize: 13, color: "var(--ec-text-2)", lineHeight: 1.55 }}>{body}</p>
    </div>
  );
}

function PaywallSkeleton() {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 18 }}>
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          style={{
            height: 62,
            borderRadius: 16,
            background: "linear-gradient(90deg,var(--ec-surface-2) 0%,var(--ec-surface-3) 50%,var(--ec-surface-2) 100%)",
          }}
        />
      ))}
    </div>
  );
}
