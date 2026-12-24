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
    when: "Every 30 days you get 1 scan on Free, 2 on Starter, 4 on Pro and 8 on Elite. Needs at least 5 trades.",
    planNote: "Every plan sees the total. Pro and Elite see what each leak cost.",
  },
  coachLetter: {
    title: "Coach Letter",
    feature: "coachLetter",
    what: "A personal letter from your coach about last month: what went well, what cost you, and one focus for next month.",
    youDo: "After a month ends, open Coach Letter and build it.",
    when: "One letter per finished month, per market. If it doesn't come through, you can try again (up to 3 tries a day).",
  },
  monthlyReview: {
    title: "Monthly review",
    feature: "monthlyReview",
    what: "A look back at a finished month: your numbers against the month before, what your emotions cost, and a plan for next month.",
    youDo: "After a month ends, open Monthly review and create it. It takes up to 2 minutes; you can leave the page and come back.",
    when: "One review per finished month, per market. If it doesn't come through, you can try again (up to 3 tries a day). A review you made stays readable if you change plans.",
  },
  mentorShare: {
    title: "Mentor Share",
    feature: "mentorShare",
    what: "A read-only link to your journal and reports, for a mentor or coach.",
    youDo: "Make a link, choose how long it lasts (7, 30 or 90 days) and send it. Turn it off any time.",
    when: "Shows your last 90 days: up to 100 trades and your last 4 weekly reports. Up to 3 links at once.",
  },

  // ── Everyday features (every plan, different depth) ─────────────────────
  logTrade: {
    title: "Log a trade",
    feature: null,
    what: "Save a trade from your broker screenshot, or type it in.",
    youDo: "Upload a screenshot and check the numbers it read, or fill the form. Add your setup, emotions and any mistake, then save.",
    when: "Everything updates the moment you save: Home, Analytics, Mind Score, streaks and missions.",
    planNote: "Free: 2 trades per market to try it. Paid plans: no cap on trades you save; reading screenshots has a daily limit by plan.",
  },
  setups: {
    title: "Setups",
    feature: null,
    what: "A setup is the pattern you wait for. Its rules become the checklist you confirm before every entry.",
    youDo: "Write the few things that must be true before you enter. When you log a trade, pick the setup and tick the rules you followed.",
    when: "Your setup score is the share of rules you followed on a trade. 70% or more counts as keeping your rules.",
    planNote: "Every plan. Pro also shows what each rule earns you.",
  },
  streaks: {
    title: "Streaks",
    feature: null,
    what: "Three streaks: journal, checklist and rules.",
    youDo: "Journal: each day, log a trade, write a reflection or mark that you sat out (weekends too). Checklist: use your setup checklist on days you trade. Rules: keep your setup score at 70% or more.",
    when: "Updates when you save. A missed day breaks a streak at midnight. A streak of 7 days or more that breaks by one day can be saved by logging the next day, once every 30 days.",
    planNote: "Every plan.",
  },
  missions: {
    title: "Missions",
    feature: null,
    what: "Small habits with a target, like setting a stop loss on 10 trades.",
    youDo: "Check my trades picks the habits your last 30 days need most, or choose from Browse. Run up to 3 at a time; your normal journaling moves them.",
    when: "Trade missions update when you save a trade. Day missions are checked the evening after each day.",
    planNote: "Every plan gets picks from its own trades. Free and Starter have the basic missions, Pro and Elite have all of them, and Elite can also write its own.",
  },
  reflection: {
    title: "Reflection",
    feature: null,
    what: "A short end-of-day check-in: did you follow your plan, how did you feel, would you take the day again.",
    youDo: "Answer a few questions in the evening, or mark that you sat out.",
    when: "One per day, and you can change it the same day. It counts for your journal streak and your Mind Score.",
    planNote: "Every plan. Pro and Elite get a deeper AI note on each reflection.",
  },
  analytics: {
    title: "Analytics",
    feature: null,
    what: "Your numbers: P&L, win rate, a calendar, your equity curve, and what emotions cost you.",
    youDo: "Nothing extra. Tag emotions and mistakes honestly; it makes these numbers sharper.",
    when: "Updates every time you save a trade, separately for each market.",
    planNote: "Every plan. Pro adds the full emotion cost and P&L without mistakes.",
  },
  weeklyReport: {
    title: "Weekly report",
    feature: null,
    what: "An AI review of your last 7 days: what worked, what cost you, and a checklist for next week.",
    youDo: "Open Weekly reports and generate one for your market.",
    when: "Free and Starter: one new report a week. Pro and Elite: one a day.",
    planNote: "Every plan. Pro gets the full report; Elite adds a deeper week-on-week review.",
  },
  coach: {
    title: "Coach",
    feature: null,
    what: "Chat with an AI coach that has read your trades, reflections and weekly report.",
    youDo: "Ask a question, or tap one of the suggestions.",
    when: "Your plan sets how many questions you can ask: per week on Free, per day on paid plans. The counter at the top shows what's left. Coach never gives buy or sell calls.",
    planNote: "Every plan, with more questions on higher plans.",
  },
  reportCard: {
    title: "Report Card",
    feature: "monthlyReportCard",
    what: "A one-page image of your month in one market, ready to keep or share.",
    youDo: "Pick a month and download or share it.",
    when: "Ready for any month with trades. It is built from that month's trades in the market you have open.",
  },
});

// Pages each guide explains, for Help's "About this page" suggestion.
// Longest match wins; Home is left out on purpose (it shows many features).
export const GUIDE_PATHS = Object.freeze({
  logTrade: ["/upload-trade", "/add-trade", "/indian-market/upload-trade", "/indian-market/add-trade"],
  setups: ["/setups", "/indian-market/setups"],
  streaks: ["/streaks"],
  missions: ["/missions"],
  reflection: ["/reflection"],
  analytics: ["/analytics", "/indian-market/analytics"],
  weeklyReport: ["/weekly-reports"],
  coach: ["/coach"],
  reportCard: ["/report-card"],
  tradingDna: ["/trading-dna"],
  leakScan: ["/leak-scan"],
  coachLetter: ["/coach-letter"],
  monthlyReview: ["/monthly-review"],
  mentorShare: ["/mentor-share"],
});

/** The guide id for a page, or null. Ignores query, hash and a trailing slash. */
export function guideForPath(pathname) {
  if (typeof pathname !== "string" || !pathname) return null;
  const clean = pathname.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  let best = null;
  let bestLen = 0;
  for (const [id, paths] of Object.entries(GUIDE_PATHS)) {
    for (const p of paths) {
      if ((clean === p || clean.startsWith(p + "/")) && p.length > bestLen) { best = id; bestLen = p.length; }
    }
  }
  return best;
}

/** Help article slug for a guide: "How Trading DNA works" -> how-trading-dna-works. */
export function guideSlug(id) {
  const g = FEATURE_GUIDES[id];
  if (!g) return null;
  const kebab = g.title.toLowerCase().replace(/p&l/g, "pnl").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return "how-" + kebab + "-works";
}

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
