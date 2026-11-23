/**
 * EXE（Tauri）端抖音扫码的「真实浏览器网络栈」通道（Edge + CDP）。
 *
 * 取代原来的隐藏 WebView2 通道（`douyinWebviewTransport.ts`）：wry 在本机创建的
 * `WebviewUrl::External` 窗口一个 page_load 都不回调、`url()/cookies()` 持续返回
 * `failed to receive message from webview`，扫码链路必然卡到超时。
 *
 * 现在由 Rust 侧（`src-tauri/src/douyin_edge.rs`）拉起一个独立 profile 的 Edge 进程，
 * 通过 CDP 在页面里执行 fetch：
 *   - 请求由真实 Chromium 发出，TLS / Client Hints / Origin / Referer / Cookie 全真；
 *   - 结果由 CDP 直接回传，不再依赖 postMessage 中转；
 *   - Cookie 由 Edge 的 Cookie 罐负责，Rust 读回后塞进 `x-dy-cookies` 响应头，
 *     上层逻辑（`douyinOAuth`）不需要区分传输方式。
 *
 * 两个通道：`www`（https://www.douyin.com）与 `login`（https://login.douyin.com）。
 * 抖音这两个接口的 CORS 白名单不一定一致，带响应体的接口在 no-cors 空响应时会换通道重试。
 */

import { invoke } from "@tauri-apps/api/core";

import { desktopDyFetch, toUpstreamUrl } from "./douyinNativeHttp";

const COOKIE_HEADER = "x-dy-cookies";

/** 需要响应体的接口：没有 CORS 头时必须换通道，否则 body 是空的 */
const BODY_PATTERN = /\/passport\/web\/(?:get_qrcode|check_qrconnect)\//;

type Channel = "www" | "login";

interface EdgeFetchResult {
  ok?: boolean;
  status?: number;
  text?: string;
  url?: string;
  opaque?: boolean;
  cookies?: string;
  error?: string;
}

/** 通道页面真实 UA（a_bogus 签名必须与之一致），首次请求时取一次 */
let channelUa = "";
/** Edge 起不来时置位，本次会话后续请求直接走 Tauri http */
let edgeUnavailable = false;

export function getDouyinEdgeUa(): string {
  return channelUa;
}

/** 预热：确保 Edge 已启动并把真实 UA 读回来（签名要用） */
export async function warmupDouyinEdge(): Promise<string> {
  if (channelUa) return channelUa;
  channelUa = await invoke<string>("douyin_edge_ua", { channel: "www" }).catch(() => "");
  return channelUa;
}

async function requestOnce(
  channel: Channel,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<EdgeFetchResult> {
  const headers: Record<string, string> = {};
  new Headers(init.headers || {}).forEach((value, key) => {
    // Cookie 交给浏览器；Origin/Referer/UA 也由浏览器决定
    if (key === COOKIE_HEADER || key === "cookie") return;
    headers[key] = value;
  });

  const result = await invoke<EdgeFetchResult>("douyin_edge_fetch", {
    channel,
    url,
    method: (init.method || "GET").toUpperCase(),
    headers,
    body: typeof init.body === "string" ? init.body : null,
    timeoutMs: Math.max(3_000, timeoutMs),
  });

  if (!channelUa) void warmupDouyinEdge();
  return result;
}

async function toResponse(result: EdgeFetchResult): Promise<Response> {
  const outHeaders = new Headers();
  if (result.cookies) outHeaders.set(COOKIE_HEADER, result.cookies);
  return new Response(result.text ?? "", {
    status: result.status || 200,
    headers: outHeaders,
  });
}

async function viaEdge(path: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const url = toUpstreamUrl(path);
  if (!url) throw new Error(`无法映射到抖音上游地址：${path.split("?")[0]}`);

  const needsBody = BODY_PATTERN.test(path);

  let first: EdgeFetchResult | null = null;
  let firstError: unknown = null;
  try {
    first = await requestOnce("www", url, init, timeoutMs);
  } catch (error) {
    firstError = error;
  }

  if (first && (!needsBody || !first.opaque)) return toResponse(first);

  // 换 Origin 再来：get_qrcode 在 login.douyin.com 页面上就是同源请求
  try {
    const alt = await requestOnce("login", url, init, timeoutMs);
    return await toResponse(alt);
  } catch (error) {
    if (first) return toResponse(first);
    throw firstError instanceof Error ? firstError : new Error(String(error));
  }
}

/**
 * 在真实 Chromium 页面里发一个请求。
 *
 * `path` 必须是 `/api/dy-*` 代理路径（内部会还原成抖音真实地址）。
 * Edge 起不来时退回 Tauri http：能出码，但确认扫码时可能仍被判 2046。
 */
export async function edgeDyFetch(
  path: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  if (edgeUnavailable) return desktopDyFetch(path, init, timeoutMs);

  try {
    return await viaEdge(path, init, timeoutMs);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/(Edge|通道|调试端口|targetId)/i.test(message)) throw error;

    edgeUnavailable = true;
    console.warn(`[抖音] Edge 通道不可用（${message}），本次会话回退到 Tauri http`);
    return desktopDyFetch(path, init, timeoutMs);
  }
}
