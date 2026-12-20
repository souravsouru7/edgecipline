// What a tier plan card offers the viewer (badge, button, note). Pure and
// React-free so it runs under `node --test`. The rules mirror the server's
// assertRazorpayPurchaseAllowed (backend/services/paymentService.js):
//   - a live Play / App Store subscription → no web purchase (409
//     STORE_SUBSCRIPTION_ACTIVE), so say where to manage it instead;
//   - a lower tier while a higher web plan runs → not now (409
//     PLAN_DOWNGRADE_NOT_AVAILABLE), so say when it becomes possible;
//   - same tier → buying adds another month; higher tier → upgrade now.
// The server stays the authority; this only keeps the UI from offering a
// button that is certain to fail.
//
// `card` is one entry of paywall-context `plans` (backend/utils/tierCatalog):
//   { tier, tierLabel, label, current, isUpgrade, isDowngrade }
// `status` is from GET /trial/status:
//   { tierLabel, subscription: { provider, expiresAt } }

const STORE_NAMES = {
  google_play: "the Play Store",
  app_store: "the App Store",
};

export function formatPlanDate(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export function planCardAction(card, { status = null, platform = "web" } = {}) {
  if (!card) return { badge: null, label: "", disabled: true, note: null };
  const tierName = card.tierLabel || card.label || "this plan";
  const provider = status?.subscription?.provider || null;
  const badge = card.current ? "Current plan" : card.isUpgrade ? "Upgrade" : null;

  // On a phone the store paywall owns switching (Play and Apple both handle
  // up- and downgrades themselves), so the card just opens it.
  if (platform && platform !== "web") {
    return { badge, label: card.current ? "Manage plan" : `Choose ${tierName}`, disabled: false, note: null };
  }

  const store = STORE_NAMES[provider];
  if (store) {
    return {
      badge,
      label: card.current ? "Your plan" : `Choose ${tierName}`,
      disabled: true,
      note: `You pay through ${store}. Change or manage your plan there.`,
    };
  }

  if (card.current) {
    return { badge, label: "Add 1 more month", disabled: false, note: null };
  }

  if (card.isDowngrade) {
    const until = formatPlanDate(status?.subscription?.expiresAt);
    // The paid plan: during the 7-day Pro taste a Starter buyer is still on Starter.
    const currentName = status?.paidTierLabel || status?.tierLabel || "your current plan";
    return {
      badge,
      label: until ? `Available after ${until}` : "Available when your plan ends",
      disabled: true,
      note: until
        ? `You're on ${currentName} until ${until}. You can switch to ${tierName} when it ends.`
        : `You can switch to ${tierName} when your ${currentName} plan ends.`,
    };
  }

  if (card.isUpgrade && status?.tier && status.tier !== "free") {
    return {
      badge,
      label: `Upgrade to ${tierName}`,
      disabled: false,
      note: "Starts now. Your remaining days are converted to the new plan.",
    };
  }

  return { badge: null, label: `Choose ${tierName}`, disabled: false, note: null };
}
