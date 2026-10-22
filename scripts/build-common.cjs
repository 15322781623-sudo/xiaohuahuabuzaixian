#!/usr/bin/env node
/**
 * 构建脚本公共库 —— build-apk.cjs / build-exe.cjs 共用
 *
 * 职责：
 *   - 统一日志（带时间戳、彩色分级、步骤横幅）
 *   - 统一命令行参数解析
 *   - 版本号读取（package.json 为唯一数据源）与 tauri.conf.json 版本同步
 *   - 前端三段式流水线：构建 → JS 混淆 → 产物完整性校验
 *   - 受限删除环境（safe-delete shim）探测与目录指纹
 *   - Go 多 ABI 交叉编译（yyb-go / proxy-tunnel-go 共用一套逻辑）
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

// ========== 路径常量 ==========
const ROOT_DIR = path.join(__dirname, '..');
const PACKAGE_JSON_PATH = path.join(ROOT_DIR, 'package.json');
const VERSION_JSON_PATH = path.join(ROOT_DIR, 'version.json');
const TAURI_CONF_PATH = path.join(ROOT_DIR, 'src-tauri', 'tauri.conf.json');
const TAURI_CARGO_PATH = path.join(ROOT_DIR, 'src-tauri', 'Cargo.toml');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

// 便携 Go 工具链（yyb-go / proxy-tunnel-go 编译共用）
const GO_TOOL_DIR = path.join(ROOT_DIR, '.tools', 'go');
const goExePath = () => path.join(GO_TOOL_DIR, 'bin', process.platform === 'win32' ? 'go.exe' : 'go');

// ========== 日志 ==========
const colors = {
  info: '\x1b[36m',
  success: '\x1b[32m',
  warn: '\x1b[33m',
  error: '\x1b[31m',
  dim: '\x1b[2m',
  reset: '\x1b[0m',
};

const log = (msg, type = 'info') => {
  const timestamp = new Date().toLocaleTimeString();
  console.log(`${colors[type]}[${timestamp}]${colors.reset} ${msg}`);
};

const logStep = (num, title) => {
  console.log('');
  log(`━━━ 步骤 ${num}: ${title} ━━━`, 'info');
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ========== 参数解析 ==========
/**
 * 解析 --flag 形式的开关参数。
 * @param {string[]} argv process.argv.slice(2)
 * @param {string[]} flags 需要识别的 flag 名列表（不带 --）
 * @returns {Record<string, boolean>} 形如 { debug: true, skipBuild: false }
 */
const parseFlags = (argv, flags) => {
  const out = {};
  for (const name of flags) {
    out[name.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = argv.includes(`--${name}`);
  }
  return out;
};

// ========== 命令执行 ==========
/**
 * 执行命令，失败不抛出。
 * @returns {boolean} 是否成功
 */
const exec = (cmd, options = {}) => {
  const cwd = options.cwd || ROOT_DIR;
  log(`${colors.dim}> ${cmd}${colors.reset}`, 'dim');
  try {
    execSync(cmd, { stdio: 'inherit', cwd });
    return true;
  } catch {
    return false;
  }
};

/** 执行命令，失败抛出异常（供主流程 catch 统一报告）。 */
const execOrFail = (cmd, options, message) => {
  if (!exec(cmd, options)) throw new Error(message);
};

// ========== 版本 ==========
/**
 * 从 package.json 读取版本号（唯一数据源），并推导 Android versionCode。
 * @returns {{version: string, versionCode: number}}
 */
const readVersion = () => {
  const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON_PATH, 'utf-8'));
  const version = pkg.version || '1.0.0';
  const parts = version.split('.').map(Number);
  const versionCode = (parts[0] || 0) * 10000 + (parts[1] || 0) * 100 + (parts[2] || 0);
  return { version, versionCode };
};

/**
 * 将 package.json 的版本号同步到 src-tauri/tauri.conf.json。
 * 此前需要手工保持两处一致，容易漏改导致安装包版本号滞后。
 * @returns {boolean} 是否发生修改
 */
const syncTauriVersion = (version) => {
  let changed = false;

  // ① tauri.conf.json：安装包命名 / 应用版本
  if (fs.existsSync(TAURI_CONF_PATH)) {
    try {
      const conf = JSON.parse(fs.readFileSync(TAURI_CONF_PATH, 'utf-8'));
      if (conf.version !== version) {
        conf.version = version;
        fs.writeFileSync(TAURI_CONF_PATH, JSON.stringify(conf, null, 2) + '\n', 'utf-8');
        log(`tauri.conf.json 版本已同步: ${conf.version} → ${version}`, 'success');
        changed = true;
      }
    } catch {
      log(`tauri.conf.json 解析失败，跳过版本同步`, 'warn');
    }
  }

  // ② src-tauri/Cargo.toml 的 [package] version：Windows exe 文件属性（产品/文件版本）来源，
  //    只同步 tauri.conf.json 会导致安装包名是 2.57.8、但 exe 内部版本号仍是旧值。
  if (fs.existsSync(TAURI_CARGO_PATH)) {
    const raw = fs.readFileSync(TAURI_CARGO_PATH, 'utf-8');
    const next = raw.replace(/^version\s*=\s*"[^"]*"/m, `version = "${version}"`);
    if (next !== raw) {
      fs.writeFileSync(TAURI_CARGO_PATH, next, 'utf-8');
      log(`Cargo.toml 版本已同步 → ${version}`, 'success');
      changed = true;
    }
  }

  return changed;
};

// ========== 前端流水线 ==========
/** 执行 npm run build（前端构建）。 */
const buildFrontend = () => {
  execOrFail('npm run build', { cwd: ROOT_DIR }, '前端构建失败');
  log('前端构建完成', 'success');
};

/**
 * 对 dist 执行 JS 混淆加密（scripts/obfuscate-dist.cjs）。
 * 混淆不可重复施加：复用已有 dist 时必须跳过，否则二次混淆会膨胀并破坏自防御代码。
 * @returns {boolean} 是否成功（失败不阻断构建，使用未混淆产物）
 */
const obfuscateDist = () => {
  if (!exec('node scripts/obfuscate-dist.cjs', { cwd: ROOT_DIR })) {
    log('代码混淆失败，继续构建（使用未混淆代码）', 'warn');
    return false;
  }
  log('代码混淆完成', 'success');
  return true;
};

/**
 * 校验前端产物完整性。
 * 背景：vite 构建时会先清空 dist，若清空过程被中断（受限环境下的批量删除保护），
 * dist 会处于"index.html 还在、assets 已被删掉"的残缺状态——打包出的产物
 * 能显示加载页却加载不到任何 JS，且构建不会报错。
 * @returns {boolean} 校验是否通过
 */
const verifyDist = () => {
  const assetsDir = path.join(DIST_DIR, 'assets');
  const indexHtml = path.join(DIST_DIR, 'index.html');

  if (!fs.existsSync(indexHtml)) {
    log('dist/index.html 不存在，请先执行 npm run build', 'error');
    return false;
  }
  if (!fs.existsSync(assetsDir)) {
    log('dist/assets 不存在 —— 前端产物残缺（构建可能被中断），请删除 dist 后重新 npm run build', 'error');
    return false;
  }
  const jsFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
  if (jsFiles.length === 0) {
    log('dist/assets 下没有任何 JS 产物 —— 前端产物残缺，请删除 dist 后重新 npm run build', 'error');
    return false;
  }
  log(`前端产物校验通过（assets 下 ${jsFiles.length} 个 JS 文件）`, 'success');
  return true;
};

// ========== 目录工具 ==========
/**
 * 递归列出目录下所有文件的相对路径（用于逐文件同步/比对）。
 * @returns {string[]} 相对 base 的路径数组
 */
const walkRelFiles = (dir, base = dir, out = []) => {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkRelFiles(full, base, out);
    else out.push(path.relative(base, full));
  }
  return out;
};

/**
 * 计算目录内容指纹（相对路径 + 文件内容）。
 * 用途：同步前后各算一次，判断包内 web 资源是否真的变了——
 * 只有确认"资源变了却没产出新包"才是真异常。
 * @returns {string} sha1 指纹
 */
const hashDir = (dir) => {
  const hash = require('crypto').createHash('sha1');
  for (const rel of walkRelFiles(dir).sort()) {
    hash.update(rel.replace(/\\/g, '/'));
    try {
      hash.update(fs.readFileSync(path.join(dir, rel)));
    } catch {
      hash.update('unreadable');
    }
  }
  return hash.digest('hex');
};

// ========== 受限删除环境保护 ==========
/**
 * 探测是否处于注入了 safe-delete shim 的受管环境。
 * 该 shim 接管 fs.rm / rmSync / unlink(Sync) / rmdir(Sync)：
 * 单次删除的文件数超过阈值（实测 500）即抛 SAFE_DELETE_BULK_CONFIRM_REQUIRED。
 * @returns {boolean} true = 当前进程被 shim 接管
 */
const isSafeDeleteShimActive = () => {
  const markers = ['safe-delete', 'SAFE_DELETE', 'wrappedRmSync', 'checkBulkDeleteGuard', 'tryTrash'];
  const hooked = (fn) => {
    if (typeof fn !== 'function') return false;
    try {
      const src = fn.toString();
      return markers.some((m) => src.includes(m));
    } catch {
      return false;
    }
  };
  return hooked(fs.rmSync) || hooked(fs.rm) || hooked(fs.unlinkSync) || hooked(fs.unlink);
};

/**
 * 探测当前环境是否会拦截递归删除（受限 fs 保护）。
 * @returns {boolean} true = 删除正常
 */
const probeDeleteCapability = () => {
  const probeDir = path.join(require('os').tmpdir(), `build-probe-${process.pid}`);
  try {
    fs.mkdirSync(path.join(probeDir, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(probeDir, 'sub', 'a.txt'), 'probe');
    fs.rmSync(probeDir, { recursive: true, force: true });
    return true;
  } catch (e) {
    log(`受限环境检测：递归删除被拦截 (${e.message})`, 'warn');
    try {
      if (fs.existsSync(probeDir)) fs.rmSync(probeDir, { recursive: true, force: true });
    } catch { /* 清理失败无碍，残留仅在临时目录 */ }
    return false;
  }
};

// ========== Go 交叉编译 ==========
/** 取 Go 源码（.go/.mod/.sum）中最新文件修改时间，用于增量判断。 */
const newestGoSourceMtime = (rootDir) => {
  let newest = 0;
  const walk = (d) => {
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) {
        // resource 为运行数据（db/头像等），vendor/node_modules 非本机源码，均不参与增量判断
        if (e.name === 'vendor' || e.name === 'node_modules' || e.name === 'resource') continue;
        walk(full);
      } else if (/\.(go|mod|sum)$/.test(e.name)) {
        const mt = fs.statSync(full).mtimeMs;
        if (mt > newest) newest = mt;
      }
    }
  };
  walk(rootDir);
  return newest;
};

/** 构造交叉编译所需的环境变量。 */
const goBuildEnv = (target) => {
  const env = { ...process.env };
  env.GOROOT = GO_TOOL_DIR;
  env.GOCACHE = path.join(ROOT_DIR, '.tools', 'gocache');
  env.GOPATH = path.join(ROOT_DIR, '.tools', 'gopath');
  env.GOPROXY = 'https://goproxy.cn,direct';
  env.CGO_ENABLED = '0';
  env.GOOS = target.goos;
  env.GOARCH = target.goarch;
  if (target.goarm) env.GOARM = target.goarm;
  else delete env.GOARM;
  const goBinDir = path.join(GO_TOOL_DIR, 'bin');
  env.PATH = `${goBinDir};${env.PATH}`;
  env.Path = env.PATH;
  return env;
};

/**
 * 交叉编译 Go 服务到 Android 多 ABI（产物放入 jniLibs/<abi>）。
 * 统一了原先 yyb-go / proxy-tunnel-go 两份几乎相同的实现。
 * 非致命：单个 ABI 编译失败不阻断其他 ABI；工具链缺失时沿用已有 .so。
 *
 * arm64-v8a 用 GOOS=android；其余 ABI 的 android 目标强制要求 cgo，
 * 改用 GOOS=linux 编译纯 Go 静态二进制（Android 为 Linux 内核，可直接运行）。
 *
 * @param {object} options
 * @param {string} options.srcDir Go 源码目录
 * @param {Array<{abi:string,goos:string,goarch:string,goarm?:string}>} options.targets ABI 目标列表
 * @param {(abi: string) => string} options.soPathOf 产物 .so 路径
 * @param {string} [options.packagePath='.'] go build 的包路径
 * @param {string} options.label 服务中文名（用于日志）
 * @param {string} options.soName 产物文件名（用于日志）
 * @returns {boolean} 是否存在至少一个可用的 .so
 */
const crossCompileGoForAndroid = ({ srcDir, targets, soPathOf, packagePath = '.', label, soName }) => {
  if (!fs.existsSync(srcDir)) {
    log(`缺少 ${label} 源码（${path.relative(ROOT_DIR, srcDir)}），APK 将不内置${label}`, 'warn');
    return false;
  }
  const srcMtime = newestGoSourceMtime(srcDir);
  const goExe = goExePath();
  const toolchainOk = fs.existsSync(goExe);

  if (!toolchainOk) {
    log(`未找到便携 Go 工具链（.tools/go），${label} 无法编译，将沿用已有 ${soName}`, 'warn');
  }

  let builtOrExisting = 0;
  for (const t of targets) {
    const soPath = soPathOf(t.abi);
    // 增量判断：.so 比源码新则跳过，节省构建时间
    if (fs.existsSync(soPath) && fs.statSync(soPath).mtimeMs >= srcMtime) {
      const sizeMB = (fs.statSync(soPath).size / 1024 / 1024).toFixed(1);
      log(`${soName} [${t.abi}] 已是最新 (${sizeMB} MB)，跳过编译`, 'success');
      builtOrExisting++;
      continue;
    }
    if (!toolchainOk) {
      if (fs.existsSync(soPath)) {
        log(`${soName} [${t.abi}] 工具链缺失，沿用已有产物`, 'warn');
        builtOrExisting++;
      } else {
        log(`${soName} [${t.abi}] 工具链缺失且无已有产物，该 ABI 不内置`, 'warn');
      }
      continue;
    }

    log(`交叉编译${label} [${t.abi}] (GOOS=${t.goos} GOARCH=${t.goarch}) ...`, 'info');
    fs.mkdirSync(path.dirname(soPath), { recursive: true });

    try {
      execSync(`"${goExe}" build -ldflags "-s -w" -o "${soPath}" ${packagePath}`, {
        stdio: 'inherit',
        cwd: srcDir,
        env: goBuildEnv(t),
      });
      const sizeMB = (fs.statSync(soPath).size / 1024 / 1024).toFixed(1);
      log(`${soName} [${t.abi}] 交叉编译完成 (${sizeMB} MB)`, 'success');
      builtOrExisting++;
    } catch (error) {
      if (fs.existsSync(soPath)) {
        log(`[${t.abi}] 交叉编译失败，沿用已有 ${soName} (${error.message})`, 'warn');
        builtOrExisting++;
      } else {
        log(`[${t.abi}] 交叉编译失败且无已有 ${soName}: ${error.message}`, 'error');
      }
    }
  }

  if (builtOrExisting === 0) {
    log(`所有 ABI 均无可用 ${soName}，APK 将不内置${label}`, 'warn');
    return false;
  }
  log(`${label}内置完成：${builtOrExisting}/${targets.length} 个 ABI`, 'success');
  return true;
};

module.exports = {
  // 路径
  ROOT_DIR,
  PACKAGE_JSON_PATH,
  VERSION_JSON_PATH,
  TAURI_CONF_PATH,
  DIST_DIR,
  GO_TOOL_DIR,
  goExePath,
  // 日志
  colors,
  log,
  logStep,
  sleep,
  // 参数
  parseFlags,
  // 命令
  exec,
  execOrFail,
  // 版本
  readVersion,
  syncTauriVersion,
  // 前端流水线
  buildFrontend,
  obfuscateDist,
  verifyDist,
  // 目录工具
  walkRelFiles,
  hashDir,
  // 受限环境
  isSafeDeleteShimActive,
  probeDeleteCapability,
  // Go 交叉编译
  newestGoSourceMtime,
  goBuildEnv,
  crossCompileGoForAndroid,
};
