package uk.samholmes.charactersheet;

import java.text.ParsePosition;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.GregorianCalendar;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Pure Java notification reconciliation engine mirroring {@code src/domain/opLog.ts},
 * {@code src/domain/questSchedule.ts}, and {@code src/domain/notificationPlan.ts}.
 *
 * <p>Uses only {@code org.json} and pre-API-26 {@code java.util.Calendar} so it runs
 * safely on Android minSdk 24 and in standard JVM unit tests.
 */
public final class RemoteSheetReconciler {

    private static final long TOLERANCE_MS = 60_000L;
    private static final long DAY_MS = 86_400_000L;

    private RemoteSheetReconciler() {}

    public static final class NotifyPrefs {

        /** Match DEFAULT_NATIVE_NOTIFY_PREFS in src/domain/notificationPlan.ts. */
        static final String QUIET_START = "22:00";
        static final String QUIET_END = "08:00";

        public final boolean checkInEnabled;
        public final boolean questsEnabled;
        public final boolean windDownEnabled;
        public final String quietStart;
        public final String quietEnd;

        public NotifyPrefs(
            boolean checkInEnabled,
            boolean questsEnabled,
            boolean windDownEnabled,
            String quietStart,
            String quietEnd
        ) {
            this.checkInEnabled = checkInEnabled;
            this.questsEnabled = questsEnabled;
            this.windDownEnabled = windDownEnabled;
            this.quietStart = parseHHMM(quietStart) != null ? quietStart : QUIET_START;
            this.quietEnd = parseHHMM(quietEnd) != null ? quietEnd : QUIET_END;
        }

        public static NotifyPrefs defaults() {
            return new NotifyPrefs(true, true, true, QUIET_START, QUIET_END);
        }

        public boolean anyReconciledEnabled() {
            return checkInEnabled || questsEnabled || windDownEnabled;
        }
    }

    public static final class PendingCandidate {

        public final int id;
        public final String kind;
        public final String questId;
        public final String dateIso;
        public final long scheduledAtMs;

        public PendingCandidate(int id, String kind, String questId, String dateIso, long scheduledAtMs) {
            this.id = id;
            this.kind = kind;
            this.questId = questId;
            this.dateIso = dateIso;
            this.scheduledAtMs = scheduledAtMs;
        }
    }

    public static final class DeliveredCandidate {

        public final int id;
        public final String tag;
        public final String kind;
        public final String questId;
        public final String dateIso;

        public DeliveredCandidate(int id, String tag, String kind, String questId, String dateIso) {
            this.id = id;
            this.tag = tag;
            this.kind = kind;
            this.questId = questId;
            this.dateIso = dateIso;
        }
    }

    public static final class ReconcileResult {

        public final Set<Integer> cancelPendingIds;
        public final List<DeliveredCandidate> cancelDelivered;

        public ReconcileResult(Set<Integer> cancelPendingIds, List<DeliveredCandidate> cancelDelivered) {
            this.cancelPendingIds = Collections.unmodifiableSet(cancelPendingIds);
            this.cancelDelivered = Collections.unmodifiableList(cancelDelivered);
        }
    }

    static final class RecurrenceRule {

        String freq = "daily";
        int interval = 1;
        String anchor = "";
        List<Integer> weekdays;
        Integer monthDay;
        Integer nthWeekday;
        Integer nthValue;
        Integer month;
        boolean afterCompletion;

        static RecurrenceRule fromJson(JSONObject obj) {
            if (obj == null) return null;
            String freq = obj.optString("freq", "");
            String anchor = obj.optString("anchor", "");
            if (freq.isEmpty() || anchor.isEmpty()) return null;
            RecurrenceRule r = new RecurrenceRule();
            r.freq = freq;
            r.interval = Math.max(1, obj.optInt("interval", 1));
            r.anchor = anchor;
            JSONArray wd = obj.optJSONArray("weekdays");
            if (wd != null) {
                r.weekdays = new ArrayList<>();
                for (int i = 0; i < wd.length(); i++) {
                    r.weekdays.add(wd.optInt(i));
                }
            }
            if (obj.has("monthDay") && !obj.isNull("monthDay")) {
                r.monthDay = obj.optInt("monthDay");
            }
            JSONObject nth = obj.optJSONObject("nthWeekday");
            if (nth != null) {
                r.nthWeekday = nth.optInt("weekday");
                r.nthValue = nth.optInt("nth");
            }
            if (obj.has("month") && !obj.isNull("month")) {
                r.month = obj.optInt("month");
            }
            r.afterCompletion = obj.optBoolean("afterCompletion", false);
            return r;
        }
    }

    static final class QuestState {

        String id;
        String kind = "side";
        String dueTime;
        final Map<Integer, String> dueTimeByWeekday = new HashMap<>();
        String dueDate;
        String nextDue;
        RecurrenceRule recurrence;
        final Set<String> completedDates = new LinkedHashSet<>();
        final Map<String, String> dateOverrides = new HashMap<>();
        boolean notifyReminder;
        boolean weeklyHabit;
        String parentId;
        String importBatch;

        static QuestState fromJson(JSONObject obj) {
            if (obj == null) return null;
            String id = nonEmptyString(obj, "id");
            if (id == null) return null;
            QuestState q = new QuestState();
            q.id = id;
            q.kind = obj.optString("kind", "side");
            q.dueTime = nonEmptyString(obj, "dueTime");
            JSONObject byWd = obj.optJSONObject("dueTimeByWeekday");
            if (byWd != null) {
                Iterator<String> keys = byWd.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    String val = nonEmptyString(byWd, k);
                    if (val != null) {
                        try {
                            q.dueTimeByWeekday.put(Integer.parseInt(k), val);
                        } catch (NumberFormatException ignored) {}
                    }
                }
            }
            q.dueDate = nonEmptyString(obj, "dueDate");
            JSONArray days = obj.optJSONArray("daysOfWeek");
            q.weeklyHabit = obj.optJSONObject("recurrence") == null && q.dueDate == null && "regular".equals(q.kind) && days != null && days.length() > 0;
            q.nextDue = nonEmptyString(obj, "nextDue");
            q.recurrence = RecurrenceRule.fromJson(obj.optJSONObject("recurrence"));
            JSONArray completed = obj.optJSONArray("completedDates");
            if (completed != null) {
                for (int i = 0; i < completed.length(); i++) {
                    String d = completed.optString(i, "");
                    if (!d.isEmpty()) q.completedDates.add(d);
                }
            }
            JSONObject overrides = obj.optJSONObject("dateOverrides");
            if (overrides != null) {
                Iterator<String> keys = overrides.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    String v = nonEmptyString(overrides, k);
                    if (v != null) q.dateOverrides.put(k, v);
                }
            }
            q.notifyReminder = obj.optBoolean("notifyReminder", true);
            q.parentId = nonEmptyString(obj, "parentId");
            q.importBatch = nonEmptyString(obj, "importBatch");
            return q;
        }
    }

    static final class SheetState {

        final Map<String, QuestState> quests = new LinkedHashMap<>();
        String lastCheckInAt;
        double checkInCadenceHours = 4.0;
        boolean windDownEnabled;
        String windDownStartTime = "";
        final Set<String> windDownActivityTitles = new HashSet<>();
        final Set<String> windDownLoggedDates = new HashSet<>();
    }

    static final class OpRecord {

        String id;
        String deviceId;
        int seq;
        String at;
        String day;
        JSONObject op;
    }

    /**
     * Reconstructs the current sheet projection from Drive's checkpoint JSON and raw shard texts.
     */
    public static SheetState buildState(String checkpointJson, List<String> shardTexts) {
        SheetState state = new SheetState();
        Map<String, Integer> cursor = new HashMap<>();

        if (checkpointJson != null && !checkpointJson.trim().isEmpty()) {
            try {
                JSONObject payload = unwrapObject(checkpointJson);
                if (payload != null) {
                    JSONObject sheet = payload.optJSONObject("sheet");
                    if (sheet != null) {
                        loadSheetIntoState(sheet, state);
                    }
                    JSONObject opsCursor = payload.optJSONObject("opsCursor");
                    if (opsCursor != null) {
                        Iterator<String> keys = opsCursor.keys();
                        while (keys.hasNext()) {
                            String dev = keys.next();
                            cursor.put(dev, opsCursor.optInt(dev, 0));
                        }
                    }
                }
            } catch (JSONException ignored) {}
        }

        List<OpRecord> allRecords = new ArrayList<>();
        if (shardTexts != null) {
            for (String shardText : shardTexts) {
                if (shardText != null && !shardText.isEmpty()) {
                    allRecords.addAll(parseShard(shardText));
                }
            }
        }

        for (OpRecord rec : pendingRecords(allRecords, cursor)) {
            applyOpRecord(state, rec);
        }
        return state;
    }

    /**
     * Computes which pending and delivered notifications are stale against the reconstructed sheet.
     */
    public static ReconcileResult findStaleNotifications(
        SheetState state,
        List<PendingCandidate> pending,
        List<DeliveredCandidate> delivered,
        NotifyPrefs prefs,
        long nowMs,
        TimeZone timeZone,
        String windDownDismissedDate
    ) {
        String todayIso = localDateIso(nowMs, timeZone);
        boolean windDownDismissedToday = todayIso.equals(windDownDismissedDate);

        Set<Integer> staleTodayQuestIds = new HashSet<>();
        for (QuestState q : state.quests.values()) {
            if (!prefs.questsEnabled || !q.notifyReminder || isQuestDone(q, todayIso)) {
                staleTodayQuestIds.add(NotificationIds.questNotificationId(q.id, todayIso));
            }
        }

        Long checkInDueMs = computeCheckInDueMs(state);
        // After a missed check-in the app plans the next one, a whole number of gaps later. Match src/domain/notificationPlan.ts.
        Long nextCheckInMs = checkInDueMs;
        if (checkInDueMs != null && checkInDueMs <= nowMs) {
            long gapMs = Math.round(state.checkInCadenceHours * 3_600_000.0);
            nextCheckInMs = checkInDueMs + ((nowMs - checkInDueMs) / gapMs + 1) * gapMs;
        }
        Long expectedCheckInAtMs = nextCheckInMs != null ? shiftOutOfQuietHours(nextCheckInMs, prefs.quietStart, prefs.quietEnd, timeZone) : null;
        boolean checkInNoLongerDue = !prefs.checkInEnabled || (checkInDueMs != null && checkInDueMs > nowMs);

        boolean windDownLoggedToday = state.windDownLoggedDates.contains(todayIso);
        boolean windDownStale = !prefs.windDownEnabled || !state.windDownEnabled || windDownDismissedToday || windDownLoggedToday;
        Long expectedWindDownAtMs = !windDownStale ? localDateTimeMs(todayIso, state.windDownStartTime, timeZone) : null;

        Set<Integer> cancelPending = new LinkedHashSet<>();
        if (pending != null) {
            for (PendingCandidate item : pending) {
                if (!NotificationIds.isReconciledNotificationId(item.id)) continue;
                if (item.id == NotificationIds.CHECKIN_NOTIFICATION_ID) {
                    if (!prefs.checkInEnabled) {
                        cancelPending.add(item.id);
                    } else if (expectedCheckInAtMs != null && item.scheduledAtMs > 0) {
                        if (Math.abs(expectedCheckInAtMs - item.scheduledAtMs) > TOLERANCE_MS) {
                            cancelPending.add(item.id);
                        }
                    } else if (checkInNoLongerDue) {
                        cancelPending.add(item.id);
                    }
                    continue;
                }
                if (item.id == NotificationIds.WINDDOWN_NOTIFICATION_ID) {
                    if (windDownStale) {
                        cancelPending.add(item.id);
                    } else if (expectedWindDownAtMs != null && item.scheduledAtMs > 0 && Math.abs(expectedWindDownAtMs - item.scheduledAtMs) > TOLERANCE_MS) {
                        cancelPending.add(item.id);
                    }
                    continue;
                }
                if (!prefs.questsEnabled) {
                    cancelPending.add(item.id);
                    continue;
                }
                if (isPendingQuestStale(state, item, todayIso, timeZone)) {
                    cancelPending.add(item.id);
                }
            }
        }

        List<DeliveredCandidate> cancelDelivered = new ArrayList<>();
        if (delivered != null) {
            for (DeliveredCandidate item : delivered) {
                if (!NotificationIds.isReconciledNotificationId(item.id)) continue;
                if (item.id == NotificationIds.CHECKIN_NOTIFICATION_ID) {
                    if (checkInNoLongerDue) cancelDelivered.add(item);
                    continue;
                }
                if (item.id == NotificationIds.WINDDOWN_NOTIFICATION_ID) {
                    if (windDownStale) cancelDelivered.add(item);
                    continue;
                }
                if (!prefs.questsEnabled) {
                    cancelDelivered.add(item);
                    continue;
                }
                if ("quest".equals(item.kind) && item.questId != null && !item.questId.isEmpty()) {
                    QuestState q = state.quests.get(item.questId);
                    if (isQuestNotificationStale(q, item.dateIso, todayIso)) {
                        cancelDelivered.add(item);
                    }
                } else if (staleTodayQuestIds.contains(item.id)) {
                    cancelDelivered.add(item);
                }
            }
        }

        return new ReconcileResult(cancelPending, cancelDelivered);
    }

    private static boolean isPendingQuestStale(SheetState state, PendingCandidate item, String todayIso, TimeZone timeZone) {
        if ("quest".equals(item.kind) && item.questId != null && !item.questId.isEmpty()) {
            QuestState q = state.quests.get(item.questId);
            String dateIso = item.dateIso;
            if ((dateIso == null || dateIso.isEmpty()) && item.scheduledAtMs > 0) {
                dateIso = localDateIso(item.scheduledAtMs, timeZone);
            }
            // Reminders are set two weeks ahead, so finishing one day must leave the later days alone.
            if (q == null || !q.notifyReminder) return true;
            boolean repeats = q.recurrence != null || q.weeklyHabit;
            if (repeats ? q.completedDates.contains(dateIso) : !q.completedDates.isEmpty()) return true;
            if (dateIso != null && !dateIso.isEmpty()) {
                if (q.dateOverrides.containsKey(dateIso)) {
                    return true;
                }
                if (q.recurrence != null && q.nextDue != null && dateIso.compareTo(q.nextDue) < 0) {
                    return true;
                }
                if (item.scheduledAtMs > 0) {
                    String dueTime = dueTimeForDate(q, dateIso);
                    if (dueTime == null) return true;
                    Long expectedAtMs = localDateTimeMs(dateIso, dueTime, timeZone);
                    if (expectedAtMs == null || Math.abs(expectedAtMs - item.scheduledAtMs) > TOLERANCE_MS) {
                        return true;
                    }
                }
            }
            return false;
        }
        return false;
    }

    private static boolean isQuestNotificationStale(QuestState q, String dateIso, String todayIso) {
        if (q == null || !q.notifyReminder) return true;
        if (q.weeklyHabit) return q.completedDates.contains(dateIso == null || dateIso.isEmpty() ? todayIso : dateIso);
        if (q.recurrence == null) {
            return !q.completedDates.isEmpty();
        }
        if (dateIso != null && !dateIso.isEmpty() && q.completedDates.contains(dateIso)) {
            return true;
        }
        return isQuestDone(q, todayIso);
    }

    static boolean isQuestDone(QuestState q, String todayIso) {
        if (q.recurrence != null) {
            String date = (q.nextDue != null && q.nextDue.compareTo(todayIso) > 0) ? q.nextDue : todayIso;
            return q.completedDates.contains(date);
        }
        return q.weeklyHabit ? q.completedDates.contains(todayIso) : !q.completedDates.isEmpty();
    }

    private static Long computeCheckInDueMs(SheetState state) {
        if (state.lastCheckInAt == null || state.lastCheckInAt.isEmpty()) return null;
        Long lastMs = parseIsoTimestampMs(state.lastCheckInAt);
        if (lastMs == null || state.checkInCadenceHours <= 0) return null;
        return lastMs + Math.round(state.checkInCadenceHours * 3_600_000.0);
    }

    private static void loadSheetIntoState(JSONObject sheet, SheetState state) {
        state.quests.clear();
        JSONArray quests = sheet.optJSONArray("quests");
        if (quests != null) {
            for (int i = 0; i < quests.length(); i++) {
                QuestState q = QuestState.fromJson(quests.optJSONObject(i));
                if (q != null) state.quests.put(q.id, q);
            }
        }
        state.lastCheckInAt = nonEmptyString(sheet, "lastCheckInAt");
        JSONObject hc = sheet.optJSONObject("headerConfig");
        if (hc != null && hc.has("checkInCadenceHours") && !hc.isNull("checkInCadenceHours")) {
            state.checkInCadenceHours = hc.optDouble("checkInCadenceHours", 4.0);
        }
        loadActivityMenus(sheet.optJSONArray("activityMenus"), state);
        JSONObject story = sheet.optJSONObject("story");
        if (story != null) {
            loadJournal(story.optJSONArray("journal"), state);
        }
    }

    private static void loadActivityMenus(JSONArray menus, SheetState state) {
        state.windDownEnabled = false;
        state.windDownStartTime = "";
        state.windDownActivityTitles.clear();
        if (menus == null) return;
        for (int i = 0; i < menus.length(); i++) {
            JSONObject m = menus.optJSONObject(i);
            if (m == null) continue;
            if ("night-winddown".equals(m.optString("id", ""))) {
                updateWindDownMenu(m, state);
                return;
            }
        }
    }

    private static void updateWindDownMenu(JSONObject menu, SheetState state) {
        // Only a wind-down the player asked to come to them. Match ownWindDown in src/domain/activityMenu.ts.
        state.windDownEnabled = menu.optBoolean("enabled", false) && menu.optBoolean("autoPopup", false);
        String start = nonEmptyString(menu, "startTime");
        state.windDownStartTime = start != null ? start : "";
        state.windDownActivityTitles.clear();
        JSONArray acts = menu.optJSONArray("activities");
        if (acts != null) {
            for (int i = 0; i < acts.length(); i++) {
                JSONObject a = acts.optJSONObject(i);
                String title = nonEmptyString(a, "title");
                if (title != null) state.windDownActivityTitles.add(title);
            }
        }
    }

    private static void loadJournal(JSONArray journal, SheetState state) {
        state.windDownLoggedDates.clear();
        if (journal == null) return;
        for (int i = 0; i < journal.length(); i++) {
            JSONObject j = journal.optJSONObject(i);
            if (j == null) continue;
            String date = nonEmptyString(j, "date");
            JSONObject act = j.optJSONObject("activity");
            String title = nonEmptyString(act, "title");
            if (date != null && title != null && state.windDownActivityTitles.contains(title)) {
                state.windDownLoggedDates.add(date);
            }
        }
    }

    static List<OpRecord> parseShard(String text) {
        List<OpRecord> out = new ArrayList<>();
        for (String line : text.split("\n")) {
            String trimmed = line.trim();
            if (trimmed.isEmpty()) continue;
            try {
                JSONObject recJson = unwrapObject(trimmed);
                if (recJson == null) continue;
                String id = nonEmptyString(recJson, "id");
                String deviceId = nonEmptyString(recJson, "deviceId");
                int seq = recJson.optInt("seq", -1);
                String at = nonEmptyString(recJson, "at");
                String day = nonEmptyString(recJson, "day");
                JSONObject op = recJson.optJSONObject("op");
                if (id == null || deviceId == null || seq < 1 || at == null || day == null || op == null) continue;
                String type = nonEmptyString(op, "type");
                if (type == null || "logMode".equals(type) || "setModeSpan".equals(type)) continue;
                OpRecord rec = new OpRecord();
                rec.id = id;
                rec.deviceId = deviceId;
                rec.seq = seq;
                rec.at = at;
                rec.day = day;
                rec.op = op;
                out.add(rec);
            } catch (JSONException ignored) {}
        }
        return out;
    }

    static List<OpRecord> pendingRecords(List<OpRecord> records, Map<String, Integer> cursor) {
        Map<String, Map<Integer, OpRecord>> byDevice = new HashMap<>();
        for (OpRecord rec : records) {
            if (!rec.id.equals(rec.deviceId + ":" + rec.seq)) continue;
            int minSeq = cursor.containsKey(rec.deviceId) ? cursor.get(rec.deviceId) : 0;
            if (rec.seq <= minSeq) continue;
            Map<Integer, OpRecord> seqs = byDevice.get(rec.deviceId);
            if (seqs == null) {
                seqs = new HashMap<>();
                byDevice.put(rec.deviceId, seqs);
            }
            if (!seqs.containsKey(rec.seq)) {
                seqs.put(rec.seq, rec);
            }
        }
        List<OpRecord> out = new ArrayList<>();
        for (Map.Entry<String, Map<Integer, OpRecord>> entry : byDevice.entrySet()) {
            int seq = (cursor.containsKey(entry.getKey()) ? cursor.get(entry.getKey()) : 0) + 1;
            Map<Integer, OpRecord> seqs = entry.getValue();
            while (seqs.containsKey(seq)) {
                out.add(seqs.get(seq));
                seq += 1;
            }
        }
        Collections.sort(
            out,
            new Comparator<OpRecord>() {
                @Override
                public int compare(OpRecord a, OpRecord b) {
                    int cmp = a.at.compareTo(b.at);
                    if (cmp != 0) return cmp;
                    cmp = a.deviceId.compareTo(b.deviceId);
                    if (cmp != 0) return cmp;
                    return Integer.compare(a.seq, b.seq);
                }
            }
        );
        return out;
    }

    private static void applyOpRecord(SheetState state, OpRecord rec) {
        JSONObject op = rec.op;
        String type = op.optString("type", "");
        String opDay = nonEmptyString(op, "dateIso");
        if (opDay == null) opDay = rec.day;

        switch (type) {
            case "checkIn":
                state.lastCheckInAt = rec.at;
                break;
            case "updateHeaderConfig": {
                JSONObject patch = op.optJSONObject("patch");
                if (patch != null && patch.has("checkInCadenceHours") && !patch.isNull("checkInCadenceHours")) {
                    state.checkInCadenceHours = patch.optDouble("checkInCadenceHours", state.checkInCadenceHours);
                }
                break;
            }
            case "setQuestDone": {
                String questId = nonEmptyString(op, "questId");
                boolean done = op.optBoolean("done", false);
                if (questId != null) {
                    applyQuestCompletion(state.quests.get(questId), opDay, done);
                }
                break;
            }
            case "toggleQuestDone": {
                String questId = nonEmptyString(op, "questId");
                if (questId != null) {
                    QuestState q = state.quests.get(questId);
                    if (q != null) {
                        applyQuestCompletion(q, opDay, !q.completedDates.contains(opDay));
                    }
                }
                break;
            }
            case "setQuestOutcome": {
                String questId = nonEmptyString(op, "questId");
                String outcome = op.optString("outcome", "");
                if (questId != null) {
                    boolean done = "on_time".equals(outcome) || "late".equals(outcome);
                    applyQuestCompletion(state.quests.get(questId), opDay, done);
                }
                break;
            }
            case "backfillQuestHistory": {
                String questId = nonEmptyString(op, "questId");
                String outcome = op.optString("outcome", "on_time");
                JSONArray dates = op.optJSONArray("dates");
                QuestState q = questId != null ? state.quests.get(questId) : null;
                if (q != null && dates != null && !"missed".equals(outcome)) {
                    for (int i = 0; i < dates.length(); i++) {
                        String d = dates.optString(i, "");
                        if (!d.isEmpty()) q.completedDates.add(d);
                    }
                }
                break;
            }
            case "addQuest": {
                JSONObject qJson = op.optJSONObject("quest");
                if (qJson != null) {
                    QuestState q = QuestState.fromJson(qJson);
                    if (q != null) state.quests.put(q.id, q);
                }
                break;
            }
            case "importQuests": {
                String batch = nonEmptyString(op, "batch");
                JSONArray list = op.optJSONArray("quests");
                if (list != null) {
                    for (int i = 0; i < list.length(); i++) {
                        QuestState q = QuestState.fromJson(list.optJSONObject(i));
                        if (q != null && !state.quests.containsKey(q.id)) {
                            if (batch != null) q.importBatch = batch;
                            state.quests.put(q.id, q);
                        }
                    }
                }
                break;
            }
            case "removeImportBatch": {
                String batch = nonEmptyString(op, "batch");
                if (batch != null) {
                    Iterator<Map.Entry<String, QuestState>> it = state.quests.entrySet().iterator();
                    while (it.hasNext()) {
                        if (batch.equals(it.next().getValue().importBatch)) it.remove();
                    }
                }
                break;
            }
            case "removeQuest": {
                String questId = nonEmptyString(op, "questId");
                if (questId != null) {
                    Iterator<Map.Entry<String, QuestState>> it = state.quests.entrySet().iterator();
                    while (it.hasNext()) {
                        QuestState q = it.next().getValue();
                        if (questId.equals(q.id) || questId.equals(q.parentId)) it.remove();
                    }
                }
                break;
            }
            case "mergeQuests": {
                String targetId = nonEmptyString(op, "targetId");
                JSONArray sources = op.optJSONArray("sourceIds");
                if (targetId != null && sources != null) {
                    for (int i = 0; i < sources.length(); i++) {
                        String sid = sources.optString(i, "");
                        if (!sid.isEmpty() && !sid.equals(targetId)) state.quests.remove(sid);
                    }
                }
                break;
            }
            case "toggleQuestReminder": {
                String questId = nonEmptyString(op, "questId");
                QuestState q = questId != null ? state.quests.get(questId) : null;
                if (q != null) q.notifyReminder = op.optBoolean("enabled", false);
                break;
            }
            case "updateQuest": {
                String questId = nonEmptyString(op, "questId");
                JSONObject patch = op.optJSONObject("patch");
                QuestState q = questId != null ? state.quests.get(questId) : null;
                if (q != null && patch != null) applyQuestPatch(q, patch);
                break;
            }
            case "shiftQuestOccurrence": {
                String questId = nonEmptyString(op, "questId");
                String fromDate = nonEmptyString(op, "fromDateIso");
                String toDate = nonEmptyString(op, "toDateIso");
                QuestState q = questId != null ? state.quests.get(questId) : null;
                if (q != null && fromDate != null && toDate != null) {
                    for (Map.Entry<String, String> e : new ArrayList<>(q.dateOverrides.entrySet())) {
                        if (fromDate.equals(e.getValue())) q.dateOverrides.put(e.getKey(), toDate);
                    }
                    q.dateOverrides.put(fromDate, toDate);
                }
                break;
            }
            case "rollForwardQuests": {
                String todayIso = nonEmptyString(op, "todayIso");
                if (todayIso != null) {
                    for (QuestState q : state.quests.values()) {
                        if (q.recurrence == null || q.nextDue == null || q.nextDue.compareTo(todayIso) >= 0) continue;
                        if (q.completedDates.contains(q.nextDue)) {
                            String next = nextDueAfterCompletion(q.recurrence, q.nextDue, q.nextDue);
                            if (next != null) q.nextDue = next;
                        } else {
                            String next = q.recurrence.afterCompletion ? todayIso : nextOccurrence(q.recurrence, todayIso);
                            if (next != null) q.nextDue = next;
                        }
                    }
                }
                break;
            }
            case "upsertActivityMenu": {
                JSONObject menu = op.optJSONObject("menu");
                if (menu != null && "night-winddown".equals(menu.optString("id", ""))) {
                    updateWindDownMenu(menu, state);
                }
                break;
            }
            case "removeActivityMenu": {
                if ("night-winddown".equals(op.optString("menuId", ""))) {
                    state.windDownEnabled = false;
                    state.windDownActivityTitles.clear();
                }
                break;
            }
            case "logActivityChoice": {
                String windowId = nonEmptyString(op, "windowId");
                String title = nonEmptyString(op, "activityTitle");
                if ("night-winddown".equals(windowId) || (title != null && state.windDownActivityTitles.contains(title))) {
                    state.windDownLoggedDates.add(opDay);
                }
                break;
            }
            case "addJournalEntry":
            case "upsertJournalEntry": {
                JSONObject entry = op.optJSONObject("entry");
                if (entry != null) {
                    String date = nonEmptyString(entry, "date");
                    JSONObject act = entry.optJSONObject("activity");
                    String title = nonEmptyString(act, "title");
                    if (date != null && title != null && state.windDownActivityTitles.contains(title)) {
                        state.windDownLoggedDates.add(date);
                    }
                }
                break;
            }
            case "logActivity": {
                String title = nonEmptyString(op, "title");
                String date = nonEmptyString(op, "date");
                if (date != null && title != null && state.windDownActivityTitles.contains(title)) {
                    state.windDownLoggedDates.add(date);
                }
                break;
            }
            case "revert": {
                applyRevertPatches(state, op.optJSONArray("patches"));
                break;
            }
            default:
                break;
        }
    }

    private static void applyRevertPatches(SheetState state, JSONArray patches) {
        if (patches == null) return;
        for (int i = 0; i < patches.length(); i++) {
            JSONObject p = patches.optJSONObject(i);
            if (p == null) continue;
            String key = nonEmptyString(p, "key");
            if (key == null) continue;
            if ("lastCheckInAt".equals(key) && p.has("set")) {
                state.lastCheckInAt = p.isNull("set") ? null : p.optString("set", null);
            } else if ("quests".equals(key)) {
                if (p.has("set")) {
                    state.quests.clear();
                    JSONArray arr = p.optJSONArray("set");
                    if (arr != null) {
                        for (int j = 0; j < arr.length(); j++) {
                            QuestState q = QuestState.fromJson(arr.optJSONObject(j));
                            if (q != null) state.quests.put(q.id, q);
                        }
                    }
                } else {
                    JSONArray remove = p.optJSONArray("remove");
                    if (remove != null) {
                        for (int j = 0; j < remove.length(); j++) {
                            state.quests.remove(remove.optString(j, ""));
                        }
                    }
                    JSONArray upsert = p.optJSONArray("upsert");
                    if (upsert != null) {
                        for (int j = 0; j < upsert.length(); j++) {
                            JSONObject item = upsert.optJSONObject(j);
                            if (item == null) continue;
                            QuestState q = QuestState.fromJson(item.optJSONObject("value"));
                            if (q != null) state.quests.put(q.id, q);
                        }
                    }
                }
            }
        }
    }

    private static void applyQuestCompletion(QuestState q, String dateIso, boolean done) {
        if (q == null || dateIso == null || dateIso.isEmpty()) return;
        if (done) {
            q.completedDates.add(dateIso);
            if (q.recurrence != null && q.nextDue != null && dateIso.compareTo(q.nextDue) >= 0) {
                String next = nextDueAfterCompletion(q.recurrence, q.nextDue, dateIso);
                if (next != null) q.nextDue = next;
            }
        } else {
            boolean wasDone = q.completedDates.remove(dateIso);
            if (wasDone && q.recurrence != null && q.nextDue != null && dateIso.compareTo(q.nextDue) < 0) {
                q.nextDue = dateIso;
            }
        }
    }

    private static void applyQuestPatch(QuestState q, JSONObject patch) {
        if (patch.has("notifyReminder")) q.notifyReminder = patch.optBoolean("notifyReminder", q.notifyReminder);
        if (patch.has("dueTime")) q.dueTime = nonEmptyString(patch, "dueTime");
        if (patch.has("dueDate")) q.dueDate = nonEmptyString(patch, "dueDate");
        if (patch.has("nextDue")) q.nextDue = nonEmptyString(patch, "nextDue");
        if (patch.has("parentId")) q.parentId = nonEmptyString(patch, "parentId");
        if (patch.has("recurrence")) q.recurrence = RecurrenceRule.fromJson(patch.optJSONObject("recurrence"));
        if (patch.has("dueTimeByWeekday")) {
            q.dueTimeByWeekday.clear();
            JSONObject byWd = patch.optJSONObject("dueTimeByWeekday");
            if (byWd != null) {
                Iterator<String> keys = byWd.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    String v = nonEmptyString(byWd, k);
                    if (v != null) {
                        try {
                            q.dueTimeByWeekday.put(Integer.parseInt(k), v);
                        } catch (NumberFormatException ignored) {}
                    }
                }
            }
        }
        if (patch.has("completedDates")) {
            q.completedDates.clear();
            JSONArray completed = patch.optJSONArray("completedDates");
            if (completed != null) {
                for (int i = 0; i < completed.length(); i++) {
                    String d = completed.optString(i, "");
                    if (!d.isEmpty()) q.completedDates.add(d);
                }
            }
        }
        if (patch.has("dateOverrides")) {
            q.dateOverrides.clear();
            JSONObject overrides = patch.optJSONObject("dateOverrides");
            if (overrides != null) {
                Iterator<String> keys = overrides.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    String v = nonEmptyString(overrides, k);
                    if (v != null) q.dateOverrides.put(k, v);
                }
            }
        }
    }

    static String dueTimeForDate(QuestState q, String dateIso) {
        if (dateIso != null && !q.dueTimeByWeekday.isEmpty()) {
            int wd = weekdayOfIso(dateIso);
            String override = q.dueTimeByWeekday.get(wd);
            if (override != null) return override;
        }
        return q.dueTime;
    }

    static Integer parseHHMM(String hhmm) {
        if (hhmm == null || !hhmm.matches("^\\d{2}:\\d{2}$")) return null;
        int h = Integer.parseInt(hhmm.substring(0, 2));
        int m = Integer.parseInt(hhmm.substring(3, 5));
        if (h < 0 || h > 23 || m < 0 || m > 59) return null;
        return h * 60 + m;
    }

    static Long localDateTimeMs(String dateIso, String hhmm, TimeZone tz) {
        Integer mins = parseHHMM(hhmm);
        if (mins == null || dateIso == null || !dateIso.matches("^\\d{4}-\\d{2}-\\d{2}$")) return null;
        int y = Integer.parseInt(dateIso.substring(0, 4));
        int m = Integer.parseInt(dateIso.substring(5, 7));
        int d = Integer.parseInt(dateIso.substring(8, 10));
        Calendar cal = new GregorianCalendar(tz);
        cal.set(y, m - 1, d, mins / 60, mins % 60, 0);
        cal.set(Calendar.MILLISECOND, 0);
        return cal.getTimeInMillis();
    }

    static long shiftOutOfQuietHours(long targetMs, String quietStart, String quietEnd, TimeZone tz) {
        Integer start = parseHHMM(quietStart);
        Integer end = parseHHMM(quietEnd);
        if (start == null || end == null || start.equals(end)) return targetMs;

        Calendar cal = new GregorianCalendar(tz);
        cal.setTimeInMillis(targetMs);
        int mins = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE);
        int endH = end / 60;
        int endM = end % 60;

        if (start > end) {
            if (mins >= start) {
                cal.add(Calendar.DAY_OF_MONTH, 1);
                cal.set(Calendar.HOUR_OF_DAY, endH);
                cal.set(Calendar.MINUTE, endM);
                cal.set(Calendar.SECOND, 0);
                cal.set(Calendar.MILLISECOND, 0);
                return cal.getTimeInMillis();
            }
            if (mins < end) {
                cal.set(Calendar.HOUR_OF_DAY, endH);
                cal.set(Calendar.MINUTE, endM);
                cal.set(Calendar.SECOND, 0);
                cal.set(Calendar.MILLISECOND, 0);
                return cal.getTimeInMillis();
            }
            return targetMs;
        }
        if (mins >= start && mins < end) {
            cal.set(Calendar.HOUR_OF_DAY, endH);
            cal.set(Calendar.MINUTE, endM);
            cal.set(Calendar.SECOND, 0);
            cal.set(Calendar.MILLISECOND, 0);
            return cal.getTimeInMillis();
        }
        return targetMs;
    }

    static String localDateIso(long ms, TimeZone tz) {
        Calendar cal = new GregorianCalendar(tz);
        cal.setTimeInMillis(ms);
        return String.format(
            Locale.US,
            "%04d-%02d-%02d",
            cal.get(Calendar.YEAR),
            cal.get(Calendar.MONTH) + 1,
            cal.get(Calendar.DAY_OF_MONTH)
        );
    }

    static Long parseIsoTimestampMs(String iso) {
        if (iso == null || iso.isEmpty()) return null;
        String[] patterns = new String[] {
            "yyyy-MM-dd'T'HH:mm:ss.SSSX",
            "yyyy-MM-dd'T'HH:mm:ssX",
            "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",
            "yyyy-MM-dd'T'HH:mm:ss'Z'",
        };
        for (String pattern : patterns) {
            SimpleDateFormat sdf = new SimpleDateFormat(pattern, Locale.US);
            sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
            sdf.setLenient(false);
            ParsePosition pos = new ParsePosition(0);
            Date parsed = sdf.parse(iso, pos);
            if (parsed != null && pos.getIndex() == iso.length()) {
                return parsed.getTime();
            }
        }
        return null;
    }

    // ---- Recurrence math matching src/domain/recurrence.ts ----

    private static long utcDayMs(String iso) {
        int y = Integer.parseInt(iso.substring(0, 4));
        int m = Integer.parseInt(iso.substring(5, 7));
        int d = Integer.parseInt(iso.substring(8, 10));
        Calendar cal = new GregorianCalendar(TimeZone.getTimeZone("UTC"));
        cal.clear();
        cal.set(y, m - 1, d, 0, 0, 0);
        return cal.getTimeInMillis();
    }

    private static String utcMsToIso(long ms) {
        Calendar cal = new GregorianCalendar(TimeZone.getTimeZone("UTC"));
        cal.setTimeInMillis(ms);
        return String.format(
            Locale.US,
            "%04d-%02d-%02d",
            cal.get(Calendar.YEAR),
            cal.get(Calendar.MONTH) + 1,
            cal.get(Calendar.DAY_OF_MONTH)
        );
    }

    private static String addDaysIso(String iso, int days) {
        return utcMsToIso(utcDayMs(iso.substring(0, 10)) + days * DAY_MS);
    }

    private static int daysBetweenIso(String a, String b) {
        return (int) Math.round((utcDayMs(b.substring(0, 10)) - utcDayMs(a.substring(0, 10))) / (double) DAY_MS);
    }

    private static int weekdayOfIso(String iso) {
        Calendar cal = new GregorianCalendar(TimeZone.getTimeZone("UTC"));
        cal.setTimeInMillis(utcDayMs(iso.substring(0, 10)));
        return cal.get(Calendar.DAY_OF_WEEK) - Calendar.SUNDAY; // 0 = Sun .. 6 = Sat
    }

    private static int daysInMonth(int year, int month1) {
        Calendar cal = new GregorianCalendar(TimeZone.getTimeZone("UTC"));
        cal.clear();
        cal.set(year, month1 - 1, 1);
        return cal.getActualMaximum(Calendar.DAY_OF_MONTH);
    }

    private static boolean occursOn(RecurrenceRule rule, String dateIso) {
        String date = dateIso.substring(0, 10);
        String anchor = rule.anchor.substring(0, 10);
        if (date.compareTo(anchor) < 0) return false;
        int n = Math.max(1, rule.interval);
        int ay = Integer.parseInt(anchor.substring(0, 4));
        int am = Integer.parseInt(anchor.substring(5, 7));
        int ad = Integer.parseInt(anchor.substring(8, 10));
        int dy = Integer.parseInt(date.substring(0, 4));
        int dm = Integer.parseInt(date.substring(5, 7));
        int dd = Integer.parseInt(date.substring(8, 10));

        switch (rule.freq) {
            case "daily":
                return daysBetweenIso(anchor, date) % n == 0;
            case "weekly": {
                int dWd = weekdayOfIso(date);
                List<Integer> days = (rule.weekdays != null && !rule.weekdays.isEmpty())
                    ? rule.weekdays
                    : Collections.singletonList(weekdayOfIso(anchor));
                if (!days.contains(dWd)) return false;
                String aWeekStart = addDaysIso(anchor, -weekdayOfIso(anchor));
                String dWeekStart = addDaysIso(date, -dWd);
                return (Math.round(daysBetweenIso(aWeekStart, dWeekStart) / 7.0) % n) == 0;
            }
            case "monthly": {
                int months = (dy - ay) * 12 + (dm - am);
                if (months % n != 0) return false;
                if (rule.nthWeekday != null && rule.nthValue != null) {
                    if (weekdayOfIso(date) != rule.nthWeekday) return false;
                    int nth = rule.nthValue;
                    if (nth > 0) return ((dd + 6) / 7) == nth;
                    int dim = daysInMonth(dy, dm);
                    return dd + 7 * (-nth) > dim && dd + 7 * (-nth - 1) <= dim;
                }
                int want = rule.monthDay != null ? rule.monthDay : ad;
                return dd == Math.min(want, daysInMonth(dy, dm));
            }
            case "yearly": {
                if ((dy - ay) % n != 0) return false;
                int wantMonth = rule.month != null ? rule.month : am;
                if (dm != wantMonth) return false;
                int wantDay = rule.monthDay != null ? rule.monthDay : ad;
                return dd == Math.min(wantDay, daysInMonth(dy, wantMonth));
            }
            default:
                return false;
        }
    }

    private static String nextOccurrence(RecurrenceRule rule, String fromIso) {
        String from = fromIso.substring(0, 10);
        String anchor = rule.anchor.substring(0, 10);
        String cursor = from.compareTo(anchor) < 0 ? anchor : from;
        for (int i = 0; i < 366 * 12; i++) {
            if (occursOn(rule, cursor)) return cursor;
            cursor = addDaysIso(cursor, 1);
        }
        return null;
    }

    static String nextDueAfterCompletion(RecurrenceRule rule, String dueIso, String completedIso) {
        if (rule.afterCompletion) {
            RecurrenceRule restarted = new RecurrenceRule();
            restarted.freq = rule.freq;
            restarted.interval = rule.interval;
            restarted.anchor = completedIso.substring(0, 10);
            restarted.weekdays = rule.weekdays;
            restarted.monthDay = rule.monthDay;
            restarted.nthWeekday = rule.nthWeekday;
            restarted.nthValue = rule.nthValue;
            restarted.month = rule.month;
            restarted.afterCompletion = true;
            return nextOccurrence(restarted, addDaysIso(completedIso, 1));
        }
        String after = dueIso.compareTo(completedIso) > 0 ? dueIso : completedIso;
        return nextOccurrence(rule, addDaysIso(after, 1));
    }

    private static JSONObject unwrapObject(String text) throws JSONException {
        JSONObject env = new JSONObject(text);
        if (env.optInt("v", -1) != 1 || !"none".equals(env.optString("enc", "")) || !env.has("payload")) {
            return null;
        }
        return env.optJSONObject("payload");
    }

    private static String nonEmptyString(JSONObject obj, String key) {
        if (obj == null || !obj.has(key) || obj.isNull(key)) return null;
        String val = obj.optString(key, "");
        return val.isEmpty() ? null : val;
    }
}
