package uz.tarix.test;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

/** Saves only a validated backup to a document explicitly chosen by the user. */
@CapacitorPlugin(name = "TarixBackup")
public class TarixBackupPlugin extends Plugin {
    private static final int MAX_BYTES = 3_000_000;
    private static final String FILE_NAME = "Tarix-testlari-zaxira.json";
    private final ExecutorService writer = Executors.newSingleThreadExecutor();
    private PluginCall pendingCall;
    private byte[] pendingContents;
    private boolean writing;
    private boolean destroyed;

    @PluginMethod
    public void saveBackup(PluginCall call) {
        String contents = call.getString("contents");
        if (contents == null || contents.isEmpty()) {
            reject(call, "backup/invalid-data", "Zaxira fayli formati noto‘g‘ri.");
            return;
        }
        if (contents.length() > MAX_BYTES) {
            reject(call, "backup/too-large", "Zaxira fayli 3 MB dan katta.");
            return;
        }
        byte[] bytes = contents.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > MAX_BYTES) {
            reject(call, "backup/too-large", "Zaxira fayli 3 MB dan katta.");
            return;
        }
        try {
            JSONTokener parser = new JSONTokener(contents);
            Object parsed = parser.nextValue();
            if (!(parsed instanceof JSONObject) || parser.nextClean() != 0) throw new JSONException("Invalid backup");
            JSONObject backup = (JSONObject) parsed;
            JSONObject profile = backup.optJSONObject("profile");
            Object version = backup.opt("version");
            if (!"tarix-testlari-backup".equals(backup.optString("format"))
                || !(version instanceof Number) || ((Number) version).doubleValue() != 2
                || profile == null || !(profile.opt("email") instanceof String)
                || profile.optString("email").trim().isEmpty() || backup.optJSONObject("learning") == null) {
                throw new JSONException("Invalid backup");
            }
        } catch (JSONException error) {
            reject(call, "backup/invalid-data", "Zaxira fayli formati noto‘g‘ri.");
            return;
        }
        // Capacitor otherwise copies the whole payload into the activity state
        // bundle while the document picker is open (Android's bundle is limited).
        call.getData().remove("contents");
        getBridge().executeOnMainThread(() -> {
            if (destroyed || getActivity() == null || getActivity().isFinishing()) {
                reject(call, "backup/cancelled", "Zaxirani saqlash bekor qilindi.");
                return;
            }
            if (pendingCall != null) {
                reject(call, "backup/in-progress", "Avvalgi zaxira saqlanmoqda. Uni yakunlang.");
                return;
            }
            pendingCall = call;
            pendingContents = bytes;
            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("application/json");
            intent.putExtra(Intent.EXTRA_TITLE, FILE_NAME);
            try {
                startActivityForResult(call, intent, "backupDocumentSelected");
            } catch (RuntimeException error) {
                clearPending(call);
                reject(call, "backup/unavailable", "Qurilmada fayl saqlash oynasini ochib bo‘lmadi.");
            }
        });
    }

    @ActivityCallback
    private void backupDocumentSelected(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (destroyed || call != pendingCall || pendingContents == null || result.getResultCode() != Activity.RESULT_OK) {
            clearPending(call);
            reject(call, "backup/cancelled", "Zaxirani saqlash bekor qilindi.");
            return;
        }
        Intent data = result.getData();
        Uri destination = data == null ? null : data.getData();
        if (destination == null || !ContentResolver.SCHEME_CONTENT.equals(destination.getScheme())) {
            clearPending(call);
            reject(call, "backup/write-failed", "Tanlangan joyga zaxira faylini yozib bo‘lmadi.");
            return;
        }
        byte[] bytes = pendingContents;
        pendingContents = null;
        writing = true;
        ContentResolver resolver = getContext().getApplicationContext().getContentResolver();
        writer.execute(() -> {
            try {
                try (OutputStream output = resolver.openOutputStream(destination, "wt")) {
                    if (output == null) throw new IOException("Document provider unavailable");
                    output.write(bytes);
                    output.flush();
                }
                JSObject saved = new JSObject();
                saved.put("saved", true);
                saved.put("bytes", bytes.length);
                // The system may add a suffix or the user may edit the proposed
                // filename, so report its actual name when the provider has one.
                try (Cursor cursor = resolver.query(destination, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
                    if (cursor != null && cursor.moveToFirst()) saved.put("fileName", cursor.getString(0));
                } catch (RuntimeException ignored) {
                    // The successfully closed stream is sufficient for success.
                }
                getBridge().executeOnMainThread(() -> {
                    clearPending(call);
                    call.resolve(saved);
                });
            } catch (IOException | RuntimeException error) {
                getBridge().executeOnMainThread(() -> {
                    clearPending(call);
                    reject(call, "backup/write-failed", "Zaxira fayli saqlanmadi. Boshqa joyni tanlab, qayta urinib ko‘ring.");
                });
            }
        });
    }

    private void clearPending(PluginCall call) {
        if (pendingCall != call) return;
        pendingCall = null;
        pendingContents = null;
        writing = false;
    }

    private static void reject(PluginCall call, String code, String message) {
        call.reject(message, code);
    }

    @Override
    protected Bundle saveInstanceState() {
        // A restarted process must request a new export, never write an empty or
        // partially restored backup. No personal data is put in the saved bundle.
        return null;
    }

    @Override
    protected void handleOnDestroy() {
        destroyed = true;
        if (pendingCall != null && !writing) {
            PluginCall call = pendingCall;
            clearPending(call);
            reject(call, "backup/cancelled", "Zaxirani saqlash bekor qilindi.");
        }
        // Let an already started write finish and close its stream normally.
        writer.shutdown();
        super.handleOnDestroy();
    }
}
