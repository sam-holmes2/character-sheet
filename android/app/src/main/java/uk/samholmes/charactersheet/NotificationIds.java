package uk.samholmes.charactersheet;

/**
 * Shared notification ID bands and deterministic FNV-1a quest ID hash matching
 * {@code src/domain/notificationPlan.ts}.
 */
public final class NotificationIds {

    public static final int QUEST_NOTIFICATION_ID_BASE = 100_000;
    public static final int QUEST_NOTIFICATION_ID_SPAN = 100_000;
    public static final int CHECKIN_NOTIFICATION_ID = 200_001;
    public static final int WINDDOWN_NOTIFICATION_ID = 200_002;
    public static final int REST_TIMER_NOTIFICATION_ID = 200_003;
    public static final int TEST_NOTIFICATION_ID = 200_004;

    private NotificationIds() {}

    public static boolean isReconciledNotificationId(int id) {
        return (
            (id >= QUEST_NOTIFICATION_ID_BASE && id < QUEST_NOTIFICATION_ID_BASE + QUEST_NOTIFICATION_ID_SPAN) ||
            id == CHECKIN_NOTIFICATION_ID ||
            id == WINDDOWN_NOTIFICATION_ID
        );
    }

    public static boolean isManagedNotificationId(int id) {
        return isReconciledNotificationId(id) || id == REST_TIMER_NOTIFICATION_ID || id == TEST_NOTIFICATION_ID;
    }

    /** Deterministic positive 32-bit ID in the quest band for {@code (questId, dateIso)}. */
    public static int questNotificationId(String questId, String dateIso) {
        String input = questId + ":" + dateIso;
        int hash = 0x811c9dc5;
        for (int i = 0; i < input.length(); i++) {
            hash ^= (input.charAt(i) & 0xffff);
            hash *= 0x01000193;
        }
        long unsigned = hash & 0xffffffffL;
        return QUEST_NOTIFICATION_ID_BASE + (int) (unsigned % QUEST_NOTIFICATION_ID_SPAN);
    }
}
