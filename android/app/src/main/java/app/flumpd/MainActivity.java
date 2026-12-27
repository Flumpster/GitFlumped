package app.flumpd;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.ConsoleMessage;
import android.webkit.MimeTypeMap;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String START_URL = "https://" + HOST + "/index.html";

    private final Handler ui = new Handler(Looper.getMainLooper());
    private WebView web;
    private TextView status;
    private Native nat;
    private volatile boolean pageReady = false;
    private String pendingUrl;
    private String pendingNotification;
    private String pendingRepo;

    private boolean fullScreen = false;
    private static long lastRendererLoss = 0;

    /** Hides the status bar (clock, Wi-Fi) and the navigation bar. A swipe from the edge shows them for a moment. */
    void setFullScreen(final boolean on) {
        fullScreen = on;
        ui.post(this::applyFullScreen);
    }

    private void applyFullScreen() {
        int flags = fullScreen
                ? View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                : View.SYSTEM_UI_FLAG_VISIBLE;
        getWindow().getDecorView().setSystemUiVisibility(flags);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && fullScreen) applyFullScreen();
    }

    private TouchView touchView;

    /** Draws the fingers over everything when that testing tool is on. */
    @Override
    public boolean dispatchTouchEvent(android.view.MotionEvent ev) {
        ViewGroup top = (ViewGroup) getWindow().getDecorView();
        if (DevTools.touches(this)) {
            if (touchView == null) {
                touchView = new TouchView(this);
                top.addView(touchView, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
            }
            if (ev.getActionMasked() == android.view.MotionEvent.ACTION_DOWN) touchView.bringToFront();
            touchView.touch(ev);
        } else if (touchView != null) {
            top.removeView(touchView);
            touchView = null;
        }
        return super.dispatchTouchEvent(ev);
    }

    /** Writes what the page and the asset loader report to the webview log. */
    void note(String line) {
        File log = new File(new File(getFilesDir(), "logs"), "webview.log");
        // keep it small: start again once it passes half a megabyte
        if (log.length() > 512 * 1024) log.delete();
        try (java.io.FileOutputStream o = new java.io.FileOutputStream(log, true)) {
            o.write((line + "\n").getBytes("UTF-8"));
        } catch (Exception ignored) {
            // logging is best effort
        }
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        DevTools.watchCrashes(this);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#24292E"));
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#24292E"));
        status = new TextView(this);
        status.setTextColor(Color.WHITE);
        status.setTextSize(16);
        status.setGravity(Gravity.CENTER);
        status.setText("Starting…");
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(status, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        nat = new Native(this);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        web.addJavascriptInterface(new Bridge(this, nat), "AndroidBridge");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                return serve(r.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (HOST.equals(u.getHost())) return false;
                nativeOpen(u);
                return true;
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest r, android.webkit.WebResourceError e) {
                note("load error " + r.getUrl() + ": " + e.getDescription());
            }

            @Override
            public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse e) {
                note("HTTP " + e.getStatusCode() + " " + r.getUrl());
            }

            @Override
            public boolean onRenderProcessGone(WebView v, android.webkit.RenderProcessGoneDetail d) {
                // Android took the web page's process away (usually low memory). Without this the whole app would
                // crash, so note it and start the screen again, unless it keeps happening straight away.
                note("web page process gone, crashed=" + d.didCrash());
                DevTools.note(MainActivity.this, "crash", "The app page's process died, crashed=" + d.didCrash());
                long now = System.currentTimeMillis();
                if (now - lastRendererLoss < 15000) {
                    status.setText("The web page keeps stopping.\nClose GitFlumped and open it again.");
                    status.setVisibility(View.VISIBLE);
                } else {
                    lastRendererLoss = now;
                    ui.post(MainActivity.this::recreate);
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                pageReady = true;
                ui.postDelayed(MainActivity.this::flushPendingUrl, 1500);
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                if (m.messageLevel() == ConsoleMessage.MessageLevel.ERROR || m.messageLevel() == ConsoleMessage.MessageLevel.WARNING
                        || m.message().contains("rror")) {
                    note("[" + m.messageLevel() + "] " + m.message() + " (" + m.sourceId() + ":" + m.lineNumber() + ")");
                }
                if (m.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                    DevTools.note(MainActivity.this, "error", m.message() + "\n" + m.sourceId() + " line " + m.lineNumber());
                }
                return true;
            }

            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                cb.onReceiveValue(null);
                return true;
            }
        });
        WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0);

        pendingUrl = urlOf(getIntent());
        pendingNotification = notificationOf(getIntent());
        pendingRepo = repoOf(getIntent());

        new Thread(() -> {
            try {
                Bootstrap.run(this, () -> ui.post(() -> status.setText("Setting up git for the first time…")));
            } catch (Throwable t) {
                ui.post(() -> status.setText("Setup failed:\n" + t));
                return;
            }
            ui.post(() -> {
                status.setVisibility(View.GONE);
                web.loadUrl(START_URL);
                started = true;
                // Ask once for access to shared storage so repositories can live in
                // normal folders (Documents, Download) that file managers can see.
                if (!hasAllFiles()) requestAllFiles();
            });
        }, "bootstrap").start();
    }

    private boolean started = false;
    private boolean hadAllFiles = false;

    @Override
    protected void onResume() {
        super.onResume();
        // Opening the app clears its waiting notifications, so the dot on the icon goes away
        // (a running job's own notice is kept by Android)
        try {
            ((android.app.NotificationManager) getSystemService(NOTIFICATION_SERVICE)).cancelAll();
        } catch (Throwable ignored) {
            // nothing to clear
        }
        boolean now = hasAllFiles();
        // Access was just granted: reload so the app picks up the shared folders.
        if (started && now && !hadAllFiles && web != null) web.loadUrl(START_URL);
        hadAllFiles = now;
    }

    private void nativeOpen(Uri u) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, u);
            startActivity(i);
        } catch (Exception ignored) {
            // nothing can open it
        }
    }

    private static String urlOf(Intent i) {
        if (i == null || i.getData() == null) return null;
        String s = i.getData().toString();
        return s.startsWith("x-github") ? s : null;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String u = urlOf(intent);
        if (u != null) {
            pendingUrl = u;
            if (pageReady) flushPendingUrl();
        }
        String n = notificationOf(intent);
        if (n != null) {
            pendingNotification = n;
            if (pageReady) flushPendingUrl();
        }
        String r = repoOf(intent);
        if (r != null) {
            pendingRepo = r;
            if (pageReady) flushPendingUrl();
        }
    }

    /** The folder of a repository chosen from the icon's shortcuts. */
    private static String repoOf(Intent i) {
        if (i == null) return null;
        String repo = i.getStringExtra("flump.repo");
        // used once, so a screen that is rebuilt doesn't open it again
        i.removeExtra("flump.repo");
        return repo;
    }

    /** A tap on one of our notifications carries the notification id and its info. */
    private String notificationOf(Intent intent) {
        if (intent == null || !intent.hasExtra("flump_notif_id")) return null;
        String id = intent.getStringExtra("flump_notif_id");
        String info = intent.getStringExtra("flump_notif_info");
        intent.removeExtra("flump_notif_id");
        intent.removeExtra("flump_notif_info");
        try {
            JSONObject o = new JSONObject();
            o.put("id", id);
            o.put("info", info == null || info.isEmpty() ? JSONObject.NULL : new JSONObject(info));
            return o.toString();
        } catch (Exception e) {
            return null;
        }
    }

    private void flushPendingUrl() {
        String u = pendingUrl;
        if (u != null) {
            pendingUrl = null;
            emit("app", "url", u);
        }
        String n = pendingNotification;
        if (n != null) {
            pendingNotification = null;
            emit("app", "notification", n);
        }
        String r = pendingRepo;
        if (r != null) {
            pendingRepo = null;
            emit("app", "openrepo", r);
        }
    }

    // ---------------------------------------------------------------- bridge plumbing

    /** Answer an async call. */
    void reply(int id, boolean ok, String payload) {
        final String js = "window.__nb&&window.__nb.r(" + id + "," + ok + "," + JSONObject.quote(payload) + ")";
        ui.post(() -> web.evaluateJavascript(js, null));
    }

    /** Push an event for a stream. */
    void emit(String stream, String type, String payload) {
        final String js = "window.__nb&&window.__nb.e(" + JSONObject.quote(stream) + "," + JSONObject.quote(type) + "," + JSONObject.quote(payload) + ")";
        ui.post(() -> web.evaluateJavascript(js, null));
    }

    // ---------------------------------------------------------------- storage permission

    boolean hasAllFiles() {
        if (Build.VERSION.SDK_INT >= 30) return Environment.isExternalStorageManager();
        return checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    void requestAllFiles() {
        runOnUiThread(() -> {
            if (hasAllFiles()) return;
            if (Build.VERSION.SDK_INT >= 30) {
                try {
                    Intent i = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:" + getPackageName()));
                    startActivity(i);
                } catch (Exception e) {
                    startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION));
                }
            } else {
                requestPermissions(new String[]{Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE}, 1);
            }
        });
    }

    // ---------------------------------------------------------------- local assets

    private static final Map<String, String> MIME = new HashMap<>();

    static {
        MIME.put("js", "text/javascript");
        MIME.put("mjs", "text/javascript");
        MIME.put("css", "text/css");
        MIME.put("html", "text/html");
        MIME.put("json", "application/json");
        MIME.put("svg", "image/svg+xml");
        MIME.put("woff2", "font/woff2");
        MIME.put("woff", "font/woff");
        MIME.put("wasm", "application/wasm");
    }

    private WebResourceResponse serve(Uri u) {
        if (!HOST.equals(u.getHost())) return null;
        String path = u.getPath();
        if (path == null || path.equals("/")) path = "/index.html";
        String rel = path.substring(1);
        if (rel.contains("..")) return notFound();
        if (rel.equals("favicon.ico")) return new WebResourceResponse("image/x-icon", null, new java.io.ByteArrayInputStream(new byte[0]));
        String ext = MimeTypeMap.getFileExtensionFromUrl(rel);
        String mime = MIME.get(ext);
        if (mime == null && ext != null) mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        if (mime == null) mime = "application/octet-stream";
        InputStream in = null;
        try {
            in = getAssets().open("www/" + rel);
        } catch (IOException notInApk) {
            File f = new File(new File(getFilesDir(), "app"), rel);
            try {
                if (f.isFile()) in = new FileInputStream(f);
            } catch (IOException ignored) {
                in = null;
            }
        }
        if (in == null) return notFound();
        WebResourceResponse r = new WebResourceResponse(mime, mime.startsWith("text/") || mime.equals("application/json") ? "utf-8" : null, in);
        Map<String, String> h = new HashMap<>();
        h.put("Access-Control-Allow-Origin", "*");
        h.put("Cache-Control", "no-cache");
        r.setResponseHeaders(h);
        return r;
    }

    private WebResourceResponse notFound() {
        WebResourceResponse r = new WebResourceResponse("text/plain", "utf-8", new java.io.ByteArrayInputStream(new byte[0]));
        r.setStatusCodeAndReasonPhrase(404, "Not Found");
        return r;
    }

    @Override
    public void onBackPressed() {
        // inside the page, Back first closes one of the app's own popups, then the developer tools, then the editor or goes from a phone's details to its list
        if (web == null) {
            moveTaskToBack(true);
            return;
        }
        web.evaluateJavascript(
            "(window.__flumpOverlayBack&&window.__flumpOverlayBack())||(window.__flumpDevToolsBack&&window.__flumpDevToolsBack())||(window.__flumpEditorBack&&window.__flumpEditorBack())||(window.__flumpPhoneBack&&window.__flumpPhoneBack())||false",
            v -> {
                if (!"true".equals(v)) {
                    // Desktop has no concept of "back": keep the app alive in the background
                    moveTaskToBack(true);
                }
            });
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        super.onRequestPermissionsResult(code, perms, results);
        // notifications have been asked about once, whatever the answer was
        if (code == 77) getSharedPreferences("flump", MODE_PRIVATE).edit().putBoolean("notifAsked", true).apply();
    }

    @Override
    public void onConfigurationChanged(android.content.res.Configuration c) {
        super.onConfigurationChanged(c);
        // the device went to or from dark mode: the page redraws if its theme is "System"
        if (nat != null) emit("app", "darkmode", nat.isDarkMode() ? "1" : "0");
    }

    @Override
    protected void onDestroy() {
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
