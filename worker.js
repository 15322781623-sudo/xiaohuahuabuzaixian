
// ==================== 配置 ====================
const GITHUB_REPO = '15322781623-sudo/xiaohuahuabuzaixian';
const GITHUB_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

// GitHub 下载加速代理
const GITHUB_PROXY_LIST = [
  'https://ghfast.top/',
  'https://gh-proxy.com/',
  'https://mirror.ghproxy.com/',
];

// 静态兜底配置（R2 和 GitHub 都失败时使用）
const FALLBACK_CONFIG = {
  latestVersion: "2.38.0",
  versionCode: 23800,
  // R2 直连下载（最快最稳）
  downloadUrl: `https://xyzw-apk-updater.15322781623.workers.dev/api/apk/download`,
  // GitHub 原始链接作为备选
  downloadUrlOriginal: `https://github.com/${GITHUB_REPO}/releases/latest/download/肝王之王.apk`,
  changelog: "v2.38.0: 竞技场阵容切换集成 & 全量导出导入v2.5 & 定时任务执行记录修复（2.32.0-2.37.0版本必须更新到本版本才能继续使用）",
  minVersionCode: 23800,
  forceUpdate: true,
};

// ==================== 卡密系统工具函数 ====================

/**
 * 生成随机卡密
 * 格式：XXXX-XXXX-XXXX-XXXX（16位大写字母数字）
 */
function generateCardKey() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const segments = [];
  for (let s = 0; s < 4; s++) {
    let segment = '';
    for (let i = 0; i < 4; i++) {
      segment += chars[Math.floor(Math.random() * chars.length)];
    }
    segments.push(segment);
  }
  return segments.join('-');
}

/**
 * 从 KV 读取卡密数据
 */
async function getCard(kv, cardKey) {
  if (!kv) return null;
  try {
    const raw = await kv.get(`card:${cardKey}`);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (e) {
    console.error('[卡密] 读取失败:', e.message);
    return null;
  }
}

// ==================== 高频读接口降载 ====================

/** Worker isolate 内短时缓存：同一参数的高频读接口不再反复读 KV */
const SHORT_CACHE_TTL_MS = 30000;
const shortCache = new Map();
const cacheGet = (key) => {
  const hit = shortCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > SHORT_CACHE_TTL_MS) { shortCache.delete(key); return null; }
  return hit.value;
};
const cacheSet = (key, value) => {
  if (shortCache.size > 500) shortCache.clear();
  shortCache.set(key, { at: Date.now(), value });
};
const cacheClear = () => shortCache.clear();

/** 卡密列表缓存：原来每次 list 要读全部 2400+ 张卡，命中缓存后只需 1 次 KV 读 */
const LIST_CACHE_KEY = 'card_list_cache';
const LIST_CACHE_TTL_MS = 60000;

/** deviceId -> [cardKey] 反向索引：by-device 常态只需 2 次读，不再全表扫描 */
const DEVMAP_PREFIX = 'devmap:';
const readDevMap = async (kv, deviceId) => {
  try {
    const raw = await kv.get(DEVMAP_PREFIX + deviceId);
    if (raw === null || raw === undefined) return null;
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : null;
  } catch { return null; }
};
const writeDevMap = async (kv, deviceId, keys) => {
  try { await kv.put(DEVMAP_PREFIX + deviceId, JSON.stringify(keys)); } catch (e) {
    console.error('[卡密/devmap] 写入失败:', e.message);
  }
};

/** 卡密状态变更时同步维护旧/新设备的反向索引 */
const syncDevMapOnSave = async (kv, cardKey, prev, next) => {
  const prevId = prev?.status === 'activated' ? prev.deviceId : null;
  const nextId = next?.status === 'activated' ? next.deviceId : null;
  if (prevId && prevId !== nextId) {
    const keys = await readDevMap(kv, prevId);
    if (keys) await writeDevMap(kv, prevId, keys.filter((k) => k !== cardKey));
  }
  if (nextId && nextId !== prevId) {
    const keys = (await readDevMap(kv, nextId)) || [];
    if (!keys.includes(cardKey)) await writeDevMap(kv, nextId, [...keys, cardKey]);
  }
};

/**
 * 卡密摘要（写入 KV metadata）：列表接口直接从 kv.list 读取，避免逐张 get。
 * 注意：Cloudflare KV metadata 上限 1024 字节，这里只保留列表展示需要的精简字段。
 */
function buildCardMeta(data) {
  const expire = computeUpdateServiceExpire(data);
  return {
    status: data.status || 'unused',
    createdAt: data.createdAt || null,
    deviceId: data.deviceId || null,
    activatedAt: data.activatedAt || null,
    resetCount: data.resetCount || 0,
    lastResetAt: data.lastResetAt || null,
    updateServiceExpireAt: expire.getTime() > 0 ? expire.toISOString() : null,
  };
}

/**
 * 保存卡密数据到 KV，并同步索引 / 反向索引 / 缓存
 */
async function saveCard(kv, cardKey, data) {
  if (!kv) throw new Error('CARD_KV 未绑定');
  const prev = await getCard(kv, cardKey);
  await kv.put(`card:${cardKey}`, JSON.stringify(data), { metadata: buildCardMeta(data) });
  await addCardToIndex(kv, cardKey);
  await syncDevMapOnSave(kv, cardKey, prev, data);
  // 写操作后立即失效所有短时缓存，避免后台/客户端读到旧状态
  cacheClear();
  try { await kv.delete(LIST_CACHE_KEY); } catch { /* ignore */ }
}

/**
 * 读取卡密列表（旧卡只读分页，绝不回写）：
 * - 有 metadata 的卡：kv.list 一次带出（每页 1000 个 key，2400 张卡 3 次子请求）。
 * - 早期写入、没有 metadata 的卡：按 offset 分页 get 返回，不回写 metadata。
 *   ⚠️ Cloudflare KV 免费版每天只有 1000 次写，自动回填 2400 张会瞬间耗尽写额度，
 *      导致激活/续费/重置全部 500，因此列表保持只读。
 * - 全部旧卡读完后才写 1 次列表缓存（legacyOffset=-1 表示完整）。
 */
const LIST_META_BATCH = 600;

async function getCachedCardList(kv, offset = 0) {
  const start = Math.max(0, Number(offset) || 0);

  // 只有完整列表才命中缓存（offset=0 时）
  if (start === 0) {
    try {
      const raw = await kv.get(LIST_CACHE_KEY);
      if (raw) {
        const cached = JSON.parse(raw);
        if (cached?.at && Date.now() - cached.at < LIST_CACHE_TTL_MS
            && Array.isArray(cached.cards) && cached.legacyOffset === -1) {
          return { cards: cached.cards, metaPending: 0, nextOffset: 0 };
        }
      }
    } catch { /* 缓存损坏则重新扫描 */ }
  }

  const metaCards = [];
  const legacyKeys = [];
  let cursor;
  try {
    do {
      const page = await kv.list({ prefix: 'card:', cursor });
      for (const k of page.keys) {
        const cardKey = k.name.slice('card:'.length);
        if (k.metadata && typeof k.metadata === 'object' && k.metadata.status) {
          metaCards.push({ cardKey, ...k.metadata });
        } else {
          legacyKeys.push(cardKey);
        }
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
  } catch (e) {
    console.error('[卡密/list] 扫描 card: 失败:', e.message);
  }

  // 每轮都返回 metadata 卡（前端按 cardKey 去重合并）
  const cards = [...metaCards];
  const batch = legacyKeys.slice(start, start + LIST_META_BATCH);
  let failed = 0;
  if (batch.length) {
    const filled = await Promise.all(batch.map(async (cardKey) => {
      const data = await getCard(kv, cardKey);
      if (!data) return null;
      return { cardKey, ...buildCardMeta(data) };
    }));
    for (const c of filled) {
      if (c) cards.push(c);
      else failed++;
    }
  }

  const nextOffset = start + batch.length;
  const metaPending = Math.max(0, legacyKeys.length - nextOffset);
  if (metaPending === 0 && failed === 0 && cards.length > 0) {
    // 完整列表：写 1 次缓存（免费版写额度很紧，这里只写一次）
    try { await kv.put(LIST_CACHE_KEY, JSON.stringify({ at: Date.now(), cards, legacyOffset: -1 })); } catch { /* ignore */ }
  }
  return { cards, metaPending, nextOffset };
}

/**
 * 全量扫描真实卡密 key（绕过单值索引，作为列表的权威兜底来源）
 */
async function listAllCardKeys(kv) {
  const keys = [];
  try {
    let cursor;
    do {
      const page = await kv.list({ prefix: 'card:', cursor });
      for (const k of page.keys) {
        if (k.name.startsWith('card:')) keys.push(k.name.slice('card:'.length));
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
  } catch (e) {
    console.error('[卡密] 全量扫描 card: 失败:', e.message);
  }
  return keys;
}

/**
 * 获取卡密索引列表
 */
async function getCardIndex(kv) {
  if (!kv) return [];
  try {
    const raw = await kv.get('card_index');
    if (!raw) return [];
    return JSON.parse(raw);
  } catch (e) {
    console.error('[卡密] 读取索引失败:', e.message);
    return [];
  }
}

/**
 * 添加卡密到索引
 */
async function addCardToIndex(kv, cardKey) {
  try {
    const index = await getCardIndex(kv);
    if (!index.includes(cardKey)) {
      index.push(cardKey);
      await kv.put('card_index', JSON.stringify(index));
    }
  } catch (e) {
    console.error('[卡密] 更新索引失败:', e.message);
  }
}

/**
 * 从索引中移除卡密
 */
async function removeCardFromIndex(kv, cardKey) {
  try {
    const index = await getCardIndex(kv);
    const newIndex = index.filter(k => k !== cardKey);
    if (newIndex.length !== index.length) {
      await kv.put('card_index', JSON.stringify(newIndex));
    }
  } catch (e) {
    console.error('[卡密] 更新索引失败:', e.message);
  }
}

/**
 * 验证管理员密码
 */
function verifyAdminPassword(password, env) {
  const adminPassword = env.CARD_ADMIN_PASSWORD;
  if (!adminPassword) {
    console.error('[卡密] 未配置 CARD_ADMIN_PASSWORD');
    return false;
  }
  return password === adminPassword;
}

/**
 * 验证当前设备是否已激活（用于管理员接口）
 */
async function verifyDeviceActivated(kv, cardKey, deviceId) {
  if (!cardKey || !deviceId) return false;
  const card = await getCard(kv, cardKey);
  if (!card || card.status !== 'activated') return false;
  return card.deviceId === deviceId;
}

// 更新服务（方案1：永久授权 + 可选年费更新）
// 首个「引入年费制」的版本号下限：>= 此值的客户端为「新版本类型」，
// 激活/校验时需额外校验更新服务有效期；< 此值的旧版本只认永久激活码，不受影响。
const MIN_UPDATE_SERVICE_CODE = 26000; // v2.60.0
const UPDATE_SERVICE_GRACE_DAYS = 30; // 存量「已激活但未记录到期时间」的卡：从查询当日起算 30 天兜底
const UPDATE_SERVICE_FREE_DAYS = 30;   // 首次激活赠送：1 个月（≈30 天），从「激活时刻」起算并写入 KV 固化
// ✅ 统一免费期：2026-11-06 起算，2026-12-06 到期（UTC+8 当日 23:59:59 → 15:59:59Z）。
//    非按激活日计算：所有「未续费/未兑换」的卡密免费有效期一律到此固定日期；
//    已续费/兑换的卡以其自身 updateServiceExpireAt 为准，不在此调整范围内。
const FREE_PERIOD_END_ISO = '2026-12-06T15:59:59.000Z';

// 永久卡：兑换后「更新服务到期」固定到 2999-12-01 当天结束（UTC+8 23:59:59 → 15:59:59Z）。
// 不参与「顺延 / 从今天起算」逻辑，也不受当前时间影响；前端只显示日期，即 2999/12/01。
const PERMANENT_EXPIRE_ISO = '2999-12-01T15:59:59.000Z';

/**
 * 计算卡密的更新服务到期时间
 * - 已显式设置 updateServiceExpireAt：直接用（运营 grant / 续费 / 兑换写入）——「已续费兑换的不调整」
 * - 未设置（未续费/未兑换）：统一免费期到 2026-12-06（不按激活日计算）
 * 调用方需用 getTime() > 0 判断有效性，避免把 1970 年当到期时间返回给前端。
 */
function computeUpdateServiceExpire(card) {
  if (card && card.updateServiceExpireAt) {
    const d = new Date(card.updateServiceExpireAt);
    if (!isNaN(d.getTime())) return d;
  }
  // 非按激活日：所有未续费/未兑换的卡密免费有效期统一到 2026-12-06
  return new Date(FREE_PERIOD_END_ISO);
}

/**
 * 仅对「已激活但完全没有到期时间」的卡补一次免费月并落库；**已有到期值一律不动**（避免改坏真实到期 / 历史数据）。
 * 规则与 computeUpdateServiceExpire 一致：激活日+30 若仍未来则用它（日期稳定），否则用「今天+30」。
 * 只补「缺失」这一种情况，天然幂等，不会每天累加，也不会产生「打开列表就写库」的副作用。
 */
async function persistGraceIfMissing(cardKv, cardKey, card) {
  if (!card || card.status !== 'activated' || card.updateServiceExpireAt) return;
  card.updateServiceExpireAt = FREE_PERIOD_END_ISO;
  await saveCard(cardKv, cardKey, card);
}

/**
 * 计算续费/兑换的起始基准时间（毫秒）：
 * 直接在「当前到期时间」基础上顺延 —— 免费赠送的 1 个月也计入时长
 * （年卡 = 免费 30 天 + 360 天 ≈ 13 个月，月卡同理叠加）。
 * 已过期 / 无到期时间：以「激活时间 + 免费月」为起点（免费月尚未来则计入），无激活时间则从今天起算。
 */
function computeRenewalBaseMs(card) {
  const hasExpire = card.updateServiceExpireAt && !isNaN(new Date(card.updateServiceExpireAt).getTime());
  const curExpire = hasExpire ? new Date(card.updateServiceExpireAt).getTime() : 0;
  if (curExpire > Date.now()) return curExpire;        // 仍在有效期内：顺延
  if (!hasExpire) {
    const freeEnd = new Date(FREE_PERIOD_END_ISO).getTime();
    if (freeEnd > Date.now()) return freeEnd;          // 未续费卡：免费期未过，从免费截止日顺延
  }
  return Date.now();
}

/**
 * 按「日历」延长 N 个月：12-06 + 12 个月 = 次年 12-06（而不是按 360 天算成 12-01）。
 * 对月末溢出做收敛（如 1-31 + 1 月 → 2 月最后一天）。
 */
function addCalendarMonths(baseMs, months) {
  const d = new Date(baseMs);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const daysInTarget = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, daysInTarget));
  return d.getTime();
}

/**
 * 方案1：为卡密延长更新服务（时长服务端写死，防前端篡改）
 * plan: 'month'→1 个月，'year'→12 个月（均按日历，跨年同月同日）；未到期则顺延，已过期则从今天起算
 *       'permanent'→直接固定到 2999-12-01（永久卡，不参与顺延）
 * 返回新的到期时间（ISO 字符串）
 */
async function applyUpdateServiceRenewal(cardKv, cardKey, plan) {
  const card = await getCard(cardKv, cardKey);
  if (!card) throw new Error('卡密不存在');
  // 永久卡：直接固定到 2999-12-01，不能走日历月顺延（否则会从 2999 再加 1 月/1 年）
  if (plan === 'permanent') {
    card.updateServiceExpireAt = PERMANENT_EXPIRE_ISO;
    await saveCard(cardKv, cardKey, card);
    return card.updateServiceExpireAt;
  }
  const addMonths = plan === 'year' ? 12 : 1;
  const base = computeRenewalBaseMs(card);
  card.updateServiceExpireAt = new Date(addCalendarMonths(base, addMonths)).toISOString();
  await saveCard(cardKv, cardKey, card);
  return card.updateServiceExpireAt;
}

/**
 * 当前版本是否需要更新服务（版本门禁）
 */
function isUpdateServiceRequired(clientVersionCode) {
  return Number(clientVersionCode) >= MIN_UPDATE_SERVICE_CODE;
}

// 缓存
let _cachedVersionInfo = null;
let _cacheTime = 0;
const CACHE_TTL = 5 * 60 * 1000; // 5分钟缓存

/**
 * 从 R2 获取版本信息（优先）
 * R2 中存储 version.json 文件，包含版本元数据
 */
async function getVersionFromR2(env) {
  if (!env.APK_BUCKET) return null;
  
  try {
    const obj = await env.APK_BUCKET.get('version.json');
    if (!obj) return null;
    
    const data = await obj.json();
    console.log('[版本] R2 返回:', data.latestVersion);
    return {
      ...data,
      downloadUrl: data.downloadUrl || FALLBACK_CONFIG.downloadUrl,
      downloadUrlOriginal: data.downloadUrlOriginal || FALLBACK_CONFIG.downloadUrlOriginal,
      source: 'r2',
    };
  } catch (e) {
    console.error('[版本] R2 读取失败:', e.message);
    return null;
  }
}

/**
 * 从 GitHub Releases API 获取版本信息（备选）
 */
async function getVersionFromGitHub(env) {
  try {
    const headers = {
      'Accept': 'application/vnd.github.v3+json',
      'User-Agent': 'xyzw-apk-updater-worker',
    };
    if (env?.GITHUB_TOKEN) {
      headers['Authorization'] = `token ${env.GITHUB_TOKEN}`;
    }
    const resp = await fetch(GITHUB_API, { headers });
    if (!resp.ok) throw new Error(`GitHub API returned ${resp.status}`);

    const release = await resp.json();
    const tagName = release.tag_name || '';
    const versionName = tagName.replace(/^v/, '');
    const parts = versionName.split('.').map(Number);
    const versionCode = (parts[0] || 0) * 10000 + (parts[1] || 0) * 100 + (parts[2] || 0);

    const apkAsset = release.assets?.find(a => a.name.endsWith('.apk'));
    const downloadUrl = apkAsset?.browser_download_url
      || `https://github.com/${GITHUB_REPO}/releases/download/${tagName}/肝王之王.apk`;

    let changelog = release.body || '';
    changelog = changelog.replace(/^##\s+.*\n?/, '').trim() || versionName;

    console.log('[版本] GitHub 返回:', versionName);
    return {
      latestVersion: versionName,
      versionCode,
      downloadUrl: GITHUB_PROXY_LIST[0] + downloadUrl,
      downloadUrlOriginal: downloadUrl,
      changelog,
      minVersionCode: FALLBACK_CONFIG.minVersionCode,
      forceUpdate: FALLBACK_CONFIG.forceUpdate,
      source: 'github',
      publishedAt: release.published_at,
    };
  } catch (e) {
    console.error('[版本] GitHub API 失败:', e.message);
    return null;
  }
}

/**
 * 获取最新版本信息（R2 优先 → GitHub 备选 → 兜底配置）
 */
async function getVersionInfo(env) {
  // 检查缓存
  if (_cachedVersionInfo && Date.now() - _cacheTime < CACHE_TTL) {
    return _cachedVersionInfo;
  }

  // 1. 优先从 R2 获取
  let info = await getVersionFromR2(env);
  
  // 2. R2 失败则从 GitHub 获取
  if (!info) {
    info = await getVersionFromGitHub(env);
  }
  
  // 3. 都失败则使用兜底配置
  if (!info) {
    info = { ...FALLBACK_CONFIG, source: 'fallback' };
    console.log('[版本] 使用兜底配置:', info.latestVersion);
  }

  // 缓存
  _cachedVersionInfo = info;
  _cacheTime = Date.now();
  
  return info;
}

// ==================== 云端配置同步（登录 + 全量配置上云） ====================

/** 生成随机 hex 字符串 */
function randomHex(bytes) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** SHA-256 hex */
async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

function cloudJsonResp(obj, status, corsHeaders) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

/** 通过 Authorization Bearer apiToken 反查用户名 */
async function authCloudUser(env, request) {
  const auth = request.headers.get('Authorization') || '';
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  const apiToken = m[1].trim();
  const username = await env.CARD_KV.get(`cloudauthtoken:${apiToken}`);
  return username || null;
}

// ==================== 云端配置存储：R2 主存储（CFG_BUCKET），KV 兜底 + 懒迁移 ====================
const CFG_R2_KEY = (username) => `cloudcfg/${username}`;
const CFG_KV_KEY = (username) => `cloudcfg:${username}`;

// ---------- 多设备快照：R2 key = cloudcfg/{username}/dev/{device} ----------
const CFG_SNAPSHOT_PREFIX = (username) => `cloudcfg/${username}/dev/`;
const sanitizeDeviceName = (device) => String(device || '').trim();
const isValidDeviceName = (d) => /^[\u4e00-\u9fa5A-Za-z0-9_-]{1,20}$/.test(d);
const isReservedDeviceName = (d) => d === '默认配置' || d === 'default';

// ---------- 云端配置设备身份键清洗 ----------
// 旧版客户端会把本机 xyzw_activated / xyzw_device_id 等整条写进云端配置，
// 导致其它设备（尤其是从未激活过的旧设备）恢复配置后凭空出现别人的激活码与设备码。
// 服务端兜底：上传时剔除（阻止旧版继续污染），读取时也剔除（自愈历史脏快照）。
const CLOUD_DEVICE_KEY_PATTERN = /^xyzw_(activated|device_id|device_id_legacy|device_owner_instance|local_instance_id|card_key_cache)$/i;
const isCloudDeviceKey = (key) =>
  typeof key === 'string' &&
  (CLOUD_DEVICE_KEY_PATTERN.test(key) || key.startsWith('card_reset_records_'));

/** 从云端配置 data 中剔除设备身份键，返回被剔除的键名（无则空数组） */
function stripCloudDeviceKeys(data) {
  const removed = [];
  if (!data || typeof data !== 'object') return removed;
  Object.keys(data).forEach((key) => {
    if (isCloudDeviceKey(key)) {
      delete data[key];
      removed.push(key);
    }
  });
  return removed;
}

/** 清洗已序列化的整份配置串（含 {updatedAt,data}）。不含设备键时原样返回，避免无谓解析。 */
function sanitizeCloudCfgRaw(raw) {
  if (typeof raw !== 'string' || raw.indexOf('"xyzw_') === -1) return raw;
  try {
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== 'object' || !obj.data || typeof obj.data !== 'object') return raw;
    if (stripCloudDeviceKeys(obj.data).length === 0) return raw;
    return JSON.stringify(obj);
  } catch { return raw; }
}

/** 读取配置序列化串：先读 R2；未命中回退 KV 并懒迁移到 R2（迁移后删除 KV 副本释放额度） */
async function getCloudCfgRaw(env, username) {
  const bucket = env.CFG_BUCKET;
  if (bucket) {
    try {
      const obj = await bucket.get(CFG_R2_KEY(username));
      if (obj) return await obj.text();
    } catch { /* R2 异常回退 KV */ }
  }
  const raw = await env.CARD_KV.get(CFG_KV_KEY(username));
  if (raw && bucket) {
    try {
      await bucket.put(CFG_R2_KEY(username), raw);
      await env.CARD_KV.delete(CFG_KV_KEY(username));
    } catch { /* 迁移失败保留 KV，下次重试 */ }
  }
  return raw;
}

/** 写入配置：写 R2 并清理 KV 旧副本；未绑定 R2 时回退 KV */
async function putCloudCfgRaw(env, username, serialized) {
  if (env.CFG_BUCKET) {
    await env.CFG_BUCKET.put(CFG_R2_KEY(username), serialized);
    try { await env.CARD_KV.delete(CFG_KV_KEY(username)); } catch { /* ignore */ }
  } else {
    await env.CARD_KV.put(CFG_KV_KEY(username), serialized);
  }
}

/** 删除配置：R2 与 KV 同时清理 */
async function deleteCloudCfg(env, username) {
  try { if (env.CFG_BUCKET) await env.CFG_BUCKET.delete(CFG_R2_KEY(username)); } catch { /* ignore */ }
  try { await env.CARD_KV.delete(CFG_KV_KEY(username)); } catch { /* ignore */ }
}

/** 读取指定设备快照（「默认配置」为旧版单配置别名） */
async function getCloudCfgSnapshot(env, username, device) {
  if (device === '默认配置') return await getCloudCfgRaw(env, username);
  if (!env.CFG_BUCKET) return null;
  try {
    const obj = await env.CFG_BUCKET.get(CFG_SNAPSHOT_PREFIX(username) + device);
    return obj ? await obj.text() : null;
  } catch { return null; }
}

/** 写入指定设备快照 */
async function putCloudCfgSnapshot(env, username, device, serialized, updatedAt) {
  if (!env.CFG_BUCKET) throw new Error('CFG_BUCKET 未绑定');
  await env.CFG_BUCKET.put(CFG_SNAPSHOT_PREFIX(username) + device, serialized, {
    customMetadata: { updatedAt: updatedAt || '' },
  });
}

/** 删除指定设备快照（「默认配置」为旧版单配置别名） */
async function deleteCloudCfgSnapshot(env, username, device) {
  if (device === '默认配置') { await deleteCloudCfg(env, username); return; }
  try { if (env.CFG_BUCKET) await env.CFG_BUCKET.delete(CFG_SNAPSHOT_PREFIX(username) + device); } catch { /* ignore */ }
}

/** 列出全部设备快照（含旧版单配置作为「默认配置」），按更新时间倒序 */
async function listCloudCfgSnapshots(env, username) {
  const list = [];
  if (env.CFG_BUCKET) {
    try {
      const page = await env.CFG_BUCKET.list({ prefix: CFG_SNAPSHOT_PREFIX(username) });
      // 并发处理对象元数据。旧快照缺失 customMetadata.updatedAt 时改用 R2 对象的
      // uploaded 上传时间兜底（性能优化）：旧实现为取一个时间戳会 get() 下载完整
      // 正文（快照最大 20MB）再解析 JSON，管理员后台列出全部用户时极其缓慢。
      const metas = await Promise.all(page.objects.map(async (obj) => {
        let updatedAt = (obj.customMetadata && obj.customMetadata.updatedAt) || '';
        if (!updatedAt) {
          try { updatedAt = obj.uploaded ? new Date(obj.uploaded).toISOString() : ''; } catch { /* ignore */ }
        }
        return { name: obj.key.slice(CFG_SNAPSHOT_PREFIX(username).length), updatedAt, size: obj.size };
      }));
      list.push(...metas);
    } catch { /* ignore */ }
  }
  // 旧版单配置兼容：作为「默认配置」快照展示
  try {
    const legacy = await getCloudCfgRaw(env, username);
    if (legacy) {
      let updatedAt = '';
      try { updatedAt = JSON.parse(legacy).updatedAt || ''; } catch { /* ignore */ }
      list.push({ name: '默认配置', updatedAt, size: legacy.length, legacy: true });
    }
  } catch { /* ignore */ }
  list.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  return list;
}

/** 云端配置同步路由；非 /api/cloud/* 返回 null 交给后续路由 */
async function handleCloudApi(request, env, url, corsHeaders) {
  const path = url.pathname;
  if (!path.startsWith('/api/cloud/')) return null;
  const kv = env.CARD_KV;
  if (!kv) return cloudJsonResp({ error: 'KV 未绑定' }, 500, corsHeaders);

  // 注册
  if (path === '/api/cloud/register' && request.method === 'POST') {
    let body;
    try { body = await request.json(); } catch { return cloudJsonResp({ error: '请求体格式错误' }, 400, corsHeaders); }
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    if (!/^[a-zA-Z0-9_\u4e00-\u9fa5]{3,20}$/.test(username)) {
      return cloudJsonResp({ error: '用户名需为3-20位（中文/字母/数字/下划线）' }, 400, corsHeaders);
    }
    if (password.length < 6) return cloudJsonResp({ error: '密码至少6位' }, 400, corsHeaders);
    // 重复用户名校验（大小写不敏感，防止 Admin/admin 重复注册）
    const lowerName = username.toLowerCase();
    let dupFound = false;
    {
      let cursor;
      do {
        const page = await kv.list({ prefix: 'clouduser:', cursor });
        for (const k of page.keys) {
          if (k.name.slice('clouduser:'.length).toLowerCase() === lowerName) { dupFound = true; break; }
        }
        cursor = page.list_complete ? undefined : page.cursor;
      } while (cursor && !dupFound);
    }
    if (dupFound) return cloudJsonResp({ error: '用户名已存在（不区分大小写）' }, 400, corsHeaders);
    const salt = randomHex(16);
    const hash = await sha256Hex(salt + password);
    const apiToken = randomHex(32);
    await kv.put(`clouduser:${username}`, JSON.stringify({ salt, hash, apiToken, createdAt: new Date().toISOString(), approved: false }));
    await kv.put(`cloudauthtoken:${apiToken}`, username);
    return cloudJsonResp({ apiToken, username, approved: false }, 200, corsHeaders);
  }

  // 登录
  if (path === '/api/cloud/login' && request.method === 'POST') {
    let body;
    try { body = await request.json(); } catch { return cloudJsonResp({ error: '请求体格式错误' }, 400, corsHeaders); }
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    let userKey = `clouduser:${username}`;
    let raw = await kv.get(userKey);
    if (!raw) {
      // 大小写不敏感：找回实际注册的用户名
      const lowerName = username.toLowerCase();
      let cursor;
      lookup: do {
        const page = await kv.list({ prefix: 'clouduser:', cursor });
        for (const k of page.keys) {
          if (k.name.slice('clouduser:'.length).toLowerCase() === lowerName) { userKey = k.name; break lookup; }
        }
        cursor = page.list_complete ? undefined : page.cursor;
      } while (cursor);
      if (userKey !== `clouduser:${username}`) raw = await kv.get(userKey);
    }
    if (!raw) return cloudJsonResp({ error: '用户名或密码错误' }, 401, corsHeaders);
    let user;
    try { user = JSON.parse(raw); } catch { return cloudJsonResp({ error: '账号数据损坏' }, 500, corsHeaders); }
    const hash = await sha256Hex(user.salt + password);
    if (hash !== user.hash) return cloudJsonResp({ error: '用户名或密码错误' }, 401, corsHeaders);
    let hasConfig = false;
    let configUpdatedAt = null;
    let configs = [];
    try { configs = await listCloudCfgSnapshots(env, username); } catch { /* ignore */ }
    if (configs.length > 0) {
      hasConfig = true;
      configUpdatedAt = configs[0].updatedAt || null;
    }
    return cloudJsonResp({ apiToken: user.apiToken, username, hasConfig, configUpdatedAt, configs, approved: !!user.approved }, 200, corsHeaders);
  }

  // 修改密码（需登录，验证旧密码）
  if (path === '/api/cloud/change-password' && request.method === 'POST') {
    const username = await authCloudUser(env, request);
    if (!username) return cloudJsonResp({ error: '未登录或登录已失效' }, 401, corsHeaders);
    let body;
    try { body = await request.json(); } catch { return cloudJsonResp({ error: '请求体格式错误' }, 400, corsHeaders); }
    const oldPassword = String(body.oldPassword || '');
    const newPassword = String(body.newPassword || '');
    if (newPassword.length < 6) return cloudJsonResp({ error: '新密码至少6位' }, 400, corsHeaders);
    const raw = await kv.get(`clouduser:${username}`);
    if (!raw) return cloudJsonResp({ error: '账号不存在' }, 404, corsHeaders);
    let user;
    try { user = JSON.parse(raw); } catch { return cloudJsonResp({ error: '账号数据损坏' }, 500, corsHeaders); }
    const oldHash = await sha256Hex(user.salt + oldPassword);
    if (oldHash !== user.hash) return cloudJsonResp({ error: '旧密码错误' }, 401, corsHeaders);
    user.salt = randomHex(16);
    user.hash = await sha256Hex(user.salt + newPassword);
    await kv.put(`clouduser:${username}`, JSON.stringify(user));
    return cloudJsonResp({ ok: true }, 200, corsHeaders);
  }

  // 配置读取/上传/快照列表（需登录）
  if (path === '/api/cloud/config' || path === '/api/cloud/config-list') {
    const username = await authCloudUser(env, request);
    if (!username) return cloudJsonResp({ error: '未登录或登录已失效' }, 401, corsHeaders);
    // 授权校验：未授权账号禁止上传/下载
    let approved = false;
    try {
      const uRaw = await kv.get(`clouduser:${username}`);
      if (uRaw) approved = !!JSON.parse(uRaw).approved;
    } catch { /* ignore */ }
    if (!approved) return cloudJsonResp({ error: '账号未授权，请联系管理员在云端后台开通后重试' }, 403, corsHeaders);

    // 多设备快照列表
    if (request.method === 'GET' && path === '/api/cloud/config-list') {
      const configs = await listCloudCfgSnapshots(env, username);
      return cloudJsonResp({ configs }, 200, corsHeaders);
    }

    const device = sanitizeDeviceName(url.searchParams.get('device') || '');

    if (request.method === 'GET') {
      if (!device) {
        // 兼容旧客户端：返回最近更新的一份快照
        const configs = await listCloudCfgSnapshots(env, username);
        if (!configs.length) return cloudJsonResp({ error: '云端暂无配置' }, 404, corsHeaders);
        const raw = await getCloudCfgSnapshot(env, username, configs[0].name);
        if (!raw) return cloudJsonResp({ error: '云端暂无配置' }, 404, corsHeaders);
        return new Response(sanitizeCloudCfgRaw(raw), { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      }
      const raw = await getCloudCfgSnapshot(env, username, device);
      if (!raw) return cloudJsonResp({ error: '该设备配置不存在' }, 404, corsHeaders);
      return new Response(sanitizeCloudCfgRaw(raw), { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    if (request.method === 'PUT') {
      if (!isValidDeviceName(device)) {
        return cloudJsonResp({ error: '设备名需为1-20位（中文/字母/数字/_/-）' }, 400, corsHeaders);
      }
      if (isReservedDeviceName(device)) {
        return cloudJsonResp({ error: '该设备名为保留名称，请换一个' }, 400, corsHeaders);
      }
      let body;
      try {
        // 支持 gzip 二进制上传（含 BIN 数据的快照较大，压缩后传输），兼容旧版纯 JSON
        if ((request.headers.get('X-Cfg-Encoding') || '').toLowerCase() === 'gzip') {
          const buf = await request.arrayBuffer();
          const text = await new Response(
            new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))
          ).text();
          body = JSON.parse(text);
        } else {
          body = await request.json();
        }
      } catch { return cloudJsonResp({ error: '请求体格式错误' }, 400, corsHeaders); }
      if (!body || typeof body.data !== 'object' || body.data === null) {
        return cloudJsonResp({ error: '缺少配置数据' }, 400, corsHeaders);
      }
      // ✅ 兜底清洗：旧版客户端仍会把 xyzw_activated / xyzw_device_id 上传上来，
      //    这里统一剔除，确保云端配置里永远不会存下别人的激活码与设备码。
      const strippedDeviceKeys = stripCloudDeviceKeys(body.data);
      if (strippedDeviceKeys.length) {
        console.warn(`[云配置] 已剔除设备身份键（用户 ${username} / 设备 ${device}）:`, strippedDeviceKeys.join(', '));
      }
      const payload = { updatedAt: new Date().toISOString(), data: body.data };
      const serialized = JSON.stringify(payload);
      if (serialized.length > 20 * 1024 * 1024) {
        return cloudJsonResp({ error: '配置大小超过20MB限制' }, 413, corsHeaders);
      }
      await putCloudCfgSnapshot(env, username, device, serialized, payload.updatedAt);
      return cloudJsonResp({ updatedAt: payload.updatedAt }, 200, corsHeaders);
    }

    if (request.method === 'DELETE') {
      if (!device) return cloudJsonResp({ error: '缺少设备名' }, 400, corsHeaders);
      await deleteCloudCfgSnapshot(env, username, device);
      return cloudJsonResp({ ok: true }, 200, corsHeaders);
    }
  }

  // ==================== 云端账号后台（管理员） ====================
  if (path.startsWith('/api/cloud/admin/')) {
    const adminPwd = request.headers.get('X-Admin-Password');
    if (!verifyAdminPassword(adminPwd, env)) {
      return cloudJsonResp({ error: '管理员密码错误' }, 403, corsHeaders);
    }

    // 仅验证管理员密码（登录用，瞬时返回，不做任何 KV/R2 读取）
    if (path === '/api/cloud/admin/verify' && request.method === 'GET') {
      return cloudJsonResp({ ok: true }, 200, corsHeaders);
    }

    // 账号列表 + 数据存入情况
    // 性能优化：此前对每个用户串行执行 kv.get + R2 list + 旧版回源，用户多时
    // 全部存储往返逐个排队，管理员登录要等几十秒。现改为：先分页列出用户名，
    // 再用并发池（8 并发）统一拉取资料与配置统计，总耗时 ≈ 最慢一批而非所有用户之和。
    if (path === '/api/cloud/admin/users' && request.method === 'GET') {
      // 1) 分页收集全部用户名
      const usernames = [];
      let cursor;
      do {
        const page = await kv.list({ prefix: 'clouduser:', cursor });
        for (const k of page.keys) usernames.push(k.name.slice('clouduser:'.length));
        cursor = page.list_complete ? undefined : page.cursor;
      } while (cursor);

      // 2) 限制并发数的 map（避免一次性打满子请求配额）
      const mapLimit = async (items, limit, fn) => {
        const results = new Array(items.length);
        let next = 0;
        const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
          while (next < items.length) {
            const i = next++;
            results[i] = await fn(items[i], i);
          }
        });
        await Promise.all(workers);
        return results;
      };

      // 3) 并发拉取每个用户的资料 + 配置统计
      const users = await mapLimit(usernames, 8, async (uname) => {
        let user = {};
        try { user = JSON.parse(await kv.get(`clouduser:${uname}`)) || {}; } catch { /* ignore */ }
        let hasConfig = false;
        let configUpdatedAt = null;
        let configSize = 0;
        let configKeys = 0;
        try {
          const cfgs = await listCloudCfgSnapshots(env, uname);
          hasConfig = cfgs.length > 0;
          configKeys = cfgs.length; // 快照（设备）数
          configSize = cfgs.reduce((s, c) => s + (c.size || 0), 0);
          configUpdatedAt = cfgs[0]?.updatedAt || null;
        } catch { /* ignore */ }
        return {
          username: uname,
          createdAt: user.createdAt || null,
          approved: !!user.approved,
          hasConfig,
          configUpdatedAt,
          configSize,
          configKeys,
        };
      });

      users.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
      return cloudJsonResp({ users }, 200, corsHeaders);
    }

    // 查看某账号完整配置
    if (path === '/api/cloud/admin/config' && request.method === 'GET') {
      const uname = url.searchParams.get('username') || '';
      if (!uname) return cloudJsonResp({ error: '缺少 username 参数' }, 400, corsHeaders);
      const device = sanitizeDeviceName(url.searchParams.get('device') || '');
      if (device) {
        const raw = await getCloudCfgSnapshot(env, uname, device);
        if (!raw) return cloudJsonResp({ error: '该设备配置不存在' }, 404, corsHeaders);
        return new Response(sanitizeCloudCfgRaw(raw), { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      }
      const cfgs = await listCloudCfgSnapshots(env, uname);
      if (!cfgs.length) return cloudJsonResp({ error: '该账号云端暂无配置' }, 404, corsHeaders);
      const raw = await getCloudCfgSnapshot(env, uname, cfgs[0].name);
      if (!raw) return cloudJsonResp({ error: '该账号云端暂无配置' }, 404, corsHeaders);
      return new Response(sanitizeCloudCfgRaw(raw), { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    // 授权/取消授权账号
    if (path === '/api/cloud/admin/approve' && request.method === 'POST') {
      let body;
      try { body = await request.json(); } catch { return cloudJsonResp({ error: '请求体格式错误' }, 400, corsHeaders); }
      const uname = String(body.username || '').trim();
      if (!uname) return cloudJsonResp({ error: '缺少 username 参数' }, 400, corsHeaders);
      const raw = await kv.get(`clouduser:${uname}`);
      if (!raw) return cloudJsonResp({ error: '账号不存在' }, 404, corsHeaders);
      let user;
      try { user = JSON.parse(raw); } catch { return cloudJsonResp({ error: '账号数据损坏' }, 500, corsHeaders); }
      user.approved = !!body.approved;
      await kv.put(`clouduser:${uname}`, JSON.stringify(user));
      return cloudJsonResp({ ok: true, approved: user.approved }, 200, corsHeaders);
    }

    // 重置账号密码（不传 newPassword 则自动生成随机密码）
    if (path === '/api/cloud/admin/reset-password' && request.method === 'POST') {
      let body;
      try { body = await request.json(); } catch { return cloudJsonResp({ error: '请求体格式错误' }, 400, corsHeaders); }
      const uname = String(body.username || '').trim();
      if (!uname) return cloudJsonResp({ error: '缺少 username 参数' }, 400, corsHeaders);
      let newPassword = String(body.newPassword || '');
      if (newPassword && newPassword.length < 6) return cloudJsonResp({ error: '新密码至少6位' }, 400, corsHeaders);
      if (!newPassword) newPassword = randomHex(6); // 12位随机十六进制密码
      const raw = await kv.get(`clouduser:${uname}`);
      if (!raw) return cloudJsonResp({ error: '账号不存在' }, 404, corsHeaders);
      let user;
      try { user = JSON.parse(raw); } catch { return cloudJsonResp({ error: '账号数据损坏' }, 500, corsHeaders); }
      user.salt = randomHex(16);
      user.hash = await sha256Hex(user.salt + newPassword);
      await kv.put(`clouduser:${uname}`, JSON.stringify(user));
      return cloudJsonResp({ ok: true, newPassword }, 200, corsHeaders);
    }

    // 批量清理未授权账号（含云端配置、设备快照与凭据索引）
    if (path === '/api/cloud/admin/cleanup-unapproved' && request.method === 'POST') {
      // 1) 分页收集所有未授权用户名（记录损坏/解析失败的保守跳过，不删）
      const unapproved = [];
      let cuCursor;
      do {
        const page = await kv.list({ prefix: 'clouduser:', cursor: cuCursor });
        for (const k of page.keys) {
          try {
            const u = JSON.parse(await kv.get(k.name));
            if (!u || !u.approved) unapproved.push(k.name.slice('clouduser:'.length));
          } catch { /* 数据损坏：跳过，不删除 */ }
        }
        cuCursor = page.list_complete ? undefined : page.cursor;
      } while (cuCursor);

      // 2) 并发池删除（避免一次性打满子请求配额）
      const delResults = new Array(unapproved.length);
      let delNext = 0;
      const delWorkers = Array.from({ length: Math.min(8, unapproved.length) }, async () => {
        while (delNext < unapproved.length) {
          const i = delNext++;
          const uname = unapproved[i];
          try {
            const raw = await kv.get(`clouduser:${uname}`);
            if (raw) {
              try {
                const user = JSON.parse(raw);
                if (user.apiToken) await kv.delete(`cloudauthtoken:${user.apiToken}`);
              } catch { /* ignore */ }
            }
            await kv.delete(`clouduser:${uname}`);
            // 设备快照逐个删除（默认配置别名走主配置删除）
            try {
              const cfgs = await listCloudCfgSnapshots(env, uname);
              for (const c of cfgs) await deleteCloudCfgSnapshot(env, uname, c.name);
            } catch { /* ignore */ }
            await deleteCloudCfg(env, uname);
            delResults[i] = null; // 成功
          } catch (e) {
            delResults[i] = uname; // 失败：记录用户名
          }
        }
      });
      await Promise.all(delWorkers);
      const failedUsers = delResults.filter(Boolean);

      return cloudJsonResp({ ok: true, total: unapproved.length, deleted: unapproved.length - failedUsers.length, failed: failedUsers }, 200, corsHeaders);
    }

    // 导出全部云端配置备份（账号记录 + 主配置 + 设备快照）
    // 注意：配置原文即客户端加密后的密文 blob，备份文件同样不泄露明文
    if (path === '/api/cloud/admin/export' && request.method === 'GET') {
      const users = [];
      let exCursor;
      do {
        const page = await kv.list({ prefix: 'clouduser:', cursor: exCursor });
        const batch = await Promise.all(page.keys.map(async (k) => {
          const uname = k.name.slice('clouduser:'.length);
          let record = null;
          try { record = JSON.parse(await kv.get(k.name)); } catch { /* ignore */ }
          const configs = {};
          try { const main = await getCloudCfgRaw(env, uname); if (main) configs['__main__'] = main; } catch { /* ignore */ }
          try {
            const cfgs = await listCloudCfgSnapshots(env, uname);
            await Promise.all(cfgs.map(async (c) => {
              try { const raw = await getCloudCfgSnapshot(env, uname, c.name); if (raw) configs[c.name] = raw; } catch { /* ignore */ }
            }));
          } catch { /* ignore */ }
          return { username: uname, record, configs };
        }));
        users.push(...batch);
        exCursor = page.list_complete ? undefined : page.cursor;
      } while (exCursor);
      const bundle = { version: 1, exportedAt: new Date().toISOString(), users };
      return new Response(JSON.stringify(bundle), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 导入云端配置备份（覆盖同名账号的记录与配置）
    if (path === '/api/cloud/admin/import' && request.method === 'POST') {
      let body;
      try { body = await request.json(); } catch { return cloudJsonResp({ error: '请求体格式错误' }, 400, corsHeaders); }
      if (!body || !Array.isArray(body.users)) return cloudJsonResp({ error: '备份数据缺少 users 数组' }, 400, corsHeaders);
      let imported = 0;
      for (const u of body.users) {
        const uname = String(u.username || '').trim();
        if (!uname) continue;
        try {
          if (u.record) {
            await kv.put(`clouduser:${uname}`, JSON.stringify(u.record));
            if (u.record.apiToken) await kv.put(`cloudauthtoken:${u.record.apiToken}`, uname);
          }
          const configs = u.configs || {};
          for (const dev of Object.keys(configs)) {
            const raw = configs[dev];
            if (!raw) continue;
            try {
              if (dev === '__main__') await putCloudCfgRaw(env, uname, raw);
              else await putCloudCfgSnapshot(env, uname, dev, raw, '');
            } catch { /* ignore 单配置写入失败 */ }
          }
          imported++;
        } catch { /* ignore 单账号失败 */ }
      }
      return cloudJsonResp({ ok: true, imported }, 200, corsHeaders);
    }

    // 删除账号（含配置与凭据索引）
    if (path === '/api/cloud/admin/user' && request.method === 'DELETE') {
      const uname = url.searchParams.get('username') || '';
      if (!uname) return cloudJsonResp({ error: '缺少 username 参数' }, 400, corsHeaders);
      const raw = await kv.get(`clouduser:${uname}`);
      if (raw) {
        try {
          const user = JSON.parse(raw);
          if (user.apiToken) await kv.delete(`cloudauthtoken:${user.apiToken}`);
        } catch { /* ignore */ }
      }
      await kv.delete(`clouduser:${uname}`);
      await deleteCloudCfg(env, uname);
      return cloudJsonResp({ ok: true }, 200, corsHeaders);
    }
  }

  return cloudJsonResp({ error: '接口不存在' }, 404, corsHeaders);
}

// ==================== QQ 授权服务中继 ====================
// 上游地址与签名密钥只放在 Worker 环境变量里（QQ_SCAN_API_URL / QQ_SCAN_API_SECRET），
// 浏览器既不知道地址也拿不到密钥；顺带把跨域也解决掉。
// 为什么需要它：QQ 小游戏的登录 code 来自 QQ 原生 SSO 的 GetCode，
// 需要 TCP + 签名 VM，浏览器拿不到，只能由外部授权服务代劳。
const QQ_AUTH_ACTIONS = new Set(['login/qrcode', 'login/status', 'miniapp/code', 'logout']);

async function proxyQqAuth(request, env, url, corsHeaders) {
  const jsonHeaders = {
    ...corsHeaders,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  };
  const reply = (payload, status = 200) => new Response(JSON.stringify(payload), { status, headers: jsonHeaders });

  if (request.method !== 'POST') return reply({ ok: false, code: 'METHOD_NOT_ALLOWED' }, 405);

  const action = url.pathname.slice('/api/qqauth/'.length).replace(/\/+$/, '');
  if (!QQ_AUTH_ACTIONS.has(action)) return reply({ ok: false, code: 'UNKNOWN_ACTION' }, 404);

  const base = String(env.QQ_SCAN_API_URL || '').trim().replace(/\/+$/, '');
  const secret = String(env.QQ_SCAN_API_SECRET || '').trim();
  if (!base || !secret) return reply({ ok: false, code: 'SERVICE_NOT_CONFIGURED' }, 503);

  let target;
  try {
    target = new URL(`${base}/api/qq/${action}`);
  } catch {
    return reply({ ok: false, code: 'SERVICE_CONFIG_INVALID' }, 503);
  }
  if (!['http:', 'https:'].includes(target.protocol)) {
    return reply({ ok: false, code: 'SERVICE_CONFIG_INVALID' }, 503);
  }

  const body = await request.text();
  if (body.length > 8192) return reply({ ok: false, code: 'PAYLOAD_TOO_LARGE' }, 413);

  let upstream;
  try {
    upstream = await fetch(target.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        // 客户端带的同名头一律忽略，只认服务端密钥
        'X-API-Signature': secret
      },
      body: body || '{}',
      signal: AbortSignal.timeout(20000)
    });
  } catch {
    return reply({ ok: false, code: 'SERVICE_UNREACHABLE' }, 502);
  }

  const text = await upstream.text();
  // 上游挂掉时常回 HTML 错误页，别原样透给前端（前端会当成 JSON 解析失败）
  if (!/^\s*[{[]/.test(text)) {
    return reply({ ok: false, code: 'SERVICE_BAD_RESPONSE' }, 502);
  }
  return new Response(text, { status: upstream.status, headers: jsonHeaders });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    
    // CORS headers
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With, X-Admin-Password, X-Device-Id, X-Card-Key, X-Cfg-Encoding, X-Dy-Cookies, X-Tt-Passport-Aid-Sign, X-Tt-Passport-Trace-Id, X-Tt-Passport-Verify-Portrait, X-Tma-Host-Sessionid, X-Tma-Host-Deviceid',
      // 让跨域挂载（APK/EXE 指向远程 Worker）也能读到 Cookie 罐响应头
      'Access-Control-Expose-Headers': 'X-Dy-Cookies, X-Qq-Cookie, X-Qq-Location, X-Qq-Code',
    };

    // Handle OPTIONS request
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    // ==================== QQ 授权服务中继 ====================
    if (url.pathname.startsWith('/api/qqauth/')) {
      return proxyQqAuth(request, env, url, corsHeaders);
    }

    // ==================== 脚本 WebSocket 中继（网页版） ====================
    // 浏览器连同源 wss://<origin>/ws-yuanxing/<path>，由 Worker 建立到
    // wss://al.yuanxing.icu/<path> 的真实连接并双向转发，绕过浏览器跨域 Origin 限制。
    if (request.headers.get('Upgrade') === 'websocket' && url.pathname.startsWith('/ws-yuanxing')) {
      try {
        const targetPath = url.pathname.replace('/ws-yuanxing', '') || '/';
        const targetUrl = 'wss://al.yuanxing.icu' + targetPath + url.search;
        const [client, server] = Object.values(new WebSocketPair());
        server.accept();
        const upstream = new WebSocket(targetUrl);
        upstream.onopen = () => {};
        upstream.onmessage = (e) => { try { server.send(e.data); } catch (_) {} };
        upstream.onclose = () => { try { server.close(1000); } catch (_) {} };
        upstream.onerror = () => { try { server.close(1000); } catch (_) {} };
        server.onmessage = (e) => { try { upstream.send(e.data); } catch (_) {} };
        server.onclose = () => { try { upstream.close(1000); } catch (_) {} };
        return new Response(null, { status: 101, webSocket: client });
      } catch (e) {
        return new Response('WS relay error: ' + e.message, { status: 500, headers: corsHeaders });
      }
    }

    // ==================== 主游戏 WebSocket 中继（网页版 / EXE / APK 兜底） ====================
    // 与 public/_worker.js 的 /ws-agent 保持一致：wss://xxz-xyzw.hortorgames.com，
    // 微信 UA + servicewechat Origin/Referer（服务端据该 Origin 校验客户端身份）。
    if (request.headers.get('Upgrade') === 'websocket' && url.pathname.startsWith('/ws-agent')) {
      try {
        const WECHAT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36 MicroMessenger/7.0.20.1781(0x6700143B) NetType/WIFI MiniProgramEnv/Windows WindowsWechat/WMPF WindowsWechat(0x63090a13) UnifiedPCWindowsWechat(0xf2541937) XWEB/19823';
        const targetPath = url.pathname.replace('/ws-agent', '') || '/';
        const targetUrl = 'wss://xxz-xyzw.hortorgames.com' + targetPath + url.search;
        const [client, server] = Object.values(new WebSocketPair());
        server.accept();
        const upstream = new WebSocket(targetUrl, [], {
          headers: {
            'User-Agent': WECHAT_UA,
            'Origin': 'https://servicewechat.com',
            'Referer': 'https://servicewechat.com/wx0840558555a454ed/331/page-frame.html',
          },
        });
        upstream.onopen = () => {};
        upstream.onmessage = (e) => { try { server.send(e.data); } catch (_) {} };
        upstream.onclose = () => { try { server.close(1000); } catch (_) {} };
        upstream.onerror = () => { try { server.close(1000); } catch (_) {} };
        server.onmessage = (e) => { try { upstream.send(e.data); } catch (_) {} };
        server.onclose = () => { try { upstream.close(1000); } catch (_) {} };
        return new Response(null, { status: 101, webSocket: client });
      } catch (e) {
        return new Response('WS relay error: ' + e.message, { status: 500, headers: corsHeaders });
      }
    }

    // ==================== 战场域 WebSocket 中继（蟠桃/盐场战斗） ====================
    // MD wx_mini_1：战场域 Origin/Referer 按连接 host 动态对齐（不是 servicewechat.com）。
    if (request.headers.get('Upgrade') === 'websocket' && url.pathname.startsWith('/ws-battle')) {
      try {
        const WECHAT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36 MicroMessenger/7.0.20.1781(0x6700143B) NetType/WIFI MiniProgramEnv/Windows WindowsWechat/WMPF WindowsWechat(0x63090a13) UnifiedPCWindowsWechat(0xf2541937) XWEB/19823';
        const battleHost = 'xxz-xyzw-service-battle.hortorgames.com';
        const targetPath = url.pathname.replace('/ws-battle', '') || '/';
        const targetUrl = 'wss://' + battleHost + targetPath + url.search;
        const [client, server] = Object.values(new WebSocketPair());
        server.accept();
        const upstream = new WebSocket(targetUrl, [], {
          headers: {
            'User-Agent': WECHAT_UA,
            'Origin': 'https://' + battleHost,
            'Referer': 'https://' + battleHost + '/',
          },
        });
        upstream.onopen = () => {};
        upstream.onmessage = (e) => { try { server.send(e.data); } catch (_) {} };
        upstream.onclose = () => { try { server.close(1000); } catch (_) {} };
        upstream.onerror = () => { try { server.close(1000); } catch (_) {} };
        server.onmessage = (e) => { try { upstream.send(e.data); } catch (_) {} };
        server.onclose = () => { try { upstream.close(1000); } catch (_) {} };
        return new Response(null, { status: 101, webSocket: client });
      } catch (e) {
        return new Response('WS relay error: ' + e.message, { status: 500, headers: corsHeaders });
      }
    }

    // ==================== 盐场 WebSocket 中继（网页版） ====================
    // 浏览器连同源 wss://<origin>/ws-salt/<path>，由 Worker 建立到
    // wss://xxz-xyzw-new.hortorgames.com/<path> 的真实连接，并重写 UA/Origin 为
    // 微信小程序身份（与服务端「主要看 UA」校验一致），绕过浏览器禁改 UA/Origin 限制。
    if (request.headers.get('Upgrade') === 'websocket' && url.pathname.startsWith('/ws-salt')) {
      try {
        const targetPath = url.pathname.replace('/ws-salt', '') || '/';
        const targetUrl = 'wss://xxz-xyzw-new.hortorgames.com' + targetPath + url.search;
        const [client, server] = Object.values(new WebSocketPair());
        server.accept();
        const upstream = new WebSocket(targetUrl, [], {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36 MicroMessenger/7.0.20.1781(0x6700143B) NetType/WIFI MiniProgramEnv/Windows WindowsWechat/WMPF WindowsWechat(0x63090a13) UnifiedPCWindowsWechat(0xf2541937) XWEB/19823',
            // ★ 盐场是独立域名：Origin/Referer 必须与之同源（不是 servicewechat.com），
            //   否则服务端按「非官方客户端」判定并向该角色推「客户端数据异常」。
            //   与 src/utils/batch/tasksSaltField.js 的 _openNative() 保持同一口径。
            'Origin': 'https://xxz-xyzw-new.hortorgames.com',
            'Referer': 'https://xxz-xyzw-new.hortorgames.com/',
          },
        });
        upstream.onopen = () => {};
        upstream.onmessage = (e) => { try { server.send(e.data); } catch (_) {} };
        upstream.onclose = () => { try { server.close(1000); } catch (_) {} };
        upstream.onerror = () => { try { server.close(1000); } catch (_) {} };
        server.onmessage = (e) => { try { upstream.send(e.data); } catch (_) {} };
        server.onclose = () => { try { upstream.close(1000); } catch (_) {} };
        return new Response(null, { status: 101, webSocket: client });
      } catch (e) {
        return new Response('WS relay error: ' + e.message, { status: 500, headers: corsHeaders });
      }
    }

    // ==================== 盐场 WS 中继（网页版） ====================
    // 浏览器直连 wss://xxz-xyzw-new.hortorgames.com 会被服务端因 UA 非微信拒绝
    // （「客户端数据异常」）。网页版经本中继：浏览器连 wss://<origin>/ws-salt/<path>?<query>，
    // 由 Worker 建立到 wss://xxz-xyzw-new.hortorgames.com/<path>?<query> 的真实连接，
    // 并注入与 EXE（tauri.conf.json）完全一致的微信小程序 UA / Origin，
    // 绕过浏览器禁改 UA 的限制。客户端改写见 src/utils/batch/tasksSaltField.js。
    if (request.headers.get('Upgrade') === 'websocket' && url.pathname.startsWith('/ws-salt')) {
      try {
        const WECHAT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36 MicroMessenger/7.0.20.1781(0x6700143B) NetType/WIFI MiniProgramEnv/Windows WindowsWechat/WMPF WindowsWechat(0x63090a13) UnifiedPCWindowsWechat(0xf2541937) XWEB/19823';
        const targetPath = url.pathname.replace('/ws-salt', '') || '/';
        const targetUrl = 'wss://xxz-xyzw-new.hortorgames.com' + targetPath + url.search;
        const [client, server] = Object.values(new WebSocketPair());
        server.accept();
        const upstream = new WebSocket(targetUrl, [], {
          headers: {
            'User-Agent': WECHAT_UA,
            // ★ 盐场独立域名：Origin/Referer 同源（见 tasksSaltField.js _openNative）
            'Origin': 'https://xxz-xyzw-new.hortorgames.com',
            'Referer': 'https://xxz-xyzw-new.hortorgames.com/',
          },
        });
        upstream.onopen = () => {};
        upstream.onmessage = (e) => { try { server.send(e.data); } catch (_) {} };
        upstream.onclose = () => { try { server.close(1000); } catch (_) {} };
        upstream.onerror = () => { try { server.close(1000); } catch (_) {} };
        server.onmessage = (e) => { try { upstream.send(e.data); } catch (_) {} };
        server.onclose = () => { try { upstream.close(1000); } catch (_) {} };
        return new Response(null, { status: 101, webSocket: client });
      } catch (e) {
        return new Response('WS relay error: ' + e.message, { status: 500, headers: corsHeaders });
      }
    }

    // ==================== 云端配置同步接口 ====================
    const cloudResp = await handleCloudApi(request, env, url, corsHeaders);
    if (cloudResp) return cloudResp;

    // ==================== APK 版本管理接口 ====================
    
    // 获取最新版本信息（R2 优先 → GitHub 备选 → 兜底配置）
    if (url.pathname === '/api/apk/version') {
      const versionInfo = await getVersionInfo(env);
      return new Response(JSON.stringify({
        ...versionInfo,
        buildTag: 'cfg-updatedat-20261004', // 部署标记：验证线上是否为本版（含云端配置 updatedAt）
        checkTime: new Date().toISOString(),
      }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // APK 下载重定向（返回多个下载源，R2 优先）
    if (url.pathname === '/api/apk/latest') {
      const versionInfo = await getVersionInfo(env);
      const originalUrl = versionInfo.downloadUrlOriginal || versionInfo.downloadUrl;
      
      // 构建下载源列表（R2 最优先）
      const downloadSources = [];
      
      // R2 直连（Cloudflare CDN，最快最稳）
      downloadSources.push({
        url: `${url.origin}/api/apk/download`,
        name: 'Cloudflare R2',
        priority: 1,
      });
      
      // GitHub 加速代理
      GITHUB_PROXY_LIST.forEach((proxy, i) => {
        downloadSources.push({
          url: proxy + originalUrl,
          name: proxy.replace('https://', '').replace('/', ''),
          priority: i + 2,
        });
      });
      
      // GitHub 原始链接（最后备选）
      downloadSources.push({
        url: originalUrl,
        name: 'GitHub 直连',
        priority: 99,
      });
      
      return new Response(JSON.stringify({
        // 首选下载链接（R2）
        downloadUrl: `${url.origin}/api/apk/download`,
        // 原始 GitHub 链接
        originalUrl: originalUrl,
        // Worker 代理链接（兼容旧版）
        workerProxyUrl: `${url.origin}/api/apk/download`,
        // 所有下载源（供客户端测速选择）
        proxyUrls: downloadSources,
        // R2 可用标记
        r2Available: !!env.APK_BUCKET,
        version: versionInfo.latestVersion,
        versionCode: versionInfo.versionCode,
      }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // APK 下载（R2 优先，GitHub 备选）
    if (url.pathname === '/api/apk/download' || url.pathname.startsWith('/download/')) {
      const versionInfo = await getVersionInfo(env);
      
      try {
        // 优先从 R2 存储桶获取
        if (env.APK_BUCKET) {
          const apkFileName = `肝王之王_${versionInfo.latestVersion}.apk`;
          const apkFile = await env.APK_BUCKET.get(apkFileName);
          if (apkFile) {
            const headers = new Headers(corsHeaders);
            headers.set('Content-Type', 'application/vnd.android.package-archive');
            headers.set('Content-Disposition', `attachment; filename="${encodeURIComponent('肝王之王_' + versionInfo.latestVersion + '.apk')}"`);
            // 支持 Range 请求（断点续传）
            headers.set('Accept-Ranges', 'bytes');
            // 缓存 1 小时（同一版本不会变化）
            headers.set('Cache-Control', 'public, max-age=3600');
            // CDN 边缘缓存
            headers.set('CDN-Cache-Control', 'public, max-age=86400');
            return new Response(apkFile.body, { headers });
          }
        }

        // R2 没有则从 GitHub 代理下载（优先使用加速链接）
        const downloadUrl = versionInfo.downloadUrl || versionInfo.downloadUrlOriginal;
        console.log('[APK下载] 使用链接:', downloadUrl);

        const githubHeaders = {
          'Accept': 'application/octet-stream',
          'User-Agent': 'xyzw-apk-updater-worker',
        };
        // 只有直连 GitHub 时才需要 Token 认证
        if (downloadUrl.includes('github.com') && env?.GITHUB_TOKEN) {
          githubHeaders['Authorization'] = `token ${env.GITHUB_TOKEN}`;
        }

        const githubResp = await fetch(downloadUrl, {
          headers: githubHeaders,
          redirect: 'follow',
        });

        if (!githubResp.ok) {
          throw new Error(`GitHub download returned ${githubResp.status}`);
        }

        // 流式转发 APK 文件
        const headers = new Headers(corsHeaders);
        headers.set('Content-Type', 'application/vnd.android.package-archive');
        headers.set('Content-Disposition', `attachment; filename="肝王之王_${versionInfo.latestVersion}.apk"`);
        headers.set('Content-Length', githubResp.headers.get('Content-Length') || '');

        return new Response(githubResp.body, {
          status: 200,
          headers,
        });
      } catch (e) {
        console.error('APK 下载代理失败:', e.message);
        return new Response(JSON.stringify({ 
          error: 'APK下载失败: ' + e.message,
          version: versionInfo.latestVersion 
        }), {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }

    // ==================== 卡密激活/管理系统 ====================

    const cardKv = env.CARD_KV;

    // 统一返回辅助函数
    const cardJson = (data, status = 200) => new Response(JSON.stringify(data), {
      status,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

    // 按设备查询「当前这台设备」绑定的激活码（服务端权威，不依赖客户端本地缓存）
    // ✅ 常态走 deviceId 反向索引（2 次读）+ 30 秒短时缓存；
    //    只有该设备从未建立映射时才全表扫描一次并回填映射，不再每次启动扫 2400+ 张卡。
    if (url.pathname === '/api/card/by-device' && request.method === 'POST') {
      try {
        const { deviceId } = await request.json();
        if (typeof deviceId !== 'string' || deviceId.length < 8) {
          return cardJson({ success: false, error: '设备ID无效' }, 400);
        }
        const cacheKey = `by-device:${deviceId}`;
        const cached = cacheGet(cacheKey);
        if (cached) return cardJson(cached);

        let matches = [];
        let persistResult = true; // 部分读失败时本次结果不入缓存、不写反向索引
        const mapKeys = await readDevMap(cardKv, deviceId);
        if (Array.isArray(mapKeys)) {
          const pairs = await Promise.all(mapKeys.map(async (key) => ({
            cardKey: key,
            card: await getCard(cardKv, key),
          })));
          matches = pairs.filter((x) => x.card && x.card.status === 'activated' && x.card.deviceId === deviceId);
        } else {
          // 首次查询（或历史卡未建映射）：扫描一次，之后该设备永久走反向索引
          const index = await getCardIndex(cardKv);
          let readCount = 0;
          const results = await Promise.all(index.map(async (key) => {
            const card = await getCard(cardKv, key);
            if (card) readCount += 1;
            return card && card.status === 'activated' && card.deviceId === deviceId
              ? { cardKey: key, card }
              : null;
          }));
          matches = results.filter(Boolean);
          const missingCards = index.length - readCount;
          if (readCount === 0 && index.length > 0) {
            // 不能把「KV 限流读不到」误判成本设备未绑定，否则会清掉本地激活记录
            console.error('[卡密/by-device] 全表扫描未读到任何卡（疑似 KV 限流），不写映射');
            return cardJson({ success: false, error: '服务暂时不可用（KV 读取受限），请稍后重试' }, 503);
          }
          if (missingCards > Math.max(5, Math.floor(index.length * 0.05))) {
            // 部分卡读取失败：本次结果仍返回，但不写映射、不缓存，下次重试扫描
            console.error(`[卡密/by-device] 仅读到 ${readCount}/${index.length} 张卡，不写反向索引`);
            persistResult = false;
          } else {
            await writeDevMap(cardKv, deviceId, matches.map((m) => m.cardKey));
          }
        }

        matches.sort((a, b) =>
          new Date(b.card.activatedAt || 0).getTime() - new Date(a.card.activatedAt || 0).getTime());
        let payload;
        if (matches.length === 0) {
          // 明确返回「本设备无绑定」，供客户端清掉串入的旧设备激活缓存
          payload = { success: true, bound: false, cardKey: null };
        } else {
          const { cardKey, card } = matches[0];
          const expire = computeUpdateServiceExpire(card);
          const hasExpire = expire.getTime() > 0;
          payload = {
            success: true,
            bound: true,
            cardKey,
            activatedAt: card.activatedAt || null,
            updateServiceExpireAt: hasExpire ? expire.toISOString() : null,
            updateServiceActive: hasExpire && expire.getTime() > Date.now(),
          };
        }
        if (persistResult) cacheSet(cacheKey, payload);
        return cardJson(payload);
      } catch (e) {
        console.error('[卡密/by-device] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误' }, 500);
      }
    }

    // 检查卡密状态（设备是否匹配）
    if (url.pathname === '/api/card/check' && request.method === 'POST') {
      try {
        const { cardKey, deviceId, appVersionCode } = await request.json();
        const normalizedKey = (cardKey || '').toUpperCase().trim();
        if (!normalizedKey || !deviceId) {
          return cardJson({ success: false, error: '参数不完整' }, 400);
        }
        const clientVersionCode = Number(appVersionCode) || 0;
        // ✅ 短时缓存：同一设备 30 秒内重复校验不再读 KV（写操作会主动清缓存）
        const checkCacheKey = `check:${normalizedKey}:${deviceId}:${clientVersionCode}`;
        const checkCached = cacheGet(checkCacheKey);
        if (checkCached) return cardJson(checkCached);
        // ✅ 旧版本强制更新区间（2.32.0-2.37.0）：错误文案需含"未激活"，旧客户端据此清本地记录
        if (clientVersionCode < 23800) {
          return cardJson({ success: false, error: '卡密未激活：当前软件版本已停用，请更新到 2.38.0 后继续使用' }, 400);
        }
        const card = await getCard(cardKv, normalizedKey);
        if (!card) {
          return cardJson({ success: false, error: '卡密不存在' }, 404);
        }
        if (card.status !== 'activated') {
          return cardJson({ success: false, error: '卡密未激活' }, 400);
        }
        // ✅ 设备归属必须先于版本门禁判定：否则更新服务过期的卡密会先返回
        //    UPDATE_SERVICE_REQUIRED，客户端永远看不到「设备不匹配」，换设备后仍显示旧码。
        if (card.deviceId !== deviceId) {
          // ✅ 明确「已被踢」信号：卡密已绑定到其它设备（或已被重置），原设备必须重新激活。
          //    仅当 card.deviceId 存在且不等于本机时才返回此码；网络抖动/限流/KV 不一致不会触发。
          return cardJson({ success: false, code: 'DEVICE_MISMATCH', error: '设备不匹配，该激活码已在其他设备使用' }, 403);
        }
        // ✅ 方案1 版本门禁：新版本类型（>= MIN_UPDATE_SERVICE_CODE）需更新服务有效
        const expire = computeUpdateServiceExpire(card);
        const updateServiceActive = expire.getTime() > Date.now();
        if (isUpdateServiceRequired(clientVersionCode) && !updateServiceActive) {
          // 错误不含"未激活"关键字，避免旧版逻辑误清本地记录；仅要求续费才能用新版本
          return cardJson({ success: false, code: 'UPDATE_SERVICE_REQUIRED', error: '更新服务已过期，请续费（¥2/月 或 ¥20/年）后使用此版本', updateServiceExpireAt: expire.toISOString() }, 403);
        }
        const payload = { success: true, cardKey: normalizedKey, activatedAt: card.activatedAt, updateServiceExpireAt: expire.toISOString(), updateServiceActive };
        cacheSet(checkCacheKey, payload);
        return cardJson(payload);
      } catch (e) {
        console.error('[卡密/check] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误' }, 500);
      }
    }

    // 激活/验证卡密
    if (url.pathname === '/api/card/verify' && request.method === 'POST') {
      try {
        const { cardKey, deviceId, appVersionCode } = await request.json();
        const normalizedKey = (cardKey || '').toUpperCase().trim();
        if (!normalizedKey || !deviceId) {
          return cardJson({ success: false, error: '参数不完整' }, 400);
        }
        const verifyVersionCode = Number(appVersionCode) || 0;
        if (verifyVersionCode < 23800) {
          return cardJson({ success: false, error: '当前软件版本已停用，请更新到 2.38.0 后再激活' }, 400);
        }
        let card = await getCard(cardKv, normalizedKey);
        if (!card) {
          return cardJson({ success: false, error: '卡密不存在' }, 404);
        }
        // ✅ 首次激活（unused）：赠送 1 个月免费更新服务，并叠加在「现有到期时间」之上。
        //    这样无论卡是全新（从今天起算 30 天）还是运营已预置年期（年卡 = 免费月 + 年卡），
        //    免费那 1 个月都会计入，避免「年卡看不到免费月 / 兑换后有效期没多出这 1 个月」。
        //    仅首次激活赠送，已激活卡重复 /verify 不再赠送，避免被重置反复薅免费期。
        const activatedAt = new Date();
        const isUnused = card.status !== 'activated';
        if (isUnused && !card.updateServiceExpireAt) {
          // 统一免费期到 2026-12-06（不按激活日）；若该日期已过（免费期结束后的新激活），则送 30 天避免一激活即过期。
          // 已有到期时间（运营预置/续费/兑换）的不调整。
          const freeEnd = new Date(FREE_PERIOD_END_ISO).getTime();
          card.updateServiceExpireAt = freeEnd > Date.now()
            ? FREE_PERIOD_END_ISO
            : new Date(activatedAt.getTime() + UPDATE_SERVICE_FREE_DAYS * 86400000).toISOString();
        }
        // ✅ 方案1 版本门禁：新版本类型激活需更新服务有效
        // 存量「已激活但无到期时间」的卡：先固化一个固定的 30 天兜底，避免兜底值每天浮动累加
        if (card.status === 'activated' && !card.updateServiceExpireAt) {
          await persistGraceIfMissing(cardKv, normalizedKey, card);
        }
        const expire = computeUpdateServiceExpire(card);
        const updateServiceActive = expire.getTime() > 0 && expire.getTime() > Date.now();
        if (card.status === 'activated') {
          if (card.deviceId === deviceId) {
            // 已激活（当前设备）：新版本下若更新服务过期，仍允许进入但回传状态提示续费（不阻断已装版本）
            return cardJson({ success: true, message: '卡密已激活（当前设备）', activatedAt: card.activatedAt, updateServiceExpireAt: expire.toISOString(), updateServiceActive });
          }
          // 设备不匹配且新版本更新服务过期：先提示续费，避免误导为设备问题
          if (isUpdateServiceRequired(verifyVersionCode) && !updateServiceActive) {
            return cardJson({ success: false, code: 'UPDATE_SERVICE_REQUIRED', error: '更新服务已过期，请续费（¥2/月 或 ¥20/年）后使用此版本' }, 403);
          }
          return cardJson({ success: false, code: 'DEVICE_MISMATCH', error: '卡密已绑定其他设备，请先重置' }, 403);
        }
        // 首次激活：若到期时间已过期（运营预置 / 免费期已用完），要求续费
        if (isUpdateServiceRequired(verifyVersionCode) && !updateServiceActive) {
          return cardJson({ success: false, code: 'UPDATE_SERVICE_REQUIRED', error: '更新服务已过期，请续费（¥2/月 或 ¥20/年）后激活此版本' }, 403);
        }
        // 激活：unused -> activated
        card.status = 'activated';
        card.deviceId = deviceId;
        card.activatedAt = activatedAt.toISOString();
        await saveCard(cardKv, normalizedKey, card);
        return cardJson({ success: true, message: '激活成功', activatedAt: card.activatedAt, updateServiceExpireAt: card.updateServiceExpireAt, updateServiceActive });
      } catch (e) {
        console.error('[卡密/verify] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误' }, 500);
      }
    }

    // 自助重置卡密
    if (url.pathname === '/api/card/reset' && request.method === 'POST') {
      try {
        const { cardKey, deviceId } = await request.json();
        const normalizedKey = (cardKey || '').toUpperCase().trim();
        if (!normalizedKey) {
          return cardJson({ success: false, error: '参数不完整' }, 400);
        }
        const card = await getCard(cardKv, normalizedKey);
        if (!card) {
          return cardJson({ success: false, error: '卡密不存在' }, 404);
        }
        card.status = 'unused';
        card.deviceId = null;
        card.activatedAt = null;
        card.lastResetAt = new Date().toISOString();
        card.resetCount = (card.resetCount || 0) + 1;
        await saveCard(cardKv, normalizedKey, card);
        return cardJson({ success: true, message: '卡密已重置', resetCount: card.resetCount });
      } catch (e) {
        console.error('[卡密/reset] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误' }, 500);
      }
    }

    // 管理员：列出所有卡密（仅需管理员密码）
    // 轻量级管理员密码验证（仅验证密码，不加载卡密列表）
    if (url.pathname === '/api/card/admin-check' && request.method === 'POST') {
      try {
        const adminPassword = request.headers.get('X-Admin-Password');
        if (!verifyAdminPassword(adminPassword, env)) {
          return cardJson({ success: false, error: '管理员密码错误' }, 403);
        }
        return cardJson({ success: true });
      } catch (e) {
        console.error('[卡密/admin-check] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误' }, 500);
      }
    }

    // 获取卡密列表
    if (url.pathname === '/api/card/list' && request.method === 'GET') {
      try {
        const adminPassword = request.headers.get('X-Admin-Password');
        if (!verifyAdminPassword(adminPassword, env)) {
          return cardJson({ success: false, error: '管理员密码错误' }, 403);
        }
        if (!cardKv) {
          return cardJson({ success: false, error: 'KV未绑定' }, 500);
        }
        // ✅ 直接读取缓存的卡密摘要：命中 60 秒缓存时只消耗 1 次 KV 读，
        //    过期才全量扫描一次并回写；写卡操作会主动删缓存保证即时可见
        const offset = Number(url.searchParams.get('offset')) || 0;
        const { cards, metaPending, nextOffset } = await getCachedCardList(cardKv, offset);
        return cardJson({ success: true, cards, metaPending, nextOffset });
      } catch (e) {
        console.error('[卡密/list] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误: ' + e.message }, 500);
      }
    }

    // 管理员：一次性回填「已激活但没有更新服务到期时间」的存量卡（补「今天+30」免费月并落库，
    // 让历史卡恢复免费月、且列表日期固定不再每天浮动）。分批处理避免单请求 KV 操作超限。
    // body: { cursor, limit }，返回 nextCursor 供前端循环续跑；只补「缺失」，幂等。
    if (url.pathname === '/api/card/admin/backfill-free-month' && request.method === 'POST') {
      try {
        const adminPassword = request.headers.get('X-Admin-Password');
        if (!verifyAdminPassword(adminPassword, env)) {
          return cardJson({ success: false, error: '管理员密码错误' }, 403);
        }
        const body = await request.json().catch(() => ({}));
        const limit = Math.min(Math.max(Number(body.limit) || 300, 1), 400);
        const cursor = body.cursor || undefined;
        const page = await cardKv.list({ prefix: 'card:', cursor, limit });
        let scanned = 0;
        let fixed = 0;
        await Promise.all(page.keys.map(async (k) => {
          const key = k.name.slice('card:'.length);
          const card = await getCard(cardKv, key);
          scanned++;
          if (!card || card.status !== 'activated' || card.updateServiceExpireAt) return;
          // 统一免费期到 2026-12-06（已续费/已兑换的卡有 updateServiceExpireAt，已被上面 return 跳过，不调整）
          card.updateServiceExpireAt = FREE_PERIOD_END_ISO;
          await cardKv.put(`card:${key}`, JSON.stringify(card), { metadata: buildCardMeta(card) });
          fixed++;
        }));
        try { await cardKv.delete(LIST_CACHE_KEY); } catch { /* ignore */ }
        return cardJson({ success: true, scanned, fixed, nextCursor: page.list_complete ? null : page.cursor, complete: page.list_complete });
      } catch (e) {
        console.error('[卡密/backfill-free-month] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误: ' + e.message }, 500);
      }
    }

    // 管理员：批量生成卡密（仅需管理员密码）
    if (url.pathname === '/api/card/generate' && request.method === 'POST') {
      try {
        const adminPassword = request.headers.get('X-Admin-Password');
        if (!verifyAdminPassword(adminPassword, env)) {
          return cardJson({ success: false, error: '管理员密码错误' }, 403);
        }
        const { count = 1 } = await request.json();
        const generateCount = Math.min(Math.max(parseInt(count) || 1, 1), 100);
        const keys = [];
        for (let i = 0; i < generateCount; i++) {
          let key = generateCardKey();
          let existing = await getCard(cardKv, key);
          let attempts = 0;
          while (existing && attempts < 10) {
            key = generateCardKey();
            existing = await getCard(cardKv, key);
            attempts++;
          }
          const value = {
            status: 'unused',
            createdAt: new Date().toISOString(),
            resetCount: 0,
            deviceId: null,
            activatedAt: null,
            lastResetAt: null,
          };
          await saveCard(cardKv, key, value);
          keys.push(key);
        }
        return cardJson({ success: true, keys, count: keys.length });
      } catch (e) {
        console.error('[卡密/generate] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误' }, 500);
      }
    }

    // 管理员：重置/删除卡密（仅需管理员密码）
    if (url.pathname === '/api/card/delete' && request.method === 'POST') {
      try {
        const adminPassword = request.headers.get('X-Admin-Password');
        if (!verifyAdminPassword(adminPassword, env)) {
          return cardJson({ success: false, error: '管理员密码错误' }, 403);
        }
        const { targetCardKey, action = 'reset' } = await request.json();
        const normalizedTarget = (targetCardKey || '').toUpperCase().trim();
        if (!normalizedTarget) {
          return cardJson({ success: false, error: '参数不完整' }, 400);
        }
        if (action === 'delete') {
          const removed = await getCard(cardKv, normalizedTarget);
          await cardKv.delete(`card:${normalizedTarget}`);
          await removeCardFromIndex(cardKv, normalizedTarget);
          if (removed?.deviceId) {
            const keys = await readDevMap(cardKv, removed.deviceId);
            if (keys) await writeDevMap(cardKv, removed.deviceId, keys.filter((k) => k !== normalizedTarget));
          }
          cacheClear();
          try { await cardKv.delete(LIST_CACHE_KEY); } catch { /* ignore */ }
          return cardJson({ success: true, message: '卡密已删除' });
        }
        // 重置
        const card = await getCard(cardKv, normalizedTarget);
        if (!card) {
          return cardJson({ success: false, error: '卡密不存在' }, 404);
        }
        card.status = 'unused';
        card.deviceId = null;
        card.activatedAt = null;
        card.lastResetAt = new Date().toISOString();
        card.resetCount = (card.resetCount || 0) + 1;
        await saveCard(cardKv, normalizedTarget, card);
        return cardJson({ success: true, message: '卡密已重置', resetCount: card.resetCount });
      } catch (e) {
        console.error('[卡密/delete] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误' }, 500);
      }
    }

    // 自助重置卡密（用户无需管理员密码，只需卡密即可重置）
    if (url.pathname === '/api/card/self-reset' && request.method === 'POST') {
      try {
        const { cardKey } = await request.json();
        const normalizedKey = (cardKey || '').toUpperCase().trim();
        if (!normalizedKey) return cardJson({ success: false, error: '缺少卡密' }, 400);

        const card = await getCard(cardKv, normalizedKey);
        if (!card) return cardJson({ success: false, error: '卡密不存在' }, 404);
        if (card.status !== 'activated') return cardJson({ success: false, error: '卡密未激活，无需重置' }, 400);

        card.status = 'unused';
        card.deviceId = null;
        card.activatedAt = null;
        card.lastResetAt = new Date().toISOString();
        card.resetCount = (card.resetCount || 0) + 1;
        await saveCard(cardKv, normalizedKey, card);
        return cardJson({ success: true, message: '卡密已重置', resetCount: card.resetCount });
      } catch (e) {
        console.error('[卡密/self-reset] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误' }, 500);
      }
    }

    // 更新服务状态查询（返回当前卡密的更新服务信息，供客户端「关于」页展示）
    if (url.pathname === '/api/card/update-service/status' && request.method === 'POST') {
      try {
        const { cardKey, deviceId } = await request.json();
        const normalizedKey = (cardKey || '').toUpperCase().trim();
        if (!normalizedKey) return cardJson({ success: false, error: '缺少卡密' }, 400);
        // ✅ 短时缓存：有效期查询 30 秒内复用结果（写操作会主动清缓存）
        const statusCacheKey = `status:${normalizedKey}:${deviceId || ''}`;
        const statusCached = cacheGet(statusCacheKey);
        if (statusCached) return cardJson(statusCached);
        const card = await getCard(cardKv, normalizedKey);
        if (!card) return cardJson({ success: false, error: '卡密不存在' }, 404);
        // ✅ 新版客户端会带设备 ID：卡密绑定的是别的设备时不返回其有效期，
        //    否则换设备后弹窗会拿旧设备的卡密显示「有效」。未带 deviceId 的旧客户端保持原行为。
        if (deviceId && card.status === 'activated' && card.deviceId && card.deviceId !== deviceId) {
          return cardJson({ success: false, error: '设备不匹配' }, 403);
        }
        // 存量「已激活但无到期时间」的卡：固化固定兜底，避免有效期每天浮动累加
        if (card.status === 'activated' && !card.updateServiceExpireAt) {
          await persistGraceIfMissing(cardKv, normalizedKey, card);
        }
        const expire = computeUpdateServiceExpire(card);
        const hasExpire = expire.getTime() > 0;
        const updateServiceActive = hasExpire && expire.getTime() > Date.now();
        const payload = {
          success: true,
          // 未使用的卡尚无免费期：返回 null，避免显示 1970 年或凭空算出 1 个月有效期
          updateServiceExpireAt: hasExpire ? expire.toISOString() : null,
          updateServiceActive,
          pricePerMonth: 2,
          pricePerYear: 20,
        };
        cacheSet(statusCacheKey, payload);
        return cardJson(payload);
      } catch (e) {
        console.error('[卡密/update-service/status] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误' }, 500);
      }
    }

    // 更新服务续费（运营授权模式：管理员为指定卡密延长更新服务）
    // 自动支付（微信/支付宝回调）为后续阶段，当前由管理员在后台手动 grant
    if (url.pathname === '/api/card/update-service/grant' && request.method === 'POST') {
      try {
        const adminPassword = request.headers.get('X-Admin-Password');
        if (!verifyAdminPassword(adminPassword, env)) {
          return cardJson({ success: false, error: '管理员密码错误' }, 403);
        }
        const { targetCardKey, plan = 'year', months } = await request.json();
        const normalizedTarget = (targetCardKey || '').toUpperCase().trim();
        if (!normalizedTarget) return cardJson({ success: false, error: '缺少卡密' }, 400);
        const card = await getCard(cardKv, normalizedTarget);
        if (!card) return cardJson({ success: false, error: '卡密不存在' }, 404);
        // 永久卡：运营直接授权到 2999-12-01，不走 months 顺延与 36 个月上限
        if (plan === 'permanent') {
          card.updateServiceExpireAt = PERMANENT_EXPIRE_ISO;
          await saveCard(cardKv, normalizedTarget, card);
          return cardJson({ success: true, updateServiceExpireAt: card.updateServiceExpireAt, plan: 'permanent', months: null });
        }
        // 时长：plan=year→12 个日历月，plan=month→1 个日历月；或显式 months（服务端写死，防前端篡改）
        const addMonths = months ? Number(months) : (plan === 'year' ? 12 : 1);
        if (!(addMonths > 0 && addMonths <= 36)) {
          return cardJson({ success: false, error: '续费时长不合法' }, 400);
        }
        const base = computeRenewalBaseMs(card);
        card.updateServiceExpireAt = new Date(addCalendarMonths(base, addMonths)).toISOString();
        await saveCard(cardKv, normalizedTarget, card);
        return cardJson({ success: true, updateServiceExpireAt: card.updateServiceExpireAt, months: addMonths });
      } catch (e) {
        console.error('[卡密/update-service/grant] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误' }, 500);
      }
    }

    // 管理员：直接「重置/设置」卡密的更新服务有效期（以今天为基准写入指定时长，可改短）。
    // 与 grant（在现有到期日上顺延）不同，本接口用「今天 + 指定时长」直接覆盖到期时间，
    // 因此管理员可把过长的有效期缩短，也可重新设为若干天 / 月 / 年。
    if (url.pathname === '/api/card/update-service/set-expire' && request.method === 'POST') {
      try {
        const adminPassword = request.headers.get('X-Admin-Password');
        if (!verifyAdminPassword(adminPassword, env)) {
          return cardJson({ success: false, error: '管理员密码错误' }, 403);
        }
        const { targetCardKey, plan, months, days } = await request.json();
        const normalizedTarget = (targetCardKey || '').toUpperCase().trim();
        if (!normalizedTarget) return cardJson({ success: false, error: '缺少卡密' }, 400);
        const card = await getCard(cardKv, normalizedTarget);
        if (!card) return cardJson({ success: false, error: '卡密不存在' }, 404);
        // 时长：优先 days（任意天数，按天精确加），其次 months / plan（按日历加月，年=12 个月，跨年同月同日）
        let expireMs;
        if (days && Number(days) > 0) {
          expireMs = Date.now() + Math.min(Number(days), 3650) * 86400000;
        } else {
          const addMonths = (months && Number(months) > 0) ? Math.min(Number(months), 120) : (plan === 'year' ? 12 : 1);
          expireMs = addCalendarMonths(Date.now(), addMonths);
        }
        // 以「今天」为基准重置有效期（覆盖原到期时间，可改短）
        card.updateServiceExpireAt = new Date(expireMs).toISOString();
        await saveCard(cardKv, normalizedTarget, card);
        return cardJson({ success: true, updateServiceExpireAt: card.updateServiceExpireAt, days: Math.round((expireMs - Date.now()) / 86400000) });
      } catch (e) {
        console.error('[卡密/update-service/set-expire] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误' }, 500);
      }
    }

    // ==================== 更新服务支付订单（扫码支付 → 自动续费） ====================
    // 流程：用户选月/年创建订单 → 扫收款码支付 → 运营后台「确认收款」→ 订单自动置为 paid
    // 并自动续期卡密；用户端轮询订单状态，paid 后自动展示新到期时间。

    // 创建续费订单（用户侧，无需管理员权限）
    if (url.pathname === '/api/card/update-service/order' && request.method === 'POST') {
      try {
        const { cardKey, plan = 'month' } = await request.json();
        const normalizedKey = (cardKey || '').toUpperCase().trim();
        if (!normalizedKey) return cardJson({ success: false, error: '缺少卡密' }, 400);
        if (!['month', 'year'].includes(plan)) return cardJson({ success: false, error: '无效的续费档位' }, 400);
        const card = await getCard(cardKv, normalizedKey);
        if (!card) return cardJson({ success: false, error: '卡密不存在' }, 404);
        const amount = plan === 'year' ? 20 : 2;
        const orderId = 'ORD' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 6).toUpperCase();
        const order = { orderId, cardKey: normalizedKey, plan, amount, status: 'pending', createdAt: new Date().toISOString() };
        await cardKv.put(`order:${orderId}`, JSON.stringify(order));
        // 维护订单索引（最近 200 条，供后台确认）
        const indexRaw = await cardKv.get('orders:index');
        let index = [];
        try { index = indexRaw ? JSON.parse(indexRaw) : []; } catch { index = []; }
        index.unshift(orderId);
        await cardKv.put('orders:index', JSON.stringify(index.slice(0, 200)));
        return cardJson({ success: true, orderId, amount, plan, expiresIn: 1800 });
      } catch (e) {
        console.error('[卡密/update-service/order] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误' }, 500);
      }
    }

    // 查询订单状态（用户侧轮询，paid 后返回新到期时间）
    if (url.pathname === '/api/card/update-service/order/status' && request.method === 'POST') {
      try {
        const { orderId } = await request.json();
        if (!orderId) return cardJson({ success: false, error: '缺少订单号' }, 400);
        const raw = await cardKv.get(`order:${orderId}`);
        if (!raw) return cardJson({ success: false, error: '订单不存在' }, 404);
        const order = JSON.parse(raw);
        return cardJson({
          success: true,
          orderId: order.orderId,
          status: order.status,
          plan: order.plan,
          amount: order.amount,
          updateServiceExpireAt: order.updateServiceExpireAt || null,
        });
      } catch (e) {
        console.error('[卡密/update-service/order/status] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误' }, 500);
      }
    }

    // 运营确认收款（X-Admin-Password）：订单置 paid 并自动续期卡密
    if (url.pathname === '/api/card/update-service/order/confirm' && request.method === 'POST') {
      try {
        const adminPassword = request.headers.get('X-Admin-Password');
        if (!verifyAdminPassword(adminPassword, env)) {
          return cardJson({ success: false, error: '管理员密码错误' }, 403);
        }
        const { orderId } = await request.json();
        if (!orderId) return cardJson({ success: false, error: '缺少订单号' }, 400);
        const raw = await cardKv.get(`order:${orderId}`);
        if (!raw) return cardJson({ success: false, error: '订单不存在' }, 404);
        const order = JSON.parse(raw);
        if (order.status === 'paid') {
          return cardJson({ success: true, message: '订单已确认过', status: 'paid', updateServiceExpireAt: order.updateServiceExpireAt || null });
        }
        const newExpire = await applyUpdateServiceRenewal(cardKv, order.cardKey, order.plan);
        order.status = 'paid';
        order.paidAt = new Date().toISOString();
        order.updateServiceExpireAt = newExpire;
        await cardKv.put(`order:${orderId}`, JSON.stringify(order));
        return cardJson({ success: true, status: 'paid', cardKey: order.cardKey, plan: order.plan, updateServiceExpireAt: newExpire });
      } catch (e) {
        console.error('[卡密/update-service/order/confirm] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误' }, 500);
      }
    }

    // 订单列表（运营后台用，最近 50 条）
    if (url.pathname === '/api/card/update-service/orders/list' && request.method === 'POST') {
      try {
        const adminPassword = request.headers.get('X-Admin-Password');
        if (!verifyAdminPassword(adminPassword, env)) {
          return cardJson({ success: false, error: '管理员密码错误' }, 403);
        }
        const indexRaw = await cardKv.get('orders:index');
        let index = [];
        try { index = indexRaw ? JSON.parse(indexRaw) : []; } catch { index = []; }
        const orders = await Promise.all(index.slice(0, 50).map(async (id) => {
          try {
            const o = JSON.parse(await cardKv.get(`order:${id}`) || 'null');
            return o ? { orderId: o.orderId, cardKey: o.cardKey, plan: o.plan, amount: o.amount, status: o.status, createdAt: o.createdAt, paidAt: o.paidAt || null, updateServiceExpireAt: o.updateServiceExpireAt || null } : null;
          } catch { return null; }
        }));
        return cardJson({ success: true, orders: orders.filter(Boolean) });
      } catch (e) {
        console.error('[卡密/update-service/orders/list] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误' }, 500);
      }
    }

    // 删除订单（运营后台，X-Admin-Password）：仅删除订单记录，不影响已续费的卡密
    if (url.pathname === '/api/card/update-service/order/delete' && request.method === 'POST') {
      try {
        const adminPassword = request.headers.get('X-Admin-Password');
        if (!verifyAdminPassword(adminPassword, env)) {
          return cardJson({ success: false, error: '管理员密码错误' }, 403);
        }
        const { orderId } = await request.json();
        if (!orderId) return cardJson({ success: false, error: '缺少订单号' }, 400);
        await cardKv.delete(`order:${orderId}`);
        const indexRaw = await cardKv.get('orders:index');
        let index = [];
        try { index = indexRaw ? JSON.parse(indexRaw) : []; } catch { index = []; }
        await cardKv.put('orders:index', JSON.stringify(index.filter(id => id !== orderId)));
        return cardJson({ success: true, message: '订单已删除' });
      } catch (e) {
        console.error('[卡密/update-service/order/delete] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误' }, 500);
      }
    }

    // ==================== 更新服务续费兑换码（方案A：无需支付回调） ====================
    // 运营批量生成一次性兑换码 → 用户付款后拿到码 → 在弹窗输入即自动续期。
    // 兑换码不绑定卡密（谁拿到谁给自己的激活码续期），16 位随机串、90 天有效、一次性。

    function generateRedeemCode() {
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 去掉易混淆的 0/O/1/I
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      let s = '';
      for (let i = 0; i < 16; i++) s += chars[bytes[i] % chars.length];
      return s;
    }

    // 运营批量生成兑换码（X-Admin-Password）
    if (url.pathname === '/api/card/update-service/redeem-codes/generate' && request.method === 'POST') {
      try {
        const adminPassword = request.headers.get('X-Admin-Password');
        if (!verifyAdminPassword(adminPassword, env)) {
          return cardJson({ success: false, error: '管理员密码错误' }, 403);
        }
        const { plan = 'month', count = 1 } = await request.json();
        if (!['month', 'year', 'permanent'].includes(plan)) return cardJson({ success: false, error: '无效的续费档位' }, 400);
        // 单次请求上限 50（Cloudflare 免费版子请求限制），前端分批调用以达到一次最多 100 个
        const n = Math.min(Math.max(Number(count) || 1, 1), 50);
        const indexRaw = await cardKv.get('redeem:index');
        let index = [];
        try { index = indexRaw ? JSON.parse(indexRaw) : []; } catch { index = []; }
        const codes = [];
        for (let i = 0; i < n; i++) {
          const code = generateRedeemCode();
          const rec = {
            code,
            plan,
            used: false,
            usedBy: null,
            usedAt: null,
            createdAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 90 * 86400000).toISOString(),
          };
          await cardKv.put(`redeem:${code}`, JSON.stringify(rec));
          codes.push(code);
          // 索引直接存摘要，列表接口一次读取即可，避免逐个 KV 读触发子请求上限
          index.unshift({ code, plan, used: false, usedBy: null, usedAt: null, createdAt: rec.createdAt, expiresAt: rec.expiresAt });
        }
        await cardKv.put('redeem:index', JSON.stringify(index.slice(0, 500)));
        return cardJson({ success: true, codes, plan, expiresInDays: 90 });
      } catch (e) {
        console.error('[卡密/redeem-codes/generate] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误' }, 500);
      }
    }

    // 运营查看兑换码列表（X-Admin-Password，最近 500 条）
    if (url.pathname === '/api/card/update-service/redeem-codes/list' && request.method === 'POST') {
      try {
        const adminPassword = request.headers.get('X-Admin-Password');
        if (!verifyAdminPassword(adminPassword, env)) {
          return cardJson({ success: false, error: '管理员密码错误' }, 403);
        }
        const indexRaw = await cardKv.get('redeem:index');
        let index = [];
        try { index = indexRaw ? JSON.parse(indexRaw) : []; } catch { index = []; }
        // ✅ 已使用 / 已作废的兑换码不再核销删除：保留记录，运营后台可查看使用卡密、
        //    使用时间与作废情况统计。早期字符串索引仅做一次摘要迁移（最多 40 条，
        //    避免触及 Cloudflare 免费版单次请求子请求上限）。
        const legacy = index.filter(e => typeof e === 'string').slice(0, 40);
        if (legacy.length) {
          const details = await Promise.all(legacy.map(async (code) => {
            try { return JSON.parse(await cardKv.get(`redeem:${code}`) || 'null'); } catch { return null; }
          }));
          const detailMap = new Map();
          legacy.forEach((code, i) => { if (details[i]) detailMap.set(code, details[i]); });
          let changed = false;
          index = index.map(e => {
            if (typeof e !== 'string') return e;
            const r = detailMap.get(e);
            if (!r) return e;
            changed = true;
            return {
              code: r.code || e,
              plan: r.plan || 'month',
              used: !!r.used,
              usedBy: r.usedBy || null,
              usedAt: r.usedAt || null,
              invalidated: !!r.invalidated,
              invalidatedAt: r.invalidatedAt || null,
              createdAt: r.createdAt || null,
              expiresAt: r.expiresAt || null,
            };
          });
          if (changed) await cardKv.put('redeem:index', JSON.stringify(index));
        }
        const items = index.slice(0, 500).map((e) => typeof e === 'string'
          ? { code: e, plan: null, used: false, usedBy: null, usedAt: null, invalidated: false, invalidatedAt: null, createdAt: null, expiresAt: null }
          : { invalidated: false, invalidatedAt: null, ...e });
        return cardJson({ success: true, codes: items });
      } catch (e) {
        console.error('[卡密/redeem-codes/list] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误' }, 500);
      }
    }

    // 运营作废/删除兑换码（X-Admin-Password）
    if (url.pathname === '/api/card/update-service/redeem-codes/delete' && request.method === 'POST') {
      try {
        const adminPassword = request.headers.get('X-Admin-Password');
        if (!verifyAdminPassword(adminPassword, env)) {
          return cardJson({ success: false, error: '管理员密码错误' }, 403);
        }
        const { code } = await request.json();
        const normalizedCode = (code || '').toUpperCase().replace(/[-\s]/g, '');
        if (!normalizedCode) return cardJson({ success: false, error: '缺少兑换码' }, 400);
        const now = new Date().toISOString();
        // ✅ 作废改为「标记作废」：不删除记录，保留作废时间供后台统计；
        //    兑换时按 invalidated 字段拦截，作废立即生效。
        try {
          const raw = await cardKv.get(`redeem:${normalizedCode}`);
          if (raw) {
            const rec = JSON.parse(raw);
            rec.invalidated = true;
            rec.invalidatedAt = now;
            await cardKv.put(`redeem:${normalizedCode}`, JSON.stringify(rec));
          }
        } catch { /* 单键读取失败不影响索引标记 */ }
        const indexRaw = await cardKv.get('redeem:index');
        let index = [];
        try { index = indexRaw ? JSON.parse(indexRaw) : []; } catch { index = []; }
        const nextIndex = index.map((e) => {
          const codeOfEntry = typeof e === 'string' ? e : e.code;
          if (codeOfEntry !== normalizedCode) return e;
          if (typeof e === 'string') {
            return { code: codeOfEntry, plan: null, used: false, usedBy: null, usedAt: null, invalidated: true, invalidatedAt: now, createdAt: null, expiresAt: null };
          }
          return { ...e, invalidated: true, invalidatedAt: now };
        });
        await cardKv.put('redeem:index', JSON.stringify(nextIndex));
        return cardJson({ success: true, message: '兑换码已作废' });
      } catch (e) {
        console.error('[卡密/redeem-codes/delete] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误' }, 500);
      }
    }

    // 运营批量作废兑换码（X-Admin-Password，单次最多 25 个，避免子请求超限）
    if (url.pathname === '/api/card/update-service/redeem-codes/delete-batch' && request.method === 'POST') {
      try {
        const adminPassword = request.headers.get('X-Admin-Password');
        if (!verifyAdminPassword(adminPassword, env)) {
          return cardJson({ success: false, error: '管理员密码错误' }, 403);
        }
        const { codes } = await request.json();
        if (!Array.isArray(codes) || codes.length === 0) {
          return cardJson({ success: false, error: '缺少兑换码列表' }, 400);
        }
        const list = codes.slice(0, 25)
          .map(c => String(c || '').toUpperCase().replace(/[-\s]/g, ''))
          .filter(Boolean);
        const now = new Date().toISOString();
        // 批量场景下逐个「读+写」会翻倍子请求，这里仍删除单键（码立即失效），
        // 但索引项保留并标记作废，后台仍能看到作废记录与统计
        await Promise.all(list.map(code => cardKv.delete(`redeem:${code}`)));
        const indexRaw = await cardKv.get('redeem:index');
        let index = [];
        try { index = indexRaw ? JSON.parse(indexRaw) : []; } catch { index = []; }
        const set = new Set(list);
        const nextIndex = index.map((e) => {
          const codeOfEntry = typeof e === 'string' ? e : e.code;
          if (!set.has(codeOfEntry)) return e;
          if (typeof e === 'string') {
            return { code: codeOfEntry, plan: null, used: false, usedBy: null, usedAt: null, invalidated: true, invalidatedAt: now, createdAt: null, expiresAt: null };
          }
          return { ...e, invalidated: true, invalidatedAt: now };
        });
        await cardKv.put('redeem:index', JSON.stringify(nextIndex));
        return cardJson({ success: true, deleted: list.length });
      } catch (e) {
        console.error('[卡密/redeem-codes/delete-batch] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误' }, 500);
      }
    }

    // 用户凭兑换码自动续期（无需管理员权限，一次性幂等）
    if (url.pathname === '/api/card/update-service/redeem' && request.method === 'POST') {
      try {
        const { cardKey, code } = await request.json();
        const normalizedKey = (cardKey || '').toUpperCase().trim();
        const normalizedCode = (code || '').toUpperCase().replace(/[-\s]/g, '');
        if (!normalizedKey || !normalizedCode) return cardJson({ success: false, error: '参数不完整' }, 400);
        const card = await getCard(cardKv, normalizedKey);
        if (!card) return cardJson({ success: false, error: '卡密不存在' }, 404);
        const raw = await cardKv.get(`redeem:${normalizedCode}`);
        if (!raw) return cardJson({ success: false, error: '续费码无效' }, 404);
        const rec = JSON.parse(raw);
        if (rec.invalidated) return cardJson({ success: false, error: '该续费码已作废' }, 400);
        if (rec.used) return cardJson({ success: false, error: '该续费码已被使用' }, 400);
        if (rec.expiresAt && new Date(rec.expiresAt).getTime() < Date.now()) {
          return cardJson({ success: false, error: '续费码已过期' }, 400);
        }
        // 先标记使用（防止并发重复兑换），续期失败则回滚
        rec.used = true;
        rec.usedBy = normalizedKey;
        rec.usedAt = new Date().toISOString();
        await cardKv.put(`redeem:${normalizedCode}`, JSON.stringify(rec));
        let newExpire;
        try {
          newExpire = await applyUpdateServiceRenewal(cardKv, normalizedKey, rec.plan);
        } catch (e) {
          rec.used = false;
          rec.usedBy = null;
          rec.usedAt = null;
          await cardKv.put(`redeem:${normalizedCode}`, JSON.stringify(rec));
          throw e;
        }
        // ✅ 核销改为「保留使用记录」：单键保留 used / usedBy / usedAt，
        //    索引项同步标记，后台可查看使用卡密、使用时间与使用数量统计
        const idxRaw = await cardKv.get('redeem:index');
        let idx = [];
        try { idx = idxRaw ? JSON.parse(idxRaw) : []; } catch { idx = []; }
        const nextIdx = idx.map((e) => {
          const codeOfEntry = typeof e === 'string' ? e : e.code;
          if (codeOfEntry !== normalizedCode) return e;
          const base = typeof e === 'string'
            ? { code: codeOfEntry, plan: rec.plan || 'month', createdAt: null, expiresAt: null, invalidated: false, invalidatedAt: null }
            : { ...e };
          return { ...base, plan: rec.plan || base.plan || 'month', used: true, usedBy: normalizedKey, usedAt: rec.usedAt };
        });
        await cardKv.put('redeem:index', JSON.stringify(nextIdx));
        return cardJson({
          success: true,
          code: normalizedCode,
          plan: rec.plan,
          months: rec.plan === 'permanent' ? null : (rec.plan === 'year' ? 12 : 1),
          permanent: rec.plan === 'permanent',
          updateServiceExpireAt: newExpire,
        });
      } catch (e) {
        console.error('[卡密/update-service/redeem] 错误:', e.message);
        return cardJson({ success: false, error: '服务器错误' }, 500);
      }
    }

    // ==================== 原有代理逻辑 ====================

    // ★ 微信 wx_mini_1 策略（蟠桃修复分析 MD 第三节），与 public/_worker.js 保持一致：
    //   大厅域（xxz-xyzw / ucenter）Origin=servicewechat + Referer=page-frame.html +
    //   X-Requested-With + xweb_xhr；战场域（service-battle）Origin/Referer 按 host
    //   动态对齐 + xweb_xhr；comb-platform 用 open.weixin.qq.com。UA 统一 PC 微信。
    const WX_PC_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36 MicroMessenger/7.0.20.1781(0x6700143B) NetType/WIFI MiniProgramEnv/Windows WindowsWechat/WMPF WindowsWechat(0x63090a13) UnifiedPCWindowsWechat(0xf2541937) XWEB/19823';
    const WX_PAGE = 'https://servicewechat.com/wx0840558555a454ed/331/page-frame.html';
    const WX_MINI_HEADERS = {
      'User-Agent': WX_PC_UA,
      'Origin': 'https://servicewechat.com',
      'Referer': WX_PAGE,
      'X-Requested-With': 'XMLHttpRequest',
      'xweb_xhr': '1',
    };
    const battleOrigin = 'https://xxz-xyzw-service-battle.hortorgames.com';
    const WX_BATTLE_HEADERS = {
      'User-Agent': WX_PC_UA,
      'Origin': battleOrigin,
      'Referer': battleOrigin + '/',
      'xweb_xhr': '1',
    };

    // QQ 互联扫码：ptlogin2 出码/轮询、graph 换 code 均依赖上游 Cookie 串流程，
    // 而 Set-Cookie 带 Domain=*.qq.com 浏览器存不住，故由代理转手 Cookie 罐（见下方处理逻辑）。
    const QQ_PTLOGIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

    // 抖音扫码：与 vite.config.js 的 douyinProxyPlugin、src/utils/douyinOAuth.ts 的
    // DOUYIN_UA 必须逐字一致（a_bogus 的指纹里含 UA，不一致会被风控拦成 4031）。
    const DOUYIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
    const DOUYIN_HEADERS = {
      'User-Agent': DOUYIN_UA,
      'Accept': '*/*',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      'Origin': 'https://www.douyin.com',
      'Referer': 'https://www.douyin.com/'
    };

    // Proxy configuration
    const proxies = [
      {
        prefix: '/api/weixin-long',
        target: 'https://long.open.weixin.qq.com',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Linux; Android 7.0; Mi-4c Build/NRD90M; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/53.0.2785.49 Mobile MQQBrowser/6.2 TBS/043632 Safari/537.36 MicroMessenger/6.6.1.1220(0x26060135) NetType/WIFI Language/zh_CN',
          'Accept': '*/*',
          'Referer': 'https://open.weixin.qq.com/'
        }
      },
      {
        prefix: '/api/weixin',
        target: 'https://open.weixin.qq.com',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Linux; Android 7.0; Mi-4c Build/NRD90M; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/53.0.2785.49 Mobile MQQBrowser/6.2 TBS/043632 Safari/537.36 MicroMessenger/6.6.1.1220(0x26060135) NetType/WIFI Language/zh_CN',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
          'Referer': 'https://open.weixin.qq.com/'
        }
      },
      {
        prefix: '/api/ucenter',
        target: 'https://ucenter-app-server.hortorgames.com',
        headers: {
          ...WX_MINI_HEADERS,
          'Host': 'ucenter-app-server.hortorgames.com',
          'Connection': 'keep-alive',
          'Content-Type': 'application/json; charset=utf-8'
        }
      },
      {
        prefix: '/api/hortor',
        target: 'https://comb-platform.hortorgames.com',
        headers: {
          'User-Agent': WX_PC_UA,
          'Accept': '*/*',
          'Host': 'comb-platform.hortorgames.com',
          'Connection': 'keep-alive',
          'Content-Type': 'text/plain; charset=utf-8',
          'Origin': 'https://open.weixin.qq.com',
          'Referer': 'https://open.weixin.qq.com/'
        }
      },
      {
        // ★ 蟠桃/盐场战斗域：此前无中继规则，浏览器直连时 Origin 是页面域名，
        //   服务端判「客户端数据异常」（MD 第二节 wx_mini_1 抓包）
        prefix: '/api/battle',
        target: 'https://xxz-xyzw-service-battle.hortorgames.com',
        headers: {
          ...WX_BATTLE_HEADERS,
          'Host': 'xxz-xyzw-service-battle.hortorgames.com',
          'Connection': 'keep-alive'
        }
      },
      {
        // ★ 盐场/蟠桃新服（xxz-xyzw-new）：客户端 game.html 的 HTTP 改写会打到 /api/new。
        //   此前只有 WS 中继（/ws-salt），HTTP 链接一条都没改写，盐场/蟠桃的接口请求
        //   从页面直接跨域发出（Origin 非微信身份）→ 服务端回「客户端数据异常」。
        prefix: '/api/new',
        target: 'https://xxz-xyzw-new.hortorgames.com',
        headers: {
          ...WX_MINI_HEADERS,
          'Host': 'xxz-xyzw-new.hortorgames.com',
          'Connection': 'keep-alive'
        }
      },
      {
        prefix: '/api/xyzw',
        target: 'https://xxz-xyzw.hortorgames.com',
        headers: {
          ...WX_MINI_HEADERS,
          'Host': 'xxz-xyzw.hortorgames.com',
          'Connection': 'keep-alive'
        }
      },
      {
        // QQ 互联扫码：ptqrshow 出二维码（同时下发 qrsig），ptqrlogin 轮询状态。
        prefix: '/api/ptlogin2',
        target: 'https://ssl.ptlogin2.qq.com',
        headers: {
          'User-Agent': QQ_PTLOGIN_UA,
          'Accept': 'image/avif,image/webp,image/*,*/*;q=0.8',
          'Referer': 'https://xui.ptlogin2.qq.com/'
        },
        cookieJar: true
      },
      {
        // QQ 互联 OpenAPI：扫码确认后跟随 login_jump 换 OAuth code，同样依赖登录态 Cookie。
        // 用 manual 重定向，把 302 Location 摘出来交给前端（x-qq-location），前端据此换 code。
        prefix: '/api/graph',
        target: 'https://graph.qq.com',
        headers: {
          'User-Agent': QQ_PTLOGIN_UA,
          'Accept': '*/*',
          'Referer': 'https://graph.qq.com/'
        },
        cookieJar: true,
        redirect: 'manual'
      },
      {
        prefix: '/api/manifest',
        target: 'https://xxz-xyzw.hortorgames.com',
        rewrite: '/login/manifest',
        headers: {
          ...WX_MINI_HEADERS,
          'Host': 'xxz-xyzw.hortorgames.com'
        }
      },
      // ===== 抖音扫码登录 =====
      // 抖音侧全程依赖上游 Cookie（ttwid → sessionid），Set-Cookie 的 Domain 是
      // *.douyin.com / *.bytedance.com，浏览器存不住，故与 QQ 一样走 Cookie 罐：
      // 前端用 x-dy-cookies 请求头带回，代理翻成 Cookie；响应的 Set-Cookie 收进 x-dy-cookies。
      // 注意 check_qrconnect 的 query 被 a_bogus 覆盖签名，代理层只透传不重排。
      {
        prefix: '/api/dy-ttwid',
        target: 'https://ttwid.bytedance.com',
        rewrite: '/ttwid/union/register/',
        headers: DOUYIN_HEADERS,
        cookieJar: true,
        dyCookie: true,
        // ttwid 会落在中间 302 的 Set-Cookie 上，必须逐跳收集（文档 §5.1）
        dyMultiHop: true
      },
      {
        prefix: '/api/dy-passport',
        target: 'https://login.douyin.com',
        headers: DOUYIN_HEADERS,
        cookieJar: true,
        dyCookie: true
      },
      {
        prefix: '/api/dy-mg',
        target: 'https://minigame.zijieapi.com',
        headers: DOUYIN_HEADERS,
        cookieJar: true,
        dyCookie: true
      },
      {
        // 跟随扫码确认后的回调地址（限定 *.douyin.com）收 sessionid
        prefix: '/api/dy-follow',
        dyFollow: true,
        headers: DOUYIN_HEADERS,
        cookieJar: true,
        dyCookie: true
      }
    ].sort((a, b) => b.prefix.length - a.prefix.length); // Sort by length descending to match longest prefix first

    // Find matching proxy
    const proxy = proxies.find(p => url.pathname.startsWith(p.prefix));

    if (proxy) {
      // Construct new URL
      let targetBase = proxy.target;
      let targetPath = url.pathname.replace(proxy.prefix, proxy.rewrite || '') || '/';
      let targetSearch = url.search;

      // 抖音回调跟随：目标地址由前端用 __dyurl 传进来，限定 douyin.com / *.douyin.com
      if (proxy.dyFollow) {
        let jumped = null;
        try {
          jumped = new URL(url.searchParams.get('__dyurl') || '');
        } catch {
          jumped = null;
        }
        if (!jumped || !/(?:^|\.)douyin\.com$/.test(jumped.hostname)) {
          return new Response(JSON.stringify({ error: 'dy-follow 目标不在 douyin.com 之内' }), {
            status: 400,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' }
          });
        }
        targetBase = jumped.origin;
        targetPath = jumped.pathname;
        targetSearch = jumped.search;
      }

      const targetUrl = new URL(targetBase);
      targetUrl.pathname = targetPath;
      targetUrl.search = targetSearch;

      // 抖音登录回调跟随：sessionid 可能落在中间 302 的 Set-Cookie 上，
      // fetch(redirect:'follow') 只保留最后一跳的响应头，必须手动逐跳跟随、
      // 逐跳累积 Cookie 并带回下一跳（与 vite.config.js 的 dy-follow 一致）。
      if (proxy.dyFollow || proxy.dyMultiHop) {
        const jarMap = new Map();
        const absorb = (text) => {
          String(text || '').split(';').forEach((pair) => {
            const idx = pair.indexOf('=');
            if (idx <= 0) return;
            jarMap.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
          });
        };
        const jarString = () => [...jarMap.entries()].map(([k, v]) => `${k}=${v}`).join('; ');

        absorb(request.headers.get('x-dy-cookies') || '');

        // ttwid 注册是 POST，body 要先读进内存才能跨跳重放（307/308）
        let currentMethod = request.method || 'GET';
        let currentBody = proxy.dyMultiHop ? await request.arrayBuffer() : undefined;

        // 保留原请求头（Content-Type 等），再叠加代理固定头
        const baseHeaders = new Headers(request.headers);
        baseHeaders.delete('cookie');
        baseHeaders.delete('x-dy-cookies');
        baseHeaders.delete('host');
        Object.entries(proxy.headers).forEach(([key, value]) => baseHeaders.set(key, value));

        let current = targetUrl.toString();
        let resp = null;
        for (let hop = 0; hop < 6; hop += 1) {
          const hopHeaders = new Headers(baseHeaders);
          const jarText = jarString();
          if (jarText) hopHeaders.set('Cookie', jarText);

          const hopResp = await fetch(current, {
            method: currentMethod,
            headers: hopHeaders,
            redirect: 'manual',
            body: currentBody
          });
          for (const item of (hopResp.headers.getSetCookie?.() ?? [])) {
            absorb(String(item).split(';')[0]);
          }

          const location = hopResp.headers.get('location');
          if (hopResp.status >= 300 && hopResp.status < 400 && location) {
            // 301/302/303 浏览器转成 GET 并丢 body；307/308 保留
            if (hopResp.status !== 307 && hopResp.status !== 308) {
              currentMethod = 'GET';
              currentBody = undefined;
            }
            current = new URL(location, current).toString();
            continue;
          }
          resp = hopResp;
          break;
        }

        if (!resp) {
          return new Response(JSON.stringify({ error: '回调跳转次数过多，未拿到最终响应' }), {
            status: 502,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' }
          });
        }

        const outHeaders = new Headers(corsHeaders);
        outHeaders.set('Content-Type', resp.headers.get('content-type') || 'application/octet-stream');
        outHeaders.set('x-dy-cookies', jarString());
        return new Response(resp.body, { status: resp.status, headers: outHeaders });
      }

      // Prepare request headers
      const newHeaders = new Headers(request.headers);
      
      // Override headers based on proxy config
      Object.entries(proxy.headers).forEach(([key, value]) => {
        newHeaders.set(key, value);
      });

      // Special handling for Host header (Cloudflare might override it, but good to set intention)
      if (proxy.headers.Host) {
        newHeaders.set('Host', proxy.headers.Host);
      }

      // ★ Cookie 罐（QQ 互联 ptlogin2 / graph）：上游 Set-Cookie 带 Domain=*.qq.com，
      //   浏览器在本站域名下存不住。前端把上游 Cookie 用 __cookies 查询参数带回来，
      //   这里翻回 Cookie 请求头；响应里的 Set-Cookie 收进 x-qq-cookie 响应头。
      if (proxy.cookieJar) {
        // 丢掉浏览器自带 Cookie，只用前端带回来的那一份，避免泄漏本站会话
        newHeaders.delete('Cookie');
        if (proxy.dyCookie) {
          // 抖音：Cookie 走 x-dy-cookies 请求头，query 原样保留（被 a_bogus 覆盖签名）
          const held = newHeaders.get('x-dy-cookies') || '';
          newHeaders.delete('x-dy-cookies');
          if (held) newHeaders.set('Cookie', held);
        } else {
          const heldCookies = targetUrl.searchParams.get('__cookies') || '';
          targetUrl.searchParams.delete('__cookies');
          targetUrl.search = targetUrl.searchParams.toString();
          if (heldCookies) newHeaders.set('Cookie', heldCookies);
        }
        // Host 交给 fetch 按 target 自动设置，避免覆盖后上游路由错乱
        newHeaders.delete('Host');
      }

      // Create new request
      const newRequest = new Request(targetUrl.toString(), {
        method: request.method,
        headers: newHeaders,
        body: request.body,
        redirect: proxy.redirect || 'follow'
      });

      try {
        const response = await fetch(newRequest);
        
        // Re-create response to add CORS headers
        const newResponse = new Response(response.body, response);
        Object.entries(corsHeaders).forEach(([key, value]) => {
          newResponse.headers.set(key, value);
        });

        // Cookie 罐：把上游 Set-Cookie 收进 x-qq-cookie 响应头交给前端保管
        if (proxy.cookieJar) {
          const jar = (response.headers.getSetCookie?.() ?? [])
            .map((item) => String(item).split(';')[0].trim())
            .filter((pair) => pair.includes('='))
            .join('; ');
          newResponse.headers.delete('set-cookie');
          if (jar) newResponse.headers.set(proxy.dyCookie ? 'x-dy-cookies' : 'x-qq-cookie', jar);
        }

        // manual 重定向（graph 换 code）：把 302 Location 摘出来交给前端
        if (proxy.redirect === 'manual') {
          const loc = response.headers.get('location');
          if (loc) newResponse.headers.set('x-qq-location', loc);
        }
        
        return newResponse;
      } catch (e) {
        return new Response(JSON.stringify({ error: e.message }), { 
          status: 500, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
        });
      }
    }

    // Serve static assets (Cloudflare Pages)
    // If env.ASSETS is available (e.g. in Cloudflare Pages Functions), use it to fetch static assets
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    // Default response for non-proxy paths
    return new Response('Not Found', { status: 404, headers: corsHeaders });
  }
};
