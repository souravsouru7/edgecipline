"use client";

// Elite Monthly Review (GET/POST /reports/monthly): performance against last
// month, execution, psychology and an AI summary with focus areas and a plan
// for next month. One review per finished month; Elite generates it, and a
// stored review stays readable after a downgrade. Below Elite: a lock.

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck, Sparkles } from "lucide-react";
import { useRequireAuth } from "@/features/auth/hooks/useRequireAuth";
import PageHeader from "@/features/shared/components/PageHeader";
import { Button, Card, CardHeader, EmptyState, ErrorState, FeatureGuide, FeatureHint, Placeholder, PlanBadge, StatCard, formatValue } from "@/features/shared/components/ui";
import { useMarket, MARKETS } from "@/context/MarketContext";
import { generateMonthlyReview, getMonthlyReview, listMonthlyReviews } from "@/services/reportsApi";
import LockedFeature from "@/features/premium/components/LockedFeature";
import { finishedMonths } from "@/features/coach-letter/letterView.mjs";
import { deltaText, headlineStats, monthlyState } from "@/features/reports/monthlyView.mjs";
import { pctText, rText } from "@/features/reports/executionView.mjs";

function SampleReview() {
  return (
    <Card>
      <CardHeader title="October: steadier, fewer revenge trades" />
      <p className="ec-rpt__prose">Net P&amp;L improved on September with a higher win rate. Stops were kept on most losing trades, and your costliest habit — trading right after a loss — showed up half as often.</p>
    </Card>
  );
}

export default function MonthlyReviewPage() {
  const { ready } = useRequireAuth();
  const queryClient = useQueryClient();
  const { currentMarket } = useMarket();
  const marketType = currentMarket === MARKETS.INDIAN_MARKET ? "Indian_Market" : "Forex";
  const currency = marketType === "Indian_Market" ? "INR" : "USD";
  const money = (v) => formatValue(v, { currency });
  const months = finishedMonths();
  const [month, setMonth] = useState(months[0].value);

  const listQuery = useQuery({
    queryKey: ["reports", "monthly", "list", marketType],
    queryFn: () => listMonthlyReviews({ marketType }),
    enabled: ready,
    staleTime: 60 * 1000,
    retry: false,
  });
  const reviewQuery = useQuery({
    queryKey: ["reports", "monthly", marketType, month],
    queryFn: () => getMonthlyReview({ month, marketType }),
    enabled: ready,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  const generate = useMutation({
    mutationFn: () => generateMonthlyReview({ month, marketType }),
    onSuccess: (review) => {
      queryClient.setQueryData(["reports", "monthly", marketType, month], review);
      queryClient.invalidateQueries({ queryKey: ["reports", "monthly", "list", marketType] });
    },
  });

  const state = monthlyState({
    list: listQuery.data,
    review: reviewQuery.data,
    reviewError: reviewQuery.error,
    loading: !ready || reviewQuery.isLoading,
    listFailed: listQuery.isError,
  });
  const review = state.review;
  const snap = review?.snapshot || {};
  const summary = review?.summary || {};
  const stats = headlineStats(snap);

  return (
    <div className="ec-rpt ec-app">
      <PageHeader themed title="Monthly review" titleBadge={<PlanBadge feature="monthlyReview" />} />
      <main className="ec-rpt__main">
        <div className="ec-rpt__head">
          <div>
            <h1 className="ec-rpt__title"><CalendarCheck size={24} aria-hidden="true" style={{ verticalAlign: "-3px", marginRight: 8 }} />Monthly review<FeatureGuide id="monthlyReview" /></h1>
            <p className="ec-rpt__sub">Your month in one place: performance, execution, psychology, and what to work on next.</p>
            <FeatureHint id="monthlyReview" />
          </div>
          <select className="ec-rpt__select" aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)}>
            {months.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </div>

        {state.kind === "loading" && (
          <>
            <div className="ec-rpt__stats">{[0, 1, 2, 3].map((i) => <Placeholder key={i} height={96} radius={16} />)}</div>
            <Placeholder height={260} radius={16} />
          </>
        )}

        {state.kind === "locked" && (
          <LockedFeature
            tierLabel="Elite"
            title="A full review of every month"
            text="Performance against last month, execution, psychology and a plan for next month — written from your own trades."
          >
            <SampleReview />
          </LockedFeature>
        )}

        {state.kind === "error" && (
          <Card><ErrorState title="Couldn't load your monthly review" onRetry={() => { listQuery.refetch(); reviewQuery.refetch(); }} /></Card>
        )}

        {state.kind === "missing" && (
          <Card>
            <EmptyState
              icon={<Sparkles size={22} />}
              title="No review for this month yet"
              body={generate.isError
                ? (generate.error?.data?.message || "Couldn't create the review. Try again in a minute.")
                : "Create it now — it reads your trades, reflections and missions for the month. Takes up to 2 minutes. You can leave this page and come back."}
              action={<Button loading={generate.isPending} onClick={() => generate.mutate()}>Create my review</Button>}
            />
          </Card>
        )}

        {state.kind === "ready" && (
          <>
            {review.stale && (
              <p className="ec-rpt__meta">You added or edited trades for this month after the review was written.</p>
            )}
            <div className="ec-rpt__stats">
              <StatCard label="Net P&L" value={money(stats.netPnL)} hint={deltaText(stats.netDelta, { money })} />
              <StatCard label="Win rate" value={pctText(stats.winRate)} hint={deltaText(stats.winRateDelta, { suffix: " pts" })} />
              <StatCard label="Trades" value={stats.trades} hint={deltaText(stats.tradesDelta)} />
              <StatCard label="Profit factor" value={stats.profitFactor === null ? "—" : Number(stats.profitFactor).toFixed(2)} />
            </div>

            <Card>
              <CardHeader title={summary.headline || "Your month"} />
              {summary.narrative && <p className="ec-rpt__prose">{summary.narrative}</p>}
            </Card>

            <div className="ec-rpt__two">
              {Array.isArray(summary.wins) && summary.wins.length > 0 && (
                <Card>
                  <CardHeader title="What went well" />
                  <ul className="ec-rpt__list">{summary.wins.map((w, i) => <li key={i}>✓ {w}</li>)}</ul>
                </Card>
              )}
              {Array.isArray(summary.nextMonthPlan) && summary.nextMonthPlan.length > 0 && (
                <Card>
                  <CardHeader title="Plan for next month" />
                  <ol className="ec-rpt__list" style={{ paddingLeft: 18, listStyle: "decimal" }}>
                    {summary.nextMonthPlan.map((p, i) => <li key={i}>{p}</li>)}
                  </ol>
                </Card>
              )}
            </div>

            {Array.isArray(summary.focusAreas) && summary.focusAreas.length > 0 && (
              <Card>
                <CardHeader title="Focus areas" />
                <div style={{ display: "grid", gap: 12 }}>
                  {summary.focusAreas.map((f, i) => (
                    <div key={i} className="ec-rpt__focus">
                      <b>{f.title}</b>
                      {f.evidence && <p>{f.evidence}</p>}
                      {f.action && f.action !== f.title && <p style={{ marginTop: 6, color: "var(--ec-text)" }}>→ {f.action}</p>}
                    </div>
                  ))}
                </div>
              </Card>
            )}

            <div className="ec-rpt__two">
              {snap.execution && (
                <Card>
                  <CardHeader title="Execution" />
                  <dl className="ec-rpt__kv">
                    <div><dt>Average result per trade</dt><dd>{rText(snap.execution.riskReward?.avgRealisedR)}</dd></div>
                    <div><dt>Stop kept on losing trades</dt><dd>{pctText(snap.execution.stopLoss?.respectedRate)}</dd></div>
                    <div><dt>Target reached on wins</dt><dd>{pctText(snap.execution.takeProfit?.reachedRate)}</dd></div>
                    <div><dt>Fees</dt><dd>{money(snap.execution.costDrag?.totalFees)}</dd></div>
                  </dl>
                </Card>
              )}
              {snap.psychology && (
                <Card>
                  <CardHeader title="Psychology" />
                  <dl className="ec-rpt__kv">
                    <div><dt>Cost of emotions and mistakes</dt><dd className="ec-rpt__bad">{money(snap.psychology.totalPsychologyCost)}</dd></div>
                    {(snap.psychology.topLeaks || []).map((l) => (
                      <div key={`${l.type}-${l.name}`}><dt>{l.name}</dt><dd>{money(l.cost)}</dd></div>
                    ))}
                  </dl>
                </Card>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
