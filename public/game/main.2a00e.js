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
// ============================================================================
// 地址决策 —— 全项目唯一一处「本地 / CDN」判定
// ----------------------------------------------------------------------------
// 参考项目（xyzw-desktop-game-client-master）把页面放在 game/index.html，
// 相对路径 `assets/**` 天然解析到 game/assets/**，因此它的 convertAssets 只需
// 做「assets/** → CDN」一件事。
// 本项目页面是 /game.html（站点根），相对路径 `assets/**` 会解析到 /assets/**，
// 因此本地资源必须返回 **绝对地址**（GAME_LOCAL_BASE + 相对路径），这是与参考项目
// 唯一必须的差异。
//
// 幂等：引擎可能把 bundle 名解析成绝对地址再交到漏斗（受 settings 的 server /
// bundle 清单影响，形态不稳定），故进入决策前先用 normalizeAssetUrl() 折叠回
// `assets/**` 相对形态；对已是最终结果的地址再跑一遍决策不会改变结果。
// ============================================================================
var GAME_CDN_ORIGIN = 'https://xxz-xyzw-res.hortorgames.com'
var GAME_CDN_BASE = GAME_CDN_ORIGIN + '/remote/'
var GAME_PAGE_ORIGIN = (window.location && window.location.origin) || ''
// 本地资源根：整个游戏（引擎/脚本/assets）都在 /game/ 下
var GAME_LOCAL_BASE = GAME_PAGE_ORIGIN + '/game/'
var GAME_LOCAL_ASSET_BASE = GAME_LOCAL_BASE + 'assets/'
var GAME_CDN_ASSET_BASE = GAME_CDN_ORIGIN + '/assets/'
// 远程 bundle 的 index/config 走 jsc 加密（除 game/launcher/TEST_REMOTE_MODULE 外）
var ENCRYPTED_BUNDLE_RE = /^https:\/\/xxz-xyzw-res\.hortorgames\.com\/remote\/(?:game|launcher|TEST_REMOTE_MODULE)(?:\/|$)/
var ENCRYPTED_ASSET_RE = /^assets\/(?:game|launcher|TEST_REMOTE_MODULE)(?:\/|$)/
var ABSOLUTE_URL_RE = /^(?:[a-zA-Z][a-zA-Z0-9+.-]*:|\/\/|\/)/

/**
 * 把「引擎可能产出的绝对地址」折叠回 `assets/**` 相对形态（幂等）。
 * 例：http://host/game/assets/launcher/x.png → assets/launcher/x.png
 *     https://xxz-xyzw-res.hortorgames.com/assets/main/index.js → assets/main/index.js
 */
window.normalizeAssetUrl = function (url) {
  if (typeof url !== 'string' || !url) return url
  var u = url
  if (GAME_PAGE_ORIGIN && u.indexOf(GAME_PAGE_ORIGIN) === 0) {
    u = u.slice(GAME_PAGE_ORIGIN.length) // → /game/**（或 /game.html 等）
    if (u.indexOf('/game/') === 0) u = u.slice('/game/'.length) // → assets/** | src/**
  } else if (u.indexOf(GAME_CDN_ASSET_BASE) === 0) {
    u = 'assets/' + u.slice(GAME_CDN_ASSET_BASE.length)
  }
  if (u.indexOf('./') === 0) u = u.slice(2)
  return u
}

/**
 * 唯一的地址决策函数：返回该资源最终应该从哪下载。
 * - assets/internal/**  → 本地绝对地址（引擎内置包，不发布到 CDN）
 * - 其它 assets/**      → CDN；game/launcher/TEST_REMOTE_MODULE 的 .js/.jsc 补 'c'
 * - 其它相对路径        → 本地绝对地址（如 jsList 的 src/assets/**）
 * - 绝对地址            → 原样返回（第三方地址不碰）
 */
window.convertAssets = function (url) {
  if (typeof url !== 'string' || !url) return url
  var u = window.normalizeAssetUrl(url)

  if (u.indexOf('assets/') === 0) {
    if (u.indexOf('assets/internal') === 0) {
      return GAME_LOCAL_ASSET_BASE + u.slice('assets/'.length)
    }
    var newUrl = GAME_CDN_BASE + u.slice('assets/'.length)
    if (ENCRYPTED_ASSET_RE.test(u) && (u.endsWith('.js') || u.endsWith('.jsc'))) {
      newUrl += 'c'
    }
    return newUrl
  }

  if (ABSOLUTE_URL_RE.test(u)) return u
  return GAME_LOCAL_BASE + u
}

/**
 * 漏斗内部统一入口：先折叠形态再决策，并补齐「已是 CDN 绝对地址但未带 c 后缀」的
 * jsc 加密脚本（引擎有时会直接给出 https://…/remote/launcher/index.debcc.js）。
 */
window.toCdnUrl = function (url) {
  var converted = window.convertAssets(url)
  if (
    typeof converted === 'string' &&
    converted === url &&
    ENCRYPTED_BUNDLE_RE.test(converted) &&
    (converted.endsWith('.js') || converted.endsWith('.jsc'))
  ) {
    converted = converted.endsWith('.jsc') ? converted : converted + 'c'
  }
  return converted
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
  // ★ v9.4: 渠道参数与 public/game/boot.js 保持一致（官方 H5 端点 0.1.0-androidh5）。
  //   旧参数 0.32.0-android 会让服务端按旧渠道回包，codeVersion 停在 2.48.2，游戏显示/上报的版本就偏旧。
  const manifestUrl = `${window.location.origin}/api/manifest?platform=hortor&version=0.1.0-androidh5`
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

  const encryptedBundleRE = ENCRYPTED_BUNDLE_RE
  const originalDownload = downloader.download.bind(downloader)
  const originalDownloaders = downloader._downloaders || {}
  const originalJsonDownloader = originalDownloaders['.json']
  const originalScriptDownloader = originalDownloaders['.js']
  const loadedScripts = Object.create(null)
  const toRemoteUrl = window.toCdnUrl

  // ★ 贴图层（cdn-texture-loader.js）：漏斗内侧只负责图片字节与解码兜底，
  //   地址决策仍在 toRemoteUrl。版本号必须在这里快照一次 —— 启动流程随后会把
  //   window._CCSettings 置空，否则缓存键会退化成 `url@||`（详见该文件注释）。
  //   未加载该脚本时降级为「直接走 CDN」，不影响进游戏。
  const texture = (function () {
    const loader = window.CdnTextureLoader
    if (!loader) {
      console.warn('[remoteAssets] CdnTextureLoader 未加载，贴图将直接走 CDN（无本地缓存/重试兜底）')
      return null
    }
    const bv = (window._CCSettings && window._CCSettings.bundleVers) || {}
    return loader.install({
      download: originalDownload,
      cdnPrefix: GAME_CDN_BASE,
      version: (bv.COMMIT_ID || '') + '|' + (bv.game || '') + '|' + (bv.launcher || '')
    })
  })()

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

  // ★ 形态无关：引擎交给下载器的 bundle 地址形态不稳定（可能是 `main`、`assets/main`，
  //   也可能受 settings.server 影响变成绝对地址），因此这里只取 bundle 名，一律从
  //   `assets/<bundle>` 出发，再由 toRemoteUrl 做唯一的地址决策。
  function downloadBundle(url, options, onComplete) {
    const bundleName = cc.path.basename(url)
    // 引擎给的可能是 `main` / `assets/main` / 本站绝对地址 / 我方 CDN 绝对地址 —— 用
    // normalizeAssetUrl 折叠后一律回到 assets/<bundle>；只有「既非本站、也非我方 CDN」
    // 的第三方绝对地址才保留原样（正常流程不会出现，留作兜底不误伤）。
    const normalized = window.normalizeAssetUrl(url)
    const base =
      typeof normalized === 'string' && ABSOLUTE_URL_RE.test(normalized) ? normalized : 'assets/' + bundleName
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

    function done(err, data) {
      if (err) error = error || err
      if (data) {
        data.base = remoteBase + '/'
        config = data
      }
      finished++
      if (finished !== 2) return
      // config 才是 bundle 清单的关键；index 脚本对纯资源 bundle（sounds/config/miniGameRes
      // 等）本来就可能不存在，此时仍要把 config 交给引擎，不能因此判整个 bundle 失败。
      onComplete &&
        onComplete(
          config ? null : error || new Error('[remoteAssets] bundle config unavailable: ' + bundleName),
          config
        )
    }

    downloadJson(base + '/config.' + versionPart + 'json', options, done)

    downloadScript(base + '/index.' + versionPart + 'js', options, function (err) {
      if (err) {
        console.warn(
          '[remoteAssets] bundle index 不可用(纯资源 bundle?): ' + bundleName + ' | ' + ((err && err.message) || err)
        )
      }
      done(null, null)
    })
  }

  // ── 唯一漏斗 ────────────────────────────────────────────────────────────────
  // 与参考项目一致：所有资源（bundle / json / js / 贴图 / 音频）都只在这里改一次地址，
  // 地址形态的折叠与决策全部收敛到 toRemoteUrl（即 convertAssets）。
  //
  // 贴图类资源额外委托给内侧的贴图层 cdn-texture-loader.js：
  //   - 贴图层只负责「拿到字节 + 解码兜底」，不做任何地址决策
  //   - 压缩贴图（.dds/.ktx/.astc/.pvr）浏览器不能解码，贴图层只对它做应用层重试
  //   - 贴图层脚本缺失时（texture 为 null）降级为直接走 CDN，不影响进游戏
  downloader.download = function (id, url, ext, options, onComplete) {
    const finalUrl = toRemoteUrl(url)
    // ★ 本地资源脚本命中后会把 URL 换成 blob:（本地 asar / 预热缓存的字节），
    //   此时资源已在本地、不该再交给贴图层：贴图层会因「非 CDN 前缀」走引擎重试通道，
    //   本地字节解码失败时甚至会回退网络。直接交回引擎原生通道即可。
    if (/^(?:blob|data):/i.test(finalUrl)) {
      return originalDownload(id, finalUrl, ext, options, onComplete)
    }
    const kind =
      texture && window.CdnTextureLoader
        ? window.CdnTextureLoader.classify(ext, finalUrl, encryptedBundleRE.test(finalUrl))
        : null
    if (kind) {
      return texture.downloadImage(id, finalUrl, ext, options, onComplete)
    }
    return originalDownload(id, finalUrl, ext, options, onComplete)
  }

  downloader.register({
    '.js': downloadScript,
    bundle: downloadBundle
  })

  console.log('[remoteAssets] 资源加载已切换到 CDN')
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
