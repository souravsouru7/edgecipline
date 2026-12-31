package com.edgecipline;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.Calendar;
import java.util.TimeZone;

public class ChecklistTimeTest {

    /** January 2026: the 2nd is a Friday, the 5th a Monday. */
    private static Calendar jan(int day, int hour, int minute) {
        Calendar c = Calendar.getInstance(TimeZone.getTimeZone("Asia/Kolkata"));
        c.clear();
        c.set(2026, Calendar.JANUARY, day, hour, minute, 0);
        return c;
    }

    private static Calendar due(Calendar now, String time, String mode, String lastSlot) {
        return ChecklistTime.dueSlot(now, time, mode, "1,2,3,4,5", lastSlot);
    }

    @Test
    public void nextOccurrenceIsLaterTodayOrTomorrow() {
        assertEquals(jan(5, 9, 0).getTimeInMillis(), ChecklistTime.nextOccurrence(jan(5, 8, 59), "09:00").getTimeInMillis());
        assertEquals(jan(6, 9, 0).getTimeInMillis(), ChecklistTime.nextOccurrence(jan(5, 9, 0), "09:00").getTimeInMillis());
    }

    @Test
    public void unreadableTimeFallsBackToNine() {
        for (String bad : new String[]{ null, "", "abc", "99:99" }) {
            assertEquals(jan(5, 9, 0).getTimeInMillis(), ChecklistTime.nextOccurrence(jan(5, 8, 0), bad).getTimeInMillis());
        }
    }

    @Test
    public void reminderIsDueOnceAtItsTime() {
        assertNull("not yet", due(jan(5, 8, 59), "09:00", "weekdays", ""));
        Calendar slot = due(jan(5, 9, 0), "09:00", "weekdays", "");
        assertNotNull(slot);
        assertEquals("2026-01-05 09:00", ChecklistTime.slotKey(slot));
        assertNull("second trigger for the same slot", due(jan(5, 9, 2), "09:00", "weekdays", "2026-01-05 09:00"));
        assertNotNull("next day", due(jan(6, 9, 0), "09:00", "weekdays", "2026-01-05 09:00"));
    }

    @Test
    public void changingTheTimeMakesANewReminderTheSameDay() {
        assertNotNull(due(jan(5, 14, 0), "14:00", "weekdays", "2026-01-05 09:00"));
    }

    @Test
    public void missedReminderIsShownLateButNotVeryLate() {
        assertNotNull(due(jan(5, 13, 0), "09:00", "weekdays", ""));
        assertNull(due(jan(5, 13, 1), "09:00", "weekdays", ""));
    }

    @Test
    public void lateReminderBelongsToTheDayItWasPlannedFor() {
        assertNotNull("Friday 23:55 arriving on Saturday", due(jan(3, 0, 5), "23:55", "weekdays", ""));
        assertNull("Sunday 23:55 arriving on Monday", due(jan(5, 0, 5), "23:55", "weekdays", ""));
    }

    @Test
    public void repeatModes() {
        Calendar sunday = jan(4, 9, 0);
        Calendar monday = jan(5, 9, 0);
        assertTrue(ChecklistTime.runsOn(sunday, "daily", ""));
        assertFalse(ChecklistTime.runsOn(sunday, "weekdays", ""));
        assertFalse(ChecklistTime.runsOn(sunday, null, ""));
        assertTrue(ChecklistTime.runsOn(monday, "weekdays", ""));
        assertTrue(ChecklistTime.runsOn(sunday, "custom", "6, 7"));
        assertFalse(ChecklistTime.runsOn(monday, "custom", "6,7"));
        assertFalse(ChecklistTime.runsOn(monday, "custom", ""));
        assertFalse(ChecklistTime.runsOn(monday, "custom", null));
    }

    @Test
    public void resetIsDueOncePerPeriodEvenWhenLate() {
        long yesterdayEvening = jan(4, 20, 0).getTimeInMillis();
        assertTrue(ChecklistTime.resetDue(jan(5, 7, 0), "00:00", yesterdayEvening));
        assertFalse("already reset today", ChecklistTime.resetDue(jan(5, 9, 30), "00:00", jan(5, 7, 0).getTimeInMillis()));
        assertTrue("never reset", ChecklistTime.resetDue(jan(5, 9, 0), "00:00", 0L));
    }
}
