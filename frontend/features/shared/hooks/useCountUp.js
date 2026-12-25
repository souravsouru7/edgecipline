"use client";

import { useEffect, useRef, useState } from "react";

function prefersReducedMotion() {
  try {
    return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
  } catch {
    return false;
  }
}

/**
 * Counts a number up from 0 the first time it is shown (easeOutCubic).
 * Later changes (refetch, market switch) jump straight to the new value so
 * figures never replay. Pass null to disable; returns null in that case.
 */
export function useCountUp(target, duration = 700) {
  const enabled = typeof target === "number" && Number.isFinite(target);
  // How far through the count-up we are: 0 to 1. Stays at 1 once played.
  const [progress, setProgress] = useState(() => (prefersReducedMotion() ? 1 : 0));
  const playedRef = useRef(false);

  useEffect(() => {
    // A 0 is usually a placeholder before real data lands: show it, but keep
    // the count-up for the first real value.
    if (!enabled || target === 0 || playedRef.current) return undefined;
    const instant = prefersReducedMotion();
    let raf;
    const start = performance.now();
    const tick = (now) => {
      const t = instant ? 1 : Math.min(1, (now - start) / duration);
      setProgress(1 - Math.pow(1 - t, 3));
      if (t < 1) raf = requestAnimationFrame(tick);
      else playedRef.current = true;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [enabled, target, duration]);

  return enabled ? target * progress : null;
}
