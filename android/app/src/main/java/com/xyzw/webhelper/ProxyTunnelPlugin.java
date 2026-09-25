package com.xyzw.webhelper;

import android.os.Build;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;

import android.os.Handler;
import android.os.Looper;

/**
 * 本地代理隧道服务（proxy-tunnel）内置托管插件（APK）。
 *
 * 服务二进制以 libproxytunnel.so 形式随 APK 分发（jniLibs 多ABI），
 * 安装后位于应用 nativeLibraryDir（Android 10+ 仅允许执行该目录下的原生代码）。
 * 本插件负责按需拉起/停止本地服务进程（127.0.0.1:1810），
 * 前端 proxyPool.js 仍按原逻辑连 ws://127.0.0.1:1810/tunnel，无需任何改动。
 */
@CapacitorPlugin(name = "ProxyTunnel")
public class ProxyTunnelPlugin extends Plugin {

    private static final String TAG = "ProxyTunnel";
    private static final int PORT = 1810;

    private Process process;

    /** 探测端口，判断服务是否已在运行 */
    private boolean portInUse() {
        try (Socket s = new Socket()) {
            s.connect(new InetSocketAddress("127.0.0.1", PORT), 800);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private String deviceAbis() {
        return String.join(",", Build.SUPPORTED_ABIS);
    }

    /** 读取服务日志末尾，便于前端展示启动失败的真实原因 */
    private String readLogTail(File logFile, int maxChars) {
        try (RandomAccessFile raf = new RandomAccessFile(logFile, "r")) {
            long len = raf.length();
            if (len == 0) return "";
            long start = Math.max(0, len - maxChars);
            raf.seek(start);
            byte[] buf = new byte[(int) (len - start)];
            raf.readFully(buf);
            return new String(buf).trim();
        } catch (Exception e) {
            return "";
        }
    }

    @PluginMethod
    public void start(PluginCall call) {
        JSObject ret = new JSObject();
        try {
            if (portInUse()) {
                ret.put("running", true);
                ret.put("alreadyRunning", true);
                call.resolve(ret);
                return;
            }
            synchronized (this) {
                if (process != null && process.isAlive()) {
                    ret.put("running", true);
                    ret.put("alreadyRunning", true);
                    call.resolve(ret);
                    return;
                }
                String bin = getContext().getApplicationInfo().nativeLibraryDir + "/libproxytunnel.so";
                File binFile = new File(bin);
                if (!binFile.exists()) {
                    call.reject("未找到内置隧道服务二进制：" + bin
                            + "（设备ABI：" + deviceAbis() + "，APK未包含对应架构的服务）");
                    return;
                }
                // 确保可执行权限（部分设备提取后可能丢失 x 位）
                if (!binFile.canExecute()) {
                    binFile.setExecutable(true);
                }
                File logFile = new File(getContext().getFilesDir(), "proxy-tunnel.log");
                ProcessBuilder pb = new ProcessBuilder(
                        bin,
                        "-host", "127.0.0.1",
                        "-port", String.valueOf(PORT));
                pb.redirectOutput(ProcessBuilder.Redirect.appendTo(logFile));
                pb.redirectError(ProcessBuilder.Redirect.appendTo(logFile));
                process = pb.start();
                // 等待服务就绪（最多 5 秒）
                boolean ready = false;
                for (int i = 0; i < 25; i++) {
                    if (portInUse()) {
                        ready = true;
                        break;
                    }
                    Thread.sleep(200);
                }
                ret.put("running", ready);
                ret.put("alreadyRunning", false);
                if (!ready) {
                    String tail = readLogTail(logFile, 500);
                    Log.w(TAG, "隧道服务进程已启动但端口未就绪 " + tail);
                    call.reject("内置隧道服务5秒内未就绪（设备ABI：" + deviceAbis() + "）"
                            + (tail.isEmpty() ? "" : "，日志：" + tail));
                    return;
                }
            }
            call.resolve(ret);
        } catch (Exception e) {
            Log.e(TAG, "启动隧道服务失败", e);
            call.reject("启动隧道服务失败：" + e.getMessage());
        }
    }

    // ───────────────── 订阅抓取（原生兜底通道） ─────────────────

    /** 订阅内容上限 4MB，防止异常站点把内存打爆 */
    private static final int MAX_SUB_BYTES = 4 * 1024 * 1024;

    private void runOnMain(Runnable r) {
        new Handler(Looper.getMainLooper()).post(r);
    }

    private static String readAllLimited(InputStream is, int maxBytes) throws Exception {
        if (is == null) return "";
        try {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int total = 0;
            int n;
            while ((n = is.read(buf)) != -1) {
                bos.write(buf, 0, n);
                total += n;
                if (total >= maxBytes) break;
            }
            return new String(bos.toByteArray(), StandardCharsets.UTF_8);
        } finally {
            try {
                is.close();
            } catch (Exception ignored) {
            }
        }
    }

    /**
     * 抓取代理订阅原文（明文 / base64 均可，由前端负责解析）。
     *
     * <p>为什么需要这条原生通道：
     * ① WebView 直连订阅站几乎必然被 CORS / 混合内容拦掉；
     * ② 内置 Go 服务在部分 ROM 上解析不了订阅域名（Android 的 DNS 配置 Go 读不到，
     *    表现为 {@code dial tcp: lookup xxx: no such host}）；
     * ③ 走 HttpURLConnection 用的是系统 DNS 与系统证书，和小游戏/应用宝同源，
     *    成功率与系统浏览器一致。</p>
     *
     * <p>入参：url（必填）、timeoutMs（可选，默认 20000）、userAgent（可选）。
     * 出参：status / text / userInfo（订阅站返回的 subscription-userinfo）。</p>
     */
    @PluginMethod
    public void fetchSubscription(PluginCall call) {
        String url = call.getString("url");
        String userAgent = call.getString("userAgent");
        Integer timeoutMs = call.getInt("timeoutMs");
        if (url == null || url.trim().isEmpty()) {
            call.reject("订阅地址为空");
            return;
        }
        if (userAgent == null || userAgent.trim().isEmpty()) {
            userAgent = "Mozilla/5.0 (Linux; Android 13; Mobile) AppleWebKit/537.36 "
                    + "(KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
        }
        int timeout = timeoutMs == null || timeoutMs <= 0 ? 20000 : Math.min(timeoutMs, 60000);
        final String finalUrl = url.trim();
        final String finalUa = userAgent;

        // 插件方法跑在主线程，网络必须另起线程
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(finalUrl).openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(timeout);
                conn.setReadTimeout(timeout);
                conn.setRequestMethod("GET");
                conn.setRequestProperty("User-Agent", finalUa);
                conn.setRequestProperty("Accept", "*/*");

                int status;
                String text;
                String userInfo;
                try {
                    status = conn.getResponseCode();
                    userInfo = conn.getHeaderField("subscription-userinfo");
                    InputStream is = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                    text = readAllLimited(is, MAX_SUB_BYTES);
                } catch (Exception e) {
                    // getResponseCode 自己抛错时按 -1 处理，交给前端展示真实原因
                    runOnMain(() -> call.reject("订阅抓取失败(原生)：" + (e.getMessage() == null ? e.toString() : e.getMessage())));
                    return;
                }

                JSObject ret = new JSObject();
                ret.put("status", status);
                ret.put("text", text == null ? "" : text);
                ret.put("userInfo", userInfo == null ? "" : userInfo);
                runOnMain(() -> call.resolve(ret));
            } catch (Exception e) {
                runOnMain(() -> call.reject("订阅抓取失败(原生)：" + (e.getMessage() == null ? e.toString() : e.getMessage())));
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        synchronized (this) {
            if (process != null) {
                process.destroy();
                process = null;
            }
        }
        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject ret = new JSObject();
        boolean alive;
        synchronized (this) {
            alive = process != null && process.isAlive();
        }
        ret.put("running", alive || portInUse());
        call.resolve(ret);
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (this) {
            if (process != null) {
                process.destroy();
                process = null;
            }
        }
    }
}
