// boot.js - 肝王之王 v9.4 (manifest-androidh5-20261016) - 修复游戏版本号获取（账号登录）
// ★ 替代 main.2a00e.js 中阻塞的 async boot()
// ★ v9.2: 深度预热调用 cc.game.run() 预加载登录场景，点击进入瞬间显示
// ★ v9.4: manifest 请求渠道改为官方 H5 端点 platform=hortor&version=0.1.0-androidh5
//   （与「鸟哥之王Pro」APK 的 main.js 一致）：
//     旧参数 version=0.32.0-android → 服务端按旧渠道回包，codeVersion 停在 2.48.2（1300 条 bundleVers，无 isLast）
//     新参数 version=0.1.0-androidh5 → 完整最新清单，isLast:true、codeVersion 为最新（实测 v2.50.3，1312 条）
//   且新渠道的 codeVersion 带 "v" 前缀，必须归一化成 x.y.z 再拼 -wx，否则会得到 "v2.50.3-wx" 的假版本号
// ★ 兼容：preload=1 行为不变；preload=2 触发深度预热

(function() {
    'use strict';

    console.log('[boot v9.4-manifest-androidh5] 启动逻辑初始化...');
    window.__bootVersion__ = 'v9.4-manifest-androidh5';

    /**
     * ★ v9.4: 归一化 codeVersion
     * manifest 不同渠道下发的格式不一致：旧渠道 "2.48.2"、新渠道 "v2.50.3"（还可能带 -wx 之类后缀）。
     * 统一抽出 x.y.z，避免 GAME_VERSION/CODE_VERSION 出现 "v2.50.3-wx" 这种服务端不认的版本号。
     */
    function normalizeCodeVersion(raw) {
        if (!raw) return '';
        var m = String(raw).match(/(\d+)\.(\d+)\.(\d+)/);
        return m ? m[1] + '.' + m[2] + '.' + m[3] : '';
    }

    // ========== 1. 从服务器获取最新 bundleVers（带本地缓存） ==========
    function fetchRemoteBundleVers(settings) {
        return new Promise(function(resolve, reject) {
            var CACHE_KEY = '__boot_manifest_cache__';
            var appliedCache = false;

            // ★ v9.4: 保存本地静态版本快照（settings.js + vers.<hash>.js 提供的值）
            //   当 manifest 接口失效时（如官方返回"指令解析错误"），回退到静态版本，
            //   避免 localStorage 旧缓存（如 main=dd530）覆盖新版本导致 CDN 404
            var STATIC_BUNDLEVERS = {};
            try {
                if (settings && settings.bundleVers) {
                    Object.keys(settings.bundleVers).forEach(function(k) {
                        STATIC_BUNDLEVERS[k] = settings.bundleVers[k];
                    });
                }
            } catch(e) {}

            // ★ v9.4: 回退到静态版本清单 + 清除过期缓存
            function restoreStaticBundleVers() {
                try {
                    localStorage.removeItem(CACHE_KEY);
                } catch(e) {}
                if (settings && settings.bundleVers) {
                    Object.assign(settings.bundleVers, STATIC_BUNDLEVERS);
                }
                var fallbackVer = STATIC_BUNDLEVERS.launcher || STATIC_BUNDLEVERS.main || '未知';
                console.warn('[boot v9.4] ⚠ Manifest不可用, 已回退到本地静态版本 (launcher=' + fallbackVer + ')');
            }

            // ★ v1.0: 优先应用本地缓存（秒开，避免阻塞）
            try {
                var cached = localStorage.getItem(CACHE_KEY);
                if (cached) {
                    var cacheData = JSON.parse(cached);
if (cacheData && cacheData.bundleVers && typeof cacheData.bundleVers === 'object') {
                            // ★ Force refresh mode: respect PATCH_FORCE_MANIFEST_REFRESH flag
                            //   Enable with: localStorage.setItem('__force_remote_manifest', 'true')
                            //   Use case: Force update textures when local versions are stale
var FORCE_REMOTE = window.PATCH_FORCE_MANIFEST_REFRESH === true || 
                                   localStorage.getItem('__force_remote_manifest') === 'true';
                            
                            if (!FORCE_REMOTE) {
                                // ★ v10.0: 缓存只用于资源加载加速，不同步 codeVersion
                                //   原因：缓存可能过期，版本锁定应使用远程最新值或 game-defines 静态值
                                Object.assign(settings.bundleVers, cacheData.bundleVers);
                                appliedCache = true;
                                console.log('[boot v1.0] ✅ 已应用本地 manifest 缓存，条目:', Object.keys(cacheData.bundleVers).length);
                            } else {
                                console.log('[boot v1.0] 🔄 强制跳过本地缓存，准备拉取远程 manifest');
                            }
                        }
                }
            } catch(e) {}

            // ★ v10.5: 服务器要求空 JSON 对象 body '{}' + 可识别的客户端版本号
            //   1) 旧 body JSON.stringify({platform,version}) / '' → code:-1 "指令解析错误"
            //   2) version=2.41.5-wx / 2.43.3 / 2.43.3-android → 响应无 bundleVers (858B)
            //   3) version=0.32.0-android + body '{}' → 有 bundleVers 但走旧渠道，codeVersion 停在 2.48.2
            //   4) ★ v9.4: version=0.1.0-androidh5（官方 H5 端点，同「鸟哥之王Pro」APK）→ isLast:true +
            //      最新完整清单（实测 codeVersion v2.50.3 / 1312 条 bundleVers）——这才是「正确的游戏版本」
            var currentVersion = '0.1.0-androidh5';
            var PROXY_URL = '/api/manifest?platform=hortor&version=' + currentVersion;
            var REMOTE_URL = 'https://xxz-xyzw.hortorgames.com/login/manifest?platform=hortor&version=' + currentVersion;
            var REMOTE_ATTEMPTED = false;  // ★ v10.6: 防止递归重试
            console.log('[boot v1.0] POST', PROXY_URL);

            // ★ v10.6: 统一解析 manifest 响应（成功→合并+缓存；失败→返回 false）
            function applyManifestText(text) {
                var data = JSON.parse(text);
                var body = data.body;
                if (typeof body === 'string') body = JSON.parse(body);
                var bv = body && body.bundleVers;
                if (typeof bv === 'string') bv = JSON.parse(bv);
                if (bv && typeof bv === 'object') {
                    // 缓存到localStorage（下次启动秒开）
                    try {
                        localStorage.setItem(CACHE_KEY, JSON.stringify({
                            bundleVers: bv,
                            time: Date.now()
                        }));
                    } catch(e) {}
                    // 合并到 settings.bundleVers
                    var oldCount = Object.keys(settings.bundleVers || {}).length;
                    Object.assign(settings.bundleVers, bv);
                    var newCount = Object.keys(settings.bundleVers || {}).length;
                    console.log('[boot v1.0] ✅ Manifest 获取成功! (缓存:', appliedCache ? '已预加载' : '首次', ')');
                    console.log('[boot v1.0]   条目:', oldCount, '→', newCount);
                    // ★ v9.4: codeVersion 归一化后再用（新渠道带 "v" 前缀：v2.50.3 → 2.50.3）
                    var remoteVer = normalizeCodeVersion(bv.codeVersion);
                    if (remoteVer) {
                        settings.codeVersion = remoteVer;  // ★ v1.0: 自动同步服务器版本
                        console.log('[boot v1.0]   ✅ 远程 codeVersion:', bv.codeVersion, '→', remoteVer);
                    } else {
                        console.warn('[boot v1.0] ⚠ Manifest 响应中无 codeVersion 字段');
                        console.warn('[boot v1.0]   原始响应 codeVersion:', bv.codeVersion);
                    }
                    return true;
                }
                return false;
            }

            // ★ v10.6: 拉取 manifest（支持代理→远程完整URL 两级 fallback）
            //   EXE/APK 中无 /api/manifest 代理（404），自动改请求完整 URL（服务器 CORS:* 允许）
            function fetchManifest(url, isFallback) {
                var xhr = new XMLHttpRequest();
                xhr.open('POST', url, true);
                // ✅ v2.62.3：APK 环境下 Capacitor 会替换 XMLHttpRequest 构造器，
                //    若 open/setRequestHeader 来自不同实现会抛
                //    「The object's state must be OPENED」而让整个启动流程失败。
                //    设置请求头失败不影响拉取 manifest 本身，这里降级为警告继续发请求。
                try {
                    xhr.setRequestHeader('Content-Type', 'application/json;charset=UTF-8');
                } catch (e) {
                    console.warn('[boot] setRequestHeader 失败（已忽略，继续请求）:', e && e.message);
                }
                xhr.timeout = 5000;  // ★ v1.0: 5s超时
                xhr.onload = function() {
                    if (xhr.status === 200) {
                        try {
                            if (applyManifestText(xhr.responseText)) {
                                resolve(); // 成功：总是resolve
                                return;
                            }
                            console.warn('[boot v1.0] ⚠ Manifest无有效bundleVers，使用本地版本');
                        } catch(e) {
                            console.warn('[boot v1.0] ⚠ Manifest解析失败:', e.message);
                        }
                    } else {
                        console.warn('[boot v1.0] ⚠ Manifest HTTP', xhr.status, isFallback ? '(远程)' : '(代理)');
                    }
                    // 代理失败 → 尝试远程完整 URL；远程也失败 → 静态兜底
                    if (!isFallback && !REMOTE_ATTEMPTED) {
                        REMOTE_ATTEMPTED = true;
                        console.log('[boot v1.0] 🔄 本地代理不可用，尝试直接请求远程 manifest...');
                        fetchManifest(REMOTE_URL, true);
                        return;
                    }
                    restoreStaticBundleVers();
                    resolve();
                };
                xhr.onerror = function() {
                    console.warn('[boot v1.0] ⚠ Manifest网络错误', isFallback ? '(远程)' : '(代理)');
                    if (!isFallback && !REMOTE_ATTEMPTED) {
                        REMOTE_ATTEMPTED = true;
                        console.log('[boot v1.0] 🔄 本地代理不可用，尝试直接请求远程 manifest...');
                        fetchManifest(REMOTE_URL, true);
                        return;
                    }
                    restoreStaticBundleVers();
                    resolve();
                };
                xhr.ontimeout = function() {
                    console.warn('[boot v1.0] ⚠ Manifest超时(5s)', isFallback ? '(远程)' : '(代理)');
                    if (!isFallback && !REMOTE_ATTEMPTED) {
                        REMOTE_ATTEMPTED = true;
                        console.log('[boot v1.0] 🔄 本地代理不可用，尝试直接请求远程 manifest...');
                        fetchManifest(REMOTE_URL, true);
                        return;
                    }
                    restoreStaticBundleVers();
                    resolve();
                };
                xhr.send('{}');  // ★ v10.5: 空 JSON 对象 body (服务器要求格式)
            }
            fetchManifest(PROXY_URL, false);
        });
    }

    // ========== 2. 锁定 CODE_VERSION ==========
    // 防止 Cocos launcher bundle 覆盖版本号导致启动卡住

    // ★ v11.0: 客户端版本覆盖开关
    //   微信小游戏「代码包版本」（游戏内显示的版本号，如 2.50.3）由微信平台分配，
    //   与 manifest 下发的热更资源版本 codeVersion（如 2.48.2）并不总是同步，
    //   且该版本号不经过游戏服务器接口，工具端无法自动拉取。
    //   若服务端按代码包版本校验（如蟠桃园入场），可在启动前指定覆盖值：
    //     window.__XYZW_GAME_VERSION__ = '2.50.3'   或
    //     localStorage.setItem('xyzw_game_version', '2.50.3')
    //   覆盖值存在时优先于远程 manifest 的 codeVersion（-wx 后缀可省略）。
    function readVersionOverride() {
        try {
            var raw = (typeof window !== 'undefined' && window.__XYZW_GAME_VERSION__) ||
                      localStorage.getItem('xyzw_game_version');
            if (!raw) return null;
            var v = String(raw).trim().replace(/-wx$/i, '');
            return /^\d+\.\d+\.\d+$/.test(v) ? v : null;
        } catch (e) {
            return null;
        }
    }

    function lockCodeVersion(settings) {
        var overrideVer = readVersionOverride();
        // ★ v9.4: 所有来源（覆盖值 / manifest / game-defines 静态值）都先归一化成 x.y.z，
        //   避免 "v2.50.3" 这类带前缀的值污染 GAME_VERSION
        var ver = normalizeCodeVersion(overrideVer) ||
                  normalizeCodeVersion(settings.codeVersion) ||
                  normalizeCodeVersion(typeof globalThis !== 'undefined' && globalThis.CODE_VERSION) ||
                  normalizeCodeVersion(typeof window !== 'undefined' && window.CODE_VERSION) ||
                  '2.50.3';
        if (overrideVer) {
            console.log('[boot v1.0] ⚠ 使用手动指定的客户端版本:', overrideVer,
                        '(忽略远程 codeVersion:', settings.codeVersion, ')');
        }
        // ★ 自动版本覆盖: manifest 返回的 codeVersion 优先拼 -wx 后缀（游戏更新后
        //   无需改代码），manifest 失败时退回 game-defines 静态值，再退兜底
        var gameVer = (ver ? ver + '-wx' : null) ||
                      (typeof globalThis !== 'undefined' && globalThis.GAME_VERSION) ||
                      '2.50.3-wx';
        var commitId = (typeof globalThis !== 'undefined' && globalThis.COMMIT_ID) || '';

        try { delete globalThis.CODE_VERSION; } catch(e) {}
        try { delete window.CODE_VERSION; } catch(e) {}

        try {
            Object.defineProperty(globalThis, 'CODE_VERSION', {
                get: function() { return ver; },
                set: function(v) {
                    console.warn('[boot v1.0] launcher 尝试覆盖 CODE_VERSION 为', v, '— 已阻止, 保持', ver);
                },
                configurable: true
            });
            Object.defineProperty(window, 'CODE_VERSION', {
                get: function() { return ver; },
                set: function(v) { /* 忽略 */ },
                configurable: true
            });
        } catch(e) {
            console.warn('[boot v1.0] defineProperty 失败, 使用直接赋值:', e.message);
            globalThis.CODE_VERSION = ver;
            window.CODE_VERSION = ver;
        }

        settings.codeVersion = ver;
        // ★ 自动覆盖 GAME_VERSION: 始终跟随最终 codeVersion 拼 -wx 后缀
        if (settings.codeVersion) {
            gameVer = settings.codeVersion + '-wx';
        }
        globalThis.GAME_VERSION = gameVer;
        globalThis.ENV = 'Prod';
        globalThis.GAME_ID = 'xyzw_mix';
        globalThis.COMMIT_ID = commitId;

        console.log('[boot v1.0] ✅ 版本信息已锁定:');
        console.log('[boot v1.0]   CODE_VERSION:', ver, '(已锁定)');
        console.log('[boot v1.0]   GAME_VERSION:', gameVer);
        console.log('[boot v1.0]   PLATFORM:', globalThis.PLATFORM);
    }

    // ========== 3. 启动游戏主逻辑 ==========
    // ★ v2.0: deepPreload 模式 — 加载bundle后暂停，不调 cc.game.run()
    function doStartGame(settings, deepPreload) {
        var TAG = deepPreload ? '[boot v2.0深度预热]' : '[boot v2.0]';
        console.log(TAG, '开始启动游戏...');
        console.log(TAG, 'server:', settings.server);
        console.log(TAG, 'remoteBundles 数量:', (settings.remoteBundles || []).length);
        console.log(TAG, 'bundleVers 条目数:', Object.keys(settings.bundleVers || {}).length);

        window._CCSettings = undefined;

        var RESOURCES = cc.AssetManager.BuiltinBundleName.RESOURCES;
        var INTERNAL = cc.AssetManager.BuiltinBundleName.INTERNAL;
        var MAIN = cc.AssetManager.BuiltinBundleName.MAIN;

        var onStart = function (isPreheat) {
            cc.view.enableRetina(true);
            cc.view.resizeWithBrowserSize(true);

            if (cc.sys.isMobile) {
                if (settings.orientation === 'landscape') {
                    cc.view.setOrientation(cc.macro.ORIENTATION_LANDSCAPE);
                } else if (settings.orientation === 'portrait') {
                    cc.view.setOrientation(cc.macro.ORIENTATION_PORTRAIT);
                }
                cc.view.enableAutoFullScreen(false);
            }

            if (cc.sys.isBrowser && cc.sys.os === cc.sys.OS_ANDROID) {
                cc.assetManager.downloader.maxConcurrency = 2;
                cc.assetManager.downloader.maxRequestsPerFrame = 2;
            }

            var launchScene = settings.launchScene;
            console.log('[boot v2.0] 准备加载场景:', launchScene);

            var bundle = cc.assetManager.bundles.find(function (b) {
                return b.getSceneInfo(launchScene);
            });

            if (!bundle) {
                console.error('[boot v2.0] ❌ 找不到包含启动场景的 bundle!');
                return;
            }

            console.log('[boot v2.0] 找到 bundle，开始加载场景...');
            bundle.loadScene(launchScene, null, null, function (err, scene) {
                if (!err) {
                    console.log('[boot v2.0] ✅ 场景加载成功!');
                    cc.director.runSceneImmediate(scene);

                    if (isPreheat) {
                        // ★ v9.2: 深度预热 — 保持隐藏, 挂起在登录界面
                        window.__loginSceneReady__ = true;
                        try {
                            window.parent.postMessage({
                                type: 'LOGIN_SCENE_READY',
                                timestamp: Date.now()
                            }, '*');
                        } catch(e) {}
                        console.log('[boot v9.2] 🔥 登录场景预加载完成, 等待进入...');
                    } else {
                        // 正常模式: 显示游戏
                        if (cc.sys.isBrowser) {
                            var canvas = document.getElementById('GameCanvas');
                            if (canvas) canvas.style.visibility = '';
                        }
                        var splash = document.getElementById('splash');
                        if (splash) {
                            splash.style.opacity = '0';
                            setTimeout(function() { splash.style.display = 'none'; }, 500);
                        }

                        try {
                            window.__gameSceneReady__ = true;
                            window.parent.postMessage({ type: 'GAME_SCENE_READY', timestamp: Date.now() }, '*');
                            console.log('[boot v6.9] 📢 已发送 GAME_SCENE_READY (场景就绪)');
                        } catch(e) {
                            console.warn('[boot v2.0] GAME_SCENE_READY 发送失败:', e.message);
                        }
                    }
                } else {
                    console.error('[boot v2.0] ❌ 场景加载失败:', err);
                }
            });
        };

        var option = {
            id: 'GameCanvas',
            debugMode: settings.debug ? cc.debug.DebugMode.INFO : cc.debug.DebugMode.ERROR,
            showFPS: settings.debug,
            frameRate: 30,
            groupList: settings.groupList,
            collisionMatrix: settings.collisionMatrix
        };

        console.log(TAG, '初始化 cc.assetManager...');
        cc.assetManager.init({
            bundleVers: settings.bundleVers,
            remoteBundles: settings.remoteBundles,
            server: settings.server
        });

        var bundleRoot = [INTERNAL];
        settings.hasResourcesBundle && bundleRoot.push(RESOURCES);

        var count = 0;
        function cb(err) {
            if (err) return console.error(TAG, 'bundle 加载错误:', err.message, err.stack);
            count++;
            console.log(TAG, '加载进度:', count, '/', bundleRoot.length + 1);
            if (count === bundleRoot.length + 1) {
                console.log(TAG, '✅ 基础 bundles 加载完成, 加载 MAIN bundle...');
                cc.assetManager.loadBundle(MAIN, function (err) {
                    if (!err) {
                        console.log(TAG, '✅ MAIN bundle 加载成功!');

                        // ★ v9.3: 深度预热模式 — 推进到登录场景 (cc.game.run → 预加载场景)
                        if (deepPreload) {
                            window.__savedOption__ = option;
                            window.__savedOnStart__ = function() { onStart(false); };
                            window.__deepPreloadReady__ = true;
                            window.__gameRunStarted__ = true;  // ★ v9.3: 标记防止 finishDeepBoot 重复调用 cc.game.run()
                            try {
                                window.parent.postMessage({
                                    type: 'DEEP_PRELOAD_READY',
                                    timestamp: Date.now(),
                                    bundleCount: Object.keys(settings.bundleVers || {}).length
                                }, '*');
                            } catch(e) {}
                            // ★ v9.2: 不挂起, 直接调 cc.game.run() 预加载登录场景
                            console.log('[boot v9.2] 🔥 深度预热推进: cc.game.run() → 预加载登录场景...');
                            cc.game.run(option, function() { onStart(true); });
                            console.log('[boot v9.2]   等待 LOGIN_SCENE_READY → 点击进入瞬间显示');
                            return;
                        }

                        // 正常模式: 直接运行游戏
                        console.log('[boot v2.0] 运行游戏...');
                        cc.game.run(option, onStart);
                    } else {
                        console.error('[boot v2.0] ❌ MAIN bundle 加载失败:', JSON.stringify(err));
                        console.error('[boot v2.0]   err.message:', err.message);
                        console.error('[boot v2.0]   err.stack:', err.stack);
                        var bv = settings.bundleVers;
                        console.error('[boot v2.0]   main版本号:', bv && bv['main']);
                        console.error('[boot v2.0]   server:', settings.server);
                    }
                });
            }
        }

        console.log(TAG, '加载 jsList:', settings.jsList);
        cc.assetManager.loadScript(
            settings.jsList.map(function (x) { return 'src/' + x; }),
            cb
        );

        for (var i = 0; i < bundleRoot.length; i++) {
            console.log(TAG, '加载 bundle:', bundleRoot[i]);
            cc.assetManager.loadBundle(bundleRoot[i], cb);
        }
    }

    // ★ v9.3: finishDeepBoot — 若登录场景已预加载则直接显示，否则回退 cc.game.run()
    window.finishDeepBoot = function() {
        // 登录场景已预加载完毕 → 直接显示游戏 (跳过 cc.game.run 和场景加载)
        if (window.__loginSceneReady__) {
            console.log('[boot v9.2] 🚀 登录场景已预加载, 直接显示游戏!');
            window.__loginSceneReady__ = false;
            // 显示canvas + 隐藏splash
            var canvas = document.getElementById('GameCanvas');
            if (canvas) canvas.style.visibility = '';
            var splash = document.getElementById('splash');
            if (splash) {
                splash.style.opacity = '0';
                setTimeout(function() { splash.style.display = 'none'; }, 500);
            }
            window.__gameSceneReady__ = true;
            try {
                window.parent.postMessage({ type: 'GAME_SCENE_READY', timestamp: Date.now() }, '*');
            } catch(e) {}
            console.log('[boot v9.2] ✅ 游戏已显示 (免场景加载)');
            return;
        }

        // ★ v9.3: 深度预热中 cc.game.run() 已执行但登录场景未就绪 → 等待登录场景加载完成, 不重复调用
        if (window.__gameRunStarted__ && !window.__loginSceneReady__) {
            console.log('[boot v9.3] ⏳ cc.game.run() 进行中, 等待登录场景就绪...');
            var MAX_WAIT = 10000;
            var waited = 0;
            var check = setInterval(function() {
                waited += 100;
                if (window.__loginSceneReady__) {
                    clearInterval(check);
                    console.log('[boot v9.3] ✅ 登录场景就绪, 显示游戏 (等待了' + waited + 'ms)');
                    window.__loginSceneReady__ = false;
                    // 显示canvas + 隐藏splash
                    var canvas = document.getElementById('GameCanvas');
                    if (canvas) canvas.style.visibility = '';
                    var splash = document.getElementById('splash');
                    if (splash) {
                        splash.style.opacity = '0';
                        setTimeout(function() { splash.style.display = 'none'; }, 500);
                    }
                    window.__gameSceneReady__ = true;
                    try {
                        window.parent.postMessage({ type: 'GAME_SCENE_READY', timestamp: Date.now() }, '*');
                    } catch(e) {}
                } else if (waited >= MAX_WAIT) {
                    clearInterval(check);
                    console.warn('[boot v9.3] ⚠ 等待超时, 强制显示');
                    window.finishDeepBoot();  // 回退重试
                }
            }, 100);
            return;
        }

        // 深度预热完成但 cc.game.run() 未启动 → 执行 cc.game.run()
        if (window.__deepPreloadReady__) {
            console.log('[boot v9.2] 🚀 finishDeepBoot: 执行 cc.game.run() → 加载场景...');
            window.__deepPreloadReady__ = false;
            window.__gameRunStarted__ = true;
            cc.game.run(window.__savedOption__, window.__savedOnStart__);
            return;
        }

        // 预热未完成 → 回退到完整 boot()
        console.warn('[boot v2.0] ⚠ finishDeepBoot: 预热未完成, 回退到完整 boot()');
        window.boot();
    };

  // ========== v2.0: preBoot() — 深度预热 (manifest+bundle全部提前加载) ==========
  window.preBoot = async function () {
    var settings = window._CCSettings;
    if (!settings) {
      console.error('[boot v2.0] ❌ _CCSettings 未定义!');
      return;
    }

    console.log('[boot v2.0] 🔥 深度预热开始: 拉取manifest + 加载bundle...');

    // 1) Manifest
    await fetchRemoteBundleVers(settings);

    // 2) 锁定版本
    lockCodeVersion(settings);

    // 3) Launcher fallback
    //    ★ v10.5: launcher 版本由 vers.js 静态清单 + manifest 动态提供 (debcc/f71b7),
    //    main 也已更新 (f71b7), 兜底 'dd530' 基本不会触发 (仅当两者皆缺失)
    if (!settings.bundleVers.launcher || settings.bundleVers.launcher === '') {
      settings.bundleVers.launcher = settings.bundleVers.main || 'dd530';
      console.log('[boot v2.0] ✅ 已补充 launcher 版本:', settings.bundleVers.launcher);
    }

    // 4) CDN 资源加载器
    try {
      if (typeof window.installRemoteAssetLoader === 'function') {
        window.installRemoteAssetLoader();
        console.log('[boot v2.0] ✅ CDN 资源加载器已安装');
      }
    } catch(e) {
      console.warn('[boot v2.0] CDN 资源加载器安装失败:', e.message);
    }

    // 5) 执行脚本队列（hook就位）
    try {
      if (typeof window.executeScriptQueue === 'function') {
        console.log('[boot v2.0] 🔧 引擎初始化前执行脚本队列...');
        window.executeScriptQueue();
      }
    } catch(e) {
      console.warn('[boot v2.0] 脚本预执行失败:', e.message);
    }

    // 6) 加载bundle + 暂停在 cc.game.run() 之前
    doStartGame(settings, true);
  };

  // ========== 最终 boot() — 完整启动（正常模式/preload=1回退） ==========
  window.boot = async function () {
    var settings = window._CCSettings;
    if (!settings) {
      console.error('[boot v2.0] ❌ _CCSettings 未定义!');
      return;
    }

    // 1) Manifest
    await fetchRemoteBundleVers(settings);

    // 2) Lock version
    lockCodeVersion(settings);

    // 3) Launcher fallback
    //    ★ v10.5: 同 preBoot, launcher 版本由 vers.js + manifest 提供, 'dd530' 仅最后兜底
    if (!settings.bundleVers.launcher || settings.bundleVers.launcher === '') {
      settings.bundleVers.launcher = settings.bundleVers.main || 'dd530';
      console.log('[boot v2.0] ✅ 已补充 launcher 版本:', settings.bundleVers.launcher);
    }

    // 4) CDN loader
    try {
      if (typeof window.installRemoteAssetLoader === 'function') {
        window.installRemoteAssetLoader();
        console.log('[boot v2.0] ✅ CDN 资源加载器已安装');
      }
    } catch(e) {
      console.warn('[boot v2.0] CDN 资源加载器安装失败:', e.message);
    }

    // 5) Script queue
    try {
      if (typeof window.executeScriptQueue === 'function') {
        console.log('[boot v2.0] 🔧 引擎初始化前执行脚本队列...');
        window.executeScriptQueue();
      }
    } catch(e) {
      console.warn('[boot v2.0] 脚本预执行失败:', e.message);
    }

    // 6) 完整启动（正常模式, 不暂停）
    doStartGame(settings, false);
  };

    console.log('[boot v2.0] ✅ 启动逻辑就绪 (深度预热支持)');

    // ★ v5.12: 移除冗余的 START_GAME / CLEAR_SCRIPT_QUEUE 监听器
    //   这些状态由 patch.js 统一管理，boot.js 的重复处理会导致
    //   __totalScriptsExpected__ 被错误覆盖（不包含 deferred queue 计数）
})();
