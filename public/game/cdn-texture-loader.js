/**
 * CDN 贴图层 —— 位于「单漏斗」（main.2a00e.js 的 downloader.download）内侧的一层。
 * ============================================================================
 * 只负责「图片资源怎么拿到字节、怎么交给引擎」，**不做任何地址决策**：
 *   哪张图走 CDN、哪张图走本地，全部由 main.2a00e.js 的 convertAssets / toCdnUrl 决定，
 *   本模块只接收漏斗已经算好的最终 URL。
 *
 * 四项职责：
 *   1. 本地优先：首次从 CDN 下载后落 IndexedDB(`xyzw-cdn-img` / store `img`)，之后直接读本地，离线可用
 *   2. 应用层重试：引擎自带 retry(3 次 / 间隔 2s) 耗尽后继续重试，第 2 次起追加 cache-buster
 *      绕过浏览器损坏缓存，杜绝贴图偶发黑块残留
 *   3. 解码兜底：引擎的 blob: 通道挂起或失败时，用不带 crossOrigin 的 Image 就地解码同一份字节
 *      （引擎 downloadImage 强制 crossOrigin='anonymous'，部分环境下 blob: 走 CORS 检查会失败）
 *   4. 看门狗：任何环节（IDB 卡住 / 事件未触发）都不会让贴图无限转圈
 *
 * 缓存条目结构：{ k: 缓存键, b: Blob, u: 资源URL, v: 游戏版本, t: 写入时间 }
 * 缓存键与助手页（src/utils/cdnImgCache.js）共用同一约定：
 *   - 不可变资源（URL 自带 /native/<xx>/<uuid>.<hash>.ext）→ 键就是 URL 本身，可跨设备复用
 *   - 其余图片 → URL + 游戏版本，版本更新即换键重新拉取
 * 因此本文件的缓存键规则若要改动，必须同步 src/utils/cdnImgCache.js 的导出/导入逻辑。
 *
 * 降级：未安装（脚本未加载 / 显式关闭开关）时，漏斗会直接走 CDN，不影响进游戏。
 *
 * 依赖注入（install(ctx)）：
 *   ctx.download   引擎原始下载器 download(id, url, ext, options, onComplete)
 *   ctx.cdnPrefix  CDN 资源前缀，只有以此开头的图片才落本地缓存
 *   ctx.version    游戏版本快照（见 install 内版本快照注释）
 */
(function () {
  'use strict'

  var TAG = '[cdnImgCache]'

  // ── 图片类型判定：本模块与漏斗共用同一份规则，避免两处各写一套导致漏项 ──
  var IMAGE_EXT = { '.png': true, '.jpg': true, '.jpeg': true, '.webp': true, '.bmp': true, '.gif': true }
  var IMAGE_URL_RE = /\.(?:png|jpe?g|webp|bmp|gif)(?:\?|#|$)/i
  // 压缩贴图（.dds/.ktx/.astc/.pvr）只走「应用层重试」，不落 blob 缓存：
  // 这些格式浏览器不能直接解码，blob: 通道与 Image 解码兜底都不适用，重试即可。
  var COMPRESSED_TEXTURE_URL_RE = /\.(?:dds|ktx|astc|pvr)(?:\?|#|$)/i

  function isImage(ext, url) {
    if (ext && IMAGE_EXT[ext]) return true
    return typeof url === 'string' && IMAGE_URL_RE.test(url)
  }

  function isCompressedTexture(url) {
    return typeof url === 'string' && COMPRESSED_TEXTURE_URL_RE.test(url)
  }

  /**
   * 贴图分类（口径与漏斗共用，避免两处各写一套规则导致漏项）。
   * @param {string} ext 资源扩展名（引擎按注册表给出，可能为空）
   * @param {string} url 漏斗已决策出的最终 URL
   * @param {boolean} isEncryptedUrl 该 URL 是否属于加密 bundle 脚本（.js/.jsc），是则不按贴图处理
   * @returns {'image'|'compressed'|null} image=可走本地缓存；compressed=只做应用层重试；null=非贴图
   */
  function classify(ext, url, isEncryptedUrl) {
    if (ext && IMAGE_EXT[ext]) return isCompressedTexture(url) ? 'compressed' : 'image'
    if (typeof url !== 'string' || isEncryptedUrl) return null
    if (IMAGE_URL_RE.test(url)) return 'image'
    if (COMPRESSED_TEXTURE_URL_RE.test(url)) return 'compressed'
    return null
  }

  // ── 缓存库常量（与 src/utils/cdnImgCache.js 保持一致）──
  var LOCAL_IMG_DB = 'xyzw-cdn-img'
  var LOCAL_IMG_STORE = 'img'
  // ★ 上限必须大于游戏贴图总量：游戏贴图有数千张，上限偏低会导致每次开窗都淘汰一批
  //   → 下次加载又 miss → 反复重新下载，看起来像「缓存没共用」
  var LOCAL_IMG_MAX = 20000
  // 不可变资源：URL 自带内容 hash，游戏更新后 URL 变化 → 自然 miss
  // ⚠️ 已废弃（v2.62.1）：原先用来判断「URL 自带内容 hash → 缓存键不加版本号」，
  //   但该假设不成立（见 cacheKey 注释），现已统一拼版本快照。保留定义仅为兼容，无引用。
  var NATIVE_HASH_URL_RE = /\/native\/[0-9a-zA-Z]{2}\/[^/?#]+\.(?:png|jpe?g|webp|bmp|gif)(?:\?|#|$)/i

  var MAX_IMAGE_EXTRA_RETRY = 2 // 引擎重试耗尽后的兜底重试次数
  var IDB_OPEN_TIMEOUT = 5000 // 开库超时，超时当作无本地缓存
  // ★ 引擎 blob: 通道看门狗。原值 8000ms 在首屏密集加载上千张贴图时会被成批
  //   误触发（8 秒内不可能全部解析完），触发后走兜底分支，反而放大了错乱。
  //   现放宽到 25s：正常贴图都能在引擎通道内完成，只有真正卡死才兜底。
  var ENGINE_BLOB_WATCHDOG = 25000
  var BLOB_DECODE_TIMEOUT = 15000 // 自行解码超时
  // blob: URL 释放延迟：需大于「引擎 retry(3×2s) + 看门狗(8s)」的最大迟到窗口，
  // 否则迟到的引擎请求会拿到已撤销的 URL（net::ERR_FILE_NOT_FOUND）
  var BLOB_RELEASE_DELAY = 30000

  /** 缓存开关实时读取：主界面(同源)切换 localStorage 后立即生效，读不到时默认开启 */
  function isCacheEnabled() {
    try {
      return localStorage.getItem('xyzw_cdn_img_cache') !== '0'
    } catch (e) {
      return true
    }
  }

  window.CdnTextureLoader = {
    /** 贴图分类：'image' | 'compressed' | null（口径与漏斗一致） */
    classify: classify,
    /** 是否为图片类资源 */
    isImage: isImage,
    /** 是否为压缩贴图（必须走引擎原生通道，不落 blob 缓存） */
    isCompressedTexture: isCompressedTexture,
    /** 是否开启本地缓存 */
    isCacheEnabled: isCacheEnabled,
    /**
     * 安装贴图层，返回漏斗可直接调用的 API。
     * @param {{download: Function, cdnPrefix: string, version: string}} ctx
     */
    install: function (ctx) {
      ctx = ctx || {}
      var engineDownload = ctx.download
      var cdnPrefix = ctx.cdnPrefix || ''
      // ★ 版本号在 install 时刻快照一次：
      //   boot 流程里 installRemoteAssetLoader() 之后会 `window._CCSettings = undefined`，
      //   若每次读 window._CCSettings.bundleVers，启动后的缓存键会退化成 `url@||`，
      //   同一张图在启动前/后两套键名之间来回 miss，版本失效也形同虚设。
      var versionSnapshot = ctx.version || ''

      // ★ Tauri EXE：优先把贴图落到真实磁盘（app_data/cdn-img-cache/*.bin），
      //   绕开 IndexedDB 配额/事务导致的「下载成功但写入失败」。
      //   自身/同源父窗口/opener 任一能拿到 __TAURI_INTERNALS__ 即可；否则回退 IndexedDB。
      var tauriInvoke = (function () {
        function pick(w) {
          try {
            var it = w && w.__TAURI_INTERNALS__
            if (it && typeof it.invoke === 'function') {
              return function (cmd, args) { return it.invoke(cmd, args) }
            }
          } catch (e) {}
          return null
        }
        var f = pick(window)
        if (f) return f
        try { if (window.parent && window.parent !== window) { f = pick(window.parent); if (f) return f } } catch (e) {}
        try { if (window.opener) { f = pick(window.opener); if (f) return f } } catch (e) {}
        return null
      })()
      var useDisk = !!tauriInvoke

      // ★ 版本变更时清理旧缓存（v2.62.1）
      //   缓存键现在一律含版本快照，发版后新键全量 miss 会重新下载；但旧版本的
      //   缓存文件会永久滞留（LRU 上限 2 万条远大于实际几千张，不会自动清理）。
      //   这里检测到版本变化就清空一次，避免新旧两套键长期并存、目录无限膨胀。
      try {
        var VER_KEY = 'xyzw_cdn_img_ver'
        var prevVer = null
        try { prevVer = localStorage.getItem(VER_KEY) } catch (e) {}
        if (prevVer !== null && prevVer !== versionSnapshot && versionSnapshot) {
          console.log(TAG, '检测到游戏版本变化，清空旧版本贴图缓存:', prevVer, '->', versionSnapshot)
          if (useDisk) {
            try { tauriInvoke('cdn_img_clear').catch(function () {}) } catch (e) {}
          } else {
            // IDB：清空后下次访问会重建
            try {
              withTimeout(openImgDb(), IDB_OPEN_TIMEOUT, null).then(function (db) {
                if (db) { try { db.transaction(LOCAL_IMG_STORE, 'readwrite').objectStore(LOCAL_IMG_STORE).clear() } catch (e) {} }
              })
            } catch (e) {}
          }
        }
        // 记录本次版本（版本快照为空时不写，避免把空值固化成"上一个版本"）
        if (versionSnapshot) {
          try { localStorage.setItem(VER_KEY, versionSnapshot) } catch (e) {}
        }
      } catch (e) { /* 版本检测失败不影响贴图加载 */ }

      var imgDbPromise = null
      var imgInflight = Object.create(null)
      var imgDbFailAt = 0 // 上次开库失败时间戳，用于退避重试
      var imgDbFailCount = 0 // 连续开库失败次数

      // ---- 运行统计：独立游戏窗口没有开发者工具，状态同时写入 localStorage(助手页可读)
      //      与窗口标题(肉眼可见)，便于确认缓存是否真的生效 ----
      //   注：hit/write 是「本窗口本次会话」的计数（每次开窗从 0 开始），total 是共享库内的总条目数
      var imgHit = 0 // 本地缓存命中
      var imgWrite = 0 // 从 CDN 下载并写入本地
      var imgFail = 0 // 失败回退网络
      var imgDrop = 0 // 本地条目损坏被丢弃（自动重新从 CDN 拉取）
      var imgLastErr = '' // 最近一次失败详情，便于定位（助手页面板可看）
      // 注：v2.62.1 起移除了 imgPreferDirectDecode 全局短路。原逻辑一旦某张贴图
      //     走过兜底解码，后续所有贴图都会跳过引擎通道、直接返回裸 Image 对象，
      //     导致大面积 Error 4800 / 贴图空白。现在两条分支统一交给引擎解析。
      var imgDbTotal = -1 // 共享缓存库内条目数（-1 表示未知）
      var imgReportTs = 0

      // 磁盘模式：启动时取一次共享目录的条目数（等价于 IDB 的 countImgDb）
      if (useDisk) {
        try {
          tauriInvoke('cdn_img_stats')
            .then(function (r) {
              if (r && r.length === 2) imgDbTotal = r[0]
            })
            .catch(function () {})
        } catch (e) {}
      }

      function report(force) {
        var now = Date.now()
        if (!force && now - imgReportTs < 1000) return // 贴图加载密集，节流写盘
        imgReportTs = now
        try {
          localStorage.setItem(
            '__cdn_img_report__',
            JSON.stringify({
              ts: now,
              hit: imgHit,
              write: imgWrite,
              fail: imgFail,
              drop: imgDrop,
              lastErr: imgLastErr,
              total: imgDbTotal,
              enabled: isCacheEnabled(),
              // 诊断：确认游戏窗口实际用的存储后端与缓存键版本快照
              // （与助手页统计的后端不一致、或每次启动 ver 都变，都会表现为「缓存没生效」）
              store: useDisk ? 'disk' : 'idb',
              ver: versionSnapshot
            })
          )
        } catch (e) {}
        try {
          var tail = ' | CDN贴图 命中' + imgHit + '/新下载' + imgWrite + (imgFail ? '/失败' + imgFail : '')
          document.title = / \| CDN贴图/.test(document.title)
            ? document.title.replace(/ \| CDN贴图.*$/, tail)
            : document.title + tail
        } catch (e) {}
      }

      /**
       * 缓存键。
       *
       * ★ 关键修复（v2.62.1）：原实现遇到 `native/xx/<uuid>.<hash>.png` 这类 URL 时
       *   直接返回 url、不拼版本号，理由是「URL 自带内容 hash，游戏更新后 URL 会变」。
       *   但实测该假设不成立 —— 游戏更新图集内容后，native 文件名里的 5 位 hash
       *   并不会变（它是打包时的稳定摘要，不是逐次内容校验），CDN 上同名文件被原地替换。
       *   结果就是：本地缓存永久保留旧版图集，而图集元数据（.json，不走缓存）已是新版，
       *   新版 SpriteFrame 的 rect 远超旧图集尺寸 → 引擎报
       *   Error 3300/3400（期望宽高 > 实际贴图宽高）→ 贴图错乱、UI 元素错位。
       *
       *   现改为一律拼接版本快照。版本快照来自 bundleVers（COMMIT_ID|game|launcher），
       *   游戏发版即变化，旧缓存自动 miss 并重新拉取，不会再用到过期图集。
       */
      function cacheKey(url) {
        return url + '@' + versionSnapshot
      }

      function imgDbBackoff() {
        // 失败后按 1s/2s/4s/8s 逐步退避，避免贴图加载洪峰期间反复重开数据库
        return Math.min(8000, 1000 * Math.pow(2, Math.min(3, imgDbFailCount - 1)))
      }

      function openImgDb() {
        if (imgDbPromise) return imgDbPromise
        // ★ 开库失败必须允许重试：此前失败一次就 resolve(null) 并被 imgDbPromise 永久缓存，
        //   整个窗口此后完全不读本地缓存、全部实时走 CDN，只能靠刷新窗口碰运气成功一次
        //   （表现为「贴图要刷新好几次才加载出来」）。
        if (imgDbFailCount > 0 && Date.now() - imgDbFailAt < imgDbBackoff()) {
          return Promise.resolve(null)
        }
        imgDbPromise = new Promise(function (resolve) {
          function fail() {
            imgDbPromise = null // 清空，允许后续贴图再次尝试
            imgDbFailCount++
            imgDbFailAt = Date.now()
            resolve(null)
          }
          try {
            if (typeof indexedDB === 'undefined') return resolve(null)
            var req = indexedDB.open(LOCAL_IMG_DB, 1)
            req.onupgradeneeded = function (e) {
              var db = e.target.result
              if (!db.objectStoreNames.contains(LOCAL_IMG_STORE)) {
                db.createObjectStore(LOCAL_IMG_STORE, { keyPath: 'k' })
              }
            }
            req.onsuccess = function () {
              var db = req.result
              imgDbFailCount = 0
              // ★ 其它标签页要升级/删库时主动让出连接，避免互相阻塞
              try {
                db.onversionchange = function () {
                  try {
                    db.close()
                  } catch (e2) {}
                  imgDbPromise = null
                }
              } catch (ignored) {}
              resolve(db)
              countImgDb(db)
              pruneImgDb(db)
            }
            req.onerror = function () {
              fail()
            }
            // ★ 被其它连接阻塞（如助手页正在导入备份）时不会触发 onsuccess/onerror，
            //   必须显式放行，否则贴图会一直卡在加载中；blocked 是可恢复的，故允许重试
            req.onblocked = function () {
              fail()
            }
          } catch (e) {
            fail()
          }
        })
        return imgDbPromise
      }

      function imgDbGet(db, key) {
        return new Promise(function (resolve) {
          try {
            var tx = db.transaction(LOCAL_IMG_STORE, 'readonly')
            var g = tx.objectStore(LOCAL_IMG_STORE).get(key)
            g.onsuccess = function () {
              var blob = g.result && g.result.b ? g.result.b : null
              // ★ 损坏条目（0 字节）不能当作命中：否则该 URL 会永久加载不出
              if (blob && !blob.size) {
                imgDbDel(db, key)
                resolve(null)
                return
              }
              resolve(blob)
            }
            g.onerror = function () {
              resolve(null)
            }
          } catch (e) {
            resolve(null)
          }
        })
      }

      // 删除单条缓存（字节损坏/解码失败时自愈，避免同一资源被永久毒化）
      function imgDbDel(db, key) {
        try {
          var tx = db.transaction(LOCAL_IMG_STORE, 'readwrite')
          tx.objectStore(LOCAL_IMG_STORE).delete(key)
        } catch (e) {}
      }

      function imgDbPut(db, key, blob, url) {
        return new Promise(function (resolve) {
          try {
            var tx = db.transaction(LOCAL_IMG_STORE, 'readwrite')
            tx.objectStore(LOCAL_IMG_STORE).put({
              k: key,
              b: blob,
              u: url,
              v: versionSnapshot,
              t: Date.now()
            })
            tx.oncomplete = function () {
              resolve(true)
            }
            tx.onerror = tx.onabort = function () {
              // ★ 记录真实失败原因：此前只 resolve(false)，面板 lastErr 永远为空，
              //   无法区分 QuotaExceededError（配额）/ InvalidStateError（连接被关）/ blocked。
              var e = tx.error
              resolve(e ? (e.name || 'Error') + ': ' + (e.message || '') : 'put-failed')
            }
          } catch (e) {
            resolve((e && e.name ? e.name + ': ' : '') + ((e && e.message) || 'put-exception'))
          }
        })
      }

      // 缓存库条目数（共享库，所有账号/窗口同一份）
      function countImgDb(db) {
        try {
          var tx = db.transaction(LOCAL_IMG_STORE, 'readonly')
          var req = tx.objectStore(LOCAL_IMG_STORE).count()
          req.onsuccess = function () {
            imgDbTotal = req.result || 0
          }
        } catch (e) {}
      }

      // 超限时才清理最旧的一小部分：
      // - 先用 count() 快速判断，未超限直接跳过（避免每次开窗都遍历整个库）
      // - 遍历只取 key/写入时间等元数据，不读 blob 内容
      // - 只削到上限的 98%（原来一次删 10%，会导致每次开窗都有一大批贴图失效重下）
      function pruneImgDb(db) {
        try {
          var tx = db.transaction(LOCAL_IMG_STORE, 'readonly')
          var creq = tx.objectStore(LOCAL_IMG_STORE).count()
          creq.onsuccess = function () {
            var total = creq.result || 0
            imgDbTotal = total
            if (total <= LOCAL_IMG_MAX) return
            var meta = []
            var cur = db.transaction(LOCAL_IMG_STORE, 'readonly').objectStore(LOCAL_IMG_STORE).openCursor()
            cur.onsuccess = function () {
              var c = cur.result
              if (c) {
                var v = c.value || {}
                meta.push({ k: v.k, t: v.t || 0 })
                c.continue()
                return
              }
              meta.sort(function (a, b) {
                return a.t - b.t
              })
              var keep = Math.floor(LOCAL_IMG_MAX * 0.98)
              var remove = meta.slice(0, Math.max(0, meta.length - keep))
              if (!remove.length) return
              var dtx = db.transaction(LOCAL_IMG_STORE, 'readwrite')
              var dos = dtx.objectStore(LOCAL_IMG_STORE)
              remove.forEach(function (r) {
                dos.delete(r.k)
              })
              imgDbTotal = keep
              console.log(TAG, '缓存超上限(' + LOCAL_IMG_MAX + ')，已清理最旧 ' + remove.length + ' 项')
            }
          }
        } catch (e) {}
      }

      function imgDropEntry(key) {
        imgDrop++
        report(false)
        storageDel(key)
      }

      /**
       * 按文件头魔数推断 MIME，构造带 type 的 Blob。
       * 磁盘缓存只存原始字节（app_data/cdn-img-cache/*.bin），读回时不带类型；
       * 而引擎/浏览器需要通过 blob.type 或 URL 后缀判断图片格式，缺类型会导致
       * Texture2D 解析失败（Error 4800、贴图空白）。
       */
      function sniffImageMime(bytes) {
        if (!bytes || bytes.length < 12) return ''
        var b0 = bytes[0], b1 = bytes[1], b2 = bytes[2], b3 = bytes[3]
        if (b0 === 0x89 && b1 === 0x50 && b2 === 0x4e && b3 === 0x47) return 'image/png'
        if (b0 === 0xff && b1 === 0xd8 && b2 === 0xff) return 'image/jpeg'
        if (b0 === 0x47 && b1 === 0x49 && b2 === 0x46) return 'image/gif'
        if (b0 === 0x42 && b1 === 0x4d) return 'image/bmp'
        // RIFF....WEBP
        if (b0 === 0x52 && b1 === 0x49 && b2 === 0x46 && b3 === 0x46
            && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
          return 'image/webp'
        }
        return ''
      }

      function makeTypedBlob(bytes, keyHint) {
        var mime = sniffImageMime(bytes)
        if (!mime && typeof keyHint === 'string') {
          // 魔数无法识别时退回按缓存键里的 URL 后缀判断
          var m = keyHint.match(/\.(png|jpe?g|gif|bmp|webp)(?:\?|#|@|$)/i)
          if (m) {
            var ext = m[1].toLowerCase()
            mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
              : ext === 'gif' ? 'image/gif'
              : ext === 'bmp' ? 'image/bmp'
              : ext === 'webp' ? 'image/webp'
              : 'image/png'
          }
        }
        return mime ? new Blob([bytes], { type: mime }) : new Blob([bytes])
      }

      // 超时兜底：IDB 打开/读取或 fetch 卡住时不能让贴图无限等待
      function withTimeout(promise, ms, fallback) {
        return new Promise(function (resolve) {
          var done = false
          var timer = setTimeout(function () {
            if (done) return
            done = true
            resolve(fallback)
          }, ms)
          function settle(v) {
            if (done) return
            done = true
            clearTimeout(timer)
            resolve(v)
          }
          promise.then(settle, function () {
            settle(fallback)
          })
        })
      }

      // 存储抽象：Tauri 磁盘优先，否则 IndexedDB
      function storageGet(key) {
        if (useDisk) {
          return tauriInvoke('cdn_img_get', { key: key })
            .then(function (arr) {
              if (!arr || !arr.length) return null
              // ★ 必须补 MIME type：原实现 new Blob([...]) 不带 type，blob.type 为空，
              //   URL.createObjectURL() 生成的 blob: URL 缺少类型信息，引擎按 URL 后缀
              //   或 content-type 判定图片格式时会失败（表现为 Error 4800 / 贴图空白）。
              //   网络下载路径的 resp.blob() 天然带 content-type，这里需要对齐。
              return makeTypedBlob(new Uint8Array(arr), key)
            })
            .catch(function () {
              return null
            })
        }
        return withTimeout(openImgDb(), IDB_OPEN_TIMEOUT, null).then(function (db) {
          return db ? imgDbGet(db, key) : null
        })
      }

      function storagePut(key, blob, url) {
        if (useDisk) {
          return blob
            .arrayBuffer()
            .then(function (buf) {
              return tauriInvoke('cdn_img_put', { key: key, data: Array.from(new Uint8Array(buf)) })
            })
            .then(function () {
              return true
            })
            .catch(function (e) {
              return (e && e.message) || 'disk-put-failed'
            })
        }
        return withTimeout(openImgDb(), IDB_OPEN_TIMEOUT, null).then(function (db) {
          return db ? imgDbPut(db, key, blob, url) : 'no-db'
        })
      }

      function storageDel(key) {
        if (useDisk) {
          try {
            tauriInvoke('cdn_img_del', { key: key }).catch(function () {})
          } catch (e) {}
          return
        }
        openImgDb().then(function (db) {
          if (db) imgDbDel(db, key)
        })
      }

      // 获取图片字节：本地命中直接返回；未命中 fetch CDN 并写入本地
      function obtainImageBlob(key, finalUrl) {
        if (imgInflight[key]) return imgInflight[key]
        var p = storageGet(key)
          .then(function (blob) {
            if (blob) {
              imgHit++
              if (imgHit <= 3 || imgHit % 200 === 0) {
                console.log(TAG, '本地命中 x' + imgHit)
              }
              report(false)
              return blob
            }
            return fetch(finalUrl, { cache: 'force-cache', credentials: 'omit' })
              .then(function (resp) {
                if (!resp.ok) throw new Error('http ' + resp.status)
                // ★ CDN 可能返回 200 + 错误页（WAF/限流/防盗链）：不能当成图片缓存下来
                var ct = resp.headers && resp.headers.get ? resp.headers.get('content-type') || '' : ''
                if (ct && !/^(?:image|application\/octet-stream)\//i.test(ct)) {
                  throw new Error('非图片响应 ' + ct)
                }
                return resp.blob()
              })
              .then(function (blob) {
                // 空字节同样不能缓存，否则该 URL 会被永久毒化
                if (!blob || !blob.size) throw new Error('空图片数据')
                imgWrite++
                if (imgWrite <= 3 || imgWrite % 200 === 0) {
                  console.log(TAG, '已下载并缓存 x' + imgWrite)
                }
                report(false)
                // 写入失败必须可见：否则下次仍然 miss → 每个账号都重复下载
                // 磁盘(Tauri) / IndexedDB 由 storagePut 内部选择
                storagePut(key, blob, finalUrl).then(function (ok) {
                  if (ok === true) {
                    if (imgDbTotal >= 0) imgDbTotal++
                  } else {
                    imgFail++
                    // ★ 把写入失败原因写入 lastErr（面板「最近失败」可见）
                    imgLastErr = finalUrl + ' | 写入失败: ' + ok
                    if (imgFail <= 3 || imgFail % 50 === 0) {
                      console.warn(TAG, '写入本地缓存失败 x' + imgFail + ':', ok)
                    }
                    report(false)
                  }
                })
                return blob
              })
          })
          .catch(function (err) {
            imgFail++
            imgLastErr = finalUrl + ' | ' + ((err && err.message) || 'unknown')
            if (imgFail <= 3 || imgFail % 100 === 0) {
              console.warn(TAG, '图片缓存失败，回退网络 x' + imgFail + ':', finalUrl, err && err.message)
            }
            report(false)
            return null
          })
        imgInflight[key] = p
        p.then(
          function () {
            delete imgInflight[key]
          },
          function () {
            delete imgInflight[key]
          }
        )
        return p
      }

      // ⚠️ 已废弃（v2.62.1 起不再被调用），仅保留供后续调试/对照。
      //
      // 原用途：用不带 crossOrigin 的 <img> 解码同一份字节，想绕开引擎强制设置的
      //   img.crossOrigin='anonymous'。
      //
      // 废弃原因：
      //   1) blob: URL 由当前页面创建、天然同源，不受 CORS 限制，
      //      crossOrigin='anonymous' 对 blob:/data: 实际不起作用 —— 原始担忧不成立；
      //   2) 更关键的是它把解码得到的裸 HTMLImageElement 直接 onComplete 给引擎，
      //      不符合 cc.assetManager.downloader 的回调契约，导致 Texture2D.setImage
      //      读不到有效宽高 → Error 4800（空 url + 期望尺寸）→ 贴图大面积空白/错位。
      //
      // 现在统一由引擎原生 downloader 解析 blob: URL（见 cachedDownload 内注释）。
      function decodeBlobByImage(objUrl, onDone) {
        var finished = false
        function finish(err, data) {
          if (finished) return
          finished = true
          onDone(err, data)
        }
        var img = new Image()
        img.onload = function () {
          finish(null, img)
        }
        img.onerror = function () {
          finish(new Error('blob 解码失败'))
        }
        try {
          img.src = objUrl
        } catch (e) {
          finish(e)
        }
        setTimeout(function () {
          finish(new Error('blob 解码超时'))
        }, BLOB_DECODE_TIMEOUT)
      }

      // 应用层重试：引擎重试耗尽后继续尝试，第 2 次起加 cache-buster 绕过损坏缓存
      function retryDownload(id, finalUrl, ext, options, onComplete) {
        var attempt = 0
        function run() {
          var targetUrl = finalUrl
          if (attempt > 0) {
            targetUrl =
              finalUrl +
              (finalUrl.indexOf('?') >= 0 ? '&' : '?') +
              '_retry=' +
              Date.now() +
              '_' +
              attempt
          }
          engineDownload(id, targetUrl, ext, options, function (err, data) {
            if (err && attempt < MAX_IMAGE_EXTRA_RETRY) {
              attempt++
              console.warn(
                TAG,
                '贴图下载失败，自动重试 ' + attempt + '/' + MAX_IMAGE_EXTRA_RETRY + '  ' + targetUrl,
                err
              )
              setTimeout(run, 1200 * attempt)
              return
            }
            onComplete && onComplete(err, data)
          })
        }
        run()
      }

      // 本地优先路径：本地命中直接用字节；本地有问题则删条目回退 CDN 重试
      function cachedDownload(id, finalUrl, ext, options, onComplete) {
        var key = cacheKey(finalUrl)
        obtainImageBlob(key, finalUrl).then(function (blob) {
          if (!blob) {
            retryDownload(id, finalUrl, ext, options, onComplete)
            return
          }
          var objUrl = URL.createObjectURL(blob)
          var settled = false
          function claim() {
            if (settled) return false
            settled = true
            return true
          }
          var watchdog = 0
          function release() {
            if (watchdog) clearTimeout(watchdog)
            // ★ 不能在回调一回来就 revoke：
            //   1) 引擎通道自带 retry(3 次 / 间隔 2s)，失败后的重试仍在用同一个 blob: URL
            //   2) 看门狗(8s)触发的 directDecode 也只是「我们」认为结束了，引擎侧请求可能还挂着
            //   过早 revoke 会让这些迟到请求报 `GET blob:... net::ERR_FILE_NOT_FOUND`
            //   （控制台刷屏，且引擎重试拿不到字节 → 贴图空白）。故延迟足够长时间再释放。
            setTimeout(function () {
              try {
                URL.revokeObjectURL(objUrl)
              } catch (e) {}
            }, BLOB_RELEASE_DELAY)
          }
          function fallback(err) {
            if (!claim()) return
            imgLastErr = finalUrl + ' | ' + ((err && err.message) || 'unknown')
            // 回退网络前同样只做延迟释放：引擎侧可能仍持有该 blob: URL 在重试
            release()
            // 本地字节有问题：删除该条目后回退网络，下次重新从 CDN 拉取并覆盖
            imgDropEntry(key)
            retryDownload(id, finalUrl, ext, options, onComplete)
          }
          var directStarted = false

          /**
           * 把本地缓存的 blob: URL 交给引擎解析。
           *
           * ★ 关键修复（v2.62.1）：原实现是「先用 decodeBlobByImage 解码，再
           *   onComplete(null, img) 把裸 HTMLImageElement 交给引擎」。
           *   但 cc.assetManager.downloader 的 download 回调契约要求返回引擎可解析的
           *   响应数据，图片最终由 Texture2D.setImage 消费 —— 裸 Image 对象读不到有效
           *   宽高，表现为 Error 4800（参数是空 url + 期望尺寸 256/512/1024），
           *   贴图大面积空白、界面元素错位。
           *
           * 现改为统一交给引擎原生 downloader（engineDownload）解析 blob: URL，
           * 让引擎按 .png 规则自行处理，返回契约与网络下载路径完全一致。
           *
           * @param {boolean} fromWatchdog 是否由看门狗触发 —— 看门狗场景下引擎通道
           *        已经等够久（25s），再重走一次 engineDownload 意义不大，直接回退网络。
           */
          function viaDirectDecode(fromWatchdog) {
            if (directStarted) return
            directStarted = true
            if (fromWatchdog) {
              // 引擎通道挂起太久：删掉这条本地缓存，改走网络重新下载
              imgDropEntry(key)
              retryDownload(id, finalUrl, ext, options, onComplete)
              return
            }
            engineDownload(id, objUrl, ext, options, function (err2, data) {
              if (!err2) {
                if (!claim()) return
                release()
                onComplete && onComplete(null, data)
                return
              }
              // 引擎连本地 blob 都解不了：删掉这条坏缓存并回退网络重新下载，
              // 而不是继续把不可用的数据交给引擎（否则同一张图每轮都失败）
              fallback(err2)
            })
          }

          // 主线：引擎原生 downloader 解析 blob:（与网络路径返回契约一致）
          engineDownload(id, objUrl, ext, options, function (err, data) {
            if (!err) {
              if (!claim()) return
              release()
              onComplete && onComplete(null, data)
              return
            }
            viaDirectDecode(false)
          })
          // ★ 看门狗：任何原因（IDB 卡住/事件未触发）都不能让贴图无限转圈。
          //   超时后不再塞裸 Image，而是删缓存回退网络，保证拿到的数据引擎可用。
          watchdog = setTimeout(function () {
            viaDirectDecode(true)
          }, ENGINE_BLOB_WATCHDOG)
        })
      }

      /**
       * 漏斗入口：处理一个图片类资源下载。
       * - 开关关闭 / 非 CDN 图片 / 压缩贴图 → 只做应用层重试（引擎原生通道）
       * - 否则 → 本地优先，失败自动回退重试
       */
      function downloadImage(id, url, ext, options, onComplete) {
        if (!isCacheEnabled() || isCompressedTexture(url) || (cdnPrefix && url.indexOf(cdnPrefix) !== 0)) {
          return retryDownload(id, url, ext, options, onComplete)
        }
        return cachedDownload(id, url, ext, options, onComplete)
      }

      report(true) // 输出初始统计，确认 CDN 贴图缓存机制已挂载
      console.log(TAG, '贴图层已挂载 (版本快照: ' + (versionSnapshot || '(空)') + ', 存储: ' + (useDisk ? '磁盘 app_data/cdn-img-cache' : 'IndexedDB') + ')')

      return {
        downloadImage: downloadImage,
        isCacheEnabled: isCacheEnabled,
        /** 供助手页/调试读取的运行统计 */
        stats: function () {
          return { hit: imgHit, write: imgWrite, fail: imgFail, drop: imgDrop, total: imgDbTotal, lastErr: imgLastErr }
        },
        report: report
      }
    }
  }

  console.log(TAG, 'CdnTextureLoader 已就绪')
})()
