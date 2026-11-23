/**
 * 盐场/蟠桃 网络层修复「无 token」探测脚本
 * ============================================================================
 * 目标：不登录、只用网络握手/请求，验证下列修复是否生效（判定标准见每项注释）：
 *
 *   1. WS 中继 /ws-salt（盐场）、/ws-agent（主游戏）是否可用 —— 应 101 握手成功
 *   2. WS 直连游戏服务器时，服务端是否按 Origin/UA 区分微信身份：
 *       微信 Origin+UA 直连 → 应 101（证明微信头是通关关键）
 *       非微信 Origin 直连    → 应被拒/报错（证明必须走中继，即修复必要性成立）
 *   3. manifest 资源清单端点是否可达 —— 应 200 且含 bundleVers/codeVersion
 *   4. HTTP 代理 /api/manifest 是否转发成功 —— 应 200 且含 bundleVers
 *
 * 运行：node test/salt-peach-netcheck.cjs
 * 无任何副作用：只发只读探测请求（WS 握手 + manifest POST），p=test 假 token 不登录。
 */
'use strict';

const https = require('https');
const crypto = require('crypto');

// ── 目标地址 ────────────────────────────────────────────────────────────────
const RELAY_HOST = 'xiaohuaxyzw.top';            // 线上 Worker 中继
const SALT_WS_HOST = 'xxz-xyzw-new.hortorgames.com'; // 盐场独立域
const MAIN_WS_HOST = 'xxz-xyzw.hortorgames.com';     // 主游戏域
const BATTLE_WS_HOST = 'xxz-xyzw-service-battle.hortorgames.com'; // 蟠桃/盐场战斗域

// 微信 PC 小程序身份（与 game.html / NativeHttpBridge 的 wx_mini_1 策略一致）
const WX_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) '
  + 'Chrome/132.0.0.0 Safari/537.36 '
  + 'MicroMessenger/7.0.20.1781(0x6700143B) NetType/WIFI MiniProgramEnv/Windows '
  + 'WindowsWechat/WMPF WindowsWechat(0x63090a13) UnifiedPCWindowsWechat(0xf2541937) XWEB/19823';
const WX_ORIGIN = 'https://servicewechat.com';
const WX_REFERER = 'https://servicewechat.com/wx0840558555a454ed/331/page-frame.html';
const LOCAL_ORIGIN = 'https://localhost'; // APK/EXE WebView 默认 Origin
const PLAIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36';

const MANIFEST_VER = '0.1.0-androidh5'; // boot.js v9.4 确认的官方 H5 端点渠道

// ── 工具 ────────────────────────────────────────────────────────────────────
function wsHandshake({ host, path, origin, ua, referer, timeout = 8000 }) {
  return new Promise((resolve) => {
    const key = crypto.randomBytes(16).toString('base64');
    const headers = {
      Connection: 'Upgrade',
      Upgrade: 'websocket',
      'Sec-WebSocket-Version': '13',
      'Sec-WebSocket-Key': key,
    };
    if (origin) headers.Origin = origin;
    if (referer) headers.Referer = referer;
    if (ua) headers['User-Agent'] = ua;
    const req = https.request({ host, path, headers, timeout, servername: host });
    req.on('upgrade', (res) => {
      resolve({ ok: true, code: res.statusCode, server: res.headers.server || '' });
      res.socket.destroy();
    });
    req.on('response', (res) => {
      resolve({ ok: false, code: res.statusCode, status: res.statusMessage || '' });
      res.destroy();
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, timeout: true }); });
    req.on('error', (e) => resolve({ ok: false, error: e.message }));
    req.end();
  });
}

function httpReq({ host, path, method = 'POST', body = '{}', timeout = 8000 }) {
  return new Promise((resolve) => {
    const req = https.request({
      host, path, method, timeout, servername: host,
      headers: { 'Content-Type': 'application/json;charset=UTF-8', 'Content-Length': Buffer.byteLength(body) },
    }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('timeout', () => { req.destroy(); resolve({ timeout: true }); });
    req.on('error', (e) => resolve({ error: e.message }));
    req.end(body);
  });
}

function fmtWsr(r) {
  if (r.ok) return `✅ 101 握手成功 (server: ${r.server || '?'})`;
  if (r.timeout) return '⏱ 超时(8s 无响应)';
  if (r.error) return `❌ 网络错误: ${r.error}`;
  return `❌ HTTP ${r.code} ${r.status}`;
}

function parseManifest(body) {
  try {
    const data = JSON.parse(body);
    const inner = (typeof data.body === 'string') ? JSON.parse(data.body) : (data.body || data);
    const bv = (typeof inner.bundleVers === 'string') ? JSON.parse(inner.bundleVers) : inner.bundleVers;
    if (bv && typeof bv === 'object') {
      return { codeVersion: bv.codeVersion || inner.codeVersion || null, bundleCount: Object.keys(bv).length };
    }
    return { codeVersion: inner.codeVersion || data.codeVersion || null, bundleCount: null };
  } catch (e) {
    return null;
  }
}

// ── 主流程 ──────────────────────────────────────────────────────────────────
(async () => {
  console.log('═══════════════════════════════════════════════════════════════');
  console.log('  盐场 / 蟠桃 网络层修复探测（无 token）');
  console.log('═══════════════════════════════════════════════════════════════\n');

  const results = [];
  function record(title, pass, detail) {
    results.push({ title, pass });
    console.log(`${pass ? '✅' : '⚠️'} ${title}\n   ${detail}\n`);
  }

  const saltPath = '/agent?p=test&e=x&sid2=1&lang=chinese';
  const mainPath = '/agent?p=test&e=x&lang=chinese';

  // ── 1. WS 中继可用性（修复核心）──────────────────────────────────────────
  console.log('── ① WS 中继可用性 ──────────────────────────────────────────────');
  const relaySalt = await wsHandshake({ host: RELAY_HOST, path: '/ws-salt' + saltPath, ua: PLAIN_UA });
  record('盐场 WS 中继 /ws-salt', relaySalt.ok, fmtWsr(relaySalt));

  const relayMain = await wsHandshake({ host: RELAY_HOST, path: '/ws-agent' + mainPath, ua: PLAIN_UA });
  record('主游戏 WS 中继 /ws-agent', relayMain.ok, fmtWsr(relayMain));

  // ── 2. WS 直连身份校验（证明微信头是通关关键 / 中继必要性）────────────────
  console.log('── ② WS 直连身份校验（对照）───────────────────────────────────');
  const saltPlain = await wsHandshake({ host: SALT_WS_HOST, path: saltPath, origin: LOCAL_ORIGIN, ua: PLAIN_UA });
  record('盐场直连(非微信 Origin+普通 UA)', !saltPlain.ok, fmtWsr(saltPlain) + ' —— 预期被拒');

  const saltWx = await wsHandshake({ host: SALT_WS_HOST, path: saltPath, origin: WX_ORIGIN, referer: WX_REFERER, ua: WX_UA });
  record('盐场直连(微信 Origin+微信 UA)', saltWx.ok, fmtWsr(saltWx) + ' —— 预期 101');

  const mainPlain = await wsHandshake({ host: MAIN_WS_HOST, path: mainPath, origin: LOCAL_ORIGIN, ua: PLAIN_UA });
  record('主游戏直连(非微信 Origin+普通 UA)', !mainPlain.ok, fmtWsr(mainPlain) + ' —— 预期被拒');

  const mainWx = await wsHandshake({ host: MAIN_WS_HOST, path: mainPath, origin: WX_ORIGIN, referer: WX_REFERER, ua: WX_UA });
  record('主游戏直连(微信 Origin+微信 UA)', mainWx.ok, fmtWsr(mainWx) + ' —— 预期 101');

  // ── 3. manifest 资源清单端点 ──────────────────────────────────────────────
  console.log('── ③ manifest 资源清单 / HTTP 代理 ─────────────────────────────');
  const mDirect = await httpReq({ host: MAIN_WS_HOST, path: `/login/manifest?platform=hortor&version=${MANIFEST_VER}` });
  const mDirectParsed = mDirect.body ? parseManifest(mDirect.body) : null;
  record('manifest 直连 (platform=hortor)',
    mDirect.status === 200 && mDirectParsed && mDirectParsed.bundleCount > 0,
    (mDirect.timeout ? '⏱ 超时' : mDirect.error ? `❌ ${mDirect.error}` : `HTTP ${mDirect.status}`)
      + (mDirectParsed ? ` | codeVersion=${mDirectParsed.codeVersion} | bundleVers=${mDirectParsed.bundleCount} 条` : ''));

  const mProxy = await httpReq({ host: RELAY_HOST, path: `/api/manifest?platform=hortor&version=${MANIFEST_VER}` });
  const mProxyParsed = mProxy.body ? parseManifest(mProxy.body) : null;
  record('manifest 代理 /api/manifest',
    mProxy.status === 200 && mProxyParsed && mProxyParsed.bundleCount > 0,
    (mProxy.timeout ? '⏱ 超时' : mProxy.error ? `❌ ${mProxy.error}` : `HTTP ${mProxy.status}`)
      + (mProxyParsed ? ` | codeVersion=${mProxyParsed.codeVersion} | bundleVers=${mProxyParsed.bundleCount} 条` : ''));

  const mWx = await httpReq({ host: MAIN_WS_HOST, path: `/login/manifest?platform=wx&version=${MANIFEST_VER}` });
  const mWxParsed = mWx.body ? parseManifest(mWx.body) : null;
  record('manifest 直连 (platform=wx)',
    mWx.status === 200 && mWxParsed && mWxParsed.bundleCount > 0,
    (mWx.timeout ? '⏱ 超时' : mWx.error ? `❌ ${mWx.error}` : `HTTP ${mWx.status}`)
      + (mWxParsed ? ` | codeVersion=${mWxParsed.codeVersion} | bundleVers=${mWxParsed.bundleCount} 条` : ''));

  // ── 4. 蟠桃/盐场战斗域 WS（直连 vs 中继）──────────────────────────────────
  console.log('── ④ 蟠桃/盐场战斗域 WS ────────────────────────────────────────');
  const battleDirect = await wsHandshake({ host: BATTLE_WS_HOST, path: mainPath, origin: WX_ORIGIN, referer: WX_REFERER, ua: WX_UA });
  record('战斗域直连 xxz-xyzw-service-battle(微信身份)', battleDirect.ok, fmtWsr(battleDirect));

  const battleRelay = await wsHandshake({ host: RELAY_HOST, path: '/ws-battle' + mainPath, ua: PLAIN_UA });
  record('战斗域 WS 中继 /ws-battle', battleRelay.ok, fmtWsr(battleRelay));

  // ── 汇总 ──────────────────────────────────────────────────────────────────
  console.log('═══════════════════════════════════════════════════════════════');
  const passed = results.filter((r) => r.pass).length;
  const total = results.length;
  console.log(`结果：${passed}/${total} 项通过`);
  if (relaySalt.ok && relayMain.ok) {
    console.log('结论：WS 中继（/ws-salt、/ws-agent）✅ 可用 → 盐场/蟠桃网络层中继修复生效');
  } else {
    console.log('结论：⚠️ WS 中继不可用，需检查 Worker 部署（xiaohuaxyzw.top）');
  }
  if (mProxy.status === 200) {
    console.log('结论：HTTP 代理 /api/manifest ✅ 转发成功 → 代理路径修复生效');
  }
  console.log('═══════════════════════════════════════════════════════════════');
})();
