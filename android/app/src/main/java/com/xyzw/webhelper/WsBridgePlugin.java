package com.xyzw.webhelper;

import android.app.Activity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;

import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okio.ByteString;

/**
 * 原生 WebSocket 桥接插件（APK / Capacitor 对等 EXE 的 Rust ws_connect 桥接）。
 *
 * <p>为什么需要它：
 * Android WebView 的 {@code shouldInterceptRequest} 拦截不到 WebSocket 握手，
 * 而 WebView 原生 WebSocket 发出的 Origin 是 {@code capacitor://localhost} 之类，
 * 会被上游中继（al.yuanxing.icu）以「校验不通过」拒绝（与 EXE 原生直连 403 同源问题）。
 * 因此由本原生插件用 okhttp 建立真实 wss 连接，并补上与 EXE 完全一致的
 * Origin / Referer / UA，再经 Capacitor 事件回传。</p>
 *
 * <p>协议与 EXE 严格对齐（game.html 的 ProxyBridge 依赖这些字段）：
 * - 事件名：{@code ws-state-<id>} / {@code ws-msg-<id>}（与 Tauri emit 同名）
 * - state payload：{@code {t:"open"|"close"|"error", message?}}
 * - msg payload：{@code {kind:"text"|"binary", data}}（binary 时 data 为字节数组，非 base64）
 * - connect 入参 {@code {url}}，出参 {@code {id}}
 * - send 入参 {@code {id, kind, data}}（binary 时 data 为字节数组的 JSON 字符串，与 EXE ws_send 约定一致）
 * - close 入参 {@code {id}}
 */
@CapacitorPlugin(name = "WsBridge")
public class WsBridgePlugin extends Plugin {

    private static final String ORIGIN = "https://xxz-xyzw.hortorgames.com";
    private static final String REFERER = "https://xxz-xyzw.hortorgames.com/";

    private final OkHttpClient client = new OkHttpClient();
    private final Map<String, WebSocket> sockets = new HashMap<>();
    private final AtomicLong idGen = new AtomicLong(1);

    @PluginMethod
    public void connect(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.trim().isEmpty()) {
            call.reject("WebSocket 地址为空");
            return;
        }
        // 可选：按目标域名指定 Origin/Referer。盐场（xxz-xyzw-new.hortorgames.com）
        // 与主服不是同一个域名，用主服的 Origin 会被判「客户端数据异常」；
        // 不传则沿用主服身份头，game.html 里 wx.connectSocket 的行为保持不变。
        String origin = call.getString("origin");
        String referer = call.getString("referer");
        if (origin == null || origin.trim().isEmpty()) origin = ORIGIN;
        if (referer == null || referer.trim().isEmpty()) referer = REFERER;

        final String id = String.valueOf(idGen.getAndIncrement());
        Request request = new Request.Builder()
                .url(url.trim())
                .header("Origin", origin)
                .header("Referer", referer)
                .header("User-Agent", WxHeaders.WX_UA)
                .build();
        // ★ 诊断：打印发出的握手请求头，确认 Origin/Referer/UA 已带上（token 在 query 中，仅打 path）
        android.util.Log.i("WsBridge", "connect path=" + url.trim().split("\\?")[0]
                + " Origin=" + request.header("Origin")
                + " Referer=" + request.header("Referer")
                + " UA=" + request.header("User-Agent"));
        WebSocket ws = client.newWebSocket(request, new WsListener(id));
        sockets.put(id, ws);

        JSObject ret = new JSObject();
        ret.put("id", id);
        call.resolve(ret);
    }

    @PluginMethod
    public void send(PluginCall call) {
        String id = call.getString("id");
        String kind = call.getString("kind");
        String data = call.getString("data");
        if (id == null || !sockets.containsKey(id)) {
            call.reject("WebSocket 连接不存在: " + id);
            return;
        }
        WebSocket ws = sockets.get(id);
        boolean ok;
        if ("binary".equals(kind)) {
            try {
                // data 为字节数组的 JSON 字符串（与 EXE 的 ws_send 约定一致）
                JSONArray arr = new JSONArray(data);
                byte[] bytes = new byte[arr.length()];
                for (int i = 0; i < arr.length(); i++) {
                    bytes[i] = (byte) arr.getInt(i);
                }
                ok = ws.send(ByteString.of(bytes));
            } catch (Exception e) {
                call.reject("binary 数据解析失败: " + e.getMessage());
                return;
            }
        } else {
            ok = ws.send(data != null ? data : "");
        }
        JSObject ret = new JSObject();
        ret.put("ok", ok);
        call.resolve(ret);
    }

    @PluginMethod
    public void close(PluginCall call) {
        String id = call.getString("id");
        WebSocket ws = id != null ? sockets.remove(id) : null;
        if (ws != null) {
            ws.close(1000, "");
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @Override
    protected void handleOnDestroy() {
        for (WebSocket ws : sockets.values()) {
            try {
                ws.close(1000, "");
            } catch (Exception ignored) {
                // 忽略关闭异常
            }
        }
        sockets.clear();
    }

    /** 事件回传必须发生在主线程（Capacitor 注入 JS 依赖 WebView 主线程） */
    private void emit(final String event, final JSObject payload) {
        final Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> notifyListeners(event, payload));
        } else {
            notifyListeners(event, payload);
        }
    }

    private class WsListener extends WebSocketListener {
        private final String id;

        WsListener(String id) {
            this.id = id;
        }

        @Override
        public void onOpen(WebSocket webSocket, Response response) {
            // ★ 诊断：打印握手响应码，确认伪装头被上游接受（101 即握手成功）
            android.util.Log.i("WsBridge", "onOpen id=" + id
                    + " code=" + response.code()
                    + " handshakeOk=" + (response.code() == 101));
            JSObject p = new JSObject();
            p.put("t", "open");
            emit("ws-state-" + id, p);
        }

        @Override
        public void onMessage(WebSocket webSocket, String text) {
            JSObject p = new JSObject();
            p.put("kind", "text");
            p.put("data", text);
            emit("ws-msg-" + id, p);
        }

        @Override
        public void onMessage(WebSocket webSocket, ByteString bytes) {
            JSObject p = new JSObject();
            p.put("kind", "binary");
            // 与 EXE 一致：data 为字节数组（JSON 数组），iframe 端 Uint8Array(arr) 还原
            try {
                byte[] b = bytes.toByteArray();
                JSONArray ja = new JSONArray();
                for (byte x : b) {
                    ja.put(x & 0xFF);
                }
                p.put("data", ja);
            } catch (Exception e) {
                p.put("data", new JSONArray());
            }
            emit("ws-msg-" + id, p);
        }

        @Override
        public void onClosing(WebSocket webSocket, int code, String reason) {
            JSObject p = new JSObject();
            p.put("t", "closing");
            p.put("code", code);
            p.put("reason", reason);
            emit("ws-state-" + id, p);
        }

        @Override
        public void onClosed(WebSocket webSocket, int code, String reason) {
            JSObject p = new JSObject();
            p.put("t", "close");
            p.put("code", code);
            p.put("reason", reason);
            emit("ws-state-" + id, p);
            sockets.remove(id);
        }

        @Override
        public void onFailure(WebSocket webSocket, Throwable t, Response response) {
            // ★ 诊断：握手失败时的响应码/响应头（如 403 即上游拒绝伪装头），null 表示连不通
            String respInfo = "null";
            if (response != null) {
                respInfo = "code=" + response.code() + " headers=" + response.headers().toString();
            }
            android.util.Log.e("WsBridge", "onFailure id=" + id
                    + " err=" + (t != null ? t.getMessage() : "unknown")
                    + " response=" + respInfo);
            JSObject p = new JSObject();
            p.put("t", "error");
            p.put("message", t != null ? t.getMessage() : "unknown");
            emit("ws-state-" + id, p);
            sockets.remove(id);
        }
    }
}
