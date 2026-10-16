#!/usr/bin/env node
/**
 * 下载 sing-box 内核到本项目，使 ss/vmess/vless/trojan 等协议可被代理隧道使用。
 *
 * 用法：
 *   node scripts/fetch-singbox.cjs            # 下载到项目根目录（dev 用）
 *   node scripts/fetch-singbox.cjs --exe      # 额外复制到 Go 隧道 exe 同目录（桌面/EXE 用）
 *
 * 说明：
 *   - 仅获取官方 sing-box（SagerNet/sing-box）稳定版，跨平台。
 *   - 需要网络访问 GitHub；若被墙，请手动从 https://github.com/SagerNet/sing-box/releases
 *     下载对应平台的压缩包，解压出 sing-box（Windows 为 sing-box.exe）放到：
 *       a) 与 xyzw-proxy-tunnel.exe 同目录（EXE 桌面版），或
 *       b) 项目根目录 / 与 scripts/proxy-tunnel.cjs 同目录（dev 版），或
 *       c) 系统 PATH 中，或设置环境变量 SING_BOX_BIN 指向它。
 *   - 桌面 EXE 实际运行时，请把下载好的 sing-box.exe 复制到 xyzw-proxy-tunnel.exe 同目录。
 */

const https = require('https');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO = 'SagerNet/sing-box';
const PROJECT_ROOT = path.resolve(__dirname, '..');

function getJSON(url) {
  return new Promise((resolve, reject) => {
    const get = url.startsWith('https') ? https.get : http.get;
    get(url, { headers: { 'User-Agent': 'xyzw-helper' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return resolve(getJSON(res.headers.location));
      }
      if (res.statusCode !== 200) return reject(new Error('HTTP ' + res.statusCode + ' ' + url));
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (buf += c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(buf));
        } catch (e) {
          reject(e);
        }
      });
    }).on('error', reject);
  });
}

function download(url, dest) {
  return new Promise((resolve, reject) => {
    const get = url.startsWith('https') ? https.get : http.get;
    const f = fs.createWriteStream(dest);
    f.on('error', (e) => {
      try { fs.unlinkSync(dest); } catch (_) {}
      reject(e);
    });
    get(url, { headers: { 'User-Agent': 'xyzw-helper' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        fs.unlinkSync(dest);
        return resolve(download(res.headers.location, dest));
      }
      if (res.statusCode !== 200) {
        fs.unlinkSync(dest);
        return reject(new Error('下载失败 HTTP ' + res.statusCode));
      }
      res.pipe(f);
      f.on('finish', () => f.close(() => resolve(dest)));
    }).on('error', (e) => {
      fs.unlinkSync(dest);
      reject(e);
    });
  });
}

function pickAsset(assets, platform, arch) {
  const want = [];
  if (platform === 'win32') want.push(`windows-${arch}.zip`, `windows-${arch}.tar.gz`);
  else if (platform === 'darwin') want.push(`darwin-${arch}.tar.gz`);
  else want.push(`linux-${arch}.tar.gz`);
  for (const w of want) {
    const a = assets.find((x) => x.name.includes(w));
    if (a) return a;
  }
  // 兜底：返回第一个包含 arch 的
  return assets.find((x) => x.name.includes(arch)) || assets[0];
}

async function main() {
  const platform = process.platform;
  const arch = process.arch === 'x64' ? 'amd64' : process.arch === 'arm64' ? 'arm64' : process.arch;
  console.log(`[fetch-singbox] 平台: ${platform}/${arch}`);

  const release = await getJSON(`https://api.github.com/repos/${REPO}/releases/latest`);
  const tag = release.tag_name;
  console.log(`[fetch-singbox] 最新版本: ${tag}`);

  const asset = pickAsset(release.assets, platform, arch);
  if (!asset) throw new Error('未找到匹配当前平台的 sing-box 资源');
  console.log(`[fetch-singbox] 资源: ${asset.name}`);

  const tmp = path.join(os.tmpdir(), asset.name);
  console.log(`[fetch-singbox] 下载中: ${asset.browser_download_url}`);
  await download(asset.browser_download_url, tmp);

  const destName = platform === 'win32' ? 'sing-box.exe' : 'sing-box';
  const dest = path.join(PROJECT_ROOT, destName);

  // 解压：Windows 用 PowerShell，其余用 tar
  if (platform === 'win32') {
    const tmpDir = path.join(os.tmpdir(), 'sb-extract-' + Date.now());
    fs.mkdirSync(tmpDir, { recursive: true });
    execFileSync('powershell', ['-command', `Expand-Archive -Force '${tmp}' '${tmpDir}'`]);
    // 找到 sing-box.exe
    const found = findFile(tmpDir, 'sing-box.exe');
    if (!found) throw new Error('压缩包内未找到 sing-box.exe');
    fs.copyFileSync(found, dest);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } else {
    const tmpDir = path.join(os.tmpdir(), 'sb-extract-' + Date.now());
    fs.mkdirSync(tmpDir, { recursive: true });
    execFileSync('tar', ['-xzf', tmp, '-C', tmpDir]);
    const found = findFile(tmpDir, 'sing-box');
    if (!found) throw new Error('压缩包内未找到 sing-box');
    fs.copyFileSync(found, dest);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  try {
    fs.chmodSync(dest, 0o755);
  } catch (e) {}
  fs.unlinkSync(tmp);

  console.log(`[fetch-singbox] 已安装: ${dest}`);
  console.log('[fetch-singbox] 桌面 EXE 版请再把该文件复制到 xyzw-proxy-tunnel.exe 同目录。');

  if (process.argv.includes('--exe')) {
    const exeDir = path.join(PROJECT_ROOT, 'proxy-tunnel-go');
    const exeDest = path.join(exeDir, destName);
    try {
      fs.copyFileSync(dest, exeDest);
      console.log(`[fetch-singbox] 已复制到隧道 exe 目录: ${exeDest}`);
    } catch (e) {
      console.warn('[fetch-singbox] 复制到 exe 目录失败（可忽略，手动复制即可）:', e.message);
    }
  }
}

function findFile(dir, name) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      const r = findFile(p, name);
      if (r) return r;
    } else if (e.name === name) {
      return p;
    }
  }
  return null;
}

main().catch((e) => {
  console.error('[fetch-singbox] 失败:', e.message);
  console.error('可手动下载: https://github.com/SagerNet/sing-box/releases');
  process.exit(1);
});
