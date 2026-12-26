package com.lucifer.omniverse;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {

    private static final String DEFAULT_MANIFEST_URL =
        "https://github.com/lucifertheking9420/lucifer_omniverse/releases/latest/download/version.json";
    private static final String UPDATE_DIR_NAME = "updates";
    private static final String UPDATE_APK_NAME = "lucifer-omniverse-update.apk";
    private static final int MAX_REDIRECTS = 6;
    private static final int CONNECT_TIMEOUT_MS = 12000;
    private static final int READ_TIMEOUT_MS = 30000;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean downloading = new AtomicBoolean(false);

    private static boolean isAllowedHost(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return false;
        try {
            URI uri = URI.create(rawUrl.trim());
            String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase(Locale.ROOT) : "";
            if (!"https".equals(scheme)) return false;
            String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "";
            return (
                "github.com".equals(host) ||
                "raw.githubusercontent.com".equals(host) ||
                "objects.githubusercontent.com".equals(host) ||
                "release-assets.githubusercontent.com".equals(host) ||
                host.endsWith(".githubusercontent.com")
            );
        } catch (IllegalArgumentException ignored) {
            return false;
        }
    }

    private HttpURLConnection openSafeHttpsConnection(String rawUrl) throws IOException {
        String current = rawUrl != null ? rawUrl.trim() : "";
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            if (!isAllowedHost(current)) {
                throw new IOException("Blocked untrusted update URL host.");
            }
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setRequestProperty("User-Agent", "LuciferOmniverseUpdater/1.0");
            int code = conn.getResponseCode();
            if (code == HttpURLConnection.HTTP_MOVED_TEMP
                || code == HttpURLConnection.HTTP_MOVED_PERM
                || code == HttpURLConnection.HTTP_SEE_OTHER
                || code == 307
                || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.trim().isEmpty()) {
                    throw new IOException("Update redirect missing Location header.");
                }
                current = URI.create(current).resolve(loc.trim()).toString();
                continue;
            }
            return conn;
        }
        throw new IOException("Too many redirects while contacting update server.");
    }

    private JSObject buildInstalledInfo() {
        Context ctx = getContext();
        JSObject out = new JSObject();
        long versionCode = 0L;
        String versionName = "1.0";
        String pkg = ctx != null ? ctx.getPackageName() : "";
        boolean canInstall = true;
        if (ctx != null) {
            try {
                PackageManager pm = ctx.getPackageManager();
                PackageInfo info = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                    ? pm.getPackageInfo(pkg, PackageManager.PackageInfoFlags.of(0))
                    : pm.getPackageInfo(pkg, 0);
                versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? info.getLongVersionCode()
                    : info.versionCode;
                if (info.versionName != null && !info.versionName.trim().isEmpty()) {
                    versionName = info.versionName.trim();
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    canInstall = pm.canRequestPackageInstalls();
                }
            } catch (Exception ignored) {}
        }
        out.put("versionCode", versionCode);
        out.put("versionName", versionName);
        out.put("packageName", pkg);
        out.put("canRequestPackageInstalls", canInstall);
        return out;
    }

    @PluginMethod
    public void getInstalledVersion(PluginCall call) {
        call.resolve(buildInstalledInfo());
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("Context unavailable.");
            return;
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent intent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + ctx.getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
            }
            JSObject res = new JSObject();
            res.put("opened", true);
            call.resolve(res);
        } catch (Exception ex) {
            call.reject("Could not open Install unknown apps settings.");
        }
    }

    @PluginMethod
    public void checkUpdate(PluginCall call) {
        String manifestUrl = call.getString("manifestUrl", DEFAULT_MANIFEST_URL);
        if (manifestUrl == null || manifestUrl.trim().isEmpty()) {
            manifestUrl = DEFAULT_MANIFEST_URL;
        }
        final String targetUrl = manifestUrl.trim();
        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                conn = openSafeHttpsConnection(targetUrl);
                int status = conn.getResponseCode();
                if (status != HttpURLConnection.HTTP_OK) {
                    call.reject("Update manifest unavailable (HTTP " + status + ").");
                    return;
                }
                StringBuilder sb = new StringBuilder();
                try (BufferedReader reader = new BufferedReader(
                    new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8)
                )) {
                    String line;
                    while ((line = reader.readLine()) != null) {
                        sb.append(line);
                        if (sb.length() > 65536) {
                            throw new IOException("Update manifest too large.");
                        }
                    }
                }
                JSONObject json = new JSONObject(sb.toString());
                JSObject installed = buildInstalledInfo();
                long installedCode = installed.getLong("versionCode");
                long latestCode = json.optLong("versionCode", 0L);
                String latestName = json.optString("versionName", "").trim();
                String apkUrl = json.optString("apkUrl", "").trim();
                String sha256 = json.optString("sha256", "").trim();
                String changelog = json.optString("changelog", "").trim();

                JSObject res = new JSObject();
                res.put("installed", installed);
                res.put("versionCode", latestCode);
                res.put("versionName", latestName);
                res.put("apkUrl", apkUrl);
                res.put("sha256", sha256);
                res.put("changelog", changelog);
                res.put("updateAvailable", latestCode > installedCode && isAllowedHost(apkUrl));
                call.resolve(res);
            } catch (Exception ex) {
                call.reject(ex.getMessage() != null ? ex.getMessage() : "Unable to check for updates.");
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    private void emitProgress(String status, int percent, long downloaded, long total) {
        JSObject ev = new JSObject();
        ev.put("status", status);
        ev.put("percent", percent);
        ev.put("downloadedBytes", downloaded);
        ev.put("totalBytes", total);
        notifyListeners("updateProgress", ev);
    }

    private static String computeSha256(File file) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new BufferedInputStream(new FileInputStream(file))) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) != -1) {
                md.update(buf, 0, n);
            }
        }
        byte[] digest = md.digest();
        StringBuilder hex = new StringBuilder(digest.length * 2);
        for (byte b : digest) {
            hex.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        }
        return hex.toString();
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        Context ctx = getContext();
        if (ctx == null) {
            call.reject("Context unavailable.");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && !ctx.getPackageManager().canRequestPackageInstalls()) {
            JSObject denied = new JSObject();
            denied.put("started", false);
            denied.put("needsInstallPermission", true);
            denied.put(
                "message",
                "Allow 'Install unknown apps' for Lucifer Omniverse, then tap Update Now again."
            );
            call.resolve(denied);
            return;
        }

        final String rawUrl = call.getString("url", "");
        final String expectedSha = call.getString("sha256", "").trim().toLowerCase(Locale.ROOT);
        if (!isAllowedHost(rawUrl)) {
            call.reject("Invalid or untrusted APK download URL.");
            return;
        }
        if (!expectedSha.isEmpty() && !expectedSha.matches("^[0-9a-f]{64}$")) {
            call.reject("Invalid SHA-256 checksum format in update manifest.");
            return;
        }
        if (!downloading.compareAndSet(false, true)) {
            call.reject("An update download is already in progress.");
            return;
        }

        executor.execute(() -> {
            HttpURLConnection conn = null;
            File outFile = null;
            try {
                File dir = new File(ctx.getCacheDir(), UPDATE_DIR_NAME);
                if (!dir.exists() && !dir.mkdirs()) {
                    throw new IOException("Could not create update cache directory.");
                }
                outFile = new File(dir, UPDATE_APK_NAME);
                if (outFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    outFile.delete();
                }

                emitProgress("downloading", 0, 0L, -1L);
                conn = openSafeHttpsConnection(rawUrl);
                int status = conn.getResponseCode();
                if (status != HttpURLConnection.HTTP_OK) {
                    throw new IOException("APK download failed (HTTP " + status + ").");
                }
                long total = conn.getContentLengthLong();
                long downloaded = 0L;
                int lastPct = -1;
                try (
                    InputStream in = new BufferedInputStream(conn.getInputStream());
                    BufferedOutputStream out = new BufferedOutputStream(new FileOutputStream(outFile))
                ) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        out.write(buf, 0, n);
                        downloaded += n;
                        if (total > 0) {
                            int pct = (int) Math.min(99L, (downloaded * 100L) / total);
                            if (pct != lastPct) {
                                lastPct = pct;
                                emitProgress("downloading", pct, downloaded, total);
                            }
                        }
                    }
                    out.flush();
                }

                if (!expectedSha.isEmpty()) {
                    emitProgress("verifying", 99, downloaded, total);
                    String actualSha = computeSha256(outFile);
                    if (!expectedSha.equals(actualSha)) {
                        //noinspection ResultOfMethodCallIgnored
                        outFile.delete();
                        throw new IOException("APK checksum verification failed. Download discarded for safety.");
                    }
                }

                Uri contentUri = FileProvider.getUriForFile(
                    ctx,
                    ctx.getPackageName() + ".fileprovider",
                    outFile
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(contentUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(installIntent);

                emitProgress("ready", 100, downloaded, total > 0 ? total : downloaded);
                JSObject ok = new JSObject();
                ok.put("started", true);
                ok.put("checksumVerified", !expectedSha.isEmpty());
                call.resolve(ok);
            } catch (Exception ex) {
                if (outFile != null && outFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    outFile.delete();
                }
                emitProgress("error", 0, 0L, -1L);
                call.reject(ex.getMessage() != null ? ex.getMessage() : "Update download failed.");
            } finally {
                if (conn != null) conn.disconnect();
                downloading.set(false);
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        executor.shutdownNow();
    }
}
