// Which losing trade (if any) the "Logged" sheet should show a debrief for.
// Pure, for `node --test`. `saved` is the create response: one trade, or a
// batch `{ trades: [...] }` from a multi-trade screenshot.
//   null              — no losing trade (or nothing usable)
//   { trade }         — exactly one losing trade with an id
//   { many: n }       — several losing trades: point to their trade pages

import { isLosingTrade } from "./lossDebrief.mjs";

export function loggedLoser(saved) {
  if (!saved || typeof saved !== "object") return null;
  const list = Array.isArray(saved.trades) ? saved.trades : [saved];
  const losers = list.filter((t) => t && t._id && isLosingTrade(t.profit));
  if (losers.length === 0) return null;
  if (losers.length === 1) return { trade: losers[0] };
  return { many: losers.length };
}
