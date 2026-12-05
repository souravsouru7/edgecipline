"use client";

// What each setup rule earned (Pro and up): one quiet line under each rule,
// and one note under the Rules heading (lock, or "not enough trades yet").
// Loading or errors show nothing — the editor works exactly as before.

import "./ruleResult.css";
import LockedFeature from "@/features/premium/components/LockedFeature";
import { formatMoney, lockedTierLabel, ruleResultFor, tradesLabel } from "@/features/setups/utils/ruleResult.mjs";

function Money({ pnl, currency }) {
  const cls = pnl > 0 ? "ec-rule-result__pnl is-up" : pnl < 0 ? "ec-rule-result__pnl is-down" : "ec-rule-result__pnl";
  return <b className={cls}>{formatMoney(pnl, currency)}</b>;
}

export default function RuleResult({ setupStats, label, currency = "$" }) {
  const r = ruleResultFor(setupStats, label);
  if (!r) return null;
  if (r.kind === "always") {
    return (
      <p className="ec-rule-result">
        {r.side === "followed" ? "Followed" : "Skipped"} on all {tradesLabel(r.trades)}
      </p>
    );
  }
  return (
    <p className="ec-rule-result">
      <span>Followed: {tradesLabel(r.followed.trades)} · <Money pnl={r.followed.pnl} currency={currency} /></span>
      <span>Skipped: {tradesLabel(r.skipped.trades)} · <Money pnl={r.skipped.pnl} currency={currency} /></span>
    </p>
  );
}

/** Under the Rules heading: the lock for Free/Starter, or the "need more trades" line. */
export function RuleStatsNote({ stats, setupStats, minTrades = 5 }) {
  const tier = lockedTierLabel(stats);
  if (tier) {
    return (
      <LockedFeature
        compact
        className="ec-rule-result__lock"
        tierLabel={tier}
        from="setup-rule-stats"
        title="See what each rule earns you"
        text="Money made when you followed each rule, and lost when you skipped it."
      />
    );
  }
  if (stats?.status === "ready" && setupStats && !setupStats.enough) {
    return <p className="ec-rule-result__note">Results show after {minTrades} trades with this setup.</p>;
  }
  return null;
}
