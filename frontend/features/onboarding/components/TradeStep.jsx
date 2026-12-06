"use client";

import "./onboarding.css";
import Link from "next/link";
import { ArrowRight, Camera, FilePenLine } from "lucide-react";
import { getOnboardingUploadPath } from "@/features/onboarding/utils/onboardingMarketRouting.mjs";

// First trade: a screenshot first (fastest), typing it in second. After the
// save the trade flow brings the trader back to /onboarding.
export default function TradeStep({ market }) {
  const marketRoot = market === "Indian_Market" ? "/indian-market" : "";
  return (
    <div className="ec-onb-paths">
      <Link href={getOnboardingUploadPath(market)} className="ec-onb-path ec-onb-path--main">
        <span className="ec-onb-path__icon" aria-hidden="true"><Camera size={20} /></span>
        <span className="ec-onb-path__text">
          <span className="ec-onb-path__title">Snap it</span>
          <span className="ec-onb-path__sub">Upload a broker screenshot. We read the trade for you.</span>
        </span>
        <ArrowRight size={18} aria-hidden="true" />
      </Link>
      <Link href={`${marketRoot}/add-trade?onboarding=1`} className="ec-onb-path">
        <span className="ec-onb-path__icon" aria-hidden="true"><FilePenLine size={20} /></span>
        <span className="ec-onb-path__text">
          <span className="ec-onb-path__title">Type it in</span>
          <span className="ec-onb-path__sub">No screenshot? Add the pair, side and P&amp;L yourself.</span>
        </span>
        <ArrowRight size={18} aria-hidden="true" />
      </Link>
    </div>
  );
}
