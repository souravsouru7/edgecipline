// AI Monthly Coach Letter view (build-plan job 28). Pure, for `node --test`.
// `data` is GET /reports/coach-letter.

export const LETTER_SECTIONS = ["opening", "wins", "leaks", "focus", "closing"];
export const SIGNATURE = "— Your Edgecipline coach";

// Shown blurred behind "Unlock with Elite" — never the user's numbers.
export const LOCKED_SAMPLE = {
  opening: "What a month. You showed up on more days than ever, and it shows.",
  wins: "Your win rate climbed and your losing trades got smaller — that is discipline paying off.",
  leaks: "Revenge trades after a red morning still cost you the most. That's the one to fix.",
  focus: "Next month: after two losses, you stop for the day. No exceptions.",
  closing: "I'm proud of the work. Same time next month.",
};

/** The last `count` finished months, newest first. */
export function finishedMonths(now = new Date(), count = 6) {
  const out = [];
  for (let i = 1; i <= count; i += 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    out.push({ value: d.toISOString().slice(0, 7), label: d.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) });
  }
  return out;
}

export function greeting(name) {
  const n = String(name || "").trim();
  return n ? `Dear ${n},` : "Dear trader,";
}

export function letterView(data, { loading = false, failed = false } = {}) {
  if (loading) return { kind: "loading" };
  if (failed || !data) return { kind: "error" };
  switch (data.status) {
    case "ready":
      return {
        kind: "ready",
        title: `Your letter for ${data.monthLabel}`,
        greeting: greeting(data.greetingName),
        paragraphs: LETTER_SECTIONS.map((k) => data.letter?.[k]).filter(Boolean),
        note: data.fallback ? "Short version — your coach couldn't write the full letter just now. Open it again later." : null,
      };
    case "locked":
      return { kind: "locked", greeting: "Dear trader,", paragraphs: LETTER_SECTIONS.map((k) => LOCKED_SAMPLE[k]) };
    case "not_enough":
      return {
        kind: "info",
        text: `Not enough trades in ${data.monthLabel} for a letter — log at least ${data.minTrades || 3} trades in a month.`,
      };
    default:
      return { kind: "error" };
  }
}
