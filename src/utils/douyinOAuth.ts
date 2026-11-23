/**
 * 抖音扫码登录协议层（抖音侧取码 / 轮询 / 收 Cookie / 换小游戏 code）。
 *
 * 链路：ttwid 注册 → login.douyin.com 取码 → check_qrconnect 轮询 →
 * 手机抖音确认 → 跟随 redirect_url 收 sessionid → minigame.zijieapi.com 换
 * `code` + `anonymousCode`。拿到这一对之后交给 `douyinLogin.ts` 走 comb-login。
 *
 * 三个必须原样保留的点（改了就断链，报错信息还特别误导）：
 *   1. `check_qrconnect` 必须带 `a_bogus`，否则恒回 `4031 网站存在安全风险`；
 *      且域名只能是 `login.douyin.com`（`www.douyin.com` 恒 4031）。
 *   2. a_bogus 覆盖的是「原样发出去的 query」，签完不能重排、不能重新编码，
 *      所以 query 由本模块手工拼好，代理层只做透传（不解析不重建）。
 *   3. `code` / `anonymousCode` 必须成对取用，且 `code` 是一次性的——
 *      拿到后不要再去调用任何会消费它的接口（例如 ucenter 身份诊断）。
 *
 * Cookie 说明：上游 Set-Cookie 的 Domain 是 `*.douyin.com` / `*.bytedance.com`，
 * 在本站域名下浏览器存不住，因此全部由代理收进 `x-dy-cookies` 响应头，
 * 前端保管这份 Cookie 串，下次请求原样用 `x-dy-cookies` 请求头带回。
 */

import { Capacitor } from "@capacitor/core";
import { HmacSHA256, SHA256, enc } from "crypto-js";

import { detectDouyinRuntime } from "./douyinNativeLogin";
import { abogus, getVerifyFp } from "./vendor/abogus.js";

import { desktopDyFetch, nativeDyFetch } from "./douyinNativeHttp";
import { edgeDyFetch, getDouyinEdgeUa, warmupDouyinEdge } from "./douyinEdgeTransport";

/** 与代理层（vite 中间件 / worker.js）必须保持完全一致的桌面 UA：a_bogus 指纹里含 UA */
export const DOUYIN_UA
  = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

/** 抖音 passport 的 web aid */
export const DOUYIN_AID = "6383";
/** 咸鱼之王抖音小游戏的 AppID */
export const DOUYIN_APPID = "ttccf8ba4553c61e9b02";
/** 抖音小游戏的 gameId（注意 App 版是 xyzwapp，两个都存在） */
export const DOUYIN_GAME_ID = "xyzwdouyin";
/** 抖音小游戏渠道标识，缺 `douyin-` 前缀会 10105 / 20002 */
export const DOUYIN_GAME_TP = "douyin-minigame";
/** 抖音小游戏 SDK 版本号，必须逐字一致 */
export const DOUYIN_SDK_VERSION = "2.55.2-220bf374b69fe7b5-bytedance";
/** comb 请求用的设备号，取自真实抓包（服务端不强校验，但需要存在） */
export const DOUYIN_DEVICE_ID = "qtsxtomd";
/** comb-login 下单时用的 sysInfo 常量 */
export const DOUYIN_SYS_INFO = '{"system":"Windows 11 x64","brand":"microsoft","model":"microsoft"}';

/**
 * passport SDK 的 `account_sdk_source_info`：SDK 的请求拦截器把 `browserInfo`
 * 直接 `JSON.stringify` 塞进 query（结构取自 passport 登录页 SDK
 * `270.64e845aa.js`，字段名与拼写原样保留，注意 `stoargeStatus` 就是错拼）。
 *
 * 值必须自洽：`webdriver` / `chromedriver` / `shelldriver` 为 false、`plugins`
 * 不为 0，否则等于自报「我是自动化环境」。App 端实现里它同样是一个固定常量，
 * 服务端不做逐字校验，但空值会让风控少一个可信信号。
 */
export const DOUYIN_SDK_SOURCE_INFO = JSON.stringify({
  hardwareConcurrency: 8,
  webdriver: false,
  chromedriver: false,
  shelldriver: false,
  plugins: 5,
  permissions: [{ name: "notifications", state: "prompt" }],
  innerHeight: 919,
  innerWidth: 1440,
  outerHeight: 1040,
  outerWidth: 1440,
  stoargeStatus: "available",
  webgl: {
    vendor: "Google Inc. (Intel)",
    renderer: "ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)",
  },
  notificationPermission: "default",
  performance: {
    timeOrigin: 1732000000000,
    usedJSHeapSize: 15000000,
    navigationTiming: {},
  },
  request_host: "login.douyin.com",
  request_pathname: "/passport/web/check_qrconnect/",
  browser: {},
});

/**
 * 与 UA 声明的 Chrome 120 对齐的客户端提示头。
 * 浏览器会自动发，服务端代理不会 —— 缺了就是最明显的机房特征。
 */
export const DOUYIN_BROWSER_HEADERS: Record<string, string> = {
  "sec-ch-ua": '"Not_A Brand";v="8", "Chromium";v="120", "Google Chrome";v="120"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"Windows"',
  "sec-fetch-dest": "empty",
  "sec-fetch-mode": "cors",
  "sec-fetch-site": "same-site",
  priority: "u=1, i",
};

/**
 * 请求来源头。
 *
 * 浏览器会自动带 `Origin` / `Referer`，而原生 OkHttp 通道**不会**（web 侧由
 * vite 中间件 / worker.js 补齐）。链路里这两处按接口区分：
 *   - `get_qrcode`：XHR 从 login.douyin.com 页面发出 → login.douyin.com
 *   - `check_qrconnect`：XHR 从 www.douyin.com 页面发出 → www.douyin.com
 * 缺了它们，等于把一个「没有来源」的请求混进一个要求同站的接口。
 */
export const DOUYIN_PASSPORT_ORIGIN = {
  login: { Referer: "https://login.douyin.com/", Origin: "https://login.douyin.com" },
  web: { Referer: "https://www.douyin.com/", Origin: "https://www.douyin.com" },
} as const;

/** 代理前缀（vite.config.js 同名规则；线上由 worker.js 处理） */
export const DY_PROXY = {
  ttwid: "/api/dy-ttwid",
  passport: "/api/dy-passport",
  mg: "/api/dy-mg",
  /** 跟随回调地址（限定 *.douyin.com），用于收 sessionid */
  follow: "/api/dy-follow",
} as const;

/** 代理与前端之间转手 Cookie 的响应头 / 请求头 */
export const DY_COOKIE_HEADER = "x-dy-cookies";

const APP_KEY = "163e7ce78d58971a41f5b969996d85c2";
const CHECK_PATH = "/passport/web/check_qrconnect/";
const SIGN_EXCLUDE = new Set(["sign", "qs", "msToken", "a_bogus"]);
const SIGN_KEY_LIMIT = 10;

/**
 * 请求由谁发出，三种情况：
 *   1. 配了 VITE_API_PROXY_URL → 远程 Worker（其它部署方式用）
 *   2. Capacitor 原生端（APK）→ 交给 DouyinHttp 插件用 OkHttp 发（Android 系统
 *      Conscrypt/BoringSSL，与 Chrome 同一套 TLS 实现，指纹最接近真实浏览器）
 *   3. 网页 → 同源 /api/dy-*（vite 中间件或 Cloudflare Worker）
 *
 * 早期 APK 走的是内置 Go 代理（127.0.0.1:1820），Go 的 crypto/tls 指纹差异大，
 * 扫码确认时固定被 2046 拦下，所以改由原生层发请求。Go 代理与对应插件保留，
 * 可用于对照排查。
 */
const REMOTE_PROXY_BASE = (import.meta as unknown as { env?: { VITE_API_PROXY_URL?: string } })
  .env?.VITE_API_PROXY_URL || "";

let proxyBase = "";
/** APK：由 DouyinHttp 插件（OkHttp）直接发请求 */
let androidNative = false;
/**
 * EXE：抖音侧请求交给独立 Edge 进程（真实 Chromium + CDP），见 douyinEdgeTransport。
 *
 * 原来的隐藏 WebView2 窗口在本机会出现 page_load 全缺失、url()/cookies() 持续返回
 * `failed to receive message from webview`，扫码必然卡到超时；wry 那条路已停用，
 * 改用独立 Edge 进程（本机实测 douyin.com 2 秒内加载完成、Cookie 罐完整）。
 * Edge 拉不起来时 edgeDyFetch 会自动退回 Tauri http（能出码，确认阶段可能 2046）。
 */
let desktopWebview = false;

async function ensureProxyBase(): Promise<void> {
  if (proxyBase || androidNative || desktopWebview) return;

  // 原生端必须优先：远程代理的出口 TLS 指纹会被判成非浏览器环境，
  // 确认扫码时固定回 2046。所以哪怕打包环境里残留 VITE_API_PROXY_URL，
  // APK 也不能退回远程代理。
  if (Capacitor.isNativePlatform()) {
    androidNative = true;
    return;
  }

  // EXE：抖音侧请求由 Tauri http 直连上游，不走远程代理，
  // 也不再为了「真浏览器指纹」去开隐藏的 WebView2 页面（那条路在部分机器上直接不可用）。
  if (detectDouyinRuntime() === "desktop") {
    desktopWebview = true;
    return;
  }

  if (REMOTE_PROXY_BASE) {
    proxyBase = REMOTE_PROXY_BASE;
    return;
  }
  // 网页：保持相对路径（同源 /api/dy-*）
}

function resolveProxyUrl(path: string): string {
  return proxyBase ? proxyBase + path : path;
}

// ===== 通用小工具 =====

/** 从 "a=1; b=2" 里取某个 Cookie 的值 */
export function pickDyCookie(cookies: string, name: string): string {
  const pattern = new RegExp(`(?:^|;\\s*)${name}=([^;]*)`);
  const match = String(cookies || "").match(pattern);
  return match?.[1]?.trim() ?? "";
}

/**
 * 设备指纹 `s_v_web_id`（也就是 query 里的 `fp` / `verifyFp`）。
 *
 * 真实浏览器里它是**持久 Cookie**，同一台设备整个生命周期都不变；`fp` 只是
 * 把它原样带进 query。而 `getVerifyFp()` 每次调用都会生成新值（时间戳 + 随机），
 * 如果每轮 `check_qrconnect` 都换一个指纹，等于主动告诉风控「这是脚本」，
 * 轻则 2156 / 4031，重则 `2046 为保障你的账号安全，请前往抖音APP完成验证`。
 *
 * 所以这里在浏览器侧持久化一份，跨会话复用；存不进 localStorage（隐私模式 /
 * 非浏览器环境）时退化成进程内固定值，也比每次请求都变要好。
 */
const WEB_ID_STORAGE_KEY = "xyzw_douyin_s_v_web_id";

function loadOrCreateWebId(): string {
  try {
    const saved = localStorage.getItem(WEB_ID_STORAGE_KEY) || "";
    if (/^verify_[0-9a-z]+_[0-9a-zA-Z_]{20,}$/.test(saved)) return saved;
    const created = getVerifyFp();
    localStorage.setItem(WEB_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return getVerifyFp();
  }
}

/** 合并 Cookie：同名以后者为准 */
export function mergeDyCookies(current: string, incoming: string): string {
  const map = new Map<string, string>();
  for (const source of [current, incoming]) {
    for (const pair of String(source || "").split(";")) {
      const item = pair.trim();
      if (!item) continue;
      const idx = item.indexOf("=");
      if (idx <= 0) continue;
      map.set(item.slice(0, idx).trim(), item.slice(idx + 1).trim());
    }
  }
  return [...map.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

function randomHex(byteLength: number): string {
  let out = "";
  for (let i = 0; i < byteLength; i += 1) {
    out += Math.floor(Math.random() * 256)
      .toString(16)
      .padStart(2, "0");
  }
  return out;
}

function randomString(length: number): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function randomUuid(): string {
  try {
    return crypto.randomUUID();
  } catch {
    const hex = randomHex(16);
    return [
      hex.slice(0, 8),
      hex.slice(8, 12),
      `4${hex.slice(13, 16)}`,
      `a${hex.slice(17, 20)}`,
      hex.slice(20, 32),
    ].join("-");
  }
}

/**
 * passport SDK 的 `ts` 参数：**当天 UTC 12:00 的秒级时间戳**（不是当前时间）。
 * 这个值同时参与 `x-tt-passport-aid-sign` 的 HMAC，写错会导致整串校验不过。
 */
function getSdkTs(): string {
  const now = new Date();
  const noon = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12, 0, 0, 0);
  return String(Math.floor(noon / 1000));
}

function sha256Hex(input: string): string {
  return SHA256(input).toString(enc.Hex);
}

/** 把字符串每个字节 ^5 后转小写十六进制（passport 的 `qs` 参数） */
function xor5Hex(input: string): string {
  let out = "";
  for (const ch of input) {
    out += (ch.charCodeAt(0) ^ 5).toString(16).padStart(2, "0");
  }
  return out;
}

/**
 * passport 的 `sign` / `qs`：
 * 排除 sign/qs/msToken/a_bogus 后按字典序取前 10 个 key，
 * `sign = sha256(k=v&...&bodyKV&app_key=APP_KEY)`，`qs = xor5Hex(keys.join(","))`。
 */
function buildSignAndQs(
  pairs: Array<[string, string]>,
  body: Record<string, string>,
): { sign: string; qs: string } {
  const map = new Map(pairs);
  const signedKeys = pairs
    .map(([key]) => key)
    .filter((key) => !SIGN_EXCLUDE.has(key))
    .sort()
    .slice(0, SIGN_KEY_LIMIT);

  const parts = signedKeys.map((key) => `${key}=${map.get(key)}`);
  for (const key of Object.keys(body).sort()) {
    parts.push(`${key}=${body[key]}`);
  }

  return {
    sign: sha256Hex(`${parts.join("&")}&app_key=${APP_KEY}`),
    qs: xor5Hex(signedKeys.join(",")),
  };
}

/** `x-tt-passport-aid-sign`：HKDF(extract→expand) 派生密钥后对 "aid&path&ts" 做 HMAC */
function buildAidSign(ts: string): string {
  const prk = HmacSHA256(APP_KEY, ts).toString(enc.Hex);
  const okm = HmacSHA256(enc.Hex.parse("01"), prk).toString(enc.Hex);
  return HmacSHA256(`aid=${DOUYIN_AID}&path=${CHECK_PATH}&ts=${ts}`, okm).toString(enc.Hex);
}

function errText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 带超时的 fetch。
 *
 * 必须加：轮询如果卡在一个不返回的请求上，`inFlight` 会一直为 true，
 * 之后的每个 tick 都被挡掉，页面倒计时也不刷新 —— 表现就是「扫了没反应、
 * 一直停在二维码界面」，而且不报任何错，极难定位。
 */
async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  // APK：所有抖音请求交给原生 OkHttp（系统 TLS 栈），TLS 指纹接近 Chrome。
  // 这里只拦 /api/dy-* 相对路径，绝对地址照旧走下面的 fetch。
  if (androidNative && url.startsWith("/api/dy-")) {
    return nativeDyFetch(url, init, timeoutMs);
  }

  // EXE：抖音侧请求交给独立 Edge 进程（真实 Chromium + CDP）。
  // 原来的隐藏 WebView2 窗口在本机一个 page_load 都不回调，扫码必然卡到超时；
  // Edge 起不来时 edgeDyFetch 内部会自动退回 Tauri http。
  if (desktopWebview && url.startsWith("/api/dy-")) {
    // mgplatform 是独立域：页面里发请求没有 CORS 头，只能拿到空 body 的 opaque 响应
    // （表现就是「换取小游戏 code 失败（HTTP 200）：」后面空着）。
    // 它不属于 passport 风控链路，交给 Tauri http 直连反而稳定。
    if (url.startsWith(DY_PROXY.mg)) {
      // reqwest 默认 UA 是 `reqwest/x.y`，会被上游直接拒掉
      const headers = {
        ...(init.headers as Record<string, string> | undefined),
        "User-Agent":
          (init.headers as Record<string, string> | undefined)?.["User-Agent"] || DOUYIN_UA,
      };
      return desktopDyFetch(url, { ...init, headers }, timeoutMs);
    }
    return edgeDyFetch(url, init, timeoutMs);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if ((error as Error)?.name === "AbortError") {
      throw new Error(`请求超时（${Math.round(timeoutMs / 1000)}s）：${url.split("?")[0]}`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}


// ===== 会话 =====

export interface DouyinQrCode {
  /** 轮询凭据 */
  token: string;
  /** 二维码图片（data:image/png;base64,...） */
  imageUrl: string;
  /** 二维码过期时间（毫秒时间戳） */
  expireAt: number;
  /** 二维码指向的落地页（仅用于排障展示） */
  indexUrl: string;
}

export type DouyinPollStatus = "new" | "scanned" | "confirmed" | "expired" | "error";

export interface DouyinPollResult {
  status: DouyinPollStatus;
  redirectUrl?: string;
  errorCode?: number;
  description?: string;
  /** 上游原始 status 字段，仅用于前端诊断展示（可能是未知取值） */
  rawStatus?: string;
  /** 上游响应摘要（诊断用：区分「没人扫」和「被风控软失败」） */
  debug?: string;
}

export interface DouyinMinigameCode {
  code: string;
  anonymousCode: string;
  sessionid: string;
}

/**
 * 一次扫码登录的会话状态机（对应 App 端的 `DouyinQrSession`）。
 * Cookie 串存在实例里，`clear()` 后重新扫码。
 */
export class DouyinQrSession {
  private cookieJar = "";

  /** 设备指纹，整个会话（以及后续会话）保持不变，见 loadOrCreateWebId */
  private readonly webId = loadOrCreateWebId();

  /**
   * msToken 也必须会话内固定：真实链路上它是 Cookie，由 bdms 下发后一直复用。
   * 每 3 秒轮询换一个新值，和「每轮换 fp」是同一类脚本特征。
   */
  private readonly msToken = randomString(164);

  get cookies(): string {
    return this.cookieJar;
  }

  clear(): void {
    // webId / msToken 是设备级标识，重新扫码不该换
    this.cookieJar = "";
  }

  /**
   * 请求要带的 Cookie：**只发上游真实下发过的**。
   *
   * 之前这里会把本地生成的 `s_v_web_id` / `msToken` 也塞进 Cookie，想「更像浏览器」，
   * 结果是主动伪造一个服务端从没签发过的设备标识 —— 抖音对 `s_v_web_id` 有签发
   * 记录，认不出来就是「设备不可信」，正好触发 `2046 为保障你的账号安全`。
   * query 里的 `fp` / `verifyFp` / `msToken` 是客户端自己生成的参数，可以随便造；
   * Cookie 不行，Cookie 只能是服务端给的。
   */
  private requestCookies(): string {
    return this.cookieJar;
  }

  private absorbJar(headers: Headers): void {
    const jar = headers.get(DY_COOKIE_HEADER) || "";
    if (jar) this.cookieJar = mergeDyCookies(this.cookieJar, jar);
  }

  /**
   * ttwid 注册（幂等）。
   * 不带 ttwid 也能取码、也能轮询出 new/scanned，但用户点确认后服务端找不到
   * 「这次扫码落到哪个匿名会话」，直接回 2156 系统繁忙 —— 那就是 2156 的真因。
   */
  async ensureTtwid(): Promise<void> {
    if (pickDyCookie(this.cookieJar, "ttwid")) return;

    const res = await fetchWithTimeout(resolveProxyUrl(DY_PROXY.ttwid), {
      method: "POST",
      headers: {
        Accept: "application/json, text/plain, */*",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        region: "cn",
        aid: 1768,
        needFid: false,
        service: "www.douyin.com",
        migrate_info: { ticket: "", source: "node" },
        cbUrlProtocol: "https",
        union: true,
      }),
    }, 15_000);
    this.absorbJar(res.headers);
    if (!res.ok) {
      // 把代理/上游给的错误体带出来，否则 APK 上只能看到「ttwid 注册失败」，
      // 分不清是代理没起来、DNS 失败还是 TLS 证书问题
      const detail = await res.text().catch(() => "");
      throw new Error(
        `ttwid 注册失败（HTTP ${res.status}）${detail ? `：${detail.slice(0, 180)}` : ""}`,
      );
    }
    if (!pickDyCookie(this.cookieJar, "ttwid")) {
      throw new Error("ttwid 注册响应里没有 ttwid，无法开始扫码");
    }
  }

  /**
   * 主动拿一次 `passport_csrf_token`。
   *
   * 真实浏览器打开 `login.douyin.com` 时服务端就会种这个 Cookie（实测响应头里
   * 同时给 `passport_csrf_token` 与 `passport_csrf_token_default`），之后取码和
   * 轮询都会带 `x-tt-passport-csrf-token`。只靠取码响应被动吸收的话，首次流程
   * 里它可能一直是空的。
   */
  async ensureCsrf(): Promise<void> {
    if (pickDyCookie(this.cookieJar, "passport_csrf_token")) return;

    const res = await fetchWithTimeout(
      resolveProxyUrl(`${DY_PROXY.passport}/`),
      {
        headers: {
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "zh-CN,zh;q=0.9",
          [DY_COOKIE_HEADER]: this.requestCookies(),
        },
      },
      15_000,
    );
    this.absorbJar(res.headers);
    // 页面正文用不上，读掉以释放连接
    await res.text().catch(() => "");
  }

  /** 取二维码（匿名可调，不需要 a_bogus） */
  async createQr(): Promise<DouyinQrCode> {
    await ensureProxyBase();
    await this.ensureTtwid();
    await this.ensureCsrf();

    const params = new URLSearchParams({
      aid: DOUYIN_AID,
      language: "zh",
      account_app_language: "zh",
      device_platform: "web_app",
      passport_jssdk_version: "3.4.9",
      passport_jssdk_type: "normal",
      is_from_ttaccountsdk: "1",
      next: "https://www.douyin.com",
      need_short_url: "true",
      need_logo: "false",
      is_new_login: "1",
      is_from_iesaccountsaas: "1",
    });

    const csrf = pickDyCookie(this.cookieJar, "passport_csrf_token");

    const res = await fetchWithTimeout(
      resolveProxyUrl(`${DY_PROXY.passport}/passport/web/get_qrcode/?${params.toString()}`),
      {
        headers: {
          Accept: "application/json, text/plain, */*",
          "Accept-Language": "zh-CN,zh;q=0.9",
          [DY_COOKIE_HEADER]: this.requestCookies(),
          ...DOUYIN_PASSPORT_ORIGIN.login,
          ...(csrf ? { "x-tt-passport-csrf-token": csrf } : {}),
        },
      },
      15_000,
    );
    this.absorbJar(res.headers);

    const text = await res.text();
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`取码响应不是 JSON（HTTP ${res.status}）：${text.slice(0, 120)}`);
    }

    const data = json?.data;
    if (!data?.token || !data?.qrcode) {
      const reason = json?.message || data?.description || json?.error || "未知原因";
      throw new Error(`获取二维码失败：${reason}`);
    }

    // 二维码有效期约 60~110 秒，以服务端给的 expire_time 为准
    const serverExpire = Number(data.expire_time) * 1000;
    const expireAt
      = Number.isFinite(serverExpire) && serverExpire > Date.now() - 5000
        ? serverExpire
        : Date.now() + 110_000;

    return {
      token: String(data.token),
      imageUrl: `data:image/png;base64,${data.qrcode}`,
      expireAt,
      indexUrl: String(data.qrcode_index_url || ""),
    };
  }

  /**
   * 轮询扫码状态。
   * `error_code=7`（访问太频繁）不判死，退回 `new` 让下个周期再问。
   */
  async pollQr(token: string): Promise<DouyinPollResult> {
    await ensureProxyBase();
    const body: Record<string, string> = {
      need_logo: "false",
      is_frontier: "true",
      token,
      is_new_login: "1",
      next: "https://www.douyin.com",
      need_short_url: "true",
    };

    const sdkTs = getSdkTs();
    const bizTraceId = randomHex(4);
    const fp = this.webId;

    // 顺序即文档顺序，sign/qs/msToken 插在 device_platform 之后，a_bogus 追加在末尾
    const head: Array<[string, string]> = [
      ["passport_jssdk_version", "3.4.9"],
      ["passport_jssdk_type", "normal"],
      ["is_from_ttaccountsdk", "1"],
      ["aid", DOUYIN_AID],
      ["language", "zh"],
      ["account_app_language", "zh-CN"],
      ["ts", sdkTs],
      ["account_sdk_source", "web"],
      ["account_sdk_source_info", DOUYIN_SDK_SOURCE_INFO],
      ["p_js_v", "3.4.9"],
      ["p_js_t", "pro"],
      ["p_zt", "3.3.30"],
      ["p_ver", "1.1.4-beta.5"],
      ["p_ver_real", "0"],
      // 文档 §5.3.1：这个值本身已经是 URL 编码后的串，序列化时会再编一次
      // （线上实录就是双重编码），少编这一层 sign / a_bogus 的输入就跟真实链路不一致
      ["request_host", encodeURIComponent("https://www.douyin.com")],
      ["p_bd", "1.0.1.19-fix.01"],
      ["p_ts", String(Date.now())],
      ["p_no", randomHex(32)],
      ["biz_trace_id", bizTraceId],
      ["device_platform", "web_app"],
    ];
    const tail: Array<[string, string]> = [
      ["skip_c", "1"],
      ["p_ca", "4.0.26"],
      ["p_ca_real", "1.0.0.938"],
      ["fp", fp],
      ["verifyFp", fp],
      ["next", "https://www.douyin.com"],
      ["need_short_url", "true"],
      ["need_logo", "false"],
      ["is_new_login", "1"],
      ["is_from_iesaccountsaas", "1"],
      ["p_ui", "2.4.10"],
    ];

    const unsigned = [...head, ...tail];
    const { sign, qs } = buildSignAndQs(unsigned, body);
    const ordered: Array<[string, string]> = [
      ...head,
      ["sign", sign],
      ["qs", qs],
      ["msToken", this.msToken],
      ...tail,
    ];

    const serialize = (pairs: Array<[string, string]>): string =>
      pairs.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join("&");

    // a_bogus 覆盖整条 query：签完之后必须原样发出，不能重排、不能重新编码
    const signedQuery = serialize(ordered);
    const bodyString = new URLSearchParams(body).toString();
    // 文档 §5.3.3：a_bogus 的第二个参数是 POST body，不能传空串，
    // 否则签名里的 body 摘要是 MD5(MD5("dhzx"))，与真实链路不一致（会被兜成 2156 / 4031）
    // a_bogus 的指纹里混入了 UA，签名 UA 必须与实际发请求的 UA 一致：
    // Edge 通道下是真实 Chromium 的 UA（首次请求时已缓存），回退 Tauri http 时用固定值
    const edgeUa = desktopWebview ? getDouyinEdgeUa() || (await warmupDouyinEdge()) : "";
    const signUa = edgeUa || DOUYIN_UA;
    const aBogus = abogus(signedQuery, bodyString, {
      env: { userAgent: signUa, aid: Number(DOUYIN_AID), pageId: 0 },
    });
    const fullQuery = `${signedQuery}&a_bogus=${encodeURIComponent(aBogus)}`;

    const csrf = pickDyCookie(this.cookieJar, "passport_csrf_token");

    const res = await fetchWithTimeout(
      resolveProxyUrl(`${DY_PROXY.passport}${CHECK_PATH}?${fullQuery}`),
      {
        method: "POST",
        headers: {
          Accept: "application/json, text/javascript",
          "Accept-Language": "zh-CN,zh;q=0.9",
          "Content-Type": "application/x-www-form-urlencoded",
          [DY_COOKIE_HEADER]: this.requestCookies(),
          "web-sdk-version": "1",
          ...DOUYIN_BROWSER_HEADERS,
          ...DOUYIN_PASSPORT_ORIGIN.web,
          "x-tt-passport-aid-sign": buildAidSign(sdkTs),
          "x-tt-passport-trace-id": bizTraceId,
          "x-tt-passport-verify-portrait": `${randomUuid()}.login`,
          ...(csrf ? { "x-tt-passport-csrf-token": csrf } : {}),
        },
        body: bodyString,
      },
      10_000,
    );
    this.absorbJar(res.headers);

    const text = await res.text();
    if (!text) {
      // 上游偶尔回空 body，按「继续等待」处理
      return { status: "new", debug: `HTTP ${res.status} 空响应` };
    }

    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      return { status: "error", description: `扫码状态响应异常（HTTP ${res.status}）：${text.slice(0, 120)}` };
    }

    const data = json?.data || {};
    const errorCode = Number(data.error_code ?? -1);
    const description = String(data.description || "");

    if (errorCode === 0) {
      // 上游不同链路给过 scanned / scanning / scan 几种写法，统一收口，
      // 否则「扫了但没确认」会被当成「还没扫」，界面就一直是请扫码
      const rawStatus = String(data.status || "new").trim();
      const status = rawStatus.toLowerCase();
      if (status === "scanned" || status === "scanning" || status === "scan") {
        return { status: "scanned", rawStatus };
      }
      if (status === "expired" || status === "expire") {
        return { status: "expired", errorCode, description, rawStatus };
      }
      if (status === "confirmed" || status === "confirm") {
        return {
          status: "confirmed",
          redirectUrl: String(data.redirect_url || ""),
          rawStatus,
        };
      }
      // 手机上点了取消/拒绝：别再让页面傻等
      if (/^(refuse|refused|reject|rejected|cancel|canceled|cancelled)$/.test(status)) {
        return { status: "error", errorCode, description: description || "已在手机上取消登录", rawStatus };
      }
      return { status: "new", rawStatus, debug: text.slice(0, 140) };
    }

    // 访问太频繁：不判死，退回 new 让下个周期再问。
    // rawStatus 标成 rate_limited，前端诊断日志能看出来是被限流而不是没人扫。
    if (errorCode === 7) {
      return { status: "new", rawStatus: "rate_limited", debug: text.slice(0, 140) };
    }

    const lowered = description.toLowerCase();
    if (lowered.includes("expire") || /失效|过期/.test(description)) {
      return { status: "expired", errorCode, description };
    }

    return { status: "error", errorCode, description: description || `error_code=${errorCode}` };
  }

  /**
   * 跟随回调地址收 sessionid。
   * 只允许 douyin.com / *.douyin.com，避免把代理变成任意 URL 跳板。
   */
  async followRedirect(redirectUrl: string): Promise<string> {
    let target: URL;
    try {
      target = new URL(redirectUrl);
    } catch {
      throw new Error("登录回调地址非法");
    }
    if (!/(?:^|\.)douyin\.com$/.test(target.hostname)) {
      throw new Error(`登录回调域名不在 douyin.com 之内：${target.hostname}`);
    }

    await ensureProxyBase();
    const res = await fetchWithTimeout(
      resolveProxyUrl(`${DY_PROXY.follow}?__dyurl=${encodeURIComponent(redirectUrl)}`),
      {
        headers: {
          Accept: "*/*",
          [DY_COOKIE_HEADER]: this.requestCookies(),
          // 回调是顶层跳转：浏览器会带 Referer，但不会带 Origin
          Referer: DOUYIN_PASSPORT_ORIGIN.web.Referer,
        },
      },
      15_000,
    );
    this.absorbJar(res.headers);
    return this.cookieJar;
  }

  /** 用 sessionid 换小游戏 `code` + `anonymousCode`（mgplatform） */
  async exchangeMinigameCode(sessionid: string): Promise<{ code: string; anonymousCode: string }> {
    const params = new URLSearchParams({
      appid: DOUYIN_APPID,
      aid: DOUYIN_AID,
      anonymousid: "",
    });

    const headers = {
      Accept: "application/json, text/plain, */*",
      [DY_COOKIE_HEADER]: this.requestCookies(),
      "X-Tma-Host-Sessionid": sessionid,
      "X-Tma-Host-Deviceid": String(Date.now()),
    };
    const mgPath = `${DY_PROXY.mg}/mgplatform/api/apps/v3/login?${params.toString()}`;

    // APK / EXE 由 fetchWithTimeout 内部改走原生通道，网页走同源代理
    await ensureProxyBase();
    const res = await fetchWithTimeout(resolveProxyUrl(mgPath), { headers }, 15_000);
    this.absorbJar(res.headers);

    const text = await res.text();
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      const hint = text.trim()
        ? ""
        : "（响应体为空：多半是通道返回了不透明响应，或上游拒绝了该 UA/sessionid）";
      throw new Error(`换取小游戏 code 失败（HTTP ${res.status}）：${text.slice(0, 120)}${hint}`);
    }

    const errNo = json?.err_no;
    if (errNo !== undefined && errNo !== null && String(errNo) !== "0") {
      throw new Error(`换取小游戏 code 失败：err_no=${errNo} ${json?.err_tips || ""}`.trim());
    }

    const data = json?.data;
    if (!data?.isLogin) {
      throw new Error("换取小游戏 code 失败：上游未识别登录态（isLogin=false）");
    }
    if (!data.code || !data.anonymousCode) {
      throw new Error("换取小游戏 code 失败：响应缺少 code / anonymousCode");
    }

    return { code: String(data.code), anonymousCode: String(data.anonymousCode) };
  }

  /**
   * 用外部拿到的 sessionid 直接换取小游戏 code。
   *
   * 扫码这一步交给真实浏览器（APK 内嵌 WebView / EXE 内嵌窗口 / 用户自己登录后粘贴），
   * 这里只做「sessionid → code → combUser」的后半段。因为真正的 web 扫码请求由
   * 浏览器发出（TLS 与运行时指纹都是真实的），不会触发 2046 风控。
   */
  async loginWithSessionId(sessionid: string): Promise<DouyinMinigameCode> {
    const trimmed = String(sessionid || "").trim();
    if (!trimmed) throw new Error("sessionid 为空，请重新登录抖音获取");

    // APK 里换 code 仍走本地代理，先确保它被拉起（EXE 会跳过，直连）
    await ensureProxyBase();

    const { code, anonymousCode } = await this.exchangeMinigameCode(trimmed);
    return { code, anonymousCode, sessionid: trimmed };
  }

  /** 扫码确认后的收尾：收 Cookie → sessionid → 换 code */
  async finishLogin(redirectUrl: string): Promise<DouyinMinigameCode> {
    if (!redirectUrl) throw new Error("扫码已确认，但上游没有给回调地址");

    const jar = await this.followRedirect(redirectUrl);
    const sessionid = pickDyCookie(jar, "sessionid");
    if (!sessionid) {
      throw new Error("登录回调完成但没有拿到 sessionid（登录态未建立），请重新扫码");
    }

    const { code, anonymousCode } = await this.exchangeMinigameCode(sessionid);
    return { code, anonymousCode, sessionid };
  }
}

export { errText as douyinErrText };
