"use client";

import { useTrialStatus } from "@/features/shared/hooks/useTrialStatus";

/** Shows its children only to a user known to be on Free (nothing while loading). */
export default function FreeOnly({ children }) {
  const { ready, tier } = useTrialStatus();
  return ready && tier === "free" ? children : null;
}
