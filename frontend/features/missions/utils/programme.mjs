// 30-Day Discipline Programme view (build-plan job 27). Pure, for `node --test`.
// `data` is GET /missions/programme.

const DATE_OPTS = { weekday: "short", day: "numeric", month: "short" };

export function shortDate(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", DATE_OPTS);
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
      return { kind: "locked" };
    case "none":
      return { kind: "intro", weeks: Array.isArray(data.weeks) ? data.weeks : [] };
    case "active":
      return {
        kind: "active",
        dayLine: `Day ${data.day} of ${data.days}`,
        doneLine: `${data.weeksDone} of 4 weeks done`,
        weeks: data.weeks || [],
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
