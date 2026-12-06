// Onboarding answers and the "Here's your first leak" screen. Pure, so it
// runs under `node --test`. Option ids must match the backend
// (onboardingService.EXPERIENCE_LEVELS / BIGGEST_PAINS).

import { formatMoney, leakCountLine } from "../../leak-scan/leakScanView.mjs";

export const EXPERIENCE_OPTIONS = Object.freeze([
  { id: "new", label: "Just starting" },
  { id: "under_1y", label: "Less than a year" },
  { id: "1_3y", label: "1–3 years" },
  { id: "over_3y", label: "More than 3 years" },
]);

export const PAIN_OPTIONS = Object.freeze([
  { id: "overtrading", label: "Overtrading", watch: "We'll flag days you take more trades than your plan allows." },
  { id: "revenge", label: "Revenge trades", watch: "We'll flag trades you take soon after a loss." },
  { id: "no_stop", label: "No stop loss", watch: "We'll flag trades without a stop loss and what they cost." },
  { id: "exit_early", label: "Exiting too early", watch: "We'll flag winners you closed before your target." },
]);

export function painOption(id) {
  return PAIN_OPTIONS.find((p) => p.id === id) || null;
}

/**
 * What the "first leak" step shows.
 *   scan: latest Leak Scan from GET /leak-scan (or null)
 *   pain: the biggestPain answer (or null)
 * Returns
 *   { kind: "scan", name, count, cost | null, locked, total }  — a real leak
 *   { kind: "clean", total }                                    — scan found none
 *   { kind: "pain", name, watch }                               — no scan, use their answer
 *   null                                                        — nothing honest to show
 */
export function firstLeakView(scan, pain) {
  if (scan && Array.isArray(scan.leaks)) {
    const top = scan.leaks.find((l) => l?.label);
    if (top && Number(scan.totalCost) > 0) {
      const cost = Number(top.cost);
      return {
        kind: "scan",
        name: String(top.label),
        count: leakCountLine(top),
        cost: !scan.detailsLocked && Number.isFinite(cost) && cost !== 0 ? formatMoney(cost, scan.currency) : null,
        locked: Boolean(scan.detailsLocked),
        total: formatMoney(scan.totalCost, scan.currency),
      };
    }
    if (!top && Number(scan.tradesRead) > 0) return { kind: "clean", total: null };
  }
  const option = painOption(pain);
  if (option) return { kind: "pain", name: option.label, watch: option.watch };
  return null;
}
