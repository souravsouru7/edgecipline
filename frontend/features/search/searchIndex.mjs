// In-app search: the pages and features a trader can jump to. Pure (no React,
// no icons) so `node --test` can load it. Titles use the product's exact
// names (CLAUDE.md "Names"); keywords are the words traders actually type.
//
// `path` is a string for pages that are the same in both markets, or
// { Forex, Indian_Market } for market pages. `markets` limits an entry to one
// market. `feature`/`level` say which plan unlocks it (featureAccess); the
// page itself shows the lock, search only shows the badge.

import { featureAccess } from "../premium/utils/entitlement.mjs";

export const MAX_QUERY = 64;
const MAX_RESULTS = 6;

const both = (forex, indian) => ({ Forex: forex, Indian_Market: indian });

export const SEARCH_PAGES = Object.freeze([
  { id: "home", title: "Home", description: "Today's plan, streak and your coach's next step.", keywords: ["dashboard", "today", "start"], path: both("/dashboard", "/indian-market/dashboard") },
  { id: "journal", title: "Journal", description: "Every trade you've logged.", keywords: ["trades", "history", "log book", "diary"], path: both("/trades", "/indian-market/trades") },
  { id: "log", title: "Log a trade", description: "Type in a new trade.", keywords: ["save trade", "add trade", "new trade", "enter trade", "manual"], path: both("/add-trade", "/indian-market/add-trade") },
  { id: "upload", title: "Upload a screenshot", description: "Snap your broker screen and AI fills in the trade.", keywords: ["screenshot", "photo", "image", "ocr", "auto fill", "mt5", "mt4", "zerodha", "import"], path: both("/upload-trade", "/indian-market/upload-trade") },
  { id: "my-edge", title: "My edge", description: "What makes you money, and what costs you.", keywords: ["insights", "intelligence", "strengths"], path: both("/intelligence", "/indian-market/intelligence") },
  { id: "reports", title: "Reports", description: "Every report, one tap away.", keywords: ["report hub", "all reports"], path: both("/intelligence#reports", "/indian-market/intelligence#reports") },
  { id: "analytics", title: "Analytics", description: "Win rate, P&L, calendar, equity curve, drawdown and R:R.", keywords: ["stats", "numbers", "win rate", "pnl", "profit", "equity curve", "drawdown", "calendar", "risk reward", "rr", "performance"], path: both("/analytics", "/indian-market/analytics") },
  { id: "psychology-cost", title: "Psychology cost", description: "What emotions and mistakes cost you in money.", keywords: ["leaks", "emotions", "mistakes", "fomo", "fear", "greed", "cost"], path: both("/analytics/psychology-cost", "/indian-market/intelligence/psychology-cost") },
  { id: "patterns", title: "Pattern detection", description: "Conditions where you trade at your best.", keywords: ["patterns", "best setups", "edge"], path: both("/analytics/patterns", "/indian-market/intelligence/patterns") },
  { id: "risk-patterns", title: "Risk patterns", description: "Repeated losses and risky combinations.", keywords: ["losing streak", "loss streak", "danger", "risky"], path: both("/analytics/patterns", "/indian-market/intelligence/risk-patterns") },
  { id: "self-awareness", title: "Self-awareness", description: "How well you grade your own trades.", keywords: ["self review", "trade quality", "grading", "calibration"], path: both("/analytics/self-awareness", "/indian-market/intelligence/self-awareness") },
  { id: "discipline", title: "Discipline", description: "Which rules you keep, which you break, and what that costs.", keywords: ["rules", "follow plan", "broken rules", "compliance", "revenge"], path: both("/discipline", "/indian-market/discipline") },
  { id: "setups", title: "Setups", description: "Your setups and their rules.", keywords: ["setup", "strategy", "strategies", "playbook", "rules"], path: both("/setups", "/indian-market/setups") },
  { id: "rule-results", title: "Rule-by-rule results", description: "What each setup rule earns you when you follow it.", keywords: ["rule stats", "rule results", "followed vs skipped"], path: both("/setups", "/indian-market/setups"), feature: "setupRuleStats", level: true },
  { id: "checklist", title: "Pre-trade checklist", description: "Check your rules before the next trade.", keywords: ["checklist", "before trade", "pre trade"], path: "/checklist" },
  { id: "psychology-guide", title: "Psychology guide", description: "Calm-down steps for fear, greed and tilt.", keywords: ["psychology", "calm", "tilt", "fear", "greed"], path: "/checklist/psychology" },
  { id: "coach", title: "Coach", description: "Ask your AI coach about your own trades.", keywords: ["ai coach", "ask", "chat", "help me", "advice"], path: "/coach" },
  { id: "weekly-report", title: "Weekly report", description: "Your week as a coach would see it.", keywords: ["week", "weekly", "review", "ai report"], path: both("/weekly-reports?market=Forex", "/weekly-reports?market=Indian_Market") },
  { id: "monthly-review", title: "Monthly review", description: "Performance, psychology, execution and next steps for the month.", keywords: ["month", "monthly"], path: "/monthly-review", feature: "monthlyReview", level: true },
  { id: "report-card", title: "Report Card", description: "Your month on one shareable card.", keywords: ["share", "instagram", "card", "month"], path: "/report-card", feature: "monthlyReportCard", level: true },
  { id: "coach-letter", title: "Coach Letter", description: "A personal letter on your month.", keywords: ["letter", "monthly letter"], path: "/coach-letter", feature: "coachLetter", level: true },
  { id: "execution-report", title: "Execution report", description: "How well you plan and execute your trades.", keywords: ["execution", "entries", "exits", "stop loss", "take profit", "slippage"], path: "/execution-report" },
  { id: "trading-dna", title: "Trading DNA", description: "Your trading identity: when, what and how you trade best.", keywords: ["dna", "identity", "fingerprint", "strengths", "weaknesses"], path: "/trading-dna" },
  { id: "leak-scan", title: "Leak Scan", description: "Upload last month's P&L and see what leaked.", keywords: ["leak", "leaks", "loss", "losses", "scan", "pnl statement"], path: "/leak-scan" },
  { id: "mentor-share", title: "Mentor Share", description: "A read-only link to your journal and reports.", keywords: ["mentor", "share link", "teacher", "coach link"], path: "/mentor-share", feature: "mentorShare", level: true },
  { id: "timeline", title: "Psychology timeline", description: "Mood, discipline and P&L over time.", keywords: ["timeline", "mood", "progress over time"], path: "/psychology-timeline" },
  { id: "tilt-guard", title: "Tilt Guard", description: "After 2 losses in a row, see what your next trade usually does.", keywords: ["tilt", "revenge", "revenge trading", "loss streak", "after loss"], path: both("/discipline", "/indian-market/discipline"), feature: "tiltGuard", level: true },
  { id: "loss-debrief", title: "Loss Debrief", description: "Two lines after every loss: why it happened, what to do next.", keywords: ["loss", "losing trade", "debrief", "why i lost"], path: both("/trades", "/indian-market/trades"), feature: "lossDebrief", level: true },
  { id: "premarket", title: "Pre-market plan", description: "Today's danger hours and rules from your own losses.", keywords: ["premarket", "pre market", "morning plan", "danger hours"], path: both("/dashboard", "/indian-market/dashboard"), feature: "premarketPlan", level: true },
  { id: "without-mistakes", title: "P&L without mistakes", description: "What you'd make without revenge, FOMO and broken rules.", keywords: ["without mistakes", "potential", "what if"], path: both("/analytics/psychology-cost", "/indian-market/analytics"), feature: "pnlWithoutMistakes", level: true },
  { id: "morning-mentor", title: "Morning Mentor", description: "A short message each morning before you trade.", keywords: ["mentor", "morning", "daily message", "nudge"], path: "/settings/notifications" },
  { id: "missions", title: "Missions", description: "Small habits to build, one week at a time.", keywords: ["mission", "goals", "challenge", "habits"], path: "/missions" },
  { id: "discipline-programme", title: "30-Day Discipline Programme", description: "Four guided weeks and a badge.", keywords: ["30 day", "programme", "program", "course"], path: "/missions", feature: "disciplineProgramme", level: true },
  { id: "mind-score", title: "Mind Score", description: "Your trading mindset score and how it moves.", keywords: ["mind", "score", "progress"], path: "/progress" },
  { id: "streaks", title: "Streaks", description: "Days in a row you journaled and followed your plan.", keywords: ["streak", "days in a row"], path: "/streaks" },
  { id: "reflection", title: "Reflection", description: "Your end-of-day check-in.", keywords: ["reflect", "daily review", "end of day", "mood"], path: "/reflection" },
  { id: "you", title: "You", description: "Your profile, progress and plan.", keywords: ["profile", "account", "me"], path: "/you" },
  { id: "notifications", title: "Notifications", description: "Alerts and messages from Edgecipline.", keywords: ["alerts", "bell", "messages"], path: "/notifications" },
  { id: "settings", title: "Settings", description: "Account, appearance, data and preferences.", keywords: ["preferences", "account", "dark mode", "light mode", "theme", "appearance", "currency", "timezone"], path: "/settings" },
  { id: "notification-settings", title: "Notification settings", description: "Choose which reminders you get.", keywords: ["reminders", "push", "turn off notifications"], path: "/settings/notifications" },
  { id: "trading-limits", title: "Trading limits", description: "Daily loss limit and max trades a day.", keywords: ["loss limit", "max loss", "daily limit", "risk limit", "max trades"], path: "/settings/trading-limits" },
  { id: "checklist-reminder", title: "Checklist reminder", description: "Get reminded to run your checklist.", keywords: ["reminder"], path: "/settings/checklist-reminder" },
  { id: "export", title: "Export your data", description: "Download your trades as CSV.", keywords: ["csv", "export", "download", "backup", "excel"], path: "/settings#your-data" },
  { id: "plans", title: "Plans", description: "Free, Starter, Pro and Elite.", keywords: ["pricing", "upgrade", "subscription", "subscribe", "billing", "cancel", "price", "plan"], path: "/pricing" },
  { id: "help", title: "Help", description: "Answers, guides and support tickets.", keywords: ["support", "faq", "contact", "ticket", "problem", "bug"], path: "/support" },
]);

// Shown before the trader types anything.
export const QUICK_LINK_IDS = Object.freeze(["journal", "weekly-report", "analytics", "trading-dna", "leak-scan"]);

/** Lowercase, no accents, symbols to spaces, single spaces, at most 64 chars. */
export function normalize(text) {
  return String(text ?? "")
    .slice(0, MAX_QUERY * 2)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .slice(0, MAX_QUERY)
    .trim();
}

function words(text) {
  return normalize(text).split(" ").filter(Boolean);
}

// At most one letter added, removed or changed ("anlytics", "jurnal").
function withinOneEdit(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i += 1; j += 1; continue; }
    edits += 1;
    if (edits > 1) return false;
    if (a.length > b.length) i += 1;
    else if (b.length > a.length) j += 1;
    else { i += 1; j += 1; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

function prepared(entry) {
  if (!entry._words) {
    Object.defineProperty(entry, "_words", {
      value: {
        titleText: normalize(entry.title),
        title: words(entry.title),
        keywords: entry.keywords.flatMap(words),
        keywordText: entry.keywords.map(normalize),
        description: words(entry.description),
      },
    });
  }
  return entry._words;
}

function tokenScore(token, w) {
  if (w.title.some((x) => x.startsWith(token))) return 60;
  if (w.keywords.some((x) => x.startsWith(token))) return 40;
  if (token.length >= 3 && w.description.some((x) => x.startsWith(token))) return 15;
  if (token.length >= 5) {
    const near = (x) => withinOneEdit(token, x) || (x.length > token.length && withinOneEdit(token, x.slice(0, token.length)));
    if (w.title.some(near)) return 30;
    if (w.keywords.some(near)) return 20;
  }
  return 0;
}

/** Score one entry for a normalised query; 0 = no match. Every word must match. */
export function scoreEntry(entry, query) {
  const tokens = query.split(" ").filter(Boolean);
  if (!tokens.length) return 0;
  const w = prepared(entry);
  let total = 0;
  for (const token of tokens) {
    const s = tokenScore(token, w);
    if (!s) return 0;
    total += s;
  }
  if (w.titleText === query) total += 100;
  else if (w.titleText.startsWith(query)) total += 50;
  if (w.keywordText.includes(query)) total += 30;
  return total;
}

export function pathFor(entry, market) {
  if (typeof entry.path === "string") return entry.path;
  return entry.path[market === "Indian_Market" ? "Indian_Market" : "Forex"];
}

function toResult(entry, market, entitlements) {
  let locked = false;
  let tierLabel = null;
  if (entry.feature && entitlements) {
    const access = featureAccess(entitlements, entry.feature, entry.level);
    locked = !access.allowed;
    tierLabel = locked ? access.requiredTierLabel : null;
  }
  return { id: entry.id, title: entry.title, description: entry.description, href: pathFor(entry, market), locked, tierLabel };
}

/**
 * Pages matching `query`, best first. Locks come from the server's
 * entitlements; without them (still loading) nothing is shown as locked.
 */
export function searchPages(query, { market = "Forex", entitlements = null, limit = MAX_RESULTS } = {}) {
  const q = normalize(query);
  if (!q) return [];
  return SEARCH_PAGES
    .map((entry, order) => ({ entry, order, score: scoreEntry(entry, q) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, limit)
    .map((r) => toResult(r.entry, market, entitlements));
}

export function quickLinks({ market = "Forex", entitlements = null } = {}) {
  return QUICK_LINK_IDS
    .map((id) => SEARCH_PAGES.find((e) => e.id === id))
    .filter(Boolean)
    .map((entry) => toResult(entry, market, entitlements));
}

/**
 * Splits `text` around the first match of `query` for highlighting:
 * [{ text, match }]. Plain strings only; the caller renders them as text,
 * so nothing typed can inject markup.
 */
export function highlightParts(text, query) {
  const source = String(text ?? "");
  const needle = String(query ?? "").trim().toLowerCase();
  if (!needle) return [{ text: source, match: false }];
  const at = source.toLowerCase().indexOf(needle);
  if (at === -1) return [{ text: source, match: false }];
  return [
    { text: source.slice(0, at), match: false },
    { text: source.slice(at, at + needle.length), match: true },
    { text: source.slice(at + needle.length), match: false },
  ].filter((part) => part.text);
}
