// Pure rules for the checklist reminder, shared by the settings page, the
// checklist page and the sync with the phone. No imports, so node --test can
// run it (checklistReminder.test.mjs).

export const MAX_NOTIFICATION_ITEMS = 8;

// Rule subdocuments carry their own _id, which survives an edit now that saves
// update in place. Using it as the item id means a deleted rule takes its tick
// with it, instead of the tick sliding onto whatever rule moved into its slot.
export function ruleItemId(rule, index) {
  return String(rule?._id || rule?.id || index);
}

export function buildNotificationItems(rules = []) {
  return (rules || [])
    .filter((rule) => rule?.label && String(rule.label).trim())
    .slice(0, MAX_NOTIFICATION_ITEMS)
    .map((rule, index) => ({ id: ruleItemId(rule, index), label: rule.label }));
}

/** The setup a saved reminder belongs to, or null if it is gone. */
export function findReminderSetup(settings, strategies) {
  const list = Array.isArray(strategies) ? strategies : [];
  if (settings?.strategyId) {
    return list.find((s) => String(s?._id) === String(settings.strategyId)) || null;
  }
  // Older settings saved only the name. The server clears both on delete.
  if (!settings?.strategyName) return null;
  return list.find((s) => s?.name === settings.strategyName) || null;
}

/** What the phone should hold for these account settings. */
export function buildReminderConfig(settings, setup, market) {
  return {
    enabled: true,
    strategyId: String(setup._id),
    strategyName: setup.name || settings.strategyName || "",
    market,
    notificationTime: settings.notificationTime ?? "09:00",
    repeatMode: settings.repeatMode ?? "weekdays",
    customDays: settings.customDays ?? [1, 2, 3, 4, 5],
    persistent: settings.persistent ?? false,
    resetEnabled: settings.resetEnabled ?? true,
    resetTime: settings.resetTime ?? "00:00",
    items: buildNotificationItems(setup.rules),
  };
}

const COMPARED_FIELDS = [
  "strategyName", "notificationTime", "repeatMode", "persistent", "resetEnabled", "resetTime",
];
const itemsKey = (items) => JSON.stringify((items || []).map((i) => [String(i.id), i.label]));
const daysKey = (days) => [...(days || [])].sort((a, b) => a - b).join(",");

/**
 * Compares the account's reminder with the one on this phone. They drift apart
 * after a reinstall, on a second phone, or when a setup is edited on the web.
 *
 * @returns {{ type: "none" | "cancel" | "configure", config?: object }}
 */
export function planReminderSync({ settings, native, strategies, market }) {
  const setup = settings?.enabled ? findReminderSetup(settings, strategies) : null;
  if (!setup) return { type: native?.enabled ? "cancel" : "none" };

  const config = buildReminderConfig(settings, setup, market);
  const same = Boolean(native?.enabled)
    && COMPARED_FIELDS.every((field) => native[field] === config[field])
    && itemsKey(native.items) === itemsKey(config.items)
    // iPhone apps before 1.0.3 build 17 don't report their custom days.
    && (config.repeatMode !== "custom" || !native.customDays || daysKey(native.customDays) === daysKey(config.customDays));
  return same ? { type: "none" } : { type: "configure", config };
}

/** Why this reminder can't be switched on, or "" when it can. */
export function reminderProblem({ setup, repeatMode, customDays }) {
  if (!setup) return "Create a setup first. Its rules become your checklist.";
  if (!buildNotificationItems(setup.rules).length) {
    return "This setup has no rules yet. Add rules to it, or pick another setup.";
  }
  if (repeatMode === "custom" && !customDays?.length) return "Pick at least one day for the reminder.";
  return "";
}
