package uk.samholmes.charactersheet;

import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(GoogleDriveAuthPlugin.class);
        registerPlugin(BackgroundSyncPlugin.class);
        registerPlugin(BackupFilePlugin.class);
        super.onCreate(savedInstanceState);
        keepPageAboveKeyboard();
    }

    /**
     * From Android 15 the system draws the app edge to edge and leaves the keyboard on top of the page.
     * Capacitor's own handler makes room for the system bars only, so this one replaces it and adds the keyboard.
     * Older versions already resize the page, through adjustResize in the manifest.
     */
    private void keepPageAboveKeyboard() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) return;
        View page = getBridge().getWebView();
        ViewCompat.setOnApplyWindowInsetsListener(page, (view, windowInsets) -> {
            Insets room = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime()
            );
            ViewGroup.MarginLayoutParams margins = (ViewGroup.MarginLayoutParams) view.getLayoutParams();
            margins.setMargins(room.left, room.top, room.right, room.bottom);
            view.setLayoutParams(margins);
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(page);
    }
}
