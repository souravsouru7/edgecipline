"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createTrade, getTrade, updateTrade } from "@/services/tradeApi";
import { fetchSetups } from "@/services/setupApi";
import { uploadTradeScreenshot } from "@/services/uploadApi";
import { readPickedImage } from "@/utils/imageUpload";
import { useRequireAuth } from "@/features/auth/hooks/useRequireAuth";
import { useUserProfile } from "@/features/auth/hooks/useUserProfile";
import { useToast } from "@/features/shared/components/ui/Toast";
import { invalidateTradeDependentQueries, TRADE_QUERY_FRESHNESS_OPTIONS } from "@/utils/queryInvalidation";
import { reportUserError } from "@/utils/userMessage";
import { markOnboardingStep } from "@/services/api";
import { announceJournalSaved } from "@/features/mind-progress/rewardBus";
import { applyQuotaFromResponse } from "@/features/trade/hooks/useTradeQuota";
import { isTradeLimitError, tradeLimitQuota, tradeLimitRequested } from "@/features/trade/lib/tradeLimit";
import { sanitizeNumericField } from "@/features/trade/lib/numericInput";
import {
  appendSetupRule, clearSetupRules, setSetupRuleLabel, toggleSetupRule,
} from "@/features/trade/lib/setupRules";
import {
  buildTradePayload, emptyTrade, isIndian, setupRulesFromServer, tradeFromServer, withDerivedProfit, withLotSize,
} from "./tradeFormState.mjs";
import { firstErrorField, validateTradeForm } from "./validateTradeForm.mjs";
import { useUnsavedChangesGuard } from "./useUnsavedChangesGuard";
import { formDefaultsFrom, readLogDefaults, rememberLogDefaults } from "@/features/trade/lib/logDefaults.mjs";
import { clearHandoff, fromChecklist, peekHandoff } from "@/features/trade/lib/logHandoff.mjs";

const journalPath = (market) => (isIndian(market) ? "/indian-market/trades" : "/trades");
export const tradeViewPath = (market, id) => `${journalPath(market)}/view?id=${id}`;

/** Scroll to a field (input by name, or a chip group by data-field) and focus it. */
export function focusField(field) {
  if (typeof document === "undefined" || !field) return;
  const el = document.querySelector(`[name="${field}"]`) || document.querySelector(`[data-field="${field}"]`);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  const target = el.matches("input, select, textarea, button") ? el : el.querySelector("input, select, textarea, button");
  setTimeout(() => target?.focus({ preventScroll: true }), 250);
}

/**
 * State and save logic for the one trade form.
 * @param {{ market: string, mode: "add"|"edit", tradeId?: string, initialInstrumentType?: string, onboardingMode?: boolean }} opts
 */
export function useTradeForm({ market, mode = "add", tradeId, initialInstrumentType, onboardingMode = false }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { addToast } = useToast();
  const { ready } = useRequireAuth();
  const { accountCreatedDate } = useUserProfile();
  const editing = mode === "edit";

  // Smart defaults (Add only): last instrument, size and setup for this market.
  // The pages render client-side (Suspense + useSearchParams), so reading
  // localStorage here can't cause a hydration mismatch.
  const [remembered] = useState(() => (editing ? {} : readLogDefaults(market)));
  // A quick log the trader chose to finish here ("Add more detail").
  const [quickDraft] = useState(() => (editing ? null : peekHandoff("draft", market)));
  // Rules just ticked on the Checklist (cleared after the save).
  const [fromList] = useState(() => (editing ? null : fromChecklist(peekHandoff("checklist", market))));
  const [trade, setTrade] = useState(() => emptyTrade(market, {
    defaults: {
      ...formDefaultsFrom(market, remembered),
      ...(fromList ? { strategy: fromList.strategy, followedPlan: fromList.followedPlan } : {}),
      ...(quickDraft?.draft || {}),
    },
  }));
  const [setupRules, setSetupRules] = useState(() => fromList?.setupRules || []);
  const [instrumentType, setInstrumentTypeState] = useState(
    (initialInstrumentType || quickDraft?.instrumentType || remembered.instrumentType) === "EQUITY" ? "EQUITY" : "OPTION"
  );
  // Read once above; drop it so a later visit starts clean.
  useEffect(() => { if (quickDraft) clearHandoff("draft", market); }, [market, quickDraft]);
  const [errors, setErrors] = useState({});
  const [dirty, setDirty] = useState(false);
  const [screenshotPreview, setScreenshotPreview] = useState(null);
  const [uploadingScreenshot, setUploadingScreenshot] = useState(false);
  const [limitBlock, setLimitBlock] = useState(null);
  const [lastFreeTradeSheet, setLastFreeTradeSheet] = useState(null);
  // The reward sheet after an Add (the create response), and a "last free
  // trade" sheet waiting to follow it.
  const [logged, setLogged] = useState(null);
  const pendingLastFree = useRef(null);
  const submitLock = useRef(false);

  const confirmLeave = useUnsavedChangesGuard(dirty);

  // ── Edit: load the saved trade ──
  const tradeQuery = useQuery({
    queryKey: ["trade-form", market, tradeId],
    queryFn: () => getTrade(tradeId, market),
    enabled: editing && ready && Boolean(tradeId),
    retry: false,
    staleTime: 0,
  });
  const loadedId = useRef(null);
  useEffect(() => {
    const data = tradeQuery.data;
    if (!editing || !data || loadedId.current === (data._id || tradeId)) return;
    loadedId.current = data._id || tradeId;
    const form = tradeFromServer(data, market);
    setTrade(form);
    setSetupRules(setupRulesFromServer(data));
    if (form.instrumentType) setInstrumentTypeState(form.instrumentType);
    setScreenshotPreview(data.screenshot || data.imageUrl || null);
  }, [editing, market, tradeId, tradeQuery.data]);

  // ── Setups for the picker ──
  const { data: strategies = [], isLoading: setupsLoading } = useQuery({
    queryKey: ["setups", market],
    queryFn: async () => {
      const list = await fetchSetups(market);
      return (Array.isArray(list) ? list : []).map((s, i) => ({
        id: s._id || s.id || i + 1,
        name: s.name || "",
        rules: (Array.isArray(s.rules) ? s.rules : []).map((r, ri) => ({ id: ri + 1, label: r.label || "", followed: false })),
      }));
    },
    enabled: ready,
    ...TRADE_QUERY_FRESHNESS_OPTIONS,
  });

  // The remembered setup's rules arrive with the setups list; load them once.
  const seededRules = useRef(editing || Boolean(fromList?.setupRules?.length));
  useEffect(() => {
    if (seededRules.current || !strategies.length || !trade.strategy) return;
    seededRules.current = true;
    const selected = strategies.find((s) => s.name === trade.strategy);
    if (selected?.rules?.length) setSetupRules(selected.rules.map((r, i) => ({ id: r.id ?? i + 1, label: r.label, followed: false })));
  }, [strategies, trade.strategy]);

  const clearError = useCallback((field) => {
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }, []);

  const setField = useCallback((name, value) => {
    setDirty(true);
    clearError(name);
    setTrade((prev) => {
      const next = withLotSize(prev, { ...prev, [name]: sanitizeNumericField(name, value) }, market);
      const changed = next.lotSize === prev.lotSize ? name : "lotSize";
      return withDerivedProfit(next, changed, market, instrumentType, mode);
    });
  }, [clearError, instrumentType, market, mode]);

  const onChange = useCallback((e) => setField(e.target.name, e.target.value), [setField]);

  const toggleEmotion = useCallback((tag) => {
    setDirty(true);
    clearError("emotionalTags");
    setTrade((prev) => {
      const current = Array.isArray(prev.emotionalTags) ? prev.emotionalTags : [];
      const next = current.includes(tag) ? current.filter((t) => t !== tag) : [...current, tag].slice(0, 10);
      return { ...prev, emotionalTags: next };
    });
  }, [clearError]);

  const setInstrumentType = useCallback((value) => {
    setInstrumentTypeState(value);
    setErrors({});
    setTrade((prev) => withDerivedProfit(prev, null, market, value, mode));
  }, [market, mode]);

  const setStrategy = useCallback((value) => {
    setDirty(true);
    clearError("strategy");
    setTrade((prev) => ({ ...prev, strategy: value, strategyCustom: value === "Custom" ? prev.strategyCustom : "" }));
    const selected = strategies.find((s) => s.name === value);
    if (selected?.rules?.length) setSetupRules(selected.rules.map((r, i) => ({ id: r.id ?? i + 1, label: r.label, followed: false })));
    else if (value !== "Custom") setSetupRules([]);
  }, [clearError, strategies]);

  const rules = useMemo(() => ({
    toggle: (id) => { setDirty(true); setSetupRules((p) => toggleSetupRule(p, id)); },
    setLabel: (id, label) => { setDirty(true); setSetupRules((p) => setSetupRuleLabel(p, id, label)); },
    add: () => { setDirty(true); setSetupRules((p) => appendSetupRule(p)); },
    clear: () => { setDirty(true); setSetupRules((p) => clearSetupRules(p)); },
  }), []);

  const uploadScreenshot = useCallback(async (picked) => {
    if (!picked) return;
    let file;
    try {
      file = await readPickedImage(picked);
    } catch (err) {
      addToast(err.message, "error");
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => setScreenshotPreview(reader.result);
    reader.readAsDataURL(file);
    setUploadingScreenshot(true);
    try {
      const data = await uploadTradeScreenshot(file);
      setDirty(true);
      setTrade((prev) => ({ ...prev, screenshot: data.screenshotUrl || data.imageUrl || data.url }));
    } catch {
      addToast("Couldn't upload the screenshot. Try again.", "error");
    } finally {
      setUploadingScreenshot(false);
    }
  }, [addToast]);

  const goAfterAdd = useCallback(() => {
    // Onboarding continues with the free Leak Scan.
    router.push(onboardingMode ? "/onboarding" : journalPath(market));
  }, [market, onboardingMode, router]);

  const save = useMutation({
    mutationFn: (payload) => (editing ? updateTrade(tradeId, payload, market) : createTrade(payload, market)),
    onSuccess: (res, payload) => {
      invalidateTradeDependentQueries(queryClient);
      if (!editing) {
        rememberLogDefaults(market, res && typeof res === "object" && res.pair ? res : payload);
        clearHandoff("checklist", market);
      }
      setDirty(false);
      if (editing) {
        addToast("Changes saved", "success");
        router.push(tradeViewPath(market, tradeId));
        return;
      }
      const quota = applyQuotaFromResponse(queryClient, market, res);
      announceJournalSaved("trade", { handled: true });
      markOnboardingStep("tradeAdded", true).catch(() => {});
      pendingLastFree.current = res?.showLastFreeTradeSheet && quota ? { quota } : null;
      setLogged(res && typeof res === "object" ? res : {});
    },
    onError: (err) => {
      if (!editing && isTradeLimitError(err)) {
        setLimitBlock({ quota: tradeLimitQuota(err), requested: tradeLimitRequested(err) });
        return;
      }
      addToast(reportUserError(editing ? "trade_update_failed" : "trade_create_failed", err, "We couldn't save this trade. Please try again."), "error");
    },
    onSettled: () => { submitLock.current = false; },
  });

  /**
   * Validate everything, show each error under its field and jump to the
   * first one; otherwise upload pending evidence and save.
   * @param {{ commitEvidence?: () => Promise<Array> }} opts
   */
  const submit = useCallback(async ({ commitEvidence } = {}) => {
    if (submitLock.current || save.isPending) return;
    const found = validateTradeForm(trade, { market, instrumentType, mode, accountCreatedDate });
    setErrors(found);
    const first = firstErrorField(found);
    if (first) {
      // Let the section holding the field open before scrolling to it.
      setTimeout(() => focusField(first), 60);
      return;
    }
    submitLock.current = true;
    let tradeImages = trade.tradeImages || [];
    if (commitEvidence) {
      try {
        tradeImages = await commitEvidence();
      } catch {
        submitLock.current = false;
        return;
      }
    }
    save.mutate(buildTradePayload(trade, { market, instrumentType, mode, setupRules, tradeImages }));
  }, [accountCreatedDate, instrumentType, market, mode, save, setupRules, trade]);

  return {
    ready, accountCreatedDate, checklistNote: fromList?.note || null,
    trade, setTrade, setField, onChange, toggleEmotion,
    instrumentType, setInstrumentType,
    strategies, setupsLoading, setStrategy, setupRules, rules,
    errors, dirty, confirmLeave,
    screenshotPreview, uploadingScreenshot, uploadScreenshot,
    submit, saving: save.isPending,
    loading: editing && (tradeQuery.isLoading || (!tradeQuery.data && !tradeQuery.error && ready)),
    loadError: editing ? (tradeId ? tradeQuery.error : { status: 404 }) : null,
    reload: tradeQuery.refetch,
    limitBlock, dismissLimitBlock: () => setLimitBlock(null),
    lastFreeTradeSheet,
    closeLastFreeTradeSheet: () => { setLastFreeTradeSheet(null); goAfterAdd(); },
    logged,
    viewLogged: () => {
      const id = logged?._id;
      setLogged(null);
      if (id) router.push(tradeViewPath(market, id));
      else goAfterAdd();
    },
    doneLogged: () => {
      setLogged(null);
      if (pendingLastFree.current) {
        setLastFreeTradeSheet(pendingLastFree.current);
        pendingLastFree.current = null;
        return;
      }
      goAfterAdd();
    },
  };
}
