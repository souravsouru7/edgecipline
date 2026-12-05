// What the free trade-limit dialog says. Pure, so it runs under `node --test`.

import { formatMoney } from "../../leak-scan/leakScanView.mjs";

/**
 * @param {object} p
 * @param {object|null} p.quota      { market, limit, remaining } from the 402
 * @param {number|null} p.requested  entries a multi-trade import asked for
 * @param {string} p.label           "Indian market" / "Forex"
 * @param {object|null} p.leak       GET /leak-scan data ({ scan, quota }), or null while loading / on error
 * @param {boolean} p.purchase       whether this build can sell a plan
 * @returns {{ title, body, scanLine: string|null, offerScan: boolean }}
 */
export function tradeLimitView({ quota = null, requested = null, label = "Forex", leak = null, purchase = false } = {}) {
  const limit = quota?.limit ?? 2;
  const remaining = quota?.remaining ?? 0;
  const overAsk = Boolean(requested && remaining > 0 && requested > remaining);

  const title = overAsk
    ? `That import needs ${requested} entries`
    : `You've used your ${limit} free ${label} trades`;
  const body = overAsk
    ? `Only ${remaining} free ${label} ${remaining === 1 ? "entry" : "entries"} remain, so none of them were saved. Nothing is half-imported.`
    : "Your trades, streak and Mind Score are saved and stay yours.";

  // Their own number, only from a real scan in this market. Never a
  // placeholder: no scan, still loading or an error shows nothing.
  const scan = leak?.scan || null;
  const market = quota?.market || null;
  const sameMarket = Boolean(scan && market && scan.marketType === market);
  const cost = Number(scan?.totalCost);
  const scanLine = purchase && sameMarket && cost > 0
    ? `Your Leak Scan found ${formatMoney(cost, scan.currency)} in leaks. Pro shows each one and helps you stop them.`
    : null;

  // Point to the free scan when they have none here and one is left.
  const offerScan = Boolean(leak && !sameMarket && (leak.quota?.remaining ?? 0) > 0);

  return { title, body, scanLine, offerScan };
}
