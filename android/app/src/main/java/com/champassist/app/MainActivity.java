package com.champassist.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.View;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

/** Setup screen: permission status, team, game launch, updates. Everything else happens over the game. */
public class MainActivity extends Activity {
    private TextView serviceState;
    private TextView gameState;
    private TextView updateState;
    private Button newApk;
    private LinearLayout box;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        ScrollView scroll = new ScrollView(this);
        box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(20);
        box.setPadding(pad, pad, pad, pad);
        scroll.addView(box);
        scroll.setOnApplyWindowInsetsListener((v, insets) -> {
            Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            v.setPadding(i.left, i.top, i.right, i.bottom);
            return insets;
        });
        setContentView(scroll);

        title("배틀 어시스트", 24);
        text("포켓몬 챔피언스를 켜면 화면 위에 작은 '어시' 버튼이 자동으로 떠요. 상대 선출 예측, 기술별 난수·결정력·실수치, 상대의 주요 기술과 도구를 보여 줘요.", false);

        section("1. 접근성 권한 켜기");
        serviceState = text("", true);
        text("설정에서 '설치된 앱'의 '챔피언스 배틀 어시스트'를 켜 주세요. 회색으로 막혀 있으면 먼저 아래 '앱 정보 열기'에서 오른쪽 위 ⋮ 메뉴의 '제한된 설정 허용'을 누른 다음 다시 켜면 돼요.", false);
        button("접근성 설정 열기", v -> open(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)));
        button("앱 정보 열기", v -> open(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + getPackageName()))));

        section("2. 내 팀 등록");
        text("선출 예측과 대미지 계산에 쓰여요. 한 번만 등록하면 돼요.", false);
        button("내 팀 열기", v -> {
            Intent i = new Intent(this, WebActivity.class);
            i.putExtra("page", "team");
            startActivity(i);
        });

        section("3. 게임 켜기");
        gameState = text("", true);
        button("포켓몬 챔피언스 열기", v -> launchGame());

        section("업데이트");
        updateState = text("", true);
        button("지금 확인", v -> {
            updateState.setText("확인하는 중이에요");
            Updater.checkInBackground(this, true, msg -> refresh());
        });
        newApk = button("새 앱 받기", v -> {
            String url = Updater.releaseUrl();
            if (!url.isEmpty()) open(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        });
        button("수동 계산 화면 열기", v -> startActivity(new Intent(this, WebActivity.class)));

        section("개인정보");
        text("화면은 1초에 한 번 메모리에서만 읽고, 글자 인식도 휴대폰 안에서 해요. 찍은 화면과 읽은 글자는 저장하거나 밖으로 보내지 않아요. 인터넷은 데이터 업데이트를 받을 때 쓰고, 글자 인식 라이브러리(Google ML Kit)가 기기 종류나 처리 속도 같은 사용 통계를 Google에 보낼 수 있어요.", false);
        text("공식 대회나 규정상 보조 도구가 금지된 경기에서는 쓰지 마세요. 예측과 세트 추정은 통계로 낸 추정치예요.", false);
    }

    @Override
    protected void onResume() {
        super.onResume();
        refresh();
    }

    private void refresh() {
        boolean on = serviceOn(this);
        serviceState.setText(on ? (AssistService.connected ? "켜져 있어요 ✓" : "켜져 있어요 (연결 중)") : "아직 꺼져 있어요");
        boolean game = getPackageManager().getLaunchIntentForPackage(AssistService.GAME) != null;
        gameState.setText(game ? "게임이 설치되어 있어요. 이 버튼으로 켜거나 그냥 게임을 켜도 돼요." : "이 기기에서 포켓몬 챔피언스를 찾지 못했어요.");
        String last = Updater.prefs(this).getString("lastMsg", "");
        updateState.setText("앱 " + BuildConfig.VERSION_NAME + " · 데이터 " + Updater.dataLabel(this)
                + (last.isEmpty() ? "" : "\n" + last));
        newApk.setVisibility(Updater.releaseUrl().isEmpty() ? View.GONE : View.VISIBLE);
    }

    static boolean serviceOn(Context c) {
        String s = Settings.Secure.getString(c.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        if (TextUtils.isEmpty(s)) return false;
        ComponentName me = new ComponentName(c, AssistService.class);
        for (String part : s.split(":")) {
            ComponentName cn = ComponentName.unflattenFromString(part);
            if (me.equals(cn)) return true;
        }
        return false;
    }

    private void launchGame() {
        PackageManager pm = getPackageManager();
        Intent i = pm.getLaunchIntentForPackage(AssistService.GAME);
        if (i == null) {
            open(new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + AssistService.GAME)));
            return;
        }
        if (!serviceOn(this)) Toast.makeText(this, "접근성 권한이 꺼져 있어서 보조 창이 뜨지 않아요", Toast.LENGTH_LONG).show();
        startActivity(i);
    }

    private void open(Intent i) {
        try {
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "열 수 있는 화면이 없어요", Toast.LENGTH_SHORT).show();
        }
    }

    /* ---------- tiny view helpers ---------- */

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private void title(String s, int sp) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, 0, 0, dp(8));
        box.addView(t);
    }

    private void section(String s) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, dp(22), 0, dp(4));
        box.addView(t);
    }

    private TextView text(String s, boolean strong) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, strong ? 15 : 14);
        if (strong) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, dp(3), 0, dp(3));
        t.setLineSpacing(0, 1.15f);
        box.addView(t);
        return t;
    }

    private Button button(String s, View.OnClickListener l) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        b.setOnClickListener(l);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(6);
        box.addView(b, lp);
        return b;
    }
}
