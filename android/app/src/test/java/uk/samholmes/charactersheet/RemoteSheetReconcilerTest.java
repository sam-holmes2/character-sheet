package uk.samholmes.charactersheet;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.Calendar;
import java.util.Collections;
import java.util.GregorianCalendar;
import java.util.TimeZone;
import org.junit.Test;

public class RemoteSheetReconcilerTest {

    private static final TimeZone UTC = TimeZone.getTimeZone("UTC");

    private static String wrap(String payloadJson) {
        return "{\"v\":1,\"enc\":\"none\",\"payload\":" + payloadJson + "}";
    }

    private static long utcMs(int year, int month1, int day, int hour, int minute) {
        Calendar cal = new GregorianCalendar(UTC);
        cal.set(year, month1 - 1, day, hour, minute, 0);
        cal.set(Calendar.MILLISECOND, 0);
        return cal.getTimeInMillis();
    }

    @Test
    public void cancelsPendingAndDeliveredOneOffQuestCompletedInMacShard() {
        String checkpoint = wrap(
            "{\"sheet\":{\"quests\":[" +
            "{\"id\":\"q-gym\",\"kind\":\"side\",\"title\":\"Gym\",\"dueDate\":\"2026-12-19\",\"dueTime\":\"18:00\",\"notifyReminder\":true,\"completedDates\":[]}," +
            "{\"id\":\"q-read\",\"kind\":\"side\",\"title\":\"Read\",\"dueDate\":\"2026-12-19\",\"dueTime\":\"20:00\",\"notifyReminder\":true,\"completedDates\":[]}" +
            "],\"lastCheckInAt\":\"2026-12-19T10:00:00.000Z\",\"headerConfig\":{\"checkInCadenceHours\":4},\"activityMenus\":[],\"story\":{\"journal\":[]}}," +
            "\"opsCursor\":{\"dmac\":1}}"
        );
        // Mac ticked q-gym at seq 2 (not yet compacted into checkpoint).
        String macShard =
            wrap("{\"id\":\"dmac:1\",\"deviceId\":\"dmac\",\"seq\":1,\"at\":\"2026-12-19T10:00:00.000Z\",\"day\":\"2026-12-19\",\"op\":{\"type\":\"toggleQuestReminder\",\"questId\":\"q-gym\",\"enabled\":true}}") +
            "\n" +
            wrap("{\"id\":\"dmac:2\",\"deviceId\":\"dmac\",\"seq\":2,\"at\":\"2026-12-19T17:00:00.000Z\",\"day\":\"2026-12-19\",\"op\":{\"type\":\"setQuestDone\",\"questId\":\"q-gym\",\"dateIso\":\"2026-12-19\",\"done\":true}}") +
            "\n";

        RemoteSheetReconciler.SheetState state = RemoteSheetReconciler.buildState(
            checkpoint,
            Collections.singletonList(macShard)
        );

        int gymId = NotificationIds.questNotificationId("q-gym", "2026-12-19");
        int readId = NotificationIds.questNotificationId("q-read", "2026-12-19");
        long nowMs = utcMs(2026, 12, 19, 17, 15);

        RemoteSheetReconciler.ReconcileResult res = RemoteSheetReconciler.findStaleNotifications(
            state,
            Arrays.asList(
                new RemoteSheetReconciler.PendingCandidate(gymId, "quest", "q-gym", "2026-12-19", utcMs(2026, 12, 19, 18, 0)),
                new RemoteSheetReconciler.PendingCandidate(readId, "quest", "q-read", "2026-12-19", utcMs(2026, 12, 19, 20, 0)),
                new RemoteSheetReconciler.PendingCandidate(NotificationIds.REST_TIMER_NOTIFICATION_ID, "workout", "", "", utcMs(2026, 12, 19, 17, 20))
            ),
            Arrays.asList(
                new RemoteSheetReconciler.DeliveredCandidate(gymId, null, "quest", "q-gym", "2026-12-19"),
                new RemoteSheetReconciler.DeliveredCandidate(readId, null, "quest", "q-read", "2026-12-19"),
                new RemoteSheetReconciler.DeliveredCandidate(NotificationIds.REST_TIMER_NOTIFICATION_ID, null, "workout", "", "")
            ),
            RemoteSheetReconciler.NotifyPrefs.defaults(),
            nowMs,
            UTC,
            ""
        );

        assertEquals(Collections.singleton(gymId), res.cancelPendingIds);
        assertEquals(1, res.cancelDelivered.size());
        assertEquals(gymId, res.cancelDelivered.get(0).id);
    }

    @Test
    public void advancesRecurringQuestOnRemoteCompletionAndLeavesTomorrowUntouched() {
        String checkpoint = wrap(
            "{\"sheet\":{\"quests\":[" +
            "{\"id\":\"q-vit\",\"kind\":\"regular\",\"title\":\"Vitamins\",\"nextDue\":\"2026-12-19\",\"dueTime\":\"09:00\",\"notifyReminder\":true," +
            "\"recurrence\":{\"freq\":\"daily\",\"interval\":1,\"anchor\":\"2026-12-01\"},\"completedDates\":[]}" +
            "],\"activityMenus\":[],\"story\":{\"journal\":[]}},\"opsCursor\":{}}"
        );
        String macShard =
            wrap("{\"id\":\"dmac:1\",\"deviceId\":\"dmac\",\"seq\":1,\"at\":\"2026-12-19T08:45:00.000Z\",\"day\":\"2026-12-19\",\"op\":{\"type\":\"setQuestOutcome\",\"questId\":\"q-vit\",\"dateIso\":\"2026-12-19\",\"outcome\":\"on_time\"}}") +
            "\n";

        RemoteSheetReconciler.SheetState state = RemoteSheetReconciler.buildState(
            checkpoint,
            Collections.singletonList(macShard)
        );
        assertEquals("2026-12-20", state.quests.get("q-vit").nextDue);

        int todayId = NotificationIds.questNotificationId("q-vit", "2026-12-19");
        int tomorrowId = NotificationIds.questNotificationId("q-vit", "2026-12-20");

        RemoteSheetReconciler.ReconcileResult res = RemoteSheetReconciler.findStaleNotifications(
            state,
            Arrays.asList(
                new RemoteSheetReconciler.PendingCandidate(todayId, "quest", "q-vit", "2026-12-19", utcMs(2026, 12, 19, 9, 0)),
                new RemoteSheetReconciler.PendingCandidate(tomorrowId, "quest", "q-vit", "2026-12-20", utcMs(2026, 12, 20, 9, 0))
            ),
            Collections.<RemoteSheetReconciler.DeliveredCandidate>emptyList(),
            RemoteSheetReconciler.NotifyPrefs.defaults(),
            utcMs(2026, 12, 19, 8, 50),
            UTC,
            ""
        );

        assertTrue(res.cancelPendingIds.contains(todayId));
        assertFalse(res.cancelPendingIds.contains(tomorrowId));
    }

    @Test
    public void finishingOneDayOfAHabitLeavesItsLaterReminders() {
        RemoteSheetReconciler.SheetState state = RemoteSheetReconciler.buildState(wrap(
            "{\"sheet\":{\"quests\":[" +
            "{\"id\":\"q-days\",\"kind\":\"regular\",\"dueTime\":\"08:00\",\"daysOfWeek\":[0,1,2,3,4,5,6],\"completedDates\":[\"2026-12-19\"]}," +
            "{\"id\":\"q-rule\",\"kind\":\"regular\",\"dueTime\":\"08:00\",\"nextDue\":\"2026-12-20\",\"recurrence\":{\"freq\":\"daily\",\"interval\":1,\"anchor\":\"2026-12-01\"},\"completedDates\":[\"2026-12-19\"]}" +
            "]},\"opsCursor\":{}}"
        ), Collections.<String>emptyList());
        for (String id : Arrays.asList("q-days", "q-rule")) {
            int today = NotificationIds.questNotificationId(id, "2026-12-19");
            int later = NotificationIds.questNotificationId(id, "2026-12-22");
            RemoteSheetReconciler.ReconcileResult res = RemoteSheetReconciler.findStaleNotifications(
                state,
                Arrays.asList(
                    new RemoteSheetReconciler.PendingCandidate(today, "quest", id, "2026-12-19", utcMs(2026, 12, 19, 8, 0)),
                    new RemoteSheetReconciler.PendingCandidate(later, "quest", id, "2026-12-22", utcMs(2026, 12, 22, 8, 0))
                ),
                Collections.<RemoteSheetReconciler.DeliveredCandidate>emptyList(),
                RemoteSheetReconciler.NotifyPrefs.defaults(),
                utcMs(2026, 12, 19, 7, 0),
                UTC,
                ""
            );
            assertTrue(id, res.cancelPendingIds.contains(today));
            assertFalse(id, res.cancelPendingIds.contains(later));
        }
    }

    @Test
    public void cancelsCheckInWindDownMutedRemovedSkippedAndRescheduledReminders() {
        String checkpoint = wrap(
            "{\"sheet\":{\"quests\":[" +
            "{\"id\":\"q-mute\",\"kind\":\"side\",\"dueDate\":\"2026-12-19\",\"dueTime\":\"18:00\",\"notifyReminder\":true,\"completedDates\":[]}," +
            "{\"id\":\"q-del\",\"kind\":\"side\",\"dueDate\":\"2026-12-19\",\"dueTime\":\"18:30\",\"notifyReminder\":true,\"completedDates\":[]}," +
            "{\"id\":\"q-skip\",\"kind\":\"regular\",\"nextDue\":\"2026-12-19\",\"dueTime\":\"19:00\",\"notifyReminder\":true,\"recurrence\":{\"freq\":\"daily\",\"interval\":1,\"anchor\":\"2026-12-01\"},\"completedDates\":[]}," +
            "{\"id\":\"q-moved\",\"kind\":\"side\",\"dueDate\":\"2026-12-19\",\"dueTime\":\"18:00\",\"notifyReminder\":true,\"completedDates\":[]}" +
            "],\"lastCheckInAt\":\"2026-12-19T10:00:00.000Z\",\"headerConfig\":{\"checkInCadenceHours\":4}," +
            "\"activityMenus\":[{\"id\":\"night-winddown\",\"enabled\":true,\"autoPopup\":true,\"startTime\":\"22:30\",\"activities\":[{\"title\":\"Wind down\"}]}]," +
            "\"story\":{\"journal\":[]}},\"opsCursor\":{}}"
        );
        String macShard =
            wrap("{\"id\":\"dmac:1\",\"deviceId\":\"dmac\",\"seq\":1,\"at\":\"2026-12-19T15:00:00.000Z\",\"day\":\"2026-12-19\",\"op\":{\"type\":\"toggleQuestReminder\",\"questId\":\"q-mute\",\"enabled\":false}}") + "\n" +
            wrap("{\"id\":\"dmac:2\",\"deviceId\":\"dmac\",\"seq\":2,\"at\":\"2026-12-19T15:01:00.000Z\",\"day\":\"2026-12-19\",\"op\":{\"type\":\"removeQuest\",\"questId\":\"q-del\"}}") + "\n" +
            wrap("{\"id\":\"dmac:3\",\"deviceId\":\"dmac\",\"seq\":3,\"at\":\"2026-12-19T15:02:00.000Z\",\"day\":\"2026-12-19\",\"op\":{\"type\":\"shiftQuestOccurrence\",\"questId\":\"q-skip\",\"fromDateIso\":\"2026-12-19\",\"toDateIso\":\"skip\"}}") + "\n" +
            wrap("{\"id\":\"dmac:4\",\"deviceId\":\"dmac\",\"seq\":4,\"at\":\"2026-12-19T15:03:00.000Z\",\"day\":\"2026-12-19\",\"op\":{\"type\":\"updateQuest\",\"questId\":\"q-moved\",\"patch\":{\"dueTime\":\"20:30\"}}}") + "\n" +
            wrap("{\"id\":\"dmac:5\",\"deviceId\":\"dmac\",\"seq\":5,\"at\":\"2026-12-19T15:04:00.000Z\",\"day\":\"2026-12-19\",\"op\":{\"type\":\"checkIn\",\"patch\":{\"energy\":70}}}") + "\n" +
            wrap("{\"id\":\"dmac:6\",\"deviceId\":\"dmac\",\"seq\":6,\"at\":\"2026-12-19T15:05:00.000Z\",\"day\":\"2026-12-19\",\"op\":{\"type\":\"logActivityChoice\",\"windowId\":\"night-winddown\",\"activityTitle\":\"Wind down\"}}") + "\n";

        RemoteSheetReconciler.SheetState state = RemoteSheetReconciler.buildState(
            checkpoint,
            Collections.singletonList(macShard)
        );

        int muteId = NotificationIds.questNotificationId("q-mute", "2026-12-19");
        int delId = NotificationIds.questNotificationId("q-del", "2026-12-19");
        int skipId = NotificationIds.questNotificationId("q-skip", "2026-12-19");
        int movedId = NotificationIds.questNotificationId("q-moved", "2026-12-19");

        RemoteSheetReconciler.ReconcileResult res = RemoteSheetReconciler.findStaleNotifications(
            state,
            Arrays.asList(
                new RemoteSheetReconciler.PendingCandidate(muteId, "quest", "q-mute", "2026-12-19", utcMs(2026, 12, 19, 18, 0)),
                new RemoteSheetReconciler.PendingCandidate(delId, "quest", "q-del", "2026-12-19", utcMs(2026, 12, 19, 18, 30)),
                new RemoteSheetReconciler.PendingCandidate(skipId, "quest", "q-skip", "2026-12-19", utcMs(2026, 12, 19, 19, 0)),
                new RemoteSheetReconciler.PendingCandidate(movedId, "quest", "q-moved", "2026-12-19", utcMs(2026, 12, 19, 18, 0)),
                new RemoteSheetReconciler.PendingCandidate(NotificationIds.CHECKIN_NOTIFICATION_ID, "checkin", "", "", utcMs(2026, 12, 19, 14, 0)),
                new RemoteSheetReconciler.PendingCandidate(NotificationIds.WINDDOWN_NOTIFICATION_ID, "activity-menu", "", "", utcMs(2026, 12, 19, 22, 30))
            ),
            Arrays.asList(
                new RemoteSheetReconciler.DeliveredCandidate(NotificationIds.CHECKIN_NOTIFICATION_ID, null, "checkin", "", ""),
                new RemoteSheetReconciler.DeliveredCandidate(NotificationIds.WINDDOWN_NOTIFICATION_ID, null, "activity-menu", "", "")
            ),
            RemoteSheetReconciler.NotifyPrefs.defaults(),
            utcMs(2026, 12, 19, 15, 10),
            UTC,
            ""
        );

        assertEquals(6, res.cancelPendingIds.size());
        assertEquals(2, res.cancelDelivered.size());
    }

    @Test
    public void respectsGapFreePerDeviceCursorAndDeletesLocalOnlyOps() {
        String checkpoint = wrap(
            "{\"sheet\":{\"quests\":[" +
            "{\"id\":\"q-gap\",\"kind\":\"side\",\"dueDate\":\"2026-12-19\",\"dueTime\":\"18:00\",\"notifyReminder\":true,\"completedDates\":[]}" +
            "],\"activityMenus\":[],\"story\":{\"journal\":[]}},\"opsCursor\":{\"d1\":1}}"
        );
        // seq 2 missing -> seq 3 must wait for gap to fill (matches opLog.pendingRecords)
        String shard =
            wrap("{\"id\":\"d1:3\",\"deviceId\":\"d1\",\"seq\":3,\"at\":\"2026-12-19T12:00:00.000Z\",\"day\":\"2026-12-19\",\"op\":{\"type\":\"setQuestDone\",\"questId\":\"q-gap\",\"dateIso\":\"2026-12-19\",\"done\":true}}") + "\n";

        RemoteSheetReconciler.SheetState state = RemoteSheetReconciler.buildState(
            checkpoint,
            Collections.singletonList(shard)
        );
        assertTrue(state.quests.get("q-gap").completedDates.isEmpty());
    }

    @Test
    public void keepsTheNextCheckInReminderAfterAMissedOne() throws Exception {
        RemoteSheetReconciler.SheetState state = new RemoteSheetReconciler.SheetState();
        state.checkInCadenceHours = 4;
        state.lastCheckInAt = "2026-12-19T09:00:00.000Z";
        long[] planned = { utcMs(2026, 12, 19, 17, 0), utcMs(2026, 12, 19, 13, 0) };
        int[] cancelled = { 0, 1 };
        for (int i = 0; i < planned.length; i++) {
            RemoteSheetReconciler.ReconcileResult res = RemoteSheetReconciler.findStaleNotifications(
                state,
                Arrays.asList(new RemoteSheetReconciler.PendingCandidate(NotificationIds.CHECKIN_NOTIFICATION_ID, "checkin", "", "", planned[i])),
                Arrays.asList(),
                RemoteSheetReconciler.NotifyPrefs.defaults(),
                utcMs(2026, 12, 19, 14, 0),
                UTC,
                ""
            );
            assertEquals(cancelled[i], res.cancelPendingIds.size());
        }
    }
}
