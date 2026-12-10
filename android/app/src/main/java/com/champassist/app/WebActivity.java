package com.champassist.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Bundle;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.widget.FrameLayout;

import org.json.JSONException;
import org.json.JSONObject;

/** The full app (team editor, manual battle screen, info) in a WebView, sharing storage with the overlay. */
public class WebActivity extends Activity {
    private static final int PICK = 41;
    private WebView web;
    private ValueCallback<Uri[]> pending;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        FrameLayout root = new FrameLayout(this);
        web = new WebView(this);
        WebHost.setup(web, this);
        web.addJavascriptInterface(new AppBridge(), "AndroidApp");
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (pending != null) pending.onReceiveValue(null);
                pending = cb;
                try {
                    startActivityForResult(params.createIntent(), PICK);
                } catch (ActivityNotFoundException e) {
                    pending = null;
                    return false;
                }
                return true;
            }
        });
        root.addView(web);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            v.setPadding(i.left, i.top, i.right, i.bottom);
            return insets;
        });
        setContentView(root);
        web.loadUrl(url(getIntent()));
    }

    private static String url(Intent i) {
        String page = i == null ? null : i.getStringExtra("page");
        return WebHost.BASE + "index.html" + (page == null || page.isEmpty() ? "" : "#" + page);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String page = intent.getStringExtra("page");
        if (page != null && !page.isEmpty()) {
            web.evaluateJavascript("location.hash=" + JSONObject.quote(page), null);
        }
    }

    @SuppressWarnings("deprecation")
    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != PICK || pending == null) return;
        pending.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
        pending = null;
    }

    /** Opened from the panel over the game: going back returns to the game. */
    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        if (getIntent() != null && getIntent().getBooleanExtra("fromGame", false)) {
            Intent game = getPackageManager().getLaunchIntentForPackage(AssistService.GAME);
            finish();
            if (game != null) startActivity(game);
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    /** window.AndroidApp in index.html */
    final class AppBridge {
        @JavascriptInterface
        public String info() {
            try {
                JSONObject o = new JSONObject();
                o.put("app", BuildConfig.VERSION_NAME);
                o.put("code", BuildConfig.VERSION_CODE);
                o.put("repo", BuildConfig.REPO);
                o.put("release", Updater.releaseUrl());
                o.put("service", MainActivity.serviceOn(WebActivity.this));
                o.put("last", Updater.prefs(WebActivity.this).getString("lastMsg", ""));
                o.put("needApk", Updater.prefs(WebActivity.this).getBoolean("needApk", false));
                return o.toString();
            } catch (JSONException e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void checkUpdate() {
            runOnUiThread(() -> Updater.checkInBackground(WebActivity.this, true, msg -> {
                if (web != null) web.evaluateJavascript("window.__appUpdate&&__appUpdate(" + JSONObject.quote(msg) + ")", null);
            }));
        }

        @JavascriptInterface
        public void openUrl(String url) {
            if (url == null || !url.startsWith("https://")) return;
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                } catch (ActivityNotFoundException ignored) {
                    // no browser
                }
            });
        }

        @JavascriptInterface
        public void copy(String text) {
            if (text == null) return;
            runOnUiThread(() -> {
                ClipboardManager cm = getSystemService(ClipboardManager.class);
                if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("배틀 어시스트", text));
            });
        }

        @JavascriptInterface
        public void reload() {
            runOnUiThread(() -> {
                if (web != null) web.reload();
            });
        }
    }
}
