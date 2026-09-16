/**
 * CDN 贴图缓存（IndexedDB `xyzw-cdn-img` / store `img`）备份：导出 / 导入
 *
 * 缓存库与游戏侧共用（见 public/game/cdn-texture-loader.js 的 cacheKey/imgDbPut），条目结构：
 *   { k: 缓存键, b: Blob, u: 资源URL, v: 游戏版本, t: 写入时间 }
 * 不可变资源（URL 自带 /native/<xx>/<uuid>.<hash>.ext）的键就是 URL 本身，
 * 其余图片的键为 URL + bundle 版本；因此导出的备份可跨设备/跨浏览器导入复用，
 * 版本不同的条目在游戏侧自然 miss 后重新从 CDN 下载覆盖。
 *
 * 备份文件格式（扩展名 .xzcb，单文件自包含二进制容器，避免 base64 膨胀）：
 *   [0, 8)       magic "XZWCDN1\n"
 *   [8, 12)      u32 LE  头部 JSON 字节长度 H
 *   [12, 12+H)   头部 JSON { v: 1, exportedAt, count, bytes, entries: [{ k, u, v, t, size, off }] }
 *   之后         各条目原始字节，按 entries 顺序紧密排列（off 相对该区块起点）
 */

export const CDN_IMG_DB = 'xyzw-cdn-img';
export const CDN_IMG_STORE = 'img';

const MAGIC = 'XZWCDN1\n';
const MAGIC_LEN = 8;
const HEAD_LEN_BYTES = 4;
const BASE_OFFSET = MAGIC_LEN + HEAD_LEN_BYTES; // 12
const HEADER_MAX = 64 * 1024 * 1024;            // 头部上限，防异常文件
const IMPORT_CHUNK = 200;                        // 分批写入，避免单事务过大

/** 打开缓存库（版本与游戏侧保持一致，避免升级阻塞） */
export function openCdnImgDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('当前环境不支持 IndexedDB'));
    const req = indexedDB.open(CDN_IMG_DB, 1);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(CDN_IMG_STORE)) db.createObjectStore(CDN_IMG_STORE, { keyPath: 'k' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('打开缓存库失败'));
  });
}

/** 选择备份文件（优先 File System Access API，回退 input[type=file]） */
export async function pickCdnCacheBackupFile() {
  if (window.showOpenFilePicker) {
    const [handle] = await window.showOpenFilePicker({
      types: [{ description: 'CDN 贴图缓存备份', accept: { 'application/octet-stream': ['.xzcb'] } }]
    });
    return handle.getFile();
  }
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.xzcb,application/octet-stream';
    input.onchange = () => (input.files && input.files[0] ? resolve(input.files[0]) : reject(new Error('未选择文件')));
    input.click();
  });
}

/**
 * 导出全部缓存为单个备份文件
 * @returns {Promise<{blob: Blob|null, count: number, bytes: number}>} 无条目时 blob 为 null
 */
export async function exportCdnImgCache() {
  const db = await openCdnImgDb();
  try {
    if (!db.objectStoreNames.contains(CDN_IMG_STORE)) return { blob: null, count: 0, bytes: 0 };
    const items = await new Promise((resolve, reject) => {
      const list = [];
      const tx = db.transaction(CDN_IMG_STORE, 'readonly');
      const req = tx.objectStore(CDN_IMG_STORE).openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) return;
        const val = cur.value || {};
        // 只取元数据与 Blob 引用，不读取字节内容
        if (val.k && val.b && val.b.size) {
          list.push({ k: String(val.k), u: val.u || '', v: val.v || '', t: Number(val.t) || 0, b: val.b });
        }
        cur.continue();
      };
      tx.oncomplete = () => resolve(list);
      tx.onerror = () => reject(tx.error || new Error('读取缓存失败'));
    });
    if (!items.length) return { blob: null, count: 0, bytes: 0 };

    let off = 0;
    let bytes = 0;
    const entries = items.map((it) => {
      const size = it.b.size || 0;
      const item = { k: it.k, size, off };
      if (it.u) item.u = it.u;
      if (it.v) item.v = it.v;
      if (it.t) item.t = it.t;
      off += size;
      bytes += size;
      return item;
    });

    const encoder = new TextEncoder();
    const headerBytes = encoder.encode(
      JSON.stringify({ v: 1, exportedAt: Date.now(), count: entries.length, bytes, entries })
    );
    const lenBuf = new ArrayBuffer(HEAD_LEN_BYTES);
    new DataView(lenBuf).setUint32(0, headerBytes.length, true);
    // Blob 部件直接引用 IndexedDB 中的 Blob，不会把字节复制进 JS 内存
    const parts = [encoder.encode(MAGIC), lenBuf, headerBytes];
    items.forEach((it) => parts.push(it.b));
    return { blob: new Blob(parts, { type: 'application/octet-stream' }), count: entries.length, bytes };
  } finally {
    db.close();
  }
}

/**
 * 导入备份文件（同键覆盖，与现有缓存合并）
 * @param {File|Blob} file 备份文件
 * @param {(done: number, total: number) => void} [onProgress] 进度回调
 * @returns {Promise<{count: number, skipped: number, total: number}>}
 */
export async function importCdnImgCache(file, onProgress) {
  if (!file) throw new Error('未选择备份文件');
  if (file.size < BASE_OFFSET) throw new Error('文件损坏：长度不足');

  const headBuf = await file.slice(0, BASE_OFFSET).arrayBuffer();
  const magic = new TextDecoder().decode(new Uint8Array(headBuf, 0, MAGIC_LEN));
  if (magic !== MAGIC) throw new Error('不是有效的 CDN 贴图缓存备份文件');
  const headerLen = new DataView(headBuf).getUint32(MAGIC_LEN, true);
  if (!headerLen || headerLen > HEADER_MAX) throw new Error('文件损坏：头部长度异常');

  const header = JSON.parse(await file.slice(BASE_OFFSET, BASE_OFFSET + headerLen).text());
  const list = Array.isArray(header && header.entries) ? header.entries : [];
  if (!list.length) return { count: 0, skipped: 0, total: 0 };

  const base = BASE_OFFSET + headerLen;
  const db = await openCdnImgDb();
  let count = 0;
  let skipped = 0;
  try {
    if (!db.objectStoreNames.contains(CDN_IMG_STORE)) throw new Error('缓存库未初始化，请先打开一次游戏窗口');
    for (let i = 0; i < list.length; i += IMPORT_CHUNK) {
      const records = [];
      for (const e of list.slice(i, i + IMPORT_CHUNK)) {
        const size = Number(e && e.size) || 0;
        const off = Number(e && e.off) || 0;
        if (!e || !e.k || size <= 0 || base + off + size > file.size) {
          skipped++;
          continue;
        }
        records.push({
          k: String(e.k),
          b: file.slice(base + off, base + off + size),
          u: e.u || '',
          v: e.v || '',
          // 写入时间取导入时刻：游戏侧超限按 t 升序清理，避免刚导入的条目被当成最旧清掉
          t: Date.now()
        });
      }
      if (records.length) {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(CDN_IMG_STORE, 'readwrite');
          const store = tx.objectStore(CDN_IMG_STORE);
          records.forEach((r) => store.put(r));
          tx.oncomplete = () => resolve();
          tx.onerror = tx.onabort = () => reject(tx.error || new Error('写入缓存失败'));
        });
        count += records.length;
      }
      if (typeof onProgress === 'function') onProgress(Math.min(list.length, i + IMPORT_CHUNK), list.length);
    }
  } finally {
    db.close();
  }
  return { count, skipped, total: list.length };
}

/** 体积格式化：B / KB / MB */
export function formatBytes(b) {
  const n = Number(b) || 0;
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}
