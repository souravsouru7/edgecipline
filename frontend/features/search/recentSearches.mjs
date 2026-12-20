// Recent searches, kept on this device only. Pure helpers plus a storage
// wrapper that never throws: private mode, blocked storage or a corrupt value
// simply means no recents.

export const RECENT_KEY = "ec.search.recent";
export const MAX_RECENT = 5;
const MAX_LEN = 64;

function clean(query) {
  return String(query ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_LEN);
}

/** Newest first, no repeats (case-insensitive), at most 5, at least 2 chars. */
export function addRecent(list, query) {
  const q = clean(query);
  const prior = Array.isArray(list) ? list.filter((x) => typeof x === "string") : [];
  if (q.length < 2) return prior.slice(0, MAX_RECENT);
  const rest = prior.filter((x) => x.toLowerCase() !== q.toLowerCase());
  return [q, ...rest].slice(0, MAX_RECENT);
}

export function parseRecent(raw) {
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value)
      ? value.filter((x) => typeof x === "string" && clean(x).length >= 2).map(clean).slice(0, MAX_RECENT)
      : [];
  } catch {
    return [];
  }
}

function storage() {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadRecent() {
  try {
    const raw = storage()?.getItem(RECENT_KEY);
    return raw ? parseRecent(raw) : [];
  } catch {
    return [];
  }
}

export function saveRecent(query) {
  const next = addRecent(loadRecent(), query);
  try {
    storage()?.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: recents are a convenience, carry on.
  }
  return next;
}

export function clearRecent() {
  try {
    storage()?.removeItem(RECENT_KEY);
  } catch {
    // ignore
  }
  return [];
}
