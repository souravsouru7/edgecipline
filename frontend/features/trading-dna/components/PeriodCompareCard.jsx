"use client";

// Elite: "How you changed" — the latest 30-day, 90-day and 1-year Trading DNA
// side by side (GET /trading-dna/compare). Below Elite: a one-line lock.

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { Card, CardHeader, Placeholder } from "@/features/shared/components/ui";
import LockedFeature from "@/features/premium/components/LockedFeature";
import { useEntitlement } from "@/features/premium/hooks/useEntitlement";
import { getTradingDnaCompare } from "../api/tradingDnaApi";
import { fmtMoney } from "./tokens";

const PERIOD_LABELS = { "30d": "Last 30 days", "90d": "Last 90 days", "365d": "Last year" };

const ROWS = [
  { label: "Style", get: (p) => p.archetype || "—" },
  { label: "Trades", get: (p) => p.sample?.totalTrades ?? "—" },
  { label: "Win rate", get: (p) => (p.performance?.winRatePct == null ? "—" : `${p.performance.winRatePct}%`) },
  { label: "Net P&L", get: (p, market) => (p.performance?.netPnL == null ? "—" : fmtMoney(p.performance.netPnL, market)) },
  { label: "Psychology score", get: (p) => p.psychologySummary?.score ?? "—" },
  { label: "Plan followed", get: (p) => (p.psychologySummary?.planAdherencePct == null ? "—" : `${p.psychologySummary.planAdherencePct}%`) },
];

export default function PeriodCompareCard({ market = "Forex" }) {
  const access = useEntitlement("tradingDna", "multi_period");
  const query = useQuery({
    queryKey: ["trading-dna", "compare", market],
    queryFn: () => getTradingDnaCompare({ marketType: market }),
    enabled: access.allowed,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  if (access.loading) return null;
  if (!access.allowed) {
    return (
      <LockedFeature
        compact
        tierLabel={access.requiredTierLabel || "Elite"}
        title="How you changed"
        text="Compare your 30-day, 90-day and 1-year DNA side by side."
      />
    );
  }

  const periods = query.data?.periods || [];
  const built = periods.filter((p) => p.reportId);

  return (
    <Card>
      <CardHeader title="How you changed" subtitle="Your latest 30-day, 90-day and 1-year reports side by side" />
      {query.isLoading ? (
        <Placeholder height={180} radius={12} />
      ) : query.isError ? (
        <p className="ec-rpt__meta">Couldn&apos;t load the comparison. <button type="button" className="ec-link" onClick={() => query.refetch()}>Try again</button></p>
      ) : built.length < 2 ? (
        <p className="ec-rpt__meta">
          <History size={14} aria-hidden="true" style={{ verticalAlign: "-2px", marginRight: 6 }} />
          Build at least two periods (pick 30 days, 90 days or 1 year above and build each) to compare them.
        </p>
      ) : (
        <div className="ec-rpt__table-wrap">
          <table className="ec-rpt__table">
            <thead>
              <tr>
                <th />
                {periods.map((p) => <th key={p.periodType}>{PERIOD_LABELS[p.periodType] || p.periodType}</th>)}
              </tr>
            </thead>
            <tbody>
              {ROWS.map((row) => (
                <tr key={row.label}>
                  <td>{row.label}</td>
                  {periods.map((p) => <td key={p.periodType}>{p.reportId ? row.get(p, market) : <span className="ec-rpt__meta">Not built</span>}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="ec-rpt__meta" style={{ marginTop: 10 }}>
        Want the full picture month by month? See your <Link href="/monthly-review" className="ec-link">monthly review</Link>.
      </p>
    </Card>
  );
}
