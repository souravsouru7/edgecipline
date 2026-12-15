"use client";

import Link from "next/link";
import { Dna } from "lucide-react";
import { Button, EmptyState as StateEmpty } from "@/features/shared/components/ui";
import { marketRoutes } from "@/features/shared/navigation";

// Below this the report still builds, but says less. Matches the coach's
// "around 20 trades" wording in the no-data report.
const SHARP_AT = 20;

function formatDay(value) {
  const d = value ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/**
 * No report yet for this market + window. While the first one is being
 * generated (it can take a minute) the same slot explains the wait.
 *
 * `tradeCount` is the number of trades in this window (null = not known yet,
 * then the plain "Build" state shows). `suggested` is a longer window that
 * does have trades: { value, label, long }.
 */
export default function EmptyState({
  onGenerate,
  isGenerating,
  market,
  periodLabel,
  tradeCount = null,
  suggested = null,
  lastTradeDate = null,
  onUsePeriod,
}) {
  const r = marketRoutes(market);
  const windowLabel = periodLabel || "selected window";

  if (isGenerating) {
    return (
      <div className="ec-card">
        <StateEmpty
          icon={<Dna size={22} />}
          title="Reading your trades…"
          body="The coach is working through your trades for this window. This can take up to 2 minutes; you can leave this page and come back."
        />
      </div>
    );
  }

  // Nothing in this window.
  if (tradeCount === 0) {
    const day = formatDay(lastTradeDate);
    if (suggested) {
      return (
        <div className="ec-card">
          <StateEmpty
            icon={<Dna size={22} />}
            title={`No trades in the ${windowLabel}`}
            body={`${day ? `Your last trade was on ${day}. ` : ""}Switch to the ${suggested.long} to build your Trading DNA from it.`}
            action={
              <>
                <Button onClick={() => onUsePeriod?.(suggested.value)}>Use {suggested.long}</Button>
                <Button as={Link} href={r.addTrade} variant="ghost">Log a trade</Button>
              </>
            }
          />
        </div>
      );
    }
    return (
      <div className="ec-card">
        <StateEmpty
          icon={<Dna size={22} />}
          title="No trades yet"
          body="Your Trading DNA is read from the trades you log: your style, what's working, blind spots, and the single change that would help most."
          action={<Button as={Link} href={r.addTrade}>Log your first trade</Button>}
        />
      </div>
    );
  }

  const few = Number.isFinite(tradeCount) && tradeCount > 0 && tradeCount < SHARP_AT;
  const body = few
    ? `Build one from your ${tradeCount} trade${tradeCount === 1 ? "" : "s"} over the ${windowLabel}. With this few it will be rough; it gets sharper around ${SHARP_AT}.`
    : `Build one from your trades over the ${windowLabel}: your trading style, what's working, blind spots, and the single change that would help most.`;

  return (
    <div className="ec-card">
      <StateEmpty
        icon={<Dna size={22} />}
        title="No Trading DNA for this window yet"
        body={body}
        action={
          <>
            <Button onClick={onGenerate}>Build my Trading DNA</Button>
            {tradeCount === null ? (
              <Button as={Link} href={r.addTrade} variant="ghost">Log a trade</Button>
            ) : null}
          </>
        }
      />
    </div>
  );
}
