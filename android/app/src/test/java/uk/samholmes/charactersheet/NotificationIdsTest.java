package uk.samholmes.charactersheet;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class NotificationIdsTest {

    @Test
    public void questNotificationIdMatchesTypeScriptFnv1a() {
        assertEquals(156627, NotificationIds.questNotificationId("q-gym", "2026-12-19"));
        assertEquals(102951, NotificationIds.questNotificationId("q-timed", "2026-12-19"));
        assertEquals(100640, NotificationIds.questNotificationId("q-unicode-\u2728", "2026-12-19"));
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
