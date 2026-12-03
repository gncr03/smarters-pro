package com.smarterspro.androidtv;

import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.provider.Settings;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.content.FileProvider;
import com.getcapacitor.BridgeActivity;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private long lastBackDispatchMs = 0L;
    private final ExecutorService otaExecutor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean otaDownloading = new AtomicBoolean(false);
    private volatile File pendingInstallApk = null;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Lock strictly to Landscape orientation for Android TV
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);

        // Keep TV screen awake during playback & never auto-open soft keyboard
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setSoftInputMode(
            WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN
                | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_PAN
        );
        getWindow().getDecorView().setBackgroundColor(Color.BLACK);

        // Immersive fullscreen TV mode
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_FULLSCREEN
        );

        // Allow automatic live TV / HLS playback without touch gesture & solid black canvas
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            webView.setBackgroundColor(Color.BLACK);
            WebSettings settings = webView.getSettings();
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            webView.addJavascriptInterface(new OtaUpdateBridge(), "SmartersOta");
        }

        // Route Android TV Remote KEYCODE_BACK to the web app's LIFO back stack first
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                dispatchBackToWeb();
            }
        });
    }

    @Override
    public void onResume() {
        super.onResume();
        // If user just returned from granting "Install unknown apps" permission, resume APK installation
        File apk = pendingInstallApk;
        if (apk != null && apk.exists()) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getPackageManager().canRequestPackageInstalls()) {
                pendingInstallApk = null;
                launchApkInstaller(apk);
            }
        }
    }

    @Override
    public void onDestroy() {
        otaExecutor.shutdownNow();
        super.onDestroy();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        // Some Android TV / Bluetooth remotes send KEYCODE_ESCAPE instead of KEYCODE_BACK
        if (event.getKeyCode() == KeyEvent.KEYCODE_ESCAPE) {
            if (event.getAction() == KeyEvent.ACTION_UP) {
                dispatchBackToWeb();
            }
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    private void dispatchBackToWeb() {
        long now = SystemClock.uptimeMillis();
        if (now - lastBackDispatchMs < 200L) {
            return;
        }
        lastBackDispatchMs = now;

        if (this.bridge == null || this.bridge.getWebView() == null) {
            finish();
            return;
        }
        WebView webView = this.bridge.getWebView();
        webView.evaluateJavascript(
            "(function(){ return window.__SMARTERS_HANDLE_TV_BACK__ ? window.__SMARTERS_HANDLE_TV_BACK__() : 'exit'; })()",
            value -> {
                if (value == null || !value.contains("handled")) {
                    runOnUiThread(() -> finish());
                }
            }
        );
    }

    private void emitOtaEvent(String status, int progress, long downloadedBytes, long totalBytes, String message) {
        runOnUiThread(() -> {
            if (this.bridge == null || this.bridge.getWebView() == null) {
                return;
            }
            try {
                JSONObject payload = new JSONObject();
                payload.put("status", status);
                payload.put("progress", progress);
                payload.put("downloadedBytes", downloadedBytes);
                payload.put("totalBytes", totalBytes);
                payload.put("message", message != null ? message : "");
                String js = "window.__SMARTERS_OTA_PROGRESS__ && window.__SMARTERS_OTA_PROGRESS__("
                    + payload.toString()
                    + ");";
                this.bridge.getWebView().evaluateJavascript(js, null);
            } catch (Exception ignored) {
                // Ignore JSON formatting issues
            }
        });
    }

    private HttpURLConnection openConnectionFollowingRedirects(String urlString) throws Exception {
        String currentUrl = urlString;
        for (int redirectCount = 0; redirectCount < 8; redirectCount++) {
            URL url = new URL(currentUrl);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("User-Agent", "SmartersPro-AndroidTV-OTA");
            int code = conn.getResponseCode();
            if (code == HttpURLConnection.HTTP_MOVED_PERM
                || code == HttpURLConnection.HTTP_MOVED_TEMP
                || code == HttpURLConnection.HTTP_SEE_OTHER
                || code == 307
                || code == 308) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null || location.isEmpty()) {
                    throw new Exception("Yönlendirme adresi boş.");
                }
                currentUrl = new URL(url, location).toString();
                continue;
            }
            return conn;
        }
        throw new Exception("Çok fazla yönlendirme oluştu.");
    }

    private void launchApkInstaller(File apkFile) {
        runOnUiThread(() -> {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    && !getPackageManager().canRequestPackageInstalls()) {
                    pendingInstallApk = apkFile;
                    emitOtaEvent(
                        "permission_required",
                        100,
                        apkFile.length(),
                        apkFile.length(),
                        "Kurulum için açılan ekrandan bilinmeyen kaynaklara izin verin."
                    );
                    Intent permIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName())
                    );
                    permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(permIntent);
                    return;
                }

                Uri apkUri = FileProvider.getUriForFile(
                    MainActivity.this,
                    getPackageName() + ".fileprovider",
                    apkFile
                );

                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

                emitOtaEvent("installing", 100, apkFile.length(), apkFile.length(), "Kurulum ekranı açılıyor...");
                startActivity(installIntent);
            } catch (Exception e) {
                emitOtaEvent("error", 0, 0, 0, "Kurulum başlatılamadı: " + e.getMessage());
            }
        });
    }

    private class OtaUpdateBridge {
        @JavascriptInterface
        public long getAppVersionCode() {
            try {
                PackageManager pm = getPackageManager();
                PackageInfo info = pm.getPackageInfo(getPackageName(), 0);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    return info.getLongVersionCode();
                }
                @SuppressWarnings("deprecation")
                long legacyCode = info.versionCode;
                return legacyCode;
            } catch (Exception e) {
                return 1L;
            }
        }

        @JavascriptInterface
        public String getAppVersionName() {
            try {
                PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
                return info.versionName != null ? info.versionName : "1.0.0";
            } catch (Exception e) {
                return "1.0.0";
            }
        }

        @JavascriptInterface
        public boolean canInstallPackages() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                return getPackageManager().canRequestPackageInstalls();
            }
            return true;
        }

        @JavascriptInterface
        public String fetchText(String urlString) {
            if (urlString == null || (!urlString.startsWith("https://") && !urlString.startsWith("http://"))) {
                return "{\"status\":0,\"error\":\"invalid_url\"}";
            }
            HttpURLConnection conn = null;
            try {
                conn = openConnectionFollowingRedirects(urlString);
                int statusCode = conn.getResponseCode();
                InputStream stream = statusCode >= 200 && statusCode < 300
                    ? conn.getInputStream()
                    : conn.getErrorStream();
                StringBuilder sb = new StringBuilder();
                if (stream != null) {
                    try (BufferedInputStream bis = new BufferedInputStream(stream)) {
                        byte[] buf = new byte[4096];
                        int n;
                        while ((n = bis.read(buf)) != -1) {
                            sb.append(new String(buf, 0, n, "UTF-8"));
                            if (sb.length() > 65536) {
                                break;
                            }
                        }
                    }
                }
                JSONObject result = new JSONObject();
                result.put("status", statusCode);
                result.put("body", sb.toString());
                return result.toString();
            } catch (Exception e) {
                try {
                    JSONObject result = new JSONObject();
                    result.put("status", 0);
                    result.put("error", e.getMessage() != null ? e.getMessage() : "network_error");
                    return result.toString();
                } catch (Exception ignored) {
                    return "{\"status\":0,\"error\":\"network_error\"}";
                }
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        }

        @JavascriptInterface
        public void downloadAndInstallApk(String apkUrl) {
            if (apkUrl == null || (!apkUrl.startsWith("https://") && !apkUrl.startsWith("http://"))) {
                emitOtaEvent("error", 0, 0, 0, "Geçersiz APK indirme adresi.");
                return;
            }
            if (!otaDownloading.compareAndSet(false, true)) {
                return;
            }

            otaExecutor.execute(() -> {
                HttpURLConnection conn = null;
                File tempFile = new File(getCacheDir(), "smarters-pro-update.apk.part");
                File targetFile = new File(getCacheDir(), "smarters-pro-update.apk");
                try {
                    emitOtaEvent("downloading", 0, 0, 0, "Güncelleme indiriliyor...");
                    conn = openConnectionFollowingRedirects(apkUrl);
                    int statusCode = conn.getResponseCode();
                    if (statusCode < 200 || statusCode >= 300) {
                        throw new Exception("Sunucu hatası (HTTP " + statusCode + ")");
                    }

                    long totalBytes = conn.getContentLengthLong();
                    if (tempFile.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        tempFile.delete();
                    }

                    long downloaded = 0L;
                    int lastPercent = -1;
                    long lastEmitTime = 0L;

                    try (InputStream in = new BufferedInputStream(conn.getInputStream());
                         FileOutputStream out = new FileOutputStream(tempFile)) {
                        byte[] buffer = new byte[16384];
                        int bytesRead;
                        while ((bytesRead = in.read(buffer)) != -1) {
                            out.write(buffer, 0, bytesRead);
                            downloaded += bytesRead;
                            int percent = totalBytes > 0
                                ? (int) Math.min(100L, (downloaded * 100L) / totalBytes)
                                : 0;
                            long now = SystemClock.uptimeMillis();
                            if (percent != lastPercent || now - lastEmitTime >= 250L) {
                                lastPercent = percent;
                                lastEmitTime = now;
                                emitOtaEvent("downloading", percent, downloaded, totalBytes, "Güncelleme indiriliyor...");
                            }
                        }
                        out.flush();
                    }

                    if (targetFile.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        targetFile.delete();
                    }
                    if (!tempFile.renameTo(targetFile)) {
                        throw new Exception("APK dosyası kaydedilemedi.");
                    }

                    emitOtaEvent("downloaded", 100, downloaded, totalBytes > 0 ? totalBytes : downloaded, "İndirme tamamlandı.");
                    launchApkInstaller(targetFile);
                } catch (Exception e) {
                    if (tempFile.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        tempFile.delete();
                    }
                    emitOtaEvent("error", 0, 0, 0, "İndirme başarısız: " + e.getMessage());
                } finally {
                    if (conn != null) {
                        conn.disconnect();
                    }
                    otaDownloading.set(false);
                }
            });
        }
    }
}
