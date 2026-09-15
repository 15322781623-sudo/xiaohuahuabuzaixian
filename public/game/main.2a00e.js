window.xxtea = (function () {
  var delta = 0x9e3779b9
  function toUint8Array(v, includeLength) {
    var length = v.length
    var n = length << 2
    if (includeLength) {
      var m = v[length - 1]
      n -= 4
      if (m < n - 3 || m > n) {
        return null
      }
      n = m
    }
    var bytes = new Uint8Array(n)
    for (var i = 0; i < n; ++i) {
      bytes[i] = v[i >> 2] >> ((i & 3) << 3)
    }
    return bytes
  }

  function toUint32Array(bytes, includeLength) {
    var length = bytes.length
    var n = length >> 2
    if ((length & 3) !== 0) {
      ++n
    }
    var v
    if (includeLength) {
      v = new Uint32Array(n + 1)
      v[n] = length
    } else {
      v = new Uint32Array(n)
    }
    for (var i = 0; i < length; ++i) {
      v[i >> 2] |= bytes[i] << ((i & 3) << 3)
    }
    return v
  }

  function mx(sum, y, z, p, e, k) {
    return (((z >>> 5) ^ (y << 2)) + ((y >>> 3) ^ (z << 4))) ^ ((sum ^ y) + (k[(p & 3) ^ e] ^ z))
  }

  function fixk(k) {
    if (k.length < 16) {
      var key = new Uint8Array(16)
      key.set(k)
      k = key
    }
    return k
  }

  function encryptUint32Array(v, k) {
    var length = v.length
    var n = length - 1
    var y, z, sum, e, p, q
    z = v[n]
    sum = 0
    for (q = Math.floor(6 + 52 / length) | 0; q > 0; --q) {
      sum += delta
      e = (sum >>> 2) & 3
      for (p = 0; p < n; ++p) {
        y = v[p + 1]
        z = v[p] += mx(sum, y, z, p, e, k)
      }
      y = v[0]
      z = v[n] += mx(sum, y, z, p, e, k)
    }
    return v
  }

  function decryptUint32Array(v, k) {
    var length = v.length
    var n = length - 1
    var y, z, sum, e, p, q
    y = v[0]
    q = Math.floor(6 + 52 / length)
    for (sum = q * delta; sum !== 0; sum -= delta) {
      e = (sum >>> 2) & 3
      for (p = n; p > 0; --p) {
        z = v[p - 1]
        y = v[p] -= mx(sum, y, z, p, e, k)
      }
      z = v[n]
      y = v[0] -= mx(sum, y, z, p, e, k)
    }
    return v
  }

  function toBytes(str) {
    var n = str.length
    // A single code unit uses at most 3 bytes.
    // Two code units at most 4.
    var bytes = new Uint8Array(n * 3)
    var length = 0
    for (var i = 0; i < n; i++) {
      var codeUnit = str.charCodeAt(i)
      if (codeUnit < 0x80) {
        bytes[length++] = codeUnit
      } else if (codeUnit < 0x800) {
        bytes[length++] = 0xc0 | (codeUnit >> 6)
        bytes[length++] = 0x80 | (codeUnit & 0x3f)
      } else if (codeUnit < 0xd800 || codeUnit > 0xdfff) {
        bytes[length++] = 0xe0 | (codeUnit >> 12)
        bytes[length++] = 0x80 | ((codeUnit >> 6) & 0x3f)
        bytes[length++] = 0x80 | (codeUnit & 0x3f)
      } else {
        if (i + 1 < n) {
          var nextCodeUnit = str.charCodeAt(i + 1)
          if (codeUnit < 0xdc00 && 0xdc00 <= nextCodeUnit && nextCodeUnit <= 0xdfff) {
            var rune = (((codeUnit & 0x03ff) << 10) | (nextCodeUnit & 0x03ff)) + 0x010000
            bytes[length++] = 0xf0 | (rune >> 18)
            bytes[length++] = 0x80 | ((rune >> 12) & 0x3f)
            bytes[length++] = 0x80 | ((rune >> 6) & 0x3f)
            bytes[length++] = 0x80 | (rune & 0x3f)
            i++
            continue
          }
        }
        throw new Error('Malformed string')
      }
    }
    return bytes.subarray(0, length)
  }

  function toShortString(bytes, n) {
    var charCodes = new Uint16Array(n)
    var i = 0,
      off = 0
    for (var len = bytes.length; i < n && off < len; i++) {
      var unit = bytes[off++]
      switch (unit >> 4) {
        case 0:
        case 1:
        case 2:
        case 3:
        case 4:
        case 5:
        case 6:
        case 7:
          charCodes[i] = unit
          break
        case 12:
        case 13:
          if (off < len) {
            charCodes[i] = ((unit & 0x1f) << 6) | (bytes[off++] & 0x3f)
          } else {
            throw new Error('Unfinished UTF-8 octet sequence')
          }
          break
        case 14:
          if (off + 1 < len) {
            charCodes[i] =
              ((unit & 0x0f) << 12) | ((bytes[off++] & 0x3f) << 6) | (bytes[off++] & 0x3f)
          } else {
            throw new Error('Unfinished UTF-8 octet sequence')
          }
          break
        case 15:
          if (off + 2 < len) {
            var rune =
              (((unit & 0x07) << 18) |
                ((bytes[off++] & 0x3f) << 12) |
                ((bytes[off++] & 0x3f) << 6) |
                (bytes[off++] & 0x3f)) -
              0x10000
            if (0 <= rune && rune <= 0xfffff) {
              charCodes[i++] = ((rune >> 10) & 0x03ff) | 0xd800
              charCodes[i] = (rune & 0x03ff) | 0xdc00
            } else {
              throw new Error('Character outside valid Unicode range: 0x' + rune.toString(16))
            }
          } else {
            throw new Error('Unfinished UTF-8 octet sequence')
          }
          break
        default:
          throw new Error('Bad UTF-8 encoding 0x' + unit.toString(16))
      }
    }
    if (i < n) {
      charCodes = charCodes.subarray(0, i)
    }
    return String.fromCharCode.apply(String, charCodes)
  }

  function toLongString(bytes, n) {
    var buf = []
    var charCodes = new Uint16Array(0x8000)
    var i = 0,
      off = 0
    for (var len = bytes.length; i < n && off < len; i++) {
      var unit = bytes[off++]
      switch (unit >> 4) {
        case 0:
        case 1:
        case 2:
        case 3:
        case 4:
        case 5:
        case 6:
        case 7:
          charCodes[i] = unit
          break
        case 12:
        case 13:
          if (off < len) {
            charCodes[i] = ((unit & 0x1f) << 6) | (bytes[off++] & 0x3f)
          } else {
            throw new Error('Unfinished UTF-8 octet sequence')
          }
          break
        case 14:
          if (off + 1 < len) {
            charCodes[i] =
              ((unit & 0x0f) << 12) | ((bytes[off++] & 0x3f) << 6) | (bytes[off++] & 0x3f)
          } else {
            throw new Error('Unfinished UTF-8 octet sequence')
          }
          break
        case 15:
          if (off + 2 < len) {
            var rune =
              (((unit & 0x07) << 18) |
                ((bytes[off++] & 0x3f) << 12) |
                ((bytes[off++] & 0x3f) << 6) |
                (bytes[off++] & 0x3f)) -
              0x10000
            if (0 <= rune && rune <= 0xfffff) {
              charCodes[i++] = ((rune >> 10) & 0x03ff) | 0xd800
              charCodes[i] = (rune & 0x03ff) | 0xdc00
            } else {
              throw new Error('Character outside valid Unicode range: 0x' + rune.toString(16))
            }
          } else {
            throw new Error('Unfinished UTF-8 octet sequence')
          }
          break
        default:
          throw new Error('Bad UTF-8 encoding 0x' + unit.toString(16))
      }
      if (i >= 0x7fff - 1) {
        var size = i + 1
        buf.push(String.fromCharCode.apply(String, charCodes.subarray(0, size)))
        n -= size
        i = -1
      }
    }
    if (i > 0) {
      buf.push(String.fromCharCode.apply(String, charCodes.subarray(0, i)))
    }
    return buf.join('')
  }

  function toString(bytes) {
    var n = bytes.length
    if (n === 0) return ''
    return n < 0x7fff ? toShortString(bytes, n) : toLongString(bytes, n)
  }

  function encrypt(data, key) {
    if (typeof data === 'string') data = toBytes(data)
    if (typeof key === 'string') key = toBytes(key)
    if (data === undefined || data === null || data.length === 0) {
      return data
    }
    return toUint8Array(
      encryptUint32Array(toUint32Array(data, true), toUint32Array(fixk(key), false)),
      false
    )
  }

  function encryptToString(data, key) {
    if (typeof Buffer.from === 'function') {
      return Buffer.from(encrypt(data, key)).toString('base64')
    } else {
      return new Buffer(encrypt(data, key)).toString('base64')
    }
  }

  function decrypt(data, key) {
    if (typeof data === 'string') {
      if (typeof Buffer.from === 'function') {
        data = Buffer.from(data, 'base64')
      } else {
        data = new Buffer(data, 'base64')
      }
    }
    if (typeof key === 'string') key = toBytes(key)
    if (data === undefined || data === null || data.length === 0) {
      return data
    }
    return toUint8Array(
      decryptUint32Array(toUint32Array(data, false), toUint32Array(fixk(key), false)),
      true
    )
  }

  function decryptToString(data, key) {
    return toString(decrypt(data, key))
  }

  return {
    toBytes,
    toString,
    encrypt,
    encryptToString,
    decrypt,
    decryptToString
  }
})()
window.convertAssets = function (url) {
  if (typeof url != 'string') {
    return url
  }
  // ★ 关键修复：只转换远程 bundle (game/launcher)，不转换本地资源
  // 避免将 src/assets/ 等本地路径错误转换为 CDN URL
  if (!url.startsWith('assets/') || 
      url.startsWith('assets/internal') ||
      url.startsWith('src/assets/')) {
    return url
  }
  let newUrl = 'https://xxz-xyzw-res.hortorgames.com/remote/' + url.slice(7)
  if (url.startsWith('assets/game') || url.startsWith('assets/launcher') || url.startsWith('assets/TEST_REMOTE_MODULE')) {
    if (url.endsWith('.js') || url.endsWith('.jsc')) {
      newUrl += 'c'
    }
  }
  return newUrl
}

window.loadJscAndDecode = async function (url, callback) {
  const jscRes = await fetch(url, { cache: 'force-cache' })
  if (!jscRes.ok) {
    throw new Error('download failed: ' + url + ', status: ' + jscRes.status)
  }
  const jscData = await jscRes.arrayBuffer()
  const uint8Data = new Uint8Array(jscData)
  const jsCodeData = xxtea.decrypt(uint8Data, xxtea.toBytes('0Aed5E79bbEa69f8'))
  const decoder = new TextDecoder();
  let jsCode = decoder.decode(jsCodeData)
  
  // 删除 launcher 中禁用 loadAny 的代码
  jsCode = jsCode.replace(/cc\.assetManager\.loadAny=function\(\)\{\},?/g, '');
  // 删除 game 中禁用 loadBundle 的代码 (isH5 判断)
  jsCode = jsCode.replace(/[a-zA-Z]\.PlatformManager\.instance\.isH5&&\(cc\.assetManager\.loadBundle=function\(\)\{\}\),?/g, '');
  console.log('[loadDecodeJSC] 已删除 H5 禁用代码');
  
  callback(jsCode)
}

window.parseRemoteBundleVers = function (settingsObj) {
  let body = settingsObj.body
  if (typeof body === 'string') {
    body = JSON.parse(body)
  }

  let bundleVers = body && body.bundleVers
  if (typeof bundleVers === 'string') {
    bundleVers = JSON.parse(bundleVers)
  }

  if (!bundleVers || typeof bundleVers !== 'object') {
    throw new Error('invalid remote bundleVers')
  }

  return bundleVers
}

window.loadRemoteBundleVers = async function () {
  // ★ v10.5: 改用同源 /api/manifest 代理 (dev: vite proxy / prod: worker proxy) 规避 CORS
  //   旧代码直连远端域名 + 空字符串 body → CORS 拦截 + "指令解析错误"
  //   服务器要求空 JSON 对象 body '{}' 才返回 Login_ManifestResp
  const manifestUrl = `${window.location.origin}/api/manifest?platform=hortor&version=0.32.0-android`
  console.log('[remoteAssets] POST manifest', manifestUrl)

  const settingsRes = await fetch(
    manifestUrl,
    {
      method: 'POST',
      headers: {
        Accept: 'application/json,text/plain,*/*',
        'Content-Type': 'application/json;charset=UTF-8'
      },
      body: '{}',
      cache: 'no-store'
    }
  )
  if (!settingsRes.ok) {
    throw new Error('manifest failed: ' + settingsRes.status)
  }

  const settingsTxt = await settingsRes.text()
  let settingsObj
  try {
    settingsObj = JSON.parse(settingsTxt)
  } catch (err) {
    console.error('[remoteAssets] manifest 返回非 JSON', settingsTxt.slice(0, 120))
    throw err
  }

  const bundleVers = window.parseRemoteBundleVers(settingsObj)
  Object.assign(window._CCSettings.bundleVers, bundleVers)
  console.log('[remoteAssets] 远程版本已拉取', {
    launcher: bundleVers.launcher,
    game: bundleVers.game,
    COMMIT_ID: bundleVers.COMMIT_ID
  })
}

window.ensureBundleVers = async function () {
  await window.loadRemoteBundleVers()

  if (!window._CCSettings.bundleVers || !window._CCSettings.bundleVers.launcher) {
    throw new Error('remote bundleVers missing launcher')
  }
}


window.installRemoteAssetLoader = function () {
  if (typeof cc === 'undefined' || !cc.assetManager || !cc.assetManager.downloader) {
    return
  }

  const downloader = cc.assetManager.downloader
  if (downloader.__remoteAssetLoaderInstalled) {
    return
  }
  downloader.__remoteAssetLoaderInstalled = true

  const absoluteUrlRE = /^(?:\w+:\/\/|\.+\/).+/
  const encryptedBundleRE = /^https:\/\/xxz-xyzw-res\.hortorgames\.com\/remote\/(?:game|launcher|TEST_REMOTE_MODULE)(?:\/|$)/
  const originalDownload = downloader.download.bind(downloader)
  const originalDownloaders = downloader._downloaders || {}
  const originalJsonDownloader = originalDownloaders['.json']
  const originalScriptDownloader = originalDownloaders['.js']
  const loadedScripts = Object.create(null)

  function toRemoteUrl(url) {
    let converted = window.convertAssets(url)
    if (
      typeof converted === 'string' &&
      converted === url &&
      encryptedBundleRE.test(converted) &&
      (converted.endsWith('.js') || converted.endsWith('.jsc'))
    ) {
      converted = converted.endsWith('.jsc') ? converted : converted + 'c'
    }
    return converted
  }

  function executeScript(code, url) {
    ;(0, eval)(code + '\n//# sourceURL=' + url)
  }

  function downloadJson(url, options, onComplete) {
    const finalUrl = toRemoteUrl(url)
    if (originalJsonDownloader) {
      return originalJsonDownloader(finalUrl, options, onComplete)
    }

    fetch(finalUrl, { cache: 'force-cache' })
      .then(function (res) {
        if (!res.ok) {
          throw new Error('download failed: ' + finalUrl + ', status: ' + res.status)
        }
        return res.json()
      })
      .then(function (json) {
        onComplete && onComplete(null, json)
      })
      .catch(function (err) {
        onComplete && onComplete(err)
      })
  }

  function downloadScript(url, options, onComplete) {
    const finalUrl = toRemoteUrl(url)
    if (loadedScripts[finalUrl]) {
      onComplete && onComplete(null)
      return
    }
    if (encryptedBundleRE.test(finalUrl) && finalUrl.endsWith('.jsc')) {
      window
        .loadJscAndDecode(finalUrl, function (code) {
          try {
            executeScript(code, finalUrl)
            loadedScripts[finalUrl] = true
            onComplete && onComplete(null)
          } catch (err) {
            onComplete && onComplete(err)
          }
        })
        .catch(function (err) {
          onComplete && onComplete(err)
        })
      return
    }

    if (originalScriptDownloader) {
      return originalScriptDownloader(finalUrl, options, onComplete)
    }

    const script = document.createElement('script')
    script.async = options && options.async
    script.src = finalUrl
    script.onload = function () {
      script.parentNode && script.parentNode.removeChild(script)
      loadedScripts[finalUrl] = true
      onComplete && onComplete(null)
    }
    script.onerror = function () {
      script.parentNode && script.parentNode.removeChild(script)
      onComplete && onComplete(new Error('load script failed: ' + finalUrl))
    }
    document.body.appendChild(script)
  }

  function downloadBundle(url, options, onComplete) {
    const bundleName = cc.path.basename(url)
    const base = absoluteUrlRE.test(url) ? url : 'assets/' + bundleName
    const remoteBase = toRemoteUrl(base)
    const version = options.version || (downloader.bundleVers && downloader.bundleVers[bundleName])
    if (!version && bundleName !== cc.AssetManager.BuiltinBundleName.INTERNAL) {
      onComplete && onComplete(new Error('[remoteAssets] missing bundle version: ' + bundleName))
      return
    }
    const versionPart = version ? version + '.' : ''
    let finished = 0
    let error = null
    let config = null

    function done(err) {
      if (err) {
        error = err
      }
      finished++
      if (finished === 2) {
        onComplete && onComplete(error, config)
      }
    }

    downloadJson(base + '/config.' + versionPart + 'json', options, function (err, data) {
      if (err) {
        error = err
      }
      if (data) {
        data.base = remoteBase + '/'
        config = data
      }
      done(err)
    })

    downloadScript(base + '/index.' + versionPart + 'js', options, done)
  }

  // ★ 贴图黑块修复：图片类资源下载失败时自动重试 + cache-buster 兜底
  //   引擎默认 retry(3次/间隔2s) 耗尽后即放弃，Sprite 保持黑块不再恢复。
  //   这里对 .png/.jpg/.jpeg/.webp 等图片在应用层追加重试，
  //   第二次起追加时间戳参数绕过浏览器损坏缓存，避免偶发黑块残留。
  var IMAGE_EXT = { '.png': true, '.jpg': true, '.jpeg': true, '.webp': true, '.bmp': true, '.gif': true }
  var MAX_IMAGE_EXTRA_RETRY = 2

  function downloadImageWithRetry(id, finalUrl, ext, options, onComplete) {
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
      originalDownload(id, targetUrl, ext, options, function (err, data) {
        if (err && attempt < MAX_IMAGE_EXTRA_RETRY) {
          attempt++
          console.warn(
            '[assetFix] 贴图下载失败，自动重试 ' +
              attempt +
              '/' +
              MAX_IMAGE_EXTRA_RETRY +
              '  ' +
              targetUrl,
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

  // ★ CDN 贴图本地缓存：首次下载落 IndexedDB，之后本地优先（离线可用），
  //   CDN 更新新资源时其 URL(含内容hash)变化 → 自动 miss → 重新拉新并覆盖。
  //   - 仅缓存 CDN 绝对地址的图片（convertAssets 输出的 https://xxz-xyzw-res...）
  //   - 缓存 key：URL 自带 /native/<xx>/<uuid>.<hash>.ext 不可变资源 → 直接用 URL；
  //     其余图片追加当前 bundle 版本号，游戏版本更新即换 key 重新拉取
  //   - 任何失败(fetch/IDB 不可用)自动回退原网络路径 + 既有重试，不阻断游戏
  var LOCAL_IMG_DB = 'xyzw-cdn-img'
  var LOCAL_IMG_STORE = 'img'
  // ★ 上限必须大于游戏贴图总量：游戏贴图有数千张，上限偏低会导致每次开窗都淘汰一批
  //   → 下次加载又 miss → 反复重新下载，看起来像「缓存没共用」
  var LOCAL_IMG_MAX = 20000
  var CDN_RES_PREFIX = 'https://xxz-xyzw-res.hortorgames.com/remote/'
  var NATIVE_HASH_URL_RE = /\/native\/[0-9a-zA-Z]{2}\/[^/?#]+\.(?:png|jpe?g|webp|bmp|gif)(?:\?|#|$)/i

  var imgDbPromise = null
  var imgInflight = Object.create(null)
  var imgDbFailAt = 0 // 上次开库失败时间戳，用于退避重试
  var imgDbFailCount = 0 // 连续开库失败次数

  // ---- CDN 贴图缓存运行统计：独立游戏窗口没有开发者工具，
  //      状态同时写入 localStorage(助手页可读) 与窗口标题(肉眼可见)，便于确认缓存是否真的生效 ----
  //   注：hit/write 是「本窗口本次会话」的计数（每次开窗从 0 开始），total 是共享库内的总条目数
  var imgHit = 0 // 本地缓存命中
  var imgWrite = 0 // 从 CDN 下载并写入本地
  var imgFail = 0 // 失败回退网络
  var imgDrop = 0 // 本地条目损坏被丢弃（自动重新从 CDN 拉取）
  var imgLastErr = '' // 最近一次失败详情，便于定位（助手页面板可看）
  var imgPreferDirectDecode = false // 引擎 blob: 通道不可用 → 后续贴图直接用 Image 解码
  var imgDbTotal = -1 // 共享缓存库内条目数（-1 表示未知）
  var imgReportTs = 0
  function reportImgCache(force) {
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
          enabled: isImgCacheEnabled()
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

  // 缓存开关实时读取：主界面(同源)切换 localStorage 后立即生效，读不到时默认开启
  function isImgCacheEnabled() {
    try {
      return localStorage.getItem('xyzw_cdn_img_cache') !== '0'
    } catch (e) {
      return true
    }
  }

  function localImageVersion() {
    var bv = (window._CCSettings && window._CCSettings.bundleVers) || {}
    return (bv.COMMIT_ID || '') + '|' + (bv.game || '') + '|' + (bv.launcher || '')
  }

  function cdnImageCacheKey(u) {
    if (NATIVE_HASH_URL_RE.test(u)) return u
    return u + '@' + localImageVersion()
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

  function imgDropEntry(key) {
    imgDrop++
    reportImgCache(false)
    openImgDb().then(function (db) {
      if (db) imgDbDel(db, key)
    })
  }

  function imgDbPut(db, key, blob, url) {
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction(LOCAL_IMG_STORE, 'readwrite')
        tx.objectStore(LOCAL_IMG_STORE).put({
          k: key,
          b: blob,
          u: url,
          v: localImageVersion(),
          t: Date.now()
        })
        tx.oncomplete = function () {
          resolve(true)
        }
        tx.onerror = tx.onabort = function () {
          resolve(false)
        }
      } catch (e) {
        resolve(false)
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
          console.log('[cdnImgCache] 缓存超上限(' + LOCAL_IMG_MAX + ')，已清理最旧 ' + remove.length + ' 项')
        }
      }
    } catch (e) {}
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

  // 获取图片字节：本地命中直接返回；未命中 fetch CDN 并写入本地
  function obtainImageBlob(key, finalUrl) {
    if (imgInflight[key]) return imgInflight[key]
    var p = withTimeout(openImgDb(), 5000, null)
      .then(function (db) {
        if (!db) return null
        return imgDbGet(db, key).then(function (blob) {
          if (blob) {
            imgHit++
            if (imgHit <= 3 || imgHit % 200 === 0) {
              console.log('[cdnImgCache] 本地命中 x' + imgHit)
            }
            reportImgCache(false)
            return blob
          }
          return fetch(finalUrl, { cache: 'force-cache', credentials: 'omit' }).then(function (resp) {
            if (!resp.ok) throw new Error('http ' + resp.status)
            // ★ CDN 可能返回 200 + 错误页（WAF/限流/防盗链）：不能当成图片缓存下来
            var ct = resp.headers && resp.headers.get ? resp.headers.get('content-type') || '' : ''
            if (ct && !/^(?:image|application\/octet-stream)\//i.test(ct)) {
              throw new Error('非图片响应 ' + ct)
            }
            return resp.blob()
          }).then(function (blob) {
            // 空字节同样不能缓存，否则该 URL 会被永久毒化
            if (!blob || !blob.size) throw new Error('空图片数据')
            imgWrite++
            if (imgWrite <= 3 || imgWrite % 200 === 0) {
              console.log('[cdnImgCache] 已下载并缓存 x' + imgWrite)
            }
            reportImgCache(false)
            // 写入失败必须可见：否则下次仍然 miss → 每个账号都重复下载（常见原因：配额不足 / 库被占用）
            imgDbPut(db, key, blob, finalUrl).then(function (ok) {
              if (ok) {
                if (imgDbTotal >= 0) imgDbTotal++
              } else {
                imgFail++
                if (imgFail <= 3 || imgFail % 50 === 0) {
                  console.warn('[cdnImgCache] 写入本地缓存失败（可能配额不足）x' + imgFail)
                }
                reportImgCache(false)
              }
            })
            return blob
          })
        })
      })
      .catch(function (err) {
        imgFail++
        imgLastErr = finalUrl + ' | ' + ((err && err.message) || 'unknown')
        if (imgFail <= 3 || imgFail % 100 === 0) {
          console.warn('[cdnImgCache] 图片缓存失败，回退网络 x' + imgFail + ':', finalUrl, err && err.message)
        }
        reportImgCache(false)
        return null
      })
    imgInflight[key] = p
    p.then(function () { delete imgInflight[key] }, function () { delete imgInflight[key] })
    return p
  }

  // ★ 用不带 crossOrigin 的 <img> 解码同一份字节：
  //   引擎的 downloadImage 会强制 img.crossOrigin='anonymous'，部分环境下
  //   blob: URL 走 CORS 检查会失败 → 贴图永远加载不出（爬塔等场景整片空白且点不动）。
  //   这里兜底自己解码，返回给引擎的图片元素与引擎原生行为一致。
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
    }, 15000)
  }

  // CDN 图片下载入口：本地缓存优先，失败回退网络重试
  function downloadCdnImage(id, finalUrl, ext, options, onComplete) {
    var key = cdnImageCacheKey(finalUrl)
    obtainImageBlob(key, finalUrl).then(function (blob) {
      if (!blob) {
        downloadImageWithRetry(id, finalUrl, ext, options, onComplete)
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
        // 引擎加载完成后再释放临时 URL，避免内存泄漏
        setTimeout(function () {
          try { URL.revokeObjectURL(objUrl) } catch (e) {}
        }, 2000)
      }
      function fallback(err) {
        if (!claim()) return
        if (watchdog) clearTimeout(watchdog)
        imgLastErr = finalUrl + ' | ' + ((err && err.message) || 'unknown')
        try { URL.revokeObjectURL(objUrl) } catch (e) {}
        // 本地字节有问题：删除该条目后回退网络，下次重新从 CDN 拉取并覆盖
        imgDropEntry(key)
        downloadImageWithRetry(id, finalUrl, ext, options, onComplete)
      }
      var directStarted = false
      function viaDirectDecode() {
        if (directStarted) return
        directStarted = true
        decodeBlobByImage(objUrl, function (err2, img) {
          if (!err2) {
            if (!claim()) return
            // 引擎的 blob: 通道不可用，后续贴图直接走本地解码，省掉一次失败尝试
            imgPreferDirectDecode = true
            release()
            onComplete && onComplete(null, img)
            return
          }
          fallback(err2)
        })
      }
      if (imgPreferDirectDecode) {
        viaDirectDecode()
      } else {
        originalDownload(id, objUrl, ext, options, function (err, data) {
          if (!err) {
            if (!claim()) return
            release()
            onComplete && onComplete(null, data)
            return
          }
          // 引擎路径失败：改用不带 crossOrigin 的 Image 解码同一份字节
          viaDirectDecode()
        })
      }
      // ★ 看门狗：任何原因（IDB 卡住/事件未触发）都不能让贴图无限转圈。
      //   引擎通道挂起时本地字节已在手，先就地用 directDecode 解码再决定是否回退；
      //   此前是直接删缓存回退 CDN，导致同一张图每轮都白等 20s 并重下一遍。
      watchdog = setTimeout(function () {
        viaDirectDecode()
      }, 8000)
    })
  }

  downloader.download = function (id, url, ext, options, onComplete) {
    var finalUrl = toRemoteUrl(url)
    var isImage =
      IMAGE_EXT[ext] ||
      (typeof finalUrl === 'string' &&
        !encryptedBundleRE.test(finalUrl) &&
        /\.(?:png|jpe?g|webp|bmp|gif)(?:\?|#|$)/i.test(finalUrl))
    if (isImage && isImgCacheEnabled() && typeof finalUrl === 'string' && finalUrl.indexOf(CDN_RES_PREFIX) === 0) {
      return downloadCdnImage(id, finalUrl, ext, options, onComplete)
    }
    if (isImage) {
      return downloadImageWithRetry(id, finalUrl, ext, options, onComplete)
    }
    return originalDownload(id, finalUrl, ext, options, onComplete)
  }

  downloader.register({
    '.js': downloadScript,
    bundle: downloadBundle
  })

  console.log('[remoteAssets] 资源加载已切换到 CDN')
  reportImgCache(true) // 输出初始统计，确认 CDN 贴图缓存机制已挂载
}

window.boot = async function () {
  try {
    await window.ensureBundleVers()
  } catch (err) {
    console.error('[remoteAssets] 远程版本拉取失败，已停止启动以避免加载旧资源', err)
    throw err
  }

  window.installRemoteAssetLoader()

  var settings = window._CCSettings
  window._CCSettings = undefined
  var onProgress = null

  var RESOURCES = cc.AssetManager.BuiltinBundleName.RESOURCES
  var INTERNAL = cc.AssetManager.BuiltinBundleName.INTERNAL
  var MAIN = cc.AssetManager.BuiltinBundleName.MAIN
  function setLoadingDisplay() {
    // Loading splash scene
    var splash = document.getElementById('splash')
    var progressBar = splash.querySelector('.progress-bar span')
    onProgress = function (finish, total) {
      var percent = (100 * finish) / total
      if (progressBar) {
        progressBar.style.width = percent.toFixed(2) + '%'
      }
    }
    splash.style.display = 'block'
    progressBar.style.width = '0%'

    cc.director.once(cc.Director.EVENT_AFTER_SCENE_LAUNCH, function () {
      splash.style.display = 'none'
    })
  }

  var onStart = function () {
    cc.view.enableRetina(true)

    // 启用资源缓存
    cc.assetManager.downloader.maxConcurrency = 10;
    cc.assetManager.downloader.maxRequestsPerFrame = 10;
    // 强制使用缓存
    if (cc.assetManager.pipeline && cc.AssetManager.Pipeline && cc.AssetManager.Pipeline.CacheDownloader) {
      cc.assetManager.pipeline.insert(0, cc.AssetManager.Pipeline.CacheDownloader);
    }
    cc.view.resizeWithBrowserSize(true)

    if (cc.sys.isBrowser) {
      // setLoadingDisplay();
    }

    if (cc.sys.isMobile) {
      if (settings.orientation === 'landscape') {
        cc.view.setOrientation(cc.macro.ORIENTATION_LANDSCAPE)
      } else if (settings.orientation === 'portrait') {
        cc.view.setOrientation(cc.macro.ORIENTATION_PORTRAIT)
      }
      cc.view.enableAutoFullScreen(false)
    }

    // Limit downloading max concurrent task to 2,
    // more tasks simultaneously may cause performance draw back on some android system / browsers.
    // You can adjust the number based on your own test result, you have to set it before any loading process to take effect.
    if (cc.sys.isBrowser && cc.sys.os === cc.sys.OS_ANDROID) {
      cc.assetManager.downloader.maxConcurrency = 2
      cc.assetManager.downloader.maxRequestsPerFrame = 2
    }

    var launchScene = settings.launchScene
    var bundle = cc.assetManager.bundles.find(function (b) {
      return b.getSceneInfo(launchScene)
    })

    bundle.loadScene(launchScene, null, onProgress, function (err, scene) {
      if (!err) {
        cc.director.runSceneImmediate(scene)
        if (cc.sys.isBrowser) {
          // show canvas
          var canvas = document.getElementById('GameCanvas')
          canvas.style.visibility = ''
          var div = document.getElementById('GameDiv')
          if (div) {
            div.style.backgroundImage = ''
          }
          console.log('Success to load scene: ' + launchScene)
        }
      }
    })
  }

  var option = {
    id: 'GameCanvas',
    debugMode: settings.debug ? cc.debug.DebugMode.INFO : cc.debug.DebugMode.ERROR,
    showFPS: settings.debug,
    frameRate: 30,
    groupList: settings.groupList,
    collisionMatrix: settings.collisionMatrix
  }

  cc.assetManager.init({
    bundleVers: settings.bundleVers,
    remoteBundles: settings.remoteBundles,
    server: settings.server
  })

  var bundleRoot = [INTERNAL]
  settings.hasResourcesBundle && bundleRoot.push(RESOURCES)

  var count = 0
  function cb(err) {
    if (err) return console.error(err.message, err.stack)
    count++
    if (count === bundleRoot.length + 1) {
      cc.assetManager.loadBundle(MAIN, function (err) {
        if (!err) {
          cc.game.run(option, onStart)
        }
      })
    }
  }

  cc.assetManager.loadScript(
    settings.jsList.map(function (x) {
      return 'src/' + x
    }),
    cb
  )

  for (var i = 0; i < bundleRoot.length; i++) {
    cc.assetManager.loadBundle(bundleRoot[i], cb)
  }
}
