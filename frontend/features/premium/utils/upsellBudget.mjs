// Upsell budget (CLAUDE.md): at most ONE banner and ONE prompt per session.
// First come wins; the same banner/prompt may keep its slot across pages.
// Kept in sessionStorage (this tab's session); blocked storage = everything
// allowed once per page, which is the safe failure. Pure, tested.

const KEY = "ec:upsell:session";
export const SLOTS = Object.freeze(["banner", "prompt"]);

function store(storage) {
  if (storage) return storage;
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function read(s) {
  try {
    const v = JSON.parse(s.getItem(KEY) || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

/**
 * Claim `slot` for `id`. True when the slot was free or is already held by
 * this same id; false when another upsell used it this session.
 */
export function claimUpsellSlot(slot, id, { storage } = {}) {
  if (!SLOTS.includes(slot) || !id) return false;
  const s = store(storage);
  if (!s) return true;
  const held = read(s);
  if (held[slot] && held[slot] !== id) return false;
  if (!held[slot]) {
    try {
      s.setItem(KEY, JSON.stringify({ ...held, [slot]: id }));
    } catch {
      // storage full/blocked: allow, nothing to remember
    }
  }
  return true;
}

/** Who holds the slot this session (or null). */
export function upsellSlotHolder(slot, { storage } = {}) {
  const s = store(storage);
  return s ? read(s)[slot] || null : null;
}
