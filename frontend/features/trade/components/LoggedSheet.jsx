"use client";

import "./loggedSheet.css";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getLossDebrief } from "@/services/tradeApi";
import { useTrialStatus } from "@/features/shared/hooks/useTrialStatus";
import { useMarket } from "@/context/MarketContext";
import { PENDING_MAX_TRIES, PENDING_RETRY_MS, debriefView } from "@/features/trade/lib/lossDebrief.mjs";
import { loggedLoser } from "@/features/trade/lib/loggedDebrief.mjs";
import { lossDebriefTitle } from "@/features/premium/utils/lockedInsights.mjs";
import { CheckCircle2 } from "lucide-react";
import { Button, ResponsiveModal } from "@/features/shared/components/ui";
import * as haptics from "@/utils/haptics";
import { getMindMicro } from "@/features/mind-progress/api/mindProgressApi";
import { MIND_KEY } from "@/features/mind-progress/hooks/useMindProgress";
import { enqueueCelebrations } from "@/features/mind-progress/rewardBus";
import { disciplineLine, insightLine } from "@/features/trade/lib/loggedLine.mjs";

/**
 * After a save: "Logged ✓", one discipline line, one personal insight when
 * Mind Score has one. Calm on purpose — a check, a haptic, a line. Never
 * celebrates a winning trade; it rewards following the plan and logging.
 *
 * @param {{ trade: object|null, onViewTrade: () => void, onDone: () => void }} props
 *   `trade` is the create response (with `discipline`); null = closed.
 */
export default function LoggedSheet({ trade, onViewTrade, onDone }) {
  return trade ? <LoggedBody trade={trade} onViewTrade={onViewTrade} onDone={onDone} /> : null;
}

/**
 * AI Loss Debrief for the trade just saved (Pro and up), so it isn't only on
 * the trade page. Shows nothing below Pro (the after-loss prompt already
 * covers that), on errors, or if it is still not ready after the retries —
 * the trade page always has it. Same cache key as LossDebriefCard, so the
 * trade page opens with it already loaded.
 */
function LoggedDebrief({ saved }) {
  const { entitlements } = useTrialStatus();
  const { currentMarket } = useMarket();
  const market = currentMarket === "Indian_Market" ? "Indian_Market" : "Forex";
  const pick = loggedLoser(saved);
  const allowed = entitlements?.features?.lossDebrief === true;
  const id = pick?.trade?._id;
  const query = useQuery({
    queryKey: ["loss-debrief", market, id],
    queryFn: () => getLossDebrief(id, market),
    enabled: Boolean(allowed && id),
    staleTime: 5 * 60 * 1000,
    retry: false,
    refetchInterval: (q) => (q.state.data?.status === "pending" && q.state.dataUpdateCount < PENDING_MAX_TRIES ? PENDING_RETRY_MS : false),
  });

  if (!allowed || !pick) return null;
  if (pick.many) {
    return <p className="ec-logged__note">Each losing trade has its own AI Loss Debrief on its trade page.</p>;
  }
  const gaveUp = query.data?.status === "pending" && query.dataUpdateCount >= PENDING_MAX_TRIES;
  const view = debriefView(query.data, { loading: query.isLoading, failed: query.isError });
  if (gaveUp || view.kind === "error" || view.kind === "locked" || view.kind === "hidden") return null;

  return (
    <div className="ec-logged__insight ec-logged__debrief" aria-live="polite">
      <span className="ec-logged__insight-label">
        {lossDebriefTitle(pick.trade.profit, market === "Indian_Market" ? "₹" : "$")}
      </span>
      {view.kind === "loading" ? (
        <p className="ec-logged__muted">Your coach is looking at this loss…</p>
      ) : (
        <>
          {view.why && <p><b>Why:</b> {view.why}</p>}
          {view.next && <p><b>Next time:</b> {view.next}</p>}
          {view.note && <p className="ec-logged__muted">{view.note}</p>}
        </>
      )}
    </div>
  );
}

function LoggedBody({ trade, onViewTrade, onDone }) {
  const qc = useQueryClient();
  const [insight, setInsight] = useState(null);
  const celebrations = useRef([]);

  useEffect(() => {
    void haptics.success();
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    getMindMicro(controller?.signal)
      .then((micro) => {
        if (controller?.signal.aborted) return;
        qc.invalidateQueries({ queryKey: MIND_KEY });
        celebrations.current = micro?.celebrations || [];
        setInsight(insightLine(micro));
      })
      .catch(() => {});
    return () => controller?.abort();
  }, [qc]);

  // Level-ups / Mind Wins still get their moment, after this sheet.
  const finish = (next) => () => {
    const pending = celebrations.current;
    next();
    if (pending.length) setTimeout(() => enqueueCelebrations(pending), 600);
  };

  return (
    <ResponsiveModal open onClose={finish(onDone)} title="Saved" width={420}>
      <div className="ec-logged" role="status" aria-live="polite">
        <span className="ec-logged__check" aria-hidden="true"><CheckCircle2 size={40} /></span>
        <p className="ec-logged__title">Logged</p>
        <p className="ec-logged__line">{disciplineLine(trade.discipline)}</p>
        <LoggedDebrief saved={trade} />
        {insight && (
          <div className="ec-logged__insight">
            <span className="ec-logged__insight-label">Mind Score</span>
            <p>{insight}</p>
          </div>
        )}
        <div className="ec-logged__actions">
          {trade._id && <Button variant="secondary" block onClick={finish(onViewTrade)}>View trade</Button>}
          <Button block onClick={finish(onDone)}>Done</Button>
        </div>
      </div>
    </ResponsiveModal>
  );
}
