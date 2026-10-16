// scripts/proxy-core.cjs
//
// 代理内核（sing-box）管理器（Node 版，与 Go 版 proxy-tunnel-go/proxycore.go 对等）。
//
// 订阅里大量节点是 ss / vmess / vless / trojan / hysteria2 / tuic 等加密隧道协议，
// 本隧道自身只认 http / socks5。这里借 sing-box 把每个这类节点转成本地 SOCKS5
// 监听（127.0.0.1:<port>），隧道后续像使用普通 SOCKS5 一样复用它。
//
// 前置：需要 sing-box 二进制（v1.8+）。提供方式（任选）：
//   1. 环境变量 SING_BOX_BIN 指向可执行文件；
//   2. 与本脚本同目录、或项目根目录、或 node 同目录放置 sing-box（Windows 为 sing-box.exe）；
//   3. 系统 PATH 中可 where/which 到 sing-box。

const { spawn, execSync } = require('child_process');
const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CORE_SCHEMES = new Set([
  'ss', 'vmess', 'vless', 'trojan',
  'hysteria2', 'hy2', 'hysteria', 'hy', 'tuic',
]);
// wireguard 等 sing-box 需要额外配置，暂不支持
const UNSUPPORTED_SCHEMES = new Set([
  'ssr', 'snell', 'juicity', 'mieru', 'anytls', 'wireguard',
]);

const CORE_MAX = 64;
const CORE_IDLE = 30 * 60 * 1000; // 30 分钟空闲回收

let coreBin = '';
const instances = new Map(); // raw -> instance

function isCoreScheme(t) {
  return CORE_SCHEMES.has(String(t).toLowerCase());
}

function detectSingBox() {
  const candidates = [];
  if (process.env.SING_BOX_BIN) candidates.push(process.env.SING_BOX_BIN);
  const ext = process.platform === 'win32' ? '.exe' : '';
  const scriptDir = __dirname;
  const projectRoot = path.resolve(scriptDir, '..');
  candidates.push(path.join(scriptDir, 'sing-box' + ext));
  candidates.push(path.join(projectRoot, 'sing-box' + ext));
  candidates.push(path.join(path.dirname(process.execPath), 'sing-box' + ext));
  // Tauri 打包后资源目录（EXE 安装布局下 sing-box 作为资源随包分发）
  candidates.push(path.join(path.dirname(process.execPath), 'resources', 'sing-box' + ext));
  for (const c of candidates) {
    if (c && fs.existsSync(c)) {
      coreBin = c;
      break;
    }
  }
  if (!coreBin) {
    try {
      const out = execSync(process.platform === 'win32' ? 'where sing-box' : 'which sing-box')
        .toString()
        .trim();
      coreBin = out.split(/\r?\n/)[0].trim();
    } catch (e) {
      coreBin = '';
    }
  }
  if (coreBin) console.log('[proxy-core] 使用 sing-box 内核:', coreBin);
  else console.log('[proxy-core] 未找到 sing-box：ss/vmess/vless/trojan 等协议将不可用（请设置 SING_BOX_BIN 或将 sing-box 放到程序目录）');
  return coreBin;
}

function schemeOf(raw) {
  const i = String(raw).indexOf('://');
  return i > 0 ? raw.slice(0, i).toLowerCase() : '';
}

// resolveCoreProxy：启动（或复用）节点内核，返回本地 socks5 URL
function resolveCoreProxy(raw) {
  if (!coreBin) {
    return Promise.reject(
      new Error('未找到 sing-box 内核，无法使用 ' + schemeOf(raw) + ' 协议代理（请设置 SING_BOX_BIN 或将 sing-box 放到程序目录）')
    );
  }
  raw = String(raw).trim();
  let inst = instances.get(raw);
  if (!inst) {
    if (instances.size >= CORE_MAX) evictIdle();
    inst = { raw, proc: null, port: 0, ready: false, err: null, starting: null, exited: false, lastUse: Date.now(), cfgFile: null, logFile: null };
    instances.set(raw, inst);
  }
  inst.lastUse = Date.now();
  return ensure(inst);
}

function ensure(inst) {
  if (inst.ready) return inst.err ? Promise.reject(inst.err) : Promise.resolve('socks5://127.0.0.1:' + inst.port);
  if (inst.starting) return inst.starting;
  inst.starting = startInstance(inst)
    .then((port) => {
      inst.ready = true;
      inst.err = null;
      inst.port = port;
      inst.starting = null;
      return 'socks5://127.0.0.1:' + port;
    })
    .catch((e) => {
      inst.ready = true;
      inst.err = e;
      inst.starting = null;
      instances.delete(inst.raw); // 允许下次重试
      throw e;
    });
  return inst.starting;
}

function startInstance(inst) {
  return freePort().then(
    (port) =>
      new Promise((resolve, reject) => {
        inst.port = port;
        let cfg;
        try {
          cfg = buildSingboxConfig(inst.raw, port);
        } catch (e) {
          return reject(e);
        }
        const cfgFile = path.join(os.tmpdir(), 'sb-' + port + '.json');
        const logFile = path.join(os.tmpdir(), 'sb-' + port + '.log');
        fs.writeFileSync(cfgFile, cfg);
        inst.cfgFile = cfgFile;
        inst.logFile = logFile;
        let logFd;
        try {
          logFd = fs.openSync(logFile, 'a');
        } catch (e) {
          logFd = 'ignore';
        }
        const proc = spawn(coreBin, ['run', '-c', cfgFile], {
          stdio: ['ignore', logFd, logFd],
          windowsHide: true,
        });
        inst.proc = proc;
        proc.on('exit', () => {
          inst.exited = true;
        });
        proc.on('error', (e) => {
          inst.exited = true;
          if (!inst.ready) reject(new Error('sing-box 启动失败: ' + e.message));
        });
        waitReady(inst).then(() => resolve(port), reject);
      })
  );
}

function waitReady(inst) {
  const port = inst.port;
  const deadline = Date.now() + 6000;
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (inst.exited) return reject(new Error('sing-box 启动后立即退出（配置可能不被该版本支持）'));
      const sock = net.connect(port, '127.0.0.1');
      sock.once('connect', () => {
        sock.destroy();
        resolve();
      });
      sock.once('error', () => {
        sock.destroy();
        if (Date.now() > deadline) return reject(new Error('sing-box 在超时内未就绪（端口 ' + port + '）'));
        setTimeout(tick, 150);
      });
    };
    tick();
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function evictIdle() {
  const now = Date.now();
  for (const [k, inst] of instances) {
    if (now - inst.lastUse > CORE_IDLE) {
      killInst(inst);
      instances.delete(k);
    }
  }
}

function killInst(inst) {
  try {
    if (inst.proc) inst.proc.kill('SIGKILL');
  } catch (e) {}
  try {
    if (inst.cfgFile) fs.unlinkSync(inst.cfgFile);
  } catch (e) {}
}

function startCoreReaper() {
  setInterval(evictIdle, 60000).unref?.();
}

function shutdownCore() {
  for (const [, inst] of instances) killInst(inst);
  instances.clear();
}

// ── 配置生成 ──

function buildSingboxConfig(raw, port) {
  const out = buildOutbound(raw);
  return JSON.stringify(
    {
      log: { disabled: false, level: 'info' },
      inbounds: [{ type: 'socks', tag: 'in', listen: '127.0.0.1', listen_port: port }],
      outbounds: [out],
    },
    null,
    2
  );
}

function buildOutbound(raw) {
  raw = String(raw).trim();
  const i = raw.indexOf('://');
  if (i <= 0) throw new Error('非法节点链接: ' + raw);
  const scheme = raw.slice(0, i).toLowerCase();
  const rest = raw.slice(i + 3);
  switch (scheme) {
    case 'ss':
      return buildSS(rest);
    case 'trojan':
      return buildTrojan(rest);
    case 'vless':
      return buildVless(rest);
    case 'vmess':
      return buildVmess(rest);
    case 'hysteria2':
    case 'hy2':
    case 'hysteria':
    case 'hy':
      return buildHysteria2(rest);
    case 'tuic':
      return buildTuic(rest);
    case 'wireguard':
      throw new Error('wireguard 节点需单独配置，暂未实现');
    default:
      throw new Error('暂不支持的协议: ' + scheme);
  }
}

function stripTag(s) {
  const i = s.indexOf('#');
  return i >= 0 ? s.slice(0, i) : s;
}

function tryB64(s) {
  s = String(s).trim();
  if (s.length < 4) return null;
  const pad = s.length % 4 ? s + '='.repeat(4 - (s.length % 4)) : s;
  for (const enc of ['base64', 'base64url']) {
    try {
      const t = Buffer.from(pad, enc).toString('utf8');
      // 必须是纯 ASCII 可打印字符，避免把明文 method:password 误当 base64 解出乱码
      if (t && /^[\x20-\x7e]+$/.test(t)) return t.trim();
    } catch (e) {}
  }
  return null;
}

function splitHostPort(s) {
  s = String(s).trim();
  if (s.startsWith('[')) {
    const end = s.indexOf(']');
    const host = s.slice(1, end);
    let port = 0;
    const rest = s.slice(end + 1);
    if (rest.startsWith(':')) port = parseInt(rest.slice(1), 10) || 0;
    return [host, port];
  }
  const i = s.lastIndexOf(':');
  if (i < 0) return [s, 0];
  return [s.slice(0, i), parseInt(s.slice(i + 1), 10) || 0];
}

function parseQ(qs) {
  return new URLSearchParams(qs || '');
}

function tlsFromQuery(q) {
  let sni = q.get('sni') || q.get('peer') || '';
  let insecure = q.get('allowInsecure') !== '0' && q.get('allow_insecure') !== '0';
  if (q.get('allowInsecure') === '1' || q.get('allow_insecure') === '1' || q.get('insecure') === '1') insecure = true;
  if (q.get('allowInsecure') === '0') insecure = false;
  const tls = { enabled: true, insecure };
  if (sni) tls.server_name = sni;
  return tls;
}

function addTransport(out, q) {
  let t = q.get('type') || q.get('net');
  if (!t) return;
  t = t.toLowerCase();
  if (t === 'ws' || t === 'websocket') {
    const tr = { type: 'ws' };
    const p = q.get('path');
    if (p) tr.path = p;
    const h = q.get('host');
    if (h) tr.headers = { Host: h };
    out.transport = tr;
  } else if (t === 'grpc') {
    const tr = { type: 'grpc' };
    const svc = q.get('serviceName') || q.get('path');
    if (svc) tr.service_name = svc;
    out.transport = tr;
  } else if (t === 'http' || t === 'h2' || t === 'http/2') {
    const tr = { type: 'http' };
    const p = q.get('path');
    if (p) tr.path = p;
    const h = q.get('host');
    if (h) tr.headers = { Host: h };
    out.transport = tr;
  }
}

function buildSS(rest) {
  rest = stripTag(rest);
  let method, password, host, port;
  const at = rest.lastIndexOf('@');
  if (at >= 0) {
    const userinfo = rest.slice(0, at);
    const server = rest.slice(at + 1);
    [host, port] = splitHostPort(server);
    const decoded = tryB64(userinfo);
    if (decoded) {
      const up = decoded.split(':');
      method = up[0];
      password = up.slice(1).join(':');
    } else {
      const ui = decodeURIComponent(userinfo);
      const up = ui.split(':');
      method = up[0];
      password = up.slice(1).join(':');
    }
  } else {
    const decoded = tryB64(rest);
    if (!decoded) throw new Error('无法解析 ss 节点: ' + rest);
    const a = decoded.lastIndexOf('@');
    if (a < 0) throw new Error('无法解析 ss 节点: ' + rest);
    const up = decoded.slice(0, a).split(':');
    method = up[0];
    password = up.slice(1).join(':');
    [host, port] = splitHostPort(decoded.slice(a + 1));
  }
  if (!host || !port || !method) throw new Error('ss 节点字段缺失: ' + rest);
  return { type: 'shadowsocks', tag: 'out', server: host, server_port: port, method, password };
}

function buildTrojan(rest) {
  rest = stripTag(rest);
  const at = rest.lastIndexOf('@');
  if (at < 0) throw new Error('trojan 节点缺少 @: ' + rest);
  const userinfo = rest.slice(0, at);
  let server = rest.slice(at + 1);
  let query = '';
  const qi = server.indexOf('?');
  if (qi >= 0) {
    query = server.slice(qi + 1);
    server = server.slice(0, qi);
  }
  const [host, port] = splitHostPort(server);
  const password = decodeURIComponent(userinfo);
  if (!host || !port || !password) throw new Error('trojan 节点字段缺失');
  const out = { type: 'trojan', tag: 'out', server: host, server_port: port, password };
  const q = parseQ(query);
  out.tls = tlsFromQuery(q);
  addTransport(out, q);
  return out;
}

function buildVless(rest) {
  rest = stripTag(rest);
  const at = rest.lastIndexOf('@');
  if (at < 0) throw new Error('vless 节点缺少 @: ' + rest);
  const userinfo = rest.slice(0, at);
  let server = rest.slice(at + 1);
  let query = '';
  const qi = server.indexOf('?');
  if (qi >= 0) {
    query = server.slice(qi + 1);
    server = server.slice(0, qi);
  }
  const [host, port] = splitHostPort(server);
  const uuid = decodeURIComponent(userinfo);
  if (!host || !port || !uuid) throw new Error('vless 节点字段缺失');
  const q = parseQ(query);
  const security = (q.get('security') || 'none').toLowerCase();
  const flow = q.get('flow') || '';
  const out = { type: 'vless', tag: 'out', server: host, server_port: port, uuid, flow };
  let tls = { enabled: false };
  if (security === 'tls') {
    tls = tlsFromQuery(q);
  } else if (security === 'reality') {
    tls = { enabled: true };
    const sni = q.get('sni');
    if (sni) tls.server_name = sni;
    const pbk = q.get('pbk');
    if (pbk) {
      tls.reality = { enabled: true, public_key: pbk };
      const sid = q.get('sid');
      if (sid) tls.reality.short_id = sid;
    }
  }
  out.tls = tls;
  addTransport(out, q);
  return out;
}

function buildVmess(rest) {
  rest = stripTag(rest);
  const decoded = tryB64(rest);
  if (!decoded) throw new Error('vmess 节点 base64 解码失败');
  const v = JSON.parse(decoded);
  const add = String(v.add || '');
  const port = parseInt(v.port, 10) || 0;
  const id = String(v.id || '');
  if (!add || !port || !id) throw new Error('vmess 节点缺少 add/port/id');
  const scy = v.scy || 'auto';
  const aid = parseInt(v.aid, 10) || 0;
  const netType = v.net || 'tcp';
  const host = v.host || '';
  const path = v.path || '';
  const tlsMode = String(v.tls || '').toLowerCase();
  const sni = v.sni || '';
  const tlsEnabled = tlsMode === 'tls' || tlsMode === 'reality';
  const tls = { enabled: tlsEnabled };
  if (sni) tls.server_name = sni;
  else tls.server_name = add;
  if (tlsEnabled) tls.insecure = true;
  const out = { type: 'vmess', tag: 'out', server: add, server_port: port, uuid: id, security: scy, alter_id: aid, tls };
  const q = new URLSearchParams();
  q.set('type', netType);
  if (path) q.set('path', path);
  if (host) q.set('host', host);
  addTransport(out, q);
  return out;
}

function buildHysteria2(rest) {
  rest = stripTag(rest);
  const at = rest.lastIndexOf('@');
  if (at < 0) throw new Error('hysteria2 节点缺少 @: ' + rest);
  const userinfo = rest.slice(0, at);
  let server = rest.slice(at + 1);
  let query = '';
  const qi = server.indexOf('?');
  if (qi >= 0) {
    query = server.slice(qi + 1);
    server = server.slice(0, qi);
  }
  const [host, port] = splitHostPort(server);
  if (!host || !port) throw new Error('hysteria2 节点字段缺失');
  const out = { type: 'hysteria2', tag: 'out', server: host, server_port: port, password: decodeURIComponent(userinfo) };
  out.tls = tlsFromQuery(parseQ(query));
  return out;
}

function buildTuic(rest) {
  rest = stripTag(rest);
  const at = rest.lastIndexOf('@');
  if (at < 0) throw new Error('tuic 节点缺少 @: ' + rest);
  const userinfo = rest.slice(0, at);
  let server = rest.slice(at + 1);
  let query = '';
  const qi = server.indexOf('?');
  if (qi >= 0) {
    query = server.slice(qi + 1);
    server = server.slice(0, qi);
  }
  const [host, port] = splitHostPort(server);
  let uuid = userinfo;
  let pass = '';
  const up = userinfo.split(':');
  if (up.length >= 2) {
    uuid = up[0];
    pass = up.slice(1).join(':');
  }
  if (!host || !port || !uuid) throw new Error('tuic 节点字段缺失');
  const out = { type: 'tuic', tag: 'out', server: host, server_port: port, uuid, password: pass };
  out.tls = tlsFromQuery(parseQ(query));
  return out;
}

module.exports = {
  isCoreScheme,
  detectSingBox,
  resolveCoreProxy,
  startCoreReaper,
  shutdownCore,
  // 仅供测试：导出配置生成
  _buildSingboxConfig: buildSingboxConfig,
  _CORE_SCHEMES: CORE_SCHEMES,
  _UNSUPPORTED_SCHEMES: UNSUPPORTED_SCHEMES,
};
