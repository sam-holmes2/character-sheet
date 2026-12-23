package uk.samholmes.charactersheet;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.TimeZone;
import org.junit.Test;

public class NotificationIdsTest {

    @Test
    public void questNotificationIdMatchesTypeScriptFnv1a() {
        assertEquals(156627, NotificationIds.questNotificationId("q-gym", "2026-12-19"));
        assertEquals(102951, NotificationIds.questNotificationId("q-timed", "2026-12-19"));
        assertEquals(100640, NotificationIds.questNotificationId("q-unicode-\u2728", "2026-12-19"));
    }

    @Test
    public void afterThePhoneWasOffOnlyTheLatestMessageAndTodaysRemindersReturn() {
        long hour = 3_600_000L;
        long now = 20_000L * 24 * hour + 12 * hour;
        Map<Integer, Long> waiting = new HashMap<>();
        waiting.put(200_110, now - 26 * hour);
        waiting.put(200_111, now - 5 * hour);
        waiting.put(200_820, now - 2 * hour);
        waiting.put(200_112, now + 22 * hour);
        waiting.put(100_001, now - 30 * hour);
        waiting.put(100_002, now - 4 * hour);
        waiting.put(100_003, now + hour);
        waiting.put(NotificationIds.REST_TIMER_NOTIFICATION_ID, now - hour);
        assertEquals(
            new HashSet<>(Arrays.asList(200_110, 200_111, 100_001, NotificationIds.REST_TIMER_NOTIFICATION_ID)),
            NotificationIds.missedAndStale(waiting, now, TimeZone.getTimeZone("UTC"))
        );
    }

    @Test
    public void aMessageFromYesterdayDoesNotReturn() {
        long hour = 3_600_000L;
        long now = 20_000L * 24 * hour + 12 * hour;
        Map<Integer, Long> waiting = new HashMap<>();
        waiting.put(200_110, now - 13 * hour);
        assertEquals(new HashSet<>(Arrays.asList(200_110)), NotificationIds.missedAndStale(waiting, now, TimeZone.getTimeZone("UTC")));
    }

    @Test
    public void notificationIdBandsMatchDomainPlan() {
        assertTrue(NotificationIds.isReconciledNotificationId(100_000));
        assertTrue(NotificationIds.isReconciledNotificationId(199_999));
        assertTrue(NotificationIds.isReconciledNotificationId(NotificationIds.CHECKIN_NOTIFICATION_ID));
        assertTrue(NotificationIds.isReconciledNotificationId(NotificationIds.WINDDOWN_NOTIFICATION_ID));
        assertFalse(NotificationIds.isReconciledNotificationId(NotificationIds.REST_TIMER_NOTIFICATION_ID));
        assertFalse(NotificationIds.isReconciledNotificationId(NotificationIds.TEST_NOTIFICATION_ID));
        assertFalse(NotificationIds.isReconciledNotificationId(999));
        assertTrue(NotificationIds.isManagedNotificationId(NotificationIds.REST_TIMER_NOTIFICATION_ID));
    }
}
