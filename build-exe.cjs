#!/usr/bin/env node
/**
 * Tauri EXE 构建脚本
 * 版本号唯一数据源：package.json（构建时自动同步到 src-tauri/tauri.conf.json）
 * 流程：清理 → Rust工具链检查 → 版本同步 → 前端构建+混淆 → 产物校验 → 应用宝服务 → Tauri打包 → 结果展示
 *
 * 公共工具（日志/版本/前端流水线）位于 scripts/build-common.cjs
 *
 * 用法：
 *   node build-exe.cjs                    # 完整构建（Release）
 *   node build-exe.cjs --debug            # Debug 构建
 *   node build-exe.cjs --clean            # 先清理构建目录
 *   node build-exe.cjs --skip-build       # 复用已有 dist（跳过构建与混淆）
 *   node build-exe.cjs --skip-obfuscate   # 构建但不混淆 JS
 *   node build-exe.cjs --no-yyb           # 不打包应用宝服务
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const {
  ROOT_DIR,
  log,
  logStep,
  exec,
  readVersion,
  syncTauriVersion,
  buildFrontend,
  obfuscateDist,
  verifyDist,
} = require('./scripts/build-common.cjs');

// ========== 参数解析 ==========
const args = process.argv.slice(2);
const isDebug = args.includes('--debug');
const isClean = args.includes('--clean');
const skipBuild = args.includes('--skip-build');
const skipObfuscate = args.includes('--skip-obfuscate');
const noYyb = args.includes('--no-yyb');
const BUILD_TYPE = isDebug ? 'debug' : 'release';

const { version } = readVersion();

log(`开始构建 EXE 版本: v${version}`);
log(`构建模式: ${isDebug ? 'Debug' : 'Release'}`);

// ========== 清理 ==========
// 清理构建目录（可选）。删除失败（受限环境删除保护）时仅警告不阻断。
function cleanBuild() {
  logStep('0', '清理构建目录');

  const dirsToClean = [
    'src-tauri/target/release',
    'src-tauri/target/debug',
    'dist',
  ];

  for (const dir of dirsToClean) {
    const fullPath = path.join(ROOT_DIR, dir);
    if (!fs.existsSync(fullPath)) continue;
    try {
      fs.rmSync(fullPath, { recursive: true, force: true });
      log(`已清理: ${dir}`, 'success');
    } catch (e) {
      log(`清理失败（删除保护生效，跳过）: ${dir} - ${e.message}`, 'warn');
    }
  }
}

// ========== 环境检查 ==========
function checkRustToolchain() {
  logStep(1, '检查 Rust 工具链');

  try {
    const cargoVer = execSync('cargo --version', { stdio: 'pipe', encoding: 'utf-8' }).trim();
    log(`Rust 工具链已安装: ${cargoVer}`, 'success');
  } catch {
    log('未找到 Rust 工具链，请先安装: https://rustup.rs/', 'error');
    process.exit(1);
  }

  try {
    const rustcVer = execSync('rustc --version', { stdio: 'pipe', encoding: 'utf-8' }).trim();
    log(`Rust 编译器已安装: ${rustcVer}`, 'success');
  } catch {
    log('Rust 编译器未正确配置', 'error');
    process.exit(1);
  }
}

// ========== 应用宝服务 ==========
// 确保应用宝协议服务 (yyb-go.exe) 存在，缺失时尝试用便携 Go 构建
// 返回 true 表示随包分发；--no-yyb 或无 Go 工具链时返回 false（打不含服务的包）
function ensureYybService() {
  logStep('4', '检查应用宝协议服务 (yyb-go)');

  if (noYyb) {
    log('按 --no-yyb 参数跳过应用宝服务打包', 'warn');
    return false;
  }

  const yybDir = path.join(ROOT_DIR, 'yyb_go.rar');
  const yybExe = path.join(yybDir, 'yyb-go.exe');
  if (fs.existsSync(yybExe)) {
    log('yyb-go.exe 已存在，将随 EXE 一同分发', 'success');
    return true;
  }

  const goBin = path.join(ROOT_DIR, '.tools', 'go', 'bin', 'go.exe');
  if (!fs.existsSync(goBin)) {
    log('未找到 yyb-go.exe 且无便携 Go 工具链（.tools/go），本次打包不包含应用宝服务', 'warn');
    log('如需包含：先运行 powershell -File .tools/build-yyb.ps1 构建服务', 'warn');
    return false;
  }

  log('正在构建 yyb-go...', 'info');
  try {
    execSync(`"${goBin}" build -o yyb-go.exe ./cmd/yyb-go`, {
      cwd: yybDir,
      stdio: 'inherit',
      env: {
        ...process.env,
        GOCACHE: path.join(ROOT_DIR, '.tools', 'gocache'),
        GOPATH: path.join(ROOT_DIR, '.tools', 'gopath'),
        GOPROXY: 'https://goproxy.cn,direct',
      },
    });
    log('yyb-go 构建完成', 'success');
    return true;
  } catch (error) {
    log(`yyb-go 构建失败，可使用 --no-yyb 跳过 (${error.message})`, 'error');
    process.exit(1);
  }
}

// ========== 代理隧道服务 (xyzw-proxy-tunnel) ==========
// 确保本地代理隧道服务 xyzw-proxy-tunnel.exe 存在，缺失时用便携 Go 构建。
// 该服务与 yyb-go 一样随 EXE 分发，由 Rust 侧自动拉起（监听 127.0.0.1:1810）。
// 返回 true 表示随包分发；--no-proxy-tunnel 或无 Go 工具链且无已有 exe 时返回 false。
function ensureProxyTunnel() {
  logStep('4.6', '检查代理隧道服务 (xyzw-proxy-tunnel)');

  if (args.includes('--no-proxy-tunnel')) {
    log('按 --no-proxy-tunnel 参数跳过代理隧道服务打包', 'warn');
    return false;
  }

  const srcDir = path.join(ROOT_DIR, 'proxy-tunnel-go');
  const outExe = path.join(srcDir, 'xyzw-proxy-tunnel.exe');
  if (fs.existsSync(outExe)) {
    log('xyzw-proxy-tunnel.exe 已存在，将随 EXE 一同分发', 'success');
    return true;
  }

  const goBin = path.join(ROOT_DIR, '.tools', 'go', 'bin', 'go.exe');
  if (!fs.existsSync(goBin)) {
    log('未找到 xyzw-proxy-tunnel.exe 且无便携 Go 工具链（.tools/go），本次打包不包含代理隧道服务', 'warn');
    log('如需包含：先运行 go build -o xyzw-proxy-tunnel.exe ./proxy-tunnel-go 或安装便携 Go', 'warn');
    return false;
  }

  log('正在构建 xyzw-proxy-tunnel...', 'info');
  try {
    execSync(`"${goBin}" build -ldflags "-s -w" -o xyzw-proxy-tunnel.exe .`, {
      cwd: srcDir,
      stdio: 'inherit',
      env: {
        ...process.env,
        GOCACHE: path.join(ROOT_DIR, '.tools', 'gocache'),
        GOPATH: path.join(ROOT_DIR, '.tools', 'gopath'),
        GOPROXY: 'https://goproxy.cn,direct',
        CGO_ENABLED: '0',
      },
    });
    log('xyzw-proxy-tunnel 构建完成', 'success');
    return true;
  } catch (error) {
    log(`xyzw-proxy-tunnel 构建失败，可使用 --no-proxy-tunnel 跳过 (${error.message})`, 'error');
    process.exit(1);
  }
}

// ========== sing-box 内核 ==========
// 自动下载 sing-box 内核（ss/vmess/vless/trojan 等协议经它转成本地 SOCKS5 所需）。
// 复用 scripts/fetch-singbox.cjs --exe：下载到项目根目录并复制到 Go 隧道 exe 同目录。
// 下载失败（如离线/被墙）仅告警、不阻断整体构建——用户可后续手动把 sing-box 放到程序目录。
function ensureSingBox() {
  logStep('4.5', '检查 sing-box 内核');

  const sbName = process.platform === 'win32' ? 'sing-box.exe' : 'sing-box';
  const sbExe = path.join(ROOT_DIR, sbName);

  if (fs.existsSync(sbExe)) {
    log('sing-box 已存在，跳过下载', 'success');
    return true;
  }

  log('未找到 sing-box，尝试自动下载 (fetch-singbox --exe)...', 'info');
  try {
    execSync('node scripts/fetch-singbox.cjs --exe', {
      cwd: ROOT_DIR,
      stdio: 'inherit',
    });
    if (fs.existsSync(sbExe)) {
      log('sing-box 下载并安装完成', 'success');
      return true;
    }
    log('sing-box 下载后未找到，本次打包不含 sing-box（可后续手动放入程序目录）', 'warn');
    return false;
  } catch (e) {
    log(`sing-box 自动下载失败（可忽略，手动下载即可）: ${e.message}`, 'warn');
    return false;
  }
}

// 复制 sing-box.exe 到 EXE 产物同目录（直接运行 target/release 主程序时能被代理内核找到）
function copySingBoxNextToExe(withSingBox) {
  if (!withSingBox) return;
  const sbName = process.platform === 'win32' ? 'sing-box.exe' : 'sing-box';
  const src = path.join(ROOT_DIR, sbName);
  const dest = path.join(ROOT_DIR, 'src-tauri', 'target', BUILD_TYPE, sbName);
  try {
    fs.copyFileSync(src, dest);
    log(`sing-box 已复制到 ${dest}`, 'success');
  } catch (e) {
    log(`复制 sing-box 到产物目录失败: ${e.message}`, 'warn');
  }
}

// ========== Tauri 构建 ==========
function buildTauri(withYyb, withSingBox, withProxyTunnel) {
  logStep('5', '开始构建 Tauri EXE');

  let buildCmd = isDebug ? 'tauri build --debug' : 'tauri build';

  // 统一用配置覆盖 tauri.conf.json，解决两件事：
  // 1) 前端已在前面构建完成，跳过 beforeBuildCommand。
  //    重复构建既多花一倍时间，又会让 vite 清空 dist 目录——文件数超过阈值时
  //    在受限环境下会被批量删除保护拦截，导致整个构建失败。
  // 2) 不打包应用宝服务时清空 resources，避免 tauri 因资源文件缺失报错。
  const override = { build: { beforeBuildCommand: '' } };
  const resources = {};
  if (withYyb) resources['../yyb_go.rar/yyb-go.exe'] = 'yyb-go.exe';
  if (withSingBox) resources['../sing-box.exe'] = 'sing-box.exe';
  if (withProxyTunnel) resources['../proxy-tunnel-go/xyzw-proxy-tunnel.exe'] = 'xyzw-proxy-tunnel.exe';
  override.bundle = { resources };

  const overridePath = path.join(ROOT_DIR, '.tools', 'tauri-exe-override.json');
  fs.mkdirSync(path.dirname(overridePath), { recursive: true });
  fs.writeFileSync(overridePath, JSON.stringify(override));
  buildCmd += ` --config "${overridePath}"`;

  exec(buildCmd, { cwd: ROOT_DIR }) || (() => {
    log('Tauri EXE 构建失败', 'error');
    process.exit(1);
  })();
  log('Tauri EXE 构建完成', 'success');
}

// 复制 xyzw-proxy-tunnel.exe 到 EXE 产物同目录（直接运行 target/release 主程序时能被自动启动逻辑找到）
function copyProxyTunnelNextToExe(withProxyTunnel) {
  if (!withProxyTunnel) return;
  const src = path.join(ROOT_DIR, 'proxy-tunnel-go', 'xyzw-proxy-tunnel.exe');
  const dest = path.join(ROOT_DIR, 'src-tauri', 'target', BUILD_TYPE, 'xyzw-proxy-tunnel.exe');
  try {
    fs.copyFileSync(src, dest);
    log(`xyzw-proxy-tunnel.exe 已复制到 ${dest}`, 'success');
  } catch (e) {
    log(`复制 xyzw-proxy-tunnel.exe 到产物目录失败: ${e.message}`, 'warn');
  }
}

// 复制 yyb-go.exe 到 EXE 产物同目录（直接运行 target/release 主程序时能被自动启动逻辑找到）
function copyYybNextToExe(withYyb) {
  if (!withYyb) return;
  const src = path.join(ROOT_DIR, 'yyb_go.rar', 'yyb-go.exe');
  const dest = path.join(ROOT_DIR, 'src-tauri', 'target', BUILD_TYPE, 'yyb-go.exe');
  try {
    fs.copyFileSync(src, dest);
    log(`yyb-go.exe 已复制到 ${dest}`, 'success');
  } catch (e) {
    log(`复制 yyb-go.exe 到产物目录失败: ${e.message}`, 'warn');
  }
}

// ========== 构建结果 ==========
function showBuildResult() {
  logStep('6', '构建结果');

  const exePath = path.join(ROOT_DIR, `src-tauri/target/${BUILD_TYPE}/肝王之王.exe`);
  const installerPath = path.join(ROOT_DIR, `src-tauri/target/release/bundle/nsis/肝王之王_${version}_x64-setup.exe`);

  console.log('\n' + '='.repeat(60));
  log('EXE 构建成功!', 'success');
  console.log('='.repeat(60));

  for (const [label, p] of [['可执行文件', exePath], ['安装程序', installerPath]]) {
    if (!fs.existsSync(p)) continue;
    const stats = fs.statSync(p);
    const sizeMB = (stats.size / 1024 / 1024).toFixed(2);
    log(`${label}: ${p}`, 'success');
    log(`文件大小: ${sizeMB} MB`, 'success');
  }

  console.log('='.repeat(60) + '\n');
}

// ========== 主流程 ==========
async function main() {
  const startTime = Date.now();

  try {
    // 清理（如果需要）
    if (isClean) {
      cleanBuild();
    }

    // 检查环境
    checkRustToolchain();

    // 版本同步（package.json → tauri.conf.json，消除手工双维护）
    logStep('2', '版本同步');
    if (!syncTauriVersion(version)) {
      log(`tauri.conf.json 版本一致: v${version}`, 'success');
    }

    // 前端构建 + JS 混淆（与 APK 打包流水线保持一致）
    if (skipBuild) {
      logStep('3', '跳过前端构建与混淆 (--skip-build)');
    } else {
      logStep('3', '构建前端资源 (npm run build)');
      buildFrontend();

      // 混淆不可重复施加：--skip-build 复用既有 dist 时跳过
      if (skipObfuscate) {
        log('跳过 JS 代码混淆 (--skip-obfuscate)', 'warn');
      } else {
        obfuscateDist();
      }
    }

    // 校验前端产物完整性（--skip-build 时同样校验，避免打包残缺产物）
    if (!verifyDist()) {
      process.exit(1);
    }

    // 确保应用宝服务可用
    const withYyb = ensureYybService();

    // 确保 sing-box 内核可用（自动下载，可降级）
    const withSingBox = ensureSingBox();

    // 确保代理隧道服务可用（编译，可降级）
    const withProxyTunnel = ensureProxyTunnel();

    // 构建 Tauri
    buildTauri(withYyb, withSingBox, withProxyTunnel);

    // 复制应用宝服务到产物目录
    copyYybNextToExe(withYyb);

    // 复制 sing-box 内核到产物目录
    copySingBoxNextToExe(withSingBox);

    // 复制代理隧道服务到产物目录
    copyProxyTunnelNextToExe(withProxyTunnel);

    // 显示结果
    showBuildResult();

    const duration = ((Date.now() - startTime) / 1000).toFixed(2);
    log(`总耗时: ${duration} 秒`, 'success');

  } catch (error) {
    log(`构建过程中发生错误: ${error.message}`, 'error');
    process.exit(1);
  }
}

// 运行主流程
main();
