"use client";

import "./progress.css";

/**
 * A thin progress bar with an accessible name. Use for "how far along"
 * (trades towards an unlock, days towards a score) — never for P&L.
 *   <ProgressBar value={3} max={5} label="Trades logged towards Trading DNA" />
 */
export default function ProgressBar({ value = 0, max = 100, label, className }) {
  const safeMax = max > 0 ? max : 1;
  const clamped = Math.max(0, Math.min(Number(value) || 0, safeMax));
  const pct = Math.round((clamped / safeMax) * 100);
  return (
    <span
      className={["ec-progress", className].filter(Boolean).join(" ")}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={clamped}
    >
      <span className="ec-progress__fill" style={{ width: `${pct}%` }} />
    </span>
  );
}
