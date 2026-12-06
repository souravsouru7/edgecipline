"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Button, ResponsiveModal } from "@/features/shared/components/ui";
import { pricingHref } from "@/features/premium/utils/pricingLink.mjs";
import { canShowPurchaseUI } from "@/config/payments";
import { getLeakScan } from "@/services/reportsApi";
import { marketLabel } from "@/features/trade/lib/tradeLimit";
import { tradeLimitView } from "@/features/trade/lib/tradeLimitView.mjs";

// Shown when a create is refused for exceeding the free allowance.
//
// It says their data stays theirs and, when they ran a Leak Scan in this
// market, shows what their leaks cost. Upgrades go through /pricing with Pro
// picked. Where this build cannot sell a plan (a store build without in-app
// purchase) it says so plainly, with no price and no link to buy elsewhere
// (App Store 3.1.1). The free Leak Scan link is not a purchase, so it shows
// everywhere.
export default function TradeLimitDialog({ open, onClose, quota, requested = null }) {
  const purchase = canShowPurchaseUI();
  // Same key as the Leak Scan page and onboarding, so it is usually cached.
  const leakQuery = useQuery({
    queryKey: ["leak-scan"],
    queryFn: getLeakScan,
    enabled: Boolean(open),
    staleTime: 60 * 1000,
    retry: false,
  });

  if (!open) return null;

  const { title, body, scanLine, offerScan } = tradeLimitView({
    quota,
    requested,
    label: marketLabel(quota?.market),
    leak: leakQuery.isSuccess ? leakQuery.data : null,
    purchase,
  });

  return (
    <ResponsiveModal open onClose={onClose} title={title} width={460}>
      <style>{`
        .ec-tld__text { margin: 0 0 12px; font-size: 14px; line-height: 1.6; color: var(--ec-text-2); }
        .ec-tld__scan { margin: 0 0 16px; padding: 12px; border-radius: 12px; border: 1px solid var(--ec-border); background: var(--ec-bg); font-size: 14px; line-height: 1.5; color: var(--ec-text); }
        .ec-tld__actions { display: flex; flex-direction: column; gap: 8px; margin-top: 16px; }
      `}</style>

      <p className="ec-tld__text">{body}</p>
      {scanLine && <p className="ec-tld__scan">{scanLine}</p>}
      {!purchase && (
        <p className="ec-tld__text">Upgrades aren&apos;t available right now. Contact support if you think this is wrong.</p>
      )}

      <div className="ec-tld__actions">
        {purchase && (
          <Button as={Link} href={pricingHref("pro", "trade-limit")} onClick={onClose} block>
            Unlock with Pro
          </Button>
        )}
        {offerScan && (
          <Button as={Link} href="/leak-scan" onClick={onClose} variant="secondary" block>
            Run your free Leak Scan
          </Button>
        )}
        <Button variant="ghost" onClick={onClose} block>
          {purchase ? "Not now" : "Got it"}
        </Button>
      </div>
    </ResponsiveModal>
  );
}
