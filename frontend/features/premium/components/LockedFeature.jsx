"use client";

import Link from "next/link";
import { Lock } from "lucide-react";
import { pricingHref } from "@/features/premium/utils/pricingLink.mjs";

/**
 * The one lock for paid features: a blurred preview (optional), what the
 * feature does in one line, and "Unlock with {tier}" → /pricing.
 *
 *   <LockedFeature tierLabel="Pro" title="Full psychology cost" text="See every emotion…">
 *     <SamplePreview />   // optional — rendered blurred and inert behind the panel
 *   </LockedFeature>
 *
 * `compact` renders a single inline row (for use inside an existing card).
 */
export default function LockedFeature({ tierLabel, title, text, children, compact = false, className = "", from }) {
  const label = tierLabel || "a paid plan";
  const cta = tierLabel ? `Unlock with ${tierLabel}` : "See plans";

  if (compact) {
    return (
      <div className={`ec-lockrow ${className}`}>
        <Lock size={16} aria-hidden="true" />
        <span className="ec-lockrow__text">
          {title && <b>{title}. </b>}
          {text || `Part of ${label}.`}
        </span>
        <Link href={pricingHref(tierLabel, from)} className="ec-lockrow__cta">{cta}</Link>
      </div>
    );
  }

  return (
    <div className={`ec-locked${children ? " ec-locked--preview" : ""} ${className}`}>
      {children && (
        <div className="ec-locked__preview" aria-hidden="true" inert>
          {children}
        </div>
      )}
      <div className="ec-locked__panel">
        <span className="ec-locked__icon" aria-hidden="true"><Lock size={18} /></span>
        {title && <div className="ec-locked__title">{title}</div>}
        <p className="ec-locked__text">{text || `Part of ${label}.`}</p>
        <Link href={pricingHref(tierLabel, from)} className="ec-locked__cta">{cta}</Link>
      </div>
    </div>
  );
}
