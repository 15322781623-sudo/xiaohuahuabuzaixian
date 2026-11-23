package com.xyzw.webhelper;

import android.annotation.SuppressLint;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.util.Log;
import android.view.Gravity;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;

/**
 * 内嵌抖音登录页。
 *
 * 为什么要这么绕：抖音 web 扫码接口（check_qrconnect）会对「非浏览器发起」的请求做
 * 环境判定，用代理转发时表现为
 * `2046 为保障你的账号安全，请前往抖音APP完成验证后再进行登录`。
 * 参数、签名、Cookie 全部对齐也没用，差异在 TLS 指纹与运行时指纹上。
 *
 * 所以这里改由系统 WebView（Chrome 内核）打开真实的 www.douyin.com，让用户像平时
 * 一样扫码登录；登录成功后 sessionid 会落在 WebView 的 CookieManager 里，原生侧
 * 每秒读一次，拿到就回传，后续换取小游戏 code 仍走已有链路。
 *
 * 用桌面 UA：移动版页面不一定有扫码入口，桌面版登录页才有二维码。
 */
public class DouyinLoginActivity extends AppCompatActivity {

    public static final String EXTRA_SESSION_ID = "sessionid";

    private static final String TAG = "DouyinLogin";
    private static final String LOGIN_URL = "https://www.douyin.com";
    /** 与 src/utils/douyinOAuth.ts 的 DOUYIN_UA 保持一致 */
    private static final String UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
                    + "Chrome/120.0.0.0 Safari/537.36";
    /** 读 sessionid 时要覆盖的 URL：cookie 可能挂在 .douyin.com 上 */
    private static final String[] COOKIE_URLS = {
            "https://www.douyin.com",
            "https://www.douyin.com/",
            "https://douyin.com",
    };

    private WebView webView;
    private TextView tip;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean done = false;
    private long startedAt = 0;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);

        tip = new TextView(this);
        tip.setText("用抖音 App 扫码登录，成功后会自动返回");
        tip.setGravity(Gravity.CENTER);
        tip.setPadding(24, 28, 24, 28);
        tip.setTextColor(Color.parseColor("#333333"));
        root.addView(tip, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        webView = new WebView(this);
        root.addView(webView, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        // 抖音的登录态有时不是由当前页面直接写入的（弹窗/新窗口完成 SSO），
        // 自动检测失败时给一个手动出口，避免"扫完了但界面没反应"
        Button manual = new Button(this);
        manual.setText("已完成扫码？点此继续");
        manual.setAllCaps(false);
        manual.setOnClickListener(v -> {
            String sessionid = readSessionId();
            if (sessionid.isEmpty()) {
                tip.setText("还没检测到登录态：请确认手机上已点「确认登录」，并等页面跳回抖音首页");
            } else {
                finishWithSession(sessionid);
            }
        });
        root.addView(manual, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        setContentView(root);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setUserAgentString(UA);

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);

        // 关键：抖音的登录链路会 window.open 出新的窗口（SSO 回调页），
        // 默认 WebView 不支持多窗口，onCreateWindow 不回调、window.open 直接返回 null，
        // 表现就是"扫码成功但页面毫无反应、sessionid 永远不出现"。
        settings.setSupportMultipleWindows(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog,
                                          boolean isUserGesture, Message resultMsg) {
                // 用临时 WebView 接住新窗口地址，再在本 WebView 里打开，
                // 保证 cookie 落在同一个 CookieManager 会话里
                WebView temp = new WebView(DouyinLoginActivity.this);
                temp.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                        String url = request.getUrl() == null ? "" : request.getUrl().toString();
                        Log.i(TAG, "popup url=" + url);
                        if (url.startsWith("http")) {
                            webView.loadUrl(url);
                        }
                        v.destroy();
                        return true;
                    }
                });
                WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                transport.setWebView(temp);
                resultMsg.sendToTarget();
                return true;
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request.getUrl() == null ? "" : request.getUrl().toString();
                Log.i(TAG, "navigate=" + url);
                // 只有 http(s) 交给 WebView 自己加载；其它 scheme（如 snssdk1128://）丢弃
                return !url.startsWith("http");
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                Log.i(TAG, "pageFinished=" + url);
                // 页面跳转完成时立刻检查一次，不必等下一个轮询周期
                checkNow();
            }
        });

        webView.loadUrl(LOGIN_URL);

        startedAt = System.currentTimeMillis();
        handler.postDelayed(pollTask, 800);
    }

    /** 检测到登录态就回传并关闭 */
    private void checkNow() {
        if (done) return;
        String sessionid = readSessionId();
        if (!sessionid.isEmpty()) finishWithSession(sessionid);
    }

    private void finishWithSession(String sessionid) {
        if (done) return;
        done = true;
        handler.removeCallbacksAndMessages(null);
        Log.i(TAG, "sessionid acquired, len=" + sessionid.length());
        Intent data = new Intent();
        data.putExtra(EXTRA_SESSION_ID, sessionid);
        setResult(RESULT_OK, data);
        finish();
    }

    /** 轮询 CookieManager，出现 sessionid 即登录成功 */
    private final Runnable pollTask = new Runnable() {
        @Override
        public void run() {
            if (done) return;

            String sessionid = readSessionId();
            if (!sessionid.isEmpty()) {
                finishWithSession(sessionid);
                return;
            }

            // 超过 3 分钟还没登录态，说明大概率卡在了扫码/确认环节，给个明确提示
            if (System.currentTimeMillis() - startedAt > 180_000
                    && "用抖音 App 扫码登录，成功后会自动返回".contentEquals(tip.getText())) {
                tip.setText("还没检测到登录态：请确认手机上已点「确认登录」；若已确认仍无反应，点下方按钮重试");
            }

            handler.postDelayed(this, 800);
        }
    };

    /**
     * 只认 sessionid，不认 sessionid_ss（后者是 https 专用副本，不能换 code）。
     *
     * cookie 挂在 `.douyin.com` 上，按 URL 读取时要多试几个入口；
     * 同时把读到的 cookie 名打到 logcat（不打值），方便判断是"没登录"还是"名字不对"。
     */
    private String readSessionId() {
        CookieManager manager = CookieManager.getInstance();
        for (String url : COOKIE_URLS) {
            try {
                String cookie = manager.getCookie(url);
                if (cookie == null || cookie.isEmpty()) continue;
                for (String pair : cookie.split(";")) {
                    String item = pair.trim();
                    if (!item.startsWith("sessionid=")) continue;
                    String value = item.substring("sessionid=".length()).trim();
                    if (!value.isEmpty()) return value;
                }
            } catch (Exception e) {
                Log.w(TAG, "read cookie failed: " + e.getMessage());
            }
        }
        return "";
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
