package com.edgecipline;

import android.content.Context;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

/**
 * Backup for the alarm: shows the daily reminder if the alarm didn't, and
 * schedules the next one. All the logic is in ChecklistScheduler.runDue().
 */
public class ChecklistNotificationWorker extends Worker {

    private static final String TAG = "ChecklistWorker";

    public ChecklistNotificationWorker(@NonNull Context ctx, @NonNull WorkerParameters params) {
        super(ctx, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        try {
            ChecklistScheduler.runDue(getApplicationContext(), getInputData().getString("market"));
        } catch (Throwable t) {
            Log.e(TAG, "Reminder run failed", t);
        }
        // Always success: a failure result would end the chain of reminders.
        return Result.success();
    }
}
