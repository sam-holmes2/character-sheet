package uk.samholmes.charactersheet;

import java.util.Calendar;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;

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

    /** Messages from the sheet, one id per hour of a month: {@code outreachId} in {@code src/domain/outreach.ts}. */
    public static final int OUTREACH_ID_BASE = 200_101;
    public static final int OUTREACH_ID_SPAN = 720;

    private NotificationIds() {}

    public static boolean isOutreachId(int id) {
        return id >= OUTREACH_ID_BASE && id < OUTREACH_ID_BASE + OUTREACH_ID_SPAN;
    }

    /**
     * What to forget after the phone was off, given each waiting id and its time: every missed message from
     * the sheet but the latest, and anything from an earlier day. A pile of old ones helps nobody.
     */
    public static Set<Integer> missedAndStale(Map<Integer, Long> waiting, long nowMs, TimeZone zone) {
        Calendar midnight = Calendar.getInstance(zone);
        midnight.setTimeInMillis(nowMs);
        midnight.set(Calendar.HOUR_OF_DAY, 0);
        midnight.set(Calendar.MINUTE, 0);
        midnight.set(Calendar.SECOND, 0);
        midnight.set(Calendar.MILLISECOND, 0);
        long latest = 0L;
        for (Map.Entry<Integer, Long> e : waiting.entrySet()) {
            if (isOutreachId(e.getKey()) && e.getValue() < nowMs) latest = Math.max(latest, e.getValue());
        }
        Set<Integer> stale = new HashSet<>();
        for (Map.Entry<Integer, Long> e : waiting.entrySet()) {
            long at = e.getValue();
            if (at >= nowMs) continue;
            if (isOutreachId(e.getKey())) {
                if (at < latest || at < midnight.getTimeInMillis()) stale.add(e.getKey());
            } else if (at < midnight.getTimeInMillis() || !isReconciledNotificationId(e.getKey())) {
                stale.add(e.getKey());
            }
        }
        return stale;
    }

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
