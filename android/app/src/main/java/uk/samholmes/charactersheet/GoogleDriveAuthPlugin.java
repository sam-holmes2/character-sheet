package uk.samholmes.charactersheet;

import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.ClearTokenRequest;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.Scope;
import java.util.Collections;

/** Hands the web layer a short-lived Google Drive token (files this app made, nothing else). */
@CapacitorPlugin(name = "GoogleDriveAuth")
public class GoogleDriveAuthPlugin extends Plugin {

    private static final String DRIVE_FILE = "https://www.googleapis.com/auth/drive.file";

    private ActivityResultLauncher<IntentSenderRequest> consent;
    private PluginCall waiting;

    @Override
    public void load() {
        consent = bridge.registerForActivityResult(
            new ActivityResultContracts.StartIntentSenderForResult(),
            this::onConsent
        );
    }

    @PluginMethod
    public void authorize(PluginCall call) {
        boolean interactive = Boolean.TRUE.equals(call.getBoolean("interactive", false));
        AuthorizationRequest request = AuthorizationRequest.builder()
            .setRequestedScopes(Collections.singletonList(new Scope(DRIVE_FILE)))
            .build();
        Identity.getAuthorizationClient(getActivity())
            .authorize(request)
            .addOnSuccessListener(result -> {
                if (!result.hasResolution()) {
                    BackgroundSyncStore.setGoogleAuthorized(getContext(), true);
                    BackgroundSyncScheduler.syncSchedule(getContext());
                    finish(call, result);
                } else if (!interactive || result.getPendingIntent() == null) {
                    BackgroundSyncStore.setGoogleAuthorized(getContext(), false);
                    BackgroundSyncScheduler.syncSchedule(getContext());
                    call.reject("Sign in to Google Drive to sync", "SIGN_IN_NEEDED");
                } else if (waiting != null) {
                    call.reject("Google sign-in is already open", "BUSY");
                } else {
                    waiting = call;
                    consent.launch(new IntentSenderRequest.Builder(result.getPendingIntent().getIntentSender()).build());
                }
            })
            .addOnFailureListener(e -> call.reject("Google sign-in failed: " + e.getMessage(), "FAILED"));
    }

    @PluginMethod
    public void clearToken(PluginCall call) {
        String token = call.getString("token");
        if (token == null) {
            call.reject("token is required");
            return;
        }
        Identity.getAuthorizationClient(getActivity())
            .clearToken(ClearTokenRequest.builder().setToken(token).build())
            .addOnSuccessListener(done -> call.resolve())
            .addOnFailureListener(e -> call.reject(e.getMessage()));
    }

    private void onConsent(ActivityResult activityResult) {
        PluginCall call = waiting;
        waiting = null;
        if (call == null) return;
        try {
            finish(call, Identity.getAuthorizationClient(getActivity()).getAuthorizationResultFromIntent(activityResult.getData()));
        } catch (ApiException e) {
            call.reject("Google sign-in was closed or refused (" + e.getStatusCode() + ")", "FAILED");
        }
    }

    private void finish(PluginCall call, AuthorizationResult result) {
        String token = result.getAccessToken();
        if (token == null) {
            call.reject("Google returned no access token", "FAILED");
            return;
        }
        BackgroundSyncStore.setGoogleAuthorized(getContext(), true);
        BackgroundSyncScheduler.syncSchedule(getContext());
        JSObject out = new JSObject();
        out.put("accessToken", token);
        call.resolve(out);
    }
}
