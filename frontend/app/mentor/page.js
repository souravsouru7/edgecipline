"use client";

// Mentor Share — the mentor's read-only view (build-plan job 29). Public: no
// login, opened from /mentor?t=TOKEN (query param because the web build is a
// static export). Shows only what the server's whitelist returns.

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Eye } from "lucide-react";
import { getSharedJournal } from "@/services/mentorShareApi";
import { journalTitle, marketLabel, money, shortDate } from "@/features/mentor-share/mentorView.mjs";

function Stat({ label, value, tone }) {
  return (
    <div className="mv-stat">
      <span>{label}</span>
      <strong className={tone ? `mv-${tone}` : ""}>{value}</strong>
    </div>
  );
}

function MarketSection({ data }) {
  const c = data.currency;
  const s = data.summary || {};
  return (
    <>
      <section className="mv-card">
        <h2>Last {s.days} days</h2>
        <div className="mv-stats">
          <Stat label="Trades" value={s.trades ?? 0} />
          <Stat label="Win rate" value={s.winRate == null ? "—" : `${s.winRate}%`} />
          <Stat label="Net P&L" value={money(s.netPnL, c)} tone={s.netPnL < 0 ? "down" : "up"} />
          <Stat label="Profit factor" value={s.profitFactor ?? "—"} />
          <Stat label="Avg win" value={money(s.avgWin, c)} tone="up" />
          <Stat label="Avg loss" value={money(s.avgLoss, c)} tone="down" />
        </div>
      </section>

      {data.emotionLeaks?.length > 0 && (
        <section className="mv-card">
          <h2>Biggest emotion leaks</h2>
          <ul className="mv-list">
            {data.emotionLeaks.map((l) => (
              <li key={l.name}><span>{l.name} <em>· {l.trades} trade{l.trades === 1 ? "" : "s"}</em></span><strong className="mv-down">{money(l.cost, c)}</strong></li>
            ))}
          </ul>
        </section>
      )}

      <section className="mv-card">
        <h2>Trades ({data.trades?.length || 0})</h2>
        {data.trades?.length ? (
          <div className="mv-table-wrap">
            <table className="mv-table">
              <thead>
                <tr><th>Date</th><th>Instrument</th><th>Side</th><th>Entry</th><th>Exit</th><th>SL</th><th>P&amp;L</th><th>Emotions</th><th>Mistake</th><th>Checklist</th></tr>
              </thead>
              <tbody>
                {data.trades.map((t, i) => (
                  <tr key={i}>
                    <td>{shortDate(t.date)}</td>
                    <td>{t.instrument || "—"}{t.setup ? <div className="mv-dim">{t.setup}</div> : null}{t.notes ? <div className="mv-note">{t.notes}</div> : null}</td>
                    <td>{t.side || "—"}</td>
                    <td>{t.entry ?? "—"}</td>
                    <td>{t.exit ?? "—"}</td>
                    <td>{t.stopLoss ?? "—"}</td>
                    <td className={t.pnl < 0 ? "mv-down" : "mv-up"}>{money(t.pnl, c)}</td>
                    <td>{t.emotions?.length ? t.emotions.join(", ") : "—"}</td>
                    <td>{t.mistake || "—"}</td>
                    <td>{t.checklistPct == null ? "—" : `${t.checklistPct}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="mv-dim">No trades in this period.</p>}
      </section>

      {data.weeklyReports?.length > 0 && (
        <section className="mv-card">
          <h2>Weekly reports</h2>
          {data.weeklyReports.map((r, i) => (
            <div key={i} className="mv-week">
              <div className="mv-week-head">
                <strong>{r.week}</strong>
                <span>{r.trades ?? 0} trades · <b className={r.netPnL < 0 ? "mv-down" : "mv-up"}>{money(r.netPnL, c)}</b>{r.winRate != null ? ` · ${r.winRate}% wins` : ""}</span>
              </div>
              {r.summary && <p>{r.summary}</p>}
            </div>
          ))}
        </section>
      )}
    </>
  );
}

function MentorViewContent() {
  const searchParams = useSearchParams();
  const token = String(searchParams.get("t") || "").trim();
  const [state, setState] = useState({ loading: true, data: null, error: null });
  const [tab, setTab] = useState(0);

  useEffect(() => {
    let alive = true;
    const load = token
      ? getSharedJournal(token)
      : Promise.reject(Object.assign(new Error("missing"), { status: 404 }));
    load
      .then((data) => { if (alive) setState({ loading: false, data, error: null }); })
      .catch((error) => { if (alive) setState({ loading: false, data: null, error }); });
    return () => { alive = false; };
  }, [token]);

  const { loading, data, error } = state;
  const market = data?.markets?.[tab] || data?.markets?.[0] || null;

  return (
    <div className="mv-root">
      <style>{`
        .mv-root { min-height: 100vh; background: #F4F6F9; color: #0F1923; font-family: 'Plus Jakarta Sans', system-ui, sans-serif; }
        .mv-root *, .mv-root *::before, .mv-root *::after { box-sizing: border-box; }
        .mv-main { max-width: 1040px; margin: 0 auto; padding: 24px 16px 64px; }
        .mv-brand { font-size: 13px; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; color: #0D9E6E; }
        .mv-title { margin: 6px 0 4px; font-size: 28px; font-weight: 800; letter-spacing: -0.02em; }
        .mv-sub { margin: 0 0 18px; font-size: 14px; color: #475569; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
        .mv-tabs { display: flex; gap: 8px; margin-bottom: 14px; flex-wrap: wrap; }
        .mv-tab { min-height: 38px; padding: 0 14px; border-radius: 10px; border: 1px solid #E2E8F0; background: #fff; font-weight: 700; color: #475569; cursor: pointer; }
        .mv-tab.on { border-color: #0D9E6E; color: #0A7A55; background: #E6F6F0; }
        .mv-card { background: #fff; border: 1px solid #E2E8F0; border-radius: 16px; padding: 18px; margin-bottom: 14px; }
        .mv-card h2 { margin: 0 0 12px; font-size: 16px; font-weight: 800; }
        .mv-stats { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 10px; }
        .mv-stat { border: 1px solid #E2E8F0; border-radius: 12px; padding: 10px 12px; display: flex; flex-direction: column; gap: 2px; }
        .mv-stat span { font-size: 12px; color: #64748B; font-weight: 600; }
        .mv-stat strong { font-size: 18px; }
        .mv-up { color: #0D9E6E; } .mv-down { color: #D63B3B; }
        .mv-list { list-style: none; margin: 0; padding: 0; }
        .mv-list li { display: flex; justify-content: space-between; gap: 12px; padding: 8px 0; border-top: 1px solid #EEF2F6; font-size: 14px; }
        .mv-list li:first-child { border-top: 0; }
        .mv-list em { color: #64748B; font-style: normal; font-size: 12.5px; }
        .mv-table-wrap { overflow-x: auto; -webkit-overflow-scrolling: touch; }
        .mv-table { width: 100%; border-collapse: collapse; font-size: 13px; min-width: 760px; }
        .mv-table th { text-align: left; font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.04em; color: #64748B; padding: 8px; border-bottom: 1px solid #E2E8F0; }
        .mv-table td { padding: 8px; border-bottom: 1px solid #F1F5F9; vertical-align: top; }
        .mv-dim { color: #64748B; font-size: 12px; }
        .mv-note { color: #334155; font-size: 12px; margin-top: 4px; max-width: 260px; white-space: pre-wrap; }
        .mv-week { padding: 10px 0; border-top: 1px solid #EEF2F6; }
        .mv-week:first-of-type { border-top: 0; }
        .mv-week-head { display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; font-size: 14px; }
        .mv-week p { margin: 6px 0 0; font-size: 14px; line-height: 1.6; color: #334155; }
        .mv-empty { text-align: center; padding: 60px 16px; color: #475569; }
        .mv-foot { text-align: center; font-size: 12px; color: #94A3B8; margin-top: 20px; }
      `}</style>
      <main className="mv-main">
        <div className="mv-brand">Edgecipline</div>
        {loading ? (
          <p className="mv-empty">Loading the shared journal…</p>
        ) : error || !data ? (
          <div className="mv-empty">
            <h1 className="mv-title" style={{ fontSize: 22 }}>This link isn&apos;t available</h1>
            <p>It may have expired or been turned off. Ask the trader to send you a new link.</p>
          </div>
        ) : (
          <>
            <h1 className="mv-title">{journalTitle(data.traderName)}</h1>
            <p className="mv-sub">
              <Eye size={15} aria-hidden="true" /> Read-only · shared with {data.mentorName} · link expires {shortDate(data.expiresAt)}
            </p>
            {data.markets.length > 1 && (
              <div className="mv-tabs" role="tablist">
                {data.markets.map((m, i) => (
                  <button key={m.market} type="button" role="tab" aria-selected={i === tab} className={`mv-tab${i === tab ? " on" : ""}`} onClick={() => setTab(i)}>{marketLabel(m.market)}</button>
                ))}
              </div>
            )}
            {market && <MarketSection data={market} />}
            <p className="mv-foot">Shared from Edgecipline · {shortDate(data.generatedAt)}</p>
          </>
        )}
      </main>
    </div>
  );
}

export default function MentorViewPage() {
  return (
    <Suspense fallback={null}>
      <MentorViewContent />
    </Suspense>
  );
}
