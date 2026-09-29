// ==UserScript==
// @name         肝王之王图鉴升星助手（游戏内）
// @namespace    http://tampermonkey.net/
// @version      1.3.0
// @description  肝王之王图鉴升星助手：英雄升星、批量图鉴升星（英雄按阵营 + 鱼灵/皮肤 club=0）、一键领取图鉴奖励、橱窗咸将激活、英雄四圣升级。游戏内悬浮星星图标（可拖动），界面自适应缩放，窗口变化自动跟随
// @author       肝王之王
// @copyright    版权为肝王之王所有。未经允许不可盈利
// @match        *://*/*
// @grant        unsafeWindow
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';

    // 防重复注入
    var W = (typeof unsafeWindow !== 'undefined' && unsafeWindow) ? unsafeWindow : window;
    if (W.__bookStarHelperLoaded) {
        console.log('[图鉴助手] 检测到已加载，跳过重复注入');
        return;
    }
    W.__bookStarHelperLoaded = true;

    // ==================== 配置 ====================
    const config = {
        ui: {
            zIndex: 2147483646,
            baseWidth: 290,
            designBase: 360,
            minScale: 0.55,
            maxScale: 1.6,
        },
        position: {
            toggleBtn: { top: 100, right: 15 },
            panel: { top: 150, right: 15 },
        },
        storageKeys: {
            scale: 'bookHelper.uiScale',
            pos: 'bookHelper.togglePos',
            delay: 'bookHelper.delay',
        },
    };

    // ==================== 常量（对齐项目 tasksItem.js / constants.js）====================
    const MAX_HERO_STAR = 30;
    const STAR_COST = [
        8, 8, 8, 8, 8,
        40, 40, 40, 40, 40,
        80, 80, 80, 80, 80,
        200, 200, 200, 200, 200,
        400, 400, 400, 400, 400, 400, 400, 400, 400, 400,
    ];

    const BOOK_CLUBS = [
        { label: '魏国', value: 1 },
        { label: '蜀国', value: 2 },
        { label: '吴国', value: 3 },
        { label: '群雄', value: 4 },
    ];

    // book_batchupgrade 升星类型（抓包：鱼灵 {club:0,isArtifact:true,isSkin:false}，皮肤 {club:0,isArtifact:false,isSkin:true}）
    // 英雄沿用按阵营 club=1~4 请求；鱼灵 / 皮肤按抓包使用 club=0（不区分阵营）
    const BOOK_BATCH_TYPES = [
        { label: '英雄图鉴', value: 'hero', isArtifact: false, isSkin: false, byClub: true, color: '#4338ca' },
        { label: '鱼灵图鉴', value: 'fish', isArtifact: true, isSkin: false, byClub: false, color: '#0e7490' },
        { label: '皮肤图鉴', value: 'skin', isArtifact: false, isSkin: true, byClub: false, color: '#b45309' },
    ];
    const BOOK_BATCH_MAX_ATTEMPTS = 50;   // 每阵营最多 50 次
    const BOOK_CLAIM_MAX_TIMES = 10;      // 领奖最多 10 次
    const BOOK_HERO_MAX_UPGRADE = 10;     // book_upgrade 每英雄最多 10 次
    const FISH_TARGET_STAR = 5;           // 鱼灵目标 5 星

    // 四圣可选英雄（与项目 heroOptions 一致）
    const FOUR_SAINTS_HEROES = [
        101, 103, 104, 105, 106, 107, 109, 111, 112, 113, 114, 116, 117, 118, 120, 121, 122,
    ];
    const MAX_QUENCH = 200;      // 蓝玉单次循环上限
    const MAX_RED_JADE = 50;     // 后续红玉轮次上限

    // 武将字典（游戏配置读不到时的兜底）
    const HERO_NAMES = [
        [101, '司马懿'], [102, '郭嘉'], [103, '关羽'], [104, '诸葛亮'], [105, '周瑜'], [106, '太史慈'],
        [107, '吕布'], [108, '华佗'], [109, '甄姬'], [110, '黄月英'], [111, '孙策'], [112, '贾诩'],
        [113, '曹仁'], [114, '姜维'], [115, '孙坚'], [116, '公孙瓒'], [117, '典韦'], [118, '赵云'],
        [119, '大乔'], [120, '张角'], [121, '鲁肃'], [122, '张辽'],
        [201, '徐晃'], [202, '荀彧'], [203, '典韦'], [204, '张飞'], [205, '赵云'], [206, '庞统'],
        [207, '鲁肃'], [208, '陆逊'], [209, '甘宁'], [210, '貂蝉'], [211, '董卓'], [212, '张角'],
        [213, '张辽'], [214, '夏侯惇'], [215, '许褚'], [216, '夏侯渊'], [217, '魏延'], [218, '黄忠'],
        [219, '马超'], [220, '马岱'], [221, '吕蒙'], [222, '黄盖'], [223, '蔡文姬'], [224, '小乔'],
        [225, '袁绍'], [226, '华雄'], [227, '颜良'], [228, '文丑'],
        [301, '周泰'], [302, '许攸'], [303, '于禁'], [304, '张星彩'], [305, '关银屏'], [306, '关平'],
        [307, '程普'], [308, '张昭'], [309, '陆绩'], [310, '吕玲绮'], [311, '潘凤'], [312, '邢道荣'],
        [313, '祝融夫人'], [314, '孟获'],
    ];
    const HERO_DICT = {};
    HERO_NAMES.forEach(p => { HERO_DICT[p[0]] = p[1]; });
    const ALL_HERO_IDS = HERO_NAMES.map(p => p[0]);

    // 鱼灵字典与品质分组（与项目 FishMap 一致）
    const FISH_NAMES = {
        1101: '黄金锦鲤', 1102: '利刃', 1103: '惊涛', 1104: '骇浪', 1105: '星驰',
        1106: '公同心', 1107: '母同心', 1108: '公协力', 1109: '母协力', 1110: '月光',
        1111: '公铁血', 1112: '母铁血', 1113: '公丹心', 1114: '母丹心', 1115: '巨灵',
        1116: '公剑胆', 1117: '母剑胆', 1118: '璇玑', 1119: '公琴心', 1120: '母琴心', 1121: '回响',
        1201: '龙鱼·幽影', 1202: '龙鱼·青龙', 1203: '龙鱼·火镰', 1204: '龙鱼·无双', 1205: '龙鱼·永霜',
        1206: '龙鱼·八卦', 1207: '龙鱼·紫电', 1208: '龙鱼·青囊', 1209: '龙鱼·洛神', 1210: '龙鱼·机神',
        1211: '龙鱼·霸王', 1212: '龙鱼·蚀骨', 1213: '龙鱼·坚盾', 1214: '龙鱼·麒麟', 1215: '龙鱼·古锭',
        1216: '龙鱼·义从', 1217: '龙鱼·恶来', 1218: '龙鱼·龙胆', 1219: '龙鱼·国色', 1220: '龙鱼·天公',
        1301: '月尾', 1302: '焰神', 1303: '红蝶', 1304: '赤羽', 1305: '千年笛',
        1401: '四带胡椒', 1402: '鬼狮子鱼', 1403: '黑斑雀鲷', 1404: '诅咒花椒', 1405: '九斑刺豚',
        1406: '魔鬼刺镰', 1407: '黄背刺鲷', 1408: '黑鳍刺鲷', 1409: '长棘刺鲷', 1410: '粒突箱鲀',
        1411: '大跳跳鱼', 1412: '蓝心胖头',
        1501: '钱胡椒', 1502: '狮子鱼', 1503: '塔雀鲷', 1504: '紫斑鳅', 1505: '密刺豚', 1506: '长鳍镰',
        1601: '胖头鱼', 1602: '青刺鲷', 1603: '跳跳鱼', 1604: '箱豚鱼',
    };
    const FISH_TYPES = [
        { id: 'gold', name: '金鱼', color: '#eab308', ids: [1101, 1102, 1103, 1104, 1105, 1106, 1107, 1108, 1109, 1110, 1111, 1112, 1113, 1114, 1115, 1116, 1117, 1118, 1119, 1120, 1121] },
        { id: 'dragon', name: '龙鱼', color: '#ec4899', ids: [1201, 1202, 1203, 1204, 1205, 1206, 1207, 1208, 1209, 1210, 1211, 1212, 1213, 1214, 1215, 1216, 1217, 1218, 1219, 1220] },
        { id: 'red', name: '红鱼', color: '#ef4444', ids: [1301, 1302, 1303, 1304, 1305] },
        { id: 'orange', name: '橙鱼', color: '#f97316', ids: [1401, 1402, 1403, 1404, 1405, 1406, 1407, 1408, 1409, 1410, 1411, 1412] },
        { id: 'purple', name: '紫鱼', color: '#8b5cf6', ids: [1501, 1502, 1503, 1504, 1505, 1506] },
        { id: 'blue', name: '蓝鱼', color: '#3b82f6', ids: [1601, 1602, 1603, 1604] },
    ];
    const ALL_FISH_IDS = FISH_TYPES.reduce((acc, t) => acc.concat(t.ids), []);

    function getFishName(id) {
        const n = Number(id);
        if (FISH_NAMES[n]) return FISH_NAMES[n];
        try {
            const dataIndex = safeRequire('data-index');
            const cfg = dataIndex && (dataIndex.Config_artifact_artifact || dataIndex.Config_hero_artifact);
            if (cfg && typeof cfg.get === 'function') {
                const row = cfg.get(n);
                if (row && row.name) return row.name;
            }
        } catch (e) { }
        return '鱼灵' + n;
    }

    function getHeroName(id) {
        const n = Number(id);
        if (HERO_DICT[n]) return HERO_DICT[n];
        try {
            const dataIndex = safeRequire('data-index');
            const cfg = dataIndex && dataIndex.Config_hero_hero;
            if (cfg && typeof cfg.get === 'function') {
                const row = cfg.get(n);
                if (row && row.name) return row.name;
            }
        } catch (e) { }
        return '武将' + n;
    }

    // ==================== 运行环境探测 ====================
    let _gameWin = null;

    function candidateWindows() {
        const list = [];
        const add = (w) => { if (w && list.indexOf(w) === -1) list.push(w); };
        add(W);
        try { add(window); } catch (e) { }
        try { add(window.top); } catch (e) { }
        try { add(window.parent); } catch (e) { }
        try {
            const frames = document.getElementsByTagName('iframe');
            for (let i = 0; i < frames.length; i++) {
                try { add(frames[i].contentWindow); } catch (e) { }
            }
        } catch (e) { }
        return list;
    }

    function getGameWindow(force) {
        if (_gameWin && !force) return _gameWin;
        const wins = candidateWindows();
        for (const w of wins) {
            try { if (typeof w.__require === 'function') { _gameWin = w; return w; } } catch (e) { }
        }
        for (const w of wins) {
            try { if (w.ws && (typeof w.ws.sendAsync === 'function' || typeof w.ws.send === 'function')) { _gameWin = w; return w; } } catch (e) { }
        }
        return W;
    }

    function safeRequire(name) {
        const w = getGameWindow();
        try {
            if (w && typeof w.__require === 'function') return w.__require(name);
        } catch (e) { }
        try {
            if (typeof window.__require === 'function') return window.__require(name);
        } catch (e) { }
        return null;
    }

    let _cachedWs = null;
    function findGameWebSocket(force) {
        if (_cachedWs && !force) return _cachedWs;
        const found = scanGameWebSocket();
        if (found) _cachedWs = found;
        return found;
    }

    function scanGameWebSocket() {
        const w = getGameWindow(true);
        const direct = [
            w && w.ws, w && w.h5websocket && w.h5websocket.ws, w && w.h5websocket,
            w && w.gameWs, w && w.WebSocketClient, w && w._ws,
            w && w.gameSocket, w && w.wsClient, w && w.socket, W && W.ws,
        ];
        for (const ws of direct) {
            if (ws && (typeof ws.sendAsync === 'function' || typeof ws.send === 'function')) return ws;
        }
        for (const target of [w, W]) {
            if (!target) continue;
            try {
                const keys = Object.keys(target);
                for (let i = 0; i < keys.length && i < 400; i++) {
                    let val = null;
                    try { val = target[keys[i]]; } catch (e) { continue; }
                    if (!val || typeof val !== 'object') continue;
                    if (typeof val.sendAsync === 'function') return val;
                }
            } catch (e) { }
        }
        return null;
    }

    // 游戏服务（比裸协议更稳）
    const SERVICE_MAP = {
        hero_heroupgradestar: [['HeroService', 'heroUpgradeStar'], ['HeroService', 'heroUpStar'], ['HeroService', 'upgradeStar']],
        book_upgrade: [['BookService', 'bookUpgrade'], ['BookService', 'upgrade'], ['BookService', 'bookUpLevel']],
        book_batchupgrade: [['BookService', 'batchUpgrade'], ['BookService', 'bookBatchUpgrade'], ['BookService', 'batchUpgradeBook']],
        book_claimpointreward: [['BookService', 'claimPointReward'], ['BookService', 'claimReward']],
        artifact_upgradestar: [['ArtifactService', 'upgradeStar'], ['ArtifactService', 'artifactUpgradeStar'], ['ArtifactService', 'upStar']],
        book_upgradeartifact: [['BookService', 'upgradeArtifact'], ['BookService', 'bookUpgradeArtifact'], ['BookService', 'upgradeartifact']],
        collection_getinfo: [['CollectionService', 'getInfo'], ['CollectionService', 'getCollectionInfo']],
        collection_activate: [['CollectionService', 'activate'], ['CollectionService', 'activateItem']],
        collection_claimtotal: [['CollectionService', 'claimTotal'], ['CollectionService', 'claimTotalReward']],
    };

    function tryServiceCommand(cmd, params) {
        const candidates = SERVICE_MAP[cmd];
        if (!candidates) return null;
        let dataIndex = null;
        try { dataIndex = safeRequire('data-index'); } catch (e) { }
        if (!dataIndex) return null;
        for (const [modName, fnName] of candidates) {
            try {
                const mod = dataIndex[modName];
                if (mod && typeof mod[fnName] === 'function') {
                    return Promise.resolve(mod[fnName](params || {}));
                }
            } catch (e) { }
        }
        return null;
    }

    function pick(obj, keys) {
        if (!obj) return undefined;
        for (const k of keys) {
            if (obj[k] !== undefined && obj[k] !== null) return obj[k];
        }
        return undefined;
    }

    /**
     * 从游戏响应对象里提取真正的业务数据。
     * 游戏响应对象（无论 service 还是 ws.sendAsync 返回）都是 { code, rawData, body, error, getData() }，
     * 其中 code/rawData/body 是 enumerable:false 的 getter，真正的数据在 rawData（BON 解码后的对象，
     * collection_getinfo 的 rawData 顶层含 collection 字段）。
     */
    function extractResponseData(response) {
        if (!response || typeof response !== 'object') return response;
        // 1. rawData getter（解码后的数据，最可靠）
        try {
            const raw = response.rawData;
            if (raw !== undefined && raw !== null) return raw;
        } catch (e) { }
        // 2. 内部字段 _rawData
        const internal = pick(response, ['_rawData']);
        if (internal !== undefined && internal !== null) return internal;
        // 3. getData()（需要 respType，无类型时可能返回 undefined 或抛错）
        try {
            if (typeof response.getData === 'function') {
                const d = response.getData();
                if (d !== undefined && d !== null) return d;
            }
        } catch (e) { }
        // 4. body
        const body = pick(response, ['body']);
        if (body !== undefined && body !== null) return body;
        return response;
    }

    /** 附加响应顶层错误码，供 extractCode 读取（rawData 内通常不含 code） */
    function attachCode(data, response) {
        const code = extractCode(response);
        if (data && typeof data === 'object' && code !== undefined) {
            try { data._code = code; } catch (e) { }
        }
        return data;
    }

    function getFromContainer(container, key) {
        if (!container) return null;
        try {
            if (typeof container.get === 'function' && !Array.isArray(container)) {
                const v = container.get(key);
                if (v !== undefined && v !== null) return v;
            }
        } catch (e) { }
        try { return container[key]; } catch (e) { return null; }
    }

    function containerKeys(container) {
        if (!container) return [];
        try {
            if (typeof container.keys === 'function' && !Array.isArray(container)) return Array.from(container.keys());
            return Object.keys(container);
        } catch (e) {
            try { return Object.keys(container || {}); } catch (e2) { return []; }
        }
    }

    /** 从 collection_getinfo 响应里定位 heroSeries（递归兼容 collection/data/info 等任意嵌套层级） */
    function findHeroSeries(res) {
        const seen = new Set();
        const walk = (obj, depth) => {
            if (!obj || typeof obj !== 'object' || depth > 6) return null;
            if (seen.has(obj)) return null;
            seen.add(obj);
            // 当前层直接有 heroSeries
            const hs = getFromContainer(obj, 'heroSeries');
            if (hs && containerKeys(hs).length > 0) return hs;
            // 优先沿已知数据字段下钻
            const children = ['collection', 'data', 'collectionInfo', 'info', 'role', 'result', 'col'];
            for (const k of children) {
                const sub = getFromContainer(obj, k);
                const r = walk(sub, depth + 1);
                if (r) return r;
            }
            // 兜底：遍历其余字段（最多 20 个，避免过大）
            const keys = containerKeys(obj);
            for (let i = 0; i < keys.length && i < 20; i++) {
                const k = keys[i];
                if (children.indexOf(k) !== -1) continue;
                let sub = null;
                try { sub = getFromContainer(obj, k); } catch (e) { continue; }
                if (!sub || typeof sub !== 'object') continue;
                const r = walk(sub, depth + 1);
                if (r) return r;
            }
            return null;
        };
        return walk(res, 0);
    }

    /**
     * 提取错误码。0 / 无错误码 = 成功。
     * 优先读 attachCode 附加的 _code（来自响应对象顶层 code getter），
     * 其次读数据自带 code 字段；避免把业务数据的 result/ret 字段误判为错误码。
     */
    function extractCode(res) {
        if (!res || typeof res !== 'object') return undefined;
        // 明确附加的错误码优先（attachCode 写入）
        if (res._code !== undefined && res._code !== null) {
            const n = Number(res._code);
            return isNaN(n) ? undefined : n;
        }
        // 其次读数据自带的错误码字段
        const raw = pick(res, ['code', 'errCode', 'errorCode', 'retCode']);
        if (raw !== undefined && raw !== null) {
            const n = Number(raw);
            return isNaN(n) ? undefined : n;
        }
        return undefined;
    }

    // ==================== 提示 / 日志 ====================
    const _toastGuard = { msg: '', at: 0 };
    function toastThrottled(message, type = 'error') {
        const now = Date.now();
        if (_toastGuard.msg === message && now - _toastGuard.at < 3000) return;
        _toastGuard.msg = message;
        _toastGuard.at = now;
        try { showToast(message, type); } catch (e) { }
    }

    const sendGameCommand = async (cmd, params = {}) => {
        // 优先走游戏 service（更稳），失败或不可用时回退到 ws.sendAsync
        const byService = tryServiceCommand(cmd, params);
        if (byService) {
            try {
                const res = await byService;
                return attachCode(extractResponseData(res), res);
            } catch (e) {
                console.warn('[图鉴助手] service 命令失败，回退 ws:', cmd, e);
            }
        }
        let ws = findGameWebSocket();
        if (!ws) ws = findGameWebSocket(true);
        if (!ws) {
            toastThrottled('未找到游戏连接，请确认脚本运行在游戏页面', 'error');
            throw new Error('游戏WebSocket未连接');
        }
        const requestData = { ack: 0, cmd: cmd, params: params, seq: Date.now(), time: Date.now() };
        try {
            if (typeof ws.sendAsync === 'function') {
                const response = await ws.sendAsync(requestData);
                return attachCode(extractResponseData(response), response);
            }
            if (typeof ws.send === 'function') {
                console.warn('[图鉴助手] 当前连接无法读取响应，已中止命令:', cmd);
                toastThrottled('当前连接不支持读取响应，无法执行操作', 'error');
                throw new Error('连接不支持等待响应');
            }
        } catch (error) {
            console.error('[图鉴助手] 发送命令失败:', error);
            throw error;
        }
        throw new Error('WebSocket不支持发送消息');
    };

    function showTip(text, type = 'info') {
        try {
            document.querySelectorAll('.book-tip').forEach(t => t.remove());
            const tip = document.createElement('div');
            tip.className = 'book-tip';
            tip.textContent = text;
            let bg = '#F0A020';
            if (type === 'success') bg = '#10b981';
            if (type === 'error') bg = '#ef4444';
            if (type === 'warning') bg = '#f59e0b';
            tip.style.cssText = `
                position: fixed; bottom: 30px; left: 50%; transform: translateX(-50%);
                background: ${bg}; color: white; padding: 8px 16px; border-radius: 12px;
                font-size: 12px; z-index: 2147483647; box-shadow: 0 4px 12px rgba(0,0,0,0.15);
                max-width: 86vw; text-align: center; opacity: 0; transition: opacity 0.3s ease;
                font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
            `;
            document.body.appendChild(tip);
            requestAnimationFrame(() => { tip.style.opacity = '1'; });
            setTimeout(() => { tip.style.opacity = '0'; setTimeout(() => tip.remove(), 300); }, 2500);
        } catch (e) { }
        try {
            const g = getGameWindow();
            if (g && typeof g.__require === 'function') {
                const TipsManager = g.__require('TipsManager');
                if (TipsManager && TipsManager.SHOW_TIP) TipsManager.SHOW_TIP(text);
            }
        } catch (e) { }
    }

    const showToast = (() => {
        let toastElement = null;
        return (message, type = 'info', duration = 2000) => {
            try {
                if (!toastElement) {
                    toastElement = document.createElement('div');
                    toastElement.style.cssText = `
                        position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%) scale(0.9);
                        padding: 10px 20px; border-radius: 12px; font-size: 13px; font-weight: 500;
                        color: white; z-index: 2147483647; pointer-events: none; opacity: 0;
                        transition: all 0.3s ease; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
                    `;
                    document.body.appendChild(toastElement);
                }
                const colors = { success: '#10B981', error: '#EF4444', warning: '#F59E0B', info: '#5b83b8' };
                toastElement.style.background = colors[type] || colors.info;
                toastElement.textContent = message;
                toastElement.style.opacity = '1';
                toastElement.style.transform = 'translate(-50%, -50%) scale(1)';
                clearTimeout(toastElement._timer);
                toastElement._timer = setTimeout(() => {
                    toastElement.style.opacity = '0';
                    toastElement.style.transform = 'translate(-50%, -50%) scale(0.9)';
                }, duration);
            } catch (e) { }
        };
    })();

    // 日志缓冲：面板未构建时先存起来
    const _logBuffer = [];
    let logContainer = null;
    function logMessage(message, type = 'info') {
        const entry = { time: new Date().toLocaleTimeString('zh-CN', { hour12: false }), message, type };
        if (!logContainer) {
            _logBuffer.push(entry);
            if (_logBuffer.length > 200) _logBuffer.shift();
            return;
        }
        appendLog(entry);
    }
    function appendLog(entry) {
        try {
            const line = document.createElement('div');
            line.style.cssText = 'margin-bottom:2px;line-height:1.4;word-break:break-all;';
            const colors = { success: '#4ADE80', error: '#F87171', warning: '#FBBF24', info: '#A9B6D4' };
            const t = document.createElement('span');
            t.textContent = `[${entry.time}] `;
            t.style.color = '#6B7A9C';
            const m = document.createElement('span');
            m.textContent = entry.message;
            m.style.color = colors[entry.type] || colors.info;
            line.appendChild(t);
            line.appendChild(m);
            logContainer.appendChild(line);
            while (logContainer.childNodes.length > 200) logContainer.removeChild(logContainer.firstChild);
            logContainer.scrollTop = logContainer.scrollHeight;
        } catch (e) { }
    }
    function flushLogBuffer() {
        if (!logContainer) return;
        while (_logBuffer.length) appendLog(_logBuffer.shift());
    }

    // ==================== 自适应缩放 ====================
    function ensureViewportMeta() {
        try {
            const content = 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover';
            let meta = document.querySelector('meta[name="viewport"]');
            if (!meta) {
                meta = document.createElement('meta');
                meta.setAttribute('name', 'viewport');
                document.head.appendChild(meta);
            }
            if (!/width\s*=\s*device-width/.test(meta.getAttribute('content') || '')) {
                meta.setAttribute('content', content);
            }
        } catch (e) { }
    }

    let userScaleOverride = null;

    function computeScale() {
        if (userScaleOverride === null) {
            try {
                const saved = parseFloat(localStorage.getItem(config.storageKeys.scale));
                if (!isNaN(saved) && saved > 0) userScaleOverride = saved;
            } catch (e) { }
        }
        const userScale = userScaleOverride || 1;
        const vw = Math.min(window.innerWidth || 360, window.screen && window.screen.width ? window.screen.width : window.innerWidth || 360);
        const vh = Math.min(window.innerHeight || 640, window.screen && window.screen.height ? window.screen.height : window.innerHeight || 640);
        let auto = 1;
        if (vw < 768) {
            auto = Math.min(vw / config.ui.designBase, vh / 640);
        }
        const scale = Math.max(config.ui.minScale, Math.min(config.ui.maxScale, auto * userScale));
        return Math.round(scale * 100) / 100;
    }

    let uiScale = 1;

    function applyResponsive() {
        uiScale = computeScale();
        const vh = window.innerHeight || 640;
        if (mainPanel) {
            mainPanel.style.transform = `scale(${uiScale})`;
            mainPanel.style.transformOrigin = 'top right';
            mainPanel.style.maxHeight = Math.floor((vh * 0.82) / uiScale) + 'px';
            const maxTop = Math.max(8, vh - 60);
            mainPanel.style.top = Math.min(config.position.panel.top, maxTop) + 'px';
            mainPanel.style.right = (window.innerWidth <= 480 ? 8 : config.position.panel.right) + 'px';
        }
        if (toggleBtn) {
            toggleBtn.style.transform = `scale(${uiScale})`;
            toggleBtn.style.transformOrigin = toggleBtnMoved ? 'top left' : 'top right';
        }
    }

    function setUserScale(next) {
        const clamped = Math.max(config.ui.minScale, Math.min(config.ui.maxScale, Math.round(next * 100) / 100));
        userScaleOverride = clamped;
        try { localStorage.setItem(config.storageKeys.scale, String(clamped)); } catch (e) { }
        applyResponsive();
        showTip(`界面缩放: ${Math.round(clamped * 100)}%`, 'info');
    }

    // ==================== UI 组件 ====================
    const SVG_NS = 'http://www.w3.org/2000/svg';
    function svgEl(tag, attrs) {
        const el = document.createElementNS(SVG_NS, tag);
        Object.keys(attrs || {}).forEach(k => el.setAttribute(k, String(attrs[k])));
        return el;
    }

    function createStarIcon(size) {
        const svg = svgEl('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none' });
        svg.style.display = 'block';
        svg.style.pointerEvents = 'none';
        const defs = svgEl('defs', {});
        const grad = svgEl('linearGradient', { id: 'bkStarGrad', x1: '5', y1: '3', x2: '19', y2: '21', gradientUnits: 'userSpaceOnUse' });
        [['0', '#FFF6D0'], ['0.45', '#FFC94D'], ['1', '#F08A16']].forEach(pair => {
            grad.appendChild(svgEl('stop', { offset: pair[0], 'stop-color': pair[1] }));
        });
        defs.appendChild(grad);
        svg.appendChild(defs);
        svg.appendChild(svgEl('path', {
            d: 'M12 2.9l2.82 5.96 6.48.71-4.8 4.4 1.3 6.37L12 17.14l-5.8 3.2 1.3-6.37-4.8-4.4 6.48-.71z',
            fill: 'url(#bkStarGrad)', stroke: '#ffffff', 'stroke-width': '1.25', 'stroke-linejoin': 'round',
        }));
        return svg;
    }

    function createCloseIcon(size) {
        const svg = svgEl('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.6', 'stroke-linecap': 'round' });
        svg.style.display = 'block';
        svg.style.pointerEvents = 'none';
        svg.appendChild(svgEl('path', { d: 'M6 6 L18 18' }));
        svg.appendChild(svgEl('path', { d: 'M18 6 L6 18' }));
        return svg;
    }

    function containsNode(ancestor, node) {
        if (!ancestor || !node) return false;
        return ancestor === node || ancestor.contains(node);
    }

    const _robustClickLast = new Map();
    function tryStopEvent(e) {
        if (!e) return;
        try { if (e.cancelable) e.preventDefault(); } catch (err) { }
        try { if (e.stopPropagation) e.stopPropagation(); } catch (err) { }
    }

    /** 强兜底点击：元素自身事件 + document capture 兜底，全局 500ms 去重 */
    function bindRobustClick(el, handler, name = 'btn') {
        const key = name + '|' + (el && el.id ? el.id : Math.random().toString(36).slice(2));
        const debounced = (e) => {
            const now = Date.now();
            if (now - (_robustClickLast.get(key) || 0) < 500) {
                tryStopEvent(e);
                return;
            }
            _robustClickLast.set(key, now);
            tryStopEvent(e);
            try { handler(); } catch (err) { console.warn(`[图鉴助手] ${name} 处理异常:`, err); }
        };
        el.addEventListener('click', debounced);
        if (window.PointerEvent) {
            el.addEventListener('pointerup', debounced);
        } else {
            el.addEventListener('touchend', debounced);
            el.addEventListener('mouseup', debounced);
        }
        const captureTypes = window.PointerEvent ? ['pointerup'] : ['touchend', 'mouseup', 'click'];
        captureTypes.forEach(type => {
            document.addEventListener(type, (e) => {
                if (containsNode(el, e && e.target)) debounced(e);
            }, true);
        });
    }

    /** variant: primary=金色主按钮, danger=红色危险按钮, 其他=幽灵按钮 */
    function createButton(text, onClick, isPrimary = false, variant = '') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = text;
        const cls = variant === 'danger' ? 'danger' : (isPrimary ? 'primary' : 'ghost');
        btn.className = 'bkh-btn bkh-btn-' + cls;
        bindRobustClick(btn, () => onClick(), text);
        return btn;
    }

    function createCollapsibleSection(title, contentBuilder, defaultExpanded = false) {
        const section = document.createElement('div');
        section.className = 'bkh-sec';
        const header = document.createElement('div');
        header.className = 'bkh-sec-head';
        const titleSpan = document.createElement('span');
        titleSpan.textContent = title;
        titleSpan.className = 'bkh-sec-title';
        header.appendChild(titleSpan);
        const arrow = document.createElement('span');
        arrow.textContent = '▾';
        arrow.className = 'bkh-arrow';
        header.appendChild(arrow);
        const body = document.createElement('div');
        body.className = 'bkh-sec-body';
        body.style.display = defaultExpanded ? 'block' : 'none';
        try {
            contentBuilder(body);
        } catch (e) {
            console.error('[图鉴助手] 分区「' + title + '」内容构建失败:', e);
            const errTip = document.createElement('div');
            errTip.className = 'bkh-desc';
            errTip.style.color = '#F87171';
            errTip.textContent = '该分区加载失败: ' + (e && e.message ? e.message : e);
            body.appendChild(errTip);
        }
        let isCollapsed = !defaultExpanded;
        if (defaultExpanded) arrow.style.transform = 'rotate(180deg)';
        const toggleSection = (expand) => {
            isCollapsed = !expand;
            body.style.display = isCollapsed ? 'none' : 'block';
            arrow.style.transform = isCollapsed ? 'rotate(0deg)' : 'rotate(180deg)';
            applyResponsive();
        };
        bindRobustClick(header, () => toggleSection(isCollapsed), 'section-' + title);
        section.appendChild(header);
        section.appendChild(body);
        return section;
    }

    /** 统一主题样式（深色玻璃 + 金色点缀），只注入一次 */
    function ensureStyleSheet() {
        if (document.getElementById('bkhStyleSheet')) return;
        const style = document.createElement('style');
        style.id = 'bkhStyleSheet';
        style.textContent = `
#bookStarHelperPanel {
    padding: 10px !important;
    border-radius: 18px !important;
    border: 1px solid rgba(255,209,102,0.30) !important;
    background: linear-gradient(165deg, rgba(27,33,60,0.97), rgba(12,16,30,0.97)) !important;
    box-shadow: 0 18px 46px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.07) !important;
    color: #E7ECFA;
}
.bkh-head { display:flex; align-items:center; gap:6px; margin-bottom:10px; }
.bkh-title {
    flex:1; min-width:0; margin:0; font-size:13px; font-weight:800; letter-spacing:.3px;
    white-space:nowrap; overflow:hidden; text-overflow:ellipsis; color:#FFC44D;
}
.bkh-iconbtn {
    display:flex; align-items:center; justify-content:center; flex:0 0 auto;
    width:26px; height:26px; border-radius:8px; cursor:pointer; user-select:none;
    font-size:11px; font-weight:700; color:#FFD98A;
    background: rgba(255,255,255,0.08); border:1px solid rgba(255,255,255,0.13);
    transition: background .15s ease, color .15s ease;
}
.bkh-iconbtn:hover { background: rgba(255,196,77,0.22); }
.bkh-iconbtn-close { color:#FCA5A5; }
.bkh-iconbtn-close:hover { background: rgba(239,68,68,0.22); }
.bkh-setrow {
    display:flex; align-items:center; gap:6px; margin-bottom:8px; padding:6px 8px;
    border-radius:10px; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.08);
}
.bkh-label { font-size:11px; color:#9AA8C7; white-space:nowrap; }
.bkh-input, .bkh-select {
    flex:1; min-width:0; padding:5px 7px; border-radius:8px; outline:none;
    border:1px solid rgba(255,255,255,0.14); background:rgba(6,10,22,0.65); color:#E9EEFC; font-size:11px;
}
.bkh-input:focus, .bkh-select:focus { border-color: rgba(255,196,77,0.55); }
.bkh-val { font-size:10px; color:#FFC44D; min-width:44px; text-align:right; }
.bkh-progress { height:6px; border-radius:999px; background:rgba(255,255,255,0.10); overflow:hidden; margin-bottom:4px; }
.bkh-progress > div { height:100%; width:0%; border-radius:999px; background:linear-gradient(90deg,#FFD98A,#F0A020); transition:width .2s ease; }
.bkh-progresstext { font-size:10px; color:#9AA8C7; min-height:13px; margin-bottom:8px; }
.bkh-list { display:flex; flex-direction:column; gap:7px; }
.bkh-sec { border-radius:12px; overflow:hidden; background:rgba(255,255,255,0.045); border:1px solid rgba(255,255,255,0.09); }
.bkh-sec-head {
    display:flex; align-items:center; justify-content:space-between; gap:6px; padding:8px 10px;
    cursor:pointer; user-select:none; background:rgba(255,255,255,0.05);
}
.bkh-sec-title { font-size:12px; font-weight:700; color:#DCE4FA; letter-spacing:.3px; }
.bkh-arrow { font-size:9px; color:#FFC44D; transition:transform .15s ease; }
.bkh-sec-body { padding:8px 10px 10px; }
.bkh-desc { font-size:10px; line-height:1.5; color:#8E9CBC; margin:0 0 8px; }
.bkh-sub { font-size:10px; color:#8E9CBC; margin:2px 0 5px; }
.bkh-chips { display:flex; flex-wrap:wrap; gap:5px; margin-bottom:7px; }
.bkh-chip {
    display:inline-flex; align-items:center; gap:4px; padding:4px 8px; border-radius:999px;
    font-size:10px; cursor:pointer; color:#C7D2EA;
    background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.10);
}
.bkh-chip input { width:13px; height:13px; margin:0; accent-color:#FFC44D; }
.bkh-btns { display:grid; grid-template-columns:repeat(auto-fit,minmax(108px,1fr)); gap:6px; }
.bkh-btn {
    min-height:32px; padding:7px 10px; border-radius:10px; font-size:12px; font-weight:600;
    cursor:pointer; font-family:inherit; pointer-events:auto; touch-action:manipulation;
    transition: transform .15s ease, filter .15s ease;
}
.bkh-btn-primary { border:none; color:#241703; background:linear-gradient(135deg,#FFD98A,#F0A020); box-shadow:0 6px 14px rgba(240,160,32,0.28); }
.bkh-btn-ghost { background:rgba(255,255,255,0.07); border:1px solid rgba(255,255,255,0.16); color:#DCE4FA; }
.bkh-btn-danger { border:none; color:#FFFFFF; background:linear-gradient(135deg,#F87171,#DC2626); box-shadow:0 6px 14px rgba(220,38,38,0.28); }
.bkh-btn:hover { transform:translateY(-1px); filter:brightness(1.06); }
.bkh-btn:active { transform:translateY(0); }
.bkh-log {
    margin-top:8px; max-height:110px; overflow-y:auto; padding:6px 8px; border-radius:10px;
    background:rgba(4,8,18,0.62); border:1px solid rgba(255,255,255,0.09);
    font-family:'SF Mono',Consolas,monospace; line-height:1.5; -webkit-overflow-scrolling:touch;
}
.bkh-foot {
    margin-top:8px; padding-top:6px; border-top:1px solid rgba(255,255,255,0.08);
    text-align:center; font-size:9px; color:#6B7A9C; letter-spacing:.2px; user-select:none;
}
`;
        document.head.appendChild(style);
    }

    // ==================== 数据读取 ====================
    const sleep = (ms) => new Promise(r => setTimeout(r, Math.max(0, Number(ms) || 0)));

    async function fetchRoleSnapshot() {
        const sd = safeRequire('ServerData');
        const fromMemory = sd && (sd.ROLE || sd.role);
        if (fromMemory && (fromMemory.heroes || fromMemory.items || fromMemory.artifactBooks)) {
            return { role: fromMemory, source: '游戏数据' };
        }
        const cmds = ['role_getroleinfo', 'role_getinfo', 'role_roleinfo'];
        for (const cmd of cmds) {
            try {
                const res = await sendGameCommand(cmd, {});
                const role = pick(res, ['role', 'roleInfo']) || (res && res.heroes ? res : null);
                if (role) return { role: role, source: cmd };
            } catch (e) { }
        }
        if (fromMemory) return { role: fromMemory, source: '游戏数据' };
        return { role: null, source: '' };
    }

    /** 鱼灵图鉴已点亮星级：role.artifactBooks[fishId].claimedStar */
    function readFishStarMap(role) {
        const map = {};
        const books = role && (role.artifactBooks || role.artifactBook || role.fishBooks);
        if (!books) return map;
        const keys = containerKeys(books);
        for (const k of keys) {
            const b = getFromContainer(books, k);
            if (!b) continue;
            const id = Number(pick(b, ['artifactId', 'fishId']) || k);
            if (!id || isNaN(id)) continue;
            map[id] = Number(pick(b, ['claimedStar', 'star', 'starLevel']) || 0);
        }
        return map;
    }

    /** 英雄碎片数量（读不到时返回 -1，表示不限制） */
    function getFragmentCount(items, heroId) {
        if (!items) return -1;
        const it = getFromContainer(items, heroId);
        if (it === null || it === undefined) return -1;
        if (typeof it === 'number') return it;
        const n = pick(it, ['num', 'count', 'quantity', 'itemNum']);
        return n === undefined || n === null ? -1 : Number(n) || 0;
    }

    /** 皮肤列表（读游戏配置表，读不到返回空数组） */
    function readSkinList() {
        const out = [];
        try {
            const dataIndex = safeRequire('data-index');
            if (!dataIndex) return out;
            const cfg = dataIndex.Config_hero_skin || dataIndex.Config_skin_skin || dataIndex.Config_skin || dataIndex.Config_collection;
            if (!cfg) return out;
            const keys = containerKeys(cfg);
            for (const k of keys) {
                const row = (typeof cfg.get === 'function' && !Array.isArray(cfg)) ? cfg.get(k) : cfg[k];
                if (!row) continue;
                const id = Number(pick(row, ['id', 'skinId']) || k);
                const heroId = Number(pick(row, ['heroId', 'seriesId']) || 0);
                if (id && heroId) out.push({ id: id, seriesId: heroId });
            }
        } catch (e) { }
        return out;
    }

    // ==================== 任务调度 ====================
    let _taskRunning = false;
    const stopFlag = { value: false };

    function guardBusy() {
        if (_taskRunning) {
            showTip('已有任务在执行，请先停止或等待完成', 'warning');
            return false;
        }
        return true;
    }

    function isFatalError(e) {
        const msg = String((e && e.message) || '');
        return /WebSocket|未连接|连接不支持|timeout/i.test(msg);
    }

    // ==================== 面板状态 ====================
    let _panelBuilt = false;
    let _panelVisible = false;
    let mainPanel = null;
    let toggleBtn = null;
    let toggleBtnMoved = false;
    let hidePanelFn = null;
    let progressFill = null;
    let progressText = null;

    function setRunning(running) {
        _taskRunning = running;
        try {
            const btns = mainPanel ? mainPanel.querySelectorAll('button') : [];
            btns.forEach(b => { if (!b.classList.contains('bkh-stop')) b.disabled = running; });
        } catch (e) { }
    }

    function updateProgress(cur, total, label) {
        if (!progressFill) return;
        progressFill.style.width = Math.min(100, Math.round((cur / Math.max(1, total)) * 100)) + '%';
        if (progressText) progressText.textContent = `${label}: ${cur}/${total}`;
    }

    function resetProgress() {
        if (progressFill) progressFill.style.width = '0%';
        if (progressText) progressText.textContent = '';
    }

    // ==================== 面板构建 ====================
    function buildPanel() {
        if (_panelBuilt) return;
        _panelBuilt = true;
        ensureStyleSheet();

        let savedDelay = 300;
        try { savedDelay = Math.max(0, parseInt(localStorage.getItem(config.storageKeys.delay), 10) || 300); } catch (e) { }

        const panel = document.createElement('div');
        panel.id = 'bookStarHelperPanel';
        panel.style.cssText = `
            position: fixed; top: ${config.position.panel.top}px; right: ${config.position.panel.right}px;
            width: ${config.ui.baseWidth}px; overflow-y: auto; -webkit-overflow-scrolling: touch;
            backdrop-filter: blur(16px) saturate(160%);
            z-index: ${config.ui.zIndex} !important;
            display: none; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
            pointer-events: auto !important;
        `;
        mainPanel = panel;

        // 标题 + 缩放 + 关闭
        const header = document.createElement('div');
        header.className = 'bkh-head';
        const starIcon = createStarIcon(18);
        starIcon.style.flex = '0 0 auto';
        header.appendChild(starIcon);
        const title = document.createElement('h3');
        title.textContent = '肝王之王图鉴升星助手';
        title.className = 'bkh-title';
        header.appendChild(title);

        const zoomWrap = document.createElement('div');
        zoomWrap.style.cssText = 'display:flex;align-items:center;gap:4px;flex:0 0 auto;';
        const btnMinus = document.createElement('span');
        btnMinus.textContent = 'A-';
        btnMinus.className = 'bkh-iconbtn';
        btnMinus.setAttribute('role', 'button');
        const btnPlus = document.createElement('span');
        btnPlus.textContent = 'A+';
        btnPlus.className = 'bkh-iconbtn';
        btnPlus.setAttribute('role', 'button');
        [btnMinus, btnPlus].forEach(el => zoomWrap.appendChild(el));
        bindRobustClick(btnMinus, () => setUserScale((userScaleOverride || 1) - 0.1), 'zoomOut');
        bindRobustClick(btnPlus, () => setUserScale((userScaleOverride || 1) + 0.1), 'zoomIn');
        header.appendChild(zoomWrap);

        const closeBtn = document.createElement('div');
        closeBtn.title = '关闭面板（Esc 也可关闭）';
        closeBtn.setAttribute('aria-label', '关闭');
        closeBtn.className = 'bkh-iconbtn bkh-iconbtn-close';
        closeBtn.appendChild(createCloseIcon(13));

        const hidePanel = () => {
            panel.style.display = 'none';
            _panelVisible = false;
            try { showToast('已关闭面板，点击悬浮按钮可重新打开', 'info'); } catch (e) { }
        };
        hidePanelFn = hidePanel;
        bindRobustClick(closeBtn, hidePanel, 'closeBtn');
        header.appendChild(closeBtn);
        panel.appendChild(header);
        panel.style.pointerEvents = 'auto';

        // 延迟设置
        const delayRow = document.createElement('div');
        delayRow.className = 'bkh-setrow';
        const delayLabel = document.createElement('span');
        delayLabel.textContent = '请求延迟';
        delayLabel.className = 'bkh-label';
        const delayInput = document.createElement('input');
        delayInput.type = 'number';
        delayInput.value = String(savedDelay);
        delayInput.className = 'bkh-input';
        const delayValue = document.createElement('span');
        delayValue.className = 'bkh-val';
        delayValue.textContent = `${savedDelay}ms`;
        const updateDelayValue = () => {
            const v = Math.max(0, parseInt(delayInput.value, 10) || 300);
            delayValue.textContent = `${v}ms`;
            try { localStorage.setItem(config.storageKeys.delay, String(v)); } catch (e) { }
        };
        delayInput.addEventListener('change', updateDelayValue);
        delayInput.addEventListener('keyup', updateDelayValue);
        delayRow.appendChild(delayLabel);
        delayRow.appendChild(delayInput);
        delayRow.appendChild(delayValue);
        panel.appendChild(delayRow);

        const getDelay = () => Math.max(0, parseInt(delayInput.value, 10) || 300);

        // 进度条
        const progressWrap = document.createElement('div');
        progressWrap.className = 'bkh-progress';
        progressFill = document.createElement('div');
        progressWrap.appendChild(progressFill);
        panel.appendChild(progressWrap);
        progressText = document.createElement('div');
        progressText.className = 'bkh-progresstext';
        panel.appendChild(progressText);

        const container = document.createElement('div');
        container.className = 'bkh-list';

        // ---------- 分区1：英雄升星 ----------
        container.appendChild(createCollapsibleSection('英雄升星', (body) => {
            const desc = document.createElement('div');
            desc.className = 'bkh-desc';
            desc.textContent = '按角色数据筛选（未拥有 / 满30星 / 碎片不足自动跳过），逐个升到无法继续';
            body.appendChild(desc);

            const heroBtn = createButton('一键英雄升星', async () => {
                if (!guardBusy()) return;
                await runHeroUpgrade(getDelay());
            }, true);
            const row = document.createElement('div');
            row.className = 'bkh-btns';
            row.appendChild(heroBtn);
            body.appendChild(row);
        }, true));

        // ---------- 分区2：批量图鉴升星 ----------
        container.appendChild(createCollapsibleSection('批量图鉴升星', (body) => {
            const desc = document.createElement('div');
            desc.className = 'bkh-desc';
            desc.textContent = 'book_batchupgrade 整批升星，每类最多 50 次，600012 = 无可升星';
            body.appendChild(desc);

            const typeTip = document.createElement('div');
            typeTip.className = 'bkh-sub';
            typeTip.textContent = '升星类型';
            body.appendChild(typeTip);

            const batchTypeRow = document.createElement('div');
            batchTypeRow.className = 'bkh-chips';
            const batchTypeCheckboxes = {};
            BOOK_BATCH_TYPES.forEach(type => {
                const label = document.createElement('label');
                label.className = 'bkh-chip';
                const cb = document.createElement('input');
                cb.type = 'checkbox';
                cb.checked = true;
                batchTypeCheckboxes[type.value] = cb;
                label.appendChild(cb);
                label.appendChild(document.createTextNode(type.label));
                batchTypeRow.appendChild(label);
            });
            body.appendChild(batchTypeRow);

            const clubTip = document.createElement('div');
            clubTip.className = 'bkh-sub';
            clubTip.textContent = '阵营（仅英雄图鉴，鱼灵 / 皮肤固定 club=0）';
            body.appendChild(clubTip);

            const clubRow = document.createElement('div');
            clubRow.className = 'bkh-chips';
            const clubCheckboxes = {};
            BOOK_CLUBS.forEach(club => {
                const label = document.createElement('label');
                label.className = 'bkh-chip';
                const cb = document.createElement('input');
                cb.type = 'checkbox';
                cb.checked = true;
                clubCheckboxes[club.value] = cb;
                label.appendChild(cb);
                label.appendChild(document.createTextNode(club.label));
                clubRow.appendChild(label);
            });
            body.appendChild(clubRow);

            const claimRow = document.createElement('div');
            claimRow.className = 'bkh-chips';
            const claimLabel = document.createElement('label');
            claimLabel.className = 'bkh-chip';
            const claimCb = document.createElement('input');
            claimCb.type = 'checkbox';
            claimCb.checked = true;
            claimLabel.appendChild(claimCb);
            claimLabel.appendChild(document.createTextNode('升星后领取图鉴奖励'));
            claimRow.appendChild(claimLabel);
            body.appendChild(claimRow);

            const batchBtn = createButton('批量图鉴升星', async () => {
                if (!guardBusy()) return;
                const types = BOOK_BATCH_TYPES.filter(t => batchTypeCheckboxes[t.value].checked).map(t => t.value);
                if (types.length === 0) { showTip('请至少选择一种升星类型', 'error'); return; }
                const clubs = BOOK_CLUBS.filter(c => clubCheckboxes[c.value].checked).map(c => c.value);
                if (types.includes('hero') && clubs.length === 0) { showTip('请至少选择一个阵营', 'error'); return; }
                await runBookBatchUpgrade(getDelay(), clubs, claimCb.checked, types);
            }, true);
            const row = document.createElement('div');
            row.className = 'bkh-btns';
            row.appendChild(batchBtn);
            body.appendChild(row);
        }, false));

        // ---------- 分区3：奖励 / 橱窗 ----------
        container.appendChild(createCollapsibleSection('奖励 / 橱窗', (body) => {
            const claimBtn = createButton('一键领取图鉴奖励', async () => {
                if (!guardBusy()) return;
                await runClaimStarRewards(getDelay());
            }, true);

            const collectionBtn = createButton('橱窗咸将激活', async () => {
                if (!guardBusy()) return;
                await runCollectionActivate(getDelay());
            }, false);

            const row = document.createElement('div');
            row.className = 'bkh-btns';
            row.appendChild(claimBtn);
            row.appendChild(collectionBtn);
            body.appendChild(row);
        }, false));

        // ---------- 分区4：英雄四圣升级 ----------
        container.appendChild(createCollapsibleSection('英雄四圣升级', (body) => {
            const desc = document.createElement('div');
            desc.className = 'bkh-desc';
            desc.textContent = 'hb_upgradeorder（红玉升阶）+ hb_quench（蓝玉淬炼）';
            body.appendChild(desc);

            const selectRow = document.createElement('div');
            selectRow.className = 'bkh-setrow';
            const selectLabel = document.createElement('span');
            selectLabel.textContent = '英雄';
            selectLabel.className = 'bkh-label';
            const heroSelect = document.createElement('select');
            heroSelect.className = 'bkh-select';
            FOUR_SAINTS_HEROES.forEach(hid => {
                const opt = document.createElement('option');
                opt.value = String(hid);
                opt.textContent = getHeroName(hid);
                heroSelect.appendChild(opt);
            });
            selectRow.appendChild(selectLabel);
            selectRow.appendChild(heroSelect);
            body.appendChild(selectRow);

            const saintBtn = createButton('四圣升级', async () => {
                if (!guardBusy()) return;
                await runFourSaints(getDelay(), Number(heroSelect.value));
            }, true);
            const row = document.createElement('div');
            row.className = 'bkh-btns';
            row.appendChild(saintBtn);
            body.appendChild(row);
        }, false));

        panel.appendChild(container);

        // 停止按钮
        const stopBtn = createButton('停止当前任务', () => {
            stopFlag.value = true;
            showTip('正在停止...', 'warning');
        }, false, 'danger');
        stopBtn.classList.add('bkh-stop');
        stopBtn.style.cssText = 'width:100%;margin-top:8px;';
        panel.appendChild(stopBtn);

        // 日志区
        logContainer = document.createElement('div');
        logContainer.className = 'bkh-log';
        logContainer.style.fontSize = '10px';
        panel.appendChild(logContainer);

        // 版权声明
        const copyright = document.createElement('div');
        copyright.className = 'bkh-foot';
        copyright.textContent = '© 肝王之王 · 版权为肝王之王所有。未尽允许不可盈利';
        panel.appendChild(copyright);

        document.body.appendChild(panel);
        mainPanel = panel;
        applyResponsive();
        flushLogBuffer();
    }

    // ==================== 任务实现 ====================

    /** 1) 一键英雄升星：hero_heroupgradestar */
    const runHeroUpgrade = async (delay) => {
        stopFlag.value = false;
        setRunning(true);
        try {
            const snap = await fetchRoleSnapshot();
            const role = snap.role;
            const heroes = (role && (role.heroes || role.heroList)) || null;
            const items = (role && role.items) || null;
            const hasData = !!heroes;

            let ids = ALL_HERO_IDS.slice();
            if (hasData) {
                const eligible = [];
                let skipUnowned = 0, skipMax = 0, skipFragment = 0;
                for (const hid of ALL_HERO_IDS) {
                    const h = getFromContainer(heroes, hid);
                    if (!h) { skipUnowned++; continue; }
                    const star = Number(pick(h, ['star', 'starLevel', 'heroStar', 'starNum']) || 0);
                    if (star >= MAX_HERO_STAR) { skipMax++; continue; }
                    const frag = getFragmentCount(items, hid);
                    const cost = STAR_COST[star] || 400;
                    if (frag >= 0 && frag < cost) { skipFragment++; continue; }
                    eligible.push({ heroId: hid, star: star });
                }
                logMessage(`筛选：可升 ${eligible.length}（未拥有 ${skipUnowned} / 满星 ${skipMax} / 碎片不足 ${skipFragment}）`, 'info');
                if (eligible.length === 0) { showTip('无满足条件的武将可升星', 'info'); return; }
                ids = eligible.map(e => e.heroId);
            } else {
                logMessage('未读到角色数据，回退全量尝试（每个武将最多 30 次）', 'warning');
            }

            const failedFirst = [];
            let successCount = 0, totalStars = 0;
            let fatalError = null;
            let cur = 0;

            const tryOne = async (hid) => {
                let stars = 0;
                for (let i = 0; i < MAX_HERO_STAR; i++) {
                    if (stopFlag.value) break;
                    try {
                        const res = await sendGameCommand('hero_heroupgradestar', { heroId: hid });
                        const code = extractCode(res);
                        if (code !== undefined && code !== 0) break;
                    } catch (e) {
                        if (isFatalError(e)) fatalError = e;
                        break;
                    }
                    stars++;
                    totalStars++;
                    await sleep(delay);
                }
                return stars;
            };

            for (const hid of ids) {
                if (stopFlag.value || fatalError) break;
                const stars = await tryOne(hid);
                cur++;
                updateProgress(cur, ids.length, '英雄升星');
                if (stars > 0) {
                    successCount++;
                    logMessage(`${getHeroName(hid)} 升星 ×${stars}`, 'success');
                } else {
                    failedFirst.push(hid);
                }
                await sleep(delay);
            }

            // 第二轮重试（对齐项目：等 2 秒后再试一轮）
            if (failedFirst.length > 0 && !stopFlag.value && !fatalError) {
                await sleep(Math.max(2000, delay));
                logMessage(`第二轮重试 ${failedFirst.length} 个未成功武将`, 'info');
                for (const hid of failedFirst) {
                    if (stopFlag.value || fatalError) break;
                    const stars = await tryOne(hid);
                    if (stars > 0) {
                        successCount++;
                        logMessage(`${getHeroName(hid)} 重试升星 ×${stars}`, 'success');
                    }
                }
            }

            if (fatalError) throw fatalError;
            if (stopFlag.value) { logMessage('英雄升星已停止', 'warning'); showTip('已停止', 'warning'); }
            else { logMessage(`英雄升星完成：${successCount} 个武将，共 ${totalStars} 星`, 'success'); showTip('英雄升星完成!', 'success'); }
        } catch (e) {
            logMessage(`英雄升星异常: ${e.message}`, 'error');
            showTip('英雄升星出错', 'error');
        } finally {
            setRunning(false);
            resetProgress();
        }
    };

    /** 3) 批量图鉴升星（英雄按阵营 / 鱼灵·皮肤 club=0）：book_batchupgrade + 可选 book_claimpointreward */
    const runBookBatchUpgrade = async (delay, clubs, claimReward, types) => {
        stopFlag.value = false;
        setRunning(true);
        try {
            const typeList = Array.isArray(types) && types.length > 0
                ? types.map(t => BOOK_BATCH_TYPES.find(o => o.value === t)).filter(Boolean)
                : [...BOOK_BATCH_TYPES];
            if (typeList.length === 0) { showTip('请至少选择一种升星类型', 'error'); return; }
            const heroType = typeList.find(t => t.value === 'hero');
            if (heroType && clubs.length === 0) { showTip('请至少选择一个阵营', 'error'); return; }

            // 生成执行队列：英雄按勾选阵营逐个请求，鱼灵/皮肤固定 club=0
            const queue = [];
            typeList.forEach(type => {
                if (type.byClub) clubs.forEach(club => queue.push({ type, club }));
                else queue.push({ type, club: 0 });
            });

            logMessage(`开始批量图鉴升星：${typeList.map(t => t.label).join('+')}`, 'info');
            let totalBatches = 0;
            let fatalError = null;
            let cur = 0;

            for (const item of queue) {
                if (stopFlag.value || fatalError) break;
                cur++;
                updateProgress(cur, queue.length, '批量图鉴');
                const type = item.type;
                const club = item.club;
                const clubName = type.byClub
                    ? ((BOOK_CLUBS.find(c => c.value === club) || {}).label || club)
                    : '全部';
                const scopeName = `${type.label}${type.byClub ? `·${clubName}` : ''}`;
                let successCount = 0;
                for (let attempt = 1; attempt <= BOOK_BATCH_MAX_ATTEMPTS; attempt++) {
                    if (stopFlag.value || fatalError) break;
                    try {
                        const res = await sendGameCommand('book_batchupgrade', {
                            club: club,
                            isArtifact: type.isArtifact,
                            isSkin: type.isSkin,
                        });
                        const code = extractCode(res);
                        if (code !== undefined && code !== 0) {
                            if (code === 600012) logMessage(`${scopeName}当前无图鉴可升星`, 'info');
                            else logMessage(`${scopeName}返回错误码 ${code}，结束`, 'warning');
                            break;
                        }
                        successCount++;
                        totalBatches++;
                    } catch (e) {
                        const msg = String((e && e.message) || '');
                        if (/600012/.test(msg)) logMessage(`${scopeName}当前无图鉴可升星`, 'info');
                        else {
                            logMessage(`${scopeName}失败: ${msg}`, 'warning');
                            if (isFatalError(e)) fatalError = e;
                        }
                        break;
                    }
                    await sleep(delay);
                }
                if (successCount > 0) logMessage(`${scopeName}批量升星成功 ×${successCount}`, 'success');
            }

            // 领取图鉴奖励
            let claimed = 0;
            if (claimReward && !stopFlag.value && !fatalError) {
                for (let i = 1; i <= BOOK_CLAIM_MAX_TIMES; i++) {
                    if (stopFlag.value) break;
                    try {
                        const res = await sendGameCommand('book_claimpointreward', {});
                        const code = extractCode(res);
                        if (code !== undefined && code !== 0) break;
                        claimed++;
                    } catch (e) {
                        if (isFatalError(e)) fatalError = e;
                        break;
                    }
                    await sleep(delay);
                }
                logMessage(`图鉴奖励领取 ${claimed} 次`, claimed > 0 ? 'success' : 'info');
            }

            if (fatalError) throw fatalError;
            if (stopFlag.value) { logMessage('批量图鉴已停止', 'warning'); showTip('已停止', 'warning'); }
            else { logMessage(`批量图鉴完成：${totalBatches} 批${claimReward ? `，领奖 ${claimed} 次` : ''}`, 'success'); showTip('批量图鉴完成!', 'success'); }
        } catch (e) {
            logMessage(`批量图鉴异常: ${e.message}`, 'error');
            showTip('批量图鉴出错', 'error');
        } finally {
            setRunning(false);
            resetProgress();
        }
    };

    /** 5) 一键领取图鉴奖励：book_claimpointreward */
    const runClaimStarRewards = async (delay) => {
        stopFlag.value = false;
        setRunning(true);
        try {
            let ok = 0;
            let fatalError = null;
            for (let i = 1; i <= BOOK_CLAIM_MAX_TIMES; i++) {
                if (stopFlag.value) break;
                updateProgress(i, BOOK_CLAIM_MAX_TIMES, '领取奖励');
                try {
                    const res = await sendGameCommand('book_claimpointreward', {});
                    const code = extractCode(res);
                    if (code !== undefined && code !== 0) break;
                    ok++;
                } catch (e) {
                    if (isFatalError(e)) fatalError = e;
                    break;
                }
                await sleep(delay);
            }
            if (fatalError) throw fatalError;
            logMessage(`图鉴奖励领取 ${ok} 次`, ok > 0 ? 'success' : 'info');
            showTip(ok > 0 ? '奖励已领取!' : '暂无可领取奖励', ok > 0 ? 'success' : 'info');
        } catch (e) {
            logMessage(`领取图鉴奖励失败: ${e.message}`, 'error');
            showTip('领取失败', 'error');
        } finally {
            setRunning(false);
            resetProgress();
        }
    };

    /** 6) 橱窗咸将激活：collection_getinfo → collection_activate → collection_claimtotal */
    const runCollectionActivate = async (delay) => {
        stopFlag.value = false;
        setRunning(true);
        try {
            logMessage('查询橱窗数据...', 'info');
            const res = await sendGameCommand('collection_getinfo', {});
            const collectionData = pick(res, ['collection', 'data']) || res;
            // 与项目「橱窗咸将激活」一致：heroSeries[seriesId].collectMap[itemId] = { activateNum, canActivateNum }
            const heroSeries = findHeroSeries(collectionData) || findHeroSeries(res);
            if (!heroSeries) {
                const topKeys = containerKeys(collectionData).slice(0, 12).join(',') || '空';
                logMessage(`未读到 heroSeries（顶层字段: ${topKeys}）`, 'warning');
                showTip('未读到橱窗数据', 'warning');
                return;
            }
            const toActivate = [];
            let activatedCount = 0;
            let totalItems = 0;
            let sampleKeys = '';
            for (const seriesKey of containerKeys(heroSeries)) {
                const seriesData = getFromContainer(heroSeries, seriesKey);
                if (!seriesData || typeof seriesData !== 'object') continue;
                // 标准结构走 collectMap；老结构可能 seriesData 本身就是道具表
                let collectMap = getFromContainer(seriesData, 'collectMap');
                if (!collectMap || typeof collectMap !== 'object') collectMap = seriesData;
                for (const itemId of containerKeys(collectMap)) {
                    const itemData = getFromContainer(collectMap, itemId);
                    if (!itemData || typeof itemData !== 'object') continue;
                    totalItems++;
                    if (!sampleKeys) sampleKeys = containerKeys(itemData).slice(0, 8).join(',');
                    const activated = Number(pick(itemData, ['activateNum']) || 0);   // 1=已激活
                    const canActivate = Number(pick(itemData, ['canActivateNum']) || 0); // 1=可激活
                    if (activated === 1) { activatedCount++; continue; }
                    if (canActivate === 1) {
                        toActivate.push({ poolType: 2, id: Number(itemId), isAll: false, seriesId: Number(seriesKey) });
                    }
                }
            }
            logMessage(`橱窗统计：共 ${totalItems} 项，已激活 ${activatedCount} 项，可激活 ${toActivate.length} 项`, 'info');
            if (toActivate.length === 0) {
                logMessage(`暂无可激活的橱窗咸将${sampleKeys ? `（道具字段: ${sampleKeys}）` : ''}`, 'info');
                showTip('暂无可激活项', 'info');
                return;
            }
            let ok = 0, cur = 0;
            for (const item of toActivate) {
                if (stopFlag.value) break;
                cur++;
                updateProgress(cur, toActivate.length, '橱窗激活');
                try {
                    const r = await sendGameCommand('collection_activate', item);
                    const code = extractCode(r);
                    if (code === undefined || code === 0) { ok++; logMessage(`激活成功 ${getHeroName(item.seriesId)}（皮肤 ${item.id}）`, 'success'); }
                } catch (e) {
                    logMessage(`激活失败 ${getHeroName(item.seriesId)}（皮肤 ${item.id}）`, 'warning');
                }
                await sleep(delay);
            }
            logMessage(`橱窗激活完成：${ok} 项`, 'success');
            let claimed = 0;
            for (let i = 0; i < 20; i++) {
                if (stopFlag.value) break;
                try {
                    const r = await sendGameCommand('collection_claimtotal', {});
                    const code = extractCode(r);
                    if (code !== undefined && code !== 0) break;
                    claimed++;
                } catch (e) { break; }
                await sleep(delay);
            }
            if (claimed > 0) logMessage(`橱窗积分领取 ${claimed} 次`, 'success');
            showTip('橱窗激活完成!', 'success');
        } catch (e) {
            logMessage(`橱窗激活异常: ${e.message}`, 'error');
            showTip('橱窗激活出错', 'error');
        } finally {
            setRunning(false);
            resetProgress();
        }
    };

    /** 7) 英雄四圣升级：hb_upgradeorder（红玉）+ hb_quench（蓝玉） */
    const runFourSaints = async (delay, heroId) => {
        stopFlag.value = false;
        setRunning(true);
        try {
            logMessage(`开始四圣升级：${getHeroName(heroId)}`, 'info');
            let upgradeCount = 0, quenchCount = 0;
            let fatalError = null;

            /** 蓝玉淬炼循环 */
            const quenchLoop = async (max) => {
                let n = 0;
                for (let i = 0; i < max; i++) {
                    if (stopFlag.value) break;
                    try {
                        const res = await sendGameCommand('hb_quench', { heroId: heroId });
                        const code = extractCode(res);
                        if (code !== undefined && code !== 0) break;
                        n++;
                    } catch (e) {
                        const msg = String((e && e.message) || '');
                        // 200020 / 400000 视为蓝玉已达上限，正常结束本轮
                        if (/200020|400000/.test(msg)) break;
                        if (isFatalError(e)) fatalError = e;
                        break;
                    }
                    quenchCount++;
                    if (quenchCount % 10 === 0) updateProgress(quenchCount, MAX_QUENCH * 2, '蓝玉淬炼');
                    await sleep(delay);
                }
                return n;
            };

            /** 红玉升阶一次 */
            const redJadeOnce = async () => {
                try {
                    const res = await sendGameCommand('hb_upgradeorder', { heroId: heroId });
                    const code = extractCode(res);
                    if (code !== undefined && code !== 0) {
                        // 项目里后续红玉把 200020 视为成功
                        return code === 200020;
                    }
                    return true;
                } catch (e) {
                    const msg = String((e && e.message) || '');
                    if (/200020/.test(msg)) return true;
                    if (/400000|400010/.test(msg)) return false; // 已上限 / 材料不足
                    if (isFatalError(e)) fatalError = e;
                    return false;
                }
            };

            // 第一次红玉
            const firstOk = await redJadeOnce();
            if (firstOk) upgradeCount++;
            // 无论第一次成功与否都跑一次蓝玉循环
            await quenchLoop(MAX_QUENCH);

            // 若第一次红玉成功，最多再 50 轮：红玉 → 蓝玉循环
            if (firstOk) {
                for (let round = 1; round <= MAX_RED_JADE; round++) {
                    if (stopFlag.value || fatalError) break;
                    updateProgress(round, MAX_RED_JADE, '红玉升阶');
                    const ok = await redJadeOnce();
                    if (!ok) break;
                    upgradeCount++;
                    await quenchLoop(MAX_QUENCH);
                    await sleep(delay);
                }
            }

            if (fatalError) throw fatalError;
            if (stopFlag.value) { logMessage('四圣升级已停止', 'warning'); showTip('已停止', 'warning'); }
            else {
                logMessage(`四圣升级完成：红玉 ${upgradeCount} 次，蓝玉淬炼 ${quenchCount} 次`, 'success');
                showTip('四圣升级完成!', 'success');
            }
        } catch (e) {
            logMessage(`四圣升级异常: ${e.message}`, 'error');
            showTip('四圣升级出错', 'error');
        } finally {
            setRunning(false);
            resetProgress();
        }
    };

    // ==================== 悬浮按钮（可拖动）====================
    function createToggleBtn() {
        const btn = document.createElement('div');
        btn.id = 'bookStarHelperToggleBtn';
        btn.style.cssText = `
            position: fixed; top: ${config.position.toggleBtn.top}px; right: ${config.position.toggleBtn.right}px;
            width: 36px; height: 36px; cursor: pointer; z-index: ${config.ui.zIndex} !important;
            background: transparent; border: none; border-radius: 0;
            display: flex; align-items: center; justify-content: center;
            transition: transform 0.2s ease; touch-action: none; user-select: none;
            filter: drop-shadow(0 2px 3px rgba(0,0,0,0.35));
            pointer-events: auto !important;
        `;
        btn.appendChild(createStarIcon(28));
        btn.addEventListener('mouseover', () => { btn.style.filter = 'drop-shadow(0 2px 3px rgba(0,0,0,0.35)) brightness(1.15)'; });
        btn.addEventListener('mouseout', () => { btn.style.filter = 'drop-shadow(0 2px 3px rgba(0,0,0,0.35))'; });

        // 恢复上次位置
        try {
            const saved = JSON.parse(localStorage.getItem(config.storageKeys.pos) || 'null');
            if (saved && typeof saved.left === 'number' && typeof saved.top === 'number') {
                btn.style.left = saved.left + 'px';
                btn.style.top = saved.top + 'px';
                btn.style.right = 'auto';
                toggleBtnMoved = true;
            }
        } catch (e) { }

        // 拖动 + 点击
        let moved = false, startX = 0, startY = 0, startLeft = 0, startTop = 0, dragging = false;
        const onDown = (e) => {
            const t = e.touches ? e.touches[0] : e;
            startX = t.clientX; startY = t.clientY;
            const rect = btn.getBoundingClientRect();
            startLeft = rect.left; startTop = rect.top;
            moved = false; dragging = true;
        };
        const onMove = (e) => {
            if (!dragging) return;
            const t = e.touches ? e.touches[0] : e;
            const dx = t.clientX - startX;
            const dy = t.clientY - startY;
            if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
                moved = true;
                if (e.cancelable) e.preventDefault();
                btn.style.left = (startLeft + dx) + 'px';
                btn.style.top = (startTop + dy) + 'px';
                btn.style.right = 'auto';
                toggleBtnMoved = true;
            }
        };
        const onUp = () => {
            if (!dragging) return;
            dragging = false;
            if (moved) {
                try {
                    const rect = btn.getBoundingClientRect();
                    localStorage.setItem(config.storageKeys.pos, JSON.stringify({ left: Math.round(rect.left), top: Math.round(rect.top) }));
                } catch (e) { }
                applyResponsive();
                return;
            }
            // 点击：打开/关闭面板
            try {
                if (!_panelBuilt) {
                    try {
                        buildPanel();
                    } catch (err) {
                        console.error('[图鉴助手] 面板构建异常:', err);
                        try { showToast('面板构建异常: ' + (err && err.message ? err.message : err), 'error'); } catch (e) { }
                        if (mainPanel && !mainPanel.isConnected) { try { document.body.appendChild(mainPanel); } catch (e) { } }
                    }
                }
                if (!mainPanel) {
                    console.error('[图鉴助手] 面板未创建，无法打开');
                    try { showToast('面板创建失败，请刷新页面重试', 'error'); } catch (e) { }
                    return;
                }
                _panelVisible = !_panelVisible;
                if (_panelVisible) {
                    // 重新挂到 body 末尾，确保 DOM 顺序最上层
                    try { if (mainPanel.parentNode !== document.body) document.body.appendChild(mainPanel); } catch (e) { }
                    mainPanel.style.display = 'block';
                    try { applyResponsive(); } catch (e) { console.error('[图鉴助手] 打开面板后刷新异常:', e); }
                } else {
                    mainPanel.style.display = 'none';
                }
            } catch (e) {
                console.error('[图鉴助手] 切换面板异常:', e);
            }
        };

        btn.addEventListener('mousedown', onDown);
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        btn.addEventListener('touchstart', onDown, { passive: true });
        window.addEventListener('touchmove', onMove, { passive: false });
        window.addEventListener('touchend', onUp);

        document.body.appendChild(btn);
        toggleBtn = btn;
    }

    // ==================== 初始化 ====================
    function init() {
        if (!document.body) {
            setTimeout(init, 300);
            return;
        }
        ensureViewportMeta();
        createToggleBtn();
        applyResponsive();

        // 窗口尺寸变化 / 横竖屏切换时自动跟随缩放
        window.addEventListener('resize', applyResponsive);
        window.addEventListener('orientationchange', () => setTimeout(applyResponsive, 250));

        // Esc 关闭面板
        document.addEventListener('keydown', (e) => {
            if ((e.key === 'Escape' || e.key === 'Esc') && _panelVisible && hidePanelFn) hidePanelFn();
        });

        // 游戏环境探测
        setTimeout(() => {
            const hasReq = !!safeRequire('data-index');
            const hasWs = !!findGameWebSocket(true);
            logMessage(hasReq || hasWs ? '游戏环境已就绪' : '未检测到游戏环境（请在游戏页面使用本脚本）', hasReq || hasWs ? 'success' : 'warning');
            console.log('[图鉴助手] 已加载，游戏环境:', hasReq || hasWs);
        }, 500);

        console.log('[肝王之王图鉴升星助手] 已加载 v1.3.0');
        console.log('[图鉴助手] 版权为肝王之王所有。未尽允许不可盈利');
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
