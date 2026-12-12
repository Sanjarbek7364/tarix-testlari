package uz.tarix.test;

import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

/** User-initiated, authenticated same-package APK updates; never silent installs. */
@CapacitorPlugin(name = "TarixApkUpdater")
public class TarixApkUpdaterPlugin extends Plugin {
    private static final long DOWNLOAD_LIMIT_MS = 300000;
    private static final int MAX_ENVELOPE_BYTES = 100000;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicBoolean busy = new AtomicBoolean();
    private final AtomicBoolean cancelled = new AtomicBoolean();
    private final AtomicReference<HttpURLConnection> activeConnection = new AtomicReference<>();
    private volatile boolean destroyed;
    private volatile boolean permissionPending;

    private static final class UpdateFailure extends Exception {
        final String code;
        UpdateFailure(String code, String message) { super(message); this.code = code; }
    }
    private static final class Release {
        String packageName, channel, versionName, sha256, url, notes;
        long versionCode, bytes;
        int minSdk;
    }
    private interface Work { JSObject run() throws Exception; }

    @PluginMethod
    public void checkStatus(PluginCall call) {
        run(call, () -> {
            Release release = fetchRelease();
            PackageInfo installed = installedPackage();
            JSObject status = status(release, installed);
            if (release.versionCode > versionCode(installed) && release.minSdk > Build.VERSION.SDK_INT) {
                throw failure("unsupported-android", "Yangi versiya telefoningizdagi Android versiyasini qo‘llab-quvvatlamaydi.");
            }
            return status;
        });
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        if (!begin(call)) return;
        execute(call, () -> {
            File partial = null;
            try {
                Release release = fetchRelease();
                PackageInfo installed = installedPackage();
                if (release.versionCode <= versionCode(installed)) { complete(call, status(release, installed)); return; }
                if (release.minSdk > Build.VERSION.SDK_INT) throw failure("unsupported-android", "Yangi versiya telefoningizdagi Android versiyasini qo‘llab-quvvatlamaydi.");
                if (!getContext().getPackageManager().canRequestPackageInstalls()) {
                    JSObject permission = status(release, installed); permission.put("status", "permissionRequired"); complete(call, permission); return;
                }
                File directory = new File(getContext().getCacheDir(), "apk-updates");
                if (!directory.isDirectory() && !directory.mkdirs()) throw failure("storage", "Yangilanish uchun joy tayyorlab bo‘lmadi.");
                File apk = new File(directory, "tarix-" + release.versionCode + "-" + release.sha256.substring(0, 16) + ".apk");
                if (!matchesFile(apk, release)) {
                    if (directory.getUsableSpace() < release.bytes + 1024 * 1024) throw failure("storage", "Telefonda yangilanish uchun bo‘sh joy yetarli emas.");
                    partial = new File(directory, "download.part");
                    download(release, partial);
                    validateArchive(partial, release);
                    checkCancelled();
                    if (apk.exists() && !apk.delete()) throw failure("storage", "Avvalgi yuklanmani almashtirib bo‘lmadi.");
                    if (!partial.renameTo(apk)) throw failure("storage", "Yangilanish faylini saqlab bo‘lmadi.");
                    partial = null;
                } else validateArchive(apk, release);
                checkCancelled();
                // Recheck the installed package immediately before handing off.
                if (release.versionCode <= versionCode(installedPackage())) { complete(call, status(release, installedPackage())); return; }
                progress("ready", release.bytes, release.bytes);
                File verifiedApk = apk;
                getBridge().executeOnMainThread(() -> openInstaller(call, release, verifiedApk));
            } catch (Exception error) { fail(call, error); }
            finally { if (partial != null && partial.exists()) partial.delete(); }
        });
    }

    @PluginMethod
    public void requestInstallPermission(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            if (destroyed || getActivity() == null || getActivity().isFinishing()) { reject(call, "cancelled", "Yangilash bekor qilindi."); return; }
            if (getContext().getPackageManager().canRequestPackageInstalls()) { permissionResult(call); return; }
            if (permissionPending || busy.get()) { reject(call, "busy", "Avvalgi yangilash amali yakunlanishini kuting."); return; }
            permissionPending = true;
            Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
            try { startActivityForResult(call, intent, "installPermissionReturned"); }
            catch (RuntimeException error) { permissionPending = false; reject(call, "permission-settings", "O‘rnatish ruxsati oynasini ochib bo‘lmadi."); }
        });
    }

    @ActivityCallback
    private void installPermissionReturned(PluginCall call, ActivityResult result) {
        permissionPending = false;
        if (call != null) permissionResult(call);
    }

    private void permissionResult(PluginCall call) {
        JSObject result = new JSObject();
        boolean allowed = getContext().getPackageManager().canRequestPackageInstalls();
        result.put("allowed", allowed);
        result.put("status", allowed ? "permissionGranted" : "permissionRequired");
        call.resolve(result);
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        cancelled.set(true);
        HttpURLConnection connection = activeConnection.getAndSet(null);
        if (connection != null) connection.disconnect();
        JSObject result = new JSObject(); result.put("cancelled", true); call.resolve(result);
    }

    private boolean begin(PluginCall call) {
        if (destroyed) { reject(call, "cancelled", "Yangilash bekor qilindi."); return false; }
        if (permissionPending || !busy.compareAndSet(false, true)) { reject(call, "busy", "Avvalgi yangilash amali yakunlanishini kuting."); return false; }
        cancelled.set(false);
        return true;
    }

    private void run(PluginCall call, Work action) {
        if (!begin(call)) return;
        execute(call, () -> { try { complete(call, action.run()); } catch (Exception error) { fail(call, error); } });
    }

    private void execute(PluginCall call, Runnable action) {
        try { worker.execute(action); }
        catch (RuntimeException error) { busy.set(false); reject(call, "cancelled", "Yangilash bekor qilindi."); }
    }

    private void complete(PluginCall call, JSObject result) {
        busy.set(false);
        call.resolve(result);
    }

    private void fail(PluginCall call, Exception error) {
        busy.set(false);
        if (cancelled.get() || destroyed) reject(call, "cancelled", "Yangilash bekor qilindi.");
        else if (error instanceof UpdateFailure) call.reject(error.getMessage(), ((UpdateFailure) error).code);
        else reject(call, "network", "Yangilanishni yuklab bo‘lmadi. Internetni tekshirib, qayta urinib ko‘ring.");
    }

    private void openInstaller(PluginCall call, Release release, File file) {
        try {
            checkCancelled();
            if (getActivity() == null || getActivity().isFinishing()) throw failure("cancelled", "Yangilash bekor qilindi.");
            if (!getContext().getPackageManager().canRequestPackageInstalls()) {
                JSObject result = status(release, installedPackage()); result.put("status", "permissionRequired"); complete(call, result); return;
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            Intent intent = new Intent(Intent.ACTION_INSTALL_PACKAGE);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            intent.setClipData(ClipData.newRawUri("Tarix APK update", uri));
            intent.putExtra(Intent.EXTRA_INSTALLER_PACKAGE_NAME, getContext().getPackageName());
            getActivity().startActivity(intent);
            JSObject result = status(release, installedPackage()); result.put("status", "installerOpened");
            // Android still requires its own user confirmation and verification.
            complete(call, result);
        } catch (Exception error) {
            if (error instanceof UpdateFailure) fail(call, error);
            else { busy.set(false); reject(call, "installer", "Android o‘rnatish oynasini ochib bo‘lmadi. Qayta urinib ko‘ring."); }
        }
    }

    private Release fetchRelease() throws Exception {
        progress("checking", 0, 0);
        String address = ApkUpdatePolicy.MANIFEST_URL + "?t=" + System.currentTimeMillis();
        HttpURLConnection connection = connect(address);
        long started = SystemClock.elapsedRealtime();
        try {
            int status = connection.getResponseCode();
            if (status == 404) throw failure("not-published", "APK yangilanishi hozircha e’lon qilinmagan.");
            if (status != 200) throw failure("network", "Yangilanish serveridan javob olinmadi. Qayta urinib ko‘ring.");
            if (connection.getContentLengthLong() > MAX_ENVELOPE_BYTES) throw failure("untrusted-manifest", "Yangilanish ma’lumoti noto‘g‘ri.");
            byte[] raw;
            try (InputStream input = connection.getInputStream(); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[4096]; int count;
                while ((count = input.read(buffer)) != -1) {
                    checkCancelled();
                    if (SystemClock.elapsedRealtime() - started > 30000) throw failure("timeout", "Yangilanishni tekshirish vaqti tugadi. Qayta urinib ko‘ring.");
                    if (output.size() + count > MAX_ENVELOPE_BYTES) throw failure("untrusted-manifest", "Yangilanish ma’lumoti noto‘g‘ri.");
                    output.write(buffer, 0, count);
                }
                raw = output.toByteArray();
            }
            try {
                JSONObject envelope = json(new String(raw, StandardCharsets.UTF_8));
                exactKeys(envelope, "algorithm", "keyId", "payload", "signature");
                if (!ApkUpdatePolicy.ALGORITHM.equals(string(envelope, "algorithm")) || !ApkUpdatePolicy.KEY_ID.equals(string(envelope, "keyId"))) throw new JSONException("Wrong signing key");
                byte[] payload = ApkUpdatePolicy.verifySignedPayload(string(envelope, "payload"), string(envelope, "signature"));
                JSONObject data = json(new String(payload, StandardCharsets.UTF_8));
                exactKeys(data, "format", "kind", "keyId", "packageName", "channel", "versionName", "versionCode", "bytes", "sha256", "url", "minSdk", "notes");
                if (integer(data, "format", 1, 1) != 1 || !"android-apk".equals(string(data, "kind")) || !ApkUpdatePolicy.KEY_ID.equals(string(data, "keyId"))) throw new JSONException("Wrong release kind");
                Release release = new Release();
                release.packageName = string(data, "packageName"); release.channel = string(data, "channel");
                release.versionName = string(data, "versionName"); release.versionCode = integer(data, "versionCode", 1, Integer.MAX_VALUE);
                release.bytes = integer(data, "bytes", 1, ApkUpdatePolicy.MAX_APK_BYTES); release.sha256 = string(data, "sha256");
                release.url = string(data, "url"); release.minSdk = (int) integer(data, "minSdk", 26, 100); release.notes = string(data, "notes");
                if (!ApkUpdatePolicy.validPackageChannel(release.packageName, release.channel) || !getContext().getPackageName().equals(release.packageName)
                    || !ApkUpdatePolicy.validVersionName(release.versionName) || !ApkUpdatePolicy.validArtifact(release.bytes, release.sha256)
                    || !ApkUpdatePolicy.validApkUrl(release.url, release.versionCode) || release.notes.length() > 4000) throw new JSONException("Invalid APK release fields");
                return release;
            } catch (Exception error) { throw failure("untrusted-manifest", "Yangilanish imzosi yoki ma’lumoti tasdiqlanmadi. Yuklash to‘xtatildi."); }
        } finally { activeConnection.compareAndSet(connection, null); connection.disconnect(); }
    }

    private HttpURLConnection connect(String address) throws Exception {
        checkCancelled();
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(15000); connection.setReadTimeout(15000);
        connection.setUseCaches(false);
        connection.setRequestProperty("Accept-Encoding", "identity");
        connection.setRequestProperty("Cache-Control", "no-cache");
        activeConnection.set(connection);
        if (cancelled.get()) { connection.disconnect(); throw failure("cancelled", "Yangilash bekor qilindi."); }
        return connection;
    }

    private void download(Release release, File partial) throws Exception {
        if (!ApkUpdatePolicy.validApkUrl(release.url, release.versionCode)) throw failure("download-url", "Yangilanish manzili tasdiqlanmadi.");
        HttpURLConnection connection = connect(release.url);
        long started = SystemClock.elapsedRealtime(), received = 0, lastProgress = 0;
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try {
            if (connection.getResponseCode() != 200) throw failure("network", "APK faylini yuklab bo‘lmadi. Qayta urinib ko‘ring.");
            long declared = connection.getContentLengthLong();
            if (declared >= 0 && declared != release.bytes) throw failure("invalid-apk", "APK hajmi e’lon qilingan yangilanishga mos kelmadi.");
            progress("downloading", 0, release.bytes);
            try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(partial, false)) {
                byte[] buffer = new byte[65536]; int count;
                while ((count = input.read(buffer)) != -1) {
                    checkCancelled();
                    if (SystemClock.elapsedRealtime() - started > DOWNLOAD_LIMIT_MS) throw failure("timeout", "Yuklash vaqti tugadi. Internetni tekshirib, qayta urinib ko‘ring.");
                    received += count;
                    if (received > release.bytes || received > ApkUpdatePolicy.MAX_APK_BYTES) throw failure("invalid-apk", "APK hajmi noto‘g‘ri. Yuklash to‘xtatildi.");
                    digest.update(buffer, 0, count); output.write(buffer, 0, count);
                    if (SystemClock.elapsedRealtime() - lastProgress >= 200) { progress("downloading", received, release.bytes); lastProgress = SystemClock.elapsedRealtime(); }
                }
                output.flush(); output.getFD().sync();
            }
            if (received != release.bytes || !ApkUpdatePolicy.hasExpectedDigest(digest.digest(), release.sha256)) throw failure("invalid-apk", "APK tekshiruvdan o‘tmadi. Fayl o‘rnatilmaydi; qayta yuklab ko‘ring.");
            progress("verifying", received, release.bytes);
        } finally { activeConnection.compareAndSet(connection, null); connection.disconnect(); }
    }

    private boolean matchesFile(File file, Release release) throws Exception {
        if (!file.isFile() || file.length() != release.bytes) return false;
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (FileInputStream input = new FileInputStream(file)) {
            byte[] buffer = new byte[65536]; int count;
            while ((count = input.read(buffer)) != -1) { checkCancelled(); digest.update(buffer, 0, count); }
        }
        return ApkUpdatePolicy.hasExpectedDigest(digest.digest(), release.sha256);
    }

    private void validateArchive(File file, Release release) throws Exception {
        PackageManager manager = getContext().getPackageManager();
        PackageInfo archive = manager.getPackageArchiveInfo(file.getAbsolutePath(), signingFlags());
        PackageInfo installed = installedPackage();
        if (archive == null || !installed.packageName.equals(archive.packageName) || !release.packageName.equals(archive.packageName)
            || versionCode(archive) != release.versionCode || versionCode(archive) <= versionCode(installed)
            || !release.versionName.equals(archive.versionName) || archive.applicationInfo == null
            || archive.applicationInfo.minSdkVersion != release.minSdk || archive.applicationInfo.minSdkVersion > Build.VERSION.SDK_INT) {
            throw failure("incompatible-apk", "Bu APK joriy ilovangiz uchun mos yangilanish emas.");
        }
        byte[][] installedCurrent, candidateCurrent, candidateHistory;
        if (Build.VERSION.SDK_INT >= 28) {
            if (installed.signingInfo == null || archive.signingInfo == null) throw failure("signature", "APK imzosini tekshirib bo‘lmadi.");
            installedCurrent = currentCertificates(installed.signingInfo);
            candidateCurrent = currentCertificates(archive.signingInfo);
            candidateHistory = archive.signingInfo.hasMultipleSigners() ? null : certificates(archive.signingInfo.getSigningCertificateHistory());
        } else {
            installedCurrent = certificates(installed.signatures); candidateCurrent = certificates(archive.signatures); candidateHistory = candidateCurrent;
        }
        if (!ApkUpdatePolicy.compatibleSigners(installedCurrent, candidateCurrent, candidateHistory)) throw failure("signature", "APK imzosi o‘rnatilgan ilovaga mos kelmadi. Ma’lumotlaringizni saqlash uchun yangilash to‘xtatildi.");
    }

    private static byte[][] currentCertificates(SigningInfo info) {
        if (info.hasMultipleSigners()) return certificates(info.getApkContentsSigners());
        android.content.pm.Signature[] history = info.getSigningCertificateHistory();
        if (history == null || history.length == 0) return new byte[0][];
        return new byte[][] { history[history.length - 1].toByteArray() };
    }
    private static byte[][] certificates(android.content.pm.Signature[] signatures) {
        if (signatures == null) return new byte[0][];
        byte[][] result = new byte[signatures.length][];
        for (int i = 0; i < signatures.length; i++) result[i] = signatures[i] == null ? null : signatures[i].toByteArray();
        return result;
    }
    private PackageInfo installedPackage() throws PackageManager.NameNotFoundException {
        return getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), signingFlags());
    }
    private static int signingFlags() { return Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES; }
    private static long versionCode(PackageInfo info) { return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode; }

    private JSObject status(Release release, PackageInfo installed) {
        JSObject result = new JSObject();
        result.put("status", release.versionCode > versionCode(installed) ? "available" : "current");
        result.put("packageName", installed.packageName); result.put("installedVersionCode", versionCode(installed)); result.put("installedVersionName", installed.versionName);
        result.put("versionCode", release.versionCode); result.put("versionName", release.versionName); result.put("notes", release.notes); result.put("bytes", release.bytes);
        result.put("canInstall", getContext().getPackageManager().canRequestPackageInstalls());
        return result;
    }
    private void progress(String phase, long received, long total) {
        JSObject data = new JSObject(); data.put("phase", phase); data.put("received", received); data.put("total", total);
        if (total > 0) data.put("percent", Math.min(100, (int) (received * 100 / total)));
        notifyListeners("updateProgress", data);
    }
    private void checkCancelled() throws UpdateFailure { if (cancelled.get() || destroyed) throw failure("cancelled", "Yangilash bekor qilindi."); }
    private static UpdateFailure failure(String code, String message) { return new UpdateFailure("update/" + code, message); }
    private static void reject(PluginCall call, String code, String message) { call.reject(message, "update/" + code); }
    private static JSONObject json(String value) throws JSONException {
        JSONTokener parser = new JSONTokener(value); Object parsed = parser.nextValue();
        if (!(parsed instanceof JSONObject) || parser.nextClean() != 0) throw new JSONException("Invalid JSON");
        return (JSONObject) parsed;
    }
    private static String string(JSONObject data, String key) throws JSONException {
        Object value = data.get(key); if (!(value instanceof String)) throw new JSONException("Expected string"); return (String) value;
    }
    private static long integer(JSONObject data, String key, long min, long max) throws JSONException {
        Object value = data.get(key);
        if (!(value instanceof Integer) && !(value instanceof Long)) throw new JSONException("Expected integer");
        long number = ((Number) value).longValue(); if (number < min || number > max) throw new JSONException("Integer out of bounds"); return number;
    }
    private static void exactKeys(JSONObject data, String... names) throws JSONException {
        Set<String> expected = new HashSet<>(Arrays.asList(names));
        if (data.length() != expected.size()) throw new JSONException("Unexpected fields");
        Iterator<String> keys = data.keys(); while (keys.hasNext()) if (!expected.contains(keys.next())) throw new JSONException("Unexpected field");
    }

    @Override
    protected void handleOnDestroy() {
        destroyed = true; cancelled.set(true);
        HttpURLConnection connection = activeConnection.getAndSet(null); if (connection != null) connection.disconnect();
        worker.shutdown(); super.handleOnDestroy();
    }
}
