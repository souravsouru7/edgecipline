// The Reports hub: every report, one card each, in one place. Pure, tested.
// `feature` is the server entitlement key (backend/config/entitlements.js);
// null = included on every plan. Locks come from the server's matrix, never
// a copy here, so a plan change on the server shows up without a release.

import { featureAccess } from "../../premium/utils/entitlement.mjs";

export const REPORTS = Object.freeze([
  { key: "weekly", title: "Weekly report", line: "Your week as a coach would see it: mistakes, wins, next week's focus.", href: (m) => `/weekly-reports?market=${m}`, feature: null },
  { key: "monthly", title: "Monthly review", line: "The month in numbers: what changed and what to keep.", href: () => "/monthly-review", feature: "monthlyReview" },
  { key: "reportCard", title: "Report Card", line: "A one-page grade of your month to keep or share.", href: () => "/report-card", feature: "monthlyReportCard" },
  { key: "coachLetter", title: "Coach Letter", line: "A personal letter on your month from your AI coach.", href: () => "/coach-letter", feature: "coachLetter" },
  { key: "execution", title: "Execution report", line: "How closely your trades followed your rules.", href: () => "/execution-report", feature: null },
  { key: "dna", title: "Trading DNA", line: "Your trading identity: when, what and how you trade best.", href: () => "/trading-dna", feature: null },
  { key: "leakScan", title: "Leak Scan", line: "Upload a P&L statement and see what's quietly costing you.", href: () => "/leak-scan", feature: null, freeBadge: true },
  { key: "mentor", title: "Mentor Share", line: "A private link that lets a mentor see your journal.", href: () => "/mentor-share", feature: "mentorShare" },
]);

/**
 * Cards for this trader. A card is `locked` only when their plan doesn't
 * include it (paid). While entitlements are loading nothing shows as locked.
 */
export function reportCards(entitlements, market = "Forex") {
  return REPORTS.map((r) => {
    const access = r.feature && entitlements ? featureAccess(entitlements, r.feature) : { allowed: true };
    return {
      key: r.key,
      title: r.title,
      line: r.line,
      href: r.href(market),
      // "Free" means something only to a Free user; hidden while loading.
      badge: r.freeBadge && entitlements?.tier === "free" ? "Free" : null,
      locked: !access.allowed,
      tierLabel: access.allowed ? null : access.requiredTierLabel || null,
    };
  });
}
