"use client";

import { useEffect, useState } from "react";
import { claimUpsellSlot } from "@/features/premium/utils/upsellBudget.mjs";

/**
 * True when this upsell may show: it wants to (`wanted`) and the session's
 * one `slot` ("banner" | "prompt") is free or already its own. Decided after
 * mount (sessionStorage is client-only), so nothing flashes first.
 */
export function useUpsellSlot(slot, id, wanted = true) {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    if (!wanted || !id) return undefined;
    const frame = requestAnimationFrame(() => setAllowed(claimUpsellSlot(slot, id)));
    return () => cancelAnimationFrame(frame);
  }, [slot, id, wanted]);
  return wanted && allowed;
}
