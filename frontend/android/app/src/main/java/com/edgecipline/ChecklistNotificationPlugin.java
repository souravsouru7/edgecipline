package com.edgecipline;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.content.SharedPreferences;
import android.provider.Settings;
import android.util.Log;

import java.util.Map;

import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PermissionState;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

@CapacitorPlugin(
    name = "ChecklistNotification",
    permissions = {
        @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications")
    }
)
public class ChecklistNotificationPlugin extends Plugin {

    private static final String TAG = "ChecklistPlugin";
    private static ChecklistNotificationPlugin instance;

    @Override
    public void load() {
        instance = this;
        ChecklistNotificationManager.createChannel(getContext());
        migrateOldPrefs();
        // Shows a reminder the phone held back and restores alarms that some
        // phones drop when the app is swiped away. Off the UI thread: app start.
        final Context appContext = getContext().getApplicationContext();
        new Thread(() -> ChecklistScheduler.rescheduleAll(appContext)).start();
    }

    // Migrate single-market prefs (pre-multi-market build) to the Forex-specific prefs file.
    // Runs once; clears the old file afterward so it never runs again.
    private void migrateOldPrefs() {
        SharedPreferences oldPrefs = getContext()
                .getSharedPreferences("checklist_notification_prefs", Context.MODE_PRIVATE);
        // Nothing in old prefs → nothing to migrate
        if (!oldPrefs.contains(ChecklistNotificationManager.KEY_ENABLED)) return;

        SharedPreferences newPrefs = ChecklistNotificationManager.getPrefs(getContext(), "Forex");
        // Already migrated (new prefs already have data)
        if (newPrefs.contains(ChecklistNotificationManager.KEY_ENABLED)) {
            oldPrefs.edit().clear().apply();
            return;
        }

        SharedPreferences.Editor editor = newPrefs.edit();
        for (Map.Entry<String, ?> entry : oldPrefs.getAll().entrySet()) {
            Object v = entry.getValue();
            if (v instanceof Boolean) editor.putBoolean(entry.getKey(), (Boolean) v);
            else if (v instanceof String)  editor.putString(entry.getKey(), (String) v);
            else if (v instanceof Integer) editor.putInt(entry.getKey(), (Integer) v);
        }
        editor.commit();
        oldPrefs.edit().clear().apply();
        Log.d(TAG, "Migrated old checklist prefs → Forex prefs");
    }

    /** Tells an open checklist screen about a tick made in the notification. */
    static void notifyToggled(String itemId, boolean checked) {
        ChecklistNotificationPlugin plugin = instance;
        if (plugin == null) return; // the app isn't open
        try {
            JSObject data = new JSObject();
            data.put("itemId", itemId);
            data.put("checked", checked);
            plugin.notifyListeners("checklistItemToggled", data);
        } catch (Exception e) {
            Log.w(TAG, "Could not pass the tick to the app: " + e.getMessage());
        }
    }

    static void notifyCleared(Context ctx, String market) {
        for (ChecklistNotificationManager.ChecklistItem item : ChecklistNotificationManager.loadItems(ctx, market)) {
            notifyToggled(item.id, false);
        }
    }

    // ── configure ────────────────────────────────────────────────────────
    // showNow: true from "Save & show now". Without it (a setup was edited, or
    // the account's settings were restored on this phone) only a notification
    // already in the shade is refreshed.
    // Resolves { shown, reason }; reason is a ChecklistNotificationManager.ERROR_* code.
    @PluginMethod
    public void configure(PluginCall call) {
        try {
            String market = ChecklistScheduler.normalizeMarket(call.getString("market", "Forex"));
            boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
            boolean showNow = Boolean.TRUE.equals(call.getBoolean("showNow", false));
            String reason = null;

            synchronized (ChecklistNotificationManager.LOCK) {
                saveConfig(call, market, enabled);
                ChecklistScheduler.cancelAll(getContext(), market);

                if (!enabled) {
                    ChecklistNotificationManager.dismiss(getContext(), market);
                } else {
                    SharedPreferences prefs = getPrefs(market);
                    ChecklistNotificationManager.resetIfDue(getContext(), market);
                    ChecklistScheduler.scheduleNext(getContext(), prefs, market);
                    if (prefs.getBoolean(ChecklistNotificationManager.KEY_RESET_ON, true)) {
                        ChecklistScheduler.scheduleNextReset(getContext(), prefs, market);
                    }
                    if (showNow) {
                        reason = ChecklistNotificationManager.showOrUpdate(getContext(), market, true);
                        // Today's time may already have passed: this counts as it.
                        if (reason == null) ChecklistNotificationManager.markSlotShown(getContext(), market);
                    } else {
                        ChecklistNotificationManager.refreshIfShowing(getContext(), market);
                    }
                }
            }

            boolean shown = false;
            if (enabled && showNow && reason == null) {
                shown = ChecklistNotificationManager.waitUntilShowing(getContext(), market);
                if (!shown) reason = ChecklistNotificationManager.ERROR_FAILED;
            }
            Log.i(TAG, "configure market=" + market + " enabled=" + enabled + " showNow=" + showNow
                    + " shown=" + shown + " reason=" + reason);

            JSObject result = new JSObject();
            result.put("shown", shown);
            if (reason != null) result.put("reason", reason);
            call.resolve(result);
        } catch (Exception e) {
            Log.e(TAG, "configure() failed: " + e.getMessage(), e);
            call.reject("configure failed: " + e.getMessage());
        }
    }

    private void saveConfig(PluginCall call, String market, boolean enabled) throws JSONException {
        SharedPreferences.Editor editor = getPrefs(market).edit()
                .putBoolean(ChecklistNotificationManager.KEY_ENABLED, enabled)
                .putString(ChecklistNotificationManager.KEY_TIME, call.getString("notificationTime", "09:00"))
                .putString(ChecklistNotificationManager.KEY_REPEAT, call.getString("repeatMode", "weekdays"))
                .putBoolean(ChecklistNotificationManager.KEY_PERSISTENT,
                        Boolean.TRUE.equals(call.getBoolean("persistent", false)))
                .putBoolean(ChecklistNotificationManager.KEY_RESET_ON,
                        !Boolean.FALSE.equals(call.getBoolean("resetEnabled", true)))
                .putString(ChecklistNotificationManager.KEY_RESET_TIME, call.getString("resetTime", "00:00"))
                .putString(ChecklistNotificationManager.KEY_STRATEGY, call.getString("strategyName", ""))
                .putString(ChecklistNotificationManager.KEY_MARKET, market);

        JSArray customDays = call.getArray("customDays");
        if (customDays != null) {
            StringBuilder days = new StringBuilder();
            for (int i = 0; i < customDays.length(); i++) {
                if (i > 0) days.append(",");
                days.append(customDays.getInt(i));
            }
            editor.putString(ChecklistNotificationManager.KEY_CUSTOM_DAYS, days.toString());
        }

        // An empty list is stored too. Skipping it kept the previous setup's
        // rules on screen under the new setup's name.
        JSArray items = call.getArray("items");
        if (items != null) {
            editor.putString(ChecklistNotificationManager.KEY_ITEMS_JSON,
                    ChecklistNotificationManager.itemsToJson(
                            mergeItems(ChecklistNotificationManager.loadItems(getContext(), market), items)));
        }
        editor.commit();
    }

    // ── requestPermission ────────────────────────────────────────────────
    // Android 13+ needs a runtime POST_NOTIFICATIONS grant. This used to only
    // READ the current state and never ask, so a user who hadn't granted it via
    // the push prompt was told "permission denied" with no way to fix it here.
    @PluginMethod
    public void requestPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notificationPermissionCallback");
            return;
        }
        resolvePermission(call);
    }

    @PermissionCallback
    private void notificationPermissionCallback(PluginCall call) {
        resolvePermission(call);
    }

    private void resolvePermission(PluginCall call) {
        // areNotificationsEnabled also covers the app-level toggle in Settings.
        boolean granted = NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
        Log.d(TAG, "requestPermission → granted=" + granted);
        JSObject result = new JSObject();
        result.put("granted", granted);
        call.resolve(result);
    }

    // ── openSettings ─────────────────────────────────────────────────────
    // Android stops showing the permission dialog after two refusals, and a
    // blocked channel never had one, so the settings screen links here.
    @PluginMethod
    public void openSettings(PluginCall call) {
        try {
            String packageName = getContext().getPackageName();
            Intent intent;
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.fromParts("package", packageName, null));
            } else if (NotificationManagerCompat.from(getContext()).areNotificationsEnabled()
                    && ChecklistNotificationManager.isChannelBlocked(getContext())) {
                intent = new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                        .putExtra(Settings.EXTRA_CHANNEL_ID, ChecklistNotificationManager.getChannelId(getContext()));
            } else {
                intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, packageName);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open phone settings: " + e.getMessage());
        }
    }

    // ── syncItems ────────────────────────────────────────────────────────
    @PluginMethod
    public void syncItems(PluginCall call) {
        JSArray itemsArr = call.getArray("items");
        if (itemsArr == null) {
            call.reject("items is required");
            return;
        }
        String market = call.getString("market", "Forex");
        try {
            List<ChecklistNotificationManager.ChecklistItem> items = new ArrayList<>();
            for (int i = 0; i < itemsArr.length() && i < ChecklistNotificationManager.MAX_ITEMS; i++) {
                JSONObject o = itemsArr.getJSONObject(i);
                items.add(new ChecklistNotificationManager.ChecklistItem(
                        o.optString("id", String.valueOf(i)),
                        o.optString("label", ""),
                        o.optBoolean("checked", false)
                ));
            }
            synchronized (ChecklistNotificationManager.LOCK) {
                // Settle a due reset first, or it would later wipe these ticks.
                ChecklistNotificationManager.resetIfDue(getContext(), market);
                ChecklistNotificationManager.saveItems(getContext(), market, items);
                ChecklistNotificationManager.refreshIfShowing(getContext(), market);
            }
            call.resolve();
        } catch (JSONException e) {
            call.reject("Invalid items: " + e.getMessage());
        }
    }

    // ── cancel ───────────────────────────────────────────────────────────
    @PluginMethod
    public void cancel(PluginCall call) {
        String market = call.getString("market", "Forex");
        synchronized (ChecklistNotificationManager.LOCK) {
            getPrefs(market).edit()
                    .putBoolean(ChecklistNotificationManager.KEY_ENABLED, false)
                    .commit();
            ChecklistScheduler.cancelAll(getContext(), market);
            ChecklistNotificationManager.dismiss(getContext(), market);
        }
        call.resolve();
    }

    // ── getState ─────────────────────────────────────────────────────────
    @PluginMethod
    public void getState(PluginCall call) {
        String market = call.getString("market", "Forex");
        SharedPreferences prefs = getPrefs(market);
        ChecklistNotificationManager.resetIfDue(getContext(), market);
        List<ChecklistNotificationManager.ChecklistItem> items =
                ChecklistNotificationManager.loadItems(getContext(), market);

        com.getcapacitor.JSArray jsItems = new com.getcapacitor.JSArray();
        for (ChecklistNotificationManager.ChecklistItem item : items) {
            JSObject o = new JSObject();
            o.put("id", item.id);
            o.put("label", item.label);
            o.put("checked", item.checked);
            jsItems.put(o);
        }

        JSArray customDays = new JSArray();
        for (String day : prefs.getString(ChecklistNotificationManager.KEY_CUSTOM_DAYS, "1,2,3,4,5").split(",")) {
            try {
                customDays.put(Integer.parseInt(day.trim()));
            } catch (NumberFormatException ignored) {
                // An empty list splits into one empty string.
            }
        }

        JSObject result = new JSObject();
        result.put("customDays",       customDays);
        result.put("enabled",          prefs.getBoolean(ChecklistNotificationManager.KEY_ENABLED, false));
        result.put("notificationTime", prefs.getString(ChecklistNotificationManager.KEY_TIME, "09:00"));
        result.put("repeatMode",       prefs.getString(ChecklistNotificationManager.KEY_REPEAT, "weekdays"));
        result.put("persistent",       prefs.getBoolean(ChecklistNotificationManager.KEY_PERSISTENT, false));
        result.put("resetEnabled",     prefs.getBoolean(ChecklistNotificationManager.KEY_RESET_ON, true));
        result.put("resetTime",        prefs.getString(ChecklistNotificationManager.KEY_RESET_TIME, "00:00"));
        result.put("strategyName",     prefs.getString(ChecklistNotificationManager.KEY_STRATEGY, ""));
        result.put("items", jsItems);
        call.resolve(result);
    }

    // ── Helpers ──────────────────────────────────────────────────────────

    private SharedPreferences getPrefs(String market) {
        return ChecklistNotificationManager.getPrefs(getContext(), market);
    }

    private List<ChecklistNotificationManager.ChecklistItem> mergeItems(
            List<ChecklistNotificationManager.ChecklistItem> existing,
            JSArray incoming
    ) {
        List<ChecklistNotificationManager.ChecklistItem> result = new ArrayList<>();
        try {
            for (int i = 0; i < incoming.length() && i < ChecklistNotificationManager.MAX_ITEMS; i++) {
                JSONObject o = incoming.getJSONObject(i);
                String id    = o.optString("id", String.valueOf(i));
                String label = o.optString("label", "");
                boolean prevChecked = false;
                for (ChecklistNotificationManager.ChecklistItem ex : existing) {
                    if (ex.id.equals(id)) { prevChecked = ex.checked; break; }
                }
                result.add(new ChecklistNotificationManager.ChecklistItem(id, label, prevChecked));
            }
        } catch (JSONException ignored) {}
        return result;
    }
}
