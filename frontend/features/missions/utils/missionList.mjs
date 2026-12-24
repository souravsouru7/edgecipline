// The Missions page lists, in plain data. Pure, for `node --test`.
//
// `templates` is GET /missions/templates: every mission that is switched on,
// each with { locked, requiredTier } for this trader's plan. All counts come
// from that list, so the page can never promise a number it doesn't show.

import { TIER_LABELS } from "../../premium/utils/entitlement.mjs";

export const MAX_RUNNING = 3;

export const CATEGORIES = Object.freeze([
  { value: "all", label: "All" },
  { value: "risk_management", label: "Risk" },
  { value: "discipline", label: "Discipline" },
  { value: "psychology", label: "Psychology" },
  { value: "journal", label: "Journal" },
  { value: "strategy", label: "Strategy" },
]);

const label = (text, count) => (count > 0 ? `${text} (${count})` : text);

export const countLabel = label;

/** "8 of 21 missions are in your plan." or null while there is no list yet. */
export function planLine(templates, { ownMissions = false } = {}) {
  const total = templates?.length || 0;
  if (!total) return null;
  const open = templates.filter((t) => !t.locked).length;
  if (open < total) return `${open} of ${total} missions are in your plan.`;
  return `All ${total} missions are in your plan${ownMissions ? ", plus your own" : ""}.`;
}

/** Category buttons with counts. A category without missions is left out. */
export function categoryOptions(templates) {
  const list = templates || [];
  return CATEGORIES
    .map((c) => ({ ...c, count: c.value === "all" ? list.length : list.filter((t) => t.category === c.value).length }))
    .filter((c) => c.value === "all" || c.count > 0)
    .map((c) => ({ value: c.value, label: label(c.label, c.count) }));
}

/** Suggestions waiting to be started: this check's picks in order, then the rest. */
export function suggestions(missions) {
  const rank = (m) => m.pickRank ?? Number.MAX_SAFE_INTEGER;
  return (missions || []).filter((m) => m.status === "available").sort((a, b) => rank(a) - rank(b));
}

export const isPick = (m) => m.recommendedBy === "ai" && !m.isCustom;

/**
 * Browse, in order: picked for you, then missions you can start, then locked
 * ones grouped by the plan that opens them.
 * → [{ key, title, items: [{ template, reason }] }] without empty groups.
 */
export function browseSections(templates, picks = [], category = "all") {
  const reasons = new Map(picks.filter(isPick).map((m) => [String(m.templateId), m.recommendationReason || null]));
  const order = [...reasons.keys()];
  const list = (templates || []).filter((t) => category === "all" || t.category === category);
  const item = (t) => ({ template: t, reason: reasons.get(String(t._id)) || null });
  const picked = list.filter((t) => !t.locked && reasons.has(String(t._id)))
    .sort((a, b) => order.indexOf(String(a._id)) - order.indexOf(String(b._id)));
  const open = list.filter((t) => !t.locked && !reasons.has(String(t._id)));
  const locked = new Map();
  for (const t of list.filter((x) => x.locked)) locked.set(t.requiredTier, [...(locked.get(t.requiredTier) || []), t]);
  const sections = [
    { key: "picked", title: "Picked for you", items: picked.map(item) },
    { key: "open", title: picked.length || locked.size ? "In your plan" : null, items: open.map(item) },
    ...[...locked].map(([tier, items]) => ({ key: `locked-${tier}`, title: `More with ${TIER_LABELS[tier] || "a paid plan"}`, items: items.map(item) })),
  ];
  return sections.filter((s) => s.items.length > 0);
}

/** Elite: the coach line repeats the reason already shown on the card. */
export function coachText(mission) {
  const text = mission?.coachMessage || "";
  const reason = (mission?.recommendationReason || "").replace(/\.$/, "");
  return (reason && text.startsWith(reason) ? text.slice(reason.length).replace(/^\.\s*/, "") : text) || null;
}

/** Why a check found nothing to save. */
export function emptyCheckLine(result) {
  const n = result?.profile?.tradeCount ?? 0;
  if (result?.profile?.insufficient) {
    return `We need at least 3 trades from the last 30 days (you have ${n}). Until then, pick one yourself from Browse.`;
  }
  return "Nothing new to suggest right now. Pick one yourself from Browse.";
}
