package com.champassist.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;

/**
 * Keeps the screens and data current without reinstalling: reads docs/update.json from the
 * GitHub repository (at its newest commit), downloads only files whose SHA-1 differs from
 * what the app has, checks every download, then swaps them in. The APK copy stays as fallback.
 */
final class Updater {
    interface Done {
        void result(String msg);
    }

    private static final long MIN_GAP_MS = 6L * 60 * 60 * 1000;
    private static final Pattern SAFE = Pattern.compile("^[A-Za-z0-9_-][A-Za-z0-9._-]*(/[A-Za-z0-9_-][A-Za-z0-9._-]*)*\\.(html|js|json|css|png|txt|webmanifest)$");
    private static final Pattern SHA = Pattern.compile("^[0-9a-f]{40}$");
    private static final AtomicBoolean RUNNING = new AtomicBoolean(false);
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    private Updater() {}

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("update", Context.MODE_PRIVATE);
    }

    static String releaseUrl() {
        return BuildConfig.REPO.isEmpty() ? "" : "https://github.com/" + BuildConfig.REPO + "/releases/latest";
    }

    /** A newly installed APK carries newer files than old downloads: start from the APK copy. */
    static void resetIfNewApk(Context c) {
        SharedPreferences sp = prefs(c);
        if (sp.getInt("apk", -1) != BuildConfig.VERSION_CODE) {
            deleteTree(WebHost.webDir(c));
            sp.edit().putInt("apk", BuildConfig.VERSION_CODE).remove("needApk").apply();
        }
    }

    static void checkInBackground(Context ctx, boolean force, Done done) {
        final Context c = ctx.getApplicationContext();
        if (BuildConfig.REPO.isEmpty()) {
            post(done, "이 빌드에는 업데이트 주소가 없어요");
            return;
        }
        final SharedPreferences sp = prefs(c);
        long now = System.currentTimeMillis();
        if (!force && now - sp.getLong("lastCheck", 0) < MIN_GAP_MS) return;
        if (!RUNNING.compareAndSet(false, true)) {
            post(done, "이미 확인하는 중이에요");
            return;
        }
        sp.edit().putLong("lastCheck", now).apply();
        new Thread(() -> {
            String msg;
            try {
                msg = run(c);
            } catch (Exception e) {
                msg = "확인하지 못했어요. 인터넷 연결을 확인해 주세요.";
            } finally {
                RUNNING.set(false);
            }
            sp.edit().putString("lastMsg", msg).putLong("lastMsgAt", System.currentTimeMillis()).apply();
            post(done, msg);
        }, "updater").start();
    }

    private static void post(Done done, String msg) {
        if (done != null) MAIN.post(() -> done.result(msg));
    }

    private static String run(Context c) throws Exception {
        resetIfNewApk(c);
        String sha = latestCommit();
        String base = "https://raw.githubusercontent.com/" + BuildConfig.REPO + "/" + (sha != null ? sha : "main") + "/docs/";
        JSONObject man = new JSONObject(new String(get(base + "update.json", 1 << 20), StandardCharsets.UTF_8));
        if (!"champions-assist-update".equals(man.optString("kind"))) throw new IOException("bad manifest");
        int minApk = man.optInt("minApk", 0);
        if (minApk > BuildConfig.VERSION_CODE) {
            prefs(c).edit().putBoolean("needApk", true).apply();
            return "새 앱이 나왔어요. '새 앱 받기'로 설치해 주세요 (데이터 " + man.optString("reg") + " · " + man.optString("built") + ").";
        }
        prefs(c).edit().putBoolean("needApk", false).apply();
        JSONObject files = man.getJSONObject("files");
        File root = WebHost.webDir(c);
        File tmp = new File(c.getFilesDir(), "web-tmp");
        deleteTree(tmp);
        List<String> changed = new ArrayList<>();
        Iterator<String> it = files.keys();
        while (it.hasNext()) {
            String path = it.next();
            if (!SAFE.matcher(path).matches() || path.contains("..")) continue;
            JSONObject f = files.getJSONObject(path);
            String want = f.getString("sha1");
            if (want.equals(localSha1(c, path))) continue;
            int limit = Math.max(1024, f.optInt("size", 0)) + 1024;
            byte[] body = get(base + path, Math.min(limit, 32 << 20));
            if (!want.equals(hex(sha1(body)))) throw new IOException("checksum " + path);
            File out = new File(tmp, path);
            File dir = out.getParentFile();
            if (dir != null && !dir.isDirectory() && !dir.mkdirs()) throw new IOException("mkdir " + dir);
            try (OutputStream os = new FileOutputStream(out)) {
                os.write(body);
            }
            changed.add(path);
        }
        String label = man.optString("reg") + " · " + man.optString("built");
        if (changed.isEmpty()) {
            deleteTree(tmp);
            return "최신이에요 (데이터 " + label + ")";
        }
        for (String path : changed) {
            File src = new File(tmp, path);
            File dst = new File(root, path);
            File dir = dst.getParentFile();
            if (dir != null && !dir.isDirectory() && !dir.mkdirs()) throw new IOException("mkdir " + dir);
            if (dst.exists() && !dst.delete()) throw new IOException("replace " + path);
            if (!src.renameTo(dst)) throw new IOException("move " + path);
        }
        deleteTree(tmp);
        return "업데이트했어요: 데이터 " + label + ", 파일 " + changed.size() + "개. 다음에 게임을 켤 때부터 적용돼요.";
    }

    /** Newest commit on main, so every file comes from the same snapshot; null if unknown. */
    private static String latestCommit() {
        try {
            HttpURLConnection con = open("https://api.github.com/repos/" + BuildConfig.REPO + "/commits/main");
            con.setRequestProperty("Accept", "application/vnd.github.sha");
            try {
                if (con.getResponseCode() != 200) return null;
                String s = new String(readAll(con.getInputStream(), 256), StandardCharsets.UTF_8).trim();
                return SHA.matcher(s).matches() ? s : null;
            } finally {
                con.disconnect();
            }
        } catch (IOException e) {
            return null;
        }
    }

    private static HttpURLConnection open(String url) throws IOException {
        HttpURLConnection con = (HttpURLConnection) new URL(url).openConnection();
        con.setConnectTimeout(15000);
        con.setReadTimeout(30000);
        con.setInstanceFollowRedirects(true);
        con.setUseCaches(false);
        con.setRequestProperty("User-Agent", "ChampionsAssist/" + BuildConfig.VERSION_NAME);
        return con;
    }

    private static byte[] get(String url, int limit) throws IOException {
        HttpURLConnection con = open(url);
        try {
            if (con.getResponseCode() != 200) throw new IOException("HTTP " + con.getResponseCode() + " " + url);
            return readAll(con.getInputStream(), limit);
        } finally {
            con.disconnect();
        }
    }

    private static byte[] readAll(InputStream in, int limit) throws IOException {
        try (InputStream is = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = is.read(buf)) > 0) {
                out.write(buf, 0, n);
                if (out.size() > limit) throw new IOException("too large");
            }
            return out.toByteArray();
        }
    }

    /** SHA-1 of the file the app uses now (downloaded copy first, then the APK copy). */
    private static String localSha1(Context c, String path) {
        try (InputStream in = WebHost.open(c, path)) {
            MessageDigest md = MessageDigest.getInstance("SHA-1");
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
            return hex(md.digest());
        } catch (IOException | NoSuchAlgorithmException e) {
            return null;
        }
    }

    private static byte[] sha1(byte[] b) throws NoSuchAlgorithmException {
        return MessageDigest.getInstance("SHA-1").digest(b);
    }

    private static String hex(byte[] b) {
        StringBuilder sb = new StringBuilder(b.length * 2);
        for (byte x : b) sb.append(String.format("%02x", x));
        return sb.toString();
    }

    static void deleteTree(File f) {
        if (f == null || !f.exists()) return;
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteTree(k);
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    /** Data version the app is using now, from version.json. */
    static String dataLabel(Context c) {
        try (InputStream in = WebHost.open(c, "version.json")) {
            JSONObject v = new JSONObject(new String(readAll(in, 1 << 16), StandardCharsets.UTF_8));
            return v.optString("reg") + " · " + v.optString("built") + " (" + v.optString("version") + ")";
        } catch (Exception e) {
            return "알 수 없음";
        }
    }
}
