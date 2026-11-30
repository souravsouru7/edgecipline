// One-way bus for Tilt Guard (build-plan job 23): trade-save calls publish the
// server's `tiltGuard`, the app-wide TiltGuardHost (mounted in app/providers)
// shows it. Same pattern as upgradePromptBus.

const listeners = new Set();

export function publishTiltGuard(warning) {
  if (!warning || typeof warning !== "object" || !warning.title) return;
  for (const listener of listeners) {
    try {
      listener(warning);
    } catch {
      // A broken listener must never affect a save.
    }
  }
}

export function subscribeTiltGuard(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
