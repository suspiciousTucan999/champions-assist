package com.champassist.app;

import android.accessibilityservice.AccessibilityService;
import android.annotation.SuppressLint;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Point;
import android.hardware.HardwareBuffer;
import android.hardware.display.DisplayManager;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.Display;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;

/**
 * Wakes up when Pokémon Champions comes to the front: shows the assist bubble/panel and a
 * HUD layer over the game, and reads the screen about once a second with on-device OCR.
 * Screenshots stay in memory on the phone; nothing is saved or sent anywhere.
 */
public class AssistService extends AccessibilityService {
    static final String GAME = "jp.pokemon.pokemonchampions";
    static volatile boolean connected;

    private static final long INTERVAL_MS = 1100;   // the system allows one screenshot per second
    private static final int OCR_SHORT_SIDE = 1080;  // text recognition input
    private static final int IMAGE_SHORT_SIDE = 720; // team preview picture for the icon matcher

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    /** the worker, but quiet once the service is shutting down */
    private final Executor work = r -> {
        try {
            worker.execute(r);
        } catch (RejectedExecutionException ignored) {
            // service is being destroyed
        }
    };
    private WindowManager wm;
    private WebView panel;
    private WebView hud;
    private WindowManager.LayoutParams panelLp;
    private Ocr ocr;
    private boolean active;    // overlays exist
    private boolean paused;    // our own app page is in front: overlays hidden, no capture
    private boolean busy;
    private boolean wantClean;
    private volatile int[] ovRect;
    private int screenW;
    private int screenH;
    private int bubbleX;
    private int bubbleY;
    private String mode = "bubble";
    private final int[] loc = new int[2];

    // bubble dragging
    private float downX;
    private float downY;
    private int startX;
    private int startY;
    private boolean dragging;

    private final Runnable stopLater = this::stopSession;
    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            if (!active || paused) return;
            capture();
            main.postDelayed(this, INTERVAL_MS);
        }
    };

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        connected = true;
        wm = (WindowManager) getSystemService(WINDOW_SERVICE);
        Updater.resetIfNewApk(this);
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent e) {
        if (e == null || e.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) return;
        CharSequence p = e.getPackageName();
        if (p == null) return;
        String pkg = p.toString();
        if (pkg.equals(GAME)) {
            main.removeCallbacks(stopLater);
            if (!active) startSession();
            else if (paused) resume();
            return;
        }
        if (pkg.equals(getPackageName())) {
            // our own team page opened from the panel: step aside until the game is back
            CharSequence cls = e.getClassName();
            if (active && cls != null && cls.toString().endsWith("Activity")) {
                main.removeCallbacks(stopLater);
                pause();
            }
            return;
        }
        if (ignorable(pkg)) return;
        if (active) {
            main.removeCallbacks(stopLater);
            main.postDelayed(stopLater, 1500);
        }
    }

    /** windows that open over the game without the game leaving the screen */
    private static boolean ignorable(String pkg) {
        return pkg.equals("android") || pkg.equals("com.android.systemui")
                || pkg.contains("inputmethod") || pkg.contains("keyboard") || pkg.contains("honeyboard");
    }

    @Override
    public void onInterrupt() {
    }

    @Override
    public boolean onUnbind(Intent intent) {
        connected = false;
        return super.onUnbind(intent);
    }

    @Override
    public void onDestroy() {
        connected = false;
        stopSession();
        if (ocr != null) {
            ocr.close();
            ocr = null;
        }
        worker.shutdown();
        super.onDestroy();
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    /* ---------- session ---------- */

    private void startSession() {
        if (active || wm == null) return;
        active = true;
        paused = false;
        busy = false;
        measureScreen();
        if (ocr == null) ocr = new Ocr();
        try {
            createOverlays();
        } catch (RuntimeException ex) {
            removeOverlays();
            active = false;
            return;
        }
        Updater.checkInBackground(this, false, null);
        main.postDelayed(tick, 900);
    }

    private void stopSession() {
        main.removeCallbacks(tick);
        main.removeCallbacks(stopLater);
        if (!active) return;
        active = false;
        paused = false;
        busy = false;
        wantClean = false;
        removeOverlays();
    }

    private void pause() {
        if (!active || paused) return;
        paused = true;
        main.removeCallbacks(tick);
        setOverlaysVisible(false);
    }

    private void resume() {
        if (!active || !paused) return;
        paused = false;
        busy = false;
        setOverlaysVisible(true);
        main.removeCallbacks(tick);
        main.postDelayed(tick, 500);
    }

    @SuppressWarnings("deprecation")
    private void measureScreen() {
        DisplayManager dm = getSystemService(DisplayManager.class);
        Display d = dm == null ? null : dm.getDisplay(Display.DEFAULT_DISPLAY);
        if (d != null) {
            Point pt = new Point();
            d.getRealSize(pt);
            screenW = pt.x;
            screenH = pt.y;
        } else {
            screenW = getResources().getDisplayMetrics().widthPixels;
            screenH = getResources().getDisplayMetrics().heightPixels;
        }
    }

    /* ---------- overlay windows ---------- */

    private WindowManager.LayoutParams overlayParams(int w, int h, int extraFlags) {
        WindowManager.LayoutParams lp = new WindowManager.LayoutParams(w, h,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                        | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
                        | WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED
                        | WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                        | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                        | extraFlags,
                PixelFormat.TRANSLUCENT);
        lp.gravity = Gravity.TOP | Gravity.START;
        lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
        lp.setFitInsetsTypes(0);
        return lp;
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface", "ClickableViewAccessibility"})
    private void createOverlays() {
        // HUD: the whole screen, never takes touches
        hud = new WebView(this);
        WebHost.setup(hud, this);
        hud.setBackgroundColor(Color.TRANSPARENT);
        WindowManager.LayoutParams hudLp = overlayParams(
                WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE);
        wm.addView(hud, hudLp);
        hud.loadUrl(WebHost.BASE + "hud.html");

        // panel: a small bubble that opens into the side panel
        panel = new WebView(this);
        WebHost.setup(panel, this);
        panel.setBackgroundColor(Color.TRANSPARENT);
        panel.addJavascriptInterface(new Bridge(), "AndroidBridge");
        panel.setOnTouchListener(this::onPanelTouch);
        panelLp = overlayParams(dp(56), dp(56), 0);
        loadBubblePosition();
        panelLp.x = bubbleX;
        panelLp.y = bubbleY;
        mode = "bubble";
        wm.addView(panel, panelLp);
        panel.loadUrl(WebHost.BASE + "overlay.html");
    }

    private void removeOverlays() {
        if (panel != null) {
            try {
                wm.removeView(panel);
            } catch (RuntimeException ignored) {
                // already gone
            }
            panel.destroy();
            panel = null;
        }
        if (hud != null) {
            try {
                wm.removeView(hud);
            } catch (RuntimeException ignored) {
                // already gone
            }
            hud.destroy();
            hud = null;
        }
    }

    private void setOverlaysVisible(boolean on) {
        int v = on ? View.VISIBLE : View.INVISIBLE;
        if (panel != null) panel.setVisibility(v);
        if (hud != null) hud.setVisibility(v);
    }

    /** In bubble mode the bubble is dragged here (screen coordinates); a tap opens the panel. */
    private boolean onPanelTouch(View v, MotionEvent ev) {
        if (!"bubble".equals(mode)) return false;
        switch (ev.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                downX = ev.getRawX();
                downY = ev.getRawY();
                startX = bubbleX;
                startY = bubbleY;
                dragging = false;
                return true;
            case MotionEvent.ACTION_MOVE: {
                float dx = ev.getRawX() - downX;
                float dy = ev.getRawY() - downY;
                if (!dragging && Math.hypot(dx, dy) > dp(8)) dragging = true;
                if (dragging) {
                    bubbleX = startX + Math.round(dx);
                    bubbleY = startY + Math.round(dy);
                    clampBubble();
                    applyMode("bubble");
                }
                return true;
            }
            case MotionEvent.ACTION_UP:
                if (dragging) saveBubblePosition();
                else js("window.Assist&&Assist.tapBubble&&Assist.tapBubble()");
                dragging = false;
                return true;
            case MotionEvent.ACTION_CANCEL:
                if (dragging) saveBubblePosition();
                dragging = false;
                return true;
            default:
                return true;
        }
    }

    private void js(String code) {
        if (panel != null) panel.evaluateJavascript(code, null);
    }

    /* ---------- capture and text recognition ---------- */

    private void capture() {
        if (busy || !active || paused || panel == null) return;
        busy = true;
        ovRect = panelRect();
        if (wantClean) {
            // team preview: take this one frame without our own windows on top
            wantClean = false;
            setOverlaysVisible(false);
            main.postDelayed(() -> shoot(true), 160);
        } else {
            shoot(false);
        }
    }

    private int[] panelRect() {
        if (panel == null) return null;
        panel.getLocationOnScreen(loc);
        return new int[]{loc[0], loc[1], loc[0] + panel.getWidth(), loc[1] + panel.getHeight()};
    }

    private void shoot(final boolean clean) {
        if (!active || paused) {
            if (clean) setOverlaysVisible(!paused);
            busy = false;
            return;
        }
        takeScreenshot(Display.DEFAULT_DISPLAY, work, new TakeScreenshotCallback() {
            @Override
            public void onSuccess(ScreenshotResult r) {
                if (clean) main.post(() -> {
                    if (active && !paused) setOverlaysVisible(true);
                });
                Bitmap soft = null;
                HardwareBuffer hb = r.getHardwareBuffer();
                try {
                    Bitmap hw = Bitmap.wrapHardwareBuffer(hb, r.getColorSpace());
                    if (hw != null) {
                        soft = hw.copy(Bitmap.Config.ARGB_8888, false);
                        hw.recycle();
                    }
                } catch (RuntimeException ignored) {
                    soft = null;
                } finally {
                    hb.close();
                }
                if (soft == null) {
                    main.post(() -> busy = false);
                    return;
                }
                process(soft, clean);
            }

            @Override
            public void onFailure(int code) {
                main.post(() -> {
                    if (clean && active && !paused) setOverlaysVisible(true);
                    busy = false;
                    if (code == ERROR_TAKE_SCREENSHOT_SECURE_WINDOW) status("secure");
                    else if (code == ERROR_TAKE_SCREENSHOT_NO_ACCESSIBILITY_ACCESS) status("nocap");
                });
            }
        });
    }

    /** Runs on the worker thread. */
    private void process(Bitmap soft, boolean clean) {
        final int w = soft.getWidth();
        final int h = soft.getHeight();
        String image = null;
        if (clean) {
            float s2 = Math.min(1f, IMAGE_SHORT_SIDE / (float) Math.min(w, h));
            Bitmap small = s2 < 1f
                    ? Bitmap.createScaledBitmap(soft, Math.round(w * s2), Math.round(h * s2), true)
                    : soft;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            small.compress(Bitmap.CompressFormat.JPEG, 88, out);
            if (small != soft) small.recycle();
            image = "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        }
        float s = Math.min(1f, OCR_SHORT_SIDE / (float) Math.min(w, h));
        final Bitmap forOcr = s < 1f
                ? Bitmap.createScaledBitmap(soft, Math.round(w * s), Math.round(h * s), true)
                : soft;
        if (forOcr != soft) soft.recycle();
        final String img = image;
        main.post(() -> {
            if (w != screenW || h != screenH) {
                screenW = w;
                screenH = h;
                relayout();
            }
            if (img != null) js("window.Assist&&Assist.onImage&&Assist.onImage('" + img + "')");
        });
        Ocr o = ocr;
        if (o == null) {
            forOcr.recycle();
            main.post(() -> busy = false);
            return;
        }
        o.read(forOcr, 1f / s, w, h, ovRect, work, json -> {
            forOcr.recycle();
            main.post(() -> {
                busy = false;
                if (json != null && active && !paused) js("window.Assist&&Assist.onFrame&&Assist.onFrame(" + json + ")");
            });
        });
    }

    private void status(String err) {
        js("window.Assist&&Assist.onStatus&&Assist.onStatus({fg:true,err:'" + err + "'})");
    }

    /* ---------- panel and bubble placement ---------- */

    private void loadBubblePosition() {
        SharedPreferences sp = getSharedPreferences("overlay", MODE_PRIVATE);
        bubbleX = Math.round(sp.getFloat("bx", 0.01f) * screenW);
        bubbleY = Math.round(sp.getFloat("by", 0.42f) * screenH);
        clampBubble();
    }

    private void saveBubblePosition() {
        if (screenW <= 0 || screenH <= 0) return;
        getSharedPreferences("overlay", MODE_PRIVATE).edit()
                .putFloat("bx", bubbleX / (float) screenW)
                .putFloat("by", bubbleY / (float) screenH)
                .apply();
    }

    private void clampBubble() {
        bubbleX = Math.max(0, Math.min(bubbleX, screenW - dp(56)));
        bubbleY = Math.max(0, Math.min(bubbleY, screenH - dp(56)));
    }

    private void relayout() {
        if (panel == null) return;
        loadBubblePosition();
        applyMode(mode);
    }

    private void applyMode(String m) {
        if (panel == null || panelLp == null) return;
        mode = m;
        if (m.startsWith("panel")) {
            int w;
            int h;
            if (screenW >= screenH) {
                w = Math.min(dp(460), Math.round(screenW * 0.46f));
                h = screenH - dp(16);
            } else {
                w = screenW - dp(16);
                h = Math.round(screenH * 0.55f);
            }
            panelLp.width = w;
            panelLp.height = h;
            panelLp.y = dp(8);
            panelLp.x = m.endsWith("left") ? dp(8) : screenW - w - dp(8);
        } else {
            panelLp.width = dp(56);
            panelLp.height = dp(56);
            panelLp.x = bubbleX;
            panelLp.y = bubbleY;
        }
        try {
            wm.updateViewLayout(panel, panelLp);
        } catch (RuntimeException ignored) {
            // the window was removed meanwhile
        }
    }

    /** Called from the overlay page (overlay.js). */
    final class Bridge {
        @JavascriptInterface
        public void requestFrame() {
            main.post(() -> wantClean = true);
        }

        @JavascriptInterface
        public void setMode(String m) {
            main.post(() -> applyMode(m == null ? "bubble" : m));
        }

        @JavascriptInterface
        public void moveBy(int dx, int dy) {
            // dragging is handled natively in onPanelTouch
        }

        @JavascriptInterface
        public void hud(String json) {
            main.post(() -> {
                if (hud == null || json == null) return;
                hud.getLocationOnScreen(loc);
                String call = "window.Hud?Hud.render(" + JSONObject.quote(json) + "," + loc[0] + "," + loc[1] + "):null";
                hud.evaluateJavascript(call, rects -> {
                    if (rects != null && !"null".equals(rects)) {
                        js("window.Assist&&Assist.onHudRects&&Assist.onHudRects(" + rects + ")");
                    }
                });
            });
        }

        @JavascriptInterface
        public void openApp(String page) {
            main.post(() -> {
                Intent i = new Intent(AssistService.this, WebActivity.class);
                i.putExtra("page", page == null ? "" : page);
                i.putExtra("fromGame", true);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                startActivity(i);
            });
        }

        @JavascriptInterface
        public void toast(String msg) {
            main.post(() -> Toast.makeText(AssistService.this, msg, Toast.LENGTH_SHORT).show());
        }
    }
}
