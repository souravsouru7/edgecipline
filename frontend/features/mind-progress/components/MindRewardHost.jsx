"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useQueryClient } from "@tanstack/react-query";
import { getMindMicro, markMindWinsSeen } from "@/features/mind-progress/api/mindProgressApi";
import { MIND_KEY } from "@/features/mind-progress/hooks/useMindProgress";
import { enqueueCelebrations, subscribeCelebrations, subscribeJournalSaved } from "@/features/mind-progress/rewardBus";

// Loaded with the first reward, so pages don't pay for the animation library.
// If it can't load (offline), show nothing: a reward must never break a page.
const loadView = () =>
  import("@/features/mind-progress/components/MindRewardView").catch(() => ({ default: () => null }));
const MindRewardView = dynamic(loadView, { ssr: false });

// Save screens redirect ~1–1.2s after success; wait for that so the sheet
// lands on the next screen instead of flashing on the one being left.
const SETTLE_MS = 1500;
const SHEET_MS = 4500;
const MODAL_WAIT_MAX_MS = 20000;

function anotherModalOpen() {
  return Boolean(document.querySelector('[aria-modal="true"]:not(.ec-mind-celebrate)'));
}

/**
 * Mounted once (app/providers). Two jobs:
 *  1. After any journal save: fetch the instant reward and show a short,
 *     non-blocking sheet ("Mind Score 64 → 66 ▲ +2 — calm after your loss").
 *  2. Own the one celebration queue (level-ups, Mind Wins), deduped by id,
 *     and mark them seen in one call when the queue drains.
 */
export default function MindRewardHost() {
  const qc = useQueryClient();
  const [micro, setMicro] = useState(null);
  const [queue, setQueue] = useState([]);
  const shownIds = useRef(new Set());
  const seenBatch = useRef([]);
  const settleTimer = useRef(null);
  const hideTimer = useRef(null);
  const inFlight = useRef(null);

  const flushSeen = useCallback(() => {
    const ids = seenBatch.current.splice(0);
    if (!ids.length) return;
    markMindWinsSeen(ids)
      .catch(() => {}) // worst case it shows again next visit
      .finally(() => qc.invalidateQueries({ queryKey: MIND_KEY }));
  }, [qc]);

  // ── Celebration queue
  useEffect(() => subscribeCelebrations((list) => {
    const fresh = list.filter((c) => c?.id && !shownIds.current.has(c.id));
    if (!fresh.length) return;
    fresh.forEach((c) => shownIds.current.add(c.id));
    setQueue((q) => [...q, ...fresh]);
  }), []);

  const closeCelebration = useCallback(() => {
    setQueue((q) => {
      const [done, ...rest] = q;
      if (done) seenBatch.current.push(done.id);
      if (!rest.length) setTimeout(flushSeen, 0);
      return rest;
    });
  }, [flushSeen]);

  // ── Instant reward after a save
  const runMicro = useCallback(async () => {
    const started = Date.now();
    while (anotherModalOpen() && Date.now() - started < MODAL_WAIT_MAX_MS) {
      // e.g. the "last free trade" sheet: wait for it, don't stack on it
      await new Promise((r) => setTimeout(r, 1000));
    }
    inFlight.current?.abort?.();
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    inFlight.current = controller;
    const result = await getMindMicro(controller?.signal);
    if (controller && controller.signal.aborted) return;
    qc.invalidateQueries({ queryKey: MIND_KEY });
    if (!result) return; // couldn't compute in budget: the save toast already said "saved"
    setMicro(result);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setMicro(null), SHEET_MS);
    if (result.celebrations?.length) {
      // Let the sheet register first; the celebration follows it.
      setTimeout(() => enqueueCelebrations(result.celebrations), 900);
    }
  }, [qc]);

  useEffect(() => subscribeJournalSaved((event) => {
    // The trade reward sheet shows the Mind Score line itself: no second pop-up.
    if (event?.handled) return;
    // A batch of saves (multi-trade review, bulk import) → one reward.
    void loadView(); // fetch it during the wait below
    clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(() => { void runMicro(); }, SETTLE_MS);
  }), [runMicro]);

  useEffect(() => () => {
    clearTimeout(settleTimer.current);
    clearTimeout(hideTimer.current);
    inFlight.current?.abort?.();
  }, []);

  const current = queue[0] || null;

  // Once shown it stays mounted, so the closing animation can play.
  const [viewNeeded, setViewNeeded] = useState(false);
  if (!viewNeeded && (micro || current)) setViewNeeded(true);
  if (!viewNeeded) return null;

  return (
    <MindRewardView
      micro={micro}
      item={current}
      remaining={Math.max(0, queue.length - 1)}
      onDismissMicro={() => setMicro(null)}
      onCloseCelebration={closeCelebration}
    />
  );
}
