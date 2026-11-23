package com.xyzw.webhelper;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.IOException;
import java.net.URL;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;

/**
 * 抖音扫码的原生发送层（前端名 `DouyinHttp`）。
 *
 * 为什么不让 Go 代理发：抖音对 passport 接口做 TLS 指纹（JA3/JA4）与运行时指纹判定，
 * 由 Go 的 crypto/tls 发请求时会被判成「环境不可信」，表现为
 * `2046 为保障你的账号安全，请前往抖音APP完成验证`。Android 上 OkHttp 用的就是
 * 系统 Conscrypt/BoringSSL，与 Chrome 同一套 TLS 实现，指纹最接近真实浏览器。
 *
 * 这里只接管「发送」：a_bogus 签名、参数装配、Cookie 罐仍在 JS 侧（src/utils/douyinOAuth.ts），
 * 所以语义要与原 Go 代理 / vite 中间件保持一致：
 *   - 请求头 x-dy-cookies 转成 Cookie，响应 Set-Cookie 收成 x-dy-cookies 回传
 *   - 3xx 手动逐跳，逐跳累积 Cookie（sessionid 常落在中间跳上）
 *   - 301/302/303 降级为 GET，307/308 保留方法与请求体
 */
@CapacitorPlugin(name = "DouyinHttp")
public class DouyinHttpPlugin extends Plugin {

    private static final String COOKIE_HEADER = "x-dy-cookies";
    private static final int MAX_HOPS = 6;
    private static final String DEFAULT_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
                    + "Chrome/120.0.0.0 Safari/537.36";

    private OkHttpClient client;

    private synchronized OkHttpClient client() {
        if (client == null) {
            client = new OkHttpClient.Builder()
                    // 自己跟跳转，才能逐跳收 Set-Cookie
                    .followRedirects(false)
                    .followSslRedirects(false)
                    .connectTimeout(15, TimeUnit.SECONDS)
                    .readTimeout(25, TimeUnit.SECONDS)
                    .writeTimeout(15, TimeUnit.SECONDS)
                    .build();
        }
        return client;
    }

    /** 简易 Cookie 罐：只认 name=value，忽略 Domain/Path/过期时间（与原代理一致） */
    private static final class CookieJar {
        final LinkedHashMap<String, String> values = new LinkedHashMap<>();

        CookieJar(String initial) {
            if (initial == null) return;
            for (String pair : initial.split(";")) {
                put(pair);
            }
        }

        void put(String pair) {
            String item = pair == null ? "" : pair.trim();
            int idx = item.indexOf('=');
            if (idx <= 0) return;
            values.put(item.substring(0, idx).trim(), item.substring(idx + 1).trim());
        }

        void absorb(Response response) {
            List<String> cookies = response.headers("Set-Cookie");
            for (String raw : cookies) {
                String pair = raw;
                int semi = pair.indexOf(';');
                if (semi >= 0) pair = pair.substring(0, semi);
                put(pair);
            }
        }

        String header() {
            if (values.isEmpty()) return "";
            StringBuilder sb = new StringBuilder();
            for (Map.Entry<String, String> entry : values.entrySet()) {
                if (sb.length() > 0) sb.append("; ");
                sb.append(entry.getKey()).append('=').append(entry.getValue());
            }
            return sb.toString();
        }
    }

    @PluginMethod
    public void request(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.isEmpty()) {
            call.reject("url 不能为空");
            return;
        }

        String method = call.getString("method", "GET");
        String body = call.getString("body");
        JSObject headers = call.getObject("headers");
        Integer timeout = call.getInt("timeout", 0);

        // 主线程只做参数整理，网络放到后台线程，避免卡 UI
        new Thread(() -> execute(call, url, method, body, headers,
                timeout == null ? 0 : timeout)).start();
    }

    /**
     * 取请求头，**忽略大小写**。
     *
     * JS 侧 `new Headers(init.headers)` 会把键名统一成小写再传过来，
     * 这里如果按 `optString("Content-Type")` 取，永远拿到 null，
     * 于是 RequestBody 的 media type 退化成 text/plain，OkHttp 的
     * BridgeInterceptor 又会用 media type 覆盖显式的 Content-Type 头 ——
     * check_qrconnect 的 form 请求就变成了 text/plain。
     */
    private static String headerIgnoreCase(JSObject headers, String name) {
        if (headers == null) return null;
        Iterator<String> keys = headers.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            if (name.equalsIgnoreCase(key)) return headers.optString(key, null);
        }
        return null;
    }

    private void execute(PluginCall call, String url, String method, String body, JSObject headers,
                         int timeoutMs) {
        String currentUrl = url;
        String currentMethod = (method == null ? "GET" : method).toUpperCase();
        String currentBody = body;

        String cookieInit = headerIgnoreCase(headers, COOKIE_HEADER);
        String contentType = headerIgnoreCase(headers, "Content-Type");

        CookieJar jar = new CookieJar(cookieInit);

        // 前端传的是「整个请求」的超时，手动逐跳时按剩余时间收紧每一跳，
        // 否则轮询会卡满 25s 的 readTimeout，页面上表现为二维码界面不动。
        final long deadline = timeoutMs > 0 ? System.currentTimeMillis() + timeoutMs : 0L;

        try {
            for (int hop = 0; hop < MAX_HOPS; hop++) {
                Request.Builder builder = new Request.Builder().url(currentUrl);
                if (headers != null) {
                    Iterator<String> keys = headers.keys();
                    while (keys.hasNext()) {
                        String key = keys.next();
                        if (COOKIE_HEADER.equalsIgnoreCase(key) || "Cookie".equalsIgnoreCase(key)) continue;
                        if ("User-Agent".equalsIgnoreCase(key)) continue;
                        builder.header(key, headers.optString(key, ""));
                    }
                }
                // UA 由原生层统一给（前端不传），保证与 a_bogus 里混入的 UA 一致
                builder.header("User-Agent", DEFAULT_UA);

                String cookieText = jar.header();
                if (!cookieText.isEmpty()) builder.header("Cookie", cookieText);

                RequestBody requestBody = null;
                if (currentBody != null) {
                    MediaType mediaType = MediaType.parse(
                            contentType != null ? contentType : "text/plain; charset=utf-8");
                    requestBody = RequestBody.create(currentBody, mediaType);
                }
                builder.method(currentMethod, requestBody);

                OkHttpClient http = client();
                if (deadline > 0) {
                    long remain = deadline - System.currentTimeMillis();
                    if (remain <= 0) throw new IOException("请求超时");
                    http = http.newBuilder()
                            .connectTimeout(Math.min(remain, 15_000L), TimeUnit.MILLISECONDS)
                            .readTimeout(remain, TimeUnit.MILLISECONDS)
                            .build();
                }

                Response response = http.newCall(builder.build()).execute();
                jar.absorb(response);

                int status = response.code();
                String location = response.header("Location");

                if (status >= 300 && status < 400 && location != null && !location.isEmpty()) {
                    response.close();
                    // 301/302/303 浏览器会转 GET 并丢 body；307/308 保留
                    if (status != 307 && status != 308) {
                        currentMethod = "GET";
                        currentBody = null;
                    }
                    currentUrl = new URL(new URL(currentUrl), location).toString();
                    continue;
                }

                String text = response.body() == null ? "" : response.body().string();
                JSObject ret = new JSObject();
                ret.put("status", status);
                ret.put("body", text);

                JSObject outHeaders = new JSObject();
                for (String name : response.headers().names()) {
                    outHeaders.put(name, response.header(name));
                }
                if (!jar.header().isEmpty()) {
                    outHeaders.put(COOKIE_HEADER, jar.header());
                }
                ret.put("headers", outHeaders);

                response.close();
                call.resolve(ret);
                return;
            }

            call.reject("上游跳转次数过多，未拿到最终响应");
        } catch (Exception e) {
            call.reject("原生请求失败：" + e.getMessage());
        }
    }
}
