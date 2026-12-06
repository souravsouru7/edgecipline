// Short-lived hand-offs into a trade form, kept in sessionStorage (this tab
// only, cleared after use or after 30 minutes):
//   - "draft":     a quick log the trader chose to finish in the full form
//   - "checklist": the rules they just ticked on the Checklist (added later)
// Guarded: blocked storage just means nothing is carried over.

const TTL_MS = 30 * 60 * 1000;
const key = (kind, market) => `ec:logHandoff:${kind}:${market === "Indian_Market" ? "Indian_Market" : "Forex"}`;

function store(storage) {
  if (storage) return storage;
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

export function putHandoff(kind, market, value, { storage, now = Date.now() } = {}) {
  const s = store(storage);
  if (!s) return;
  try {
    s.setItem(key(kind, market), JSON.stringify({ at: now, value }));
  } catch {
    // Nothing carried over; the form still works.
  }
}

/** Read without removing (React may render twice); call clearHandoff once used. */
export function peekHandoff(kind, market, { storage, now = Date.now() } = {}) {
  const s = store(storage);
  if (!s) return null;
  try {
    const raw = s.getItem(key(kind, market));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.at !== "number" || now - parsed.at > TTL_MS) {
      s.removeItem(key(kind, market));
      return null;
    }
    return parsed.value ?? null;
  } catch {
    return null;
  }
}

export function clearHandoff(kind, market, { storage } = {}) {
  const s = store(storage);
  if (!s) return;
  try {
    s.removeItem(key(kind, market));
  } catch {
    // ignore
  }
}

// ── Checklist → trade form ──────────────────────────────────────────────
// The Checklist stores { setupName, rules: [{ label, followed }], score,
// setupSimilarity } when the trader taps "Take trade" / "Log anyway", so
// the rules they just ticked aren't ticked twice.

export const CHECKLIST_A_PLUS = 80;

/** Checklist hand-off → what a trade form should start with (or null). */
export function fromChecklist(handoff) {
  if (!handoff || !Array.isArray(handoff.rules)) return null;
  const rules = handoff.rules
    .map((r, i) => ({ id: i + 1, label: String(r?.label || "").trim(), followed: Boolean(r?.followed) }))
    .filter((r) => r.label);
  if (!rules.length && !handoff.setupName) return null;
  const followed = rules.filter((r) => r.followed).length;
  const score = Number.isFinite(handoff.score) ? handoff.score : rules.length ? Math.round((followed / rules.length) * 100) : null;
  return {
    strategy: String(handoff.setupName || "").trim(),
    setupRules: rules,
    // A preset only: the trader can still change it.
    followedPlan: score != null && score >= CHECKLIST_A_PLUS ? "yes" : "",
    note: rules.length ? `From your checklist: ${followed} of ${rules.length} rules ticked` : "From your checklist",
  };
}
