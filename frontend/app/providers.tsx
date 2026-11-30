"use client";

import { Suspense, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import {
  PERSISTED_CACHE_BUSTER,
  PERSISTED_CACHE_MAX_AGE_MS,
  getQueryPersister,
  shouldPersistQuery,
} from "@/utils/persistedQueryCache";
import { MarketProvider } from "@/context/MarketContext";
import { ToastProvider } from "@/features/shared/components/ui/Toast";
import ErrorBoundary from "@/components/ErrorBoundary";
import EnvironmentGuard from "@/components/EnvironmentGuard";
import PushNotificationBootstrap from "@/components/PushNotificationBootstrap";
import MindRewardHost from "@/features/mind-progress/components/MindRewardHost";
import UpgradePromptHost from "@/features/premium/components/UpgradePromptHost";
import TiltGuardHost from "@/features/premium/components/TiltGuardHost";
import PlayBillingBootstrap from "@/components/PlayBillingBootstrap";
import AuthSessionBootstrap from "@/components/AuthSessionBootstrap";
import SignOutOverlay from "@/components/SignOutOverlay";
import RouteTransitionProgress from "@/components/RouteTransitionProgress";
import AttributionCapture from "@/features/promotions/components/AttributionCapture";
import NativeBackButton from "@/components/NativeBackButton";
import PageTransition from "@/components/PageTransition";
import OfflineBanner from "@/components/OfflineBanner";
import { useEffect } from "react";
import { initNetworkStatus } from "@/utils/networkStatus";
import { initKeyboardBehaviour } from "@/utils/keyboardBehaviour";
import { getTheme, syncThemeChrome } from "@/utils/theme";
import { initNativeLinks } from "@/utils/nativeLinks";
// One-time client bootstrap for the native shell. Each call is idempotent
// and a no-op on the web, so this is safe under React StrictMode.
function useNativeShellBootstrap() {
  useEffect(() => {
    const cap = (window as Window & { Capacitor?: { getPlatform?: () => string } }).Capacitor;
    const platform: string = cap?.getPlatform?.() || "web";
    // Lets CSS special-case the Android WebView (e.g. no backdrop blur on
    // scrolling surfaces) without runtime style branching in components.
    document.documentElement.dataset.platform = platform;
    void initNetworkStatus();
    void initKeyboardBehaviour();
    // New-tab and external links open in the in-app browser instead of
    // leaving (or doing nothing in) the WebView.
    initNativeLinks();
    // Match the native bars, the theme-color meta and the canvas to the saved
    // theme. This used to force the light bars on every start, so dark-mode
    // users (the default) got a beige status bar on most screens.
    syncThemeChrome(getTheme());
  }, []);
}

export default function Providers({ children }: { children: React.ReactNode }) {
  useNativeShellBootstrap();
  // We Create the QueryClient inside the state to ensure it is only initialized once
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 2 * 60 * 1000,
            // Must be >= the persister's maxAge, otherwise restored entries are
            // garbage-collected before the screen that needs them mounts.
            gcTime: PERSISTED_CACHE_MAX_AGE_MS,
            // A 429 is never retried here: every retry spends more of the
            // per-user budget and lengthens the lockout. Screens that care
            // (the journal) wait out Retry-After and refetch once.
            retry: (failureCount: number, error: unknown) =>
              (error as { status?: number } | null)?.status !== 429 && failureCount < 1,
            refetchOnReconnect: false,
            refetchOnWindowFocus: false,
          },
        },
      })
  );

  // Persist read-heavy queries to storage so a returning user paints the last
  // dashboard/trades instantly and refetches in the background. Falls back to
  // the plain provider when storage is unavailable (private mode, quota).
  const [persister] = useState(() => getQueryPersister());
  const persistOptions = persister
    ? {
        persister,
        maxAge: PERSISTED_CACHE_MAX_AGE_MS,
        buster: PERSISTED_CACHE_BUSTER,
        dehydrateOptions: { shouldDehydrateQuery: shouldPersistQuery },
      }
    : null;

  return (
    <ErrorBoundary>
      <EnvironmentGuard>
        {persistOptions ? (
          <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions}>
          <MarketProvider>
            <ToastProvider>
              <AuthSessionBootstrap>
                <Suspense fallback={null}>
                  <RouteTransitionProgress />
                </Suspense>
                <PushNotificationBootstrap />
                <MindRewardHost />
                <UpgradePromptHost />
                <TiltGuardHost />
                <NativeBackButton />
                <OfflineBanner />
                {/* Reconciles Google Play purchases on launch/resume. Renders
                    nothing, and no-ops entirely off native Android. */}
                <PlayBillingBootstrap />
                <Suspense fallback={null}>
                  <AttributionCapture />
                </Suspense>
                <PageTransition>{children}</PageTransition>
              </AuthSessionBootstrap>
              {/* Outside the bootstrap so its gating can never hide it. */}
              <SignOutOverlay />
            </ToastProvider>
          </MarketProvider>
          </PersistQueryClientProvider>
        ) : (
          <QueryClientProvider client={queryClient}>
          <MarketProvider>
            <ToastProvider>
              <AuthSessionBootstrap>
                <Suspense fallback={null}>
                  <RouteTransitionProgress />
                </Suspense>
                <PushNotificationBootstrap />
                <MindRewardHost />
                <UpgradePromptHost />
                <TiltGuardHost />
                <NativeBackButton />
                <OfflineBanner />
                {/* Reconciles Google Play purchases on launch/resume. Renders
                    nothing, and no-ops entirely off native Android. */}
                <PlayBillingBootstrap />
                <Suspense fallback={null}>
                  <AttributionCapture />
                </Suspense>
                <PageTransition>{children}</PageTransition>
              </AuthSessionBootstrap>
              {/* Outside the bootstrap so its gating can never hide it. */}
              <SignOutOverlay />
            </ToastProvider>
          </MarketProvider>
          </QueryClientProvider>
        )}
      </EnvironmentGuard>
    </ErrorBoundary>
  );
}
