"use client";

import "./progress.css";
import ProgressBar from "./ProgressBar";
import { needsMoreLabel } from "./needsMore.mjs";

export { needsMoreLabel };

/**
 * "Not enough data yet" — the honest version of a lock. No padlock: this
 * isn't a paid feature, it just needs more of your trades (or days). A
 * padlock means a paid plan (LockedFeature) and nothing else.
 *
 *   <NeedsMoreData have={2} need={5} title="Trading DNA" unlocks="Your trading identity." />
 *   <NeedsMoreData compact have={2} need={5} />   // one line + bar, for inside cards
 *
 * Without numbers (have/need) it shows just the title and text.
 */
export default function NeedsMoreData({ have, need, unit = "trades", title, unlocks, action, compact = false, className }) {
  const hasNumbers = Number.isFinite(Number(need)) && Number(need) > 0 && have !== undefined && have !== null;
  const label = hasNumbers ? needsMoreLabel(have, need, unit) : null;
  if (compact) {
    return (
      <span className={["ec-needs ec-needs--compact", className].filter(Boolean).join(" ")}>
        {label && <span className="ec-needs__count">{label}</span>}
        {hasNumbers && <ProgressBar value={have} max={need} label={`${have} of ${need} ${unit}`} />}
      </span>
    );
  }
  return (
    <div className={["ec-needs", className].filter(Boolean).join(" ")}>
      {title && <p className="ec-needs__title">{title}</p>}
      {label && <p className="ec-needs__count">{label}</p>}
      {hasNumbers && <ProgressBar value={have} max={need} label={`${have} of ${need} ${unit}`} />}
      {unlocks && <p className="ec-needs__text">{unlocks}</p>}
      {action && <div className="ec-needs__action">{action}</div>}
    </div>
  );
}
