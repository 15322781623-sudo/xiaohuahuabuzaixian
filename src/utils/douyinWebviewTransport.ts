/**
 * EXE（Tauri）端抖音扫码的「浏览器网络栈」通道。
 *
 * 为什么不直接 fetch：抖音 passport 会对「非浏览器发起」的请求做环境判定。Node / Go / Rust
 * 这些服务端出口的 TLS 指纹与浏览器差异明显，扫码确认时固定回
 * `2046 为保障你的账号安全，请前往抖音APP完成验证`。APK 用 OkHttp（系统 BoringSSL）绕开，
 * EXE 这里用等价手段——隐藏的 WebView2 页面里执行 fetch：
 *
 *   - 请求由 Chromium 发出，TLS / UA / Client Hints / Origin / Referer 全部真实；
 *   - Cookie 由 WebView2 的 Cookie 罐负责，不需要 JS 侧维护 `Cookie` 头；
 *   - 结果经 `window.chrome.webview.postMessage` 回到 Rust（`src-tauri/src/douyin_net.rs`），
 *     再由 Rust emit 成 Tauri 事件回到这里。
 *
 * 两个通道：
 *   - `www`   页面在 https://www.douyin.com（check_qrconnect 的真实 Origin）
 *   - `login` 页面在 https://login.douyin.com（get_qrcode / csrf 页的真实 Origin）
 * 抖音这两个接口的 CORS 白名单不一定一致，所以带响应体的请求（取码、轮询）在
 * 「无 CORS 头、只能 no-cors 拿空响应」时会自动换另一个通道重试。
 *
 * 对上层暴露的语义与 `/api/dy-*` 代理一致：返回标准 `Response`，Cookie 放在
 * `x-dy-cookies` 响应头里。
 */

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

import { desktopDyFetch, toUpstreamUrl } from "./douyinNativeHttp";

const EVT_MESSAGE = "douyin-net://message";
const COOKIE_HEADER = "x-dy-cookies";
/** douyin.com 首页资源多，隐藏窗口首次导航给足时间；Rust 侧就绪后轮询会立刻返回 */
const READY_TIMEOUT = 40_000;

/** 需要响应体的接口：没有 CORS 头时必须换通道，否则 body 是空的 */
const BODY_PATTERN = /\/passport\/web\/(?:get_qrcode|check_qrconnect)\//;

type Channel = "www" | "login";

interface NetMessage {
  type?: "ready" | "response";
  ua?: string;
  id?: string;
  ok?: boolean;
  status?: number;
  text?: string;
  url?: string;
  opaque?: boolean;
  error?: string;
}

interface PendingRequest {
  resolve: (message: NetMessage) => void;
  reject: (error: Error) => void;
  timer: number;
}

const pending = new Map<string, PendingRequest>();
const readyChannels = new Set<Channel>();
const channelUa: Record<Channel, string> = { www: "", login: "" };

let listening = false;
let seq = 0;
/** 隐藏窗口起不来时置位，本次会话后续请求直接走 Tauri http */
let webviewUnavailable = false;

/** 隐藏页面的真实 UA（a_bogus 签名要用它，否则签名 UA 与实际请求 UA 不一致） */
export function getDouyinNetUa(): string {
  return channelUa.www || channelUa.login;
}

function dispatch(message: NetMessage) {
  if (message.type === "ready") {
    // 两个通道共用同一个 WebView2 运行时，UA 必然一致；事件里不带通道名，直接都写
    if (message.ua) {
      channelUa.www = message.ua;
      channelUa.login = message.ua;
    }
    return;
  }

  const item = message.id ? pending.get(message.id) : undefined;
  if (!message.id || !item) return;
  pending.delete(message.id);
  window.clearTimeout(item.timer);

  if (message.ok) item.resolve(message);
  else item.reject(new Error(message.error || "浏览器请求失败"));
}

async function ensureListener(): Promise<void> {
  if (listening) return;
  // Rust 侧 emit 的是 WebMessageAsJson 的原始 JSON 文本，这里要自己 parse
  await listen<string>(EVT_MESSAGE, (event) => {
    try {
      dispatch(JSON.parse(event.payload) as NetMessage);
    } catch {
      // 页面里非预期的 postMessage，忽略
    }
  });
  listening = true;
}

/** 启动指定通道并等待页面加载完成（复用已有窗口时立即返回） */
async function ensureChannel(channel: Channel): Promise<void> {
  if (readyChannels.has(channel)) return;
  await ensureListener();

  try {
    await invoke("douyin_net_start", { channel });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`抖音浏览器通道启动失败：${reason}`);
  }

  // 轮询而不是只等事件：就绪判定看的是「URL 是否已落在 douyin.com」，
  // 隐藏窗口上 PageLoad 事件不可靠（实测一直等不到 Finished）
  //
  // 注意：这里**不要**周期性再调 douyin_net_start 去「踢」导航。每 5 秒重导一次
  // 会让 douyin.com 首页永远重新开始加载，就绪永远等不到（旧实现的死循环）。
  // Rust 侧 start 内部自己有一次补救式重导航，足够了。
  const deadline = Date.now() + READY_TIMEOUT;
  while (Date.now() < deadline) {
    // eslint-disable-next-line no-await-in-loop -- 就绪状态只能轮询
    if (await invoke<boolean>("douyin_net_ready", { channel })) {
      // eslint-disable-next-line no-await-in-loop -- 同上
      channelUa[channel] = await invoke<string>("douyin_net_ua", { channel }).catch(() => "");
      readyChannels.add(channel);
      return;
    }

    // eslint-disable-next-line no-await-in-loop -- 同上
    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  const currentUrl = await invoke<string>("douyin_net_url", { channel }).catch(() => "");
  throw new Error(
    currentUrl
      ? `抖音页面加载超时（当前停在 ${currentUrl}），请检查网络后重试`
      : "抖音页面加载超时（页面未开始导航），请检查网络或系统代理后重试",
  );
}

/** 在指定通道的页面里发一次请求 */
async function requestOnce(
  channel: Channel,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<NetMessage> {
  await ensureChannel(channel);

  const headers: Record<string, string> = {};
  new Headers(init.headers || {}).forEach((value, key) => {
    // Cookie 交给浏览器；其它头（含 Origin/Referer/sec-*）浏览器会自己处理
    if (key === COOKIE_HEADER || key === "cookie") return;
    headers[key] = value;
  });

  const id = `dy_${channel}_${Date.now()}_${(seq += 1)}`;
  const spec = JSON.stringify({
    id,
    url,
    method: (init.method || "GET").toUpperCase(),
    headers,
    body: typeof init.body === "string" ? init.body : null,
  });

  const timeout = Math.max(3_000, timeoutMs);
  return new Promise<NetMessage>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pending.delete(id);
      reject(new Error("抖音请求超时"));
    }, timeout);
    pending.set(id, { resolve, reject, timer });

    const script = `(function(){
  var r = ${spec};
  function done(m){ try { window.chrome.webview.postMessage(m); } catch (e) {} }
  fetch(r.url, {
    method: r.method,
    headers: r.headers,
    body: r.body === null ? undefined : r.body,
    credentials: 'include',
    redirect: 'follow'
  }).then(function (res) {
    return res.text().then(function (text) {
      done({ type: 'response', id: r.id, ok: true, status: res.status, text: text, url: res.url });
    });
  }).catch(function () {
    // 没有 CORS 头的接口（ttwid 注册、登录页 HTML、跨域回跳）：安全模式重发一次，
    // 只求 Set-Cookie 落地，响应体拿不到
    fetch(r.url, {
      method: r.method,
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: r.body === null ? undefined : r.body,
      mode: 'no-cors',
      credentials: 'include',
      redirect: 'follow'
    }).then(function () {
      done({ type: 'response', id: r.id, ok: true, status: 200, text: '', opaque: true, url: r.url });
    }).catch(function (err) {
      done({ type: 'response', id: r.id, ok: false, error: String((err && err.message) || err) });
    });
  });
})();`;

    invoke("douyin_net_eval", { channel, script }).catch((error) => {
      pending.delete(id);
      window.clearTimeout(timer);
      reject(error instanceof Error ? error : new Error(String(error)));
    });
  });
}

async function readCookies(channel: Channel): Promise<string> {
  return invoke<string>("douyin_net_cookies", { channel }).catch(() => "");
}

async function toResponse(message: NetMessage, channel: Channel): Promise<Response> {
  const cookieText = await readCookies(channel);
  const outHeaders = new Headers();
  if (cookieText) outHeaders.set(COOKIE_HEADER, cookieText);
  return new Response(message.text ?? "", {
    status: message.status || 200,
    headers: outHeaders,
  });
}

/**
 * 在隐藏页面里发一个请求。
 *
 * `path` 必须是 `/api/dy-*` 代理路径（内部会还原成抖音真实地址）。
 * 需要响应体、但首个通道被 CORS 拦成 no-cors 时，换另一个 Origin 再试一次。
 */
export async function webviewDyFetch(
  path: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  // 隐藏窗口起不来时不要整条链路卡死：退回 Tauri http（会丢浏览器指纹，
  // 确认扫码时可能 2046，但至少能出码，且错误信息更直观）
  if (webviewUnavailable) return desktopDyFetch(path, init, timeoutMs);

  try {
    return await viaWebview(path, init, timeoutMs);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/(加载超时|浏览器通道启动失败|未启动)/.test(message)) throw error;

    webviewUnavailable = true;
    console.warn(`[抖音] WebView2 通道不可用（${message}），本次会话回退到 Tauri http`);
    return desktopDyFetch(path, init, timeoutMs);
  }
}

async function viaWebview(
  path: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const url = toUpstreamUrl(path);
  if (!url) throw new Error(`无法映射到抖音上游地址：${path.split("?")[0]}`);

  const needsBody = BODY_PATTERN.test(path);

  let first: NetMessage | null = null;
  let firstError: unknown = null;
  try {
    first = await requestOnce("www", url, init, timeoutMs);
  } catch (error) {
    firstError = error;
  }

  if (first && (!needsBody || !first.opaque)) return toResponse(first, "www");

  // 换个 Origin 再来：get_qrcode 在 login.douyin.com 页面上就是同源请求
  try {
    const alt = await requestOnce("login", url, init, timeoutMs);
    return toResponse(alt, "login");
  } catch (error) {
    if (first) return toResponse(first, "www");
    throw firstError instanceof Error ? firstError : new Error(String(error));
  }
}
