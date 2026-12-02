"use client";

import "./quickLogSheet.css";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, Field, Input, ResponsiveModal, SegmentedControl } from "@/features/shared/components/ui";
import { Chip, ChipGroup } from "@/features/shared/components/ui/Chip";
import { useToast } from "@/features/shared/components/ui/Toast";
import { createTrade } from "@/services/tradeApi";
import { marketRoutes } from "@/features/shared/navigation";
import { invalidateTradeDependentQueries } from "@/utils/queryInvalidation";
import { reportUserError } from "@/utils/userMessage";
import * as haptics from "@/utils/haptics";
import { announceJournalSaved } from "@/features/mind-progress/rewardBus";
import { applyQuotaFromResponse } from "@/features/trade/hooks/useTradeQuota";
import { isTradeLimitError, tradeLimitQuota, tradeLimitRequested } from "@/features/trade/lib/tradeLimit";
import { blockInvalidNumberKeys, sanitizeNumericInput } from "@/features/trade/lib/numericInput";
import { getTodayInputValue } from "@/features/trade/lib/dateInput";
import { EMOTIONS } from "@/features/trade/data/tradeTags.mjs";
import { readLogDefaults, rememberLogDefaults, rememberRiskUnit } from "@/features/trade/lib/logDefaults.mjs";
import { clearHandoff, fromChecklist, peekHandoff, putHandoff } from "@/features/trade/lib/logHandoff.mjs";
import { emptyQuickLog, quickLogPayload, quickLogToFormDraft, validateQuickLog } from "@/features/trade/lib/quickLog.mjs";
import TradeLimitDialog from "./TradeLimitDialog";
import LastFreeTradeSheet from "./LastFreeTradeSheet";

/**
 * Quick log: a trade in five taps. Instrument (remembered), long/short,
 * result in money or R, one emotion, "Followed my plan?". Same endpoint as
 * the full form (logMode "quick"); detail can be added later from Edit.
 *
 * @param {{ open: boolean, onClose: () => void, market: string, onSaved?: (trade: object, opts: { lastFreeQuota: object|null }) => void }} props
 *   onSaved gets the create response; the caller shows the reward sheet.
 */
export default function QuickLogSheet({ open, onClose, market, onSaved }) {
  // Re-mount per opening so each log starts fresh from the remembered defaults.
  return open ? <QuickLogBody onClose={onClose} market={market} onSaved={onSaved} /> : null;
}

function QuickLogBody({ onClose, market, onSaved }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { addToast } = useToast();
  const indian = market === "Indian_Market";
  const currency = indian ? "₹" : "$";
  const [fromList] = useState(() => fromChecklist(peekHandoff("checklist", market)));
  const [q, setQ] = useState(() => ({
    ...emptyQuickLog(market, readLogDefaults(market)),
    ...(fromList?.followedPlan ? { followedPlan: fromList.followedPlan } : {}),
  }));
  const [errors, setErrors] = useState({});
  const [limitBlock, setLimitBlock] = useState(null);
  const [lastFree, setLastFree] = useState(null);

  const set = (field, value) => {
    setQ((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };
  const setNumber = (field, allowNegative) => (e) => set(field, sanitizeNumericInput(e.target.value, { allowNegative }));

  const save = useMutation({
    mutationFn: (payload) => createTrade(payload, market),
    onSuccess: (res, payload) => {
      invalidateTradeDependentQueries(queryClient);
      const quota = applyQuotaFromResponse(queryClient, market, res);
      rememberLogDefaults(market, res && res.pair ? res : payload);
      clearHandoff("checklist", market);
      if (q.resultMode === "r") rememberRiskUnit(market, q.riskUnit);
      announceJournalSaved("trade", { handled: true });
      const lastFreeQuota = res?.showLastFreeTradeSheet && quota ? quota : null;
      if (!onSaved) {
        // No reward sheet host: fall back to a toast (and the last-free sheet).
        void haptics.success();
        addToast("Logged to your Journal", "success");
        if (lastFreeQuota) { setLastFree({ quota: lastFreeQuota }); return; }
        onClose();
        return;
      }
      onSaved(res && typeof res === "object" ? res : {}, { lastFreeQuota });
      onClose();
    },
    onError: (err) => {
      if (isTradeLimitError(err)) {
        setLimitBlock({ quota: tradeLimitQuota(err), requested: tradeLimitRequested(err) });
        return;
      }
      addToast(reportUserError("trade_create_failed", err, "We couldn't save this trade. Please try again."), "error");
    },
  });

  const submit = (e) => {
    e.preventDefault();
    const found = validateQuickLog(q, { market });
    setErrors(found);
    const first = Object.keys(found)[0];
    if (first) {
      document.querySelector(`[data-quick="${first}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const payload = quickLogPayload(q, { market, tradeDate: getTodayInputValue() });
    if (fromList) {
      if (fromList.strategy) payload.strategy = fromList.strategy;
      payload.setupRules = fromList.setupRules.map(({ label, followed }) => ({ label, followed }));
    }
    save.mutate(payload);
  };

  const moreDetail = () => {
    const { draft, instrumentType } = quickLogToFormDraft(q, market);
    putHandoff("draft", market, { draft, instrumentType });
    onClose();
    const routes = marketRoutes(market);
    router.push(instrumentType === "EQUITY" ? `${routes.addTrade}?type=EQUITY` : routes.addTrade);
  };

  return (
    <>
      <ResponsiveModal open onClose={onClose} title="Quick log" width={480}>
        <form className="ec-quick" onSubmit={submit} noValidate>
          {indian && (
            <SegmentedControl
              label="Instrument"
              block
              value={q.instrumentType}
              onChange={(v) => set("instrumentType", v)}
              options={[{ value: "OPTION", label: "Options" }, { value: "EQUITY", label: "Stocks" }]}
            />
          )}

          <div className="ec-quick__row" data-quick="symbol">
            <Field label={indian ? "Symbol" : "Pair"} required error={errors.symbol}>
              <Input
                value={q.symbol}
                onChange={(e) => set("symbol", e.target.value.toUpperCase().replace(/[^A-Z0-9 &.-]/g, ""))}
                placeholder={indian ? (q.instrumentType === "EQUITY" ? "TCS" : "NIFTY") : "EURUSD"}
                autoComplete="off"
                mono
              />
            </Field>
            <Field label="Side">
              <SegmentedControl
                label="Side"
                block
                value={q.side}
                onChange={(v) => set("side", v)}
                options={[{ value: "BUY", label: "Long" }, { value: "SELL", label: "Short" }]}
              />
            </Field>
          </div>

          <div className="ec-quick__result" data-quick={q.resultMode === "r" ? "r" : "profit"}>
            <div className="ec-quick__result-head">
              <span className="ec-field__label">Result</span>
              <SegmentedControl
                label="Result in"
                value={q.resultMode}
                onChange={(v) => set("resultMode", v)}
                options={[{ value: "pnl", label: currency }, { value: "r", label: "R" }]}
              />
            </div>
            {q.resultMode === "pnl" ? (
              <Field label={`P&L (${currency})`} required error={errors.profit} hint="Minus for a loss">
                <Input value={q.profit} onChange={setNumber("profit", true)} onKeyDown={blockInvalidNumberKeys} inputMode="decimal" placeholder="120 or -80" autoComplete="off" mono />
              </Field>
            ) : (
              <div className="ec-quick__row">
                <Field label="Result (R)" required error={errors.r} hint="2 = twice your risk, -1 = full stop">
                  <Input value={q.r} onChange={setNumber("r", true)} onKeyDown={blockInvalidNumberKeys} inputMode="decimal" placeholder="2 or -1" autoComplete="off" mono />
                </Field>
                <Field label={`1R = (${currency})`} required error={errors.riskUnit} hint="Your usual risk per trade. Remembered.">
                  <Input value={q.riskUnit} onChange={setNumber("riskUnit", false)} onKeyDown={blockInvalidNumberKeys} inputMode="decimal" placeholder="50" autoComplete="off" mono />
                </Field>
              </div>
            )}
          </div>

          <div data-quick="emotion">
            <Field label="How did you feel?" required error={errors.emotion}>
              <ChipGroup label="How did you feel?">
                {EMOTIONS.map((e) => (
                  <Chip key={e.tag} emoji={e.emoji} pressed={q.emotion === e.tag} onClick={() => set("emotion", q.emotion === e.tag ? "" : e.tag)}>
                    {e.tag}
                  </Chip>
                ))}
              </ChipGroup>
            </Field>
          </div>

          <div data-quick="followedPlan">
            <Field label="Did you follow your plan?" required error={errors.followedPlan} hint={fromList?.note || undefined}>
              <ChipGroup label="Did you follow your plan?" className="ec-quick__plan">
                <Chip pressed={q.followedPlan === "yes"} onClick={() => set("followedPlan", "yes")}>Yes</Chip>
                <Chip pressed={q.followedPlan === "no"} tone="warning" onClick={() => set("followedPlan", "no")}>No</Chip>
              </ChipGroup>
            </Field>
          </div>

          <div className="ec-quick__actions">
            <Button type="submit" block loading={save.isPending}>Save trade</Button>
            <Button variant="ghost" block onClick={moreDetail} disabled={save.isPending}>Add more detail</Button>
          </div>
        </form>
      </ResponsiveModal>

      <TradeLimitDialog open={Boolean(limitBlock)} quota={limitBlock?.quota} requested={limitBlock?.requested} onClose={() => setLimitBlock(null)} />
      <LastFreeTradeSheet
        open={Boolean(lastFree)}
        quota={lastFree?.quota}
        onClose={() => { setLastFree(null); onClose(); }}
      />
    </>
  );
}
