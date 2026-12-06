"use client";

// Small ⓘ next to a feature's title. Opens the same four answers for every
// feature: what it is, what you do, when it updates, which plan.
// Content: features/shared/guides/featureGuides.mjs.
//
//   <FeatureGuide id="tiltGuard" />
//
// Renders nothing for an unknown id. The plan line waits for the server
// (hidden while loading) and never guesses.

import "./featureGuide.css";
import { useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Info } from "lucide-react";
import ResponsiveModal from "./ResponsiveModal";
import Button from "./Button";
import { useTrialStatus } from "@/features/shared/hooks/useTrialStatus";
import { guideFor, guidePlan } from "@/features/shared/guides/featureGuides.mjs";
import { pricingHref } from "@/features/premium/utils/pricingLink.mjs";

function PlanLine({ guide, id }) {
  const { entitlements } = useTrialStatus();
  const plan = guidePlan(guide, entitlements);
  if (!plan) return null;
  return (
    <div className="ec-guide__row">
      <dt>Your plan</dt>
      <dd>
        {plan.kind === "note" && plan.text}
        {plan.kind === "has" && `Part of ${plan.tierLabel}. Included in your plan.`}
        {plan.kind === "needs" && (
          <>
            Part of {plan.tierLabel}.{" "}
            <Link href={pricingHref(plan.tier, `guide-${id}`)} className="ec-guide__link">Unlock with {plan.tierLabel}</Link>
          </>
        )}
      </dd>
    </div>
  );
}

/**
 * The guide box on its own, for anything that opens it (the ⓘ, the one-time
 * hint). Portal: openers often sit inside a heading or a clickable card, and
 * the box must not inherit their styles or nest inside them; React still
 * bubbles portal clicks to the parent card, so they stop at its edge.
 */
export function FeatureGuideModal({ id, open, onClose }) {
  const guide = guideFor(id);
  if (!guide || !open || typeof document === "undefined") return null;
  const label = `How ${guide.title} works`;
  return createPortal(
    <div role="presentation" onClick={(e) => e.stopPropagation()}>
      <ResponsiveModal open onClose={onClose} title={label} width={460}>
        <div className="ec-guide">
          <dl className="ec-guide__list">
            <div className="ec-guide__row"><dt>What it is</dt><dd>{guide.what}</dd></div>
            <div className="ec-guide__row"><dt>What you do</dt><dd>{guide.youDo}</dd></div>
            <div className="ec-guide__row"><dt>When it updates</dt><dd>{guide.when}</dd></div>
            <PlanLine guide={guide} id={id} />
          </dl>
          <p className="ec-guide__help">
            Still unsure? <Link href="/support" className="ec-guide__link">Ask in Help</Link>
          </p>
          <Button variant="secondary" block onClick={onClose}>Got it</Button>
        </div>
      </ResponsiveModal>
    </div>,
    document.body
  );
}

export default function FeatureGuide({ id, className }) {
  const [open, setOpen] = useState(false);
  const guide = guideFor(id);
  if (!guide) return null;
  const label = `How ${guide.title} works`;

  return (
    <>
      <button
        type="button"
        className={["ec-guide__btn ec-focusable", className].filter(Boolean).join(" ")}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        // Titles can sit inside clickable cards: opening the guide must not
        // also open the card.
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true); }}
      >
        <Info size={16} aria-hidden="true" />
      </button>
      <FeatureGuideModal id={id} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
