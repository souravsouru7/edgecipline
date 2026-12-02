"use client";

import "./loggedSheet.css";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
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
