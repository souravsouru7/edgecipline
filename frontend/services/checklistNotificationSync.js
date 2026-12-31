"use client";

import { isNativeApp } from "@/utils/platform";
import { fetchSetups } from "@/services/setupApi";
import { getChecklistNotificationSettings } from "@/services/checklistNotificationApi";
import {
  cancelChecklistNotification,
  configureChecklistNotification,
  getChecklistNotificationState,
} from "@/plugins/ChecklistNotificationPlugin";
import { buildReminderConfig, findReminderSetup, planReminderSync } from "@/services/checklistReminder.mjs";

export { buildNotificationItems, MAX_NOTIFICATION_ITEMS, ruleItemId } from "@/services/checklistReminder.mjs";

// The native reminder (Android and iOS) keeps its own copy of the rules and the
// schedule on the phone, so it works offline. These functions keep that copy in
// step with the account.

const MARKETS = ["Forex", "Indian_Market"];

/**
 * Re-push the checklist notification after setups changed.
 *
 * No-ops on web and when no notification is enabled for this market.
 *
 * @param {{strategies: Array, market: string}} params - freshly saved strategies
 */
export async function refreshChecklistNotificationFromSetups({ strategies, market }) {
  try {
    // isNativeApp() is false during SSR, so this covers the server too.
    if (!isNativeApp()) return;

    const settings = await getChecklistNotificationSettings(market);
    if (!settings?.enabled) return;

    // The server clears the binding when the bound strategy is deleted. Leaving
    // the notification up would keep showing a checklist the user no longer has.
    const setup = findReminderSetup(settings, strategies);
    if (!setup) {
      await cancelChecklistNotification(market);
      return;
    }
    await configureChecklistNotification(buildReminderConfig(settings, setup, market));
  } catch {
    // A refresh failure must never block or fail the setup save itself.
  }
}

/**
 * Make this phone match the account: after a reinstall, on a second phone, when
 * a setup was edited on the web, or when someone else signs in. Runs on launch
 * and after login; never throws and never asks for permission.
 */
export async function syncChecklistRemindersWithAccount() {
  if (!isNativeApp()) return;
  await Promise.all(MARKETS.map(async (market) => {
    try {
      const [settings, native] = await Promise.all([
        getChecklistNotificationSettings(market),
        getChecklistNotificationState(market),
      ]);
      if (!settings?.enabled && !native?.enabled) return;

      const strategies = settings?.enabled ? await fetchSetups(market) : [];
      // An unreadable answer is not "no setups": don't cancel because of it.
      if (!Array.isArray(strategies)) return;

      const { type, config } = planReminderSync({ settings, native, strategies, market });
      if (type === "configure") await configureChecklistNotification(config);
      if (type === "cancel") await cancelChecklistNotification(market);
    } catch {
      // Offline or signed out: keep what the phone has and try next launch.
    }
  }));
}

/** Sign-out and account deletion: the next person must not see these rules. */
export async function removeChecklistRemindersFromPhone() {
  if (!isNativeApp()) return;
  await Promise.all(MARKETS.map((market) => cancelChecklistNotification(market).catch(() => {})));
}
