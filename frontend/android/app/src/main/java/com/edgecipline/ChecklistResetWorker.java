package com.edgecipline;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

public class ChecklistResetWorker extends Worker {

    public static final String TAG = "checklist_reset";

    public ChecklistResetWorker(@NonNull Context ctx, @NonNull WorkerParameters params) {
        super(ctx, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context ctx = getApplicationContext();
        String market = ChecklistScheduler.normalizeMarket(getInputData().getString("market"));
        SharedPreferences prefs = ChecklistNotificationManager.getPrefs(ctx, market);

        if (!prefs.getBoolean(ChecklistNotificationManager.KEY_ENABLED, false)
                || !prefs.getBoolean(ChecklistNotificationManager.KEY_RESET_ON, true)) {
            return Result.success(); // turned off: end the chain
        }

        try {
            // Not a plain reset: the phone may run this hours late, after the
            // morning reminder already cleared the ticks and new ones were made.
            if (ChecklistNotificationManager.resetIfDue(ctx, market)) {
                // Only refresh a notification that is already on screen. Posting
                // here made the checklist pop up at midnight on weekends.
                ChecklistNotificationManager.refreshIfShowing(ctx, market);
                ChecklistNotificationPlugin.notifyCleared(ctx, market);
            }
        } catch (Throwable error) {
            Log.e(TAG, "Checklist reset failed", error);
        } finally {
            try {
                ChecklistScheduler.scheduleNextReset(ctx, prefs, market);
            } catch (Throwable error) {
                Log.e(TAG, "Failed to schedule next checklist reset", error);
            }
        }

        return Result.success();
    }
}
