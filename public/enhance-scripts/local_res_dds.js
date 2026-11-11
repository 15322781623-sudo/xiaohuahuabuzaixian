// 本地资源优先加载 (DDS 贴图) — 注入到 game.html 运行
// 数据来源（运行时自动判断）:
//   1) 同源 iframe（游戏登录页）: 父页面(GameLogin.vue)注入的
//        window.__localResProvider = { has(uuid), read(uuid)=>Promise<ArrayBuffer>, count }
//        window.__localResConfig   = { enabled, mode: 'default'|'dds', file, size, src }
//   2) 独立窗口（批量日常页「跳转游戏界面」等）: 无 asar 句柄，回退读取同源
//        IndexedDB `__local_res_db__/entries` 中登录页预热过的贴图条目，
//        配置读 localStorage `__local_res_config__`；未命中条目直接走 CDN
// 原理: 包装 cc.assetManager.downloader.download，命中本地 asar 索引的贴图请求
//       按条目字节魔数分流：普通图片(PNG/JPG/WebP/GIF/BMP)直接透传；
//       DDS(DXT1/DXT3/DXT5、DX10 头的 BC1/BC2/BC3/BC7) → 软解码为 RGBA → PNG blob URL
//       → 交回原始下载管线。任何异常均回退网络下载，不影响游戏正常运行
(function () {
  'use strict';
  if (window.__localResDdsInstalled) return;
  window.__localResDdsInstalled = true;
  var TAG = '[本地资源]';
  var IMG_EXT = { '.png': 1, '.jpg': 1, '.jpeg': 1, '.webp': 1 };
  // 匹配 Cocos native 资源 URL: .../native/xx/<uuid>.<hash>.<ext>
  var NATIVE_RE = /\/native\/[0-9a-zA-Z]{2}\/([^./]+)\.[^/]*$/;
  var urlCache = Object.create(null); // uuid → blob URL（会话级缓存，命中复用免重复解码）
  var hitCount = 0;

  // ★ 用不带 crossOrigin 的 <img> 解码本地字节：
  //   引擎的 downloadImage 会强制 img.crossOrigin='anonymous'，部分环境下 blob: URL
  //   走 CORS 检查会失败 → 贴图加载不出（界面空白且点不动）。这里作为兜底解码通道。
  function decodeBlobByImage(objUrl, onDone) {
    var finished = false;
    function finish(err, data) { if (finished) return; finished = true; onDone(err, data); }
    var img = new Image();
    img.onload = function () { finish(null, img); };
    img.onerror = function () { finish(new Error('blob 解码失败')); };
    try { img.src = objUrl; } catch (e) { finish(e); }
    setTimeout(function () { finish(new Error('blob 解码超时')); }, 15000);
  }

  // ---- 独立窗口: 读取登录页预热到 IndexedDB 的贴图缓存 ----
  var RES_CFG_KEY = '__local_res_config__';
  var RES_DB = '__local_res_db__';
  var RES_ENTRY_STORE = 'entries';
  var missSet = Object.create(null); // 转换/读取失败 uuid，避免重复回退
  var logSet = Object.create(null);  // 仅用于限制「未命中」诊断日志频次（不阻断回退）
  var resDbPromise = null;

  // ---- 运行报告: 独立窗口没有开发者工具，状态写到 localStorage(助手页可读) + 窗口标题(肉眼可见) ----
  var REPORT_KEY = '__local_res_report__';
  var missCount = 0;
  var lastMiss = '';
  var _reportTs = 0;
  function report(force) {
    var now = Date.now();
    if (!force && now - _reportTs < 1000) return; // 命中很频繁，节流写盘
    _reportTs = now;
    var cfg = getConfig();
    var info = {
      ts: now,
      mode: window.__localResProvider ? 'iframe' : 'standalone',
      installed: true,
      enabled: !!(cfg && cfg.enabled && cfg.mode === 'dds'),
      src: configSrc(cfg),
      hit: hitCount,
      miss: missCount,
      lastMiss: lastMiss
    };
    try { localStorage.setItem(REPORT_KEY, JSON.stringify(info)); } catch (e) { /* ignore */ }
    try {
      var tail = ' | 本地贴图 命中' + hitCount + '/未命中' + missCount;
      document.title = / \| 本地贴图/.test(document.title)
        ? document.title.replace(/ \| 本地贴图.*$/, tail)
        : document.title + tail;
    } catch (e) { /* ignore */ }
  }

  // 配置来源: iframe 用父页面注入对象（实时），独立窗口回退 localStorage
  function getConfig() {
    var cfg = window.__localResConfig;
    if (cfg && typeof cfg === 'object') return cfg;
    try {
      var raw = localStorage.getItem(RES_CFG_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) { /* ignore */ }
    return null;
  }

  // 资源包标识（文件名+大小），换包后旧缓存自动失效
  function configSrc(cfg) {
    if (!cfg || !cfg.file) return '';
    return cfg.file + ':' + (cfg.size || 0);
  }

  // 打开缓存库: 不指定版本，避免与助手页面的升级互相阻塞；版本变更时关闭重开
  function openResDb() {
    if (resDbPromise) return resDbPromise;
    resDbPromise = new Promise(function (resolve) {
      try {
        if (typeof indexedDB === 'undefined') return resolve(null);
        var req = indexedDB.open(RES_DB);
        req.onsuccess = function () {
          var db = req.result;
          db.onversionchange = function () {
            try { db.close(); } catch (e) {}
            resDbPromise = null;
          };
          resolve(db);
        };
        req.onerror = function () { resolve(null); };
        req.onblocked = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
    return resDbPromise;
  }

  // 命中返回 ArrayBuffer，未命中/异常返回 null（调用方回退网络）
  function readCachedEntry(uuid, src) {
    return openResDb().then(function (db) {
      if (!db || !db.objectStoreNames || !db.objectStoreNames.contains(RES_ENTRY_STORE)) return null;
      return new Promise(function (resolve) {
        var settled = false;
        var done = function (v) { if (!settled) { settled = true; resolve(v); } };
        try {
          var tx = db.transaction(RES_ENTRY_STORE, 'readonly');
          var req = tx.objectStore(RES_ENTRY_STORE).get(uuid);
          req.onsuccess = function () {
            var v = req.result;
            if (!v || !v.b) return done(null);
            if (src && v.src && v.src !== src) return done(null); // 资源包已更换 → 旧缓存失效
            if (typeof v.b.arrayBuffer === 'function') {
              v.b.arrayBuffer().then(function (ab) { done(ab); }, function () { done(null); });
            } else if (v.b instanceof ArrayBuffer) {
              done(v.b);
            } else {
              done(null);
            }
          };
          req.onerror = function () { done(null); };
          tx.onerror = function () { done(null); };
        } catch (e) { done(null); }
      });
    }).catch(function () { return null; });
  }

  // 魔数识别常见未压缩图片：资源包里混有的 PNG/JPG/WebP 等条目无需软解码，
  // 直接包装 blob 透传给引擎（原先一律走 decodeDDS，非 DDS 条目抛「非DDS文件」→
  // 回退网络；CDN 异常时表现为贴图加载异常）
  function sniffImageType(u8) {
    if (u8.length >= 8 && u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4E && u8[3] === 0x47) return 'image/png';
    if (u8.length >= 3 && u8[0] === 0xFF && u8[1] === 0xD8 && u8[2] === 0xFF) return 'image/jpeg';
    if (u8.length >= 12 && u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46 &&
        u8[8] === 0x57 && u8[9] === 0x45 && u8[10] === 0x42 && u8[11] === 0x50) return 'image/webp';
    if (u8.length >= 6 && u8[0] === 0x47 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x38) return 'image/gif';
    if (u8.length >= 2 && u8[0] === 0x42 && u8[1] === 0x4D) return 'image/bmp';
    return null;
  }

  // ---- DXT1/DXT3/DXT5 (BC1/BC2/BC3) 软解码 ----
  function c565(v, pal, i) {
    // DXT 颜色端点 16bit 位序: R 在高位(11-15)、G 在中(5-10)、B 在低位(0-4)
    var r = (v >> 11) & 31, g = (v >> 5) & 63, b = v & 31;
    pal[i] = (r << 3) | (r >> 2);
    pal[i + 1] = (g << 2) | (g >> 4);
    pal[i + 2] = (b << 3) | (b >> 2);
  }

  function decodeDXT(u8, off, w, h, fmt) {
    // fmt: 1=DXT1(BC1) 3=DXT3(BC2) 5=DXT5(BC3)
    var out = new Uint8ClampedArray(w * h * 4);
    var bw = (w + 3) >> 2, bh = (h + 3) >> 2;
    var pal = new Uint8Array(16);   // 4色 RGBA 调色板
    var aPal = new Uint8Array(8);   // DXT5 alpha 调色板
    var aVals = new Uint8Array(16); // 当前块 16 像素 alpha
    var p = off, k, bits, nbits, bytePos, vi;
    for (var by = 0; by < bh; by++) {
      for (var bx = 0; bx < bw; bx++) {
        if (fmt === 5) {
          var a0 = u8[p], a1 = u8[p + 1];
          aPal[0] = a0; aPal[1] = a1;
          if (a0 > a1) {
            for (k = 1; k < 7; k++) aPal[k + 1] = ((7 - k) * a0 + k * a1) / 7 | 0;
          } else {
            for (k = 1; k < 5; k++) aPal[k + 1] = ((5 - k) * a0 + k * a1) / 5 | 0;
            aPal[6] = 0; aPal[7] = 255;
          }
          // 48bit 索引，3bit/像素，小端逐字节取位
          bits = 0; nbits = 0; bytePos = p + 2;
          for (vi = 0; vi < 16; vi++) {
            while (nbits < 3) { bits |= u8[bytePos++] << nbits; nbits += 8; }
            aVals[vi] = aPal[bits & 7];
            bits >>>= 3; nbits -= 3;
          }
          p += 8;
        } else if (fmt === 3) {
          // DXT3: 8 字节显式 alpha，每像素 4bit（低 nibble 在前）；4bit → 8bit 需位复制(v*17)
          for (vi = 0; vi < 16; vi++) {
            var nib = (vi & 1) ? (u8[p + (vi >> 1)] >> 4) : (u8[p + (vi >> 1)] & 0xF);
            aVals[vi] = (nib << 4) | nib;
          }
          p += 8;
        }
        var c0 = u8[p] | (u8[p + 1] << 8), c1 = u8[p + 2] | (u8[p + 3] << 8);
        c565(c0, pal, 0); c565(c1, pal, 4);
        pal[3] = 255; pal[7] = 255; pal[11] = 255; pal[15] = 255;
        if (fmt === 1 && c0 <= c1) {
          // DXT1 3色+透明模式（仅 BC1 存在该模式）
          pal[8] = (pal[0] + pal[4]) >> 1; pal[9] = (pal[1] + pal[5]) >> 1; pal[10] = (pal[2] + pal[6]) >> 1;
          pal[12] = 0; pal[13] = 0; pal[14] = 0; pal[15] = 0;
        } else {
          pal[8] = (2 * pal[0] + pal[4]) / 3 | 0; pal[9] = (2 * pal[1] + pal[5]) / 3 | 0; pal[10] = (2 * pal[2] + pal[6]) / 3 | 0;
          pal[12] = (pal[0] + 2 * pal[4]) / 3 | 0; pal[13] = (pal[1] + 2 * pal[5]) / 3 | 0; pal[14] = (pal[2] + 2 * pal[6]) / 3 | 0;
        }
        var idxBits = (u8[p + 4] | (u8[p + 5] << 8) | (u8[p + 6] << 16) | (u8[p + 7] << 24)) >>> 0;
        p += 8;
        for (var py = 0; py < 4; py++) {
          var y = (by << 2) + py;
          if (y >= h) continue;
          for (var px = 0; px < 4; px++) {
            var x = (bx << 2) + px;
            if (x >= w) continue;
            var ti = (py << 2) + px;
            var ci = (idxBits >>> (ti << 1)) & 3;
            var o = (y * w + x) << 2;
            out[o] = pal[ci * 4];
            out[o + 1] = pal[ci * 4 + 1];
            out[o + 2] = pal[ci * 4 + 2];
            out[o + 3] = (fmt === 1) ? pal[ci * 4 + 3] : aVals[ti];
          }
        }
      }
    }
    return out;
  }

  // ---- BC7 (BPTC, DX10 BC7 / fourCC 'BC7') 软解码 ----
  // 参考 ImageMagick dds.c ReadBC7Pixels，模式表/权重/anchor/分区表一比一移植
  var BC7_MODE = [
    { pb: 4, ns: 3, cp: 4, ap: 0, np: 6, ip: 3, ip2: 0 }, // 0
    { pb: 6, ns: 2, cp: 6, ap: 0, np: 2, ip: 3, ip2: 0 }, // 1
    { pb: 6, ns: 3, cp: 5, ap: 0, np: 0, ip: 2, ip2: 0 }, // 2
    { pb: 6, ns: 2, cp: 7, ap: 0, np: 4, ip: 2, ip2: 0 }, // 3
    { pb: 0, ns: 1, cp: 5, ap: 6, np: 0, ip: 2, ip2: 3 }, // 4
    { pb: 0, ns: 1, cp: 7, ap: 8, np: 0, ip: 2, ip2: 2 }, // 5
    { pb: 0, ns: 1, cp: 7, ap: 7, np: 2, ip: 4, ip2: 0 }, // 6
    { pb: 6, ns: 2, cp: 5, ap: 5, np: 4, ip: 2, ip2: 0 }  // 7
  ];
  var BC7_W2 = [0, 21, 43, 64];
  var BC7_W3 = [0, 9, 18, 27, 37, 46, 55, 64];
  var BC7_W4 = [0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64];
  var BC7_ANCHOR = [
    [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],
    [15,15,15,15,15,15,15,15,15,15,15,15,15,15,15,15,15,2,8,2,2,8,8,15,2,8,2,2,8,8,2,2,15,15,6,8,2,8,15,15,2,8,2,2,2,15,15,6,6,2,6,8,15,15,2,2,15,15,15,15,15,2,2,15],
    [3,3,15,15,8,3,15,15,8,8,6,6,6,5,3,3,3,3,8,15,3,3,6,10,5,8,8,6,8,5,15,15,8,15,3,5,6,10,8,15,15,3,15,5,15,15,15,15,3,15,5,5,5,8,5,10,5,10,8,13,15,12,3,3],
    [15,8,8,3,15,15,3,8,15,15,15,15,15,15,15,8,15,8,15,3,15,8,15,8,3,15,6,10,15,15,10,8,15,3,15,10,10,8,9,10,6,15,8,15,3,6,6,8,15,3,15,15,15,15,15,15,15,15,15,15,3,15,15,8]
  ];
  // 2 子集分区表（64 行，完整）
  var BC7_PART2 = [
    [0,0,1,1,0,0,1,1,0,0,1,1,0,0,1,1],
    [0,0,0,1,0,0,0,1,0,0,0,1,0,0,0,1],
    [0,1,1,1,0,1,1,1,0,1,1,1,0,1,1,1],
    [0,0,0,1,0,0,1,1,0,0,1,1,0,1,1,1],
    [0,0,0,0,0,0,0,1,0,0,0,1,0,0,1,1],
    [0,0,1,1,0,1,1,1,0,1,1,1,1,1,1,1],
    [0,0,0,1,0,0,1,1,0,1,1,1,1,1,1,1],
    [0,0,0,0,0,0,0,1,0,0,1,1,0,1,1,1],
    [0,0,0,0,0,0,0,0,0,0,0,1,0,0,1,1],
    [0,0,1,1,0,1,1,1,1,1,1,1,1,1,1,1],
    [0,0,0,0,0,0,0,1,0,1,1,1,1,1,1,1],
    [0,0,0,0,0,0,0,0,0,0,0,1,0,1,1,1],
    [0,0,0,1,0,1,1,1,1,1,1,1,1,1,1,1],
    [0,0,0,0,0,0,0,0,1,1,1,1,1,1,1,1],
    [0,0,0,0,1,1,1,1,1,1,1,1,1,1,1,1],
    [0,0,0,0,0,0,0,0,0,0,0,0,1,1,1,1],
    [0,0,0,0,1,0,0,0,1,1,1,0,1,1,1,1],
    [0,1,1,1,0,0,0,1,0,0,0,0,0,0,0,0],
    [0,0,0,0,0,0,0,0,1,0,0,0,1,1,1,0],
    [0,1,1,1,0,0,1,1,0,0,0,1,0,0,0,0],
    [0,0,1,1,0,0,0,1,0,0,0,0,0,0,0,0],
    [0,0,0,0,1,0,0,0,1,1,0,0,1,1,1,0],
    [0,0,0,0,0,0,0,0,1,0,0,0,1,1,0,0],
    [0,1,1,1,0,0,1,1,0,0,1,1,0,0,0,1],
    [0,0,1,1,0,0,0,1,0,0,0,1,0,0,0,0],
    [0,0,0,0,1,0,0,0,1,0,0,0,1,1,0,0],
    [0,1,1,0,0,1,1,0,0,1,1,0,0,1,1,0],
    [0,0,1,1,0,1,1,0,0,1,1,0,1,1,0,0],
    [0,0,0,1,0,1,1,1,1,1,1,0,1,0,0,0],
    [0,0,0,0,1,1,1,1,1,1,1,1,0,0,0,0],
    [0,1,1,1,0,0,0,1,1,0,0,0,1,1,1,0],
    [0,0,1,1,1,0,0,1,1,0,0,1,1,1,0,0],
    [0,1,0,1,0,1,0,1,0,1,0,1,0,1,0,1],
    [0,0,0,0,1,1,1,1,0,0,0,0,1,1,1,1],
    [0,1,0,1,1,0,1,0,0,1,0,1,1,0,1,0],
    [0,0,1,1,0,0,1,1,1,1,0,0,1,1,0,0],
    [0,0,1,1,1,1,0,0,0,0,1,1,1,1,0,0],
    [0,1,0,1,0,1,0,1,1,0,1,0,1,0,1,0],
    [0,1,1,0,1,0,0,1,0,1,1,0,1,0,0,1],
    [0,1,0,1,1,0,1,0,1,0,1,0,0,1,0,1],
    [0,1,1,1,0,0,1,1,1,1,0,0,1,1,1,0],
    [0,0,0,1,0,0,1,1,1,1,0,0,1,0,0,0],
    [0,0,1,1,0,0,1,0,0,1,0,0,1,1,0,0],
    [0,0,1,1,1,0,1,1,1,1,0,1,1,1,0,0],
    [0,1,1,0,1,0,0,1,1,0,0,1,0,1,1,0],
    [0,0,1,1,1,1,0,0,1,1,0,0,0,0,1,1],
    [0,1,1,0,0,1,1,0,1,0,0,1,1,0,0,1],
    [0,0,0,0,0,1,1,0,0,1,1,0,0,0,0,0],
    [0,1,0,0,1,1,1,0,0,1,0,0,0,0,0,0],
    [0,0,1,0,0,1,1,1,0,0,1,0,0,0,0,0],
    [0,0,0,0,0,0,1,0,0,1,1,1,0,0,1,0],
    [0,0,0,0,0,1,0,0,1,1,1,0,0,1,0,0],
    [0,1,1,0,1,1,0,0,1,0,0,1,0,0,1,1],
    [0,0,1,1,0,1,1,0,1,1,0,0,1,0,0,1],
    [0,1,1,0,0,0,1,1,1,0,0,1,1,1,0,0],
    [0,0,1,1,1,0,0,1,1,1,0,0,0,1,1,0],
    [0,1,1,0,1,1,0,0,1,1,0,0,1,0,0,1],
    [0,1,1,0,0,0,1,1,0,0,1,1,1,0,0,1],
    [0,1,1,1,1,1,1,0,1,0,0,0,0,0,0,1],
    [0,0,0,1,1,0,0,0,1,1,1,0,0,1,1,1],
    [0,0,0,0,1,1,1,1,0,0,1,1,0,0,1,1],
    [0,0,1,1,0,0,1,1,1,1,1,1,0,0,0,0],
    [0,0,1,0,0,0,1,0,1,1,1,0,1,1,1,0],
    [0,1,0,0,0,1,0,0,0,1,1,1,0,1,1,1]
  ];
  // 3 子集分区表（64 行，完整）
  var BC7_PART3 = [
    [0,0,1,1,0,0,1,1,0,2,2,1,2,2,2,2],
    [0,0,0,1,0,0,1,1,2,2,1,1,2,2,2,1],
    [0,0,0,0,2,0,0,1,2,2,1,1,2,2,1,1],
    [0,2,2,2,0,0,2,2,0,0,1,1,0,1,1,1],
    [0,0,0,0,0,0,0,0,1,1,2,2,1,1,2,2],
    [0,0,1,1,0,0,1,1,0,0,2,2,0,0,2,2],
    [0,0,2,2,0,0,2,2,1,1,1,1,1,1,1,1],
    [0,0,1,1,0,0,1,1,2,2,1,1,2,2,1,1],
    [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2],
    [0,0,0,0,1,1,1,1,1,1,1,1,2,2,2,2],
    [0,0,0,0,1,1,1,1,2,2,2,2,2,2,2,2],
    [0,0,1,2,0,0,1,2,0,0,1,2,0,0,1,2],
    [0,1,1,2,0,1,1,2,0,1,1,2,0,1,1,2],
    [0,1,2,2,0,1,2,2,0,1,2,2,0,1,2,2],
    [0,0,1,1,0,1,1,2,1,1,2,2,1,2,2,2],
    [0,0,1,1,2,0,0,1,2,2,0,0,2,2,2,0],
    [0,0,0,1,0,0,1,1,0,1,1,2,1,1,2,2],
    [0,1,1,1,0,0,1,1,2,0,0,1,2,2,0,0],
    [0,0,0,0,1,1,2,2,1,1,2,2,1,1,2,2],
    [0,0,2,2,0,0,2,2,0,0,2,2,1,1,1,1],
    [0,1,1,1,0,1,1,1,0,2,2,2,0,2,2,2],
    [0,0,0,1,0,0,0,1,2,2,2,1,2,2,2,1],
    [0,0,0,0,0,0,1,1,0,1,2,2,0,1,2,2],
    [0,0,0,0,1,1,0,0,2,2,1,0,2,2,1,0],
    [0,1,2,2,0,1,2,2,0,0,1,1,0,0,0,0],
    [0,0,1,2,0,0,1,2,1,1,2,2,2,2,2,2],
    [0,1,1,0,1,2,2,1,1,2,2,1,0,1,1,0],
    [0,0,0,0,0,1,1,0,1,2,2,1,1,2,2,1],
    [0,0,2,2,1,1,0,2,1,1,0,2,0,0,2,2],
    [0,1,1,0,0,1,1,0,2,0,0,2,2,2,2,2],
    [0,0,1,1,0,1,2,2,0,1,2,2,0,0,1,1],
    [0,0,0,0,2,0,0,0,2,2,1,1,2,2,2,1],
    [0,0,0,0,0,0,0,2,1,1,2,2,1,2,2,2],
    [0,2,2,2,0,0,2,2,0,0,1,2,0,0,1,1],
    [0,0,1,1,0,0,1,2,0,0,2,2,0,2,2,2],
    [0,1,2,0,0,1,2,0,0,1,2,0,0,1,2,0],
    [0,0,0,0,1,1,1,1,2,2,2,2,0,0,0,0],
    [0,1,2,0,1,2,0,1,2,0,1,2,0,1,2,0],
    [0,1,2,0,2,0,1,2,1,2,0,1,0,1,2,0],
    [0,0,1,1,2,2,0,0,1,1,2,2,0,0,1,1],
    [0,0,1,1,1,1,2,2,2,2,0,0,0,0,1,1],
    [0,1,0,1,0,1,0,1,2,2,2,2,2,2,2,2],
    [0,0,0,0,0,0,0,0,2,1,2,1,2,1,2,1],
    [0,0,2,2,1,1,2,2,0,0,2,2,1,1,2,2],
    [0,0,2,2,0,0,1,1,0,0,2,2,0,0,1,1],
    [0,2,2,0,1,2,2,1,0,2,2,0,1,2,2,1],
    [0,1,0,1,2,2,2,2,2,2,2,2,0,1,0,1],
    [0,0,0,0,2,1,2,1,2,1,2,1,2,1,2,1],
    [0,1,0,1,0,1,0,1,0,1,0,1,2,2,2,2],
    [0,2,2,2,0,1,1,1,0,2,2,2,0,1,1,1],
    [0,0,0,2,1,1,1,2,0,0,0,2,1,1,1,2],
    [0,0,0,0,2,1,1,2,2,1,1,2,2,1,1,2],
    [0,2,2,2,0,1,1,1,0,1,1,1,0,2,2,2],
    [0,0,0,2,1,1,1,2,1,1,1,2,0,0,0,2],
    [0,1,1,0,0,1,1,0,0,1,1,0,2,2,2,2],
    [0,0,0,0,0,0,0,0,2,1,1,2,2,1,1,2],
    [0,1,1,0,0,1,1,0,2,2,2,2,2,2,2,2],
    [0,0,2,2,0,0,1,1,0,0,1,1,0,0,2,2],
    [0,0,2,2,1,1,2,2,1,1,2,2,0,0,2,2],
    [0,0,0,0,0,0,0,0,0,0,0,0,2,1,1,2],
    [0,0,0,2,0,0,0,1,0,0,0,2,0,0,0,1],
    [0,2,2,2,1,2,2,2,0,2,2,2,1,2,2,2],
    [0,1,0,1,2,2,2,2,2,2,2,2,2,2,2,2],
    [0,1,1,1,2,0,1,1,2,2,0,1,2,2,2,0]
  ];

  // n-bit 值位复制为 8-bit：v<<(8-n) | v>>(2n-8)，如 4-bit 0xF→0xFF、5-bit 0x1F→0xFF
  function bc7Replicate(v, p) {
    if (p >= 8) return v & 0xFF;
    return ((v << (8 - p)) | (v >> (2 * p - 8))) & 0xFF;
  }

  function decodeBC7Block(block) {
    var startBit = 0;
    function getBit() {
      var idx = startBit >> 3, base = startBit - (idx << 3);
      startBit++;
      if (idx > 15) return 0;
      return (block[idx] >> base) & 1;
    }
    function getBits(num) {
      var ret = 0;
      for (var i = 0; i < num; i++) ret |= getBit() << i;
      return ret;
    }
    while (startBit <= 8 && getBit() === 0) {}
    var mode = startBit - 1;
    if (mode > 7) {
      // 无效模式块：填充品红作显性错误标记（与参考解码器一致，便于发现问题而非静默黑块）
      var bad = new Uint8ClampedArray(64);
      for (var bi = 0; bi < 16; bi++) { bad[bi * 4] = 255; bad[bi * 4 + 2] = 255; bad[bi * 4 + 3] = 255; }
      return bad;
    }
    var info = BC7_MODE[mode];
    var numSubsets = info.ns;
    var partitionId = 0;
    if (mode === 0 || mode === 1 || mode === 2 || mode === 3 || mode === 7) partitionId = getBits(info.pb);
    if (numSubsets === 3 && partitionId >= BC7_PART3.length) return null; // 未收录分区(58-63)→ 该块黑块回退
    var rotation = 0;
    if (mode === 4 || mode === 5) rotation = getBits(2);
    var selectorBit = 0;
    if (mode === 4) selectorBit = getBit();

    var n = numSubsets * 2, i;
    var epR = new Int32Array(n), epG = new Int32Array(n), epB = new Int32Array(n), epA = new Int32Array(n);
    for (i = 0; i < n; i++) epR[i] = getBits(info.cp);
    for (i = 0; i < n; i++) epG[i] = getBits(info.cp);
    for (i = 0; i < n; i++) epB[i] = getBits(info.cp);
    for (i = 0; i < n; i++) epA[i] = 255;
    var hasAlpha = mode >= 4;
    if (hasAlpha) for (i = 0; i < n; i++) epA[i] = getBits(info.ap);

    var hasPbits = (mode === 0 || mode === 1 || mode === 3 || mode === 6 || mode === 7);
    if (hasPbits) {
      for (i = 0; i < n; i++) { epR[i] <<= 1; epG[i] <<= 1; epB[i] <<= 1; epA[i] <<= 1; }
      if (mode === 1) {
        var p0 = getBit(), p1 = getBit();
        epR[0] |= p0; epG[0] |= p0; epB[0] |= p0;
        epR[1] |= p0; epG[1] |= p0; epB[1] |= p0;
        epR[2] |= p1; epG[2] |= p1; epB[2] |= p1;
        epR[3] |= p1; epG[3] |= p1; epB[3] |= p1;
      } else {
        for (i = 0; i < n; i++) { var pb = getBit(); epR[i] |= pb; epG[i] |= pb; epB[i] |= pb; epA[i] |= pb; }
      }
    }
    var cp = info.cp + (hasPbits ? 1 : 0);
    var ap = info.ap + (hasPbits ? 1 : 0);
    for (i = 0; i < n; i++) {
      // 位复制(bit replication): n-bit → 8-bit 满量程展开，如 5-bit 0x1F → 0xFF
      epR[i] = bc7Replicate(epR[i], cp);
      epG[i] = bc7Replicate(epG[i], cp);
      epB[i] = bc7Replicate(epB[i], cp);
      if (hasAlpha) epA[i] = bc7Replicate(epA[i], ap);
    }
    if (!hasAlpha) for (i = 0; i < n; i++) epA[i] = 255;

    var indexPrec = info.ip, index2Prec = info.ip2;
    if (mode === 4 && selectorBit === 1) indexPrec = 3;
    var colorIndices = new Int32Array(16), subsetIndices = new Int32Array(16);
    var alphaIndices = new Int32Array(16);
    function getSubset(p) {
      if (numSubsets === 1) return 0; // 单子集模式(4/5/6)无分区
      return numSubsets === 2 ? BC7_PART2[partitionId][p] : BC7_PART3[partitionId][p];
    }
    function isAnchor(subset, p) {
      var ti = subset === 0 ? 0 : (numSubsets === 2 ? 1 : (subset === 1 ? 2 : 3));
      return BC7_ANCHOR[ti][partitionId] === p;
    }
    // mode4 的索引区位置固定: 2-bit 索引区在 bit50(31位)、3-bit 索引区在 bit81(47位)，
    // idxMode=0 → color(2bit)在前 / alpha(3bit)在后；idxMode=1 → alpha(2bit)在前 / color(3bit)在后
    function readColorIndices(prec) {
      for (i = 0; i < 16; i++) {
        subsetIndices[i] = getSubset(i);
        var nb = prec;
        if (isAnchor(subsetIndices[i], i)) nb--;
        colorIndices[i] = getBits(nb);
      }
    }
    function readAlphaIndices(prec) {
      // 单子集(4/5)的 alpha anchor 恒为像素 0
      alphaIndices[0] = getBits(prec - 1);
      for (i = 1; i < 16; i++) alphaIndices[i] = getBits(prec);
    }
    if (mode === 4) {
      if (selectorBit === 1) {
        readAlphaIndices(2);
        readColorIndices(3);
      } else {
        readColorIndices(2);
        readAlphaIndices(3);
      }
    } else {
      readColorIndices(indexPrec);
      if (mode === 5) readAlphaIndices(index2Prec);
    }
    var out = new Uint8ClampedArray(64);
    for (i = 0; i < 16; i++) {
      var c0 = 2 * subsetIndices[i], c1 = 2 * subsetIndices[i] + 1;
      var ci = colorIndices[i];
      var w = BC7_W4[ci];
      if (indexPrec === 2) w = BC7_W2[ci];
      else if (indexPrec === 3) w = BC7_W3[ci];
      var r = ((64 - w) * epR[c0] + w * epR[c1] + 32) >> 6;
      var g = ((64 - w) * epG[c0] + w * epG[c1] + 32) >> 6;
      var b = ((64 - w) * epB[c0] + w * epB[c1] + 32) >> 6;
      var a = ((64 - w) * epA[c0] + w * epA[c1] + 32) >> 6;
      if (mode === 4 || mode === 5) {
        var aw = BC7_W2[alphaIndices[i]];
        if (mode === 4 && selectorBit === 0) aw = BC7_W3[alphaIndices[i]];
        a = ((64 - aw) * epA[c0] + aw * epA[c1] + 32) >> 6;
      }
      if (rotation === 1) { var t = a; a = r; r = t; }
      else if (rotation === 2) { var t2 = a; a = g; g = t2; }
      else if (rotation === 3) { var t3 = a; a = b; b = t3; }
      var o = i * 4;
      out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a;
    }
    return out;
  }

  function decodeBC7(u8, off, w, h) {
    var out = new Uint8ClampedArray(w * h * 4);
    var bw = (w + 3) >> 2, bh = (h + 3) >> 2;
    var p = off;
    for (var by = 0; by < bh; by++) {
      for (var bx = 0; bx < bw; bx++) {
        var px = decodeBC7Block(u8.subarray(p, p + 16));
        p += 16;
        if (!px) continue;
        for (var py = 0; py < 4; py++) {
          var y = by * 4 + py; if (y >= h) continue;
          for (var xx = 0; xx < 4; xx++) {
            var x = bx * 4 + xx; if (x >= w) continue;
            var si = (py * 4 + xx) * 4, di = (y * w + x) * 4;
            out[di] = px[si]; out[di + 1] = px[si + 1]; out[di + 2] = px[si + 2]; out[di + 3] = px[si + 3];
          }
        }
      }
    }
    return out;
  }

  function decodeDDS(u8) {
    if (u8.length < 128 || u8[0] !== 0x44 || u8[1] !== 0x44 || u8[2] !== 0x53 || u8[3] !== 0x20) {
      throw new Error('非DDS文件');
    }
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var h = dv.getUint32(12, true), w = dv.getUint32(16, true);
    if (!w || !h || w > 16384 || h > 16384) throw new Error('DDS 尺寸异常: ' + w + 'x' + h);
    var fourCC = String.fromCharCode(u8[84], u8[85], u8[86], u8[87]);
    var fmt = 0;       // 1=DXT1 3=DXT3 5=DXT5
    var dataOff = 128; // 像素数据基址（DX10 扩展头后移 20 字节）
    if (fourCC === 'DXT1') fmt = 1;
    else if (fourCC === 'DXT3' || fourCC === 'DXT2') fmt = 3;
    else if (fourCC === 'DXT5' || fourCC === 'DXT4') fmt = 5;
    else if (fourCC === 'DX10') {
      // DDS_HEADER_DXT10: dxgiFormat(u32) resourceDimension(u32) miscFlag(u32) arraySize(u32) miscFlag2(u32)
      if (u8.length < 148) throw new Error('DDS DX10 扩展头不完整');
      var dxgi = dv.getUint32(128, true);
      // DXGI_FORMAT: BC1=71 BC2=74 BC3=77 BC7=98（BC4/BC5/BC6 等暂不支持）
      if (dxgi === 71) fmt = 1;
      else if (dxgi === 74) fmt = 3;
      else if (dxgi === 77) fmt = 5;
      else if (dxgi === 98) fmt = 7; // BC7 (BPTC)
      else throw new Error('不支持的DXGI压缩格式: ' + dxgi);
      dataOff = 148;
    } else if (fourCC === 'BC7') {
      fmt = 7;
    } else {
      throw new Error('不支持的DDS格式: ' + fourCC);
    }
    var rgba = (fmt === 7) ? decodeBC7(u8, dataOff, w, h) : decodeDXT(u8, dataOff, w, h, fmt);
    return { width: w, height: h, rgba: rgba };
  }

  // 条目字节 → blob URL（交回原始下载管线，缓存/重试/解析行为与网络资源一致）：
  //   普通图片条目（PNG/JPG/WebP/GIF/BMP）直接透传；DDS → 软解码为 RGBA → PNG
  // KTX2/Basis 容器识别（2.4x 版本起游戏改用的 GPU 贴图格式）。
  // 本工具只解码 DDS 资源包；选中 KTX2 包时每个条目都无法解码，表现为「全部贴图异常」。
  var _ktx2Warned = false;
  function isKtx2(u8) {
    return u8.length >= 12 && u8[0] === 0xAB && u8[1] === 0x4B && u8[2] === 0x54 && u8[3] === 0x58 &&
      u8[4] === 0x20 && u8[5] === 0x32 && u8[6] === 0x30 && u8[7] === 0xBB;
  }

  function entryToBlobUrl(buffer) {
    return new Promise(function (resolve, reject) {
      try {
        var u8 = new Uint8Array(buffer);
        var mime = sniffImageType(u8);
        if (mime) {
          resolve(URL.createObjectURL(new Blob([u8], { type: mime })));
          return;
        }
        if (isKtx2(u8)) {
          if (!_ktx2Warned) {
            _ktx2Warned = true;
            console.error(TAG, '⚠️ 当前选中的是 KTX2(Basis) 资源包，本工具只能解码 DDS 资源包。' +
              '请改选同名版本的 dds.*.asar（如 dds_2.50.2.asar / dds.2026-09-15.asar，' +
              '其 uuid 与游戏资源一致）。在此之前贴图会回退网络，CDN 异常时即表现为贴图异常。');
          }
          throw new Error('KTX2 资源包不受支持（请改用 dds.*.asar）');
        }
        var img = decodeDDS(u8);
        var canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        canvas.getContext('2d').putImageData(new ImageData(img.rgba, img.width, img.height), 0, 0);
        canvas.toBlob(function (blob) {
          if (!blob) return reject(new Error('toBlob失败'));
          resolve(URL.createObjectURL(blob));
        }, 'image/png');
      } catch (e) {
        reject(e);
      }
    });
  }

  function install() {
    if (typeof cc === 'undefined' || !cc.assetManager || !cc.assetManager.downloader) return false;
    var dl = cc.assetManager.downloader;
    // ★ 必须等「唯一漏斗」installRemoteAssetLoader() 装完再挂包装：
    //   它在 boot() 里 await fetchRemoteBundleVers() 之后才执行，并直接赋值
    //   dl.download = ...。登录时 manifest 常耗时 1~5s，而本脚本 1~1.5s 就被注入，
    //   若抢在漏斗之前 hook，整个包装会被覆盖 → 本地贴图全部回退 CDN（日志却显示已安装）。
    if (!dl.__remoteAssetLoaderInstalled) return false;
    // 包装被覆盖 / downloader 被重建时允许重新挂上（旧标记不足以证明拦截还生效）
    if (dl.__localResDdsHooked && dl.download && dl.download.__localResWrapper) return true;
    dl.__localResDdsHooked = true;
    var orig = dl.download.bind(dl);
    var wrapper = function (id, url, ext, options, onComplete) {
      try {
        var cfg = getConfig();
        if (cfg && cfg.enabled && cfg.mode === 'dds' && IMG_EXT[ext] && typeof url === 'string') {
          var m = NATIVE_RE.exec(url);
          var uuid = m && m[1];
          if (uuid) {
            var cached = urlCache[uuid];
            if (cached) return orig(id, cached, ext, options, onComplete);
            if (missSet[uuid]) return orig(id, url, ext, options, onComplete);
            var provider = window.__localResProvider;
            var pending = null;
            var missReason = '';
            if (provider) {
              if (provider.has(uuid)) {
                // 同源 iframe: 父页面持有的 asar 句柄直接惰性读取
                pending = provider.read(uuid);
              } else {
                missReason = '资源包未命中(uuid 不匹配: 选错或版本不符的资源包?)';
              }
            } else {
              // 独立窗口: 读登录页预热到 IndexedDB 的贴图缓存（未命中回退网络）
              pending = readCachedEntry(uuid, configSrc(cfg));
              if (!pending) missReason = '无父页面资源句柄且无本地预热缓存';
            }
            if (pending) {
              pending
                .then(function (buffer) {
                  if (!buffer) throw new Error('无本地贴图缓存');
                  return entryToBlobUrl(buffer);
                })
                .then(function (blobUrl) {
                  urlCache[uuid] = blobUrl;
                  hitCount++;
                  if (hitCount <= 3 || hitCount % 500 === 0) console.log(TAG, '✅ 本地贴图命中 x' + hitCount);
                  report(false);
                  orig(id, blobUrl, ext, options, function (err, data) {
                    if (!err) { onComplete && onComplete(null, data); return; }
                    decodeBlobByImage(blobUrl, function (err2, img) {
                      if (!err2) { onComplete && onComplete(null, img); return; }
                      delete urlCache[uuid];
                      if (!provider) missSet[uuid] = 1;
                      missCount++;
                      lastMiss = uuid;
                      report(false);
                      orig(id, url, ext, options, onComplete);
                    });
                  });
                })
                .catch(function (e) {
                  // 条目读取/转换失败是确定性的（格式不支持等），标记 miss 后续直接走网络，
                  // 避免同一批贴图反复「转换失败→回退 CDN」形成请求风暴（CDN 异常时刷屏 502）
                  missSet[uuid] = 1;
                  missCount++;
                  lastMiss = uuid + ' | ' + ((e && e.message) || '');
                  if (missCount <= 3 || missCount % 200 === 0) console.warn(TAG, '本地贴图转换失败, 回退网络 x' + missCount, uuid, (e && e.message) || '');
                  report(false);
                  orig(id, url, ext, options, onComplete);
                });
              return;
            } else if (missReason) {
              // 资源包未命中（uuid 不匹配 / 未选父页面资源句柄）：记一次诊断日志后回退网络，
              // 便于区分「解码格式不支持(本地贴图转换失败)」与「资源包根本没覆盖这些贴图(选错/版本不符)」
              if (!logSet[uuid]) {
                logSet[uuid] = 1;
                console.warn(TAG, '本地贴图未命中, 回退网络', uuid, missReason, url);
              }
              return orig(id, url, ext, options, onComplete);
            }
          }
        }
      } catch (e) { /* 任何异常回退原始下载 */ }
      return orig(id, url, ext, options, onComplete);
    };
    wrapper.__localResWrapper = true;
    dl.download = wrapper;
    var p = window.__localResProvider;
    console.log(TAG, p
      ? ('✅ DDS 本地贴图拦截已安装(父页面资源), 索引条目: ' + (p.count || 0))
      : '✅ DDS 本地贴图拦截已安装(独立窗口), 使用 IndexedDB 贴图缓存');
    report(true);
    return true;
  }

  // 引擎可能晚于脚本就绪，轮询安装（最长 2 分钟）。
  // ★ 即使首次就装好也保留自检：启动期其它脚本仍可能整体重新赋值 dl.download，
  //   发现包装不在（__localResWrapper 标记丢失）就立刻重装，避免再度全量回退 CDN。
  install();
  var tries = 0;
  var timer = setInterval(function () {
    install();
    if (++tries > 240) clearInterval(timer);
  }, 500);
})();
