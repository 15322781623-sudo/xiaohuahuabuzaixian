/**
 * 抖音请求的原生发送层（APK / EXE）。
 *
 * 前端仍然负责参数装配、`a_bogus` 签名与 Cookie 罐，只是把「发出去」这一步交给：
 *   - APK：Android 原生 OkHttp（系统 Conscrypt/BoringSSL，和 Chrome 同一套 TLS）
 *   - EXE：Tauri 的 http 插件（Rust 侧 reqwest）
 *
 * 为什么不用 Go 代理：Go 的 `crypto/tls` 与浏览器的 TLS 指纹（JA3/JA4）差异明显，
 * 抖音在扫码确认时会把这类请求判成风险环境，返回
 * `2046 为保障你的账号安全，请前往抖音APP完成验证`。换成系统 TLS 栈后指纹接近 Chrome。
 *
 * 两条原生通道语义一致：逐跳跟随、逐跳累积 Set-Cookie，并把结果回填成 `x-dy-cookies`。
 * APK 侧实现见 android/.../DouyinHttpPlugin.java。
 */
import { Capacitor } from "@capacitor/core";

interface DouyinHttpBridge {
  request(options: {
    url: string;
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeout?: number;
  }): Promise<{ status?: number; headers?: Record<string, string>; body?: string }>;
}

const NativeHttp = Capacitor.registerPlugin<DouyinHttpBridge>("DouyinHttp");

const UPSTREAM = {
  ttwid: "https://ttwid.bytedance.com/ttwid/union/register/",
  passport: "https://login.douyin.com",
  mg: "https://minigame.zijieapi.com",
};

/**
 * 把 `/api/dy-*` 代理路径还原成抖音真实地址。
 * 映射规则必须与 vite.config.js 的 douyinProxyPlugin、worker.js 的 dy 规则一致。
 */
export function toUpstreamUrl(path: string): string {
  if (path.startsWith("/api/dy-follow")) {
    const queryIndex = path.indexOf("?");
    if (queryIndex < 0) return "";
    const params = new URLSearchParams(path.slice(queryIndex + 1));
    return params.get("__dyurl") || "";
  }
  if (path.startsWith("/api/dy-ttwid")) return UPSTREAM.ttwid;
  if (path.startsWith("/api/dy-passport")) {
    return UPSTREAM.passport + path.slice("/api/dy-passport".length);
  }
  if (path.startsWith("/api/dy-mg")) {
    return UPSTREAM.mg + path.slice("/api/dy-mg".length);
  }
  return "";
}

// ===== EXE（Tauri）直连 =====
//
// EXE 里没有 vite 中间件也没有 worker：`/api/dy-*` 是相对路径，会被资源协议兜成
// index.html（200 但没有任何 Set-Cookie），于是 `ensureTtwid` 报「注册响应里没有
// ttwid」。这里改用 Tauri 的 http 插件（Rust 侧 reqwest）直连上游，语义与 OkHttp
// 插件、vite/worker 代理保持一致：x-dy-cookies ↔ Cookie、3xx 手动逐跳、逐跳收 Cookie。

const COOKIE_HEADER = "x-dy-cookies";
const MAX_HOPS = 6;
/** Set-Cookie 里不应进 Cookie 罐的属性名 */
const COOKIE_ATTRS = new Set([
  "expires",
  "max-age",
  "domain",
  "path",
  "secure",
  "httponly",
  "samesite",
  "priority",
  "partitioned",
]);

function parseCookieHeader(text: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const pair of String(text || "").split(";")) {
    const idx = pair.indexOf("=");
    if (idx <= 0) continue;
    map.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
  }
  return map;
}

function cookieHeaderValue(map: Map<string, string>): string {
  return [...map.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

/**
 * 把响应里的 Set-Cookie 拆成一个个 `name=value`。
 *
 * Tauri 的 http 插件可能把多条 Set-Cookie 合并成一条，所以按「逗号 + token=」切分，
 * 并过滤掉 Expires/Domain/Path 这类属性（Expires 里本身带逗号，靠这个正则区分）。
 */
function extractSetCookies(headers: Headers): string[] {
  const withGetSetCookie = headers as Headers & { getSetCookie?: () => string[] };
  const raw = typeof withGetSetCookie.getSetCookie === "function"
    ? withGetSetCookie.getSetCookie()
    : (headers.get("set-cookie") ? [headers.get("set-cookie") as string] : []);

  const out: string[] = [];
  for (const item of raw) {
    for (const part of String(item).split(/,(?=\s*[!#$%&'*+\-.^_`|~0-9A-Z]+\s*=)/)) {
      const pair = part.trim().split(";")[0].trim();
      const idx = pair.indexOf("=");
      if (idx <= 0) continue;
      if (COOKIE_ATTRS.has(pair.slice(0, idx).trim().toLowerCase())) continue;
      out.push(pair);
    }
  }
  return out;
}

/** 由 Tauri http 插件直连上游（EXE 专用），返回值包装成标准 Response */
export async function desktopDyFetch(
  path: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const upstream = toUpstreamUrl(path);
  if (!upstream) throw new Error(`无法映射到抖音上游地址：${path.split("?")[0]}`);

  const { fetch: tauriFetch } = await import("@tauri-apps/plugin-http");

  const baseHeaders: Record<string, string> = {};
  new Headers(init.headers || {}).forEach((value, key) => {
    baseHeaders[key] = value;
  });

  // 自己维护 Cookie：上游 Set-Cookie 的 Domain 是 *.douyin.com / *.bytedance.com，
  // 而 ttwid 是在 ttwid.bytedance.com 那一跳下发的，交给 reqwest 的 cookie_store
  // 会按 Domain 校验（域名对不上就丢），这里统一按 name=value 收集后再原样带回，
  // 与 vite 中间件 / worker 代理的行为保持一致。
  // 注意：reqwest 发现请求已有 Cookie 头时不会再注入自己的 cookie，所以不会重复。
  const jar = parseCookieHeader(baseHeaders[COOKIE_HEADER] || "");
  delete baseHeaders[COOKIE_HEADER];

  let currentUrl = upstream;
  let method = (init.method || "GET").toUpperCase();
  let body = typeof init.body === "string" ? init.body : undefined;

  for (let hop = 0; hop < MAX_HOPS; hop += 1) {
    const headers: Record<string, string> = { ...baseHeaders };
    const cookieText = cookieHeaderValue(jar);
    if (cookieText) headers.Cookie = cookieText;

    // 超时定时器必须由自己持有并清除：AbortSignal.timeout() 的触发无法取消，
    // 请求结束后它仍会 abort 一次，而 tauri-plugin-http 的 abort 监听从不解绑、
    // Rust 侧 fetch_send 完成时已释放该请求的 rid，于是会打出
    // "The resource id xxx is invalid." 的未处理 Promise 拒绝（纯噪音）。
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      // eslint-disable-next-line no-await-in-loop -- 必须逐跳跟随才能拿到中间跳的 Set-Cookie
      const res = await tauriFetch(currentUrl, {
        method,
        headers,
        body,
        // 自己跟跳转，否则中间跳的 Set-Cookie（ttwid / sessionid）会丢
        maxRedirections: 0,
        connectTimeout: Math.min(timeoutMs, 15_000),
        // 与网页分支一致：单次请求整体超时（含 body 读取）
        signal: ctrl.signal,
      } as RequestInit);

      for (const pair of extractSetCookies(res.headers)) {
        const idx = pair.indexOf("=");
        jar.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
      }

      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        // 301/302/303 浏览器会转 GET 并丢 body；307/308 保留
        if (res.status !== 307 && res.status !== 308) {
          method = "GET";
          body = undefined;
        }
        currentUrl = new URL(location, currentUrl).toString();
        // 读掉中间跳的 body，释放插件侧的资源
        await res.text().catch(() => "");
        continue;
      }

      const text = await res.text();
      const outHeaders = new Headers(res.headers);
      outHeaders.delete("set-cookie");
      const jarText = cookieHeaderValue(jar);
      if (jarText) outHeaders.set(COOKIE_HEADER, jarText);

      return new Response(text, { status: res.status, headers: outHeaders });
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error("上游跳转次数过多，未拿到最终响应");
}

/** 由原生 OkHttp 发请求，返回值包装成标准 Response，供上层无感替换 */
export async function nativeDyFetch(
  path: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const url = toUpstreamUrl(path);
  if (!url) throw new Error(`无法映射到抖音上游地址：${path.split("?")[0]}`);

  const headers: Record<string, string> = {};
  new Headers(init.headers || {}).forEach((value, key) => {
    headers[key] = value;
  });

  const result = await NativeHttp.request({
    url,
    method: init.method || "GET",
    headers,
    body: typeof init.body === "string" ? init.body : undefined,
    timeout: timeoutMs,
  });

  const outHeaders = new Headers();
  Object.entries(result.headers || {}).forEach(([key, value]) => {
    outHeaders.set(key, String(value));
  });

  return new Response(result.body ?? "", {
    status: result.status ?? 200,
    headers: outHeaders,
  });
}
