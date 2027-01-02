"use client";

// Mentor Share — owner page (build-plan job 29, Elite). Create a read-only
// link for a mentor, copy/share it once, see views, revoke any time.

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Link2, Share2, Trash2 } from "lucide-react";
import { useRequireAuth } from "@/features/auth/hooks/useRequireAuth";
import { useMarket } from "@/context/MarketContext";
import PageHeader from "@/features/shared/components/PageHeader";
import { FeatureGuide, FeatureHint, Placeholder as Skeleton, PlanBadge } from "@/features/shared/components/ui";
import { createMentorLink, listMentorLinks, revokeMentorLink } from "@/services/mentorShareApi";
import { EXPIRY_CHOICES, linkStatusText, marketLabel, shareUrl } from "@/features/mentor-share/mentorView.mjs";
import LockedFeature from "@/features/premium/components/LockedFeature";

const KEY = ["mentor-share"];

function isNativeApp() {
  return typeof window !== "undefined" && Boolean(window.Capacitor?.isNativePlatform?.());
}

export default function MentorSharePage() {
  const { ready } = useRequireAuth();
  const queryClient = useQueryClient();
  const [mentorName, setMentorName] = useState("");
  // Starts on the market the trader is using; null until they pick.
  const [pickedMarkets, setMarkets] = useState(null);
  const { currentMarket } = useMarket();
  const markets = pickedMarkets ?? [currentMarket === "Indian_Market" ? "Indian_Market" : "Forex"];
  const [includeNotes, setIncludeNotes] = useState(false);
  const [days, setDays] = useState(30);
  const [created, setCreated] = useState(null);
  const [message, setMessage] = useState(null);

  const query = useQuery({ queryKey: KEY, queryFn: listMentorLinks, enabled: ready, retry: false });
  const data = query.data || null;
  const links = data?.links || [];
  const activeCount = links.filter((l) => l.status === "active").length;

  const create = useMutation({
    mutationFn: () => createMentorLink({ mentorName, markets, includeNotes, days }),
    onSuccess: (link) => {
      setCreated(link);
      setMentorName("");
      setMessage(null);
      queryClient.invalidateQueries({ queryKey: KEY });
    },
    onError: (err) => setMessage(err?.data?.message || err?.message || "Couldn't create the link."),
  });
  const revoke = useMutation({
    mutationFn: (id) => revokeMentorLink(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });

  const url = created ? shareUrl(created, { origin: typeof window !== "undefined" ? window.location.origin : "", isNative: isNativeApp() }) : "";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setMessage("Link copied.");
    } catch {
      setMessage("Couldn't copy — select the link and copy it.");
    }
  };
  const shareLink = async () => {
    const text = "Here is a read-only link to my Edgecipline trading journal.";
    try {
      if (isNativeApp()) {
        const { Share } = await import("@capacitor/share");
        await Share.share({ title: "My trading journal", text, url, dialogTitle: "Send to your mentor" });
      } else if (navigator.share) {
        await navigator.share({ title: "My trading journal", text, url });
      } else {
        await copy();
      }
    } catch {
      // cancelled
    }
  };
  const toggleMarket = (m) => setMarkets(markets.includes(m) ? markets.filter((x) => x !== m) : [...markets, m]);

  return (
    <div className="ms-root ec-app">
      <style>{`
        .ms-root { min-height: 100vh; background: var(--ec-bg); color: var(--ec-text); font-family: var(--ec-font-sans); }
        .ms-root *, .ms-root *::before, .ms-root *::after { box-sizing: border-box; }
        .ms-main { max-width: 720px; margin: 0 auto; padding: 24px 16px 64px; }
        .ms-title { margin: 0; font-size: 28px; font-weight: 700; letter-spacing: -0.025em; }
        .ms-sub { margin: 6px 0 20px; font-size: 15px; color: var(--ec-text-2); }
        .ms-card { background: var(--ec-surface); border: 1px solid var(--ec-border); border-radius: 16px; box-shadow: var(--ec-shadow-1); padding: 18px; margin-bottom: 16px; }
        .ms-label { display: block; font-size: 13px; font-weight: 700; margin: 0 0 6px; }
        .ms-input { width: 100%; min-height: 44px; border-radius: 10px; border: 1px solid var(--ec-border); background: var(--ec-bg); color: var(--ec-text); padding: 0 12px; font-size: 15px; }
        .ms-row { display: flex; gap: 8px; flex-wrap: wrap; margin: 12px 0; }
        .ms-chip { min-height: 38px; padding: 0 14px; border-radius: 10px; border: 1px solid var(--ec-border); background: var(--ec-surface); color: var(--ec-text-2); font-weight: 700; font-size: 14px; cursor: pointer; }
        .ms-chip.on { border-color: var(--ec-accent); background: var(--ec-accent-soft); color: var(--ec-accent-text); }
        .ms-check { display: flex; gap: 8px; align-items: flex-start; font-size: 14px; margin: 8px 0 14px; }
        .ms-btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; padding: 0 16px; border-radius: 12px; border: 1px solid var(--ec-border); background: var(--ec-surface); color: var(--ec-text); font-size: 15px; font-weight: 700; cursor: pointer; }
        .ms-btn--primary { background: var(--ec-accent); border-color: var(--ec-accent); color: var(--ec-on-accent); }
        .ms-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .ms-created { border: 2px solid var(--ec-accent); }
        .ms-url { word-break: break-all; font-family: var(--lg-mono, monospace); font-size: 13px; background: var(--ec-bg); border: 1px solid var(--ec-border); border-radius: 10px; padding: 10px; margin: 8px 0 12px; user-select: all; }
        .ms-link { display: flex; align-items: center; gap: 12px; padding: 12px 0; border-top: 1px solid var(--ec-border); }
        .ms-link:first-child { border-top: 0; }
        .ms-meta { font-size: 12.5px; color: var(--ec-text-2); margin-top: 2px; }
        .ms-msg { font-size: 13px; color: var(--ec-text-2); margin: 10px 0 0; }
        .ms-muted { font-size: 13px; color: var(--ec-text-2); }
      `}</style>

      <PageHeader themed title="Mentor Share" titleBadge={<PlanBadge feature="mentorShare" />} />

      <main className="ms-main">
        <h1 className="ms-title">Share with your mentor<FeatureGuide id="mentorShare" /></h1>
        <FeatureHint id="mentorShare" />
        <p className="ms-sub">A private, read-only link to your journal and reports. Your mentor sees it without an account — and can&apos;t change anything.</p>

        {!ready || query.isLoading ? (
          <Skeleton height={260} radius={16} style={{ display: "block" }} />
        ) : !data?.allowed ? (
          <LockedFeature
            tierLabel="Elite"
            from="mentor-share"
            title="Mentor Share"
            text="Send your journal, analytics and weekly reports to a mentor with one private link."
          />
        ) : (
          <>
            {created && (
              <section className="ms-card ms-created" aria-live="polite">
                <div style={{ fontWeight: 800 }}>Link for {created.mentorName} is ready</div>
                <div className="ms-muted">Copy it now — for your safety it won&apos;t be shown again. You can revoke it any time below.</div>
                <div className="ms-url">{url}</div>
                <div className="ms-row" style={{ margin: 0 }}>
                  <button type="button" className="ms-btn ms-btn--primary" onClick={shareLink}><Share2 size={16} /> Share</button>
                  <button type="button" className="ms-btn" onClick={copy}><Copy size={16} /> Copy</button>
                  <button type="button" className="ms-btn" onClick={() => setCreated(null)}>Done</button>
                </div>
              </section>
            )}

            <section className="ms-card">
              <label className="ms-label" htmlFor="ms-name">Mentor&apos;s name</label>
              <input id="ms-name" className="ms-input" maxLength={60} value={mentorName} onChange={(e) => setMentorName(e.target.value)} placeholder="e.g. Rahul (my trading coach)" />

              <span className="ms-label" style={{ marginTop: 14 }}>What to share</span>
              <div className="ms-row" role="group" aria-label="Markets">
                {["Forex", "Indian_Market"].map((m) => (
                  <button key={m} type="button" aria-pressed={markets.includes(m)} className={`ms-chip${markets.includes(m) ? " on" : ""}`} onClick={() => toggleMarket(m)}>{marketLabel(m)}</button>
                ))}
              </div>

              <label className="ms-check">
                <input type="checkbox" checked={includeNotes} onChange={(e) => setIncludeNotes(e.target.checked)} />
                <span>Include my trade notes <span className="ms-muted">(off by default — notes can be personal)</span></span>
              </label>

              <span className="ms-label">Link lasts</span>
              <div className="ms-row" role="group" aria-label="Link expiry">
                {(data.expiryDays || EXPIRY_CHOICES).map((d) => (
                  <button key={d} type="button" aria-pressed={days === d} className={`ms-chip${days === d ? " on" : ""}`} onClick={() => setDays(d)}>{d} days</button>
                ))}
              </div>

              <button
                type="button"
                className="ms-btn ms-btn--primary"
                disabled={create.isPending || !mentorName.trim() || markets.length === 0 || activeCount >= (data.maxActiveLinks || 3)}
                onClick={() => create.mutate()}
              >
                <Link2 size={16} /> {create.isPending ? "Creating…" : "Create link"}
              </button>
              {activeCount >= (data.maxActiveLinks || 3) && <p className="ms-msg">You have {data.maxActiveLinks} active links. Revoke one to make a new link.</p>}
              {message && <p className="ms-msg" role="status">{message}</p>}
            </section>

            <section className="ms-card">
              <div style={{ fontWeight: 800, marginBottom: 6 }}>Your links</div>
              {links.length === 0 ? (
                <p className="ms-muted" style={{ margin: 0 }}>No links yet.</p>
              ) : (
                <div>
                  {links.map((l) => (
                    <div key={l.id} className="ms-link">
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 700 }}>{l.mentorName} <span className="ms-muted">· …{l.tokenHint}</span></div>
                        <div className="ms-meta">{l.markets.map(marketLabel).join(" + ")}{l.includeNotes ? " · with notes" : ""}</div>
                        <div className="ms-meta">{linkStatusText(l)}</div>
                      </div>
                      {l.status === "active" && (
                        <button
                          type="button"
                          className="ms-btn"
                          disabled={revoke.isPending}
                          onClick={() => { if (window.confirm(`Revoke ${l.mentorName}'s link? It stops working straight away.`)) revoke.mutate(l.id); }}
                        >
                          <Trash2 size={15} /> Revoke
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
