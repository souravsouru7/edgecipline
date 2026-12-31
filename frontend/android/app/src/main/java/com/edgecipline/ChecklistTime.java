package com.edgecipline;

import java.util.Calendar;
import java.util.Locale;
import java.util.concurrent.TimeUnit;

/**
 * Date rules for the checklist reminder. Plain Java with "now" passed in, so
 * the rules can be unit tested without a device.
 */
final class ChecklistTime {

    /** A reminder later than this is no longer useful, so it is skipped. */
    static final long LATE_LIMIT_MS = TimeUnit.HOURS.toMillis(4);

    private ChecklistTime() {}

    /** The latest time at or before now when the clock read "HH:mm". */
    static Calendar previousOccurrence(Calendar now, String hhMm) {
        Calendar at = todayAt(now, hhMm);
        if (at.after(now)) at.add(Calendar.DAY_OF_YEAR, -1);
        return at;
    }

    /** The first time after now when the clock reads "HH:mm". */
    static Calendar nextOccurrence(Calendar now, String hhMm) {
        Calendar at = todayAt(now, hhMm);
        if (!at.after(now)) at.add(Calendar.DAY_OF_YEAR, 1);
        return at;
    }

    /** Names one planned reminder, so two triggers never show it twice. */
    static String slotKey(Calendar slot) {
        return String.format(Locale.US, "%04d-%02d-%02d %02d:%02d",
                slot.get(Calendar.YEAR), slot.get(Calendar.MONTH) + 1, slot.get(Calendar.DAY_OF_MONTH),
                slot.get(Calendar.HOUR_OF_DAY), slot.get(Calendar.MINUTE));
    }

    /** Whether the repeat setting covers this day. Custom days: 1 = Monday … 7 = Sunday. */
    static boolean runsOn(Calendar day, String repeatMode, String customDays) {
        if ("daily".equals(repeatMode)) return true;

        int calendarDay = day.get(Calendar.DAY_OF_WEEK);
        int isoDay = calendarDay == Calendar.SUNDAY ? 7 : calendarDay - 1;
        if (!"custom".equals(repeatMode)) return isoDay <= 5; // weekdays, also when unset

        for (String value : (customDays == null ? "" : customDays).split(",")) {
            if (value.trim().equals(String.valueOf(isoDay))) return true;
        }
        return false;
    }

    /**
     * The reminder that should be showing by now but has not been shown, or
     * null. The slot's own day decides the repeat rule: a Friday 23:55 reminder
     * that arrives at 00:05 on Saturday is still Friday's.
     */
    static Calendar dueSlot(Calendar now, String hhMm, String repeatMode, String customDays, String lastSlot) {
        Calendar slot = previousOccurrence(now, hhMm);
        if (now.getTimeInMillis() - slot.getTimeInMillis() > LATE_LIMIT_MS) return null;
        if (!runsOn(slot, repeatMode, customDays)) return null;
        return slotKey(slot).equals(lastSlot) ? null : slot;
    }

    /** True once per reset period, however late the check happens. */
    static boolean resetDue(Calendar now, String resetTime, long lastResetMs) {
        return lastResetMs < previousOccurrence(now, resetTime).getTimeInMillis();
    }

    private static Calendar todayAt(Calendar now, String hhMm) {
        int hour = 9;
        int minute = 0;
        try {
            String[] parts = hhMm.split(":");
            int h = Integer.parseInt(parts[0]);
            int m = Integer.parseInt(parts[1]);
            if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
                hour = h;
                minute = m;
            }
        } catch (RuntimeException ignored) {
            // Unreadable time: fall back to 09:00.
        }
        Calendar at = (Calendar) now.clone();
        at.set(Calendar.HOUR_OF_DAY, hour);
        at.set(Calendar.MINUTE, minute);
        at.set(Calendar.SECOND, 0);
        at.set(Calendar.MILLISECOND, 0);
        return at;
    }
}
