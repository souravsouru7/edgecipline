package com.edgecipline;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;

import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;

import java.util.Calendar;
import java.util.concurrent.TimeUnit;

public class ChecklistScheduler {
    private static final String TAG = "ChecklistScheduler";
    public static final String MARKET_FOREX = "Forex";
    public static final String MARKET_INDIAN = "Indian_Market";

    // ── Work name helpers ─────────────────────────────────────────────────

    public static String getNotificationWorkName(String market) {
        return MARKET_INDIAN.equals(normalizeMarket(market))
                ? "checklist_notification_indian"
                : "checklist_notification_forex";
    }

    public static String getResetWorkName(String market) {
        return MARKET_INDIAN.equals(normalizeMarket(market))
                ? "checklist_reset_indian"
                : "checklist_reset_forex";
    }

    public static String normalizeMarket(String market) {
        if (market == null) {
            Log.w(TAG, "Market missing; defaulting to Forex");
            return MARKET_FOREX;
        }

        if (MARKET_FOREX.equals(market) || MARKET_INDIAN.equals(market)) {
            return market;
        }

        Log.w(TAG, "Invalid market '" + market + "'; defaulting to Forex");
        return MARKET_FOREX;
    }

    // ── Schedule ──────────────────────────────────────────────────────────

    public static void scheduleNext(Context ctx, SharedPreferences prefs, String market) {
        market = normalizeMarket(market);
        if (prefs == null) {
            prefs = ChecklistNotificationManager.getPrefs(ctx, market);
        }

        String time = "09:00";
        try {
            time = prefs.getString(ChecklistNotificationManager.KEY_TIME, "09:00");
        } catch (Exception e) {
            Log.w(TAG, "Failed to read notification time; using default 09:00", e);
        }
        long delayMs = millisUntilNextTime(time);

        Data inputData = new Data.Builder()
                .putString("market", market)
                .build();

        OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(ChecklistNotificationWorker.class)
                .setInitialDelay(delayMs, TimeUnit.MILLISECONDS)
                .setInputData(inputData)
                .addTag(getNotificationWorkName(market))
                .build();

        WorkManager.getInstance(ctx).enqueueUniqueWork(
                getNotificationWorkName(market),
                ExistingWorkPolicy.REPLACE,
                req
        );

        scheduleAlarm(ctx, market, delayMs);
    }

    /** Backward-compat overload — defaults to Forex. */
    public static void scheduleNext(Context ctx, SharedPreferences prefs) {
        scheduleNext(ctx, prefs, MARKET_FOREX);
    }

    public static void scheduleNextReset(Context ctx, SharedPreferences prefs, String market) {
        market = normalizeMarket(market);
        if (prefs == null) {
            prefs = ChecklistNotificationManager.getPrefs(ctx, market);
        }

        String time = "00:00";
        try {
            time = prefs.getString(ChecklistNotificationManager.KEY_RESET_TIME, "00:00");
        } catch (Exception e) {
            Log.w(TAG, "Failed to read reset time; using default 00:00", e);
        }
        long delayMs = millisUntilNextTime(time);

        Data inputData = new Data.Builder()
                .putString("market", market)
                .build();

        OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(ChecklistResetWorker.class)
                .setInitialDelay(delayMs, TimeUnit.MILLISECONDS)
                .setInputData(inputData)
                .addTag(getResetWorkName(market))
                .build();

        WorkManager.getInstance(ctx).enqueueUniqueWork(
                getResetWorkName(market),
                ExistingWorkPolicy.REPLACE,
                req
        );
    }

    /** Backward-compat overload — defaults to Forex. */
    public static void scheduleNextReset(Context ctx, SharedPreferences prefs) {
        scheduleNextReset(ctx, prefs, MARKET_FOREX);
    }

    /** Cancel scheduled work for a specific market. */
    public static void cancelAll(Context ctx, String market) {
        market = normalizeMarket(market);
        WorkManager wm = WorkManager.getInstance(ctx);
        wm.cancelUniqueWork(getNotificationWorkName(market));
        wm.cancelUniqueWork(getResetWorkName(market));
        cancelAlarm(ctx, market);
    }

    /** Cancel scheduled work for all markets. */
    public static void cancelAll(Context ctx) {
        cancelAll(ctx, MARKET_FOREX);
        cancelAll(ctx, MARKET_INDIAN);
    }

    /**
     * Shows the reminder if one is due, then schedules the next one. The alarm,
     * the WorkManager backup, reboot and app open all come through here, and
     * the stored slot makes sure only the first of them shows it.
     */
    public static void runDue(Context ctx, String rawMarket) {
        String market = normalizeMarket(rawMarket);
        synchronized (ChecklistNotificationManager.LOCK) {
            SharedPreferences prefs = ChecklistNotificationManager.getPrefs(ctx, market);
            if (!prefs.getBoolean(ChecklistNotificationManager.KEY_ENABLED, false)) return;

            try {
                boolean reset = ChecklistNotificationManager.resetIfDue(ctx, market);
                Calendar slot = ChecklistTime.dueSlot(
                        Calendar.getInstance(),
                        prefs.getString(ChecklistNotificationManager.KEY_TIME, "09:00"),
                        prefs.getString(ChecklistNotificationManager.KEY_REPEAT, "weekdays"),
                        prefs.getString(ChecklistNotificationManager.KEY_CUSTOM_DAYS, "1,2,3,4,5"),
                        prefs.getString(ChecklistNotificationManager.KEY_LAST_SLOT, ""));
                if (slot != null) {
                    String error = ChecklistNotificationManager.showOrUpdate(ctx, market, true);
                    // Not marked as shown on failure, so opening the app after
                    // allowing notifications still brings it up.
                    if (error == null) ChecklistNotificationManager.markSlotShown(ctx, market);
                    Log.i(TAG, "Reminder due market=" + market + " error=" + error);
                } else if (reset) {
                    ChecklistNotificationManager.refreshIfShowing(ctx, market);
                }
            } catch (Throwable t) {
                Log.e(TAG, "Showing the reminder failed for " + market, t);
            } finally {
                // Whatever happened above, the next reminder must be scheduled.
                scheduleNext(ctx, prefs, market);
            }
        }
    }

    /**
     * Catch up and restore the schedule: after reboot, app update, a clock
     * change, and on every app open (some phones drop alarms when the app is
     * swiped away).
     */
    public static void rescheduleAll(Context ctx) {
        for (String market : new String[]{ MARKET_FOREX, MARKET_INDIAN }) {
            try {
                runDue(ctx, market);
                SharedPreferences prefs = ChecklistNotificationManager.getPrefs(ctx, market);
                if (prefs.getBoolean(ChecklistNotificationManager.KEY_ENABLED, false)
                        && prefs.getBoolean(ChecklistNotificationManager.KEY_RESET_ON, true)) {
                    scheduleNextReset(ctx, prefs, market);
                }
            } catch (Exception e) {
                Log.e(TAG, "Failed to reschedule checklist work for " + market, e);
            }
        }
    }

    /** Milliseconds until the clock next reads "HH:mm". */
    static long millisUntilNextTime(String hhMm) {
        Calendar now = Calendar.getInstance();
        return ChecklistTime.nextOccurrence(now, hhMm).getTimeInMillis() - now.getTimeInMillis();
    }

    private static int getAlarmRequestCode(String market) {
        return MARKET_INDIAN.equals(normalizeMarket(market)) ? 7302 : 7301;
    }

    /** @param prompt the second, 10-minute-window alarm; see scheduleAlarm() */
    private static PendingIntent getAlarmIntent(Context ctx, String market, boolean prompt) {
        Intent intent = new Intent(ctx, ChecklistAlarmReceiver.class);
        intent.setAction(getNotificationWorkName(market));
        intent.putExtra("market", market);
        return PendingIntent.getBroadcast(ctx, getAlarmRequestCode(market) + (prompt ? 10 : 0), intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void scheduleAlarm(Context ctx, String market, long delayMs) {
        try {
            AlarmManager alarmManager = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (alarmManager == null) {
                Log.w(TAG, "AlarmManager unavailable; WorkManager fallback remains scheduled");
                return;
            }

            PendingIntent pendingIntent = getAlarmIntent(ctx, market, false);
            long triggerAtMs = System.currentTimeMillis() + Math.max(0, delayMs);
            boolean exactAllowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.S
                    || alarmManager.canScheduleExactAlarms();
            if (exactAllowed) {
                alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent);
            } else {
                // Android 12+ without the exact-alarm permission (see the
                // manifest). Neither alarm below needs a permission. The first
                // wakes a sleeping phone but may be up to an hour late; the
                // second is within 10 minutes but only on a phone that is awake.
                // Whichever comes first shows the reminder (see runDue).
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent);
                alarmManager.setWindow(AlarmManager.RTC_WAKEUP, triggerAtMs,
                        TimeUnit.MINUTES.toMillis(10), getAlarmIntent(ctx, market, true));
            }
            Log.d(TAG, "Alarm scheduled for checklist reminder exact=" + exactAllowed);
        } catch (Exception e) {
            Log.e(TAG, "Failed to schedule alarm; WorkManager fallback remains scheduled", e);
        }
    }

    private static void cancelAlarm(Context ctx, String market) {
        try {
            AlarmManager alarmManager = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (alarmManager == null) return;

            alarmManager.cancel(getAlarmIntent(ctx, market, false));
            alarmManager.cancel(getAlarmIntent(ctx, market, true));
            Log.d(TAG, "Alarm cancelled for " + market);
        } catch (Exception e) {
            Log.e(TAG, "Failed to cancel alarm for " + market, e);
        }
    }
}
