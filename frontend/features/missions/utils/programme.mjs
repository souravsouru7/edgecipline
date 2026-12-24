// 30-Day Discipline Programme view (build-plan job 27). Pure, for `node --test`.
// `data` is GET /missions/programme.

const DATE_OPTS = { weekday: "short", day: "numeric", month: "short" };

export function shortDate(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", DATE_OPTS);
}

// What counts each week, in plain words. Mirrors the validation types in
// backend config/entitlements.js DISCIPLINE_PROGRAMME (weeks 1-4, in order)
// and services/missionProgressService.js.
export const WEEK_HINTS = Object.freeze({
  1: "Every trade you save with a stop-loss price counts.",
  2: "Every trade you save with your setup checklist ticked counts.",
  3: "Each day with no revenge trade counts (no bigger trade on the same pair right after a loss). Checked the next morning.",
  4: "Each day you write your end-of-day reflection counts.",
});

// Three lines before the trader starts.
export const INTRO_LINES = Object.freeze([
  "One habit a week for 4 weeks. A new week opens every 7 days.",
  "Nothing to tick: your normal journaling counts by itself.",
  "Finish all 4 within 45 days for the 30-Day Discipline badge.",
]);

// The "How it works" guide, after the per-week list.
export const HOW_IT_WORKS = Object.freeze([
  "A new week opens every 7 days. Unfinished weeks stay open, so you can catch up.",
  "Nothing to tick. Saving trades and reflections counts by itself.",
  "Only what you do after a week opens counts for that week.",
  "Missing a day never resets your progress.",
  "Finish all 4 weeks within 45 days, or the programme ends. You can start again any time.",
  "Finish all 4 and you get the 30-Day Discipline badge.",
]);

/** The week to focus on now: the first open week that isn't done, else null. */
export function currentWeek(weeks) {
  return (weeks || []).find((w) => w.status === "in_progress") || null;
}

/** What the "This week" box offers as its one action. */
export function weekAction(week) {
  if (!week) return null;
  if (week.week === 1 || week.week === 2) return { kind: "trade", label: "Log a trade" };
  if (week.week === 4) return { kind: "reflection", label: "Write today's reflection" };
  return { kind: "none", label: "Keep it calm today." };
}

/** One line under a week's title. */
export function weekLine(week) {
  if (!week) return "";
  if (week.status === "locked") return `Unlocks ${shortDate(week.unlocksOn)}`;
  if (week.status === "done") return "Done";
  if (week.status === "closed") return `Closed at ${week.progress}/${week.target} ${week.unit}`;
  return `${week.progress}/${week.target} ${week.unit}`;
}

export function programmeView(data) {
  if (!data || !data.status) return { kind: "hidden" };
  switch (data.status) {
    case "locked":
      // Plan lapsed mid-programme: progress is kept, counting is paused.
      if (data.paused) {
        const n = Number(data.paused.weeksDone) || 0;
        return {
          kind: "paused",
          line: `Paused: your progress is saved (${n} of 4 weeks done). Renew Elite to continue.`,
          deadline: data.paused.endsAt ? `Finish by ${shortDate(data.paused.endsAt)}.` : null,
        };
      }
      return { kind: "locked" };
    case "none":
      return { kind: "intro", weeks: Array.isArray(data.weeks) ? data.weeks : [] };
    case "active":
      return {
        kind: "active",
        dayLine: `Day ${data.day} of ${data.days}`,
        doneLine: `${data.weeksDone} of 4 weeks done`,
        weeksDone: Number(data.weeksDone) || 0,
        weeks: data.weeks || [],
        // Behind: an earlier week is still open after the next one opened.
        behind: Boolean(data.behind),
        // After day 30: the real deadline (day 45) and the days left.
        deadlineLine: data.extraTime
          ? `Extra time: finish by ${shortDate(data.endsAt)} · ${data.daysLeft} day${data.daysLeft === 1 ? "" : "s"} left`
          : null,
      };
    case "completed":
      return { kind: "completed", badge: data.badge, finishedOn: shortDate(data.completedAt) };
    case "expired":
      return { kind: "expired", doneLine: `${data.weeksDone} of 4 weeks done` };
    default:
      return { kind: "hidden" };
  }
}

/** Missions that use the user's own 3 active slots (not programme weeks). */
export function ownActiveMissions(missions) {
  return (missions || []).filter((m) => m.status === "active" && m.recommendedBy !== "programme");
}
