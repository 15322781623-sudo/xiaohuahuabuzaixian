/**
 * 设备指纹生成工具
 * 优先级：Tauri 机器码 > Capacitor ANDROID_ID > 浏览器指纹
 */

const STORAGE_KEY = 'xyzw_device_id';

// ✅ 卡密版本验证：上报构建时注入的版本号（旧版本 2.32.0-2.37.0 不上报该字段，服务端据此拦截）
const APP_VERSION_CODE = typeof __APK_VERSION_CODE__ !== 'undefined' && __APK_VERSION_CODE__ ? Number(__APK_VERSION_CODE__) : 23800;

// 会话级激活缓存，避免同一页面生命周期内反复弹窗验证
let sessionActivated = false;
let sessionChecked = false;

/**
 * 检测是否在 Tauri 环境中
 */
function isTauri() {
  return typeof window !== 'undefined' && window.__TAURI__ !== undefined;
}

/**
 * 检测是否在 Capacitor (APK) 环境中
 */
function isCapacitor() {
  return typeof window !== 'undefined'
    && window.Capacitor !== undefined
    && window.Capacitor.isNativePlatform();
}

/**
 * 通过 Capacitor 原生插件获取 Android ANDROID_ID
 */
async function getCapacitorDeviceId() {
  if (!isCapacitor()) return null;
  try {
    const result = await window.Capacitor.Plugins.DeviceId.getDeviceId();
    return result.deviceId || null;
  } catch (e) {
    console.warn('[设备指纹] Capacitor 设备ID获取失败:', e.message);
    return null;
  }
}

/**
 * 通过 Tauri 获取机器唯一标识（MAC地址 + 硬盘序列号）
 * 即使清除浏览器数据也不会变化
 */
async function getTauriMachineId() {
  if (!isTauri()) return null;
  try {
    const { invoke } = window.__TAURI__.core;
    const machineId = await invoke('get_machine_id');
    return machineId;
  } catch (e) {
    console.warn('[设备指纹] Tauri 机器码获取失败:', e.message);
    return null;
  }
}

/**
 * 简单哈希字符串（djb2 算法）
 */
function hashString(str) {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash + str.charCodeAt(i)) & 0xFFFFFFFF;
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * 获取 Canvas 指纹（轻量版，只取部分特征）
 */
function getCanvasFingerprint() {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 50;
    const ctx = canvas.getContext('2d');
    if (!ctx) return 'no_canvas';

    ctx.textBaseline = 'top';
    ctx.font = '14px Arial';
    ctx.fillStyle = '#f60';
    ctx.fillRect(10, 1, 62, 20);
    ctx.fillStyle = '#069';
    ctx.fillText('xyzw_helper', 2, 15);
    ctx.fillStyle = 'rgba(102, 204, 0, 0.7)';
    ctx.fillText('xyzw_helper', 4, 17);

    const dataUrl = canvas.toDataURL();
    return hashString(dataUrl);
  } catch {
    return 'no_canvas';
  }
}

/**
 * 收集浏览器特征
 */
function collectFeatures() {
  return [
    navigator.userAgent || '',
    `${screen.width}x${screen.height}`,
    `${screen.colorDepth || 24}`,
    navigator.language || '',
    new Date().getTimezoneOffset().toString(),
    navigator.hardwareConcurrency || '0',
    getCanvasFingerprint(),
  ].join('|');
}

/**
 * 生成或获取设备 ID
 * Tauri 环境：使用机器码（MAC+硬盘序列号），清除浏览器数据不影响
 * 浏览器环境：使用浏览器特征指纹
 */
export async function getDeviceId() {
  // 优先返回已存储的设备 ID
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored) return stored;

  // Tauri 环境：使用机器码（MAC+硬盘序列号）
  if (isTauri()) {
    const machineId = await getTauriMachineId();
    if (machineId) {
      localStorage.setItem(STORAGE_KEY, machineId);
      return machineId;
    }
  }

  // Capacitor (APK) 环境：使用 ANDROID_ID
  if (isCapacitor()) {
    const androidId = await getCapacitorDeviceId();
    if (androidId) {
      localStorage.setItem(STORAGE_KEY, androidId);
      return androidId;
    }
  }

  // 浏览器环境：生成浏览器特征指纹
  const features = collectFeatures();
  const part1 = hashString(features);
  const part2 = hashString(features + Date.now().toString());
  const deviceId = `${part1}-${part2}`.toUpperCase();

  localStorage.setItem(STORAGE_KEY, deviceId);
  return deviceId;
}

/**
 * 检查当前设备是否已激活
 * ⚡ 纯本地校验：本地有激活记录即视为已激活，立即返回（不请求服务器、不等待网络）。
 *    首屏据此直接进入主界面；卡密是否被服务端重置由 revalidateActivation() 在后台异步核实。
 */
export async function isActivated() {
  try {
    console.log('[设备激活] 检查本地激活记录...');

    // 会话级缓存：本页面生命周期内已验证通过，不再重复检查
    if (sessionActivated) {
      console.log('[设备激活] 使用会话缓存，已激活');
      return true;
    }

    const data = JSON.parse(localStorage.getItem('xyzw_activated') || 'null');
    console.log('[设备激活] 本地激活记录:', data ? '有' : '无');

    // 本地没有激活记录（或卡密已被重置清除），需要输入卡密
    if (!data?.activated || !data.cardKey) {
      console.log('[设备激活] 本地无激活记录，需要输入卡密');
      return false;
    }

    sessionActivated = true;
    sessionChecked = true;
    return true;
  } catch (e) {
    console.error('[设备激活] 检查失败:', e);
    return false;
  }
}

/**
 * 后台核实激活状态（不阻塞首屏，App 启动进入主界面后异步调用）
 * ⚠️ 仅当服务端明确返回「卡密未激活 / 设备不匹配」（即卡密被重置或被其他设备占用）时，
 *    才清除本地记录并返回 false——此时调用方应弹出激活框要求重新激活。
 *    网络错误 / 超时 / 其他服务端错误：一律保留本地记录（本地优先策略，断网可用）。
 */
export async function revalidateActivation() {
  try {
    const data = JSON.parse(localStorage.getItem('xyzw_activated') || 'null');
    // 本地无记录时无需核实（isActivated 已会弹框）
    if (!data?.activated || !data.cardKey) return false;

    const deviceId = await getDeviceId();
    const WORKER_BASE = 'https://apk.xiaohuaxyzw.top';

    // ⏱ 超时保护：旧安卓 WebView（如 Android 9）弱网/握手停滞时 fetch 会无限期 pending，
    //    用手动 AbortController（不用 AbortSignal.timeout，老 WebView 不支持）。
    const CHECK_TIMEOUT_MS = 8000;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => { try { controller.abort(); } catch { /* ignore */ } }, CHECK_TIMEOUT_MS) : null;
    let resp;
    try {
      resp = await fetch(`${WORKER_BASE}/api/card/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cardKey: data.cardKey, deviceId, appVersionCode: APP_VERSION_CODE }),
        ...(controller ? { signal: controller.signal } : {}),
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
    const result = await resp.json();
    console.log('[设备激活] 后台核实响应:', result);

    if (!result.success) {
      // 卡密被重置（未激活）：清除本地记录，需要重新激活
      if (result.error?.includes('未激活')) {
        console.warn('[设备激活] 卡密已未激活（被重置），清除本地激活记录');
        localStorage.removeItem('xyzw_activated');
        sessionActivated = false;
        sessionChecked = false;
        return false;
      }
      // 设备不匹配：卡密被绑定到其他设备，清除本地记录并弹窗
      if (result.error?.includes('设备不匹配')) {
        console.warn('[设备激活] 设备不匹配，清除本地激活记录');
        localStorage.removeItem('xyzw_activated');
        sessionActivated = false;
        sessionChecked = false;
        return false;
      }
      // 其他服务端错误：本地优先，保留记录继续使用
      console.warn('[设备激活] 服务端返回其他错误，保留本地激活记录:', result.error);
      sessionActivated = true;
      sessionChecked = true;
      return true;
    }
    // 服务器验证通过
    console.log('[设备激活] 后台核实通过');
    sessionActivated = true;
    sessionChecked = true;
    return true;
  } catch (error) {
    // 网络错误 / 超时：本地优先，保留记录继续使用（不阻塞、不弹框）
    const hint = isDnsHijackError(error)
      ? '（疑似 DNS 劫持：证书主机名不匹配，请检查网络或开启系统私人 DNS）'
      : '';
    console.warn('[设备激活] 后台核实失败（网络/超时），保留本地激活记录:', error.message || error, hint);
    sessionActivated = true;
    sessionChecked = true;
    return true;
  }
}

/**
 * 保存激活状态
 */
export async function saveActivation(cardKey) {
  const deviceId = await getDeviceId();
  const data = {
    activated: true,
    cardKey: cardKey.toUpperCase().trim(),
    deviceId,
    activatedAt: new Date().toISOString(),
  };
  localStorage.setItem('xyzw_activated', JSON.stringify(data));
  sessionActivated = true;
  sessionChecked = true;
}

/**
 * 清除激活状态（用于调试或重新激活）
 */
export function clearActivation() {
  localStorage.removeItem('xyzw_activated');
  sessionActivated = false;
  sessionChecked = false;
}

/**
 * 重置会话级激活缓存（用于重新校验）
 */
export function resetActivationSessionCache() {
  sessionActivated = false;
  sessionChecked = false;
}

// DNS 劫持特征：网络被透明劫持到第三方服务器后，证书/主机名校验会以这些关键字报错
// 例：APK 端 `Hostname apk.xiaohuaxyzw.top not verified: certificate ... subjectAltNames`
//     浏览器 `net::ERR_CERT_AUTHORITY_INVALID` / `SSLHandshakeException`
const DNS_HIJACK_KEYWORDS = [
  'not verified',
  'subjectaltnames',
  'hostname',
  'certificate',
  'certification path',
  'trust anchor',
  'err_cert',
  'sslhandshake',
  'neterr_cert',
];

/**
 * 判断网络错误是否为「DNS 劫持」导致（证书 / 主机名校验失败）
 * 用于把原生报错转换成可读提示，避免用户误判为服务端故障
 * @param {unknown} error Error 对象、字符串或任意异常值
 * @returns {boolean}
 */
export function isDnsHijackError(error) {
  if (!error) return false;
  const text = [
    typeof error === 'string' ? error : '',
    error.message,
    error.name,
    error.cause?.message,
    error.stack,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (!text) return false;
  return DNS_HIJACK_KEYWORDS.some((keyword) => text.includes(keyword));
}
