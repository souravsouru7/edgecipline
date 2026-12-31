package com.edgecipline;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/** Fires at the reminder time and shows the checklist straight away. */
public class ChecklistAlarmReceiver extends BroadcastReceiver {
    private static final String TAG = "ChecklistAlarmReceiver";

    @Override
    public void onReceive(Context context, Intent intent) {
        final Context appContext = context.getApplicationContext();
        final String market = intent == null ? null : intent.getStringExtra("market");
        final PendingResult asyncResult = goAsync();

        new Thread(() -> {
            try {
                ChecklistScheduler.runDue(appContext, market);
            } catch (Throwable t) {
                Log.e(TAG, "Checklist alarm failed", t);
            } finally {
                asyncResult.finish();
            }
        }).start();
    }
}
