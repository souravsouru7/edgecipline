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
