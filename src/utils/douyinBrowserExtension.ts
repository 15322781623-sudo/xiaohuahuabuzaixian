/**
 * 配套浏览器扩展（browser-extension/）的网页侧对接。
 *
 * 为什么需要扩展：抖音的登录态 cookie 属于 www.douyin.com，网页受同源策略限制
 * 读不到；由服务端代发扫码请求又会被判 2046。扩展运行在抖音页面里，可以用
 * `chrome.cookies` 读到登录后写入的 sessionid，再通过 `window.opener.postMessage`
 * 回传给打开它的页面。
 *
 * 交互：点按钮 → 弹窗打开 www.douyin.com → 用户扫码 → 扩展拿到 sessionid →
 * postMessage 回来 → 这里 resolve，页面自动继续换取 code。
 * 没装扩展时不会有消息回来，超时后由 UI 引导手动粘贴。
 */

/** 扩展回传的消息标识，与 browser-extension/content.js 保持一致 */
const MESSAGE_TYPE = "xyzw-douyin-sessionid";
/** 抖音页面回传消息的 origin，必须校验，防止其它站点伪造 */
const DOUYIN_ORIGIN = "https://www.douyin.com";

let pendingResolve: ((sessionid: string | null) => void) | null = null;
let listenerInstalled = false;

function handleMessage(event: MessageEvent) {
  if (event.origin !== DOUYIN_ORIGIN) return;

  const data = event.data as { type?: string; sessionid?: string } | null;
  if (!data || data.type !== MESSAGE_TYPE) return;

  const sessionid = String(data.sessionid || "").trim();
  if (!sessionid || !pendingResolve) return;

  const resolve = pendingResolve;
  pendingResolve = null;
  resolve(sessionid);
}

function ensureListener() {
  if (listenerInstalled) return;
  window.addEventListener("message", handleMessage);
  listenerInstalled = true;
}

/**
 * 打开抖音登录弹窗并等待扩展回传 sessionid。
 *
 * @returns sessionid；超时、弹窗被拦截或扩展未安装时返回 null
 */
export function openDouyinLoginAndWait(timeoutMs = 60_000): Promise<string | null> {
  ensureListener();

  return new Promise((resolve) => {
    // 上一次没结束的先收尾，避免多个等待者叠加
    if (pendingResolve) {
      pendingResolve(null);
      pendingResolve = null;
    }

    // 必须在用户手势的同步路径里调用，否则会被浏览器拦截
    const win = window.open(
      "https://www.douyin.com",
      "xyzw-douyin-login",
      "width=520,height=760,menubar=no,toolbar=no,location=yes,status=no",
    );

    if (!win) {
      resolve(null);
      return;
    }

    let settled = false;
    const finish = (sessionid: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (pendingResolve === finish) pendingResolve = null;
      resolve(sessionid);
    };

    const timer = setTimeout(() => finish(null), timeoutMs);
    pendingResolve = finish;
  });
}

/** 手动打开抖音登录页（扩展未安装时的兜底路径） */
export function openDouyinLoginPage(): void {
  window.open("https://www.douyin.com", "_blank", "noopener,noreferrer");
}
