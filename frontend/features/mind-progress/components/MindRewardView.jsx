"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Brain } from "lucide-react";
import { DeltaChip, ReasonList, UnlockDots } from "@/features/mind-progress/components/MindBits";
import MindCelebration from "@/features/mind-progress/components/MindCelebration";

/**
 * What MindRewardHost shows: the instant reward sheet and the celebration.
 * Its own file so the animation library loads with the first reward, not with
 * every page.
 */
export default function MindRewardView({ micro, item, remaining, onDismissMicro, onCloseCelebration }) {
  const reduceMotion = useReducedMotion();
  return (
    <>
      <AnimatePresence>
        {micro && !item && (
          <motion.div
            className="ec-mind-micro"
            role="status"
            aria-live="polite"
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 40 }}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 40 }}
            transition={{ type: "spring", stiffness: 320, damping: 28 }}
            onClick={onDismissMicro}
          >
            {micro.status === "locked" ? (
              <>
                <div className="ec-mind-micro__row">
                  <span className="ec-mind-micro__title"><Brain size={14} aria-hidden="true" style={{ verticalAlign: "-2px" }} /> Mind Score</span>
                  <UnlockDots have={micro.journaledDays} need={micro.unlockDays} />
                </div>
                <p className="ec-mind-micro__line">{micro.line}</p>
              </>
            ) : (
              <>
                <div className="ec-mind-micro__row">
                  <span className="ec-mind-micro__title">
                    <Brain size={14} aria-hidden="true" style={{ verticalAlign: "-2px" }} /> Mind Score {micro.delta !== 0 && <span className="ec-mind-micro__from">{micro.before} →</span>} <strong>{micro.score}</strong>
                  </span>
                  <DeltaChip delta={micro.delta} size="sm" />
                </div>
                <p className="ec-mind-micro__line">{micro.line}</p>
                {micro.reasons?.length > 1 && <ReasonList reasons={micro.reasons.slice(0, 2)} />}
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
      <MindCelebration item={item} remaining={remaining} onClose={onCloseCelebration} />
    </>
  );
}
