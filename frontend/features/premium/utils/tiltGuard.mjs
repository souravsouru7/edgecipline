// Tilt Guard break timer (build-plan job 23). Pure, for `node --test`.

export const BREAK_MINUTES = 15;
export const BREAK_STORAGE_KEY = "ec.tiltGuard.breakUntil";

export function breakEndsAt(now = Date.now(), minutes = BREAK_MINUTES) {
  return now + minutes * 60 * 1000;
}

// "14:32" while the break runs, null when it's over or invalid.
export function breakLeftLabel(endsAt, now = Date.now()) {
  const left = Number(endsAt) - now;
  if (!Number.isFinite(left) || left <= 0) return null;
  const total = Math.ceil(left / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

// Extra line under the server text when the history is clear.
export function lostLine(warning) {
  if (!warning?.dataBacked || !(warning.samples > 0) || warning.lostCount == null) return null;
  return `Your next trade lost ${warning.lostCount} of the last ${warning.samples} times.`;
}
