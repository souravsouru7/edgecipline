// Upgrade prompts at the pain moment (Strategy PDF Section 5 #3). Pure logic
// so it runs under `node --test`; the server decides the trade-save prompts,
// this file covers the two the client decides: the AI Coach limit banner and
// "Mind Score viewed often".

const DAY_MS = 24 * 60 * 60 * 1000;
export const MIND_VIEW_WINDOW_MS = 7 * DAY_MS;
export const MIND_VIEW_THRESHOLD = 4; // the 4th open in 7 days
export const MIND_SNOOZE_MS = 7 * DAY_MS;

// ── Mind Score opened often ──────────────────────────────────────────────────
// State lives on the device (localStorage): { views: number[], snoozedUntil }.

export function recordMindView(state, now = Date.now()) {
  const views = (Array.isArray(state?.views) ? state.views : [])
    .filter((t) => Number.isFinite(t) && now - t < MIND_VIEW_WINDOW_MS);
  views.push(now);
  return { views: views.slice(-20), snoozedUntil: Number(state?.snoozedUntil) || 0 };
}

export function shouldShowMindNudge(state, { eligible }, now = Date.now()) {
  if (!eligible) return false;
  if ((Number(state?.snoozedUntil) || 0) > now) return false;
  const recent = (Array.isArray(state?.views) ? state.views : []).filter((t) => now - t < MIND_VIEW_WINDOW_MS);
  return recent.length >= MIND_VIEW_THRESHOLD;
}

export function snoozeMindNudge(state, now = Date.now()) {
  return { views: Array.isArray(state?.views) ? state.views : [], snoozedUntil: now + MIND_SNOOZE_MS };
}

export const MIND_NUDGE_COPY = Object.freeze({
  title: "You check your Mind Score a lot.",
  text: "Pro shows exactly which habits move it — and what they cost you.",
  cta: "Unlock with Pro",
});

// Free and Starter see prompts: anyone without Pro's "P&L without mistakes"
// (the server rule in config/entitlements.js UPGRADE_PROMPTS.targetFeature).
export function isPromptEligible(entitlements) {
  if (!entitlements || !entitlements.features) return false;
  return entitlements.features.pnlWithoutMistakes !== true;
}

// ── AI Coach limit ───────────────────────────────────────────────────────────
// `error` is the 402 body's `error`: { code, upgrade: { tierLabel, daily } }.

export function coachLimitCopy(error) {
  const code = error?.code;
  const up = error?.upgrade;
  if (!["COACH_DAILY_LIMIT", "COACH_MONTHLY_LIMIT", "COACH_QUOTA_EXHAUSTED"].includes(code)) return null;
  const used = code === "COACH_DAILY_LIMIT"
    ? "You've used today's AI Coach questions."
    : code === "COACH_MONTHLY_LIMIT"
      ? "You've used this month's AI Coach questions."
      : "You've used this week's free AI Coach questions.";
  if (!up?.tierLabel) return { title: used, text: null, cta: null, tierLabel: null };
  return {
    title: used,
    text: `${up.tierLabel} gives you ${up.daily} a day.`,
    cta: `Unlock with ${up.tierLabel}`,
    tierLabel: up.tierLabel,
  };
}
