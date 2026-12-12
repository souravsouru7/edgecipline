"use client";

import { Suspense, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { ErrorState } from "@/features/shared/components/ui";
import { buildMailtoLink } from "@/features/support/lib/contactLinks";
import AuthShell from "@/features/auth/components/AuthShell";
import LoginForm from "@/features/auth/components/LoginForm";
import { useLogin } from "@/features/auth/hooks/useLogin";
import { markStartupContentReady } from "@/utils/startupGate";
import { finishSignOutOverlay } from "@/features/auth/signOutOverlay";

const SUPPORT_EMAIL = "dream@edgecipline.com";

function LoginPageContent() {
  const loginState = useLogin();
  // Sent here after an admin blocked the account (services/apiClient).
  const blocked = useSearchParams()?.get("reason") === "blocked";
  const { mounted } = loginState;

  // First-screen content signal for the brand opener (see utils/startupGate).
  // A cold start with no session lands here, and the opener holds until this
  // fires. Nothing here waits on the network, so this is "the form is painted".
  useEffect(() => {
    if (!mounted) return;
    markStartupContentReady();
    // Arriving from sign-out: crossfade the overlay into the form.
    finishSignOutOverlay();
  }, [mounted]);

  return (
    <AuthShell
      hero
      title="Trade your plan, not your mood."
      subtitle="Welcome back. Sign in to your trading journal."
      deskTitle="Welcome back"
      deskSubtitle="Sign in to your trading journal."
    >
      {blocked && (
        <ErrorState
          title="Your account is blocked"
          body="You've been signed out. If you think this is a mistake, email us and we'll look into it."
          action={(
            <a className="ec-btn ec-btn--secondary" href={buildMailtoLink({ email: SUPPORT_EMAIL, categoryLabel: "Account blocked" })}>
              Email support
            </a>
          )}
        />
      )}
      <LoginForm {...loginState} />
    </AuthShell>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginPageContent />
    </Suspense>
  );
}
