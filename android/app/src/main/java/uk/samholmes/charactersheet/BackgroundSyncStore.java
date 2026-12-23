package uk.samholmes.charactersheet;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Lightweight SharedPreferences store shared between Capacitor plugins and the WorkManager
 * background worker (since WebView IndexedDB/localStorage is unavailable when the app is closed).
 */
public final class BackgroundSyncStore {

    private static final String PREFS_NAME = "CS_BACKGROUND_SYNC";
    private static final String KEY_GOOGLE_AUTHORIZED = "google_authorized";
    private static final String KEY_DRIVE_JOINED = "drive_joined";
    private static final String KEY_DRIVE_ROOT = "drive_root";
    private static final String KEY_NOTIFY_PREFS = "notify_prefs";
    private static final String KEY_WINDDOWN_DISMISSED_DATE = "winddown_dismissed_date";
    private static final String KEY_LAST_DRIVE_STAMP = "last_drive_stamp";
    private static final String KEY_NOTIFY_META = "notify_meta";
    private static final long META_RETENTION_MS = 14L * 86_400_000L;

    private BackgroundSyncStore() {}

    public static final class NotificationMeta {

        public final int id;
        public final String kind;
        public final String questId;
        public final String dateIso;
        public final long atMs;

        public NotificationMeta(int id, String kind, String questId, String dateIso, long atMs) {
            this.id = id;
            this.kind = kind != null ? kind : "";
            this.questId = questId != null ? questId : "";
            this.dateIso = dateIso != null ? dateIso : "";
            this.atMs = atMs;
        }
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static void setGoogleAuthorized(Context context, boolean authorized) {
        prefs(context).edit().putBoolean(KEY_GOOGLE_AUTHORIZED, authorized).apply();
    }

    public static void setDriveState(Context context, boolean joined, String root) {
        SharedPreferences.Editor ed = prefs(context).edit().putBoolean(KEY_DRIVE_JOINED, joined);
        if (joined) {
            ed.putBoolean(KEY_GOOGLE_AUTHORIZED, true);
        }
        if (root != null && !root.trim().isEmpty()) {
            ed.putString(KEY_DRIVE_ROOT, root.trim());
        }
        ed.apply();
    }

    public static boolean isDriveEnabled(Context context) {
        SharedPreferences sp = prefs(context);
        return sp.getBoolean(KEY_GOOGLE_AUTHORIZED, false) && sp.getBoolean(KEY_DRIVE_JOINED, false);
    }

    public static String getDriveRoot(Context context) {
        String root = prefs(context).getString(KEY_DRIVE_ROOT, "Character Sheet");
        return (root == null || root.trim().isEmpty()) ? "Character Sheet" : root.trim();
    }

    public static void saveNotifyConfig(
        Context context,
        RemoteSheetReconciler.NotifyPrefs notifyPrefs,
        String windDownDismissedDate,
        Map<Integer, NotificationMeta> scheduledMeta,
        long nowMs
    ) {
        JSONObject prefsJson = new JSONObject();
        try {
            prefsJson.put("checkInEnabled", notifyPrefs.checkInEnabled);
            prefsJson.put("questsEnabled", notifyPrefs.questsEnabled);
            prefsJson.put("windDownEnabled", notifyPrefs.windDownEnabled);
            prefsJson.put("quietStart", notifyPrefs.quietStart);
            prefsJson.put("quietEnd", notifyPrefs.quietEnd);
        } catch (JSONException ignored) {}

        Map<Integer, NotificationMeta> merged = getNotifyMetaMap(context);
        pruneOldMeta(merged, nowMs);
        if (scheduledMeta != null) {
            merged.putAll(scheduledMeta);
        }

        SharedPreferences.Editor ed = prefs(context)
            .edit()
            .putString(KEY_NOTIFY_PREFS, prefsJson.toString())
            .putString(KEY_WINDDOWN_DISMISSED_DATE, windDownDismissedDate != null ? windDownDismissedDate : "")
            .putString(KEY_NOTIFY_META, serializeMetaMap(merged));
        if (scheduledMeta != null && !scheduledMeta.isEmpty()) {
            ed.remove(KEY_LAST_DRIVE_STAMP);
        }
        ed.apply();
    }

    public static RemoteSheetReconciler.NotifyPrefs getNotifyPrefs(Context context) {
        String raw = prefs(context).getString(KEY_NOTIFY_PREFS, null);
        if (raw == null || raw.isEmpty()) {
            return RemoteSheetReconciler.NotifyPrefs.defaults();
        }
        try {
            JSONObject obj = new JSONObject(raw);
            return new RemoteSheetReconciler.NotifyPrefs(
                obj.optBoolean("checkInEnabled", true),
                obj.optBoolean("questsEnabled", true),
                obj.optBoolean("windDownEnabled", true),
                obj.optString("quietStart", RemoteSheetReconciler.NotifyPrefs.QUIET_START),
                obj.optString("quietEnd", "08:00")
            );
        } catch (JSONException e) {
            return RemoteSheetReconciler.NotifyPrefs.defaults();
        }
    }

    public static String getWindDownDismissedDate(Context context) {
        return prefs(context).getString(KEY_WINDDOWN_DISMISSED_DATE, "");
    }

    public static String getLastDriveStamp(Context context) {
        return prefs(context).getString(KEY_LAST_DRIVE_STAMP, null);
    }

    public static void setLastDriveStamp(Context context, String stamp) {
        prefs(context).edit().putString(KEY_LAST_DRIVE_STAMP, stamp).apply();
    }

    public static Map<Integer, NotificationMeta> getNotifyMetaMap(Context context) {
        Map<Integer, NotificationMeta> out = new HashMap<>();
        String raw = prefs(context).getString(KEY_NOTIFY_META, null);
        if (raw == null || raw.isEmpty()) return out;
        try {
            JSONObject obj = new JSONObject(raw);
            Iterator<String> keys = obj.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                JSONObject item = obj.optJSONObject(k);
                if (item == null) continue;
                try {
                    int id = Integer.parseInt(k);
                    out.put(
                        id,
                        new NotificationMeta(
                            id,
                            item.optString("kind", ""),
                            item.optString("questId", ""),
                            item.optString("dateIso", ""),
                            item.optLong("atMs", 0L)
                        )
                    );
                } catch (NumberFormatException ignored) {}
            }
        } catch (JSONException ignored) {}
        return out;
    }

    public static void saveNotifyMetaMap(Context context, Map<Integer, NotificationMeta> map, long nowMs) {
        Map<Integer, NotificationMeta> copy = new HashMap<>(map);
        pruneOldMeta(copy, nowMs);
        prefs(context).edit().putString(KEY_NOTIFY_META, serializeMetaMap(copy)).apply();
    }

    private static void pruneOldMeta(Map<Integer, NotificationMeta> map, long nowMs) {
        Iterator<Map.Entry<Integer, NotificationMeta>> it = map.entrySet().iterator();
        while (it.hasNext()) {
            NotificationMeta meta = it.next().getValue();
            if (meta.atMs > 0 && nowMs - meta.atMs > META_RETENTION_MS) {
                it.remove();
            }
        }
    }

    private static String serializeMetaMap(Map<Integer, NotificationMeta> map) {
        JSONObject root = new JSONObject();
        for (Map.Entry<Integer, NotificationMeta> e : map.entrySet()) {
            NotificationMeta m = e.getValue();
            JSONObject item = new JSONObject();
            try {
                item.put("kind", m.kind);
                item.put("questId", m.questId);
                item.put("dateIso", m.dateIso);
                item.put("atMs", m.atMs);
                root.put(Integer.toString(e.getKey()), item);
            } catch (JSONException ignored) {}
        }
        return root.toString();
    }
}
