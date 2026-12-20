package uk.samholmes.charactersheet;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationManagerCompat;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import com.capacitorjs.plugins.localnotifications.LocalNotification;
import com.capacitorjs.plugins.localnotifications.NotificationStorage;
import com.capacitorjs.plugins.localnotifications.TimedNotificationPublisher;
import com.getcapacitor.JSObject;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.ClearTokenRequest;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.common.api.Scope;
import com.google.android.gms.tasks.Tasks;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * Background WorkManager worker that silently checks Google Drive op shards/checkpoint when
 * Character Sheet is closed and cancels stale pending and delivered reminders.
 */
public class DriveNotificationReconcileWorker extends Worker {

    private static final String DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
    private static final long AUTH_TIMEOUT_SECONDS = 15L;

    public DriveNotificationReconcileWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context context = getApplicationContext();
        if (!BackgroundSyncStore.isDriveEnabled(context)) {
            BackgroundSyncScheduler.syncSchedule(context);
            return Result.success();
        }

        RemoteSheetReconciler.NotifyPrefs prefs = BackgroundSyncStore.getNotifyPrefs(context);
        NotificationStorage storage = new NotificationStorage(context);
        NotificationManager notificationManager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        Map<Integer, BackgroundSyncStore.NotificationMeta> metaMap = BackgroundSyncStore.getNotifyMetaMap(context);

        long nowMs = System.currentTimeMillis();
        TimeZone tz = TimeZone.getDefault();

        List<RemoteSheetReconciler.PendingCandidate> pending = collectPending(storage, metaMap, tz);
        List<RemoteSheetReconciler.DeliveredCandidate> delivered = collectDelivered(notificationManager, metaMap);

        if (!prefs.anyReconciledEnabled()) {
            for (RemoteSheetReconciler.PendingCandidate p : pending) {
                cancelPendingNotification(context, storage, p.id);
            }
            for (RemoteSheetReconciler.DeliveredCandidate d : delivered) {
                cancelDeliveredNotification(context, d.tag, d.id);
            }
            BackgroundSyncScheduler.syncSchedule(context);
            return Result.success();
        }

        // Persist any metadata discovered from NOTIFICATION_STORE before notifications fire.
        BackgroundSyncStore.saveNotifyMetaMap(context, metaMap, nowMs);

        // Battery safety: skip Play Services + Drive calls if nothing is pending or delivered.
        if (pending.isEmpty() && delivered.isEmpty()) {
            return Result.success();
        }

        final String initialToken;
        try {
            initialToken = requestSilentToken(context);
        } catch (AuthResolutionRequiredException e) {
            // Consent/sign-in cannot be requested in background; wait until next interactive launch.
            return Result.success();
        } catch (TransientAuthException e) {
            return Result.retry();
        }

        if (initialToken == null) {
            return Result.success();
        }

        DriveOpReader reader = new DriveOpReader(
            new DriveOpReader.TokenProvider() {
                private String cached = initialToken;

                @Override
                public String getToken() throws Exception {
                    if (cached != null) {
                        String tok = cached;
                        cached = null;
                        return tok;
                    }
                    return requestSilentToken(context);
                }

                @Override
                public void clearToken(String token) throws Exception {
                    if (token == null || token.isEmpty()) return;
                    try {
                        Tasks.await(
                            Identity.getAuthorizationClient(context)
                                .clearToken(ClearTokenRequest.builder().setToken(token).build()),
                            AUTH_TIMEOUT_SECONDS,
                            TimeUnit.SECONDS
                        );
                    } catch (InterruptedException ie) {
                        Thread.currentThread().interrupt();
                        throw ie;
                    }
                }
            }
        );

        DriveOpReader.DriveSnapshot snapshot;
        try {
            snapshot = reader.fetchSnapshot(
                BackgroundSyncStore.getDriveRoot(context),
                BackgroundSyncStore.getLastDriveStamp(context),
                nowMs
            );
        } catch (AuthResolutionRequiredException e) {
            return Result.success();
        } catch (DriveOpReader.DriveApiException e) {
            if (e.status == 401 || e.status == 403 || e.status == 404) {
                return Result.success();
            }
            return Result.retry();
        } catch (IOException e) {
            return Result.retry();
        } catch (Exception e) {
            return Result.success();
        }

        if (!snapshot.changed) {
            return Result.success();
        }

        RemoteSheetReconciler.SheetState state = RemoteSheetReconciler.buildState(
            snapshot.checkpointJson,
            snapshot.shardTexts
        );
        RemoteSheetReconciler.ReconcileResult result = RemoteSheetReconciler.findStaleNotifications(
            state,
            pending,
            delivered,
            prefs,
            nowMs,
            tz,
            BackgroundSyncStore.getWindDownDismissedDate(context)
        );

        for (Integer id : result.cancelPendingIds) {
            cancelPendingNotification(context, storage, id);
            metaMap.remove(id);
        }
        for (RemoteSheetReconciler.DeliveredCandidate d : result.cancelDelivered) {
            cancelDeliveredNotification(context, d.tag, d.id);
            metaMap.remove(d.id);
        }

        BackgroundSyncStore.saveNotifyMetaMap(context, metaMap, nowMs);
        BackgroundSyncStore.setLastDriveStamp(context, snapshot.driveStamp);
        return Result.success();
    }

    private static List<RemoteSheetReconciler.PendingCandidate> collectPending(
        NotificationStorage storage,
        Map<Integer, BackgroundSyncStore.NotificationMeta> metaMap,
        TimeZone tz
    ) {
        List<RemoteSheetReconciler.PendingCandidate> out = new ArrayList<>();
        List<LocalNotification> saved = storage.getSavedNotifications();
        for (LocalNotification ln : saved) {
            Integer idObj = ln.getId();
            if (idObj == null) continue;
            int id = idObj;
            if (!NotificationIds.isReconciledNotificationId(id)) continue;

            JSObject extra = ln.getExtra();
            String kind = extra != null ? extra.optString("kind", "") : "";
            String questId = extra != null ? extra.optString("questId", "") : "";
            long atMs = (ln.getSchedule() != null && ln.getSchedule().getAt() != null)
                ? ln.getSchedule().getAt().getTime()
                : 0L;

            BackgroundSyncStore.NotificationMeta existingMeta = metaMap.get(id);
            if (kind.isEmpty() && existingMeta != null) kind = existingMeta.kind;
            if (questId.isEmpty() && existingMeta != null) questId = existingMeta.questId;

            String dateIso = (existingMeta != null && !existingMeta.dateIso.isEmpty())
                ? existingMeta.dateIso
                : (atMs > 0 ? RemoteSheetReconciler.localDateIso(atMs, tz) : "");

            if (!kind.isEmpty() || !questId.isEmpty()) {
                metaMap.put(id, new BackgroundSyncStore.NotificationMeta(id, kind, questId, dateIso, atMs));
            }
            out.add(new RemoteSheetReconciler.PendingCandidate(id, kind, questId, dateIso, atMs));
        }
        return out;
    }

    private static List<RemoteSheetReconciler.DeliveredCandidate> collectDelivered(
        NotificationManager notificationManager,
        Map<Integer, BackgroundSyncStore.NotificationMeta> metaMap
    ) {
        if (notificationManager == null) return Collections.emptyList();
        StatusBarNotification[] active = notificationManager.getActiveNotifications();
        if (active == null || active.length == 0) return Collections.emptyList();
        List<RemoteSheetReconciler.DeliveredCandidate> out = new ArrayList<>();
        for (StatusBarNotification sbn : active) {
            int id = sbn.getId();
            if (!NotificationIds.isReconciledNotificationId(id)) continue;
            BackgroundSyncStore.NotificationMeta meta = metaMap.get(id);
            String kind = meta != null ? meta.kind : defaultKindForId(id);
            String questId = meta != null ? meta.questId : "";
            String dateIso = meta != null ? meta.dateIso : "";
            out.add(new RemoteSheetReconciler.DeliveredCandidate(id, sbn.getTag(), kind, questId, dateIso));
        }
        return out;
    }

    private static String defaultKindForId(int id) {
        if (id == NotificationIds.CHECKIN_NOTIFICATION_ID) return "checkin";
        if (id == NotificationIds.WINDDOWN_NOTIFICATION_ID) return "activity-menu";
        return "quest";
    }

    private static void cancelPendingNotification(Context context, NotificationStorage storage, int id) {
        Intent intent = new Intent(context, TimedNotificationPublisher.class);
        int flags = PendingIntent.FLAG_NO_CREATE;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            flags |= PendingIntent.FLAG_MUTABLE;
        }
        PendingIntent pi = PendingIntent.getBroadcast(context, id, intent, flags);
        if (pi != null) {
            AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (alarmManager != null) {
                alarmManager.cancel(pi);
            }
            pi.cancel();
        }
        storage.deleteNotification(Integer.toString(id));
        NotificationManagerCompat.from(context).cancel(id);
    }

    private static void cancelDeliveredNotification(Context context, String tag, int id) {
        NotificationManagerCompat nm = NotificationManagerCompat.from(context);
        if (tag == null) {
            nm.cancel(id);
        } else {
            nm.cancel(tag, id);
        }
    }

    private static String requestSilentToken(Context context)
        throws AuthResolutionRequiredException, TransientAuthException {
        AuthorizationRequest request = AuthorizationRequest.builder()
            .setRequestedScopes(Collections.singletonList(new Scope(DRIVE_FILE_SCOPE)))
            .build();
        try {
            AuthorizationResult result = Tasks.await(
                Identity.getAuthorizationClient(context).authorize(request),
                AUTH_TIMEOUT_SECONDS,
                TimeUnit.SECONDS
            );
            if (result.hasResolution() || result.getAccessToken() == null) {
                throw new AuthResolutionRequiredException();
            }
            return result.getAccessToken();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new TransientAuthException(e);
        } catch (TimeoutException e) {
            throw new TransientAuthException(e);
        } catch (ExecutionException e) {
            Throwable cause = e.getCause();
            if (cause instanceof ApiException) {
                int code = ((ApiException) cause).getStatusCode();
                if (
                    code == CommonStatusCodes.NETWORK_ERROR ||
                    code == CommonStatusCodes.TIMEOUT ||
                    code == CommonStatusCodes.INTERRUPTED
                ) {
                    throw new TransientAuthException(cause);
                }
                throw new AuthResolutionRequiredException();
            }
            throw new TransientAuthException(cause != null ? cause : e);
        }
    }

    private static final class AuthResolutionRequiredException extends Exception {}

    private static final class TransientAuthException extends Exception {
        TransientAuthException(Throwable cause) {
            super(cause);
        }
    }
}
