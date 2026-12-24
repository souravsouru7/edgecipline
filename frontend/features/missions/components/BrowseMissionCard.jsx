"use client";

// One mission in the Browse list. Unlocked → Start (assign + accept in one
// step). Locked → link to /pricing. Already running → "Active" chip.
// reason: why it was picked from the trader's own trades. full: 3 are running.

import Link from "next/link";
import { Lock } from "lucide-react";
import { success as hapticSuccess } from "@/utils/haptics";
import { Button } from "@/features/shared/components/ui";
import { useStartMission } from "@/features/missions/hooks/useMissions";
import { CategoryBadge, DifficultyDot } from "./MissionProgress";
import SetupNeeded from "./SetupNeeded";
import { TIER_LABELS } from "@/features/premium/utils/entitlement.mjs";
import { pricingHref } from "@/features/premium/utils/pricingLink.mjs";

function errorText(error) {
  const data = error?.response?.data || error?.data || error;
  const code = data?.errorCode || data?.code || data?.error?.code;
  if (code === "MAX_ACTIVE_MISSIONS_REACHED") return "You have 3 active missions. Finish or archive one first.";
  if (code === "MISSION_BUSY") return "Still saving your last change. Try again in a moment.";
  return "That didn't go through. Try again.";
}

export default function BrowseMissionCard({ template: t, running = false, reason = null, full = false, onStarted }) {
  const start = useStartMission();
  const tierLabel = TIER_LABELS[t.requiredTier] || "a paid plan";

  return (
    <article className="ec-mission">
      <div className="ec-mission__head ec-mission__head--static">
        <span style={{ flex: 1, minWidth: 0 }}>
          <span className="ec-mission__tags">
            <CategoryBadge category={t.category} />
            <DifficultyDot difficulty={t.difficulty} />
            {t.locked && (
              <span className="ec-mission__chip ec-mission__chip--muted">
                <Lock size={11} aria-hidden="true" className="ec-mission__chip-icon" />
                {tierLabel}
              </span>
            )}
            {running && <span className="ec-mission__chip ec-mission__chip--good">Active</span>}
          </span>
          <span className="ec-mission__name">{t.name}</span>
          {reason && <span className="ec-mission__reason">{reason}</span>}
          {t.description && <span className="ec-mission__desc ec-mission__desc--block">{t.description}</span>}
          <span className="ec-disc__row-meta ec-mission__target">Target: {t.target} {t.unit}</span>
        </span>
      </div>

      {!running && (
        <div className="ec-mission__body ec-mission__body--browse">
          {t.locked ? (
            <Link href={pricingHref(t.requiredTier, "missions")} className="ec-link">Unlock with {tierLabel}</Link>
          ) : (
            <Button
              size="sm"
              disabled={full}
              loading={start.isPending}
              onClick={() => start.mutate(t._id, {
                onSuccess: () => { void hapticSuccess(); onStarted?.(); },
              })}
            >
              Start mission
            </Button>
          )}
          {!t.locked && <SetupNeeded needed={t.setupNeeded} />}
          {start.isError && <p className="ec-streak__err" role="alert">{errorText(start.error)}</p>}
        </div>
      )}
    </article>
  );
}
