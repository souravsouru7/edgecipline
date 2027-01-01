"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import ErrorBoundary from "@/components/ErrorBoundary";
import { useMarket } from "@/context/MarketContext";
import { markOnboardingStep } from "@/services/api";
import { getLeakScan } from "@/services/reportsApi";
import { markStartupContentReady } from "@/utils/startupGate";
import OnboardingShell from "@/features/onboarding/components/OnboardingShell";
import MarketStep from "@/features/onboarding/components/MarketStep";
import ChoiceStep from "@/features/onboarding/components/ChoiceStep";
import TradeStep from "@/features/onboarding/components/TradeStep";
import FirstLeakStep from "@/features/onboarding/components/FirstLeakStep";
import OnboardingError from "@/features/onboarding/components/OnboardingError";
import { EXPERIENCE_OPTIONS, PAIN_OPTIONS, firstLeakView } from "@/features/onboarding/utils/firstLeak.mjs";
import { marketRoutes } from "@/features/shared/navigation";
import { pricingHref } from "@/features/premium/utils/pricingLink.mjs";
import {
  useCompleteOnboarding,
  useMarkLeakScanSeen,
  useOnboardingState,
  useSelectMarket,
  useSetProfile,
  useSkipFirstTrade,
} from "@/features/onboarding/hooks/useOnboarding";

// Screens, in order. The server funnel (onboardingService.FLOW_STEPS) tracks
// marketSelected → profileSet → tradeAdded → leakScanSeen; "experience" and
// "pain" together are profileSet, and "firstLeak" / "plans" come after the
// funnel is complete.
const SCREENS = ["marketSelected", "experience", "pain", "tradeAdded", "leakScanSeen", "firstLeak", "plans"];
const SCREEN_FOR_STEP = { marketSelected: "marketSelected", profileSet: "experience", tradeAdded: "tradeAdded", leakScanSeen: "leakScanSeen" };

function screenFor(state) {
  const funnel = state?.funnel;
  if (funnel?.nextStepKey) return SCREEN_FOR_STEP[funnel.nextStepKey] || "marketSelected";
  if (funnel?.isComplete) return state?.onboarding?.completedAt ? "done" : "firstLeak";
  return "marketSelected";
}

function Page() {
  const router = useRouter();
  const search = useSearchParams();
  const stateQuery = useOnboardingState();
  const selectMarket = useSelectMarket();
  const setProfile = useSetProfile();
  const skipTrade = useSkipFirstTrade();
  const markLeakScanSeen = useMarkLeakScanSeen();
  const complete = useCompleteOnboarding();
  const { toggleMarket } = useMarket();

  const state = stateQuery.data;
  const funnel = state?.funnel;
  // Set once we navigate away, so no effect below races the navigation.
  const leaving = useRef(false);
  const [finishing, setFinishing] = useState(false);

  // Release the brand opener once this screen has something real to show.
  useEffect(() => {
    if (stateQuery.isSuccess || stateQuery.isError) markStartupContentReady();
  }, [stateQuery.isSuccess, stateQuery.isError]);

  // Resume on the first unfinished screen; a known `?step=` wins (the Leak
  // Scan page sends people back with ?step=firstLeak).
  const stepParam = search.get("step");
  const requestedStep = SCREENS.includes(stepParam) ? stepParam : null;
  const resumeKey = requestedStep || (state ? screenFor(state) : "marketSelected");
  const [activeKey, setActiveKey] = useState(resumeKey);
  useEffect(() => { setActiveKey(resumeKey); }, [resumeKey]);

  const [marketChoice, setMarketChoice] = useState(state?.preferredMarket || null);
  const [experience, setExperience] = useState(state?.experienceLevel || null);
  const [pain, setPain] = useState(state?.biggestPain || null);
  useEffect(() => {
    if (!state) return;
    setMarketChoice((v) => v || state.preferredMarket || null);
    setExperience((v) => v || state.experienceLevel || null);
    setPain((v) => v || state.biggestPain || null);
  }, [state]);
  const market = state?.preferredMarket || marketChoice;
  // Home of the market they trade, so an Indian market trader does not land on Forex.
  const homeHref = marketRoutes(market).home;

  // Accounts that already finished (or were backfilled as active) go home.
  const finishedBefore = Boolean(
    state?.isPreActivated && (state?.onboarding?.completedAt || state?.onboarding?.tourCompleted)
  );
  useEffect(() => {
    if (!finishedBefore || requestedStep || leaving.current) return;
    leaving.current = true;
    router.replace(`${homeHref}?onboarded=existing`);
  }, [finishedBefore, requestedStep]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = useCallback((href) => {
    if (leaving.current) return;
    leaving.current = true;
    setFinishing(true);
    // Navigate first; the dashboard reads the funnel itself.
    complete.mutate();
    router.replace(href);
  }, [complete, router]);

  useEffect(() => {
    if (activeKey === "done") finish(`${homeHref}?onboarded=1`);
  }, [activeKey, finish, homeHref]);

  // The first-leak screen closes the Leak Scan step, run or skipped.
  const leakScanSeen = Boolean(state?.onboarding?.leakScanSeen);
  useEffect(() => {
    if (activeKey !== "firstLeak" || !state || leakScanSeen || markLeakScanSeen.isPending) return;
    markLeakScanSeen.mutate();
  }, [activeKey, state, leakScanSeen]); // eslint-disable-line react-hooks/exhaustive-deps

  const scanQuery = useQuery({
    queryKey: ["leak-scan"],
    queryFn: getLeakScan,
    enabled: activeKey === "firstLeak",
    staleTime: 60 * 1000,
    retry: false,
  });
  const leak = firstLeakView(scanQuery.data?.scan || null, state?.biggestPain || pain);

  // router.push on a heavy route can take a moment to paint; without this the
  // button looked inert and people tapped again.
  const [navigating, setNavigating] = useState(false);
  const navigateTo = useCallback((href) => {
    if (navigating) return;
    setNavigating(true);
    router.push(href);
  }, [navigating, router]);
  useEffect(() => { setNavigating(false); }, [activeKey]);

  const gotoPrev = () => {
    const idx = SCREENS.indexOf(activeKey);
    setActiveKey(SCREENS[Math.max(idx - 1, 0)]);
  };

  function handleSkip() {
    markOnboardingStep("welcomeSeen", true).catch(() => {});
    leaving.current = true;
    router.replace(`${homeHref}?onboarding=skipped`);
  }

  if (stateQuery.isLoading) return <ShellLoading />;

  if (stateQuery.isError && !state) {
    return (
      <OnboardingShell
        funnel={null}
        title="We couldn't load your setup."
        subtitle="Check your connection and try again. Nothing you've done so far is lost."
        primaryLabel="Try again"
        primaryLoading={stateQuery.isFetching}
        onPrimary={() => stateQuery.refetch()}
        secondaryLabel="Go to Home"
        onSecondary={() => router.replace(homeHref)}
      >
        <OnboardingError error={stateQuery.error} />
      </OnboardingShell>
    );
  }

  if (activeKey === "marketSelected") {
    return (
      <OnboardingShell
        funnel={funnel}
        title="Which market do you trade?"
        subtitle="You can switch later from the top bar."
        skipLabel="Skip for now"
        onSkip={handleSkip}
        primaryLabel={marketChoice ? "Continue →" : "Pick a market"}
        primaryDisabled={!marketChoice}
        primaryLoading={selectMarket.isPending}
        onPrimary={async () => {
          if (!marketChoice || selectMarket.isPending) return;
          toggleMarket(marketChoice);
          try {
            await selectMarket.mutateAsync(marketChoice);
            setActiveKey("experience");
          } catch {/* error shown below */}
        }}
      >
        <MarketStep value={marketChoice} onChange={setMarketChoice} />
        <OnboardingError
          error={selectMarket.error}
          onRetry={() => marketChoice && selectMarket.mutate(marketChoice)}
          retrying={selectMarket.isPending}
        />
      </OnboardingShell>
    );
  }

  if (activeKey === "experience") {
    return (
      <OnboardingShell
        funnel={funnel}
        title="How long have you been trading?"
        subtitle="So your coach talks to you at the right level."
        skipLabel="Skip for now"
        onSkip={handleSkip}
        secondaryLabel="← Back"
        onSecondary={gotoPrev}
        primaryLabel="Continue →"
        primaryDisabled={!experience}
        onPrimary={() => setActiveKey("pain")}
      >
        <ChoiceStep label="How long have you been trading?" options={EXPERIENCE_OPTIONS} value={experience} onChange={setExperience} />
      </OnboardingShell>
    );
  }

  if (activeKey === "pain") {
    return (
      <OnboardingShell
        funnel={funnel}
        title="What hurts you most?"
        subtitle="Pick one. We'll watch for it in every trade you log."
        skipLabel="Skip for now"
        onSkip={handleSkip}
        secondaryLabel="← Back"
        onSecondary={gotoPrev}
        primaryLabel="Continue →"
        primaryDisabled={!pain || !experience}
        primaryLoading={setProfile.isPending}
        onPrimary={async () => {
          if (!pain || !experience || setProfile.isPending) return;
          try {
            const next = await setProfile.mutateAsync({ experienceLevel: experience, biggestPain: pain });
            const after = screenFor(next);
            setActiveKey(after === "marketSelected" || after === "experience" ? "tradeAdded" : after);
          } catch {/* error shown below */}
        }}
      >
        <ChoiceStep label="What hurts you most?" options={PAIN_OPTIONS} value={pain} onChange={setPain} />
        <OnboardingError
          error={setProfile.error}
          onRetry={() => setProfile.mutate({ experienceLevel: experience, biggestPain: pain })}
          retrying={setProfile.isPending}
        />
      </OnboardingShell>
    );
  }

  if (activeKey === "tradeAdded") {
    return (
      <OnboardingShell
        funnel={funnel}
        title="Log your first trade."
        subtitle="Your last trade is fine, win or loss. Logging is always free."
        skipLabel="Skip for now"
        onSkip={handleSkip}
        secondaryLabel="← Back"
        onSecondary={gotoPrev}
        primaryLabel="I haven't traded yet"
        primaryLoading={skipTrade.isPending}
        onPrimary={async () => {
          if (skipTrade.isPending) return;
          try {
            await skipTrade.mutateAsync("not_traded_yet");
            setActiveKey("leakScanSeen");
          } catch {/* error shown below */}
        }}
      >
        <TradeStep market={market} />
        <OnboardingError error={skipTrade.error} />
      </OnboardingShell>
    );
  }

  if (activeKey === "leakScanSeen") {
    return (
      <OnboardingShell
        funnel={funnel}
        title="Run your free Leak Scan."
        subtitle="Upload last month's P&L screenshots. We find the trades your emotions made and what they cost you."
        skipLabel="Skip for now"
        onSkip={handleSkip}
        secondaryLabel="I don't have one"
        onSecondary={() => setActiveKey("firstLeak")}
        primaryLabel="Scan my trades"
        primaryLoading={navigating}
        onPrimary={() => navigateTo("/leak-scan?onboarding=1")}
      >
        <p className="ec-onb-note">Takes up to 3 minutes. Screenshots are read once and not stored.</p>
      </OnboardingShell>
    );
  }

  if (activeKey === "firstLeak") {
    const fromScan = leak?.kind === "scan" || leak?.kind === "clean";
    return (
      <OnboardingShell
        funnel={funnel}
        title={fromScan ? "Here's your first leak." : "Here's where we'll start."}
        subtitle={fromScan ? "From your Leak Scan. Fix this one first." : "Run a Leak Scan any time from Reports to see what it really costs you."}
        primaryLabel="Continue →"
        onPrimary={() => setActiveKey("plans")}
      >
        <FirstLeakStep view={leak} loading={scanQuery.isLoading} />
      </OnboardingShell>
    );
  }

  if (activeKey === "plans") {
    return (
      <OnboardingShell
        funnel={funnel}
        title="You're all set."
        subtitle="Logging and your journal stay free. Paid plans add deeper reports and more coaching, when you want them."
        secondaryLabel="See plans"
        onSecondary={() => finish(pricingHref(null, "onboarding"))}
        primaryLabel="Go to Home"
        primaryLoading={finishing}
        onPrimary={() => finish(`${homeHref}?onboarded=1`)}
      >
        {null}
      </OnboardingShell>
    );
  }

  return <ShellLoading label="Finishing setup" />;
}

// A skeleton of the shell rather than a line of centred text. The card, the
// header and the progress trail are already in their final positions, so when
// the data lands the page fills in instead of replacing one screen with a
// completely different one.
function ShellLoading({ label = "Getting your setup ready" }) {
  const bar = (width, height = 12, extra = {}) => ({
    width,
    height,
    borderRadius: 999,
    background: "color-mix(in srgb, var(--ec-text) 7%, transparent)",
    animation: "onboardingPulse 1.4s ease-in-out infinite",
    ...extra,
  });
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={label}
      style={{
        minHeight: "100vh",
        background: "var(--ec-bg)",
        color: "var(--ec-text)",
        fontFamily: "var(--ec-font-sans)",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <style>{`
        @keyframes onboardingPulse {
          0%, 100% { opacity: 1; }
          50%      { opacity: 0.45; }
        }
        @media (prefers-reduced-motion: reduce) {
          [data-onboarding-skeleton] * { animation: none !important; }
        }
      `}</style>
      <div data-onboarding-skeleton style={{ display: "contents" }}>
        {/* Header: icon tile + two lines, same box as OnboardingShell's. */}
        {/* Topmost element of the full-screen skeleton, so it owns the top inset.
            max() keeps the existing 20px rhythm off iOS. */}
        <header style={{ padding: "max(20px, env(safe-area-inset-top, 0px)) calc(24px + env(safe-area-inset-right, 0px)) 0 calc(24px + env(safe-area-inset-left, 0px))", display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ width: 30, height: 30, borderRadius: 10, background: "color-mix(in srgb, var(--ec-accent) 18%, transparent)" }} />
          <div style={{ display: "grid", gap: 6 }}>
            <div style={bar(72, 9)} />
            <div style={bar(96, 12)} />
          </div>
        </header>

        {/* Progress trail pills. */}
        <div style={{ padding: "16px 24px 0", display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "center" }}>
          {[68, 82, 74, 90].map((width, index) => (
            <div key={index} style={bar(width, 24, { borderRadius: 999 })} />
          ))}
        </div>

        <main style={{ flex: 1, padding: "20px 20px 32px", display: "flex", alignItems: "center", justifyContent: "center" }}>
          <section style={{
            width: "100%",
            maxWidth: 520,
            background: "color-mix(in srgb, var(--ec-text) 2%, transparent)",
            border: "1px solid color-mix(in srgb, var(--ec-text) 8%, transparent)",
            borderRadius: 18,
            padding: "26px 24px 24px",
            display: "grid",
            gap: 14,
          }}>
            <div style={bar("70%", 22)} />
            <div style={bar("100%", 12)} />
            <div style={bar("85%", 12)} />
            <div style={bar("100%", 84, { borderRadius: 12, marginTop: 6 })} />
            <div style={bar("100%", 44, { borderRadius: 12, marginTop: 8 })} />
          </section>
        </main>
      </div>
    </div>
  );
}

export default function OnboardingPage() {
  return (
    <ErrorBoundary fallback={<div style={{ padding: "2rem", textAlign: "center" }}>Onboarding failed to load. Please refresh.</div>}>
      <Suspense fallback={<ShellLoading />}><Page /></Suspense>
    </ErrorBoundary>
  );
}
