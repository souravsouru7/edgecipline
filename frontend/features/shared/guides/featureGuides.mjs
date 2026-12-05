// "How it works" for each feature: the same four answers everywhere, so a
// trader learns one pattern. Pure, for `node --test`.
//
//   what   — what it is, one line
//   youDo  — what the trader does (often nothing extra)
//   when   — when it updates / what counts / limits
//   plan   — read from the server (entitlements.requiredTiers) via `feature`
//            + `level`; `planNote` replaces it for features every plan has
//            at different depths.
//
// Facts here mirror the server rules (config/entitlements.js and the services
// named per entry). Change both together. Mind Score and the 30-Day
// Discipline Programme keep their own, longer explainers.

export const FEATURE_GUIDES = Object.freeze({
  premarketPlan: {
    title: "Pre-market plan",
    feature: "premarketPlan",
    what: "Each day, a short plan built from your own losses: what to avoid today and three rules to follow.",
    youDo: "Nothing extra. Keep logging trades; read it before you trade.",
    when: "Made the first time you open Home each day, once per market. Needs 15 trades in the last 60 days. If no costly pattern shows up, it says so.",
  },
  tiltGuard: {
    title: "Tilt Guard",
    feature: "tiltGuard",
    what: "A warning right after 2 losses in a row, with what your next trade usually did after that.",
    youDo: "Nothing extra. When it shows, take the break it offers.",
    when: "Right after you save a second losing trade in a row, dated within the last day. Up to 3 a day per market. Until you have 3 past streaks, it gives a general warning instead of your numbers.",
  },
  lossDebrief: {
    title: "AI Loss Debrief",
    feature: "lossDebrief",
    what: "Two lines on every losing trade: why it happened, and what to do next.",
    youDo: "Open the losing trade to read it.",
    when: "A few seconds after you save a losing trade. Your plan has a daily limit; after it, you get a simpler version built from your numbers.",
  },
  pnlWithoutMistakes: {
    title: "P&L without mistakes",
    feature: "pnlWithoutMistakes",
    what: "What your P&L would be without the trades driven by costly emotions or mistakes, like revenge trades.",
    youDo: "Tag your emotions and mistakes honestly when you log trades.",
    when: "Updates with every trade, on Analytics.",
  },
  setupRuleStats: {
    title: "Rule results",
    feature: "setupRuleStats",
    what: "Under each setup rule: the money made when you followed it, and lost when you skipped it.",
    youDo: "Pick your setup and tick its rules when you log a trade.",
    when: "Uses the last 90 days. Shows once a setup has 5 trades. Renaming a setup or rewording a rule starts it from zero.",
  },
  tradingDna: {
    title: "Trading DNA",
    feature: "tradingDna",
    level: "full",
    what: "Your trading style, strengths, weak spots and the one change that would help most, read by AI from your trades.",
    youDo: "Pick 30 days, 90 days or 1 year and press Build.",
    when: "Built when you ask. You can rebuild once a day (once a week on Free and Starter), or straight away after your trades change.",
    planNote: "Every plan gets a basic reading. Pro gets the full one; Elite also compares 30 days, 90 days and 1 year side by side.",
  },
  leakScan: {
    title: "Leak Scan",
    feature: "leakScanDetails",
    what: "Upload last month's P&L screenshots and see what your emotions cost you in money.",
    youDo: "Upload up to 10 screenshots.",
    when: "One scan every 30 days. Needs at least 5 trades.",
    planNote: "Every plan sees the total. Pro and Elite see what each leak cost.",
  },
  coachLetter: {
    title: "Coach Letter",
    feature: "coachLetter",
    what: "A personal letter from your coach about last month: what went well, what cost you, and one focus for next month.",
    youDo: "After a month ends, open Coach Letter and build it.",
    when: "One letter per finished month, per market. If it doesn't come through, you can try again (up to 3 tries a day).",
  },
  mentorShare: {
    title: "Mentor Share",
    feature: "mentorShare",
    what: "A read-only link to your journal and reports, for a mentor or coach.",
    youDo: "Make a link, choose how long it lasts (7, 30 or 90 days) and send it. Turn it off any time.",
    when: "Shows your last 90 days: up to 100 trades and your last 4 weekly reports. Up to 3 links at once.",
  },
});

export function guideFor(id) {
  return FEATURE_GUIDES[id] || null;
}

const TIER_LABELS = Object.freeze({ free: "Free", starter: "Starter", pro: "Pro", elite: "Elite" });

/**
 * The plan line for a guide, from the server's entitlements.
 * @returns {null | { kind: "note", text } | { kind: "has", tierLabel } | { kind: "needs", tier, tierLabel }}
 */
export function guidePlan(guide, entitlements) {
  if (!guide) return null;
  if (guide.planNote) return { kind: "note", text: guide.planNote };
  const level = guide.level ?? true;
  const tier = entitlements?.requiredTiers?.[guide.feature]?.[String(level)];
  if (!tier || !TIER_LABELS[tier]) return null; // loading or unknown: say nothing
  if (tier === "free") return { kind: "note", text: "Every plan." };
  const levels = entitlements?.levels?.[guide.feature];
  const mine = entitlements?.features?.[guide.feature];
  const has = Array.isArray(levels) ? levels.indexOf(mine) >= levels.indexOf(level) && levels.indexOf(mine) !== -1 : mine === level;
  return has ? { kind: "has", tierLabel: TIER_LABELS[tier] } : { kind: "needs", tier, tierLabel: TIER_LABELS[tier] };
}
