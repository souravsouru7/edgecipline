// The one discipline line on the post-save reward sheet. Rewards following
// the plan (and honest logging) — never the result: no P&L, no "win".

const ORDINAL_WORDS = ["", "First", "2nd", "3rd"];

export function ordinal(n) {
  if (n <= 3) return ORDINAL_WORDS[n];
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  return `${n}${{ 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th"}`;
}

/**
 * @param {{ followedPlan?: boolean, planFollowedThisWeek?: number } | null} discipline  from the create response
 * @returns {string}
 */
export function disciplineLine(discipline) {
  if (discipline && discipline.followedPlan && discipline.planFollowedThisWeek > 0) {
    return `${ordinal(discipline.planFollowedThisWeek)} trade this week where you followed your plan.`;
  }
  if (discipline && discipline.followedPlan) return "You followed your plan on this one.";
  if (discipline && discipline.followedPlan === false) return "Logged honestly. That's how patterns show up.";
  return "Every honest log makes your patterns clearer.";
}

/** The Mind Score line, only when the server actually returned one. */
export function insightLine(micro) {
  const line = typeof micro?.line === "string" ? micro.line.trim() : "";
  return line || null;
}
