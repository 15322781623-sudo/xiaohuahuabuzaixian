/**
 * 代理池管理（前端侧）
 *
 * - 代理列表 / 配置持久化到 localStorage
 * - 验证代理：委托本地隧道服务 (scripts/proxy-tunnel.cjs, 127.0.0.1:1810)
 * - 建连分配：按「单 IP 安全连接数」为每个 tokenId 分配代理，
 *   并把游戏 WS 地址包装为本地隧道地址：
 *     ws://127.0.0.1:1810/tunnel?target=<wss>&proxy=<代理>
 *   隧道服务按代理建立上游（HTTP CONNECT / SOCKS5）后字节级透传，
 *   BON 协议与心跳完全不受影响。
 */

import { ref, computed } from "vue";
import { useLocalStorage } from "@vueuse/core";

const TUNNEL_BASE = "http://127.0.0.1:1810";
const HEALTH_TIMEOUT = 1200;

// ────────────────────────── 持久化状态 ──────────────────────────

/** @type {import('vue').Ref<Array<{url:string,type:string,alive:boolean,latency:number,lastTestAt:number,error:string|null}>>} */
export const proxyList = useLocalStorage("xyzw_proxy_pool", []);
export const proxyEnabled = useLocalStorage("xyzw_proxy_enabled", false);
/** 单 IP 安全连接数：每个代理 IP 同时承载的最大 WS 连接数，达到后换下一个 IP */
export const proxyMaxConnPerIp = useLocalStorage("xyzw_proxy_max_conn_per_ip", 3);
// 仅使用「到游戏服延迟 <= 该值」的代理（ms），0 表示不限；用于剔除把整体速度拖慢的慢出口 IP
export const proxyMaxLatencyMs = useLocalStorage("xyzw_proxy_max_latency_ms", 0);
/**
 * 直连优先模式（需同时开启「启用」）：
 * - 关闭（默认）：所有账号经代理建连（原行为）
 * - 开启：账号默认直连，仅被 400340 服务器错误切换到代理的账号走代理，
 *   与代理「共用」——直连与代理链路同时存在
 */
export const proxyDirectFirst = useLocalStorage("xyzw_proxy_direct_first", false);

/**
 * 订阅源列表：
 * { id, url, enabled, lastSyncAt, lastCount, lastTotal, lastUnsupported, lastError, userInfo }
 * 其中 lastCount = 上次更新后保留的有效 IP 数，lastTotal = 订阅里解析出的总行数。
 */
export const proxySubscriptions = useLocalStorage("xyzw_proxy_subs", []);
/** 订阅自动更新开关 */
export const proxySubAutoEnabled = useLocalStorage("xyzw_proxy_sub_auto", false);
/** 订阅自动更新间隔（分钟） */
export const proxySubIntervalMin = useLocalStorage("xyzw_proxy_sub_interval", 60);

// ── 代理池定时巡检（后台测活 + 自动剔除失效 IP）──
/** 自动巡检开关 */
export const proxyHealthEnabled = useLocalStorage("xyzw_proxy_health_enabled", true);
/** 自动巡检间隔（分钟） */
export const proxyHealthIntervalMin = useLocalStorage("xyzw_proxy_health_interval", 5);
/** 巡检失败达到指定次数后是否自动从池中删除 */
export const proxyHealthAutoRemove = useLocalStorage("xyzw_proxy_health_autoremove", true);
/** 连续巡检失败多少次才删除（1 = 一次失败即删） */
export const proxyHealthRemoveAfter = useLocalStorage("xyzw_proxy_health_remove_after", 2);

// ────────────────────────── 运行时状态（会话级） ──────────────────────────

/** tokenId → 代理 URL 的分配映射 */
const assignedMap = new Map();
/** 每个代理 URL 当前活跃连接数 */
const activeCount = new Map();
/** 每个代理 URL 累计建连失败次数（会话级，成功一次即清零） */
const failCount = new Map();
/** 累计失败达到该次数后把代理标记为不可用（仅对非致命错误累计；致命硬错误即时拉黑，见 reportProxyFailure） */
const PROXY_FAIL_THRESHOLD = 3;

// ── 400340 链路切换（会话级）──
/** tokenId → 'proxy'：直连优先模式下被 400340 切到代理的账号（会话内保持，避免回直连再次被限流） */
const routeOverrides = new Map();
/** tokenId → Set<proxyUrl>：400340 换 IP 时该账号需要避开的代理（上次触发限流的出口 IP） */
const avoidProxyMap = new Map();
/** tokenId → { reason, at }：最近一次隧道失败原因（会话级缓存，兼容 Node 版隧道「读后即删」） */
const tunnelFailReasonCache = new Map();
/** tokenId → { reason, at }：上游 WS 握手超时已弃用旧 IP，待上层「立即重连 / 跳过原重试」消费 */
const immediateSwitchPending = new Map();

/** 本会话统计 */
export const proxyStats = ref({ proxied: 0, direct: 0 });

let _tunnelAlive = false;
let _tunnelCheckedAt = 0;

// ────────────────────────── 工具 ──────────────────────────

export function aliveProxies() {
  return proxyList.value.filter((p) => p.alive);
}

export const proxySummary = computed(() => ({
  total: proxyList.value.length,
  alive: aliveProxies().length,
  activeWs: assignedMap.size,
}));

/** 解析一行代理文本 → 标准化 URL（ip:port / user:pass@ip:port / http:// / socks5://） */
export function parseProxyLine(line) {
  let s = String(line || "").trim();
  if (!s || s.startsWith("#")) return null;
  // 去掉节点备注：socks5://1.2.3.4:1080 #cn / http://u:p@h:p#美国01 / 1.2.3.4:8080 备注
  if (s.includes("#")) s = s.split("#")[0].trim();
  if (/\s/.test(s)) s = s.split(/\s+/)[0];
  if (!s) return null;
  // ss/vmess/vless/trojan/hysteria2/tuic 等内核协议：原样保留，
  // 使用时代由隧道借 sing-box 转成局部 SOCKS5（见 proxycore.go / proxy-core.cjs）。
  const coreMatch = /^([a-z][a-z0-9+.-]*):\/\//i.exec(s);
  if (coreMatch) {
    const t = coreMatch[1].toLowerCase();
    const CORE = ["ss", "vmess", "vless", "trojan", "hysteria2", "hy2", "hysteria", "hy", "tuic"];
    if (CORE.includes(t)) return { url: s, type: t };
  }
  // 带协议前缀的行：正则手工解析。
  // 不能依赖 new URL() —— socks5 不是 special scheme，旧版 Android WebView
  // （APK 内 Chrome 70）对其 hostname/port 的解析结果与新版浏览器不一致，
  // 会出现 hostname 为空 → 整条订阅被判无效（"订阅内容里没解析出可用代理"）。
  const m =
    /^([a-z][a-z0-9+.-]*):\/\/(?:([^@/:]+)?(?::([^@/]*))?@)?((?:\d{1,3}\.){3}\d{1,3}|\[[0-9a-fA-F:.]+\]|[\w.\-]+):(\d{1,5})(?:[/?].*)?$/i.exec(
      s,
    );
  if (m) {
    let type = m[1].toLowerCase();
    if (type === "socks") type = "socks5";
    if (type !== "http" && type !== "socks5") return null;
    const port = Number(m[5]);
    if (!m[4] || !port || port < 1 || port > 65535) return null;
    const auth = m[2] || m[3] ? `${m[2]}:${m[3]}@` : "";
    return { url: `${type}://${auth}${m[4]}:${port}`, type };
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    if (s.includes("@")) {
      s = "http://" + s;
    } else {
      const parts = s.split(":");
      // host:port:user:pass（密码自身可含冒号）
      if (parts.length >= 4 && /^\d{2,5}$/.test(parts[1])) {
        const user = encodeURIComponent(parts[2]);
        const pass = encodeURIComponent(parts.slice(3).join(":"));
        s = `http://${user}:${pass}@${parts[0]}:${parts[1]}`;
      } else {
        s = "http://" + s;
      }
    }
  }
  try {
    const u = new URL(s);
    const type = u.protocol.replace(":", "").toLowerCase();
    if (type !== "http" && type !== "socks5" && type !== "socks") return null;
    const host = u.hostname;
    const port = Number(u.port || (type === "http" ? 80 : 1080));
    if (!host || !port || port < 1 || port > 65535) return null;
    const auth = u.username || u.password ? `${u.username}:${u.password}@` : "";
    return {
      url: `${type === "socks" ? "socks5" : type}://${auth}${host}:${port}`,
      type: type === "socks" ? "socks5" : type,
    };
  } catch (e) {
    return null;
  }
}

/** 批量解析多行文本，返回 { valid: [], invalid: n } */
export function parseProxyText(text) {
  const valid = [];
  const seen = new Set();
  let invalid = 0;
  for (const line of String(text || "").split(/\r?\n/)) {
    const parsed = parseProxyLine(line);
    if (!parsed) {
      if (line.trim() && !line.trim().startsWith("#")) invalid++;
      continue;
    }
    if (seen.has(parsed.url)) continue;
    seen.add(parsed.url);
    valid.push(parsed);
  }
  return { valid, invalid };
}

// ────────────────────────── 隧道服务 ──────────────────────────

/**
 * APK 内置隧道：通过原生插件 ProxyTunnel 拉起随包分发的 libproxytunnel.so。
 * 非原生环境（Web / 桌面版）直接返回 false —— 桌面端内置服务已停用，一律使用
 * 用户手动运行的 xyzw-proxy-tunnel.exe（127.0.0.1:1810）。
 */
export async function startBuiltinTunnel() {
  try {
    const mod = await import("@capacitor/core");
    const Cap = mod?.Capacitor;
    if (!Cap || typeof Cap.isNativePlatform !== "function" || !Cap.isNativePlatform()) return false;
    const ProxyTunnel = Cap.registerPlugin("ProxyTunnel");
    const r = await ProxyTunnel.start();
    return !!(r && r.running);
  } catch (e) {
    return false;
  }
}

/** 隧道服务健康检查（结果缓存 30s）；APK 内未就绪时自动拉起内置服务，桌面端不自动拉起 */
export async function isTunnelAlive(force = false) {
  const now = Date.now();
  if (!force && now - _tunnelCheckedAt < 30000) return _tunnelAlive;
  let alive = false;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), HEALTH_TIMEOUT);
    const res = await fetch(`${TUNNEL_BASE}/health`, { signal: ctrl.signal });
    clearTimeout(timer);
    alive = res.ok;
  } catch (e) {
    alive = false;
  }
  // APK：端口不通 / 进程被回收时由原生插件重新拉起内置隧道（内部会等到端口就绪）
  // Web / 桌面版：非原生环境直接返回 false，需用户手动运行 xyzw-proxy-tunnel.exe
  if (!alive) alive = await startBuiltinTunnel();
  _tunnelCheckedAt = now;
  _tunnelAlive = alive;
  return _tunnelAlive;
}

/** 调用隧道服务并发验证代理列表 */
export async function verifyProxiesViaTunnel(urls, timeoutMs = 8000) {
  const res = await fetch(`${TUNNEL_BASE}/api/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ proxies: urls, timeoutMs }),
  });
  if (!res.ok) throw new Error(`验证服务返回 ${res.status}`);
  const data = await res.json();
  return Array.isArray(data.results) ? data.results : [];
}

// ────────────────────────── 订阅 ──────────────────────────

/** 单次订阅最多验证的代理数量，防止超大订阅把验证拖死 */
const SUB_MAX_VERIFY = 300;

/** 后端返回的订阅结果做归一化，补上缺失字段 */
function normalizeSubscriptionResult(data) {
  const list = Array.isArray(data.proxies) ? data.proxies : [];
  const proxies = [];
  const seen = new Set();
  for (const p of list) {
    const url = typeof p === "string" ? p : p?.url;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    proxies.push({ url, type: p?.type || "http" });
  }
  return {
    proxies,
    total: Number(data.total) || proxies.length,
    unsupported: Number(data.unsupported) || 0,
    userInfo: data.userInfo || "",
  };
}

/** base64 解码尝试（订阅常用 base64 明文） */
function tryDecodeBase64(s) {
  try {
    const pad = s + "=".repeat((4 - (s.length % 4)) % 4);
    for (const cand of [s, pad]) {
      const txt = atob(cand);
      if (txt && !/[\x00-\x08\x0e-\x1f]/.test(txt)) return txt.trim();
    }
  } catch (e) {
    /* 非 base64 */
  }
  return null;
}

/** 解码结果是否像代理列表，避免把 HTML/JSON 误当订阅 */
function looksLikeProxyList(text) {
  let n = 0;
  for (const line of String(text || "").split(/\r?\n/)) {
    const s = line.trim();
    if (!s) continue;
    if (
      s.includes("://") ||
      /^[\w.-]+:\d{2,5}$/.test(s) ||
      /^[\w.-]+:\d{2,5}:[^:]+:.+$/.test(s) ||
      s.includes("@")
    ) {
      return true;
    }
    if (++n > 60) break;
  }
  return false;
}

/** 订阅文本解码：base64 → 明文，都失败则按明文处理 */
export function decodeSubscriptionText(text) {
  const s = String(text || "").trim();
  if (!s) return "";
  const decoded = tryDecodeBase64(s.replace(/\s+/g, ""));
  return decoded && looksLikeProxyList(decoded) ? decoded : s;
}

/** 兜底：浏览器直连订阅地址（多数订阅站不带 CORS 头，通常只有本地服务那条路能通） */
async function fetchSubscriptionDirect(url, timeoutMs) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const text = await res.text();
    const { valid } = parseProxyText(decodeSubscriptionText(text));
    if (!valid.length) return null;
    return { proxies: valid, total: valid.length, unsupported: 0, userInfo: "" };
  } catch (e) {
    return null;
  }
}

/** 订阅抓取 UA：部分订阅站会拒绝 Go/Java 的默认 UA */
const SUB_UA = "Mozilla/5.0 (xyzw-proxy-tunnel)";

/**
 * APK 原生通道抓取订阅：走系统 DNS 与系统证书（HttpURLConnection）。
 * 内置 Go 服务在部分 ROM 上解析不了订阅域名（Android 的 DNS 配置 Go 读不到，
 * 表现为 `dial tcp: lookup xxx: no such host`），原生通道是 APK 上的首选路径。
 * 非原生环境（Web / 桌面版）或插件不存在时返回 null，由调用方降级。
 */
async function fetchSubscriptionNative(url, timeoutMs) {
  try {
    const mod = await import("@capacitor/core");
    const Cap = mod?.Capacitor;
    if (!Cap || typeof Cap.isNativePlatform !== "function" || !Cap.isNativePlatform()) return null;
    const ProxyTunnel = Cap.registerPlugin("ProxyTunnel");
    if (!ProxyTunnel || typeof ProxyTunnel.fetchSubscription !== "function") return null;
    const r = await ProxyTunnel.fetchSubscription({ url, timeoutMs, userAgent: SUB_UA });
    const status = Number(r?.status) || 0;
    const text = String(r?.text || "");
    if (status && (status < 200 || status >= 300)) {
      throw new Error(`订阅返回 HTTP ${status}`);
    }
    if (!text.trim()) throw new Error(`订阅返回空内容${status ? `（HTTP ${status}）` : ""}`);
    const { valid, invalid } = parseProxyText(decodeSubscriptionText(text));
    if (!valid.length) throw new Error("订阅内容里没解析出可用代理");
    return {
      proxies: valid,
      total: valid.length + invalid.length,
      unsupported: invalid.length,
      userInfo: r?.userInfo || "",
    };
  } catch (e) {
    throw new Error(String(e?.message || e));
  }
}

/**
 * 抓取订阅内容并解析成代理列表。
 *
 * 三级通道，按可靠性排序：
 *   1. APK 原生通道（系统 DNS / 证书，不受 WebView CORS 与混合内容限制）
 *   2. 本地隧道服务 `/api/subscribe`
 *   3. 浏览器直连（多数订阅站不带 CORS 头，基本只是尽力而为）
 *
 * 全部失败时把各级原因串成一条消息返回，避免只看到干巴巴的「订阅抓取失败」
 * 而分不清是隧道没起来、服务版本过旧、还是订阅站拒绝。
 */
/** 把 GitHub raw 地址映射到国内可访问的镜像（原地址被网络重置时的回退） */
function githubRawMirrors(url) {
  const m = /^https?:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/.exec(url);
  if (!m) return [];
  const [, owner, repo, branch, path] = m;
  return [
    `https://ghproxy.net/https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${path}`,
    `https://raw.gitmirror.com/${owner}/${repo}/${branch}/${path}`,
    `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${branch}/${path}`,
  ];
}

/** 走本地隧道服务抓取（三级通道里的主通道） */
async function fetchSubscriptionViaTunnel(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs + 5000);
  try {
    const res = await fetch(`${TUNNEL_BASE}/api/subscribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, timeoutMs, userAgent: SUB_UA }),
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 404 || /not found/i.test(String(data.error || ""))) {
      throw new Error(
        "本地隧道服务不支持订阅接口（版本过旧：APK 需重新打包，桌面端需重启 xyzw-proxy-tunnel）"
      );
    }
    if (!res.ok || data.error) {
      throw new Error(data.error || `订阅服务返回 ${res.status}`);
    }
    return normalizeSubscriptionResult(data);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 抓取订阅内容并解析成代理列表。
 *
 * 三级通道，按可靠性排序：
 *   1. APK 原生通道（系统 DNS / 证书，不受 WebView CORS 与混合内容限制）
 *   2. 本地隧道服务 `/api/subscribe`
 *   3. 浏览器直连（多数订阅站不带 CORS 头，基本只是尽力而为）
 *
 * ★ GitHub raw 订阅源（raw.githubusercontent.com）在国内常被 RST/502：
 *   原地址两条通道都失败时，自动尝试国内镜像（ghproxy / gitmirror / jsDelivr）重试，
 *   避免用户必须手动把订阅源改成镜像地址。
 */
export async function fetchSubscription(url, timeoutMs = 20000) {
  const errs = [];

  const native = await fetchSubscriptionNative(url, timeoutMs).catch((e) => {
    errs.push(`原生通道：${e?.message || e}`);
    return null;
  });
  if (native) return normalizeSubscriptionResult(native);

  // 候选地址：原始订阅 + GitHub 镜像（非 GitHub raw 时镜像列表为空）
  const candidates = [url, ...githubRawMirrors(url)];

  for (const cand of candidates) {
    try {
      return await fetchSubscriptionViaTunnel(cand, timeoutMs);
    } catch (e) {
      errs.push(`本地隧道(${cand})：${e?.message || e}`);
    }
    const direct = await fetchSubscriptionDirect(cand, timeoutMs);
    if (direct) return direct;
    errs.push(`浏览器直连(${cand})失败`);
  }

  throw new Error(errs.join(" ｜ ") || "订阅抓取失败");
}

/** 把某订阅源本次的有效 IP 合并进代理池：新增 / 更新状态，并移除该源上次导入但本次已失效的 */
function mergeSubscriptionProxies(subId, entries) {
  const keep = new Set(entries.map((e) => e.url));
  // 该订阅上次导入、本次订阅里已没有的 IP → 移除（IP 池会随订阅轮换）
  proxyList.value = proxyList.value.filter((p) => p.source !== subId || keep.has(p.url));
  const now = Date.now();
  for (const e of entries) {
    const exist = proxyList.value.find((p) => p.url === e.url);
    if (exist) {
      exist.alive = e.alive;
      exist.latency = e.latency;
      exist.error = e.error || null;
      exist.lastTestAt = now;
      if (!exist.source) exist.source = subId;
    } else {
      proxyList.value.push({
        url: e.url,
        type: e.type,
        alive: e.alive,
        latency: e.latency,
        error: e.error || null,
        lastTestAt: now,
        addedAt: now,
        source: subId,
      });
    }
  }
}

/**
 * 订阅同步：抓取 → 逐个验证 → 只保留有效 IP。
 * @returns {Promise<{kept:number,total:number,unsupported:number}>}
 */
export async function syncSubscription(sub) {
  const item = proxySubscriptions.value.find((s) => s.id === sub.id) || sub;
  try {
    // 健康检查有 30s 缓存：命中「未运行」的旧缓存时强制复检一次，
    // APK 会在这一步重新拉起内置隧道进程，避免冷启动后的订阅更新被误判为隧道不可用
    if (!(await isTunnelAlive()) && !(await isTunnelAlive(true))) {
      throw new Error("本地隧道服务未运行，无法验证订阅 IP（APK 已尝试自动拉起，可重启应用再试）");
    }
    const { proxies, total, unsupported, userInfo } = await fetchSubscription(item.url);
    const candidates = proxies.slice(0, SUB_MAX_VERIFY);
    const results = await verifyProxiesViaTunnel(
      candidates.map((p) => p.url),
      8000
    );
    const byUrl = new Map(results.map((r) => [r.proxy, r]));
    // 只保留验证通过的
    const entries = candidates
      .map((p) => {
        const r = byUrl.get(p.url);
        return {
          url: p.url,
          type: p.type,
          alive: !!(r && r.ok),
          latency: r?.latency || 0,
          error: r?.error || null,
        };
      })
      .filter((e) => e.alive);

    mergeSubscriptionProxies(item.id, entries);
    item.lastSyncAt = Date.now();
    item.lastCount = entries.length;
    item.lastTotal = total;
    item.lastUnsupported = unsupported || 0;
    item.userInfo = userInfo || "";
    item.lastError = "";
    resetAssignments();
    return { kept: entries.length, total, unsupported: unsupported || 0 };
  } catch (e) {
    item.lastError = e?.message || "订阅更新失败";
    throw e;
  }
}

/** 新增订阅源（去重） */
export function addSubscription(url) {
  const u = String(url || "").trim();
  if (!/^https?:\/\//i.test(u)) return null;
  if (proxySubscriptions.value.some((s) => s.url === u)) return null;
  const sub = {
    id: `sub_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    url: u,
    enabled: true,
    lastSyncAt: 0,
    lastCount: 0,
    lastTotal: 0,
    lastUnsupported: 0,
    lastError: "",
    userInfo: "",
  };
  proxySubscriptions.value.push(sub);
  return sub;
}

/** 删除订阅源，并移除由它导入的代理 */
export function removeSubscription(id) {
  proxySubscriptions.value = proxySubscriptions.value.filter((s) => s.id !== id);
  proxyList.value = proxyList.value.filter((p) => p.source !== id);
  resetAssignments();
}

// ────────────────────────── 订阅自动更新调度 ──────────────────────────

let _subTimer = 0;
let _subRunning = false;

/** 到期未更新的订阅源（按间隔判定） */
function dueSubscriptions() {
  const intervalMs = Math.max(5, Number(proxySubIntervalMin.value) || 60) * 60000;
  const now = Date.now();
  return proxySubscriptions.value.filter(
    (s) => s.enabled !== false && (!s.lastSyncAt || now - s.lastSyncAt >= intervalMs)
  );
}

async function runDueSubscriptions() {
  if (_subRunning) return;
  // ★ 代理功能未启用时不做任何后台订阅拉取：
  //   默认关闭代理仍会自动请求订阅/隧道（502、RST），造成无谓网络噪音。
  //   用户主动点「立即更新」走 syncAllSubs，不受此限制。
  if (!proxyEnabled.value) return;
  if (!proxySubAutoEnabled.value) return;
  const due = dueSubscriptions();
  if (!due.length) return;
  _subRunning = true;
  try {
    for (const sub of due) {
      try {
        await syncSubscription(sub);
      } catch (e) {
        // 失败原因已写入 sub.lastError，不打断其它订阅源
      }
    }
  } finally {
    _subRunning = false;
  }
}

/** 启动订阅自动更新（每分钟巡检一次，按订阅间隔决定是否真的抓取） */
export function startSubscriptionAutoUpdate() {
  if (_subTimer) return;
  _subTimer = setInterval(runDueSubscriptions, 60000);
  // 应用启动：已过期的订阅立即补一次
  runDueSubscriptions();
}

export function stopSubscriptionAutoUpdate() {
  if (_subTimer) clearInterval(_subTimer);
  _subTimer = 0;
}

// ────────────────────────── 代理池定时巡检 ──────────────────────────
//
// 代理 IP 会随时间失效（被回收 / 被游戏服风控），而 list 里的 alive 只在手动点
// 「全测试」或订阅更新时才会刷新。这里做后台巡检：按间隔把所有 IP 重测一遍，
// 恢复已被救活的 IP，并把连续失败的 IP 自动移出池子，避免批量跑的时候
// 一个个去试已死的 IP。

/** 每次交给隧道服务验证的数量，避免一次性塞几千个拖慢本地服务 */
const HEALTH_BATCH = 50;

/** 巡检状态（会话级，供 UI 展示） */
export const proxyHealthStatus = ref({
  running: false,
  lastAt: 0,
  checked: 0,
  alive: 0,
  removed: 0,
  error: "",
});

let _healthTimer = 0;
let _healthRunning = false;

/**
 * 对池中全部代理做一次连通性巡检。
 * - 通过：恢复存活状态、刷新延迟、清除连续失败计数
 * - 失败：标记失效并累计 failStreak，达到阈值（且当前没有 WS 正在用它）则移出池子
 * @param {boolean} [force=false] 忽略自动巡检开关，强制跑（手动触发用）
 * @returns {Promise<{checked:number,alive:number,removed:number}|null>}
 */
export async function runHealthCheck(force = false) {
  if (_healthRunning) return null;
  const all = proxyList.value.filter((p) => p && p.url);
  if (all.length === 0) return null;
  if (!(await isTunnelAlive())) {
    proxyHealthStatus.value.error = "本地隧道服务未运行";
    return null;
  }

  _healthRunning = true;
  proxyHealthStatus.value.running = true;
  proxyHealthStatus.value.error = "";

  const autoRemove = proxyHealthAutoRemove.value !== false;
  const removeAfter = Math.max(1, Number(proxyHealthRemoveAfter.value) || 2);
  const toRemove = [];
  let checked = 0;
  let alive = 0;

  try {
    for (let i = 0; i < all.length; i += HEALTH_BATCH) {
      const batch = all.slice(i, i + HEALTH_BATCH);
      let results = [];
      try {
        results = await verifyProxiesViaTunnel(
          batch.map((p) => p.url),
          8000
        );
      } catch (e) {
        proxyHealthStatus.value.error = e?.message || "巡检失败";
        break;
      }
      const byUrl = new Map(results.map((r) => [r.proxy, r]));
      const now = Date.now();
      for (const p of batch) {
        const r = byUrl.get(p.url);
        if (!r) continue;
        checked++;
        p.lastTestAt = now;
        if (r.ok) {
          p.alive = true;
          p.latency = r.latency || 0;
          p.error = null;
          p.failStreak = 0;
          alive++;
        } else {
          p.alive = false;
          p.latency = 0;
          p.error = r.error || "连通性测试失败";
          p.failStreak = (p.failStreak || 0) + 1;
          p.lastFailAt = now;
          // 正在承载 WS 连接的 IP 先不删，等连接释放后由下一轮剔除
          const inUse = (activeCount.get(p.url) || 0) > 0;
          if (autoRemove && p.failStreak >= removeAfter && !inUse) toRemove.push(p.url);
        }
      }
    }

    if (toRemove.length) {
      const set = new Set(toRemove);
      proxyList.value = proxyList.value.filter((p) => !set.has(p.url));
      // 这些 IP 已不在池中，清理会话级计数
      for (const url of set) {
        activeCount.delete(url);
        failCount.delete(url);
      }
    }
    proxyHealthStatus.value.checked = checked;
    proxyHealthStatus.value.alive = alive;
    proxyHealthStatus.value.removed = toRemove.length;
    proxyHealthStatus.value.lastAt = Date.now();
    return { checked, alive, removed: toRemove.length };
  } finally {
    _healthRunning = false;
    proxyHealthStatus.value.running = false;
  }
}

/** 距上次巡检是否已超过设定间隔 */
function dueForHealthCheck() {
  const intervalMs = Math.max(1, Number(proxyHealthIntervalMin.value) || 5) * 60000;
  return Date.now() - (proxyHealthStatus.value.lastAt || 0) >= intervalMs;
}

async function runDueHealthCheck() {
  if (proxyHealthEnabled.value === false) return;
  // ★ 代理功能未启用时不后台巡检 IP（避免无谓的隧道测活请求）
  if (!proxyEnabled.value) return;
  if (!proxyList.value.length) return;
  if (!dueForHealthCheck()) return;
  await runHealthCheck();
}

/** 启动代理池自动巡检（每分钟判定一次是否到点；面板重复挂载无害） */
export function startProxyHealthCheck() {
  if (_healthTimer) return;
  _healthTimer = setInterval(runDueHealthCheck, 60000);
  runDueHealthCheck();
}

export function stopProxyHealthCheck() {
  if (_healthTimer) clearInterval(_healthTimer);
  _healthTimer = 0;
}

// ────────────────────────── 分配 / 释放 ──────────────────────────

/**
 * 为 tokenId 分配一个代理（按活跃连接数 + 延迟择优）。
 * 返回代理条目；无可用代理时返回 null（调用方回退直连）。
 */
export function assignProxyFor(tokenId) {
  const existing = assignedMap.get(tokenId);
  if (existing) {
    // 已分配到某个出口：仍存活就复用（保持连接稳定）；若该出口已被巡检剔除/标记失效，
    // 丢弃旧分配、重新按「延迟最低」择优，避免一直粘在已经不可用 / 变慢的旧出口上。
    const stillAlive = proxyList.value.some((p) => p.url === existing.url && p.alive);
    if (stillAlive) return existing;
    activeCount.set(existing.url, Math.max(0, (activeCount.get(existing.url) || 0) - 1));
    assignedMap.delete(tokenId);
  }
  const max = Math.max(1, Number(proxyMaxConnPerIp.value) || 3);
  let candidates = aliveProxies().filter((p) => (activeCount.get(p.url) || 0) < max);
  // 400340 换 IP：避开该账号上次触发限流的代理（全被避开/池子太小时退回原候选）
  const avoid = avoidProxyMap.get(tokenId);
  if (avoid && avoid.size) {
    const filtered = candidates.filter((p) => !avoid.has(p.url));
    if (filtered.length) candidates = filtered;
  }
  // 延迟上限：剔除到游戏服明显偏慢的出口 IP（0 = 不限）；latency 为 0 表示尚未测速，保留
  const maxLatency = Number(proxyMaxLatencyMs.value) || 0;
  if (maxLatency > 0) {
    const kept = candidates.filter((p) => !p.latency || p.latency <= maxLatency);
    if (kept.length) candidates = kept;
  }
  if (candidates.length === 0) return null;
  // 优先选延迟最低的（延迟才是到游戏服的真实速度，直接决定每帧往返快慢），
  // 其次活跃连接最少的——避免慢 IP 拖累整体，同时不把单点最快 IP 压爆。
  candidates.sort((a, b) => {
    const la = a.latency || 9999;
    const lb = b.latency || 9999;
    if (la !== lb) return la - lb;
    return (activeCount.get(a.url) || 0) - (activeCount.get(b.url) || 0);
  });
  const chosen = candidates[0];
  assignedMap.set(tokenId, chosen);
  activeCount.set(chosen.url, (activeCount.get(chosen.url) || 0) + 1);
  return chosen;
}

/** tokenId 断开后归还配额 */
export function releaseProxyFor(tokenId) {
  const p = assignedMap.get(tokenId);
  if (!p) return;
  assignedMap.delete(tokenId);
  activeCount.set(p.url, Math.max(0, (activeCount.get(p.url) || 0) - 1));
}

/** 重新测试/编辑后清理映射，让下次建连重新分配 */
export function resetAssignments() {
  assignedMap.clear();
  activeCount.clear();
  failCount.clear();
  routeOverrides.clear();
  avoidProxyMap.clear();
  routeSwitchPending.clear();
  tunnelFailReasonCache.clear();
  immediateSwitchPending.clear();
}

// ────────────────────────── 建连失败上报（坏代理自动淘汰）──────────────────────────

/**
 * 上报一次「经该代理建连失败」：归还配额、清除本次分配、累计失败次数。
 * 达到阈值后把该代理标记为不可用，后续不再分配给任何账号。
 *
 * IP 级故障（代理连不上 / 游戏服拒绝该出口 IP）与账号无关，换账号重试没意义，
 * 因此这类原因直接把代理拉黑，避免每个账号都为同一个坏 IP 付出一次超时等待。
 *
 * ★ 上游 5xx 区分对待：
 *   - 502/503/504 多为网关/上游瞬时抖动，代理已把请求送达，偶发不计失败，
 *     避免服务器一次抖动把整池代理逐个拉黑；
 *   - 500 往往是「出口 IP 被游戏服/WAF 拒绝」（本项目实测：境外 SOCKS5 出口反复 500，
 *     直连/国内出口正常），属于出口级问题，必须计入失败并累计到阈值后淘汰，
 *     否则同一坏出口会被反复选中、陷入「选中→500→再选中」死循环。
 *
 * @param {string} tokenId
 * @param {string} [reason] 隧道服务回传的失败原因（可为空）
 * @returns {{url:string, fails:number, disabled:boolean}|null}
 */
export function reportProxyFailure(tokenId, reason) {
  const p = assignedMap.get(tokenId);
  if (!p) return null;
  assignedMap.delete(tokenId);
  activeCount.set(p.url, Math.max(0, (activeCount.get(p.url) || 0) - 1));
  // 仅网关瞬时抖动（502/503/504）豁免；500 计数累计（出口被拒属代理问题）
  if (reason && /HTTP\s*5(02|03|04)\b/.test(reason)) {
    return { url: p.url, fails: failCount.get(p.url) || 0, disabled: false };
  }
  // ★ 对「建连阶段」的硬失败即时拉黑（IP 不可达 / 被拒绝 / DNS 失败 / 代理连不上游 /
  //   上游 WS 握手超时）。这些失败意味着代理根本没法在合理时间内把连接送到游戏服，
  //   属于真死代理，继续留着只会在批量里反复试、刷一堆「连接超时」；即时拉黑后，
  //   后台巡检（默认每 5 分钟）会重新探活，误杀的代理会被自动复活，不会永久流失。
  //   仅「上游握手返回非 5xx 的 HTTP 状态码（如账号被封 403/429）」仍按非致命累计，
  //   避免把账号/令牌问题算到代理头上；上游 5xx 已在函数开头提前豁免。
  const fatalReason = !!reason && /拒绝|refused|no such host|enotfound|eai_again|ENETUNREACH|上游连接失败|上游\s*WS\s*握手超时/i.test(reason);
  const fails = (failCount.get(p.url) || 0) + 1;
  failCount.set(p.url, fails);
  const disabled = fatalReason || fails >= PROXY_FAIL_THRESHOLD;
  const entry = proxyList.value.find((x) => x.url === p.url);
  if (entry) {
    entry.lastTestAt = Date.now();
    if (reason) entry.error = reason;
    if (disabled) entry.alive = false;
  }
  return { url: p.url, fails, disabled };
}

/** 建连成功：清除该代理的失败累计 */
export function markProxySuccess(tokenId) {
  const p = assignedMap.get(tokenId);
  if (!p) return;
  failCount.delete(p.url);
}

const TUNNEL_FAIL_REASON_TTL_MS = 120000;

/**
 * 取本地缓存的最近一次隧道失败原因（不发起网络请求）。
 * Node 版隧道的 /api/tunnel-error 读后即删，因此读到的原因必须在这里留一份，
 * 供 onDisconnect 与批量页先后判定「上游 WS 握手超时」时复用。
 */
export function lastTunnelErrorReason(tokenId) {
  const item = tunnelFailReasonCache.get(tokenId);
  if (!item) return null;
  if (Date.now() - item.at > TUNNEL_FAIL_REASON_TTL_MS) {
    tunnelFailReasonCache.delete(tokenId);
    return null;
  }
  return item.reason || null;
}

/** 查询隧道服务记录的本次建连失败原因（无记录返回 null） */
export async function fetchTunnelError(tokenId) {
  let timer;
  try {
    const ctrl = new AbortController();
    timer = setTimeout(() => ctrl.abort(), 700);
    const res = await fetch(
      `${TUNNEL_BASE}/api/tunnel-error?tk=${encodeURIComponent(tokenId)}`,
      { signal: ctrl.signal },
    );
    if (!res.ok) return null;
    const d = await res.json();
    if (!d || !d.found) return null;
    const reason = d.reason || "上游连接失败";
    tunnelFailReasonCache.set(tokenId, { reason, at: Date.now() });
    return reason;
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 异步补齐失败原因到代理列表（仅用于展示/排查）。
 * 走后台队列执行，绝不阻塞换代理重试路径。
 * @param {string} tokenId
 * @param {string} proxyUrl 失败时使用的代理（避免依赖可能已被清空的分配关系）
 */
export function attachFailureReason(tokenId, proxyUrl) {
  if (!tokenId || !proxyUrl) return;
  fetchTunnelError(tokenId)
    .then((reason) => {
      if (!reason) return;
      const entry = proxyList.value.find((x) => x.url === proxyUrl);
      if (entry) entry.error = reason;
    })
    .catch(() => {});
}

// ─────────────────── 上游 WS 握手超时：立即弃用当前出口 IP ───────────────────

/**
 * 隧道侧报「上游 WS 握手超时」时立即换下一个 IP，不在坏出口上继续重试：
 * - 把旧 IP 加入该账号的 avoid 集合，下次分配必定换 IP
 * - 上报致命失败 → 释放配额、把该代理标记为不可用（后台巡检可自动复活）
 * - 打「立即换 IP」标记，供批量页 ensureConnection 跳过刷新 Token / 阶梯退避
 *
 * @param {string} tokenId
 * @param {string} reason 隧道服务回传的失败原因
 * @returns {{from:string, disabled:boolean, remaining:number}|null} null 表示当前无代理分配，无需切换
 */
export function forceSwitchProxyFor(tokenId, reason) {
  const cur = assignedMap.get(tokenId);
  if (!cur) return null;
  let avoid = avoidProxyMap.get(tokenId);
  if (!avoid) {
    avoid = new Set();
    avoidProxyMap.set(tokenId, avoid);
  }
  avoid.add(cur.url);
  const r = reportProxyFailure(tokenId, reason);
  // 旧 IP 已被 reportProxyFailure 置为不可用，这里算的是「还能换到几个出口」
  const remaining = aliveProxies().filter((p) => !avoid.has(p.url)).length;
  // 没有下一个 IP 可换时不打「立即重连」标记：此时应让账号按原重试上限结束，
  // 而不是再重建一次（那只会回退直连，等于换个方式继续重试）
  if (remaining > 0) {
    immediateSwitchPending.set(tokenId, {
      reason: reason || "上游 WS 握手超时",
      at: Date.now(),
    });
  }
  return { from: cur.url, disabled: !!r?.disabled, remaining };
}

/** 取走「立即换 IP」标记（10 秒内有效，过期作废，避免残留影响后续普通失败处理） */
export function consumeImmediateSwitchPending(tokenId) {
  const item = immediateSwitchPending.get(tokenId);
  if (!item) return null;
  immediateSwitchPending.delete(tokenId);
  if (Date.now() - item.at > 10000) return null;
  return item.reason || "上游 WS 握手超时";
}

// ────────────────────────── 建连包装 ──────────────────────────

// ────────────────────────── 400340 链路切换（直连 ⇄ 代理共用）──────────────────────────

/**
 * 该账号当前是否已分配到代理（即连接是否经代理隧道建立）
 * 注意：代理是在「建连时」分配的，开启代理池之前建立的连接仍是直连，需要重连才会生效。
 * @param {string} tokenId
 * @returns {boolean}
 */
export function isProxied(tokenId) {
  if (!tokenId) return false;
  return proxyEnabled.value === true && assignedMap.has(tokenId);
}

/**
 * 检测到 400340（服务器限流/内部错误）时调用，为该账号切换链路（下次建连生效，
 * 任务重试都会先关旧连接再重连，届时自动套用新链路）：
 * - 直连中的账号 → 标记为「走代理」（直连优先模式下生效，会话内保持）
 * - 已走代理的账号 → 释放当前分配并避开该出口 IP，下次分配换一个代理
 *
 * @param {string} tokenId
 * @returns {{mode:"to-proxy"|"switch-proxy", proxy?:string}|null} null 表示未切换（代理池未启用/无可用代理）
 */
export function switchRouteFor400340(tokenId) {
  if (!tokenId) return null;
  if (!proxyEnabled.value) return null;
  if (aliveProxies().length === 0) return null;
  const cur = assignedMap.get(tokenId);
  if (cur) {
    // 已走代理：换一个 IP（避开当前出口）
    let avoid = avoidProxyMap.get(tokenId);
    if (!avoid) {
      avoid = new Set();
      avoidProxyMap.set(tokenId, avoid);
    }
    avoid.add(cur.url);
    releaseProxyFor(tokenId);
    return { mode: "switch-proxy", proxy: cur.url };
  }
  // 直连中：切换为经代理（直连优先模式下，未标记的账号始终直连）
  routeOverrides.set(tokenId, "proxy");
  return { mode: "to-proxy" };
}

// ─────────── 400340 统一入口 / 状态查询（v2.59 兼容层，按 2.58.2 语义补齐）───────────
// tokenStore / BatchDailyTasks 依赖以下导出；2.58.2 行为：无节流，
// 每次 400340 都立即切换路由并打「待重建连接」标记，由建连时强制重建换 IP。

/** tokenId → 待重建连接标记（400340 切换路由后，由 ensureConnection 取走并强制重建） */
const routeSwitchPending = new Set();

/**
 * 400340 统一处理入口：切换代理路由（直连→代理 / 代理→避开旧 IP）+ 打「待重建连接」标记。
 * @returns 切换结果对象；null 表示未切换（代理池未启用 / 无可用代理）
 */
export function handle400340ForToken(tokenId) {
  if (!tokenId || !proxyEnabled.value) return null;
  const switched = switchRouteFor400340(tokenId);
  if (!switched) return null;
  routeSwitchPending.add(tokenId);
  return switched;
}

/** 取走「待重建连接」标记（ensureConnection 建连时调用，取走即消费） */
export function consumeRouteSwitchPending(tokenId) {
  if (!routeSwitchPending.has(tokenId)) return false;
  routeSwitchPending.delete(tokenId);
  return true;
}

/** 取该账号当前实际分配到的代理 */
export function getAssignedProxyFor(tokenId) {
  return assignedMap.get(tokenId) || null;
}

/** 取该账号已被限流（400340）、需要避开的出口 IP 列表 */
export function getAvoidedProxies(tokenId) {
  const set = avoidProxyMap.get(tokenId);
  return set ? [...set] : [];
}

/** 该账号是否已被标记为「必须走代理」 */
export function isProxyRouteForced(tokenId) {
  return routeOverrides.get(tokenId) === "proxy";
}

/**
 * 建连包装：代理池启用且隧道可用时，把游戏 wss 地址替换为本地隧道地址并分配代理。
 * 直连优先模式下，未被 400340 切换到代理的账号一律直连（null），实现直连与代理共用。
 * @param {string} tokenId
 * @param {string} wsUrl 原始游戏 WS 地址
 * @returns {Promise<{tunnelUrl:string, proxyUrl:string}|null>} null 表示按原地址直连
 */
export async function wrapWithProxyTunnel(tokenId, wsUrl) {
  if (!proxyEnabled.value) return null;
  if (!wsUrl || !/^wss?:/i.test(wsUrl)) return null;
  // 直连优先：未被 400340 切换到代理的账号一律直连
  if (proxyDirectFirst.value && routeOverrides.get(tokenId) !== "proxy") {
    proxyStats.value.direct++;
    return null;
  }
  if (!(await isTunnelAlive())) {
    proxyStats.value.direct++;
    return null;
  }
  const proxy = assignProxyFor(tokenId);
  if (!proxy) {
    proxyStats.value.direct++;
    return null;
  }
  proxyStats.value.proxied++;
  const tunnelUrl =
    `${TUNNEL_BASE.replace("http", "ws")}/tunnel` +
    `?target=${encodeURIComponent(wsUrl)}` +
    `&proxy=${encodeURIComponent(proxy.url)}` +
    `&tk=${encodeURIComponent(tokenId)}`;
  return { tunnelUrl, proxyUrl: proxy.url };
}
