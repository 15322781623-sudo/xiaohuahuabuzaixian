package com.xyzw.webhelper;

import android.os.Build;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.RandomAccessFile;
import java.net.InetSocketAddress;
import java.net.Socket;

/**
 * 抖音扫码本地代理（dy-proxy-go）内置托管插件。
 *
 * 服务二进制以 libdyproxy.so 形式随 APK 分发（jniLibs 多 ABI），
 * 安装后位于应用 nativeLibraryDir（Android 10+ 仅允许执行该目录下的原生代码）。
 * 本插件按需拉起/停止本地服务进程（127.0.0.1:1820），前端直接访问本机服务。
 *
 * 为什么要在手机上跑：抖音扫码全程依赖上游 Set-Cookie，浏览器在本站域名下
 * 存不住；网页端由 vite 中间件 / Cloudflare Worker 代发，APK 里没有这些服务。
 * 放在手机本地还有一个好处：出口就是手机自己的网络，比机房 IP 更容易通过
 * 抖音风控（2046「为保障你的账号安全」）。
 */
@CapacitorPlugin(name = "DouyinProxy")
public class DouyinProxyPlugin extends Plugin {

    private static final String TAG = "DouyinProxy";
    private static final int PORT = 1820;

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

    /** 设备支持的ABI列表（用于错误提示） */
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
                ret.put("baseUrl", "http://127.0.0.1:" + PORT);
                call.resolve(ret);
                return;
            }
            synchronized (this) {
                if (process != null && process.isAlive()) {
                    ret.put("running", true);
                    ret.put("alreadyRunning", true);
                    ret.put("baseUrl", "http://127.0.0.1:" + PORT);
                    call.resolve(ret);
                    return;
                }
                String bin = getContext().getApplicationInfo().nativeLibraryDir + "/libdyproxy.so";
                File binFile = new File(bin);
                if (!binFile.exists()) {
                    call.reject("未找到内置抖音代理二进制：" + bin
                            + "（设备ABI：" + deviceAbis() + "，APK未包含对应架构的服务）");
                    return;
                }
                // 确保可执行权限（部分设备提取后可能丢失x位）
                if (!binFile.canExecute()) {
                    binFile.setExecutable(true);
                }
                File logFile = new File(getContext().getFilesDir(), "dy-proxy.log");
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
                ret.put("baseUrl", "http://127.0.0.1:" + PORT);
                if (!ready) {
                    String tail = readLogTail(logFile, 500);
                    Log.w(TAG, "服务进程已启动但健康检查未就绪 " + tail);
                    call.reject("内置抖音代理服务5秒内未就绪（设备ABI：" + deviceAbis() + "）"
                            + (tail.isEmpty() ? "" : "，日志：" + tail));
                    return;
                }
            }
            call.resolve(ret);
        } catch (Exception e) {
            Log.e(TAG, "启动抖音代理失败", e);
            call.reject("启动抖音代理失败：" + e.getMessage());
        }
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
        ret.put("baseUrl", "http://127.0.0.1:" + PORT);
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
