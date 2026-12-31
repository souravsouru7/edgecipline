"use client";

import { useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import apiClient, { publishAuthLogout } from "@/services/apiClient";
import { clearAuthToken } from "@/utils/auth";
import { onUserLoggedOut } from "@/services/pushNotifications";
import { removeChecklistRemindersFromPhone } from "@/services/checklistNotificationSync";
import { finishSignOutOverlay, startSignOutOverlay } from "@/features/auth/signOutOverlay";

// Each remote/plugin step gets this long; a slow server or plugin must never
// hold the user on a screen they asked to leave.
const STEP_TIMEOUT_MS = 2500;
// Shortest time the overlay shows, so a fast sign-out reads as a transition
// rather than a flicker.
const MIN_OVERLAY_MS = 450;

const capped = (promise) =>
  Promise.race([
    Promise.resolve(promise).catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, STEP_TIMEOUT_MS)),
  ]);

// The last market and the page to return to belong to the session that is
// ending. Left behind, the next sign-in on this device (maybe someone else)
// would open that market or page instead of their own. The next login sets
// the market again from the account.
function clearSessionNavigationState() {
  try {
    localStorage.removeItem("currentMarket");
    sessionStorage.removeItem("auth_redirect");
  } catch {
    // Storage can be unavailable in private mode.
  }
}

// Full sign-out, shared by the header, the avatar drawer and the sidebar.
export function useLogout() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const runningRef = useRef(false);

  return useCallback(async () => {
    if (runningRef.current) return; // ignore double taps
    runningRef.current = true;
    startSignOutOverlay(); // instant feedback
    const startedAt = Date.now();
    // Loaded here, not at the top: this hook is on every page and the Firebase
    // library is large. Started now so it is ready by the time it is needed.
    const firebaseSignOut = import("@/services/firebaseAuth").then((m) => m.signOutFirebase);
    firebaseSignOut.catch(() => {}); // handled where it is awaited below

    try {
      // Push unregister and the server logout need the token, so they run
      // first, together, each capped.
      await Promise.all([
        capped(onUserLoggedOut()),
        capped(apiClient.post("/auth/logout")),
        capped(removeChecklistRemindersFromPhone()),
      ]);

      // Local teardown: the session is gone on this device before we leave.
      await queryClient.cancelQueries();
      queryClient.clear();
      await clearAuthToken();
      clearSessionNavigationState();
      publishAuthLogout("explicit_logout");
      await capped(firebaseSignOut.then((signOutFirebase) => signOutFirebase()));

      const wait = MIN_OVERLAY_MS - (Date.now() - startedAt);
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));

      // The login page finishes the overlay once its form is painted.
      router.replace("/login");
    } catch {
      // Never strand the user behind the overlay.
      clearSessionNavigationState();
      finishSignOutOverlay();
      router.replace("/login");
    } finally {
      runningRef.current = false;
    }
  }, [router, queryClient]);
}
