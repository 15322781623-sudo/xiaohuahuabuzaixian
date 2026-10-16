/**
 * 本地资源管理器 — 读取 Electron asar 资源包（如 dds.2.36.8.asar）
 * 浏览器端惰性读取：仅解析头部目录建立 uuid 索引，按需 File.slice 读取单个条目
 * 文件句柄通过 File System Access API 持久化到 IndexedDB（下次免重选）
 *
 * 另有「贴图条目缓存」：登录页运行时把命中的 asar 条目落到同源 IndexedDB，
 * 供拿不到 asar 句柄的独立游戏窗口（如批量日常页「跳转游戏界面」打开的窗口）
 * 优先读取 —— 独立窗口 miss 时仍回退 CDN，不影响游戏运行。
 */

const DB_NAME = '__local_res_db__';
const STORE = 'handles';
const HANDLE_KEY = 'asarHandle';
const ENTRY_STORE = 'entries';            // uuid → { uuid, src, ts, size, b(Blob) }
const ENTRY_MAX = 1500;                   // 条目上限，超出清理最旧 10%
const ENTRY_SINGLE_MAX = 8 * 1024 * 1024; // 单条上限，超过不缓存（避免异常大贴图挤占配额）

function idbOpen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      if (!db.objectStoreNames.contains(ENTRY_STORE)) {
        db.createObjectStore(ENTRY_STORE, { keyPath: 'uuid' }).createIndex('ts', 'ts');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('IndexedDB 升级被其它窗口占用阻塞'));
  });
}

function idbOp(mode, fn, store = STORE) {
  return idbOpen().then(db => new Promise((resolve, reject) => {
    if (!db.objectStoreNames.contains(store)) {
      db.close();
      return resolve(undefined);
    }
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => { db.close(); resolve(req ? req.result : undefined); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  }));
}

const idbGet = key => idbOp('readonly', s => s.get(key));
const idbSet = (key, val) => idbOp('readwrite', s => s.put(val, key));
const idbDel = key => idbOp('readwrite', s => s.delete(key));

/** 弹出文件选择器选择 asar 文件，成功后持久化句柄 */
export async function pickAsarFile() {
  if (window.showOpenFilePicker) {
    const [handle] = await window.showOpenFilePicker({
      types: [{ description: 'asar 资源包', accept: { 'application/octet-stream': ['.asar'] } }]
    });
    try { await idbSet(HANDLE_KEY, handle); } catch (e) { /* 句柄不可持久化时忽略 */ }
    return handle.getFile();
  }
  // 回退: input[type=file]（无法持久化，仅本次会话有效）
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.asar';
    input.onchange = () => input.files && input.files[0] ? resolve(input.files[0]) : reject(new Error('未选择文件'));
    input.click();
  });
}

/**
 * 尝试从 IndexedDB 恢复上次选择的 asar 文件
 * @returns {Promise<{file?: File, needPermission?: boolean}|null>}
 */
export async function restoreAsarFile() {
  if (!window.showOpenFilePicker) return null;
  let handle;
  try { handle = await idbGet(HANDLE_KEY); } catch (e) { return null; }
  if (!handle) return null;
  try {
    const perm = await handle.queryPermission({ mode: 'read' });
    if (perm === 'granted') return { file: await handle.getFile() };
    return { needPermission: true };
  } catch (e) {
    return null;
  }
}

/** 有存储句柄时，请求授权并返回文件（需用户手势内调用），失败返回 null */
export async function requestStoredAsarFile() {
  if (!window.showOpenFilePicker) return null;
  let handle;
  try { handle = await idbGet(HANDLE_KEY); } catch (e) { return null; }
  if (!handle) return null;
  try {
    const perm = await handle.requestPermission({ mode: 'read' });
    if (perm === 'granted') return await handle.getFile();
  } catch (e) {}
  return null;
}

/** 清除持久化的文件句柄 */
export function clearAsarHandle() {
  return idbDel(HANDLE_KEY).catch(() => {});
}

/**
 * 解析 asar 头部目录，建立 uuid → {offset, size} 索引
 * asar 格式: 16字节pickle头(u32LE@4=headerPickleSize, u32LE@12=jsonLen) + 头部JSON + 文件数据区
 * 数据区基址 = 8 + headerPickleSize；条目 offset 相对基址
 */
export async function parseAsarIndex(file) {
  const head = new DataView(await file.slice(0, 16).arrayBuffer());
  const headerPickleSize = head.getUint32(4, true);
  const jsonLen = head.getUint32(12, true);
  if (!jsonLen || jsonLen > 64 * 1024 * 1024) throw new Error('无效的 asar 头部');
  const headerText = await file.slice(16, 16 + jsonLen).text();
  const header = JSON.parse(headerText);
  const dataOffset = 8 + headerPickleSize;
  const index = new Map();
  (function walk(node) {
    const files = node.files || {};
    for (const name in files) {
      const child = files[name];
      if (child.files) { walk(child); continue; }
      if (child.offset === undefined) continue;
      // 文件名形如 uuid.hash.dds，索引键取首个点号前的 uuid
      const dot = name.indexOf('.');
      const uuid = dot > 0 ? name.slice(0, dot) : name;
      index.set(uuid, { offset: Number(child.offset), size: child.size });
    }
  })(header);
  const kind = await detectAsarKind(file, index, dataOffset);
  return { index, dataOffset, count: index.size, kind };
}

/**
 * 采样若干条目的魔数，判断资源包容器类型
 * @returns {Promise<'dds'|'ktx2'|'image'|'unknown'>}
 *   dds  : 可直接软解码（本工具支持）
 *   ktx2 : KTX2/Basis 超压缩 GPU 贴图（本工具不支持，需改用 dds 包）
 */
async function detectAsarKind(file, index, dataOffset) {
  const list = Array.from(index.values());
  if (!list.length) return 'unknown';
  const step = Math.max(1, Math.floor(list.length / 12));
  for (let i = 0; i < list.length; i += step) {
    const ent = list[i];
    const n = Math.min(16, ent.size);
    if (!n) continue;
    let u8;
    try {
      u8 = new Uint8Array(await file.slice(dataOffset + ent.offset, dataOffset + ent.offset + n).arrayBuffer());
    } catch (e) { continue; }
    if (u8.length >= 4 && u8[0] === 0x44 && u8[1] === 0x44 && u8[2] === 0x53 && u8[3] === 0x20) return 'dds';
    if (u8.length >= 8 && u8[0] === 0xAB && u8[1] === 0x4B && u8[2] === 0x54 && u8[3] === 0x58 &&
        u8[4] === 0x20 && u8[5] === 0x32 && u8[6] === 0x30 && u8[7] === 0xBB) return 'ktx2';
    if (u8.length >= 4 && u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4E && u8[3] === 0x47) return 'image';
    if (u8.length >= 3 && u8[0] === 0xFF && u8[1] === 0xD8 && u8[2] === 0xFF) return 'image';
  }
  return 'unknown';
}

// ── 贴图条目缓存（登录页预热 → 独立游戏窗口复用）──

let _entryCount = -1;              // 已知条目数，-1 表示未知
let _entryWriteChain = Promise.resolve();
let _entryWarned = false;          // 写入失败只提示一次，避免刷屏

/**
 * 写入一条贴图缓存（登录页读到 asar 条目时调用）
 * @param {string} uuid 资源 uuid
 * @param {ArrayBuffer|Blob} data 条目字节
 * @param {string} [src] 来源标识（asar 文件名+大小），用于换包后失效旧缓存
 */
export function putCachedEntry(uuid, data, src) {
  // 串行化写入，避免并发事务与淘汰逻辑互相干扰
  _entryWriteChain = _entryWriteChain
    .then(() => _putCachedEntry(uuid, data, src))
    .catch(e => {
      if (!_entryWarned) {
        _entryWarned = true;
        console.warn('[本地资源] 贴图缓存写入失败(后续不再重复提示):', (e && e.message) || e);
      }
    });
  return _entryWriteChain;
}

async function _putCachedEntry(uuid, data, src) {
  if (!uuid || !data) return;
  const size = data.byteLength !== undefined ? data.byteLength : (data.size || 0);
  if (!size || size > ENTRY_SINGLE_MAX) return;
  const blob = data instanceof Blob ? data : new Blob([data]);
  await idbOp('readwrite', s => s.put({ uuid, src: src || '', ts: Date.now(), size, b: blob }), ENTRY_STORE);
  if (_entryCount < 0) {
    try { _entryCount = await idbOp('readonly', s => s.count(), ENTRY_STORE); } catch (e) { _entryCount = -1; }
  } else {
    _entryCount++;
  }
  if (_entryCount > ENTRY_MAX) {
    const removed = await _evictOldest();
    if (removed > 0) _entryCount = Math.max(0, _entryCount - removed);
  }
}

/** 按 ts 升序删除最旧的约 10% 条目，返回实际删除条数 */
async function _evictOldest() {
  const target = Math.ceil(ENTRY_MAX * 0.1);
  let removed = 0;
  try {
    await idbOpen().then(db => new Promise((resolve, reject) => {
      if (!db.objectStoreNames.contains(ENTRY_STORE)) { db.close(); return resolve(); }
      const tx = db.transaction(ENTRY_STORE, 'readwrite');
      const req = tx.objectStore(ENTRY_STORE).index('ts').openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur || removed >= target) return;
        cur.delete();
        removed++;
        cur.continue();
      };
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    }));
  } catch (e) { /* 淘汰失败不影响主流程 */ }
  return removed;
}

/** 统计贴图缓存条目数与占用体积 */
export function getCachedEntryStats() {
  return idbOpen().then(db => new Promise((resolve, reject) => {
    if (!db.objectStoreNames.contains(ENTRY_STORE)) {
      db.close();
      return resolve({ count: 0, bytes: 0 });
    }
    let count = 0, bytes = 0;
    const tx = db.transaction(ENTRY_STORE, 'readonly');
    const req = tx.objectStore(ENTRY_STORE).openCursor();
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) return;
      count++;
      try { bytes += (cur.value && cur.value.size) || 0; } catch (e) { /* ignore */ }
      cur.continue();
    };
    tx.oncomplete = () => { db.close(); resolve({ count, bytes }); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  }));
}

/** 清空贴图缓存（只清 entries，绝不动 asar 文件句柄所在的 handles） */
export function clearCachedEntries() {
  _entryCount = 0;
  return idbOp('readwrite', s => s.clear(), ENTRY_STORE).catch(() => {});
}
