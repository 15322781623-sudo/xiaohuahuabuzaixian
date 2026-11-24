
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

/**
 * 保存卡密数据到 KV，并更新索引
 */
async function saveCard(kv, cardKey, data) {
  if (!kv) throw new Error('CARD_KV 未绑定');
  await kv.put(`card:${cardKey}`, JSON.stringify(data));
  // 更新索引
  await addCardToIndex(kv, cardKey);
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
      for (const obj of page.objects) {
        let updatedAt = (obj.customMetadata && obj.customMetadata.updatedAt) || '';
        // 兼容旧版 Worker：旧快照未写 customMetadata，需回源取对象并解析正文里的 updatedAt。
        // 注意 list() 返回的 obj 没有 .text()/.arrayBuffer()，必须用 get() 重新取完整对象。
        if (!updatedAt) {
          try {
            const full = await env.CFG_BUCKET.get(obj.key);
            if (full) updatedAt = JSON.parse(await full.text()).updatedAt || '';
          } catch { /* ignore */ }
        }
        list.push({ name: obj.key.slice(CFG_SNAPSHOT_PREFIX(username).length), updatedAt, size: obj.size });
      }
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
        return new Response(raw, { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      }
      const raw = await getCloudCfgSnapshot(env, username, device);
      if (!raw) return cloudJsonResp({ error: '该设备配置不存在' }, 404, corsHeaders);
      return new Response(raw, { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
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

    // 账号列表 + 数据存入情况
    if (path === '/api/cloud/admin/users' && request.method === 'GET') {
      const users = [];
      let cursor;
      do {
        const page = await kv.list({ prefix: 'clouduser:', cursor });
        for (const k of page.keys) {
          const uname = k.name.slice('clouduser:'.length);
          let user = {};
          try { user = JSON.parse(await kv.get(k.name)) || {}; } catch { /* ignore */ }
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
          users.push({
            username: uname,
            createdAt: user.createdAt || null,
            approved: !!user.approved,
            hasConfig,
            configUpdatedAt,
            configSize,
            configKeys,
          });
        }
        cursor = page.list_complete ? undefined : page.cursor;
      } while (cursor);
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
        return new Response(raw, { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
      }
      const cfgs = await listCloudCfgSnapshots(env, uname);
      if (!cfgs.length) return cloudJsonResp({ error: '该账号云端暂无配置' }, 404, corsHeaders);
      const raw = await getCloudCfgSnapshot(env, uname, cfgs[0].name);
      if (!raw) return cloudJsonResp({ error: '该账号云端暂无配置' }, 404, corsHeaders);
      return new Response(raw, { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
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

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    
    // CORS headers
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With, X-Admin-Password, X-Device-Id, X-Card-Key, X-Cfg-Encoding',
    };

    // Handle OPTIONS request
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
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

    // ==================== 主游戏 WebSocket 中继（网页版） ====================
    // 浏览器连同源 wss://<origin>/ws-agent/<path>，由 Worker 建立到
    // wss://xxz-xyzw.hortorgames.com/<path> 的真实连接，并重写 Origin 为 servicewechat
    // （服务端据该 Origin 校验「客户端数据异常」），绕过浏览器禁改 WS Origin 限制。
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

    // ==================== 战场域 WebSocket 中继（网页版蟠桃/盐场战斗） ====================
    // MD wx_mini_1：战场域 Origin/Referer 按连接 host 动态对齐（不是 servicewechat.com）。
    // 浏览器连同源 wss://<origin>/ws-battle/<path>，由 Worker 建立到
    // wss://xxz-xyzw-service-battle.hortorgames.com/<path> 的真实连接。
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

    // ==================== 微信小程序活动 HTTP 代理（网页版蟠桃园等） ====================
    // 这些后台校验微信身份头，浏览器禁改 Origin/Host/UA 且 X-WeApp 会触发 CORS 预检，
    // 故由 Worker 服务端注入后转发。仅匹配下列 /api/* 前缀，不影响云端配置(/api/cloud)、
    // APK 更新(/api/apk)、卡密(/api/card) 等既有接口。对齐 wrangler._worker.js。
    {
      // ★ 微信 wx_mini_1 策略（蟠桃修复分析 MD 第三节）：
      //   大厅域（xxz-xyzw / ucenter）Origin=servicewechat + Referer=page-frame.html +
      //   X-Requested-With + xweb_xhr；战场域（service-battle）Origin/Referer 按 host
      //   动态对齐 + xweb_xhr；comb-platform 用 open.weixin.qq.com。UA 统一 PC 微信。
      const WX_PC_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36 MicroMessenger/7.0.20.1781(0x6700143B) NetType/WIFI MiniProgramEnv/Windows WindowsWechat/WMPF WindowsWechat(0x63090a13) UnifiedPCWindowsWechat(0xf2541937) XWEB/19823';
      const WX_PAGE = 'https://servicewechat.com/wx0840558555a454ed/331/page-frame.html';
      // 大厅域头（xxz-xyzw / ucenter）：微信 PC 小程序页面地址 + XHR 标记
      const WX_MINI_HEADERS = {
        'User-Agent': WX_PC_UA,
        'Origin': 'https://servicewechat.com',
        'Referer': WX_PAGE,
        'X-Requested-With': 'XMLHttpRequest',
        'xweb_xhr': '1',
      };
      // 战场域头：Origin/Referer 按连接 host 动态对齐（MD 3.1「战场域按连接 host 动态对齐」）
      const battleOrigin = 'https://xxz-xyzw-service-battle.hortorgames.com';
      const WX_BATTLE_HEADERS = {
        'User-Agent': WX_PC_UA,
        'Origin': battleOrigin,
        'Referer': battleOrigin + '/',
        'xweb_xhr': '1',
      };
      const WX_UA_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.3(0x18000303) NetType/WIFI Language/zh_CN';
      const WX_UA_ANDROID = 'Mozilla/5.0 (Linux; Android 12; 22081212C Build/SKQ1.220303.001) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/95.0.4638.74 MQQBrowser/12.0 Safari/537.36 MicroMessenger/8.0.3(0x28000219) Process/tools WeChatIMK/1.5.0 HWHWX/12.0 Language/zh_CN ABI/arm64';
      const WX_PROXIES = [
        { prefix: '/api/wechat', target: 'https://servicewechat.com', headers: { 'User-Agent': WX_UA_IOS, 'Accept': '*/*', 'Referer': 'https://servicewechat.com/', 'Host': 'servicewechat.com', 'X-WeApp': 'xyzw' } },
        { prefix: '/api/wxmini', target: 'https://appservice.qq.com', headers: { 'User-Agent': WX_UA_ANDROID, 'Accept': 'application/json', 'Referer': 'https://appservice.qq.com/' } },
        { prefix: '/api/weixin', target: 'https://open.weixin.qq.com', headers: { 'User-Agent': WX_UA_ANDROID, 'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8', 'Referer': 'https://open.weixin.qq.com/' } },
        { prefix: '/api/weixin-long', target: 'https://long.open.weixin.qq.com', headers: { 'User-Agent': WX_UA_ANDROID, 'Accept': '*/*', 'Referer': 'https://open.weixin.qq.com/' } },
        { prefix: '/api/hortor', target: 'https://comb-platform.hortorgames.com', headers: { 'User-Agent': WX_PC_UA, 'Accept': '*/*', 'Host': 'comb-platform.hortorgames.com', 'Origin': 'https://open.weixin.qq.com', 'Referer': 'https://open.weixin.qq.com/' } },
        { prefix: '/api/ucenter', target: 'https://ucenter-app-server.hortorgames.com', headers: { ...WX_MINI_HEADERS, 'Host': 'ucenter-app-server.hortorgames.com' } },
        { prefix: '/api/manifest', target: 'https://xxz-xyzw.hortorgames.com', rewrite: '/login/manifest', headers: { ...WX_MINI_HEADERS, 'Host': 'xxz-xyzw.hortorgames.com' } },
        // ★ 蟠桃/盐场战斗域：此前完全没有中继规则，浏览器直连时 Origin 是页面域名，
        //   服务端直接判「客户端数据异常，请使用官方最新客户端」（MD 第二节 wx_mini_1）
        { prefix: '/api/battle', target: 'https://xxz-xyzw-service-battle.hortorgames.com', headers: { ...WX_BATTLE_HEADERS, 'Host': 'xxz-xyzw-service-battle.hortorgames.com' } },
        // ★ 盐场/蟠桃新服（xxz-xyzw-new）：客户端 game.html 的 HTTP 改写会打到 /api/new。
        //   此前只有 WS 中继（/ws-salt），HTTP 一条都没改写，导致盐场/蟠桃的接口请求
        //   从页面直接跨域发出，Origin/Referer 不是微信身份 → 「客户端数据异常」。
        { prefix: '/api/new', target: 'https://xxz-xyzw-new.hortorgames.com', headers: { ...WX_MINI_HEADERS, 'Host': 'xxz-xyzw-new.hortorgames.com' } },
        { prefix: '/api/xyzw', target: 'https://xxz-xyzw.hortorgames.com', headers: { ...WX_MINI_HEADERS, 'Host': 'xxz-xyzw.hortorgames.com' } },
      ];
      const hit = WX_PROXIES.find((p) => url.pathname === p.prefix || url.pathname.startsWith(p.prefix + '/'));
      if (hit) {
        try {
          const targetUrl = new URL(hit.target);
          targetUrl.pathname = hit.rewrite || (url.pathname.replace(hit.prefix, '') || '/');
          targetUrl.search = url.search;
          const newHeaders = new Headers(request.headers);
          Object.entries(hit.headers).forEach(([k, v]) => newHeaders.set(k, v));
          if (hit.headers.Host) newHeaders.set('Host', hit.headers.Host);
          const upstream = await fetch(new Request(targetUrl.toString(), {
            method: request.method,
            headers: newHeaders,
            body: request.body,
            redirect: 'follow',
          }));
          const resp = new Response(upstream.body, upstream);
          Object.entries(corsHeaders).forEach(([k, v]) => resp.headers.set(k, v));
          return resp;
        } catch (e) {
          return new Response(JSON.stringify({ error: e.message }), { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
        }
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

    // 检查卡密状态（设备是否匹配）
    if (url.pathname === '/api/card/check' && request.method === 'POST') {
      try {
        const { cardKey, deviceId, appVersionCode } = await request.json();
        const normalizedKey = (cardKey || '').toUpperCase().trim();
        if (!normalizedKey || !deviceId) {
          return cardJson({ success: false, error: '参数不完整' }, 400);
        }
        // ✅ 版本验证：2.32.0-2.37.0 旧客户端不会上报 appVersionCode，拒绝验证并提示更新
        // 注意：错误文案必须包含"未激活"关键字，旧客户端 isActivated() 据此清除本地激活记录并锁定在卡密弹窗
        const clientVersionCode = Number(appVersionCode) || 0;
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
        if (card.deviceId !== deviceId) {
          return cardJson({ success: false, error: '设备不匹配' }, 403);
        }
        return cardJson({ success: true, cardKey: normalizedKey, activatedAt: card.activatedAt });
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
        // ✅ 版本验证：2.32.0-2.37.0 旧客户端不会上报 appVersionCode，拒绝激活并提示更新
        const verifyVersionCode = Number(appVersionCode) || 0;
        if (verifyVersionCode < 23800) {
          return cardJson({ success: false, error: '当前软件版本已停用，请更新到 2.38.0 后再激活' }, 400);
        }
        let card = await getCard(cardKv, normalizedKey);
        if (!card) {
          return cardJson({ success: false, error: '卡密不存在' }, 404);
        }
        if (card.status === 'activated') {
          if (card.deviceId === deviceId) {
            return cardJson({ success: true, message: '卡密已激活（当前设备）', activatedAt: card.activatedAt });
          }
          return cardJson({ success: false, error: '卡密已绑定其他设备，请先重置' }, 403);
        }
        // 激活：unused -> activated
        card.status = 'activated';
        card.deviceId = deviceId;
        card.activatedAt = new Date().toISOString();
        await saveCard(cardKv, normalizedKey, card);
        return cardJson({ success: true, message: '激活成功', activatedAt: card.activatedAt });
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
        // 使用索引列表
        const index = await getCardIndex(cardKv);
        // ✅ 优化：并行读取所有卡密，大幅提升响应速度
        const cardPromises = index.map(async (cardKey) => {
          const data = await getCard(cardKv, cardKey);
          if (!data) return null;
          return {
            cardKey,
            status: data.status || 'unused',
            createdAt: data.createdAt || null,
            deviceId: data.deviceId || null,
            activatedAt: data.activatedAt || null,
            resetCount: data.resetCount || 0,
            lastResetAt: data.lastResetAt || null,
          };
        });
        const results = await Promise.all(cardPromises);
        const cards = results.filter(Boolean);
        return cardJson({ success: true, cards });
      } catch (e) {
        console.error('[卡密/list] 错误:', e.message);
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
          await cardKv.delete(`card:${normalizedTarget}`);
          await removeCardFromIndex(cardKv, normalizedTarget);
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

    // ==================== 原有代理逻辑 ====================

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
          'User-Agent': 'Mozilla/5.0 (Linux; Android 12; 22081212C Build/SKQ1.220303.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/136.0.7103.60 Mobile Safari/537.36',
          'Accept': '*/*',
          'Host': 'ucenter-app-server.hortorgames.com',
          'Connection': 'keep-alive',
          'Content-Type': 'application/json; charset=utf-8'
        }
      },
      {
        prefix: '/api/hortor',
        target: 'https://comb-platform.hortorgames.com',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Linux; Android 12; 23117RK66C Build/V417IR; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/95.0.4638.74 Mobile Safari/537.36',
          'Accept': '*/*',
          'Host': 'comb-platform.hortorgames.com',
          'Connection': 'keep-alive',
          'Content-Type': 'text/plain; charset=utf-8',
          'Origin': 'https://open.weixin.qq.com',
          'Referer': 'https://open.weixin.qq.com/'
        }
      }
    ].sort((a, b) => b.prefix.length - a.prefix.length); // Sort by length descending to match longest prefix first

    // Find matching proxy
    const proxy = proxies.find(p => url.pathname.startsWith(p.prefix));

    if (proxy) {
      // Construct new URL
      const targetUrl = new URL(proxy.target);
      targetUrl.pathname = url.pathname.replace(proxy.prefix, '') || '/';
      targetUrl.search = url.search;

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

      // Create new request
      const newRequest = new Request(targetUrl.toString(), {
        method: request.method,
        headers: newHeaders,
        body: request.body,
        redirect: 'follow'
      });

      try {
        const response = await fetch(newRequest);
        
        // Re-create response to add CORS headers
        const newResponse = new Response(response.body, response);
        Object.entries(corsHeaders).forEach(([key, value]) => {
          newResponse.headers.set(key, value);
        });
        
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
