// One-time "New here? See how X works" hint: what this device remembers.
// Pure (storage is passed in), for `node --test`.
//
// Per feature: { done, visits }. Shown while not done and on fewer than
// HINT_MAX_VISITS visits; done after "See how…" or ✕. If storage can't be
// read or written, the hint is NOT shown (better silent than nagging on every
// visit because nothing can be remembered).

export const HINT_MAX_VISITS = 2;
export const hintKey = (id) => `ec-guide-hint:${id}`;

/** { done, visits }, or null when storage is unusable. A corrupt value reads as fresh. */
export function readHint(storage, id) {
  try {
    if (!storage) return null;
    const raw = storage.getItem(hintKey(id));
    if (raw == null) return { done: false, visits: 0 };
    let v;
    try { v = JSON.parse(raw); } catch { return { done: false, visits: 0 }; }
    return { done: Boolean(v?.done), visits: Math.max(0, Number(v?.visits) || 0) };
  } catch {
    return null;
  }
}

export function shouldShowHint(state) {
  return Boolean(state) && !state.done && state.visits < HINT_MAX_VISITS;
}

function write(storage, id, value) {
  try {
    storage.setItem(hintKey(id), JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** Count this visit. False if it couldn't be saved. */
export function recordVisit(storage, id) {
  const state = readHint(storage, id);
  if (!state) return false;
  return write(storage, id, { done: state.done, visits: state.visits + 1 });
}

/** Never show again (opened the guide or dismissed). */
export function markHintDone(storage, id) {
  const state = readHint(storage, id) || { visits: 0 };
  return write(storage, id, { done: true, visits: state.visits });
}
