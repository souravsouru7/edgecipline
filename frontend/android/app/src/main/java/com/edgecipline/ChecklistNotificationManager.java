package com.edgecipline;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;
import android.widget.RemoteViews;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;

public class ChecklistNotificationManager {

    private static final String TAG = "ChecklistNotifMgr";

    public static final String KEY_ENABLED     = "enabled";
    public static final String KEY_TIME        = "notification_time";
    public static final String KEY_REPEAT      = "repeat_mode";
    public static final String KEY_CUSTOM_DAYS = "custom_days";
    public static final String KEY_PERSISTENT  = "persistent";
    public static final String KEY_RESET_ON    = "reset_enabled";
    public static final String KEY_RESET_TIME  = "reset_time";
    public static final String KEY_STRATEGY    = "strategy_name";
    public static final String KEY_ITEMS_JSON  = "items_json";
    public static final String KEY_MARKET      = "market";
    /** The last planned reminder that was shown (ChecklistTime.slotKey). */
    public static final String KEY_LAST_SLOT   = "last_slot";
    public static final String KEY_LAST_RESET  = "last_reset_ms";

    /** Why a notification did not appear. The settings screen turns these into words. */
    public static final String ERROR_BLOCKED         = "blocked";
    public static final String ERROR_CHANNEL_BLOCKED = "channel_blocked";
    public static final String ERROR_NO_RULES        = "no_rules";
    public static final String ERROR_FAILED          = "failed";

    /** Settings and ticks are changed from the app, alarms, workers and taps. */
    static final Object LOCK = new Object();

    // One SharedPreferences file per market
    private static final String PREFS_NAME_FOREX   = "checklist_notification_prefs_forex";
    private static final String PREFS_NAME_INDIAN  = "checklist_notification_prefs_indian";
    // Keep for backward-compat reads during migration only
    public  static final String PREFS_NAME         = PREFS_NAME_FOREX;

    // Notification IDs: one per market so both can coexist in the tray
    public static final int NOTIFICATION_ID_FOREX  = 7001;
    public static final int NOTIFICATION_ID_INDIAN = 7002;
    // Legacy alias
    public static final int NOTIFICATION_ID        = NOTIFICATION_ID_FOREX;

    public static final int MAX_ITEMS = 8;

    private static final String CHANNEL_ID_BASE = "edgecipline_checklist";
    static final String CHANNEL_ID_OLD  = "edgecipline_checklist";
    private static final String KEY_CHANNEL_VER = "channel_version";

    // ── Market helpers ────────────────────────────────────────────────────

    public static String getPrefsName(String market) {
        return "Indian_Market".equals(market) ? PREFS_NAME_INDIAN : PREFS_NAME_FOREX;
    }

    public static SharedPreferences getPrefs(Context ctx, String market) {
        return ctx.getSharedPreferences(getPrefsName(market), Context.MODE_PRIVATE);
    }

    /** Backward-compat overload — defaults to Forex. */
    public static SharedPreferences getPrefs(Context ctx) {
        return getPrefs(ctx, "Forex");
    }

    /**
     * True when this market's checklist notification is currently in the tray.
     * The midnight reset uses it to refresh ticks on a notification the user can
     * already see, without posting a new one (which used to ping at 00:00 every
     * day, Saturdays and Sundays included).
     */
    public static boolean isShowing(Context ctx, String market) {
        try {
            android.app.NotificationManager nm =
                (android.app.NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return false;
            int id = getNotificationId(market);
            for (android.service.notification.StatusBarNotification sbn : nm.getActiveNotifications()) {
                if (sbn.getId() == id) return true;
            }
        } catch (Throwable ignored) {
            // Treat as not showing: never post on uncertainty.
        }
        return false;
    }

    public static int getNotificationId(String market) {
        return "Indian_Market".equals(market) ? NOTIFICATION_ID_INDIAN : NOTIFICATION_ID_FOREX;
    }

    // ── Channel ──────────────────────────────────────────────────────────

    /** Returns the active channel ID, stored in the Forex SharedPreferences (channel is shared). */
    public static String getChannelId(Context ctx) {
        return CHANNEL_ID_BASE;
    }

    /** Creates the notification channel if needed and returns its ID. */
    public static String createChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return CHANNEL_ID_BASE;
        }
        NotificationManager nm = (NotificationManager)
                ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return getChannelId(ctx);

        // Clean up old-version channels. The canonical checklist channel ID is edgecipline_checklist.
        for (String old : new String[]{ CHANNEL_ID_BASE + "_v1", CHANNEL_ID_BASE + "_v2" }) {
            if (nm.getNotificationChannel(old) != null) {
                nm.deleteNotificationChannel(old);
                Log.d(TAG, "Deleted legacy channel: " + old);
            }
        }

        // Creating a channel that already exists only updates its name and
        // description; the user's own sound and importance choices are kept.
        String channelId = getChannelId(ctx);
        NotificationChannel ch = new NotificationChannel(
                channelId,
                "Pre-trade checklist",
                NotificationManager.IMPORTANCE_HIGH
        );
        ch.setDescription("Your setup's rules, ready to tick before you trade");
        ch.setShowBadge(true);
        ch.enableLights(true);
        ch.setLightColor(0xFF0D9E6E);
        ch.enableVibration(false);
        ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(ch);
        return channelId;
    }

    // ── SharedPreferences ─────────────────────────────────────────────────

    public static List<ChecklistItem> loadItems(Context ctx, String market) {
        String json = getPrefs(ctx, market).getString(KEY_ITEMS_JSON, "[]");
        return parseItems(json);
    }

    /** Backward-compat overload. */
    public static List<ChecklistItem> loadItems(Context ctx) {
        return loadItems(ctx, "Forex");
    }

    public static List<ChecklistItem> parseItems(String json) {
        List<ChecklistItem> list = new ArrayList<>();
        try {
            JSONArray arr = new JSONArray(json);
            for (int i = 0; i < arr.length() && i < MAX_ITEMS; i++) {
                JSONObject obj = arr.getJSONObject(i);
                list.add(new ChecklistItem(
                        obj.optString("id", String.valueOf(i)),
                        obj.optString("label", ""),
                        obj.optBoolean("checked", false)
                ));
            }
        } catch (JSONException e) {
            Log.e(TAG, "parseItems failed: " + e.getMessage());
        }
        return list;
    }

    public static String itemsToJson(List<ChecklistItem> items) {
        JSONArray arr = new JSONArray();
        for (ChecklistItem item : items) {
            JSONObject obj = new JSONObject();
            try {
                obj.put("id", item.id);
                obj.put("label", item.label);
                obj.put("checked", item.checked);
            } catch (JSONException ignored) {}
            arr.put(obj);
        }
        return arr.toString();
    }

    /**
     * Flips one rule, found by its id: the notification may have been drawn
     * before a setup edit moved the rules around. Returns the new state, or
     * null when the rule no longer exists.
     */
    public static Boolean toggleItem(Context ctx, String itemId, String market) {
        synchronized (LOCK) {
            Boolean next = null;
            for (ChecklistItem item : loadItems(ctx, market)) {
                if (item.id.equals(itemId)) next = !item.checked;
            }
            if (next == null) return null;

            // Yesterday's other ticks go first if the daily reset hasn't run yet.
            resetIfDue(ctx, market);
            List<ChecklistItem> items = new ArrayList<>();
            for (ChecklistItem item : loadItems(ctx, market)) {
                items.add(item.id.equals(itemId) ? new ChecklistItem(item.id, item.label, next) : item);
            }
            saveItems(ctx, market, items);
            return next;
        }
    }

    public static void saveItems(Context ctx, String market, List<ChecklistItem> items) {
        getPrefs(ctx, market).edit().putString(KEY_ITEMS_JSON, itemsToJson(items)).commit();
    }

    /**
     * Clears the ticks if the daily reset time has passed since the last reset.
     * Safe to call at any time and any number of times, so a reset the phone
     * delayed can neither leave old ticks behind nor wipe today's.
     */
    public static boolean resetIfDue(Context ctx, String market) {
        synchronized (LOCK) {
            SharedPreferences prefs = getPrefs(ctx, market);
            if (!prefs.getBoolean(KEY_RESET_ON, true)) return false;
            Calendar now = Calendar.getInstance();
            if (!ChecklistTime.resetDue(now, prefs.getString(KEY_RESET_TIME, "00:00"),
                    prefs.getLong(KEY_LAST_RESET, 0L))) {
                return false;
            }
            resetItems(ctx, market);
            return true;
        }
    }

    /** Records that the current reminder was shown, so no other trigger repeats it. */
    public static void markSlotShown(Context ctx, String market) {
        SharedPreferences prefs = getPrefs(ctx, market);
        Calendar slot = ChecklistTime.previousOccurrence(
                Calendar.getInstance(), prefs.getString(KEY_TIME, "09:00"));
        prefs.edit().putString(KEY_LAST_SLOT, ChecklistTime.slotKey(slot)).commit();
    }

    public static List<ChecklistItem> resetItems(Context ctx, String market) {
        List<ChecklistItem> items = loadItems(ctx, market);
        List<ChecklistItem> reset = new ArrayList<>();
        for (ChecklistItem item : items) {
            reset.add(new ChecklistItem(item.id, item.label, false));
        }
        getPrefs(ctx, market).edit()
                .putString(KEY_ITEMS_JSON, itemsToJson(reset))
                .putLong(KEY_LAST_RESET, System.currentTimeMillis())
                .commit();
        return reset;
    }

    /** Backward-compat overload. */
    public static List<ChecklistItem> resetItems(Context ctx) {
        return resetItems(ctx, "Forex");
    }

    // ── Notification builder ──────────────────────────────────────────────

    /**
     * Posts (or updates) the checklist notification for the given market.
     *
     * @param alert true for a reminder (makes a sound even if an older copy is
     *              still in the shade), false for a silent update such as a tick
     * @return null on success, otherwise one of the ERROR_* codes
     */
    public static String showOrUpdate(Context ctx, String market, boolean alert) {
        try {
            SharedPreferences prefs = getPrefs(ctx, market);
            if (!prefs.getBoolean(KEY_ENABLED, false)) return null;

            List<ChecklistItem> items = loadItems(ctx, market);
            if (items.isEmpty()) {
                dismiss(ctx, market);
                return ERROR_NO_RULES;
            }

            if (!NotificationManagerCompat.from(ctx).areNotificationsEnabled()) {
                Log.w(TAG, "Notifications disabled at app level");
                return ERROR_BLOCKED;
            }
            String channelId = createChannel(ctx);
            if (isChannelBlocked(ctx)) {
                Log.w(TAG, "Channel " + channelId + " is blocked");
                return ERROR_CHANNEL_BLOCKED;
            }

            String setupName = prefs.getString(KEY_STRATEGY, "");
            if (setupName == null || setupName.trim().isEmpty()) setupName = "Pre-trade checklist";

            int total = items.size();
            int checked = countChecked(items);
            boolean allDone = checked == total;
            boolean keep = prefs.getBoolean(KEY_PERSISTENT, false) && !allDone;
            String progress = allDone ? "All rules ticked" : checked + " of " + total + " rules ticked";
            int notifId = getNotificationId(market);

            Intent openIntent = new Intent(ctx, MainActivity.class);
            openIntent.setAction(Intent.ACTION_VIEW);
            openIntent.putExtra("screen", "checklist");
            openIntent.putExtra("market", market);
            openIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent openPi = PendingIntent.getActivity(
                    ctx, notifId + 100, openIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );

            NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, channelId)
                    .setSmallIcon(R.drawable.ic_stat_edgecipline)
                    .setColor(0xFF0D9E6E)
                    .setContentTitle(setupName)
                    .setContentText(progress)
                    .setStyle(new NotificationCompat.DecoratedCustomViewStyle())
                    .setCustomBigContentView(buildRulesView(ctx, market, setupName + " · " + progress, items))
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setCategory(NotificationCompat.CATEGORY_REMINDER)
                    .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                    .setContentIntent(openPi)
                    .setOnlyAlertOnce(!alert)
                    .setAutoCancel(false)
                    .setOngoing(keep);
            if (keep) {
                // Android 14+ lets the user swipe even an ongoing notification;
                // this is how "Keep until done" hears about it and puts it back.
                builder.setDeleteIntent(actionIntent(ctx, market, ChecklistActionReceiver.ACTION_DISMISSED, null, 99));
            }

            NotificationManagerCompat.from(ctx).notify(notifId, builder.build());
            return null;
        } catch (SecurityException e) {
            // Permission revoked after the check above.
            Log.e(TAG, "POST_NOTIFICATIONS denied: " + e.getMessage());
            return ERROR_BLOCKED;
        } catch (Exception e) {
            Log.e(TAG, "showOrUpdate failed: " + e.getMessage(), e);
            return ERROR_FAILED;
        }
    }

    /** Updates the notification silently, only if the user still has it in the shade. */
    public static void refreshIfShowing(Context ctx, String market) {
        if (isShowing(ctx, market)) showOrUpdate(ctx, market, false);
    }

    /**
     * True once the notification is really in the shade. Posting is
     * asynchronous, so a check straight after notify() can miss it.
     */
    public static boolean waitUntilShowing(Context ctx, String market) {
        for (int i = 0; i < 10; i++) {
            if (isShowing(ctx, market)) return true;
            try {
                Thread.sleep(100);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                break;
            }
        }
        return isShowing(ctx, market);
    }

    public static boolean isChannelBlocked(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        NotificationChannel ch = nm == null ? null : nm.getNotificationChannel(getChannelId(ctx));
        return ch != null && ch.getImportance() == NotificationManager.IMPORTANCE_NONE;
    }

    public static int countChecked(List<ChecklistItem> items) {
        int checked = 0;
        for (ChecklistItem item : items) if (item.checked) checked++;
        return checked;
    }

    /** The expanded view: one tappable row per rule. */
    private static RemoteViews buildRulesView(Context ctx, String market, String heading, List<ChecklistItem> items) {
        RemoteViews view = new RemoteViews(ctx.getPackageName(), R.layout.notification_checklist_expanded);
        view.setTextViewText(R.id.notif_heading, heading);
        view.removeAllViews(R.id.notif_items);
        // Android cuts an expanded notification off at about 250dp, so more
        // than five rules need the shorter rows to all fit.
        int rowLayout = items.size() > 5
                ? R.layout.notification_checklist_row_compact
                : R.layout.notification_checklist_row;
        for (int i = 0; i < items.size(); i++) {
            ChecklistItem item = items.get(i);
            RemoteViews row = new RemoteViews(ctx.getPackageName(), rowLayout);
            row.setTextViewText(R.id.notif_row_label, item.label);
            row.setImageViewResource(R.id.notif_row_icon,
                    item.checked ? R.drawable.ic_notif_checked : R.drawable.ic_notif_unchecked);
            row.setContentDescription(R.id.notif_row_icon, item.checked ? "Ticked" : "Not ticked");
            row.setOnClickPendingIntent(R.id.notif_row,
                    actionIntent(ctx, market, ChecklistActionReceiver.ACTION_TOGGLE, item.id, i));
            view.addView(R.id.notif_items, row);
        }
        return view;
    }

    private static PendingIntent actionIntent(Context ctx, String market, String action, String itemId, int slot) {
        Intent intent = new Intent(ctx, ChecklistActionReceiver.class);
        intent.setAction(action);
        intent.addFlags(Intent.FLAG_RECEIVER_FOREGROUND); // respond to a tap at once
        intent.putExtra(ChecklistActionReceiver.EXTRA_MARKET, market);
        if (itemId != null) intent.putExtra(ChecklistActionReceiver.EXTRA_ITEM_ID, itemId);
        // Extras don't make a PendingIntent unique; the request code has to.
        int requestCode = getNotificationId(market) * 100 + slot;
        return PendingIntent.getBroadcast(ctx, requestCode, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    public static void dismiss(Context ctx, String market) {
        NotificationManagerCompat.from(ctx).cancel(getNotificationId(market));
    }

    /** Backward-compat overload. */
    public static void dismiss(Context ctx) {
        dismiss(ctx, "Forex");
    }

    // ── DTO ──────────────────────────────────────────────────────────────

    public static class ChecklistItem {
        public final String  id;
        public final String  label;
        public final boolean checked;

        public ChecklistItem(String id, String label, boolean checked) {
            this.id      = id;
            this.label   = label;
            this.checked = checked;
        }
    }
}
