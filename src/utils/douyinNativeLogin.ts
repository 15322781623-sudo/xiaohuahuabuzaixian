/**
 * 抖音登录态获取 —— 三种运行环境的统一入口。
 *
 * 背景：抖音 web 扫码（check_qrconnect）会对「非浏览器发起」的请求做风控，
 * 表现为 `2046 为保障你的账号安全，请前往抖音APP完成验证`。参数、签名、Cookie
 * 再怎么对齐都没用，因为差异在 TLS 指纹与运行时指纹上（见 dy-proxy-go 的注释）。
 *
 * 解决办法：把「扫码」这一步交回真实浏览器，只接管之后的 sessionid → code 换取。
 *   - APK：DouyinLoginPlugin 打开一个 WebView（Android System WebView，Chrome 内核），
 *          登录成功后从 CookieManager 读 sessionid
 *   - EXE：Rust 侧 `douyin_edge_login` 用独立 Edge 进程（真实 Chromium）打开登录窗口，
 *          通过 CDP 读 Cookie 罐（原 WebviewWindow 方案在本机 WebView2 不导航，已停用）
 *   - Web：内嵌不了，由 UI 引导用户自己打开 douyin.com 登录后粘贴 sessionid
 */
import { Capacitor } from "@capacitor/core";

export type DouyinRuntime = "android" | "desktop" | "web";

export function detectDouyinRuntime(): DouyinRuntime {
  if (Capacitor.isNativePlatform()) return "android";
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) return "desktop";
  return "web";
}

interface DouyinLoginBridge {
  /** 打开内嵌 WebView 登录抖音，成功后返回 sessionid；用户取消返回 cancelled */
  start(): Promise<{ sessionid?: string; cancelled?: boolean }>;
}

const nativeBridge = Capacitor.registerPlugin<DouyinLoginBridge>("DouyinLogin");

/** APK：内嵌 WebView 登录，CookieManager 读 sessionid */
async function captureSessionIdAndroid(): Promise<string | null> {
  const res = await nativeBridge.start();
  if (res?.cancelled) return null;

  const sessionid = String(res?.sessionid || "").trim();
  if (!sessionid) {
    throw new Error("登录窗口已关闭，但没有拿到 sessionid（可能未完成扫码确认）");
  }
  return sessionid;
}

/** EXE：独立 Edge 窗口登录（真实 Chromium + CDP），Rust 侧轮询 Cookie 罐 */
async function captureSessionIdDesktop(): Promise<string | null> {
  const { invoke } = await import("@tauri-apps/api/core");
  const raw = await invoke<string>("douyin_edge_login").catch((error: unknown) => {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`抖音登录窗口启动失败：${reason}`);
  });
  const sessionid = String(raw || "").trim();

  if (sessionid === "cancelled") return null;
  if (!sessionid) {
    throw new Error("登录窗口已关闭，但没有拿到 sessionid（可能未完成扫码确认）");
  }
  return sessionid;
}

/**
 * 打开内嵌登录窗口并等待 sessionid。
 * web 环境返回 null，由调用方引导用户手动粘贴。
 */
export async function captureSessionId(): Promise<string | null> {
  const runtime = detectDouyinRuntime();
  if (runtime === "android") return captureSessionIdAndroid();
  if (runtime === "desktop") return captureSessionIdDesktop();
  return null;
}

/** web 端：在新标签打开抖音，供用户自己登录 */
export function openDouyinHome(): void {
  window.open("https://www.douyin.com", "_blank", "noopener,noreferrer");
}
