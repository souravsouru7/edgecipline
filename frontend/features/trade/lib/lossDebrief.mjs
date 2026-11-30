// AI Loss Debrief view (build-plan job 24). Pure, for `node --test`.
// `data` is GET /trades/:id/debrief:
//   { status: "ready"|"none"|"locked"|"limit"|"pending", why?, next?, fallback?, upgradeTier? }

export const PENDING_RETRY_MS = 3000;
export const PENDING_MAX_TRIES = 6;

// Shown blurred behind "Unlock with Pro" — sample text, never real numbers.
export const LOCKED_SAMPLE = {
  why: "You moved your stop after entry and the loss ran past your plan.",
  next: "Next trade: set the stop before entry and don't touch it.",
};

export function debriefView(data, { loading = false, failed = false } = {}) {
  if (loading) return { kind: "loading" };
  if (failed || !data) return { kind: "error" };
  switch (data.status) {
    case "ready":
      return {
        kind: "ready",
        why: data.why,
        next: data.next,
        note: data.fallback ? "Quick version — the AI coach was busy. Open this trade later for the full debrief." : null,
      };
    case "limit":
      return {
        kind: "ready",
        why: data.why,
        next: data.next,
        note: "You've used today's AI debriefs. This is the quick version.",
      };
    case "locked":
      return { kind: "locked", ...LOCKED_SAMPLE, upgradeTier: data.upgradeTier || "pro" };
    case "pending":
      return { kind: "loading" };
    default:
      return { kind: "hidden" };
  }
}

export function isLosingTrade(profit) {
  const n = Number(profit);
  return Number.isFinite(n) && n < 0;
}
