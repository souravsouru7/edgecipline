"use client";

import "@/features/insights/components/insights.css";
import { Suspense } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowRight, BarChart3, CalendarCheck, Plus, CheckSquare, ChevronRight, Compass, Dna, Flame, LineChart, MessageCircle, ShieldCheck, Sparkles, TriangleAlert,
} from "lucide-react";
import ErrorBoundary from "@/components/ErrorBoundary";
import PageHeader from "@/features/shared/components/PageHeader";
import { Button, Money, NeedsMoreData, Placeholder, ProgressBar } from "@/features/shared/components/ui";
import { useAnalytics } from "@/features/analytics/hooks/useAnalytics";
import { MARKETS, useMarket } from "@/context/MarketContext";
import { marketRoutes } from "@/features/shared/navigation";
import AskCoachButton from "@/features/coach-chat/components/AskCoachButton";
import ReportsHub from "@/features/insights/components/ReportsHub";
import { MIN_TRADES, biggestLeak, focusOf, questionAnswers } from "@/features/insights/utils/questionAnswers.mjs";

function InsightLink({ href, Icon, title, line, amount, currency, note, progress, wide = false }) {
  return (
    <li className={wide ? "ec-hub__card--wide" : undefined}>
      <Link href={href} className="ec-hub__card ec-focusable">
        <span className="ec-hub__icon" aria-hidden="true"><Icon size={20} /></span>
        <span className="ec-hub__text">
          <span className="ec-hub__title">{title}</span>
          <span className="ec-hub__line">
            {line}
            {amount !== undefined && amount !== null && <> <Money value={amount} currency={currency} signed /></>}
          </span>
          {note && <span className="ec-hub__note">{note}</span>}
          {progress && <NeedsMoreData compact have={progress.have} need={progress.need} />}
        </span>
        <ChevronRight size={18} className="ec-hub__chev" aria-hidden="true" />
      </Link>
    </li>
  );
}

// One question a trader asks, a plain answer from their own trades (hidden
// when there isn't enough data), then the pages that go deeper.
function QuestionGroup({ id, title, sub, answer, currency, children }) {
  return (
    <section className="ec-inspage__group" aria-labelledby={id}>
      <h2 id={id} className="ec-inspage__q">{title}</h2>
      <p className="ec-inspage__sub">{sub}</p>
      {answer && (
        <p className="ec-inspage__answer">
          {answer.text}
          {answer.amount !== undefined && <> <Money value={answer.amount} currency={currency} signed />.</>}
          {answer.after && <> {answer.after}</>}
        </p>
      )}
      <ul className="ec-inspage__grid">{children}</ul>
    </section>
  );
}

// The one thing to look at first, so the page doesn't open on eleven equal
// cards. One big number, one sentence, one button.
function FocusCard({ focus, currency, routes, deep }) {
  if (!focus) return null;
  if (focus.kind === "start") {
    const left = focus.need - focus.have;
    return (
      <section className="ec-focus" aria-labelledby="focus-title">
        <p className="ec-focus__eyebrow">Your insights are almost ready</p>
        <h2 id="focus-title" className="ec-focus__title">
          {left === 1 ? "Log 1 more trade" : `Log ${left} more trades`}
        </h2>
        <p className="ec-focus__line">
          Then you&apos;ll see what makes you money, what costs you, and the one habit to fix first.
        </p>
        <ProgressBar value={focus.have} max={focus.need} label={`${focus.have} of ${focus.need} trades`} />
        <p className="ec-focus__meta">{focus.have} of {focus.need} trades</p>
        <Button as={Link} href={routes.addTrade} icon={<Plus size={16} aria-hidden />}>Log a trade</Button>
      </section>
    );
  }
  if (focus.kind === "leak") {
    return (
      <section className="ec-focus" aria-labelledby="focus-title">
        <p className="ec-focus__eyebrow">Your focus right now</p>
        <h2 id="focus-title" className="ec-focus__title">{focus.name}</h2>
        <p className="ec-focus__big"><Money value={focus.cost} currency={currency} signed /></p>
        <p className="ec-focus__line">
          That&apos;s what this habit has cost you{focus.count ? ` over ${focus.count} ${focus.count === 1 ? "trade" : "trades"}` : ""}.
          Fix this one first. Everything else can wait.
        </p>
        <Button
          as={Link}
          variant="secondary"
          href={deep("/analytics/psychology-cost", "/indian-market/intelligence/psychology-cost")}
          icon={<ArrowRight size={16} aria-hidden />}
        >
          See how it happens
        </Button>
      </section>
    );
  }
  return (
    <section className="ec-focus" aria-labelledby="focus-title">
      <p className="ec-focus__eyebrow">What&apos;s working for you</p>
      <h2 id="focus-title" className="ec-focus__title">{focus.description}</h2>
      <p className="ec-focus__big ec-num">{focus.winRate}% win rate</p>
      <p className="ec-focus__line">
        {focus.count ? `Over ${focus.count} trades. ` : ""}No habit is costing you money right now. Take more of these trades and keep it that way.
      </p>
      <Button
        as={Link}
        variant="secondary"
        href={deep("/analytics/patterns", "/indian-market/intelligence/patterns")}
        icon={<ArrowRight size={16} aria-hidden />}
      >
        See your best patterns
      </Button>
    </section>
  );
}

/**
 * Insights: five plain questions a trader asks (what makes me money, what
 * costs me money, what to improve, how I'm changing, what to do now), each
 * with a one-line answer from their own trades and the pages that go deeper.
 * Then the Reports hub. Same page for both markets.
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
  const leak = biggestLeak(psychologyCost);
  const identity = tradingDNA?.dnaSummary?.tradingIdentity;
  const adherence = psychology?.scoreBreakdown?.planAdherencePct;
  const answers = questionAnswers(data);
  const focus = focusOf(data);
  // While the focus card shows "log N more trades", the cards below don't
  // repeat that progress: one finish line is motivating, six are noise.
  const starting = focus?.kind === "start";
  // The focus card already names the biggest leak and its cost; the answer
  // below then adds only what's new (the risk pattern), not the same line.
  const costsAnswer = focus?.kind === "leak"
    ? (answers.costs?.watch ? { text: answers.costs.watch } : null)
    : answers.costs;
  const currency = indian ? "INR" : "USD";
  // Latest coaching cue from the trader's data. Hidden when there's none.
  const coachCue = data?.coachFeed?.insights?.[0];
  const coachLine = coachCue?.action || coachCue?.insight || null;

  return (
    <div className="ec-app ec-home">
      <PageHeader showMarketSwitcher title="Insights" />
      <main className="ec-page ec-inspage">
        <header className="ec-inspage__head">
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

        {loading && !summary ? (
          <div className="ec-inspage__grid">
            {[0, 1, 2, 3].map((i) => <Placeholder key={i} height={88} radius={16} />)}
          </div>
        ) : (
          <>
            <FocusCard focus={focus} currency={currency} routes={r} deep={deep} />

            <QuestionGroup
              id="q-money"
              title="What makes me money?"
              sub="Your strengths, and when you trade best."
              answer={answers.money}
              currency={currency}
            >
              <InsightLink
                href="/trading-dna"
                Icon={Dna}
                title="Trading DNA"
                line={identity || "Your trading identity: when, what and how you trade best."}
                progress={!starting && tradingDNA?.insufficient ? { have: totalTrades, need: MIN_TRADES } : null}
              />
              <InsightLink
                href={deep("/analytics/patterns", "/indian-market/intelligence/patterns")}
                Icon={Sparkles}
                title="Best patterns"
                line={bestPattern ? `${bestPattern.description}: ${bestPattern.winRate}% win rate over ${bestPattern.count} trades.` : "Conditions where you trade at your best."}
                progress={!starting && patterns?.insufficient ? { have: totalTrades, need: MIN_TRADES } : null}
              />
            </QuestionGroup>

            <QuestionGroup
              id="q-costs"
              title="What costs me money?"
              sub="Your leaks, and what each one costs."
              answer={costsAnswer}
              currency={currency}
            >
              <InsightLink
                href={deep("/analytics/psychology-cost", "/indian-market/intelligence/psychology-cost")}
                Icon={Flame}
                title="Psychology cost"
                line={leak ? `Biggest leak: ${leak.name}.` : "What emotions and mistakes cost you in money."}
                amount={leak?.cost}
                currency={currency}
              />
              <InsightLink
                href={deep("/analytics/patterns", "/indian-market/intelligence/risk-patterns")}
                Icon={TriangleAlert}
                title="Risk patterns"
                line={riskPattern ? `${riskPattern.description}: ${riskPattern.winRate}% win rate. Worth a rule.` : "Repeated losses and risky combinations."}
              />
            </QuestionGroup>

            <QuestionGroup
              id="q-improve"
              title="What should I improve?"
              sub="The next habit to work on."
              answer={answers.improve}
              currency={currency}
            >
              <InsightLink
                href={deep("/discipline", "/indian-market/discipline")}
                Icon={ShieldCheck}
                title="Discipline"
                line={adherence ? `You followed your plan on ${Number(adherence).toFixed(0)}% of trades.` : "Which rules you keep, which you break, and what that costs."}
              />
              <InsightLink
                href={deep("/analytics/self-awareness", "/indian-market/intelligence/self-awareness")}
                Icon={Compass}
                title="Self-awareness"
                line={selfAwareness && !selfAwareness.insufficient
                  ? `${selfAwareness.matchCount || 0} of ${selfAwareness.trackedCount || selfAwareness.totalTrackedTrades || 0} reviews matched how the trade really went.`
                  : "How well you grade your own trades."}
              />
            </QuestionGroup>

            <QuestionGroup
              id="q-changing"
              title="How am I changing?"
              sub="Your progress over time."
            >
              <InsightLink
                href={`/psychology-timeline?market=${encodeURIComponent(market)}`}
                Icon={LineChart}
                title="Psychology timeline"
                line="Mood, discipline and P&L over time, side by side."
              />
              <InsightLink
                href={r.reports}
                Icon={CalendarCheck}
                title="Weekly report"
                line="Your week in one page: what went well, what to fix, what to do next week."
              />
            </QuestionGroup>

            <QuestionGroup
              id="q-now"
              title="What should I do now?"
              sub="Turn this into your next trade."
            >
              {coachLine && (
                <InsightLink
                  href={deep("/dashboard#coach-feed", "/indian-market/dashboard#coach-feed")}
                  Icon={MessageCircle}
                  title={coachCue?.title || "Your coach says"}
                  line={coachLine}
                />
              )}
              <InsightLink
                href={r.checklist}
                Icon={CheckSquare}
                title="Pre-trade checklist"
                line="Check your rules before the next trade, so what you learn here shows up in your trading."
              />
            </QuestionGroup>

            <ul className="ec-inspage__grid">
              <InsightLink
                wide
                href={r.analytics}
                Icon={BarChart3}
                title="All your numbers"
                line="Win rate, P&L, sessions, setups and risk, all in one view."
                note={`${totalTrades} ${totalTrades === 1 ? "trade" : "trades"} so far`}
              />
            </ul>
          </>
        )}

        <section id="reports" aria-labelledby="insights-reports">
          <h2 id="insights-reports" className="ec-inspage__h2">Reports</h2>
          <p className="ec-inspage__sub">Every report, one tap away.</p>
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
