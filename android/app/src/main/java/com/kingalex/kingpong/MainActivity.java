package com.kingalex.kingpong;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.nio.ByteBuffer;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final String GAME_URL = "file:///android_asset/index.html";
    private static final int SAVE_FILE_LIMIT = 64 * 1024;
    private static final int REQUEST_EXPORT_SAVES = 4101;
    private static final int REQUEST_IMPORT_SAVES = 4102;
    private final ExecutorService saveFileExecutor = Executors.newSingleThreadExecutor();
    private int saveFileRequestId;
    private String pendingSaveExport;
    private WebView webView;
    private static final int REQUEST_QR_CAMERA = 4103;
    private PermissionRequest pendingQrCamera;
    private long qrCameraArmedUntil;
    private LocalLan localLan;
    private BossAudioCache bossAudio;
    private final String lanBridgeToken = LocalLan.randomHex(16);
    private android.net.wifi.WifiManager.MulticastLock lanMulticast;
    private boolean lanHosting, lanScanning, lanBackgrounded;
    private final android.os.Handler backgroundHandler = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable finishLanScan = () -> {
        lanScanning = false;
        updateLanMulticast();
    };

    private void resetLanMulticast() {
        backgroundHandler.removeCallbacks(finishLanScan);
        lanHosting = lanScanning = false;
        updateLanMulticast();
    }

    private final Runnable expireBackgroundLan = () -> {
        if (!lanBackgrounded) return;
        if (localLan != null) localLan.stop();
        resetLanMulticast();
    };
    private boolean batteryReceiverRegistered;
    private boolean batteryPageReady;
    private int batteryLevel = -1;
    private boolean batteryCharging;
    private int batteryPresence = -1;
    private String lastBatteryScript;
    private boolean orientationRequestFailed;
    private final BroadcastReceiver batteryReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (batteryReceiverRegistered && intent != null && Intent.ACTION_BATTERY_CHANGED.equals(intent.getAction())) {
                acceptBatteryIntent(intent);
            }
        }
    };

    @Override
    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN, WindowManager.LayoutParams.FLAG_FULLSCREEN);
        getWindow().setStatusBarColor(Color.BLACK);
        getWindow().setNavigationBarColor(Color.BLACK);
        allowDisplayCutoutInLandscape();

        webView = new WebView(this);
        webView.setBackgroundColor(Color.BLACK);
        webView.setFocusable(true);
        webView.setFocusableInTouchMode(true);
        webView.setKeepScreenOn(true);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setHapticFeedbackEnabled(false);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setTextZoom(100);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        // Packaged android_asset files still work with filesystem access disabled.
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.setSafeBrowsingEnabled(true);
        }
        // Remote inspection is permitted only for a debuggable development APK.
        // The published release APK explicitly disables this process-wide flag.
        WebView.setWebContentsDebuggingEnabled(
                (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);

        bossAudio = new BossAudioCache(getCacheDir());
        webView.addJavascriptInterface(new BossAudioBridge(), "KingPongBossAudio");
        localLan = new LocalLan(json -> runOnUiThread(() -> {
            if (isGamePage())
                webView.evaluateJavascript("window.KingPongLanReceive && window.KingPongLanReceive(" + json + ");", null);
        }));
        webView.addJavascriptInterface(new LanBridge(), "KingPongLan");
        webView.addJavascriptInterface(new SaveFileBridge(), "KingPongSaveFiles");
        webView.addJavascriptInterface(new QrCameraBridge(), "KingPongCamera");
        webView.addJavascriptInterface(new OrientationBridge(), "KingPongOrientation");
        webView.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(() -> requestQrCamera(request));
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                runOnUiThread(() -> { if (pendingQrCamera == request) pendingQrCamera = null; qrCameraArmedUntil = 0; });
            }
        });
        webView.setWebViewClient(new LocalOnlyWebViewClient());
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        FrameLayout gameRoot = new FrameLayout(this);
        gameRoot.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            // Immersive edge-to-edge windows are not always resized by adjustResize.
            // Move the WebView above the IME as soon as Android reports its insets.
            gameRoot.setOnApplyWindowInsetsListener((view, insets) -> {
                int keyboardHeight = insets.isVisible(WindowInsets.Type.ime())
                        ? insets.getInsets(WindowInsets.Type.ime()).bottom : 0;
                if (webView != null) {
                    FrameLayout.LayoutParams params = (FrameLayout.LayoutParams) webView.getLayoutParams();
                    if (params.bottomMargin != keyboardHeight) {
                        params.bottomMargin = keyboardHeight;
                        webView.setLayoutParams(params);
                    }
                }
                return insets;
            });
        }
        setContentView(gameRoot);

        hideSystemUi();
        webView.loadUrl(GAME_URL);
        webView.requestFocus();
    }

    @Override
    protected void onResume() {
        super.onResume();
        backgroundHandler.removeCallbacks(expireBackgroundLan);
        if (webView != null) {
            webView.onResume();
            webView.resumeTimers();
            if (lanBackgrounded) {
                lanBackgrounded = false;
                webView.evaluateJavascript("window.KingPongBackgrounded=false;document.dispatchEvent(new Event('kingpong-background'));", null);
            }
            webView.requestFocus();
        }
        startBatteryMonitoring();
        hideSystemUi();
        sendOrientationState();
    }

    @Override
    protected void onPause() {
        // The runtime camera prompt is a translucent Activity. Keep its pending
        // WebView request alive; real backgrounding is still handled by onStop.
        if (pendingQrCamera == null) pauseGame();
        super.onPause();
    }

    @Override protected void onStop() {
        if (!lanBackgrounded) pauseGame();
        super.onStop();
    }

    private void pauseGame() {
        cancelQrCamera();
        stopBatteryMonitoring();
        if (!lanBackgrounded) backgroundHandler.postDelayed(expireBackgroundLan, 30_000);
        lanBackgrounded = true;
        if (webView != null) {
            webView.evaluateJavascript("window.KingPongBackgrounded=true;document.dispatchEvent(new Event('kingpong-background'));", null);
            webView.onPause();
            webView.pauseTimers();
        }
    }

    @Override
    protected void onDestroy() {
        backgroundHandler.removeCallbacks(expireBackgroundLan);
        cancelQrCamera();
        stopBatteryMonitoring();
        saveFileExecutor.shutdown();
        if (localLan != null) localLan.close();
        resetLanMulticast();
        if (webView != null) {
            webView.stopLoading();
            webView.removeJavascriptInterface("KingPongSaveFiles");
            webView.removeJavascriptInterface("KingPongLan");
            webView.removeJavascriptInterface("KingPongBossAudio");
            webView.removeJavascriptInterface("KingPongCamera");
            webView.removeJavascriptInterface("KingPongOrientation");
            if (webView.getParent() instanceof ViewGroup) {
                ((ViewGroup) webView.getParent()).removeView(webView);
            }
            webView.setWebChromeClient(null);
            webView.setWebViewClient(null);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private void updateLanMulticast() {
        try {
            if (lanHosting || lanScanning) {
                if (lanMulticast == null) {
                    android.net.wifi.WifiManager wifi = (android.net.wifi.WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                    if (wifi == null) return;
                    lanMulticast = wifi.createMulticastLock("KingPong LAN");
                    lanMulticast.setReferenceCounted(false);
                }
                if (!lanMulticast.isHeld()) lanMulticast.acquire();
            } else if (lanMulticast != null && lanMulticast.isHeld()) lanMulticast.release();
        } catch (RuntimeException ignored) { /* Direct IP and manual pairing remain available. */ }
    }

    // Called on the UI thread, including after async picker and LAN work.
    private boolean isGamePage() {
        String url = webView == null ? null : webView.getUrl();
        return url != null && isGameUrl(Uri.parse(url));
    }

    private boolean qrCameraPageAllowed() {
        return !lanBackgrounded && isGamePage();
    }
    private boolean landscapeRequestAvailable() {
        Configuration config = getResources().getConfiguration();
        // Android may ignore requested orientation on large displays and in
        // multi-window. Only offer the action for a focused, full-window phone.
        return !orientationRequestFailed && !lanBackgrounded && webView != null && webView.hasWindowFocus() &&
                !isFinishing() && !isDestroyed() && !isInMultiWindowMode() &&
                !(Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && isInPictureInPictureMode()) &&
                config.smallestScreenWidthDp > 0 && config.smallestScreenWidthDp < 600 &&
                getPackageManager().hasSystemFeature(PackageManager.FEATURE_SCREEN_LANDSCAPE) &&
                isGamePage();
    }

    private void sendOrientationState() {
        if (!isGamePage()) return;
        boolean landscape = getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
        webView.evaluateJavascript("window.KingPongNativeOrientation={available:" + landscapeRequestAvailable() +
                ",landscape:" + landscape + ",failed:" + orientationRequestFailed +
                "};document.dispatchEvent(new Event('kingpong-orientation'));", null);
    }

    private final class OrientationBridge {
        @JavascriptInterface public void requestLandscape(String capability) {
            if (!lanBridgeToken.equals(capability)) return;
            runOnUiThread(() -> {
                if (landscapeRequestAvailable()) {
                    try {
                        // Same policy as the manifest; no settings or permissions are changed.
                        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                    } catch (RuntimeException ignored) { orientationRequestFailed = true; }
                }
                sendOrientationState();
            });
        }
    }

    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        sendOrientationState();
    }

    private final class QrCameraBridge {
        @JavascriptInterface public void arm(String capability) {
            if (!lanBridgeToken.equals(capability)) return;
            runOnUiThread(() -> { if (qrCameraPageAllowed()) qrCameraArmedUntil = android.os.SystemClock.elapsedRealtime() + 30000; });
        }
        @JavascriptInterface public void cancel(String capability) {
            if (lanBridgeToken.equals(capability)) runOnUiThread(() -> cancelQrCamera());
        }
    }
    private void cancelQrCamera() {
        qrCameraArmedUntil = 0;
        if (pendingQrCamera != null) { pendingQrCamera.deny(); pendingQrCamera = null; }
    }
    private void requestQrCamera(PermissionRequest request) {
        String[] resources = request.getResources();
        if (!qrCameraPageAllowed() || !"file".equals(request.getOrigin().getScheme()) ||
                android.os.SystemClock.elapsedRealtime() >= qrCameraArmedUntil || pendingQrCamera != null ||
                resources.length != 1 || !PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resources[0])) {
            request.deny(); return;
        }
        qrCameraArmedUntil = 0;
        if (Build.VERSION.SDK_INT < 23 || checkSelfPermission(android.Manifest.permission.CAMERA) == android.content.pm.PackageManager.PERMISSION_GRANTED) {
            request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        } else {
            pendingQrCamera = request;
            requestPermissions(new String[]{android.Manifest.permission.CAMERA}, REQUEST_QR_CAMERA);
        }
    }
    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQUEST_QR_CAMERA || pendingQrCamera == null) return;
        PermissionRequest request = pendingQrCamera; pendingQrCamera = null;
        if (qrCameraPageAllowed() && grantResults.length == 1 && grantResults[0] == android.content.pm.PackageManager.PERMISSION_GRANTED)
            request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        else request.deny();
    }

    private final class BossAudioBridge {
        @JavascriptInterface public void load(String id, String capability) {
            if (!lanBridgeToken.equals(capability)) return;
            runOnUiThread(() -> {
                if (!isGamePage()) return;
                bossAudio.load(id, (request, data) -> runOnUiThread(() -> {
                    if (isGamePage())
                        webView.evaluateJavascript("window.KingPongBossAudioReceive && window.KingPongBossAudioReceive(" + org.json.JSONObject.quote(request) + "," + (data == null ? "null" : org.json.JSONObject.quote(data)) + ");", null);
                }));
            });
        }
    }

    private final class LanBridge {
        @JavascriptInterface public void postMessage(String text, String capability) {
            if (!lanBridgeToken.equals(capability)) return;
            if (text == null || text.length() > LocalLan.LIMIT) return;
            runOnUiThread(() -> {
                if (!isGamePage()) return;
                try {
                    org.json.JSONObject command = LocalLan.parse(text);
                    if (!(command.opt("generation") instanceof Integer) || command.optInt("generation") <= 0) return;
                    String op = command.optString("op");
                    // Target SDK 36: INTERNET grants LAN access. Do not request
                    // ACCESS_LOCAL_NETWORK before raising targetSdk to 37.
                    if ("host".equals(op)) lanHosting = true;
                    if ("join".equals(op) || "close".equals(op)) lanHosting = false;
                    if ("discover".equals(op)) {
                        lanScanning = true;
                        backgroundHandler.removeCallbacks(finishLanScan);
                        backgroundHandler.postDelayed(finishLanScan, 3000);
                    }
                    updateLanMulticast();
                    localLan.handleCommand(command);
                } catch (Exception ignored) { /* Ignore invalid bridge commands. */ }
            });
        }
    }

    private void startBatteryMonitoring() {
        if (batteryReceiverRegistered) return;
        IntentFilter filter = new IntentFilter(Intent.ACTION_BATTERY_CHANGED);
        Intent snapshot;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            snapshot = registerReceiver(batteryReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            snapshot = registerReceiver(batteryReceiver, filter);
        }
        batteryReceiverRegistered = true;
        // The sticky broadcast supplies the current state immediately on resume.
        acceptBatteryIntent(snapshot);
    }

    private void stopBatteryMonitoring() {
        if (!batteryReceiverRegistered) return;
        batteryReceiverRegistered = false;
        unregisterReceiver(batteryReceiver);
    }

    private void acceptBatteryIntent(Intent intent) {
        batteryPresence = intent != null && intent.hasExtra(BatteryManager.EXTRA_PRESENT)
                ? (intent.getBooleanExtra(BatteryManager.EXTRA_PRESENT, false) ? 1 : 0) : -1;
        int level = intent == null ? -1 : intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
        int scale = intent == null ? -1 : intent.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
        batteryLevel = batteryPresence != 0 && level >= 0 && scale > 0
                ? Math.max(0, Math.min(100, Math.round(level * 100f / scale))) : -1;
        int status = intent == null ? -1 : intent.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
        batteryCharging = batteryPresence != 0 && (status == BatteryManager.BATTERY_STATUS_CHARGING
                || status == BatteryManager.BATTERY_STATUS_FULL);
        sendBatteryState();
    }

    private void sendBatteryState() {
        if (!batteryPageReady || !batteryReceiverRegistered || !isGamePage()) return;
        String presence = batteryPresence < 0 ? "null" : (batteryPresence == 1 ? "true" : "false");
        String script = "window.KingPongBattery && window.KingPongBattery.update("
                + batteryLevel + "," + batteryCharging + "," + presence + ");";
        if (script.equals(lastBatteryScript)) return;
        lastBatteryScript = script;
        webView.evaluateJavascript(script, null);
    }

    @Override
    public void onBackPressed() {
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        // Let Back cancel the in-game confirmation before leaving the app.
        webView.evaluateJavascript(
                "Boolean((window.KingPongSaveTransfer && window.KingPongSaveTransfer.cancelConfirmation()) || " +
                "(window.KingPongMatchNavigation && window.KingPongMatchNavigation.back()))",
                handled -> {
                    if (isFinishing() || isDestroyed() || "true".equals(handled)) return;
                    navigateBackOrExit();
                });
    }

    private void navigateBackOrExit() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            hideSystemUi();
        }
        sendOrientationState();
    }

    public final class SaveFileBridge {
        @JavascriptInterface
        public void postMessage(String message, String capability) {
            if (!lanBridgeToken.equals(capability)) return;
            if (message == null || message.length() > SAVE_FILE_LIMIT + 64) return;
            // Bridge calls arrive off the UI thread; the picker rechecks the page after the handoff.
            runOnUiThread(() -> openSaveFilePicker(message));
        }
    }

    private void openSaveFilePicker(String message) {
        if (!isGamePage()) return;
        String[] parts = message.split(":", 5);
        if (parts.length < 4 || !"kingpong".equals(parts[0]) || !"save".equals(parts[1])) return;
        final int id;
        try {
            id = Integer.parseInt(parts[3]);
        } catch (NumberFormatException error) {
            return;
        }
        if (id <= 0) return;
        boolean exporting = "export".equals(parts[2]);
        if (saveFileRequestId != 0 || (!exporting && !"import".equals(parts[2])) ||
                parts.length != (exporting ? 5 : 4)) {
            sendSaveFileResult(id, "error", "");
            return;
        }
        String text = exporting ? parts[4] : null;
        if (exporting && text.getBytes(StandardCharsets.UTF_8).length > SAVE_FILE_LIMIT) {
            sendSaveFileResult(id, "error", "");
            return;
        }
        saveFileRequestId = id;
        pendingSaveExport = text;
        Intent intent = new Intent(exporting ? Intent.ACTION_CREATE_DOCUMENT : Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        // Import accepts providers that label JSON as text or octet-stream too.
        intent.setType(exporting ? "application/json" : "*/*");
        if (exporting) intent.putExtra(Intent.EXTRA_TITLE, "KingPong-saves.json");
        try {
            startActivityForResult(intent, exporting ? REQUEST_EXPORT_SAVES : REQUEST_IMPORT_SAVES);
        } catch (RuntimeException error) {
            finishSaveFileRequest(id, "error", "");
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQUEST_EXPORT_SAVES && requestCode != REQUEST_IMPORT_SAVES) return;
        final int id = saveFileRequestId;
        if (id == 0) return;
        if (resultCode != RESULT_OK || data == null || data.getData() == null) {
            finishSaveFileRequest(id, "cancel", "");
            return;
        }
        final Uri uri = data.getData();
        if (!"content".equals(uri.getScheme())) {
            finishSaveFileRequest(id, "error", "");
            return;
        }
        final String exportText = pendingSaveExport;
        // A document provider may block, so file I/O must not stall the WebView or activity.
        saveFileExecutor.execute(() -> {
            try {
                String imported = "";
                if (requestCode == REQUEST_EXPORT_SAVES) {
                    if (exportText == null) throw new IOException("No backup to export");
                    try (OutputStream output = getContentResolver().openOutputStream(uri, "wt")) {
                        if (output == null) throw new IOException("Cannot open save file");
                        output.write(exportText.getBytes(StandardCharsets.UTF_8));
                    }
                } else {
                    try (InputStream input = getContentResolver().openInputStream(uri)) {
                        if (input == null) throw new IOException("Cannot open save file");
                        byte[] bytes = new byte[SAVE_FILE_LIMIT + 1];
                        int length = 0;
                        while (length < bytes.length) {
                            int n = input.read(bytes, length, bytes.length - length);
                            if (n == -1) break;
                            if (n == 0) throw new IOException("Empty read");
                            length += n;
                        }
                        if (length > SAVE_FILE_LIMIT) throw new IOException("Backup too large");
                        imported = StandardCharsets.UTF_8.newDecoder()
                                .decode(ByteBuffer.wrap(bytes, 0, length)).toString();
                    }
                }
                final String result = imported;
                runOnUiThread(() -> finishSaveFileRequest(id, "ok", result));
            } catch (IOException | RuntimeException error) {
                runOnUiThread(() -> finishSaveFileRequest(id, "error", ""));
            }
        });
    }

    private void finishSaveFileRequest(int id, String status, String text) {
        // Ignore a late result if it no longer belongs to the active picker request.
        if (saveFileRequestId != id) return;
        saveFileRequestId = 0;
        pendingSaveExport = null;
        sendSaveFileResult(id, status, text);
        hideSystemUi();
    }

    private void sendSaveFileResult(int id, String status, String text) {
        if (!isGamePage()) return;
        String encoded = Base64.encodeToString(text.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
        webView.evaluateJavascript("window.KingPongSaveTransfer && window.KingPongSaveTransfer.receive("
                + id + ",'" + status + "','" + encoded + "');", null);
    }

    private void allowDisplayCutoutInLandscape() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams attributes = getWindow().getAttributes();
            attributes.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(attributes);
        }
    }

    private void hideSystemUi() {
        View decorView = getWindow().getDecorView();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController controller = decorView.getWindowInsetsController();
            if (controller != null) {
                controller.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
            return;
        }

        decorView.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
        );
    }

    private final class LocalOnlyWebViewClient extends WebViewClient {
        @Override
        public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
            cancelQrCamera();
            batteryPageReady = false;
            if (localLan != null) localLan.stop();
            resetLanMulticast();
            lastBatteryScript = null;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            batteryPageReady = isGameUrl(url == null ? null : Uri.parse(url));
            if (batteryPageReady) view.evaluateJavascript("window.KingPongLanToken=" + org.json.JSONObject.quote(lanBridgeToken) + ";", null);
            sendBatteryState();
            sendOrientationState();
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            // Keep the native bridge on the bundled game, including fragment links.
            if (!request.isForMainFrame()) {
                return !"https://king-pong-signaling.kingalexgilbert.workers.dev/v1/native-bridge".equals(uri.toString());
            }
            return !isGameUrl(uri);
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            return !isGameUrl(url == null ? null : Uri.parse(url));
        }

    }

    private static boolean isGameUrl(Uri uri) {
        return uri != null && GAME_URL.equals(uri.buildUpon().fragment(null).build().toString());
    }
}
