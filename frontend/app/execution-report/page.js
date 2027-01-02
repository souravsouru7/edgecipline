"use client";

// Execution report (GET /reports/execution): how well trades were executed —
// trade quality, R:R, breakeven rate and cost drag for every plan; by setup /
// session and stop / target adherence on Pro; trade-by-trade on Elite. The
// server shapes the response to the plan; sections it leaves out (null) are
// shown as a lock with what the next plan adds.

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Gauge } from "lucide-react";
import { useRequireAuth } from "@/features/auth/hooks/useRequireAuth";
import PageHeader from "@/features/shared/components/PageHeader";
import { Card, CardHeader, EmptyState, ErrorState, Placeholder, SegmentedControl, StatCard } from "@/features/shared/components/ui";
import { formatValue } from "@/features/shared/components/ui/Money";
import { useMarket, MARKETS } from "@/context/MarketContext";
import { getExecutionReport } from "@/services/reportsApi";
import LockedFeature from "@/features/premium/components/LockedFeature";
import { PERIODS, executionState, lockedSections, pctText, qualityBars, rText, rrText, upgradeInfo } from "@/features/reports/executionView.mjs";

function GroupTable({ rows, money }) {
  if (!rows?.length) return <p className="ec-rpt__meta">No trades tagged yet.</p>;
  return (
    <div className="ec-rpt__table-wrap">
      <table className="ec-rpt__table">
        <thead>
          <tr><th>Name</th><th>Trades</th><th>Win rate</th><th>Net P&amp;L</th><th>Avg R</th><th>Stop kept</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name}>
              <td>{r.name}</td>
              <td>{r.trades}</td>
              <td>{pctText(r.winRate)}</td>
              <td className={r.netPnL > 0 ? "ec-rpt__good" : r.netPnL < 0 ? "ec-rpt__bad" : ""}>{money(r.netPnL)}</td>
              <td>{rText(r.avgRealisedR)}</td>
              <td>{pctText(r.stopRespectedRate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function ExecutionReportPage() {
  const { ready } = useRequireAuth();
  const { currentMarket } = useMarket();
  const marketType = currentMarket === MARKETS.INDIAN_MARKET ? "Indian_Market" : "Forex";
  const currency = marketType === "Indian_Market" ? "INR" : "USD";
  const money = (v) => formatValue(v, { currency, signed: true });
  const [period, setPeriod] = useState("30d");

  const query = useQuery({
    queryKey: ["reports", "execution", marketType, period],
    queryFn: () => getExecutionReport({ marketType, period }),
    enabled: ready,
    staleTime: 2 * 60 * 1000,
    retry: false,
  });
  const data = query.data || null;
  const state = executionState(data, { loading: query.isLoading || !ready, failed: query.isError });
  const locked = lockedSections(data);
  const upgrade = upgradeInfo(data);

  return (
    <div className="ec-rpt ec-app">
      <PageHeader themed title="Execution report" />
      <main className="ec-rpt__main">
        <div className="ec-rpt__head">
          <div>
            <h1 className="ec-rpt__title"><Gauge size={24} aria-hidden="true" style={{ verticalAlign: "-3px", marginRight: 8 }} />Execution report</h1>
            <p className="ec-rpt__sub">How well you executed your plan — not just whether you made money.</p>
          </div>
          <SegmentedControl label="Period" value={period} onChange={setPeriod} options={PERIODS} />
        </div>

        {state === "loading" && (
          <>
            <div className="ec-rpt__stats">{[0, 1, 2, 3].map((i) => <Placeholder key={i} height={96} radius={16} />)}</div>
            <Placeholder height={220} radius={16} />
          </>
        )}
        {state === "error" && (
          <Card><ErrorState title="Couldn't load your execution report" body="Check your connection and try again." onRetry={() => query.refetch()} /></Card>
        )}
        {state === "empty" && (
          <Card><EmptyState title="No trades in this period" body="Log a few trades with stop, target and exit to see how well you execute." /></Card>
        )}

        {state === "ready" && (
          <>
            <div className="ec-rpt__stats">
              <StatCard label="Planned R:R" value={rrText(data.riskReward?.avgPlannedRR)} hint={`${data.riskReward?.plannedCount ?? 0} trades with a plan`} />
              <StatCard label="Realised R" value={rText(data.riskReward?.avgRealisedR)} hint="Average result per unit of risk" />
              <StatCard label="Breakeven rate" value={pctText(data.breakeven?.rate)} hint={`${data.breakeven?.count ?? 0} of ${data.breakeven?.closedTrades ?? 0} closed`} />
              <StatCard label="Cost drag" value={data.costDrag?.dragPctOfGross === null ? "—" : `${data.costDrag?.dragPctOfGross}%`} hint={`Fees ${formatValue(data.costDrag?.totalFees, { currency })}`} />
            </div>

            <Card>
              <CardHeader title="Trade quality" subtitle="Your own rating on each trade, and what each kind made" />
              <div className="ec-rpt__bars">
                {qualityBars(data.qualityDistribution).map((b) => (
                  <div key={b.key} className="ec-rpt__bar">
                    <span>{b.key}</span>
                    <div className={`ec-rpt__track ec-rpt__track--${b.key}`}><span style={{ width: `${b.pct}%` }} /></div>
                    <span className="ec-rpt__bar-meta">{b.count} · win {pctText(b.winRate)} · {money(b.netPnL)}</span>
                  </div>
                ))}
                {data.qualityDistribution?.unrated?.count > 0 && (
                  <p className="ec-rpt__meta">{data.qualityDistribution.unrated.count === 1 ? "1 trade has" : `${data.qualityDistribution.unrated.count} trades have`} no quality rating.</p>
                )}
              </div>
            </Card>

            {locked.advanced ? (
              <LockedFeature
                tierLabel={upgrade?.tierLabel}
                title="Execution by setup and session"
                text={upgrade?.unlocks?.length ? `${upgrade.unlocks.join(" · ")}.` : "See which setups and sessions you execute well."}
              />
            ) : (
              <>
                <div className="ec-rpt__two">
                  <Card>
                    <CardHeader title="Stop-loss discipline" />
                    <dl className="ec-rpt__kv">
                      <div><dt>Trades with a stop</dt><dd>{pctText(data.stopLoss?.setRate)}</dd></div>
                      <div><dt>Stop kept on losing trades</dt><dd>{pctText(data.stopLoss?.respectedRate)}</dd></div>
                      <div><dt>Losses past the stop</dt><dd>{data.stopLoss?.overshoots ?? 0}</dd></div>
                    </dl>
                  </Card>
                  <Card>
                    <CardHeader title="Take-profit discipline" />
                    <dl className="ec-rpt__kv">
                      <div><dt>Trades with a target</dt><dd>{pctText(data.takeProfit?.setRate)}</dd></div>
                      <div><dt>Target reached on wins</dt><dd>{pctText(data.takeProfit?.reachedRate)}</dd></div>
                      <div><dt>Avg share of target captured</dt><dd>{pctText(data.takeProfit?.avgTargetCapturedPct)}</dd></div>
                    </dl>
                  </Card>
                </div>
                <Card>
                  <CardHeader title="By setup" />
                  <GroupTable rows={data.bySetup} money={money} />
                </Card>
                <Card>
                  <CardHeader title="By session" />
                  <GroupTable rows={data.bySession} money={money} />
                </Card>
              </>
            )}

            {locked.detailed ? (
              !locked.advanced && (
                <LockedFeature
                  tierLabel={upgrade?.tierLabel}
                  title="Trade-by-trade execution"
                  text="Every trade with its planned R:R, result in R, stop and target checks, and fees."
                />
              )
            ) : (
              <Card>
                <CardHeader title="Trade by trade" subtitle={data.tradesTruncated ? "Newest 500 trades" : undefined} />
                <div className="ec-rpt__table-wrap">
                  <table className="ec-rpt__table">
                    <thead>
                      <tr><th>Date</th><th>Symbol</th><th>Side</th><th>Setup</th><th>Plan R:R</th><th>Result</th><th>Stop</th><th>Target</th><th>Net</th></tr>
                    </thead>
                    <tbody>
                      {data.trades.map((t, i) => (
                        <tr key={t.id || i}>
                          <td>{t.date ? new Date(t.date).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "—"}</td>
                          <td>{t.symbol || "—"}</td>
                          <td>{t.side || "—"}</td>
                          <td>{t.setup || "—"}</td>
                          <td>{rrText(t.plannedRR)}</td>
                          <td>{rText(t.realisedR)}</td>
                          <td>{t.stopRespected === null ? (t.stopLossSet ? "Set" : "—") : t.stopRespected ? "Kept" : <span className="ec-rpt__bad">Broken</span>}</td>
                          <td>{t.targetReached === null ? (t.takeProfitSet ? "Set" : "—") : t.targetReached ? "Hit" : "Early"}</td>
                          <td className={t.netPnL > 0 ? "ec-rpt__good" : t.netPnL < 0 ? "ec-rpt__bad" : ""}>{money(t.netPnL)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}
          </>
        )}
      </main>
    </div>
  );
}
