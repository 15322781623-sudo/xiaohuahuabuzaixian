#!/usr/bin/env node

/**
 * XYZW 本地代理隧道服务
 *
 * 作用：浏览器/Tauri WebView 的 WebSocket 无法指定代理，
 * 本服务在本地 (默认 127.0.0.1:1810) 提供一个"透明 WS 隧道"：
 *
 *   前端 ws://127.0.0.1:1810/tunnel?target=<wss目标>&proxy=<代理URL>
 *     └─> 本服务按 proxy 建立上游连接（HTTP CONNECT / SOCKS5）
 *          └─> TLS 连到游戏 wss 目标 ── WebSocket 帧字节级透传
 *
 * 原理：完成 HTTP Upgrade 握手后，本地 socket 与上游 TLS socket
 * 互为纯字节管道。上游服务器发出的 WS 帧（server→client 方向，未掩码）
 * 原样透传给浏览器即合法；浏览器发出的掩码帧原样透传给上游，上游可正常解掩码。
 * 因此无需解析/重封 WS 帧，协议零损耗。
 *
 * 附带 REST：
 *   GET  /health                健康检查
 *   POST /api/verify            通过指定代理对游戏域名发 HTTPS 请求，验证代理可用性
 *                               body: { proxies: ["http://ip:port", "socks5://user:pass@ip:port"], timeoutMs }
 *
 * 支持代理格式：
 *   http://[user:pass@]host:port
 *   socks5://[user:pass@]host:port
 *
 * 启动：node scripts/proxy-tunnel.cjs  （dev 时由 start-proxy-tunnel.cjs 自动拉起）
 */

const http = require('http');
const https = require('https');
const net = require('net');
const tls = require('tls');
const crypto = require('crypto');

// 代理内核（sing-box）管理器：把 ss/vmess/vless/trojan 等转成本地 SOCKS5
const proxyCore = require('./proxy-core.cjs');

const PORT = Number(process.env.PROXY_TUNNEL_PORT || 1810);
const HOST = '127.0.0.1';
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
// 验证代理时探测的目标（游戏登录域名，仅验证连通性）
const VERIFY_TARGET_HOST = 'xxz-xyzw.hortorgames.com';
const VERIFY_TARGET_PATH = '/login/manifest';
const DEFAULT_VERIFY_TIMEOUT = 8000;
// 隧道空闲超时（游戏有心跳，正常不会触发）
const TUNNEL_IDLE_TIMEOUT = 5 * 60 * 1000;

// ────────────────────────── URL 解析 ──────────────────────────

function parseProxyUrl(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let s = raw.trim();
  if (!s) return null;
  // 无协议前缀时默认 http
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'http://' + s;
  try {
    const u = new URL(s);
    const type = u.protocol.replace(':', '').toLowerCase();
    // 内核协议（ss/vmess/...）：仅记录类型，使用时代由 sing-box 转换
    if (proxyCore.isCoreScheme(type)) {
      return { type, host: undefined, port: 0, auth: null, raw: s };
    }
    if (type !== 'http' && type !== 'socks5' && type !== 'socks') return null;
    const host = u.hostname;
    const port = Number(u.port || (type === 'http' ? 80 : 1080));
    if (!host || !port) return null;
    const auth =
      u.username || u.password
        ? { user: decodeURIComponent(u.username || ''), pass: decodeURIComponent(u.password || '') }
        : null;
    return { type: type === 'socks' ? 'socks5' : type, host, port, auth, raw: s };
  } catch (e) {
    return null;
  }
}

// 把任意代理 URL 解析成本隧道能直连的代理对象：
//   - 空 → 直连（null）
//   - http/socks5 → 原样
//   - ss/vmess/... → 经 sing-box 转成的本地 socks5
async function resolveProxy(raw) {
  if (!raw || !String(raw).trim()) return null;
  const p = parseProxyUrl(raw);
  if (!p) return null;
  if (proxyCore.isCoreScheme(p.type)) {
    const local = await proxyCore.resolveCoreProxy(raw);
    return parseProxyUrl(local); // socks5://127.0.0.1:port → {type:'socks5', host:'127.0.0.1', port}
  }
  return p;
}

function parseTargetUrl(raw) {
  try {
    const u = new URL(raw);
    const secure = u.protocol === 'wss:' || u.protocol === 'https:';
    const port = Number(u.port || (secure ? 443 : 80));
    if (!u.hostname || !port) return null;
    // ★ 必须保留 path+search：游戏 WS 的 token 就在 query 里（/agent?p=...&e=x&lang=chinese）
    return { host: u.hostname, port, secure, path: (u.pathname || '/') + (u.search || '') };
  } catch (e) {
    return null;
  }
}

// ────────────────────────── 上游连接 ──────────────────────────

/** 经 HTTP 代理 CONNECT 到 host:port，回调原始 socket */
function connectViaHttpProxy(proxy, host, port, timeoutMs, cb) {
  const req = http.request({
    host: proxy.host,
    port: proxy.port,
    method: 'CONNECT',
    path: `${host}:${port}`,
    headers: {
      Host: `${host}:${port}`,
      'Proxy-Connection': 'keep-alive',
      ...(proxy.auth
        ? { 'Proxy-Authorization': 'Basic ' + Buffer.from(proxy.auth.user + ':' + proxy.auth.pass).toString('base64') }
        : {}),
    },
    timeout: timeoutMs,
  });

  let settled = false;
  const done = (err, socket) => {
    if (settled) return;
    settled = true;
    cb(err, socket);
  };

  req.on('connect', (res, socket) => {
    if (res.statusCode !== 200) {
      socket.destroy();
      return done(new Error(`CONNECT 失败: HTTP ${res.statusCode}`));
    }
    done(null, socket);
  });
  req.on('timeout', () => {
    req.destroy(new Error('CONNECT 超时'));
  });
  req.on('error', (err) => done(err));
  req.end();
}

/** 经 SOCKS5 代理连到 host:port，回调原始 socket
 *  ★ 握手回复可能分片到达，必须按「累积缓冲 + 完整帧长度」解析，
 *    否则未读完的 BND.ADDR 字节会残留进 TLS 流 → TLS 握手/数据错乱。
 */
function connectViaSocks5(proxy, host, port, timeoutMs, cb) {
  const socket = net.connect({ host: proxy.host, port: proxy.port });
  let stage = 'greeting';
  let settled = false;
  let buf = Buffer.alloc(0);

  const done = (err, s) => {
    if (settled) return;
    settled = true;
    socket.setTimeout(0);
    socket.removeListener('data', onData);
    cb(err, s);
  };

  socket.setTimeout(timeoutMs, () => done(new Error('SOCKS5 握手超时')));
  socket.on('error', (err) => done(err));
  socket.on('close', () => done(new Error('SOCKS5 连接被关闭')));

  socket.on('connect', () => {
    // 方法协商：支持 0x00 无认证 / 0x02 用户名密码
    socket.write(Buffer.from(proxy.auth ? [0x05, 0x02, 0x00, 0x02] : [0x05, 0x01, 0x00]));
  });

  socket.on('data', onData);

  function onData(chunk) {
    buf = Buffer.concat([buf, chunk]);

    // 每个阶段都可能一次收不完，循环消费直到「需要更多数据」
    for (;;) {
      if (stage === 'greeting') {
        if (buf.length < 2) return;
        if (buf[0] !== 0x05) return done(new Error('SOCKS5 协议错误'));
        const method = buf[1];
        buf = buf.slice(2);
        if (method === 0x00) {
          stage = 'request';
          sendRequest();
        } else if (method === 0x02 && proxy.auth) {
          stage = 'auth';
          const ub = Buffer.from(proxy.auth.user, 'utf8');
          const pb = Buffer.from(proxy.auth.pass, 'utf8');
          socket.write(
            Buffer.concat([Buffer.from([0x01, ub.length]), ub, Buffer.from([pb.length]), pb])
          );
        } else {
          return done(new Error('SOCKS5 认证方式不受支持 (method=' + method + ')'));
        }
        continue;
      }

      if (stage === 'auth') {
        if (buf.length < 2) return;
        if (buf[1] !== 0x00) return done(new Error('SOCKS5 认证失败'));
        buf = buf.slice(2);
        stage = 'request';
        sendRequest();
        continue;
      }

      if (stage === 'request') {
        // VER(1) REP(1) RSV(1) ATYP(1) BND.ADDR(变长) BND.PORT(2)
        if (buf.length < 4) return;
        if (buf[0] !== 0x05) return done(new Error('SOCKS5 回复协议错误'));
        const rep = buf[1];
        if (rep !== 0x00) return done(new Error('SOCKS5 CONNECT 失败 (rep=' + rep + ')'));
        const atyp = buf[3];
        let addrLen = 0;
        if (atyp === 0x01) addrLen = 4;
        else if (atyp === 0x04) addrLen = 16;
        else if (atyp === 0x03) {
          if (buf.length < 5) return;
          addrLen = 1 + buf[4];
        } else return done(new Error('SOCKS5 ATYP 不支持: ' + atyp));
        const total = 4 + addrLen + 2;
        if (buf.length < total) return; // 还需等待剩余字节
        buf = buf.slice(total); // 握手字节消费干净，绝不残留进 TLS 流
        return done(null, socket);
      }

      return;
    }
  }

  function sendRequest() {
    const hb = Buffer.from(host, 'utf8');
    const head = Buffer.from([0x05, 0x01, 0x00, 0x03, hb.length]);
    socket.write(Buffer.concat([head, hb, Buffer.from([(port >> 8) & 0xff, port & 0xff])]));
  }
}

/** 按代理类型建立到 host:port 的上游 TCP，回调 (err, rawSocket) */
function connectUpstream(proxy, host, port, timeoutMs, cb) {
  if (!proxy) {
    // 无代理直连
    const socket = net.connect({ host, port });
    socket.setTimeout(timeoutMs, () => socket.destroy(new Error('直连超时')));
    socket.once('connect', () => {
      socket.setTimeout(0);
      cb(null, socket);
    });
    socket.once('error', (err) => cb(err));
    return;
  }
  if (proxy.type === 'http') return connectViaHttpProxy(proxy, host, port, timeoutMs, cb);
  if (proxy.type === 'socks5') return connectViaSocks5(proxy, host, port, timeoutMs, cb);
  return cb(new Error('不支持的代理类型: ' + proxy.type));
}

/** 建立到目标的 TLS 连接（可经代理），回调 (err, tlsSocket, rawSocket) */
function connectTls(proxy, host, port, timeoutMs, cb) {
  connectUpstream(proxy, host, port, timeoutMs, (err, rawSocket) => {
    if (err) return cb(err);
    // ✅ 默认校验游戏服务器 TLS 证书：rejectUnauthorized: false 会让恶意代理节点
    //    （公共免费代理/被入侵节点/恶意机场）得以 MITM——假冒游戏服务器完成握手，
    //    直接拿走 WS 握手 URL 里的登录 token（与 BIN 等价）和全部会话明文。
    //    仅当目标环境确有自签证书需求时，可用环境变量 PROXY_TUNNEL_INSECURE=1 显式降级
    const tlsSocket = tls.connect(
      { socket: rawSocket, servername: host, rejectUnauthorized: process.env.PROXY_TUNNEL_INSECURE !== "1" },
      () => cb(null, tlsSocket, rawSocket)
    );
    tlsSocket.once('error', (err2) => {
      try { rawSocket.destroy(); } catch (e) {}
      cb(err2);
    });
  });
}

// ────────────────────────── 上游 WebSocket 握手 ──────────────────────────

/**
 * ★ 关键：TLS 连上 wss 目标后，必须先由本服务代为完成 WebSocket 握手（HTTP Upgrade），
 *   之后才是纯帧透传。
 *   之前的实现只做了 TLS 就透传，导致游戏服务器收到的是「BON 二进制帧」而不是
 *   Upgrade 请求 → 回 HTTP 400（约 98 字节）→ 被原样转发给浏览器 →
 *   浏览器报 `Invalid frame header`，前端日志则显示「服务器返回异常响应(98字节)」。
 *
 * @param {tls.TLSSocket} tlsSocket 已连到上游的 TLS socket
 * @param {{host:string, port:number, path:string}} target
 * @param {{protocol?:string, origin?:string, userAgent?:string, extensions?:string, timeoutMs?:number}} opts
 * @param {(err:Error|null, rest:Buffer, head?:string) => void} cb
 *        rest = 握手响应头之后已经到达的字节（上游可能把首帧和 101 一起发来），必须补发给浏览器
 */
function upstreamWsHandshake(tlsSocket, target, opts, cb) {
  const key = crypto.randomBytes(16).toString('base64');
  const lines = [
    `GET ${target.path} HTTP/1.1`,
    `Host: ${target.port === 443 ? target.host : target.host + ':' + target.port}`,
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Key: ${key}`,
    'Sec-WebSocket-Version: 13',
  ];
  if (opts.protocol) lines.push(`Sec-WebSocket-Protocol: ${opts.protocol}`);
  // ★ 必须原样转发浏览器的扩展协商头（Chrome 默认带 permessage-deflate）。
  //   否则上游可能按「客户端不支持压缩」处理、却又发出 RSV1 压缩帧，
  //   而我们给浏览器的 101 里没协商压缩 → 浏览器报 1002 unexpected reserved bits 0x40。
  if (opts.extensions) lines.push(`Sec-WebSocket-Extensions: ${opts.extensions}`);
  if (opts.origin) lines.push(`Origin: ${opts.origin}`);
  lines.push(`User-Agent: ${opts.userAgent || 'Mozilla/5.0 (proxy-tunnel)'}`);
  lines.push('', '');

  let buf = Buffer.alloc(0);
  let settled = false;
  const done = (err, rest, head) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    tlsSocket.removeListener('data', onData);
    tlsSocket.removeListener('error', onErr);
    tlsSocket.removeListener('close', onClose);
    cb(err, rest, head);
  };

  const timer = setTimeout(() => done(new Error('上游 WS 握手超时')), opts.timeoutMs || 12000);

  function onErr(e) {
    done(e);
  }
  function onClose() {
    done(new Error('上游在 WS 握手前关闭连接'));
  }

  function onData(chunk) {
    buf = Buffer.concat([buf, chunk]);
    const idx = buf.indexOf('\r\n\r\n');
    if (idx < 0) {
      if (buf.length > 64 * 1024) done(new Error('上游响应异常(头过大)'));
      return;
    }
    const head = buf.slice(0, idx).toString('latin1');
    const rest = buf.slice(idx + 4);
    const m = /^HTTP\/[\d.]+\s+(\d{3})/.exec(head);
    if (!m || Number(m[1]) !== 101) {
      return done(new Error('上游 WS 握手失败: HTTP ' + (m ? m[1] : '?')));
    }
    // 校验 Accept，确认上游真的完成了 WS 握手（而不是中间设备返回的 101）
    const expect = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
    if (!head.toLowerCase().includes(expect.toLowerCase())) {
      return done(new Error('上游 WS 握手 Accept 校验失败'));
    }
    done(null, rest, head);
  }

  tlsSocket.on('data', onData);
  tlsSocket.once('error', onErr);
  tlsSocket.once('close', onClose);
  tlsSocket.write(lines.join('\r\n'));
}

/** 从 HTTP 头文本里取某个头的值（大小写不敏感） */
function headerValue(head, name) {
  if (!head) return null;
  const re = new RegExp('^' + name + ':\\s*(.+)$', 'im');
  const m = re.exec(head);
  return m ? m[1].trim() : null;
}

// ────────────────────────── 隧道失败原因缓存（与 Go 版对齐） ──────────────────────────
// 浏览器拿不到 WS 握手失败的 HTTP 状态码（只能看到 close code 1006），
// 按 tk（= tokenId）暂存最近一次建连失败原因，供前端查询后豁免/淘汰坏代理。

const failCache = new Map(); // tk -> { reason, proxy, at }
const FAIL_CACHE_TTL = 120 * 1000;

/** 记录一次隧道建连失败（tk 为空时忽略；顺带清理过期条目） */
function recordTunnelFail(tk, proxyRaw, reason) {
  if (!tk) return;
  const now = Date.now();
  for (const [k, v] of failCache) {
    if (now - v.at > FAIL_CACHE_TTL) failCache.delete(k);
  }
  failCache.set(tk, { reason, proxy: proxyRaw, at: now });
}

/** 读取并移除该 tk 最近一次失败记录（过期返回 null） */
function getTunnelFail(tk) {
  const v = failCache.get(tk);
  if (!v) return null;
  failCache.delete(tk);
  if (Date.now() - v.at > FAIL_CACHE_TTL) return null;
  return v;
}

// ────────────────────────── 代理订阅抓取 ──────────────────────────

// 连 sing-box 内核都不支持的协议继续跳过（ss/vmess/vless/trojan/hysteria2/tuic
// 等已可由内核转换，见 proxy-core.cjs 的 _CORE_SCHEMES）
const UNSUPPORTED_SCHEMES = new Set([
  'ssr', 'snell', 'wireguard', 'juicity', 'mieru', 'anytls',
]);
const DEFAULT_SUB_UA = 'Mozilla/5.0 (xyzw-proxy-tunnel)';
const SUB_MAX_BYTES = 4 * 1024 * 1024;
const IPPORT_RE = /^[\w.-]+:\d{2,5}$/;

/** GET 一个 http/https 地址，返回 { status, headers, body } */
function httpGet(urlStr, timeoutMs, userAgent) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(urlStr);
    } catch (e) {
      return reject(new Error('订阅地址无效'));
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return reject(new Error('订阅地址无效'));
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(
      {
        hostname: u.hostname,
        port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: (u.pathname || '/') + (u.search || ''),
        method: 'GET',
        headers: { 'User-Agent': userAgent || DEFAULT_SUB_UA, Accept: '*/*' },
        timeout: timeoutMs,
      },
      (resp) => {
        const chunks = [];
        let size = 0;
        resp.on('data', (c) => {
          size += c.length;
          if (size > SUB_MAX_BYTES) {
            req.destroy();
            return;
          }
          chunks.push(c);
        });
        resp.on('end', () =>
          resolve({
            status: resp.statusCode,
            headers: resp.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          })
        );
        resp.on('error', reject);
      }
    );
    req.on('timeout', () => req.destroy(new Error('订阅请求超时')));
    req.on('error', reject);
    req.end();
  });
}

/** 依次尝试原始 / 补 padding 的 base64 与 base64url 解码 */
function decodeBase64Any(s) {
  if (!s || s.length < 8) return null;
  const pad = s + '='.repeat((4 - (s.length % 4)) % 4);
  for (const cand of [s, pad]) {
    for (const enc of ['base64', 'base64url']) {
      try {
        const t = Buffer.from(cand, enc).toString('utf8').trim();
        // 解码后必须是可打印文本，否则视为非 base64 内容
        if (t && !/[\x00-\x08\x0e-\x1f]/.test(t)) return t;
      } catch (e) {
        /* 非法 base64，继续尝试 */
      }
    }
  }
  return null;
}

/** 解码结果是否像代理列表（避免把 HTML / JSON 误当订阅） */
function looksLikeProxyList(text) {
  let n = 0;
  for (const line of String(text || '').split(/\r?\n/)) {
    const s = line.trim();
    if (!s) continue;
    if (s.includes('://') || IPPORT_RE.test(s) || s.includes('@')) return true;
    if (++n > 60) break;
  }
  return false;
}

/** 订阅响应体 → 明文（支持 base64 订阅） */
function decodeSubscribeBody(text) {
  const s = String(text || '').trim();
  if (!s) return '';
  const decoded = decodeBase64Any(s.replace(/\s+/g, ''));
  if (decoded && looksLikeProxyList(decoded)) return decoded;
  return s;
}

/** 与前端 parseProxyLine 输出一致的标准化 URL */
function normalizeProxyUrl(p) {
  const auth = p.auth
    ? `${encodeURIComponent(p.auth.user)}:${encodeURIComponent(p.auth.pass)}@`
    : '';
  return `${p.type}://${auth}${p.host}:${p.port}`;
}

/** 明文订阅 → { proxies, total, unsupported } */
function parseSubscribeText(text) {
  const proxies = [];
  const seen = new Set();
  let total = 0;
  let unsupported = 0;
  for (const line of String(text || '').split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    total++;
    const i = s.indexOf('://');
    const scheme = i > 0 ? s.slice(0, i).toLowerCase() : '';
    if (UNSUPPORTED_SCHEMES.has(scheme)) {
      unsupported++;
      continue;
    }
    // ss/vmess/vless/trojan/hysteria2/tuic：原样保留，使用时代由 sing-box 内核转换
    if (proxyCore.isCoreScheme(scheme)) {
      if (seen.has(s)) continue;
      seen.add(s);
      proxies.push({ url: s, type: scheme });
      continue;
    }
    const p = parseProxyUrl(s);
    if (!p) continue;
    const url = normalizeProxyUrl(p);
    if (seen.has(url)) continue;
    seen.add(url);
    proxies.push({ url, type: p.type });
  }
  return { proxies, total, unsupported };
}

async function fetchSubscription(subUrl, timeoutMs, userAgent) {
  const resp = await httpGet(subUrl, timeoutMs || 20000, userAgent);
  if (resp.status < 200 || resp.status >= 300) throw new Error(`订阅返回 HTTP ${resp.status}`);
  const { proxies, total, unsupported } = parseSubscribeText(decodeSubscribeBody(resp.body));
  return { proxies, total, unsupported, userInfo: resp.headers['subscription-userinfo'] || '' };
}

// ────────────────────────── HTTP 服务（REST + WS Upgrade） ──────────────────────────

const server = http.createServer((req, res) => {
  // CORS：允许助手页面跨域调用（dev 3000 / tauri 等）
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  let url;
  try {
    url = new URL(req.url, `http://${HOST}:${PORT}`);
  } catch (e) {
    res.writeHead(400);
    return res.end();
  }

  if (url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, ts: Date.now() }));
  }

  if (url.pathname === '/api/verify' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => {
      body += c;
      if (body.length > 512 * 1024) req.destroy();
    });
    req.on('end', () => {
      let proxies = [];
      let timeoutMs = DEFAULT_VERIFY_TIMEOUT;
      try {
        const parsed = JSON.parse(body || '{}');
        proxies = Array.isArray(parsed.proxies) ? parsed.proxies : [];
        timeoutMs = Math.min(Math.max(Number(parsed.timeoutMs) || DEFAULT_VERIFY_TIMEOUT, 2000), 20000);
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'invalid json' }));
      }
      // 并发验证（每批 8 个）
      const tasks = proxies.map((raw) => () => verifyProxy(raw, timeoutMs));
      runPool(tasks, 8).then((results) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ results }));
      });
    });
    return;
  }

  if (url.pathname === '/api/subscribe' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => {
      body += c;
      if (body.length > 64 * 1024) req.destroy();
    });
    req.on('end', async () => {
      let subUrl = '';
      let timeoutMs = 20000;
      let userAgent = '';
      try {
        const parsed = JSON.parse(body || '{}');
        subUrl = String(parsed.url || '').trim();
        timeoutMs = Math.min(Math.max(Number(parsed.timeoutMs) || 20000, 5000), 60000);
        userAgent = String(parsed.userAgent || '');
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'invalid json' }));
      }
      try {
        const out = await fetchSubscription(subUrl, timeoutMs, userAgent);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(out));
      } catch (e) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message || '订阅抓取失败' }));
      }
    });
    return;
  }

  if (url.pathname === '/api/tunnel-error' && req.method === 'GET') {
    const v = getTunnelFail(url.searchParams.get('tk') || '');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(v ? { found: true, reason: v.reason, proxy: v.proxy } : { found: false }));
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'not found' }));
});

// ── WS 隧道：接管 /tunnel 的 Upgrade 请求，之后纯字节透传 ──

server.on('upgrade', (req, socket) => {
  let url;
  try {
    url = new URL(req.url, `http://${HOST}:${PORT}`);
  } catch (e) {
    socket.destroy();
    return;
  }
  if (url.pathname !== '/tunnel') {
    socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
    return socket.destroy();
  }

  const key = req.headers['sec-websocket-key'];
  if (!key || (req.headers.upgrade || '').toLowerCase() !== 'websocket') {
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    return socket.destroy();
  }

  const target = parseTargetUrl(url.searchParams.get('target') || '');
  const proxyRaw = url.searchParams.get('proxy') || '';
  const tk = url.searchParams.get('tk') || '';
  const tag = crypto.randomBytes(3).toString('hex');
  const log = (...a) => console.log(`[tunnel #${tag}]`, ...a);

  if (!target || !target.secure) {
    socket.write('HTTP/1.1 400 invalid target\r\n\r\n');
    return socket.destroy();
  }

  (async () => {
    let proxy = null;
    try {
      proxy = await resolveProxy(proxyRaw);
    } catch (e) {
      socket.write('HTTP/1.1 502 ' + String(e.message || e).replace(/\r\n/g, ' ') + '\r\n\r\n');
      return socket.destroy();
    }

    log(`开始 ${proxy ? proxy.type + '://' + proxy.host + ':' + proxy.port : '直连'} -> ${target.host}:${target.port}`);

    connectTls(proxy, target.host, target.port, 8000, (err, tlsSocket, rawSocket) => {
    const bail = (msg) => {
      log('失败:', msg);
      recordTunnelFail(tk, proxyRaw, msg);
      try { tlsSocket && tlsSocket.destroy(); } catch (e) {}
      try { rawSocket && rawSocket.destroy(); } catch (e) {}
      socket.write('HTTP/1.1 502 upstream: ' + String(msg).replace(/\r\n/g, ' ') + '\r\n\r\n');
      return socket.destroy();
    };

    if (err) return bail('上游连接失败 ' + err.message);

    // ① 先由本服务与游戏服务器完成 WebSocket 握手
    upstreamWsHandshake(
      tlsSocket,
      target,
      {
        protocol: req.headers['sec-websocket-protocol'],
        origin: req.headers['origin'],
        userAgent: req.headers['user-agent'],
        extensions: req.headers['sec-websocket-extensions'],
        timeoutMs: 12000,
      },
      (hErr, rest, head) => {
        if (hErr) return bail(hErr.message);

        // ② 上游 101 到手后才应答浏览器（此时浏览器尚未收到 101，不可能有帧要转发）
        const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
        const proto = headerValue(head, 'sec-websocket-protocol');
        // ★ 上游协商出的扩展（如 permessage-deflate）必须回给浏览器，
        //   否则上游发来的压缩帧会被浏览器当作非法帧 (RSV1) 拒绝 → 1002
        const ext = headerValue(head, 'sec-websocket-extensions');
        log('上游101头:', head.split('\r\n').join(' | '));
        log('浏览器请求扩展:', req.headers['sec-websocket-extensions'] || '(无)', '| 上游协商扩展:', ext || '(无)');
        if (rest && rest.length) log('首帧前8字节:', rest.slice(0, 8).toString('hex'));
        socket.write(
          'HTTP/1.1 101 Switching Protocols\r\n' +
            'Upgrade: websocket\r\n' +
            'Connection: Upgrade\r\n' +
            `Sec-WebSocket-Accept: ${accept}\r\n` +
            (proto ? `Sec-WebSocket-Protocol: ${proto}\r\n` : '') +
            (ext ? `Sec-WebSocket-Extensions: ${ext}\r\n` : '') +
            '\r\n'
        );
        // ③ 上游若把首帧连同 101 一起发来，这里补发给浏览器，避免丢帧
        if (rest && rest.length) socket.write(rest);
        log('上游 WS 握手完成，透传开始');

        let closed = false;
        const cleanup = (reason) => {
          if (closed) return;
          closed = true;
          log('关闭:', reason);
          try { socket.destroy(); } catch (e) {}
          try { tlsSocket.destroy(); } catch (e) {}
          try { rawSocket && rawSocket.destroy(); } catch (e) {}
        };

        // 浏览器 → 上游（掩码帧原样透传）
        socket.on('data', (buf) => {
          if (tlsSocket.writable) tlsSocket.write(buf);
        });
        // 上游 → 浏览器（未掩码帧原样透传）
        tlsSocket.on('data', (buf) => {
          if (socket.writable) socket.write(buf);
        });
        socket.on('error', (e) => cleanup('local error: ' + e.message));
        socket.on('close', () => cleanup('local closed'));
        tlsSocket.on('error', (e) => cleanup('tls error: ' + e.message));
        tlsSocket.on('close', () => cleanup('tls closed'));
        socket.setTimeout(TUNNEL_IDLE_TIMEOUT, () => cleanup('idle timeout'));
      }
    );
  });
  })();
});

server.listen(PORT, HOST, () => {
  console.log(`[proxy-tunnel] 隧道服务已启动: http://${HOST}:${PORT} (WS: /tunnel)`);
});

// 初始化 sing-box 内核管理器（ss/vmess/vless/trojan 等协议转换所需）
proxyCore.detectSingBox();
proxyCore.startCoreReaper();
function shutdownCoreProxies() {
  proxyCore.shutdownCore();
}
process.on('SIGINT', shutdownCoreProxies);
process.on('SIGTERM', shutdownCoreProxies);
process.on('exit', shutdownCoreProxies);

// ────────────────────────── 代理验证 ──────────────────────────

/** 验证单个代理：经代理 TLS 连到游戏域名并请求 manifest */
async function verifyProxy(raw, timeoutMs) {
  let proxy;
  try {
    proxy = await resolveProxy(raw);
  } catch (e) {
    return { proxy: raw, ok: false, latency: 0, error: e.message };
  }
  if (!proxy) return { proxy: raw, ok: false, latency: 0, error: '格式无法解析' };
  const started = Date.now();
  return new Promise((resolve) => {
    connectTls(proxy, VERIFY_TARGET_HOST, 443, timeoutMs, (err, tlsSocket, rawSocket) => {
      if (err) return resolve({ proxy: raw, ok: false, latency: Date.now() - started, error: err.message });
      const req =
        `GET ${VERIFY_TARGET_PATH} HTTP/1.1\r\n` +
        `Host: ${VERIFY_TARGET_HOST}\r\n` +
        `User-Agent: Mozilla/5.0 (proxy-tunnel)\r\n` +
        `Connection: close\r\n\r\n`;
      let buf = Buffer.alloc(0);
      const finish = (ok, error) => {
        try { tlsSocket.destroy(); } catch (e) {}
        try { rawSocket && rawSocket.destroy(); } catch (e) {}
        resolve({ proxy: raw, ok, latency: Date.now() - started, error: error || null });
      };
      tlsSocket.setTimeout(timeoutMs, () => finish(false, '响应超时'));
      tlsSocket.on('data', (c) => {
        buf = Buffer.concat([buf, c]);
        const headEnd = buf.indexOf('\r\n\r\n');
        if (headEnd >= 0) {
          const lineEnd = buf.indexOf('\r\n');
          const statusLine = buf.slice(0, lineEnd).toString();
          const m = /HTTP\/[\d.]+\s+(\d+)/.exec(statusLine);
          const status = m ? Number(m[1]) : 0;
          // 2xx~4xx 都说明代理通道可用（4xx 也证明 TLS/代理链路正常）
          finish(status >= 200 && status < 500, status ? null : '无 HTTP 响应');
        }
        if (buf.length > 64 * 1024) finish(false, '响应异常');
      });
      tlsSocket.on('error', (e) => finish(false, e.message));
      tlsSocket.write(req);
    });
  });
}

async function runPool(tasks, limit) {
  const results = new Array(tasks.length);
  let idx = 0;
  async function worker() {
    while (idx < tasks.length) {
      const i = idx++;
      results[i] = await tasks[i]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return results;
}
