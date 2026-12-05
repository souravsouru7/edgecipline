"use client";

// One-time "New here? See how X works" line under a page heading.
//
//   <FeatureHint id="streaks" />
//
// Edge cases (see guides/hintStore.mjs for the storage rules):
//  - Remembered per feature on this device; gone for good after "See how…"
//    or ✕; if ignored, shown on at most 2 visits.
//  - Storage blocked or failing: never shown (it couldn't be remembered).
//  - Only one hint on screen at a time; never during onboarding.
//  - Decided on the client only (server render shows nothing), so there is
//    no hydration mismatch. A visit is counted after a short delay, so React
//    StrictMode's double mount in development doesn't count twice.

import "./featureHint.css";
import { useEffect, useState, useSyncExternalStore } from "react";
import { X } from "lucide-react";
import { FeatureGuideModal } from "./FeatureGuide";
import { guideFor } from "@/features/shared/guides/featureGuides.mjs";
import { markHintDone, readHint, recordVisit, shouldShowHint } from "@/features/shared/guides/hintStore.mjs";

const VISIT_DELAY_MS = 800;

// Module-level: which hint owns the screen, and what was decided per id.
let claimed = null;
const decided = new Map();
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };

function storage() {
  try { return window.localStorage; } catch { return null; }
}

function decide(id) {
  if (decided.has(id)) return decided.get(id);
  let show = false;
  try {
    const onboarding = new URLSearchParams(window.location.search).get("onboarding") === "1";
    show = !onboarding && Boolean(guideFor(id)) && (!claimed || claimed === id) && shouldShowHint(readHint(storage(), id));
  } catch {
    show = false;
  }
  if (show) claimed = id;
  decided.set(id, show);
  return show;
}

function finish(id) {
  markHintDone(storage(), id);
  decided.set(id, false);
  if (claimed === id) claimed = null;
  emit();
}

export default function FeatureHint({ id }) {
  const show = useSyncExternalStore(subscribe, () => decide(id), () => false);
  const [open, setOpen] = useState(false);
  const guide = guideFor(id);

  useEffect(() => {
    if (!show) return undefined;
    if (!claimed) claimed = id; // re-claim after a StrictMode remount
    const timer = setTimeout(() => {
      // Nothing can be remembered: hide rather than show it on every visit.
      if (!recordVisit(storage(), id)) { decided.set(id, false); emit(); }
    }, VISIT_DELAY_MS);
    return () => {
      clearTimeout(timer);
      if (claimed === id) claimed = null;
      // Decide again next time this page is opened (a new visit).
      decided.delete(id);
    };
  }, [show, id]);

  if (!guide || (!show && !open)) return null;

  return (
    <>
      {show && (
        <p className="ec-hint" role="note">
          <span>New here?</span>
          <button type="button" className="ec-hint__open ec-focusable" onClick={() => { setOpen(true); finish(id); }}>
            See how {guide.title} works
          </button>
          <button type="button" className="ec-hint__close ec-focusable" aria-label="Dismiss tip" onClick={() => finish(id)}>
            <X size={16} aria-hidden="true" />
          </button>
        </p>
      )}
      <FeatureGuideModal id={id} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
