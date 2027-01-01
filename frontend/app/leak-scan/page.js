"use client";

// Leak Scan (build-plan job 13, Strategy PDF Section 5): upload last
// month's P&L / order-history screenshots and see what emotions cost you.
// Every signed-up user can run it; how many scans, and whether each leak's
// cost shows, depend on the plan (both come from the server). Below Pro
// the per-leak amounts are never sent, so they show as a blurred mask
// with "Unlock with Pro".

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ImagePlus, X } from "lucide-react";
import { useRequireAuth } from "@/features/auth/hooks/useRequireAuth";
import PageHeader from "@/features/shared/components/PageHeader";
import { Button, FeatureGuide, FeatureHint, Placeholder as Skeleton, ResponsiveModal, SegmentedControl } from "@/features/shared/components/ui";
import { useMarket, MARKETS } from "@/context/MarketContext";
import { getLeakScan, runLeakScan } from "@/services/reportsApi";
import {
  LEAK_SCAN_MAX_IMAGES,
  basisLine,
  confirmLine,
  datesNote,
  defaultScanMarket,
  formatMoney,
  headline,
  leakCountLine,
  lockCopy,
  moreScansOffer,
  nextScanLine,
  offerLine,
  pickFiles,
  planResultLine,
  quotaLine,
  scanErrorMessage,
  scansByMarket,
} from "@/features/leak-scan/leakScanView.mjs";
import LockedFeature from "@/features/premium/components/LockedFeature";
import { useEntitlement } from "@/features/premium/hooks/useEntitlement";
import { pricingHref } from "@/features/premium/utils/pricingLink.mjs";
import { PAYMENTS_ENABLED, canShowPurchaseUI } from "@/config/payments";

const QUERY_KEY = ["leak-scan"];
const MARKET_OPTIONS = [
  { value: "Indian_Market", label: "Indian market (₹)" },
  { value: "Forex", label: "Forex ($)" },
];

function ResultCard({ scan }) {
  const note = datesNote(scan);
  // Web checkout only: store prices are set in the stores and may differ.
  const offer = PAYMENTS_ENABLED ? offerLine(scan) : null;
  const lock = lockCopy(scan);
  return (
    <section className="ls-card" aria-label="Leak Scan result">
      <div className="ls-kicker">Your Leak Scan · {scan.marketType === "Indian_Market" ? "Indian market" : "Forex"}</div>
      <div className={`ls-big${scan.totalCost > 0 ? "" : " ls-big--ok"}`}>{headline(scan)}</div>
      <div className="ls-basis">{basisLine(scan)}</div>

      {scan.leaks?.length > 0 && (
        <ul className="ls-leaks">
          {scan.leaks.map((leak) => (
            <li key={leak.kind} className="ls-leak">
              <div>
                <div className="ls-leak-name">{leak.label}</div>
                <div className="ls-leak-count">{leakCountLine(leak)}</div>
                {!scan.detailsLocked && leak.trades?.length > 0 && (
                  <div className="ls-trades">
                    {leak.trades.map((t, i) => (
                      <span key={i}>{t.pair || "Trade"} {t.profit < 0 ? "−" : "+"}{formatMoney(t.profit, scan.currency)}</span>
                    ))}
                  </div>
                )}
              </div>
              {scan.detailsLocked ? (
                <span className="ls-amount ls-amount--locked" aria-label={`Hidden — unlock with ${lock.tierLabel}`}>•••••</span>
              ) : (
                <span className="ls-amount">{formatMoney(leak.cost, scan.currency)}</span>
              )}
            </li>
          ))}
        </ul>
      )}

      {offer && <p className="ls-offer">{offer}</p>}
      {scan.detailsLocked && scan.leaks?.length > 0 && (
        <LockedFeature
          compact
          tierLabel={lock.tierLabel}
          from="leak-scan"
          title={lock.title}
          text={lock.text}
        />
      )}
      {note && <p className="ls-note">{note}</p>}
    </section>
  );
}

// "Are these the right screenshots?" before a scan is used — same
// idea as the confirm step on Upload trade.
function ConfirmScanDialog({ open, files, market, quota, onCancel, onConfirm }) {
  const previews = useMemo(
    () => (open ? files.map((f) => ({ name: f.name, url: URL.createObjectURL(f) })) : []),
    [open, files]
  );
  useEffect(() => () => previews.forEach((p) => URL.revokeObjectURL(p.url)), [previews]);
  const [failed, setFailed] = useState({});
  const marketName = market === "Indian_Market" ? "Indian market" : "Forex";

  return (
    <ResponsiveModal open={open} onClose={onCancel} title="Check your screenshots" width={520}>
      <p className="ls-confirm-text">
        Are these your broker&apos;s P&amp;L or order-history screenshots for {marketName}? {confirmLine(quota)}
      </p>
      <ul className="ls-thumbs" aria-label={`${files.length} screenshot${files.length === 1 ? "" : "s"}`}>
        {previews.map((p, i) => (
          <li key={`${p.name}-${i}`} className="ls-thumb">
            {failed[p.url] ? (
              <span className="ls-thumb-name">{p.name}</span>
            ) : (
              // eslint-disable-next-line @next/next/no-img-element -- local blob preview
              <img src={p.url} alt={p.name} onError={() => setFailed((f) => ({ ...f, [p.url]: true }))} />
            )}
          </li>
        ))}
      </ul>
      <div className="ls-confirm-actions">
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" onClick={onConfirm}>Yes, scan</Button>
      </div>
    </ResponsiveModal>
  );
}

export default function LeakScanPage() {
  // useSearchParams needs a Suspense boundary in a static export.
  return <Suspense><LeakScanContent /></Suspense>;
}

function LeakScanContent() {
  const { ready } = useRequireAuth();
  // ?onboarding=1: step of the first-run flow, with a way back to it.
  const onboarding = useSearchParams()?.get("onboarding") === "1";
  const { currentMarket } = useMarket();
  const queryClient = useQueryClient();
  const [marketType, setMarketType] = useState(null);
  const [files, setFiles] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const confirmedRef = useRef(false);
  const inputRef = useRef(null);

  const query = useQuery({ queryKey: QUERY_KEY, queryFn: getLeakScan, enabled: ready, staleTime: 60 * 1000, retry: false });
  const market = marketType || defaultScanMarket(query.data, currentMarket === MARKETS.INDIAN_MARKET ? "Indian_Market" : "Forex");
  const scan = scansByMarket(query.data)[market] || null;
  const anyScan = Boolean(query.data?.scan);
  const quota = query.data?.quota || null;
  const canScan = !quota || quota.remaining > 0;
  const usedLine = nextScanLine(quota);
  const maxImages = quota?.maxImages || LEAK_SCAN_MAX_IMAGES;
  const resultLine = planResultLine(useEntitlement("leakScanDetails"));
  const moreScans = canShowPurchaseUI() ? moreScansOffer(quota) : null;

  const onPick = (event) => {
    const { files: next, error: pickError } = pickFiles(files, event.target.files, maxImages);
    setFiles(next);
    setError(pickError);
    event.target.value = "";
  };

  const openConfirm = () => {
    if (!files.length || busy) return;
    confirmedRef.current = false;
    setConfirmOpen(true);
  };

  const onConfirmScan = () => {
    // A double tap must not start two scans.
    if (confirmedRef.current) return;
    confirmedRef.current = true;
    setConfirmOpen(false);
    onScan();
  };

  const onScan = async () => {
    if (!files.length || busy) return;
    setBusy(true);
    setError(null);
    try {
      const out = await runLeakScan({ files, marketType: market });
      queryClient.setQueryData(QUERY_KEY, (old) => ({
        scan: out.scan,
        scans: { ...scansByMarket(old), [out.scan.marketType]: out.scan },
        quota: out.quota,
      }));
      setMarketType(out.scan.marketType);
      setFiles([]);
      if (out.imagesSkipped > 0) setError(`${out.imagesSkipped} screenshot${out.imagesSkipped === 1 ? " was" : "s were"} unreadable and skipped.`);
    } catch (err) {
      setError(scanErrorMessage(err, quota));
      query.refetch();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ls-root ec-app">
      <style>{`
        .ls-root { min-height: 100vh; background: var(--ec-bg); color: var(--ec-text); font-family: var(--ec-font-sans); }
        .ls-root *, .ls-root *::before, .ls-root *::after { box-sizing: border-box; }
        .ls-main { max-width: 720px; margin: 0 auto; padding: 24px 16px 64px; }
        .ls-title { margin: 0; font-size: 28px; font-weight: 700; letter-spacing: -0.025em; }
        .ls-sub { margin: 6px 0 20px; font-size: 15px; color: var(--ec-text-2); }
        .ls-card { background: var(--ec-surface); border: 1px solid var(--ec-border); border-radius: 16px; box-shadow: var(--ec-shadow-1); padding: 20px; margin-bottom: 18px; }
        .ls-kicker { font-size: 12px; font-weight: 700; color: var(--ec-text-3); }
        .ls-big { margin-top: 8px; font-size: 30px; font-weight: 800; letter-spacing: -0.02em; color: var(--ec-danger, #D63B3B); overflow-wrap: anywhere; }
        .ls-big--ok { color: var(--ec-success, #16A34A); }
        .ls-basis { margin-top: 4px; font-size: 13px; color: var(--ec-text-2); }
        .ls-leaks { list-style: none; margin: 16px 0 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
        .ls-leak { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; padding: 12px; border-radius: 12px; background: var(--ec-bg); border: 1px solid var(--ec-border); }
        .ls-leak-name { font-size: 14px; font-weight: 700; }
        .ls-leak-count { font-size: 12px; color: var(--ec-text-2); margin-top: 2px; }
        .ls-trades { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; font-size: 12px; color: var(--ec-text-2); }
        .ls-trades span { padding: 2px 8px; border-radius: 999px; background: var(--ec-surface); border: 1px solid var(--ec-border); }
        .ls-amount { font-size: 16px; font-weight: 800; color: var(--ec-danger, #D63B3B); white-space: nowrap; }
        .ls-amount--locked { filter: blur(6px); user-select: none; }
        .ls-unlock { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 14px; padding: 12px; border-radius: 12px; background: var(--ec-accent-soft); color: var(--ec-accent-text); font-size: 13px; font-weight: 600; }
        .ls-unlock span { flex: 1 1 180px; }
        .ls-offer { margin: 16px 0 0; font-size: 14px; color: var(--ec-text-2); }
        .ls-card .ec-lockrow { margin-top: 12px; }
        .ls-note { margin: 12px 0 0; font-size: 12px; color: var(--ec-text-2); }
        .ls-btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; padding: 8px 18px; border-radius: 12px; border: 1px solid var(--ec-border); background: var(--ec-surface); color: var(--ec-text); font-size: 15px; font-weight: 700; cursor: pointer; text-decoration: none; }
        .ls-btn--primary { background: var(--ec-accent); border-color: var(--ec-accent); color: var(--ec-on-accent); }
        .ls-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .ls-market { margin-bottom: 16px; }
        .ls-plan { margin: 0 0 12px; font-size: 14px; line-height: 1.5; color: var(--ec-text-2); }
        .ls-plan b { display: block; color: var(--ec-text); }
        .ls-more { margin: 8px 0 0; font-size: 14px; color: var(--ec-text-2); }
        .ls-more a { display: inline-flex; align-items: center; min-height: 40px; color: var(--ec-accent-text); font-weight: 700; }
        .ls-tip { font-size: 13px; color: var(--ec-text-2); margin: 0 0 12px; }
        .ls-files { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 8px; margin-bottom: 12px; }
        .ls-file { display: flex; align-items: center; gap: 6px; justify-content: space-between; padding: 8px 10px; border-radius: 10px; border: 1px solid var(--ec-border); background: var(--ec-bg); font-size: 12px; min-width: 0; }
        .ls-file span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .ls-file button { border: 0; background: none; color: var(--ec-text-2); cursor: pointer; padding: 2px; display: flex; }
        .ls-actions { display: flex; gap: 10px; flex-wrap: wrap; }
        .ls-error { margin: 12px 0 0; font-size: 13px; color: var(--ec-danger, #D63B3B); }
        .ls-used { font-size: 14px; color: var(--ec-text-2); margin: 0; }
        .ls-confirm-text { margin: 0 0 16px; font-size: 14px; line-height: 1.5; color: var(--ec-text-2); }
        .ls-thumbs { list-style: none; margin: 0 0 16px; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(88px, 1fr)); gap: 8px; max-height: 50vh; overflow-y: auto; }
        .ls-thumb { aspect-ratio: 1; min-width: 0; border-radius: 8px; overflow: hidden; border: 1px solid var(--ec-border); background: var(--ec-bg); display: flex; align-items: center; justify-content: center; }
        .ls-thumb img { display: block; width: 100%; height: 100%; object-fit: cover; }
        .ls-thumb-name { padding: 4px; font-size: 12px; color: var(--ec-text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
        .ls-confirm-actions { display: flex; gap: 8px; justify-content: flex-end; }
        @media (min-width: 769px) { .ls-thumbs { grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); } }
        @media (max-width: 768px) {
          .ls-confirm-actions { flex-direction: column-reverse; padding-bottom: env(safe-area-inset-bottom, 0px); }
          .ls-confirm-actions .ec-btn { width: 100%; min-height: 44px; }
        }
        .ls-onb { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 18px; padding: 12px 16px; border-radius: 12px; border: 1px solid var(--ec-border); background: var(--ec-surface); font-size: 14px; color: var(--ec-text-2); }
      `}</style>

      <PageHeader themed title="Leak Scan" />

      <main className="ls-main">
        <h1 className="ls-title">Leak Scan<FeatureGuide id="leakScan" /></h1>
        <FeatureHint id="leakScan" />
        <p className="ls-sub">Upload last month&apos;s P&amp;L screenshots. We find the trades your emotions made — and what they cost you.</p>
        {onboarding && (
          <div className="ls-onb">
            <span>{anyScan ? "Your scan is ready." : "Last step of your setup. You can skip it."}</span>
            <Button as={Link} href="/onboarding?step=firstLeak" variant={anyScan ? "primary" : "secondary"} size="sm">
              {anyScan ? "See your first leak →" : "Skip for now"}
            </Button>
          </div>
        )}

        {!ready || query.isLoading ? (
          <Skeleton height={220} radius={16} style={{ display: "block" }} />
        ) : (
          <>
            <div className="ls-market">
              <SegmentedControl label="Market" options={MARKET_OPTIONS} value={market} onChange={setMarketType} />
            </div>

            {scan && <ResultCard scan={scan} />}

            <section className="ls-card" aria-label="New scan">
              {(quotaLine(quota) || (canScan && resultLine)) && (
                <p className="ls-plan">
                  <b>{quotaLine(quota)}</b>
                  {canScan && resultLine}
                </p>
              )}
              {canScan ? (
                <>
                  <p className="ls-tip">
                    Best: your broker&apos;s P&amp;L or order-history list for last month (each screen shows many trades). Up to {maxImages} screenshots. Trades you saved in Edgecipline are added too. Screenshots are read once and not stored.
                  </p>
                  {files.length > 0 && (
                    <div className="ls-files">
                      {files.map((f, i) => (
                        <div key={`${f.name}-${i}`} className="ls-file">
                          <span>{f.name}</span>
                          <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))} disabled={busy}><X size={14} /></button>
                        </div>
                      ))}
                    </div>
                  )}
                  <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={onPick} />
                  <div className="ls-actions">
                    <button type="button" className="ls-btn" onClick={() => inputRef.current?.click()} disabled={busy || files.length >= maxImages}>
                      <ImagePlus size={18} /> Add screenshots
                    </button>
                    <button type="button" className="ls-btn ls-btn--primary" onClick={openConfirm} disabled={busy || files.length === 0}>
                      {busy ? "Scanning… up to 3 minutes. You can leave this page." : "Scan my trades"}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p className="ls-used">{usedLine}</p>
                  {moreScans && (
                    <p className="ls-more">
                      {moreScans.text}{" "}
                      <Link href={pricingHref(moreScans.tier, "leak-scan-limit")} className="ec-focusable">Unlock with {moreScans.label}</Link>
                    </p>
                  )}
                </>
              )}
              {error && <p className="ls-error" role="alert">{error}</p>}
            </section>
          </>
        )}
      </main>

      <ConfirmScanDialog
        open={confirmOpen}
        files={files}
        market={market}
        quota={quota}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={onConfirmScan}
      />
    </div>
  );
}
