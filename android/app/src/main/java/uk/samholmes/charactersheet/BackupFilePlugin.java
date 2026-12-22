package uk.samholmes.charactersheet;

import android.net.Uri;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** Saves a backup wherever the player picks (Downloads, Drive), so it outlives the app. Needs no permission. */
@CapacitorPlugin(name = "BackupFile")
public class BackupFilePlugin extends Plugin {

    private ActivityResultLauncher<String> picker;
    private PluginCall waiting;

    @Override
    public void load() {
        picker = bridge.registerForActivityResult(
            new ActivityResultContracts.CreateDocument("application/json"),
            this::onPicked
        );
    }

    @PluginMethod
    public void save(PluginCall call) {
        if (call.getString("json") == null || call.getString("filename") == null) {
            call.reject("Nothing to save");
        } else if (waiting != null) {
            call.reject("A save is already open");
        } else {
            waiting = call;
            picker.launch(call.getString("filename"));
        }
    }

    private void onPicked(Uri uri) {
        PluginCall call = waiting;
        waiting = null;
        if (call == null) return;
        if (uri == null) {
            finish(call, false);
            return;
        }
        // Drive can be slow to accept a file, so never write on the screen's own thread.
        getBridge().execute(() -> {
            try (OutputStream out = getContext().getContentResolver().openOutputStream(uri, "wt")) {
                if (out == null) throw new IOException("the chosen place did not open");
                out.write(call.getString("json").getBytes(StandardCharsets.UTF_8));
            } catch (Exception e) {
                call.reject("The file could not be written: " + e.getMessage());
                return;
            }
            finish(call, true);
        });
    }

    private static void finish(PluginCall call, boolean saved) {
        JSObject result = new JSObject();
        result.put("saved", saved);
        call.resolve(result);
    }
}
