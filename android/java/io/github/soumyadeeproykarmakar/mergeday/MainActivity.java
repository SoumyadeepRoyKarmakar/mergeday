package io.github.soumyadeeproykarmakar.mergeday;

import android.Manifest;
import android.animation.ArgbEvaluator;
import android.animation.ValueAnimator;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.ViewTreeObserver;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;

/** Shows the bundled web app and gives it what a browser would: files, clipboard, notifications. */
public class MainActivity extends Activity {
    // Android reserves this name for files inside an app. It never reaches the network.
    private static final String HOST = "appassets.androidplatform.net";
    private static final Map<String, String> TYPES = Map.of(
        "html", "text/html", "js", "text/javascript", "css", "text/css", "svg", "image/svg+xml",
        "woff2", "font/woff2", "webmanifest", "application/manifest+json");
    private static final int ASK_NOTIFY = 1;
    private static final int PICK_FILE = 2;

    private WebView web;
    private View top;
    private View bottom;
    private ValueCallback<Uri[]> picked;
    private boolean shown;
    private int up = Color.TRANSPARENT;
    private int down = Color.TRANSPARENT;
    private ValueAnimator fade;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.night));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        web.addJavascriptInterface(new Bridge(), "MergedayAndroid");
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new Files());

        // The system bars get strips of their own, coloured like the page beside them.
        FrameLayout root = new FrameLayout(this);
        top = new View(this);
        bottom = new View(this);
        root.addView(web);
        root.addView(top, new FrameLayout.LayoutParams(-1, 0, 48));
        root.addView(bottom, new FrameLayout.LayoutParams(-1, 0, 80));
        setContentView(root);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarContrastEnforced(false);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, all) -> {
                Insets bars = all.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                int keyboard = all.getInsets(WindowInsets.Type.ime()).bottom;
                FrameLayout.LayoutParams page = (FrameLayout.LayoutParams) web.getLayoutParams();
                page.setMargins(bars.left, bars.top, bars.right, Math.max(bars.bottom, keyboard));
                web.setLayoutParams(page);
                height(top, bars.top);
                height(bottom, bars.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        // The launch screen stays until there is a page to show, or for 4 seconds at most.
        web.postDelayed(() -> shown = true, 4000);
        root.getViewTreeObserver().addOnPreDrawListener(new ViewTreeObserver.OnPreDrawListener() {
            @Override
            public boolean onPreDraw() {
                if (shown) root.getViewTreeObserver().removeOnPreDrawListener(this);
                else root.postInvalidateDelayed(16);
                return shown;
            }
        });
        web.loadUrl("https://" + HOST + "/index.html");
    }

    private void paint(int above, int below) {
        up = above;
        down = below;
        top.setBackgroundColor(above);
        bottom.setBackgroundColor(below);
        if (Build.VERSION.SDK_INT < 30) {
            getWindow().setStatusBarColor(above);
            getWindow().setNavigationBarColor(below);
        }
    }

    private static void height(View strip, int px) {
        strip.getLayoutParams().height = px;
        strip.requestLayout();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    protected void onPause() {
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    /** Back closes whatever is open in the page first. */
    @Override
    public void onBackPressed() {
        web.evaluateJavascript("!!(window.mergedayPhone && mergedayPhone.back())", done -> {
            if (!"true".equals(done)) moveTaskToBack(true);
        });
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        super.onRequestPermissionsResult(code, names, results);
        if (code == ASK_NOTIFY) answer();
    }

    private void answer() {
        web.evaluateJavascript("mergedayPhone.answered()", null);
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code != PICK_FILE || picked == null) return;
        picked.onReceiveValue(result == RESULT_OK && data != null && data.getData() != null ? new Uri[] {data.getData()} : null);
        picked = null;
    }

    private boolean open(Uri uri) {
        if (!"https".equals(uri.getScheme())) return false;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
            return true;
        } catch (RuntimeException none) {
            return false;
        }
    }

    private class Pages extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (!HOST.equals(uri.getHost())) return null;
            String path = uri.getPath() == null || uri.getPath().equals("/") ? "index.html" : uri.getPath().substring(1);
            try {
                String type = TYPES.getOrDefault(path.substring(path.lastIndexOf('.') + 1), "application/octet-stream");
                return new WebResourceResponse(type, "utf-8", getAssets().open(path));
            } catch (IOException missing) {
                return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", Map.of(), null);
            }
        }

        /** Only the app itself is shown here. GitHub opens in its own app or the browser. */
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (HOST.equals(request.getUrl().getHost())) return false;
            open(request.getUrl());
            return true;
        }
    }

    private class Files extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (picked != null) picked.onReceiveValue(null);
            picked = callback;
            // Backups are JSON, which many file apps don't recognise as a type.
            Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
            try {
                startActivityForResult(pick, PICK_FILE);
                return true;
            } catch (RuntimeException none) {
                picked = null;
                return false;
            }
        }
    }

    /** What app/android.js can call. These run off the main thread. */
    private class Bridge {
        @JavascriptInterface
        public boolean copy(String text) {
            getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Mergeday", text));
            return true;
        }

        /** Saves to Downloads. A calendar file is then handed to the calendar app. */
        @JavascriptInterface
        public boolean save(String name, String text, String type) {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, name);
            values.put(MediaStore.Downloads.MIME_TYPE, type);
            try {
                Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                    out.write(text.getBytes(StandardCharsets.UTF_8));
                }
                if (type.equals("text/calendar")) runOnUiThread(() -> {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uri, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                    } catch (RuntimeException none) {
                        // No calendar app takes files. It's in Downloads.
                    }
                });
                return true;
            } catch (IOException | RuntimeException failed) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean mayNotify() {
            return Reminders.allowed(MainActivity.this);
        }

        @JavascriptInterface
        public void askNotify() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, ASK_NOTIFY);
                } else answer();
            });
        }

        @JavascriptInterface
        public void notify(String title, String body, String tag) {
            Reminders.show(MainActivity.this, title, body, tag);
        }

        /** Replaces every planned reminder with this JSON list of {at, title, body, tag}. */
        @JavascriptInterface
        public void plan(String list) {
            Reminders.plan(MainActivity.this, list);
        }

        @JavascriptInterface
        public void bars(String above, String below) {
            int newUp = Color.parseColor(above);
            int newDown = Color.parseColor(below);
            runOnUiThread(() -> {
                int oldUp = up;
                int oldDown = down;
                ArgbEvaluator mix = new ArgbEvaluator();
                if (fade != null) fade.cancel();
                fade = ValueAnimator.ofFloat(0, 1).setDuration(shown ? 180 : 0);
                fade.addUpdateListener(step -> paint((int) mix.evaluate(step.getAnimatedFraction(), oldUp, newUp),
                    (int) mix.evaluate(step.getAnimatedFraction(), oldDown, newDown)));
                fade.start();
                int flags = (Color.luminance(newUp) > .3 ? View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR : 0)
                    | (Color.luminance(newDown) > .3 ? View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0);
                getWindow().getDecorView().setSystemUiVisibility(flags);
            });
        }

        /** The first page is drawn. */
        @JavascriptInterface
        public void ready() {
            runOnUiThread(() -> shown = true);
        }

        /** A small tap under the finger. */
        @JavascriptInterface
        public void tick() {
            runOnUiThread(() -> web.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK));
        }
    }
}
