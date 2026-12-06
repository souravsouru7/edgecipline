// One-way bus: trade-save calls publish the server's `upgradePrompt`, the
// app-wide UpgradePromptHost (mounted in app/providers) shows it. Keeps every
// save screen (Forex/Indian add-trade, screenshot upload) free of prompt code.

const listeners = new Set();

export function publishUpgradePrompt(prompt) {
  if (!prompt || typeof prompt !== "object" || !prompt.title) return;
  for (const listener of listeners) {
    try {
      listener(prompt);
    } catch {
      // A broken listener must never affect a save.
    }
  }
}

export function subscribeUpgradePrompt(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
