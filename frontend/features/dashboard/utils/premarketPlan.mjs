// AI Pre-market Plan view (build-plan job 25). Pure, for `node --test`.
// `data` is GET /premarket-plan:
//   { status: "ready", headline, bullets, fallback } | { status: "locked" }
//   | { status: "not_enough", tradesNeeded } | { status: "no_pattern" }

// Blurred behind "Unlock with Pro" — a sample, never the user's numbers.
export const LOCKED_SAMPLE = {
  headline: "Today avoid trading after 2 PM: 70% of your losses are there.",
  bullets: ["Stop new trades at 2 PM — set an alarm.", "Trade half size on your first 2 trades.", "After 2 losses in a row, take a break."],
};

export function premarketView(data, { loading = false, failed = false } = {}) {
  if (loading) return { kind: "loading" };
  if (failed || !data) return { kind: "hidden" };
  switch (data.status) {
    case "ready":
      return { kind: "ready", headline: data.headline, bullets: Array.isArray(data.bullets) ? data.bullets.slice(0, 3) : [] };
    case "locked":
      return { kind: "locked", ...LOCKED_SAMPLE };
    case "not_enough": {
      const n = Math.max(1, Number(data.tradesNeeded) || 1);
      return { kind: "info", text: `Log ${n} more trade${n === 1 ? "" : "s"} to unlock your daily plan.` };
    }
    case "no_pattern":
      return { kind: "info", text: "No danger pattern in your last 60 days. Keep following your checklist." };
    default:
      return { kind: "hidden" };
  }
}
