/**
 * 设备指纹生成工具
 * 优先级：Tauri 本机稳定设备码（app_data/machine-id）> Capacitor ANDROID_ID > 浏览器确定性指纹
 */

const STORAGE_KEY = 'xyzw_device_id';

// ✅ 本机安装实例 ID：只在本地生成、绝不参与云端快照同步。
//    deviceId 会被旧版云同步连同 xyzw_activated 一起带到别的设备，导致两边都判为「同一设备」；
//    实例 ID 是每次安装独立生成的随机值，可据此判断激活记录是否真由这台设备产生。
const LOCAL_INSTANCE_KEY = 'xyzw_local_instance_id';

// ✅ 设备码归属标记：记录「这个 xyzw_device_id 是哪次安装写入的」。
//    云端配置快照（旧版云同步会上传 xyzw_device_id/xyzw_activated）恢复后，
//    本机缓存里会留下别的设备的设备码，浏览器环境又没有硬件 ID 可对比，
//    只能靠归属标记 + 浏览器指纹前缀判断这个缓存值是否真由本机生成。
const DEVICE_OWNER_KEY = 'xyzw_device_owner_instance';

// ✅ 被判定为「非本机」而丢弃的旧设备码备份（仅本地，不上云，便于排查）
const DEVICE_LEGACY_KEY = 'xyzw_device_id_legacy';

// ✅ 服务端按设备码返回的卡密快照：Worker 不可达时用本地记录兜底展示（仅本机，不上云）
const CARD_KEY_CACHE_KEY = 'xyzw_card_key_cache';

// ✅ 卡密版本验证：上报构建时注入的版本号（旧版本 2.32.0-2.37.0 不上报该字段，服务端据此拦截）
export const APP_VERSION_CODE = typeof __APK_VERSION_CODE__ !== 'undefined' && __APK_VERSION_CODE__ ? Number(__APK_VERSION_CODE__) : 23800;

// 方案1：更新服务版本门禁下限（>= 此值的版本为「新版本类型」，激活需更新服务有效）
// 与 worker.js MIN_UPDATE_SERVICE_CODE 保持一致；当前版本 2.60.0（26000）起正式启用
const MIN_UPDATE_SERVICE_CODE = 26000; // v2.60.0

// 会话级激活缓存，避免同一页面生命周期内反复弹窗验证
let sessionActivated = false;
let sessionChecked = false;

// 最近一次设备码的信任来源（诊断用）：
// owner=本机实例写入 / activation=本机激活记录 / fingerprint=同机旧版生成 / regenerated=刚重新生成 / platform=本机硬件 ID
let lastDeviceIdTrust = '';

/**
 * 检测是否在 Tauri 环境中
 */
function isTauri() {
  if (typeof window === 'undefined') return false;
  // Tauri v2 在 withGlobalTauri 关闭时只注入 __TAURI_INTERNALS__，
  // 没有 window.__TAURI__。旧判定只看 __TAURI__ 会把 EXE 误判成浏览器，
  // 从而退化为「浏览器指纹 + 随机时间戳」设备码，清缓存后每次都要重新激活。
  return window.__TAURI_INTERNALS__ !== undefined || window.__TAURI__ !== undefined;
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
 * 通过 Tauri 获取本机稳定设备码。
 * 值持久化在 app_data/machine-id（Rust 侧），与 WebView2 的 localStorage / Cookie 分离，
 * 清浏览器数据、profile 重建都不会变化。
 * 首次调用把当前 localStorage 里的设备码传给 Rust 沿用，老用户无需重置卡密。
 */
async function getTauriMachineId() {
  if (!isTauri()) return null;
  try {
    let existing = null;
    try { existing = localStorage.getItem(STORAGE_KEY); } catch { /* ignore */ }
    // 用 @tauri-apps/api/core 的 invoke，不依赖 withGlobalTauri 注入的 window.__TAURI__.core
    const { invoke } = await import('@tauri-apps/api/core');
    const machineId = await invoke('get_machine_id', { existing: existing || null });
    const id = machineId == null ? '' : String(machineId).trim();
    return id || null;
  } catch (e) {
    console.warn('[设备指纹] Tauri 稳定设备码获取失败，回退本机指纹:', e?.message || e);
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

/** 读取本地激活记录（不做归属校验） */
const readActivationRaw = () => {
  try {
    return JSON.parse(localStorage.getItem('xyzw_activated') || 'null');
  } catch {
    return null;
  }
};

// ✅ Cookie 兜底：EXE / APK 里 localStorage 写满或被清理时，设备码还能从 Cookie 恢复，
//    避免每次启动都重新生成设备码、导致已激活记录反复失效（每次打开都要重新激活）。
const DEVICE_COOKIE_KEY = 'xyzw_did';

const readDeviceCookie = () => {
  try {
    const m = String(document?.cookie || '').match(/(?:^|;\s*)xyzw_did=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  } catch {
    return '';
  }
};

const writeDeviceCookie = (deviceId) => {
  try {
    const expires = new Date(Date.now() + 400 * 86400000).toUTCString();
    document.cookie = `${DEVICE_COOKIE_KEY}=${encodeURIComponent(deviceId)}; expires=${expires}; path=/; SameSite=Lax`;
  } catch { /* ignore */ }
};

/** 写入设备码并打上本机归属标记（写盘失败时明确告警：会导致每次启动换码） */
const claimDeviceId = (deviceId, instanceId) => {
  try {
    localStorage.setItem(STORAGE_KEY, deviceId);
    if (instanceId) localStorage.setItem(DEVICE_OWNER_KEY, instanceId);
  } catch (e) {
    console.error('[设备指纹] 设备码写入本地失败（localStorage 可能已满），本次会话内仍会保持同一设备码:', e?.message || e);
  }
  writeDeviceCookie(deviceId);
};

/**
 * 判断缓存里的设备码能否继续使用，返回依据：
 * - owner：本机实例写过这个值（正常路径）
 * - activation：本地激活记录属于本机实例
 * - adopted：来源不明确但沿用缓存值（默认）
 * 空字符串仅表示「该值已被判定为外来并丢弃过」，需要重新生成。
 *
 * ⚠️ 关键取舍：不再因为「浏览器指纹前缀变化」就重生成设备码。
 *    指纹（UA / 分辨率 / canvas）在 EXE 或系统升级后可能变化，一旦重生成，
 *    已激活记录会因 deviceId 不匹配被清掉，表现为「每次打开都要重新激活」。
 *    云端带入的设备码改由 applySnapshot 精确处理（恢复时与快照携带值相同则丢弃重生成）。
 */
const getDeviceIdTrust = (stored, instanceId) => {
  let owner = null;
  try { owner = localStorage.getItem(DEVICE_OWNER_KEY); } catch { /* ignore */ }
  if (owner && instanceId && owner === instanceId) return 'owner';

  const activation = readActivationRaw();
  if (activation?.localInstanceId && instanceId && activation.localInstanceId === instanceId) {
    return 'activation';
  }
  if (activation?.deviceId && activation.deviceId === stored) return 'activation';

  // 该值正是上次被判外来并丢弃的：别再认领回来
  try {
    const legacy = JSON.parse(localStorage.getItem(DEVICE_LEGACY_KEY) || 'null');
    if (legacy?.deviceId && legacy.deviceId === stored) return '';
  } catch { /* ignore */ }

  return 'adopted';
};

/** 备份被丢弃的旧设备码（仅供排查，绝不参与设备码计算） */
const backupLegacyDeviceId = (deviceId) => {
  try {
    localStorage.setItem(DEVICE_LEGACY_KEY, JSON.stringify({
      deviceId,
      replacedAt: new Date().toISOString(),
    }));
  } catch { /* ignore */ }
};

/** 进程内设备码缓存：避免同一次会话里反复计算/重复生成（写盘失败时尤其重要） */
let cachedDeviceId = '';

/**
 * 生成或获取设备 ID
 * Tauri 环境：使用 Rust 侧持久化在 app_data/machine-id 的本机稳定码，清除浏览器数据不影响
 * Capacitor 环境：使用 ANDROID_ID；这两种环境每次都与本机 ID 比对，防止缓存被跨设备串入
 * 浏览器环境：使用确定性浏览器特征指纹；已有缓存值优先沿用，清除数据后重新生成仍是同一个值
 */
export async function getDeviceId() {
  if (cachedDeviceId) return cachedDeviceId;
  let stored = null;
  try { stored = localStorage.getItem(STORAGE_KEY); } catch { /* ignore */ }
  // ✅ localStorage 里没有设备码时先用 Cookie 兜底恢复（配额写满 / 被清理场景），
  //    否则每次启动都会生成新设备码，导致已激活记录不断失效
  if (!stored) {
    const fromCookie = readDeviceCookie();
    if (fromCookie) {
      stored = fromCookie;
      try { localStorage.setItem(STORAGE_KEY, fromCookie); } catch { /* ignore */ }
      console.warn('[设备指纹] 本地设备码缺失，已从 Cookie 恢复:', fromCookie);
    }
  }
  const instanceId = getLocalInstanceId();

  // ✅ 原生存环境有本机稳定 ID 时以它为准（EXE 走 Rust 侧 machine-id 文件）：
  //    云端快照/备份可能把别的设备的 xyzw_device_id 带过来，若直接返回缓存，
  //    新设备会被当成旧设备（激活码校验全部误判为「设备匹配」）。
  //    该文件与 WebView2 localStorage 分离，清浏览器数据后仍会读回同一个码。
  if (isTauri() || isCapacitor()) {
    const platformId = isTauri() ? await getTauriMachineId() : await getCapacitorDeviceId();
    if (platformId) {
      if (stored && stored !== platformId) {
        console.warn('[设备指纹] 缓存设备ID与本机硬件ID不一致（疑似云端快照串入），已按本机校正');
      }
      claimDeviceId(platformId, instanceId);
      lastDeviceIdTrust = 'platform';
      cachedDeviceId = platformId;
      return platformId;
    }
  }

  // 浏览器环境 / 原生 ID 获取失败：已有缓存值优先沿用（不再因为指纹变化就重生成）
  if (stored) {
    const trust = getDeviceIdTrust(stored, instanceId);
    if (trust) {
      // 老记录补上归属标记，后续不再重复判断
      try { if (instanceId) localStorage.setItem(DEVICE_OWNER_KEY, instanceId); } catch { /* ignore */ }
      lastDeviceIdTrust = trust;
      cachedDeviceId = stored;
      return stored;
    }
    // 该值已被判定为外来（云端配置带入）并丢弃过，重新生成
    console.warn('[设备指纹] 缓存设备码已被判定为外来，重新生成本机设备码:', stored);
    backupLegacyDeviceId(stored);
  }

  // 浏览器环境：生成浏览器特征指纹
  // ✅ 不再把 Date.now() 混进设备码：清除浏览器数据 / profile 重建后重新生成时
  //    仍得到同一个值，避免「清一次数据就换一次设备码 → 每次都要重新激活」。
  const features = collectFeatures();
  const part1 = hashString(features);
  const part2 = hashString(`${features}|xyzw-device-v2|${part1}`);
  const deviceId = `${part1}-${part2}`.toUpperCase();

  claimDeviceId(deviceId, instanceId);
  lastDeviceIdTrust = 'regenerated';
  cachedDeviceId = deviceId;
  return deviceId;
}

/** 诊断：最近一次设备码的信任来源（owner / activation / adopted / regenerated / platform） */
export function getDeviceIdTrustSource() {
  return lastDeviceIdTrust;
}

/** 诊断：被判定为外来的旧设备码备份（没有则为 null） */
export function getLegacyDeviceId() {
  try {
    const raw = localStorage.getItem(DEVICE_LEGACY_KEY);
    return raw ? JSON.parse(raw)?.deviceId || null : null;
  } catch {
    return null;
  }
}

/**
 * 强制重新生成本机设备码（用于设备码被云端配置带偏、确认不是本机的情况）。
 * ⚠️ 换码后旧激活记录会失效，需要重新激活（必要时先重置卡密）。
 * EXE 端必须同步重置 Rust 侧 app_data/machine-id，否则下次 getDeviceId()
 * 会把同一个稳定码读回来，「重新生成」形同无效。
 */
export async function resetDeviceId() {
  try {
    const old = localStorage.getItem(STORAGE_KEY);
    if (old) backupLegacyDeviceId(old);
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(DEVICE_OWNER_KEY);
  } catch { /* ignore */ }
  try {
    document.cookie = `${DEVICE_COOKIE_KEY}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  } catch { /* ignore */ }
  if (isTauri()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('reset_machine_id');
    } catch (e) {
      console.warn('[设备指纹] 重置本机稳定设备码失败:', e?.message || e);
    }
  }
  cachedDeviceId = '';
  clearActivation();
  return getLocalInstanceId();
}

/**
 * 获取（或首次生成）本机安装实例 ID。
 * 该值不上传云端、恢复快照时也不会被覆盖；只有清除本地数据才会重新生成，
 * 而那时 xyzw_activated 同样会被清掉，不会额外误伤已激活用户。
 */
export function getLocalInstanceId() {
  try {
    const stored = localStorage.getItem(LOCAL_INSTANCE_KEY);
    if (stored) return stored;
    const id = (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    localStorage.setItem(LOCAL_INSTANCE_KEY, id);
    return id;
  } catch {
    return '';
  }
}

/**
 * 读取本地激活记录（本地优先）。
 * 只要存在有效记录就视为已激活；设备码 / 实例 ID 不一致时只就地修正，不丢弃、不要求重新激活。
 * 跨设备串入由云同步上传/恢复端的黑名单隔离，用户需要换卡时走手动「重新激活」入口。
 */
export async function getLocalActivationForThisDevice() {
  let data = null;
  try {
    data = JSON.parse(localStorage.getItem('xyzw_activated') || 'null');
  } catch { /* 损坏记录按未激活处理 */ }
  if (!data?.activated || !data.cardKey) {
    // ✅ 自愈：旧版「更新服务查询」用 || '{}' 把激活记录覆盖成残缺对象时，
    //    从本机卡密缓存重建，避免用户被迫重新输入卡密。
    //    该缓存由服务端按设备码返回时写入，且属于云同步黑名单（不会跨设备串入）；
    //    clearActivation() 会一并清掉它，所以用户主动解除绑定不会被自动恢复。
    try {
      const cached = JSON.parse(localStorage.getItem(CARD_KEY_CACHE_KEY) || 'null');
      if (cached?.cardKey) {
        const repaired = {
          activated: true,
          cardKey: String(cached.cardKey).toUpperCase().trim(),
          localInstanceId: getLocalInstanceId(),
          activatedAt: cached.savedAt || new Date().toISOString(),
        };
        if (cached.deviceId) repaired.deviceId = cached.deviceId;
        if (cached.updateServiceExpireAt) repaired.updateServiceExpireAt = cached.updateServiceExpireAt;
        localStorage.setItem('xyzw_activated', JSON.stringify(repaired));
        console.warn('[设备激活] 本地激活记录残缺，已按本机卡密缓存自动修复（无需重新激活）');
        data = repaired;
      }
    } catch { /* ignore */ }
  }
  if (!data?.activated || !data.cardKey) return null;

  // ✅ 本地优先：只要本地存在激活记录就视为已激活。
  //    设备码 / 安装实例 ID 对不上时只记录日志并就地修正，绝不清除记录，
  //    否则设备码稍有变化就会「每次打开都强制重新激活」。
  //    跨设备串入已由云同步上传 / 恢复端的黑名单隔离，用户仍有手动「重新激活」入口。
  const instanceId = getLocalInstanceId();
  let currentDeviceId = null;
  try {
    currentDeviceId = await getDeviceId();
  } catch (e) {
    // ✅ 设备码获取失败不能让「本地有激活记录」被判成未激活（否则首屏弹重新激活框）
    console.warn('[设备激活] 设备码获取失败，按本地激活记录放行:', e?.message || e);
    return data;
  }
  // ✅ 旧版云同步曾把「别的设备」上的 xyzw_activated 整条上传到云端配置，旧设备恢复后
  //    会凭空多出一条激活记录。这类记录的特征是：没有本机安装实例 ID（localInstanceId），
  //    且设备码缺失或与本机设备码不符（如快照里的 308692C7-5D0044BD 在本机后端查不到）。
  //    判定为外部串入后直接清除，避免从未激活过的设备一直显示别人的激活码。
  //    注意：本版本自己写入的激活记录必带 localInstanceId，不会被误清。
  const foreignLegacyRecord = !data.localInstanceId
    && (!data.deviceId || (!!currentDeviceId && data.deviceId !== currentDeviceId));
  if (foreignLegacyRecord) {
    console.warn('[设备激活] 检测到外部串入的激活记录（无本机实例ID且设备码不匹配），已清除:', data.cardKey);
    clearActivation();
    return null;
  }

  const deviceChanged = !!(data.deviceId && currentDeviceId && data.deviceId !== currentDeviceId);
  const instanceChanged = !!(data.localInstanceId && instanceId && data.localInstanceId !== instanceId);
  if (deviceChanged || instanceChanged) {
    console.warn('[设备激活] 本地身份与激活记录不一致，已按本机修正（不强制重新激活）:', {
      deviceChanged,
      instanceChanged,
      cardKey: data.cardKey,
    });
  }
  if (deviceChanged || instanceChanged || !data.deviceId || !data.localInstanceId) {
    try {
      if (currentDeviceId) data.deviceId = currentDeviceId;
      if (instanceId) data.localInstanceId = instanceId;
      localStorage.setItem('xyzw_activated', JSON.stringify(data));
    } catch { /* ignore */ }
  }
  return data;
}

/**
 * 检查当前设备是否已激活
 * ⚡ 本地校验：存在本地激活记录即视为已激活，身份字段不一致只就地修正，不请求服务器、不等待网络。
 *    首屏据此直接进入主界面；更新服务有效期由 revalidateActivation() 后台核实写回。
 */
export async function isActivated() {
  try {
    console.log('[设备激活] 检查本地激活记录...');

    // 会话级缓存：本页面生命周期内已验证通过，不再重复检查
    if (sessionActivated) {
      console.log('[设备激活] 使用会话缓存，已激活');
      return true;
    }

    const data = await getLocalActivationForThisDevice();
    console.log('[设备激活] 本设备激活记录:', data ? '有' : '无');

    // 本地没有激活记录（或记录属于其它设备 / 卡密已被重置清除），需要输入卡密
    if (!data) {
      console.log('[设备激活] 本设备无有效激活记录，需要输入卡密');
      return false;
    }

    sessionActivated = true;
    sessionChecked = true;
    return true;
  } catch (e) {
    // ✅ 本地优先：设备码生成 / localStorage 读取异常时，只要本地存在有效激活记录就放行。
    //    原实现在这里直接 return false，使 App.vue 的「检查异常按本地记录放行」兜底永远不生效，
    //    表现为「一打开、取完设备码就被弹出重新激活界面」。
    console.error('[设备激活] 检查失败（按本地记录放行）:', e);
    try {
      const raw = JSON.parse(localStorage.getItem('xyzw_activated') || 'null');
      if (raw?.activated && raw?.cardKey) {
        sessionActivated = true;
        sessionChecked = true;
        return true;
      }
    } catch { /* ignore */ }
    return false;
  }
}

/**
 * 后台核实激活状态（不阻塞首屏，App 启动进入主界面后异步调用）
 * ✅ 全程本地优先：任何服务端判定 / 网络错误都不清除本地记录、不返回 false，
 *    避免设备码或服务端绑定口径临时不一致时反复弹出激活框。
 *    仅在验证通过时把服务端权威的更新服务到期时间写回本地。
 */
export async function revalidateActivation() {
  try {
    const data = await getLocalActivationForThisDevice();
    // 本地无记录 / 记录不属于本设备时无需核实（isActivated 已会弹框）
    if (!data) return false;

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

    // ✅ 方案1：更新服务过期（新版本类型）。错误码不含"未激活"，不清除本地记录，
    // 避免已安装运行的版本被踢出；仅刷新本地 updateServiceExpireAt 并标记过期供 UI 提示续费。
    if (result.code === 'UPDATE_SERVICE_REQUIRED') {
      try {
        const data = JSON.parse(localStorage.getItem('xyzw_activated') || 'null');
        if (data) {
          if (result.updateServiceExpireAt) data.updateServiceExpireAt = result.updateServiceExpireAt;
          data.updateServiceExpired = true;
          localStorage.setItem('xyzw_activated', JSON.stringify(data));
        }
      } catch { /* ignore */ }
      sessionActivated = true;
      sessionChecked = true;
      return true;
    }

    if (!result.success) {
      // ✅ 明确「已被踢」信号：服务端返回 DEVICE_MISMATCH 表示卡密已绑定到其它设备
      //    （或已被重置），本机不再拥有该激活码使用权 → 清掉本地记录并弹激活框。
      //    这是换设备/重置后让原设备重新激活的唯一信号，与网络抖动/限流/KV 不一致严格区分，
      //    避免误删本地记录导致「每次打开都要重新激活」。
      if (result.code === 'DEVICE_MISMATCH') {
        console.warn('[设备激活] 检测到本机激活码已在其他设备使用/已被重置，清除本地激活态并重新弹激活框');
        clearActivation();
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('xyzw:activation-invalid'));
        }
        sessionActivated = false;
        sessionChecked = false;
        return false;
      }
      // ✅ 本地优先：其它服务端判定（未激活 / 卡密不存在 / 更新服务过期等）只记录告警，
      //    保留本地激活记录、不弹激活框。设备码或服务端口径临时不一致很常见。
      const invalidKeywords = ['未激活', '设备不匹配', '卡密不存在', '已绑定其他设备'];
      if (invalidKeywords.some((kw) => result.error?.includes(kw))) {
        console.warn('[设备激活] 服务端判定卡密与当前设备码不匹配（非踢出信号），按本地优先策略保留记录:', result.error);
        sessionActivated = true;
        sessionChecked = true;
        return true;
      }
      // 其他服务端错误：本地优先，保留记录继续使用
      console.warn('[设备激活] 服务端返回其他错误，保留本地激活记录:', result.error);
      sessionActivated = true;
      sessionChecked = true;
      return true;
    }
    // 服务器验证通过：写回更新服务到期时间（服务端为权威）
    console.log('[设备激活] 后台核实通过');
    try {
      const data = JSON.parse(localStorage.getItem('xyzw_activated') || 'null');
      if (data && result.updateServiceExpireAt) {
        data.updateServiceExpireAt = result.updateServiceExpireAt;
        data.updateServiceExpired = false;
        localStorage.setItem('xyzw_activated', JSON.stringify(data));
      }
    } catch { /* ignore */ }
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
export async function saveActivation(cardKey, updateServiceExpireAt = null) {
  const deviceId = await getDeviceId();
  const data = {
    activated: true,
    cardKey: cardKey.toUpperCase().trim(),
    deviceId,
    localInstanceId: getLocalInstanceId(),
    activatedAt: new Date().toISOString(),
  };
  // 方案1：若激活响应带回更新服务到期时间则一并持久化（供 isUpdateServiceActive 判断）
  if (updateServiceExpireAt) data.updateServiceExpireAt = updateServiceExpireAt;
  localStorage.setItem('xyzw_activated', JSON.stringify(data));
  sessionActivated = true;
  sessionChecked = true;
}

/**
 * 续费兑换码：用户凭码自动续期更新服务（不改变激活码）。
 * 成功后将新的到期时间写回本机激活记录，供 isUpdateServiceActive / getUpdateServiceInfo 判断。
 * 抽成共享函数，供「激活码弹窗」与「需续费拦截弹窗」复用，避免重复实现。
 */
export async function redeemUpdateService(cardKey, code) {
  const normalized = String(code || '').trim().toUpperCase().replace(/[-\s]/g, '');
  if (!normalized) throw new Error('请输入续费码');
  const WORKER_BASE = 'https://apk.xiaohuaxyzw.top';
  const resp = await fetch(`${WORKER_BASE}/api/card/update-service/redeem`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cardKey: String(cardKey || '').toUpperCase().trim(), code: normalized }),
  });
  const data = await resp.json();
  if (!data.success) throw new Error(data.error || '兑换失败');
  // ✅ 只更新到期时间，绝不改动 cardKey（激活码保持不变）
  try {
    const raw = JSON.parse(localStorage.getItem('xyzw_activated') || 'null');
    if (raw?.activated && raw.cardKey) {
      raw.updateServiceExpireAt = data.updateServiceExpireAt;
      raw.updateServiceExpired = false;
      localStorage.setItem('xyzw_activated', JSON.stringify(raw));
    }
  } catch { /* ignore */ }
  return data;
}

/**
 * 保存服务端按设备码返回的卡密快照（离线兜底用）
 */
export function saveCardKeyCache(info) {
  try {
    localStorage.setItem(CARD_KEY_CACHE_KEY, JSON.stringify({
      cardKey: String(info?.cardKey || '').toUpperCase().trim(),
      deviceId: info?.deviceId || null,
      updateServiceExpireAt: info?.updateServiceExpireAt || null,
      updateServiceActive: !!info?.updateServiceActive,
      savedAt: new Date().toISOString(),
    }));
  } catch { /* ignore */ }
}

/** 读取属于本设备的卡密缓存；换设备/换设备码后旧缓存一律不显示 */
export function getCardKeyCache(deviceId) {
  try {
    const raw = JSON.parse(localStorage.getItem(CARD_KEY_CACHE_KEY) || 'null');
    if (!raw?.cardKey) return null;
    if (deviceId && raw.deviceId && raw.deviceId !== deviceId) return null;
    return raw;
  } catch {
    return null;
  }
}

export function clearCardKeyCache() {
  try { localStorage.removeItem(CARD_KEY_CACHE_KEY); } catch { /* ignore */ }
}

/**
 * 清除激活状态（用于调试或重新激活）
 */
export function clearActivation() {
  localStorage.removeItem('xyzw_activated');
  clearCardKeyCache();
  sessionActivated = false;
  sessionChecked = false;
}

/**
 * 换设备 / 串号时手动解除本设备绑定的激活码。
 * ⚠️ 只清激活记录，绝不删除 xyzw_device_id：
 *    EXE / 浏览器没有硬件 ID，设备码一旦被删会重新随机生成，导致同一台设备
 *    每次打开弹窗设备码都变（服务端永远查不到、反复弹激活框）。
 *    本机实例 ID 同样保留，它是本机身份而非激活凭证。
 */
export function clearActivationForRebind() {
  clearActivation();
  return getLocalInstanceId();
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

/**
 * 方案1：判断当前激活码的更新服务是否在有效期内（读取本地缓存，服务端为权威校核）
 * @returns {boolean}
 */
export function isUpdateServiceActive() {
  try {
    const data = JSON.parse(localStorage.getItem('xyzw_activated') || 'null');
    if (!data?.updateServiceExpireAt) return false;
    return new Date(data.updateServiceExpireAt).getTime() > Date.now();
  } catch {
    return false;
  }
}

/**
 * 方案1：获取本地缓存的更新服务信息（到期时间、是否有效、当前版本是否需更新服务）
 * @returns {{ expireAt: string|null, active: boolean, required: boolean }}
 */
export function getUpdateServiceInfo() {
  try {
    const data = JSON.parse(localStorage.getItem('xyzw_activated') || 'null');
    const expire = data?.updateServiceExpireAt || null;
    return {
      expireAt: expire,
      active: expire ? new Date(expire).getTime() > Date.now() : false,
      required: APP_VERSION_CODE >= MIN_UPDATE_SERVICE_CODE,
    };
  } catch {
    return { expireAt: null, active: false, required: APP_VERSION_CODE >= MIN_UPDATE_SERVICE_CODE };
  }
}
