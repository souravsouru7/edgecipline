// Which nav item is highlighted for a page. Pure (no React), unit-tested.

export const INSIGHTS_PAGES = [
  "/intelligence", "/indian-market/intelligence", "/analytics", "/indian-market/analytics",
  "/weekly-reports", "/monthly-review", "/report-card", "/coach-letter", "/execution-report",
  "/trading-dna", "/leak-scan", "/mentor-share", "/psychology-timeline", "/discipline", "/indian-market/discipline",
];
export const YOU_PAGES = ["/you", "/progress", "/streaks", "/reflection", "/missions"];

export function isNavActive(pathname, href) {
  const base = String(href || "").split(/[?#]/)[0];
  if (!pathname || !base) return false;
  return pathname === base || (base !== "/" && pathname.startsWith(`${base}/`));
}

/** Highlighted when on the item's own page or any page it `match`es. */
export function isItemActive(pathname, item) {
  if (!item?.href) return false;
  return isNavActive(pathname, item.href) || Boolean(item.match?.some((p) => isNavActive(pathname, p)));
}
