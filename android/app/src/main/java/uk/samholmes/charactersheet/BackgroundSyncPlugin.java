package uk.samholmes.charactersheet;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.HashMap;
import java.util.Map;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Bridges Drive sync readiness and notification preferences/metadata to native WorkManager
 * background notification reconciliation.
 */
@CapacitorPlugin(name = "BackgroundSync")
public class BackgroundSyncPlugin extends Plugin {

    @PluginMethod
    public void setDriveState(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        String root = call.getString("root");
        BackgroundSyncStore.setDriveState(getContext(), enabled, root);
        BackgroundSyncScheduler.syncSchedule(getContext());
        call.resolve();
    }

    @PluginMethod
    public void configureNotifications(PluginCall call) {
        JSObject prefsObj = call.getObject("prefs");
        RemoteSheetReconciler.NotifyPrefs prefs = prefsObj != null
            ? new RemoteSheetReconciler.NotifyPrefs(
                prefsObj.optBoolean("checkInEnabled", true),
                prefsObj.optBoolean("questsEnabled", true),
                prefsObj.optBoolean("windDownEnabled", true),
                prefsObj.optString("quietStart", RemoteSheetReconciler.NotifyPrefs.QUIET_START),
                prefsObj.optString("quietEnd", "08:00")
            )
            : RemoteSheetReconciler.NotifyPrefs.defaults();

        String windDownDismissedDate = call.getString("windDownDismissedDate", "");
        Map<Integer, BackgroundSyncStore.NotificationMeta> scheduledMeta = new HashMap<>();
        JSArray scheduled = call.getArray("scheduled");
        if (scheduled != null) {
            for (int i = 0; i < scheduled.length(); i++) {
                try {
                    JSONObject item = scheduled.getJSONObject(i);
                    int id = item.optInt("id", -1);
                    if (!NotificationIds.isReconciledNotificationId(id)) continue;
                    scheduledMeta.put(
                        id,
                        new BackgroundSyncStore.NotificationMeta(
                            id,
                            item.optString("kind", ""),
                            item.optString("questId", ""),
                            item.optString("dateIso", ""),
                            item.optLong("atMs", 0L)
                        )
                    );
                } catch (JSONException ignored) {}
            }
        }

        BackgroundSyncStore.saveNotifyConfig(
            getContext(),
            prefs,
            windDownDismissedDate,
            scheduledMeta,
            System.currentTimeMillis()
        );
        BackgroundSyncScheduler.syncSchedule(getContext());
        call.resolve();
    }
}
