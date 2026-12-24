"use client";

import { useId, useState } from "react";
import { success as hapticSuccess } from "@/utils/haptics";
import { ChevronDown, Award } from "lucide-react";
import { Button } from "@/features/shared/components/ui";
import { useAcceptMission, useArchiveMission } from "@/features/missions/hooks/useMissions";
import { CATEGORY_COLOR, CategoryBadge, DifficultyDot, ProgressBar, ProgressLabel } from "./MissionProgress";
import SetupNeeded from "./SetupNeeded";
import { coachText } from "@/features/missions/utils/missionList.mjs";
import LockedFeature from "@/features/premium/components/LockedFeature";
import { TIER_LABELS, tierRequiredFromError } from "@/features/premium/utils/entitlement.mjs";

const STATUS = {
  available: { label: "Recommended", tone: "info" },
  active: { label: "Active", tone: "good" },
  completed: { label: "Complete", tone: "good" },
  archived: { label: "Archived", tone: "muted" },
  expired: { label: "Expired", tone: "warn" },
};

function StatusChip({ status }) {
  const { label, tone } = STATUS[status] || STATUS.archived;
  return <span className={`ec-mission__chip ec-mission__chip--${tone}`}>{label}</span>;
}

export default function MissionCard({ mission, showActions = true, full = false }) {
  const [expanded, setExpanded] = useState(false);
  const bodyId = useId();
  const accept = useAcceptMission();
  const archive = useArchiveMission();

  if (!mission) return null;

  const {
    id, status, name, description, category, difficulty, progressMode, unit,
    currentProgress, target, progressPercent, reward, recommendationReason,
  } = mission;

  const accent = CATEGORY_COLOR[category] || "var(--lg-sub, #64748B)";
  const coachMessage = coachText(mission);
  const isActive = status === "active";
  const isAvailable = status === "available";
  const isComplete = status === "completed";
  const busy = accept.isPending || archive.isPending;
  // The server marks missions above the user's plan (locked + requiredTier);
  // a 403 TIER_REQUIRED on accept is shown the same way.
  const lockedBy = mission.locked ? (TIER_LABELS[mission.requiredTier] || "a higher plan") : null;
  const acceptTier = tierRequiredFromError(accept.error);

  return (
    <article className={`ec-mission${isActive ? " is-active" : ""}`} style={{ "--mission-accent": accent }}>
      <button
        type="button"
        className="ec-mission__head ec-focusable"
        aria-expanded={expanded}
        aria-controls={bodyId}
        onClick={() => setExpanded((e) => !e)}
      >
        <span style={{ flex: 1, minWidth: 0 }}>
          <span className="ec-mission__tags">
            <CategoryBadge category={category} />
            <DifficultyDot difficulty={difficulty} />
            <StatusChip status={status} />
          </span>
          <span className="ec-mission__name">{name}</span>
          {status === "available" && recommendationReason && !mission.isCustom && (
            <span className="ec-mission__reason">{recommendationReason}</span>
          )}
        </span>
        <ChevronDown size={18} className="ec-mission__chev" aria-hidden="true" />
      </button>

      {isActive && (
        <div className="ec-mission__progress">
          <div className="ec-mission__progress-row">
            <ProgressLabel current={currentProgress} target={target} unit={unit} progressMode={progressMode} />
            <strong style={{ color: accent }}>{progressPercent ?? 0}%</strong>
          </div>
          <ProgressBar percent={progressPercent} color={accent} />
        </div>
      )}

      {isActive && mission.setupNeeded && (
        <div className="ec-mission__progress"><SetupNeeded needed={mission.setupNeeded} /></div>
      )}

      {isComplete && reward && (
        <div className="ec-mission__reward">
          <Award size={18} aria-hidden="true" />
          <div>
            <div className="ec-mission__reward-title">{reward.badgeLabel}</div>
            {reward.completionMessage && <div className="ec-mission__reward-text">{reward.completionMessage}</div>}
          </div>
        </div>
      )}

      {expanded && (
        <div id={bodyId} className="ec-mission__body">
          {description && <p className="ec-mission__desc">{description}</p>}

          {coachMessage && (
            <div className="ec-mission__coach">
              <div className="ec-mission__coach-label">Coach</div>
              <div>{coachMessage}</div>
            </div>
          )}

          {showActions && isAvailable && lockedBy && (
            <LockedFeature compact tierLabel={lockedBy} text={`This mission is part of ${lockedBy}.`} />
          )}

          {showActions && (isAvailable || isActive) && (
            <div className="ec-mission__actions">
              {isAvailable && !lockedBy && (
                <Button size="sm" onClick={() => accept.mutate(id, { onSuccess: () => { void hapticSuccess(); } })} loading={accept.isPending} disabled={busy || full}>
                  Accept mission
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => archive.mutate(id)} loading={archive.isPending} disabled={busy}>
                Skip
              </Button>
            </div>
          )}
          {acceptTier ? (
            <LockedFeature compact tierLabel={acceptTier.label} text={`This mission is part of ${acceptTier.label}.`} />
          ) : (accept.isError || archive.isError) && (
            <p className="ec-streak__err" role="alert">{"That didn't go through. Try again."}</p>
          )}
        </div>
      )}
    </article>
  );
}
