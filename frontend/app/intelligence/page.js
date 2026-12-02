"use client";

import "@/features/insights/components/insights.css";
import { Suspense } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3, ChevronRight, Compass, Dna, Flame, LineChart, ShieldCheck, Sparkles, TriangleAlert,
} from "lucide-react";
import ErrorBoundary from "@/components/ErrorBoundary";
import PageHeader from "@/features/shared/components/PageHeader";
import { NeedsMoreData, Placeholder } from "@/features/shared/components/ui";
import { useAnalytics } from "@/features/analytics/hooks/useAnalytics";
import { MARKETS, useMarket } from "@/context/MarketContext";
import { marketRoutes } from "@/features/shared/navigation";
import AskCoachButton from "@/features/coach-chat/components/AskCoachButton";
import ReportsHub from "@/features/insights/components/ReportsHub";

function money(value, symbol) {
  const v = Number(value || 0);
  return `${v >= 0 ? "+" : "-"}${symbol}${Math.abs(v).toFixed(2)}`;
}

function InsightLink({ href, Icon, title, line, note, progress, wide = false }) {
  return (
    <li className={wide ? "ec-hub__card--wide" : undefined}>
      <Link href={href} className="ec-hub__card ec-focusable">
        <span className="ec-hub__icon" aria-hidden="true"><Icon size={20} /></span>
        <span className="ec-hub__text">
          <span className="ec-hub__title">{title}</span>
          <span className="ec-hub__line">{line}</span>
          {note && <span className="ec-hub__note">{note}</span>}
          {progress && <NeedsMoreData compact have={progress.have} need={progress.need} />}
        </span>
        <ChevronRight size={18} className="ec-hub__chev" aria-hidden="true" />
      </Link>
    </li>
  );
}

/**
 * Insights: Analytics (your numbers and patterns) and the Reports hub
 * (every report in one place), plus Ask coach. Same page for both markets.
 */
function InsightsContent() {
  const { loading, data } = useAnalytics();
  const { currentMarket } = useMarket();
  const pathname = usePathname();
  // Trust the path first: on a fresh load of /indian-market/intelligence the
  // market context is still syncing for the first render.
  const indian = pathname?.startsWith("/indian-market") || currentMarket === MARKETS.INDIAN_MARKET;
  const market = indian ? MARKETS.INDIAN_MARKET : MARKETS.FOREX;
  const r = marketRoutes(market);
  const symbol = indian ? "₹" : "$";
  const deep = (forex, indianPath) => (indian ? indianPath : forex);

  const summary = data?.summary;
  const totalTrades = summary?.totalTrades || 0;
  const tradingDNA = data?.tradingDNA;
  const patterns = data?.patterns;
  const psychologyCost = data?.psychologyCost;
  const selfAwareness = data?.selfAwareness;
  const psychology = data?.psychology;
  const bestPattern = patterns?.summary?.topPositivePattern;
  const riskPattern = patterns?.summary?.topNegativePattern;
  const topLeak =
    psychologyCost?.topLeaks?.[0] ||
    psychologyCost?.behavioralDNA?.mostExpensiveMistake ||
    psychologyCost?.behavioralDNA?.mostExpensiveEmotion;
  const identity = tradingDNA?.dnaSummary?.tradingIdentity;
  const adherence = psychology?.scoreBreakdown?.planAdherencePct;

  return (
    <div className="ec-app ec-home">
      <PageHeader showMarketSwitcher title="Insights" />
      <main className="ec-page ec-insights">
        <header className="ec-insights__head">
          <div>
            <h1 className="ec-edit__title">Insights</h1>
            <p className="ec-edit__sub">Your numbers, your patterns and every report, in one place.</p>
          </div>
          <AskCoachButton
            variant="ghost"
            market={market}
            anchor={{ kind: "dashboard", label: "Insights" }}
            defaultPrompt="Looking at my numbers and reports, what's the one thing I should work on this week?"
            label="Ask coach"
          />
        </header>

        <section aria-labelledby="insights-analytics">
          <h2 id="insights-analytics" className="ec-insights__h2">Analytics</h2>
          <p className="ec-insights__sub">What makes you money, what costs you, and how you&apos;re changing.</p>
          {loading && !summary ? (
            <div className="ec-insights__grid">
              {[0, 1, 2, 3].map((i) => <Placeholder key={i} height={88} radius={16} />)}
            </div>
          ) : (
            <ul className="ec-insights__grid">
              <InsightLink
                wide
                href={r.analytics}
                Icon={BarChart3}
                title="Analytics"
                line="Win rate, P&L, sessions, setups and risk, all in one view."
                note={`${totalTrades} ${totalTrades === 1 ? "trade" : "trades"} so far`}
              />
              <InsightLink
                href="/trading-dna"
                Icon={Dna}
                title="Trading DNA"
                line={identity || "Your trading identity: when, what and how you trade best."}
                progress={tradingDNA?.insufficient ? { have: totalTrades, need: 5 } : null}
              />
              <InsightLink
                href={deep("/analytics/patterns", "/indian-market/intelligence/patterns")}
                Icon={Sparkles}
                title="Best patterns"
                line={bestPattern ? `${bestPattern.description}: ${bestPattern.winRate}% win rate over ${bestPattern.count} trades.` : "Conditions where you trade at your best."}
                progress={patterns?.insufficient ? { have: totalTrades, need: 5 } : null}
              />
              <InsightLink
                href={deep("/analytics/psychology-cost", "/indian-market/intelligence/psychology-cost")}
                Icon={Flame}
                title="Psychology cost"
                line={topLeak ? `Biggest leak: ${topLeak.name || topLeak.type} (${money(topLeak.cost ?? topLeak.netPnL ?? topLeak.profit, symbol)}).` : "What emotions and mistakes cost you in money."}
              />
              {indian && (
                <InsightLink
                  href="/indian-market/intelligence/risk-patterns"
                  Icon={TriangleAlert}
                  title="Risk patterns"
                  line={riskPattern ? `${riskPattern.description}: ${riskPattern.winRate}% win rate. Worth a guardrail.` : "Repeated loss clusters and risky combinations."}
                />
              )}
              <InsightLink
                href={deep("/analytics/self-awareness", "/indian-market/intelligence/self-awareness")}
                Icon={Compass}
                title="Self-awareness"
                line={selfAwareness && !selfAwareness.insufficient
                  ? `${selfAwareness.matchCount || 0} of ${selfAwareness.trackedCount || selfAwareness.totalTrackedTrades || 0} reviews matched how the trade really went.`
                  : "How well you grade your own trades."}
              />
              <InsightLink
                href={deep("/discipline", "/indian-market/discipline")}
                Icon={ShieldCheck}
                title="Discipline"
                line={adherence ? `You followed your plan on ${Number(adherence).toFixed(0)}% of trades.` : "Which rules you keep, which you break, and what that costs."}
              />
              <InsightLink
                href={`/psychology-timeline?market=${encodeURIComponent(market)}`}
                Icon={LineChart}
                title="Psychology timeline"
                line="Mood, discipline and P&L over time, side by side."
              />
            </ul>
          )}
        </section>

        <section id="reports" aria-labelledby="insights-reports">
          <h2 id="insights-reports" className="ec-insights__h2">Reports</h2>
          <p className="ec-insights__sub">Every report, one tap away.</p>
          <ReportsHub market={market} />
        </section>
      </main>
    </div>
  );
}

export default function InsightsPage() {
  return (
    <ErrorBoundary fallback={<div className="ec-page">Insights failed to load. Please refresh.</div>}>
      <Suspense>
        <InsightsContent />
      </Suspense>
    </ErrorBoundary>
  );
}
