package uk.samholmes.charactersheet;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import com.capacitorjs.plugins.localnotifications.LocalNotification;
import com.capacitorjs.plugins.localnotifications.LocalNotificationRestoreReceiver;
import com.capacitorjs.plugins.localnotifications.NotificationStorage;
import java.util.HashMap;
import java.util.Map;
import java.util.TimeZone;

/** Puts waiting notifications back after a restart or app update, without a pile of ones long missed. */
public class ReminderRestoreReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        NotificationStorage storage = new NotificationStorage(context);
        Map<Integer, Long> waiting = new HashMap<>();
        for (String id : storage.getSavedNotificationIds()) {
            LocalNotification saved = storage.getSavedNotification(id);
            if (saved == null || saved.getSchedule() == null || saved.getSchedule().getAt() == null) continue;
            waiting.put(saved.getId(), saved.getSchedule().getAt().getTime());
        }
        for (int id : NotificationIds.missedAndStale(waiting, System.currentTimeMillis(), TimeZone.getDefault())) {
            storage.deleteNotification(Integer.toString(id));
        }
        new LocalNotificationRestoreReceiver().onReceive(context, intent);
    }
}
