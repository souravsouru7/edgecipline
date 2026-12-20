"use client";

import "./you.css";
import Link from "next/link";
import {
  Brain, ChevronRight, Flag, Flame, LogOut, NotebookPen,
} from "lucide-react";
import PageHeader from "@/features/shared/components/PageHeader";
import { Button, Card } from "@/features/shared/components/ui";
import { useMarket } from "@/context/MarketContext";
import { useRequireAuth } from "@/features/auth/hooks/useRequireAuth";
import { useUserProfile } from "@/features/auth/hooks/useUserProfile";
import { useLogout } from "@/features/auth/hooks/useLogout";
import { useTrialStatus } from "@/features/shared/hooks/useTrialStatus";
import { useMindCard } from "@/features/mind-progress/hooks/useMindProgress";
import { useStreaks } from "@/features/streaks/hooks/useStreaks";
import { planLabel } from "@/features/premium/utils/planLabel.mjs";
import { marketRoutes, secondaryNav, toolsNav } from "@/features/shared/navigation";
import { pricingHref } from "@/features/premium/utils/pricingLink.mjs";

function Row({ href, Icon, label, hint }) {
  return (
    <li>
      <Link href={href} className="ec-more__row ec-focusable">
        <span className="ec-more__icon"><Icon size={19} aria-hidden="true" /></span>
        <span className="ec-more__text"><strong>{label}</strong>{hint && <small>{hint}</small>}</span>
        <ChevronRight size={18} className="ec-more__chev" aria-hidden="true" />
      </Link>
    </li>
  );
}

/**
 * "You": your progress (Mind Score, Streaks, Reflections, Missions), your
 * tools (Checklist, Setups, Coach) and your account. The phone tab bar's
 * fifth tab; everything that isn't Home, Journal or Insights lives here.
 */
export default function YouPage() {
  const { ready } = useRequireAuth();
  const { currentMarket } = useMarket();
  const { profile } = useUserProfile();
  const trialStatus = useTrialStatus();
  const logout = useLogout();
  const mind = useMindCard({ enabled: ready });
  const streaks = useStreaks();
  const r = marketRoutes(currentMarket);

  // The plan they pay for, not the 7-day Pro taste ("Starter plan · Pro free · 5 days left").
  const plan = planLabel(trialStatus, profile);
  const planText = plan
    ? [/plan|trial/i.test(plan.label) ? plan.label : `${plan.label} plan`, plan.note].filter(Boolean).join(" · ")
    : null;
  const mindData = mind.data;
  const score = mindData && (mindData.status === "active" || mindData.status === "stale") ? Math.round(mindData.score) : null;
  const streak = Number(streaks.data?.journal?.current) || 0;

  return (
    <div className="ec-app ec-home">
      <PageHeader showMarketSwitcher={false} title="You" />
      <main className="ec-page ec-you">
        <header className="ec-you__head">
          <h1 className="ec-edit__title">{profile?.name || "You"}</h1>
          <p className="ec-edit__sub">{planText && <>{planText} · </>}<Link href={pricingHref(null, "you")} className="ec-you__link">See plans</Link></p>
        </header>

        <div className="ec-you__glance">
          <Card className="ec-you__stat">
            <Link href={r.progress} className="ec-you__stat-link ec-focusable">
              <span className="ec-you__stat-label">Mind Score</span>
              <span className="ec-you__stat-value">{score ?? "—"}</span>
              <span className="ec-you__stat-sub">{score == null ? "Builds as you journal" : "Calm, discipline, honest journaling"}</span>
            </Link>
          </Card>
          <Card className="ec-you__stat">
            <Link href={r.streaks} className="ec-you__stat-link ec-focusable">
              <span className="ec-you__stat-label">Journal streak</span>
              {streak > 0 ? (
                <>
                  <span className="ec-you__stat-value">{streak}</span>
                  <span className="ec-you__stat-sub">{streak === 1 ? "day" : "days"} in a row</span>
                </>
              ) : (
                <>
                  <span className="ec-you__stat-start">Start a streak</span>
                  <span className="ec-you__stat-sub">Journal today to begin</span>
                </>
              )}
            </Link>
          </Card>
        </div>

        <section aria-labelledby="you-progress">
          <h2 id="you-progress" className="ec-you__h2">Your progress</h2>
          <ul className="ec-more">
            <Row href={r.progress} Icon={Brain} label="Mind Score" hint="How steady your trading mind is" />
            <Row href={r.streaks} Icon={Flame} label="Streaks" hint="Days you journaled, checked, kept your rules" />
            <Row href={r.reflection} Icon={NotebookPen} label="Reflections" hint="Your end-of-day notes and history" />
            <Row href={r.missions} Icon={Flag} label="Missions" hint="Small goals and the Discipline Programme" />
          </ul>
        </section>

        <section aria-labelledby="you-tools">
          <h2 id="you-tools" className="ec-you__h2">Tools</h2>
          <ul className="ec-more">
            {toolsNav(currentMarket).map((i) => <Row key={i.key} href={i.href} Icon={i.Icon} label={i.label} hint={i.hint} />)}
          </ul>
        </section>

        <section aria-labelledby="you-account">
          <h2 id="you-account" className="ec-you__h2">Account</h2>
          <ul className="ec-more">
            {secondaryNav(currentMarket).map((i) => <Row key={i.key} href={i.href} Icon={i.Icon} label={i.label} hint={i.hint} />)}
          </ul>
        </section>

        <Button variant="secondary" block icon={<LogOut size={16} />} onClick={logout}>Log out</Button>
      </main>
    </div>
  );
}
