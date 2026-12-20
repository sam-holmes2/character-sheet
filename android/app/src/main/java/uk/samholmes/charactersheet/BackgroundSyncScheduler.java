package uk.samholmes.charactersheet;

import android.content.Context;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import java.util.concurrent.TimeUnit;

/**
 * Battery-safe WorkManager scheduler for periodic Drive notification reconciliation.
 * Runs only when connected and when Drive sync + at least one reconciled reminder category are enabled.
 */
public final class BackgroundSyncScheduler {

    public static final String WORK_NAME = "cs_drive_notify_reconcile";

    private BackgroundSyncScheduler() {}

    public static void syncSchedule(Context context) {
        Context appContext = context.getApplicationContext();
        WorkManager workManager = WorkManager.getInstance(appContext);
        RemoteSheetReconciler.NotifyPrefs prefs = BackgroundSyncStore.getNotifyPrefs(appContext);

        if (!BackgroundSyncStore.isDriveEnabled(appContext) || !prefs.anyReconciledEnabled()) {
            workManager.cancelUniqueWork(WORK_NAME);
            return;
        }

        Constraints constraints = new Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build();

        PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(
            DriveNotificationReconcileWorker.class,
            15,
            TimeUnit.MINUTES,
            5,
            TimeUnit.MINUTES
        )
            .setConstraints(constraints)
            .build();

        workManager.enqueueUniquePeriodicWork(WORK_NAME, ExistingPeriodicWorkPolicy.KEEP, request);
    }
}
