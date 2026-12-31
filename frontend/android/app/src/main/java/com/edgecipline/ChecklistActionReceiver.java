package com.edgecipline;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

import java.util.List;

/** Handles taps and swipes on the checklist notification. */
public class ChecklistActionReceiver extends BroadcastReceiver {

    public static final String ACTION_TOGGLE    = "com.edgecipline.CHECKLIST_TOGGLE";
    public static final String ACTION_RESET     = "com.edgecipline.CHECKLIST_RESET";
    public static final String ACTION_DISMISSED = "com.edgecipline.CHECKLIST_DISMISSED";
    public static final String EXTRA_ITEM_ID    = "item_id";
    public static final String EXTRA_MARKET     = "market";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String market = ChecklistScheduler.normalizeMarket(intent.getStringExtra(EXTRA_MARKET));

        switch (intent.getAction()) {
            case ACTION_TOGGLE: {
                String itemId = intent.getStringExtra(EXTRA_ITEM_ID);
                if (itemId == null) return;
                Boolean checked = ChecklistNotificationManager.toggleItem(context, itemId, market);
                // Redraw even when the rule is gone, to drop the stale row.
                ChecklistNotificationManager.showOrUpdate(context, market, false);
                if (checked != null) ChecklistNotificationPlugin.notifyToggled(itemId, checked);
                break;
            }
            case ACTION_RESET:
                ChecklistNotificationManager.resetItems(context, market);
                ChecklistNotificationManager.showOrUpdate(context, market, false);
                ChecklistNotificationPlugin.notifyCleared(context, market);
                break;
            case ACTION_DISMISSED:
                if (shouldKeep(context, market)) {
                    ChecklistNotificationManager.showOrUpdate(context, market, false);
                }
                break;
            default:
                break;
        }
    }

    /** "Keep until done" is on and there are rules left to tick. */
    private static boolean shouldKeep(Context context, String market) {
        SharedPreferences prefs = ChecklistNotificationManager.getPrefs(context, market);
        List<ChecklistNotificationManager.ChecklistItem> items =
                ChecklistNotificationManager.loadItems(context, market);
        return prefs.getBoolean(ChecklistNotificationManager.KEY_PERSISTENT, false)
                && ChecklistNotificationManager.countChecked(items) < items.size();
    }
}
