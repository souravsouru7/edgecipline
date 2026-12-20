"use client";

import { ScanLine } from "lucide-react";
import { useScreenshotReads, screenshotReadsLabel } from "@/features/trade/hooks/useScreenshotReads";
import { marketLabel } from "@/features/trade/lib/tradeLimit";
import "./screenshotReads.css";

// How many AI screenshot reads are left: Free per market, paid plans today
// (or this month, when that runs out first). Same component on web and in
// the Android app, for Forex and Indian. Renders nothing in demo mode or if
// the quota call fails.
export default function ScreenshotReadsLeft({ marketType, enabled = true, className = "" }) {
  const { reads } = useScreenshotReads(marketType, { enabled });
  const label = screenshotReadsLabel(reads, marketLabel(marketType));
  if (!label) return null;
  const lowAt = reads.paid ? 3 : 1;
  const state = reads.remaining <= 0 ? "empty" : reads.remaining <= lowAt ? "low" : "ok";
  return (
    <span role="status" aria-live="polite" className={`ec-reads-left ${className}`.trim()} data-state={state}>
      <ScanLine size={14} aria-hidden="true" />
      {label}
    </span>
  );
}
