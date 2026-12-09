import {
  Bell, BookOpen, CheckSquare, HelpCircle, Home, MessageCircle, Settings, Sparkles, Target, UserRound,
} from "lucide-react";
import { MARKETS } from "@/context/MarketContext";
import { INSIGHTS_PAGES, YOU_PAGES, isItemActive, isNavActive } from "./navMatch.mjs";

export { isItemActive, isNavActive };

// Single source of truth for app navigation. Used by the desktop sidebar,
// the phone bottom tabs and the avatar drawer — so every surface shows the
// same destinations with the same names.
//
//   primaryNav   the four places: Home · Journal · Insights · You
//                (phone tabs: Home · Journal · [+] · Insights · You)
//   toolsNav     Checklist, Setups, Coach (sidebar / drawer group; on phones
//                they live on the You page)
//   secondaryNav Notifications, Settings, Help
//
// `hint` is the one-line "what is this page for" shown as a tooltip.
// `match` lists the other pages an item stays highlighted on (a report page
// lights up Insights; Mind Score lights up You).

export function marketRoutes(market) {
  const indian = market === MARKETS.INDIAN_MARKET;
  return {
    home: indian ? "/indian-market/dashboard" : "/dashboard",
    journal: indian ? "/indian-market/trades" : "/trades",
    addTrade: indian ? "/indian-market/add-trade" : "/add-trade",
    uploadTrade: indian ? "/indian-market/upload-trade" : "/upload-trade",
    checklist: "/checklist",
    setups: indian ? "/indian-market/setups" : "/setups",
    analytics: indian ? "/indian-market/analytics" : "/analytics",
    insights: indian ? "/indian-market/intelligence" : "/intelligence",
    // The Reports hub lives on Insights.
    reportsHub: `${indian ? "/indian-market/intelligence" : "/intelligence"}#reports`,
    coach: "/coach",
    // The Weekly report itself (Home's "This week's review" links here).
    reports: `/weekly-reports?market=${indian ? "Indian_Market" : "Forex"}`,
    missions: "/missions",
    you: "/you",
    progress: "/progress",
    streaks: "/streaks",
    reflection: "/reflection",
    settings: "/settings",
    notifications: "/notifications",
    help: "/support",
  };
}

export function primaryNav(market) {
  const r = marketRoutes(market);
  return [
    { key: "home", href: r.home, label: "Home", Icon: Home, hint: "Today's next step and how you're doing" },
    { key: "journal", href: r.journal, label: "Journal", Icon: BookOpen, hint: "Every trade you've logged" },
    { key: "insights", href: r.insights, label: "My edge", Icon: Sparkles, hint: "What makes you money, and what costs you", match: INSIGHTS_PAGES },
    { key: "you", href: r.you, label: "You", Icon: UserRound, hint: "Mind Score, streaks, reflections, missions", match: YOU_PAGES },
  ];
}

export function toolsNav(market) {
  const r = marketRoutes(market);
  return [
    { key: "checklist", href: r.checklist, label: "Checklist", Icon: CheckSquare, hint: "Check your rules before you take a trade" },
    { key: "setups", href: r.setups, label: "Setups", Icon: Target, hint: "The strategies you trade, written as rules" },
    { key: "coach", href: r.coach, label: "Coach", Icon: MessageCircle, hint: "Ask the AI coach about your trading" },
  ];
}

export function secondaryNav(market) {
  const r = marketRoutes(market);
  return [
    { key: "notifications", href: r.notifications, label: "Notifications", Icon: Bell, hint: "Your alerts and reminders" },
    { key: "settings", href: r.settings, label: "Settings", Icon: Settings, hint: "Account, plan and preferences" },
    { key: "help", href: r.help, label: "Help", Icon: HelpCircle, hint: "Guides and support" },
  ];
}

// Screens with no app chrome: auth, onboarding, legal, admin, public share.
export const CHROMELESS_PREFIXES = [
  "/login", "/register", "/forgot-password", "/reset-password", "/verify-otp",
  "/accept-terms", "/onboarding", "/admin", "/terms", "/privacy-policy",
  "/delete-account", "/r", "/trading-dna/share", "/mentor",
];

export function isChromeless(pathname) {
  if (!pathname || pathname === "/") return true;
  return CHROMELESS_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
