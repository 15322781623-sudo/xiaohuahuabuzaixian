// ==UserScript==
// @name         肝王之王消耗活动助手（游戏内）
// @namespace    http://tampermonkey.net/
// @version      1.0.0
// @description  肝王之王消耗活动助手：自动完成招募/宝箱/钓鱼消耗任务、一键领取免费道具+档位奖励+里程碑奖励、兑换商店购买。游戏内悬浮星星图标（可拖动），界面自适应缩放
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
    if (W.__consumeHelperLoaded) {
        console.log('[消耗助手] 检测到已加载，跳过重复注入');
        return;
    }
    W.__consumeHelperLoaded = true;

    // ==================== 配置 ====================
    const config = {
        ui: {
            zIndex: 2147483646,
            baseWidth: 300,           // 桌面端面板固定宽度（px）
            mobileMaxWidth: 96,       // 移动端面板最大宽度（占屏幕百分比）
            designBase: 360,
            minScale: 0.55,
            maxScale: 1.6,
        },
        position: {
            toggleBtn: { top: 140, right: 15 },
            panel: { top: 190, right: 15 },
        },
        storageKeys: {
            scale: 'consumeHelper.uiScale',
            pos: 'consumeHelper.togglePos',
            delay: 'consumeHelper.delay',
        },
    };

    // ==================== 常量（对齐项目 consumeActivityManager.js）====================
    // 开道具列表（永久保存在脚本内）：面板「复制配置」导出的 USER_OPEN_ITEMS = [...] 粘贴到此即可
    const USER_OPEN_ITEMS = [];

    const TASK_NAMES = { 1: '招募', 2: '宝箱', 3: '鱼竿', 4: '盐罐', 5: '金砖' };

    const MISSION_TYPES = {
        1: [80, 160, 240, 320, 400, 560, 720, 880, 1040, 1200, 1440, 1680, 1920, 2160, 2400, 2720, 3040, 3360, 3680, 4000],
        2: [2000, 4000, 6000, 8000, 10000, 14000, 18000, 22000, 26000, 30000, 36000, 42000, 48000, 54000, 60000, 68000, 76000, 84000, 92000, 100000],
        3: [25, 50, 75, 125, 175, 225, 300, 375, 450, 525, 625, 725, 825, 925, 1050, 1175, 1300, 1450, 1600, 1750],
        4: [3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36, 39, 42, 45, 48, 51, 54, 57, 60],
        5: [10000, 20000, 30000, 40000, 50000, 70000, 90000, 110000, 130000, 150000, 180000, 210000, 240000, 270000, 300000, 340000, 380000, 420000, 460000, 500000],
    };

    // 宝箱类型与积分比例
    const CHEST_TYPES = {
        2001: { name: '木质宝箱', pointRatio: 1 },
        2002: { name: '青铜宝箱', pointRatio: 10 },
        2003: { name: '黄金宝箱', pointRatio: 20 },
        2004: { name: '铂金宝箱', pointRatio: 50 },
        2005: { name: '钻石宝箱', pointRatio: 0 },
    };
    const CHEST_PRIORITY = [
        { id: 2004, points: 50, name: '铂金宝箱' },
        { id: 2003, points: 20, name: '黄金宝箱' },
        { id: 2002, points: 10, name: '青铜宝箱' },
        { id: 2001, points: 1, name: '木质宝箱' },
    ];

    // 兑换商店商品表（固定顺序即 goodsId 末两位序号）
    const EXCHANGE_GOODS_FALLBACK = [
        { index: 1, name: '惊雷', maxCount: 1 },
        { index: 2, name: '月华', maxCount: 1 },
        { index: 3, name: '回响', maxCount: 1 },
        { index: 4, name: '琴心公', maxCount: 1 },
        { index: 5, name: '琴心母', maxCount: 1 },
        { index: 6, name: '璇玑', maxCount: 1 },
        { index: 7, name: '剑胆公', maxCount: 1 },
        { index: 8, name: '剑胆母', maxCount: 1 },
        { index: 9, name: '阵容编组', maxCount: 1 },
        { index: 10, name: '珍珠', maxCount: 30 },
        { index: 11, name: '万能红将碎片', maxCount: 200 },
        { index: 12, name: '随机红将碎片', maxCount: 200 },
        { index: 13, name: '白玉', maxCount: 999 },
        { index: 14, name: '精铁', maxCount: 999 },
    ];

    const MILESTONE_CLAIM_MAX_TIMES = 100;
    const REAL_ID_MIN = 1000000;
    const GOODS_FIELD_HINT = /(goods|shop|exchange|mall|store|commodity|product|item|list|reward|购买|兑换|商品|商店)/i;
    const MILESTONE_FIELD_HINT = /(milestone|milestoneReward|stageReward|progressReward|pointReward|scoreReward|里程碑)/i;

    const toNum = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
    const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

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
        try { if (w && typeof w.__require === 'function') return w.__require(name); } catch (e) { }
        try { if (typeof window.__require === 'function') return window.__require(name); } catch (e) { }
        return null;
    }

    let _cachedWs = null;
    function findGameWebSocket(force) {
        if (_cachedWs && !force) return _cachedWs;
        const w = getGameWindow(true);
        const direct = [
            w && w.ws, w && w.h5websocket && w.h5websocket.ws, w && w.h5websocket,
            w && w.gameWs, w && w.WebSocketClient, w && w._ws,
            w && w.gameSocket, w && w.wsClient, w && w.socket, W && W.ws,
        ];
        for (const ws of direct) {
            if (ws && (typeof ws.sendAsync === 'function' || typeof ws.send === 'function')) { _cachedWs = ws; return ws; }
        }
        for (const target of [w, W]) {
            if (!target) continue;
            try {
                const keys = Object.keys(target);
                for (let i = 0; i < keys.length && i < 400; i++) {
                    let val = null;
                    try { val = target[keys[i]]; } catch (e) { continue; }
                    if (val && typeof val === 'object' && typeof val.sendAsync === 'function') { _cachedWs = val; return val; }
                }
            } catch (e) { }
        }
        return null;
    }

    // ==================== 协议工具 ====================
    function pick(obj, keys) {
        if (!obj) return undefined;
        for (const k of keys) {
            if (obj[k] !== undefined && obj[k] !== null) return obj[k];
        }
        return undefined;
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

    /**
     * 提取错误码。0 / 无错误码 = 成功。
     * 优先读 attachCode 附加的 _code（来自响应对象顶层 code getter）。
     */
    function extractCode(res) {
        if (!res || typeof res !== 'object') return undefined;
        if (res._code !== undefined && res._code !== null) {
            const n = Number(res._code);
            return isNaN(n) ? undefined : n;
        }
        const raw = pick(res, ['code', 'errCode', 'errorCode', 'retCode']);
        if (raw !== undefined && raw !== null) {
            const n = Number(raw);
            return isNaN(n) ? undefined : n;
        }
        return undefined;
    }

    /** 从游戏响应对象里提取真正的业务数据（rawData 是 enumerable:false 的 getter） */
    function extractResponseData(response) {
        if (!response || typeof response !== 'object') return response;
        try {
            const raw = response.rawData;
            if (raw !== undefined && raw !== null) return raw;
        } catch (e) { }
        const internal = pick(response, ['_rawData']);
        if (internal !== undefined && internal !== null) return internal;
        try {
            if (typeof response.getData === 'function') {
                const d = response.getData();
                if (d !== undefined && d !== null) return d;
            }
        } catch (e) { }
        const body = pick(response, ['body']);
        if (body !== undefined && body !== null) return body;
        return response;
    }

    function attachCode(data, response) {
        const code = extractCode(response);
        if (data && typeof data === 'object' && code !== undefined) {
            try { data._code = code; } catch (e) { }
        }
        return data;
    }

    const sleep = (ms) => new Promise(r => setTimeout(r, Math.max(0, Number(ms) || 0)));

    // ==================== 提示 / 日志 ====================
    const _toastGuard = { msg: '', at: 0 };
    function toastThrottled(message, type = 'error') {
        const now = Date.now();
        if (_toastGuard.msg === message && now - _toastGuard.at < 3000) return;
        _toastGuard.msg = message;
        _toastGuard.at = now;
        try { showToast(message, type); } catch (e) { }
    }

    /** 发送游戏命令（HTTP RPC），返回业务数据（含 _code） */
    const sendGameCommand = async (cmd, params = {}) => {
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
                throw new Error('连接不支持等待响应');
            }
        } catch (error) {
            throw error;
        }
        throw new Error('WebSocket不支持发送消息');
    };

    function showTip(text, type = 'info') {
        try {
            document.querySelectorAll('.consume-tip').forEach(t => t.remove());
            const tip = document.createElement('div');
            tip.className = 'consume-tip';
            tip.textContent = text;
            let bg = '#F0A020';
            if (type === 'success') bg = '#10b981';
            if (type === 'error') bg = '#ef4444';
            if (type === 'warning') bg = '#f59e0b';
            tip.style.cssText = `position: fixed; bottom: 30px; left: 50%; transform: translateX(-50%); background: ${bg}; color: white; padding: 8px 16px; border-radius: 12px; font-size: 12px; z-index: 2147483647; box-shadow: 0 4px 12px rgba(0,0,0,0.15); max-width: 86vw; text-align: center; opacity: 0; transition: opacity 0.3s ease; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;`;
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
                    toastElement.style.cssText = `position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%) scale(0.9); padding: 10px 20px; border-radius: 12px; font-size: 13px; font-weight: 500; color: white; z-index: 2147483647; pointer-events: none; opacity: 0; transition: all 0.3s ease; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;`;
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

    // ==================== 活动数据解析（移植 consumeActivityManager.js）====================
    function extractActivityMap(data) {
        if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
        const candidates = [
            data.activity && data.activity.commonActivityInfo,
            data.commonActivityInfo,
            data.body && data.body.activity && data.body.activity.commonActivityInfo,
            data.body && data.body.commonActivityInfo,
            data.activity,
            data.body && data.body.activity,
            data.body,
            data,
        ];
        for (const c of candidates) {
            if (!c || typeof c !== 'object' || Array.isArray(c)) continue;
            const hasIdEntry = Object.entries(c).some(([k, v]) => /^\d+$/.test(String(k)) && v && typeof v === 'object');
            if (hasIdEntry) return c;
        }
        return null;
    }

    function getTaskMap(entry) {
        if (!entry || typeof entry !== 'object') return null;
        const container = entry.task ?? entry.tasks ?? entry.taskInfo ?? entry.taskMap ?? entry.missions;
        return container && typeof container === 'object' && !Array.isArray(container) ? container : null;
    }

    /** 解析消耗活动 ID 与免费道具活动 ID */
    function resolveConsumeActivityIds(data) {
        const empty = { consumeActivityId: null, freeActivityId: null, freeGoodsId: null, entryKeys: [], activityMap: null };
        const activityMap = extractActivityMap(data);
        if (!activityMap) return empty;
        const entries = Object.entries(activityMap).filter(([k, v]) => /^\d+$/.test(String(k)) && isObj(v));
        if (entries.length === 0) return { ...empty, activityMap };

        let consumeActivityId = null;
        for (const [k, v] of entries) {
            const task = getTaskMap(v);
            if (task && typeof task === 'object') {
                const hasTask = Object.keys(task).some((key) => {
                    const id = Number(key);
                    return Number.isFinite(id) && id >= 1 && id <= 5;
                });
                if (hasTask) { consumeActivityId = Number(k); break; }
            }
        }
        if (!consumeActivityId) consumeActivityId = Number(entries[0][0]);

        let freeActivityId = null;
        const slotKeys = entries.map(([k]) => String(k));
        const prefixMatch = /^(\d{6,7})\d$/.exec(String(consumeActivityId || ''));
        const consumePrefix = prefixMatch ? prefixMatch[1] : null;
        if (consumePrefix && slotKeys.includes(`${consumePrefix}4`)) {
            freeActivityId = Number(`${consumePrefix}4`);
        } else {
            const dateSlot4 = slotKeys.filter((k) => /^\d{6,7}4$/.test(k)).sort((a, b) => Number(b) - Number(a));
            if (dateSlot4.length > 0) freeActivityId = Number(dateSlot4[0]);
            else if (entries.length >= 4) freeActivityId = Number(entries[3][0]);
        }
        const freeGoodsId = freeActivityId ? Number(`${freeActivityId}1`) : null;

        return { consumeActivityId, freeActivityId, freeGoodsId, entryKeys: slotKeys, activityMap };
    }

    function resolveMilestoneActivityId(data, exchangeActivityId = null) {
        const activityMap = extractActivityMap(data);
        if (!activityMap) return exchangeActivityId ? exchangeActivityId + 2 : null;
        const entries = Object.entries(activityMap).filter(([k, v]) => /^\d+$/.test(String(k)) && isObj(v));
        if (entries.length === 0) return exchangeActivityId ? exchangeActivityId + 2 : null;
        const slotKeys = entries.map(([k]) => String(k));
        const prefixFrom = (id) => { const m = /^(\d{5,8})\d$/.exec(String(id || '')); return m ? m[1] : null; };
        const prefix = prefixFrom(exchangeActivityId) || prefixFrom(entries.find(([k, v]) => isObj(v.task))?.[0]);
        if (prefix && slotKeys.includes(`${prefix}5`)) return Number(`${prefix}5`);
        if (exchangeActivityId) return Number(exchangeActivityId) + 2;
        for (const [key, entry] of entries) {
            if (Object.keys(entry).some((f) => MILESTONE_FIELD_HINT.test(f))) return Number(key);
        }
        if (entries.length >= 5) return Number(entries[4][0]);
        return null;
    }

    const collectGoods = (container) => {
        const out = [];
        const items = Array.isArray(container)
            ? container.map((v, i) => [i + 1, v])
            : Object.entries(container || {});
        for (const [key, val] of items) {
            if (isObj(val)) {
                const realId = toNum(val.goodsId ?? val.goodId ?? val.goodsid);
                const idLike = toNum(val.id ?? val.index ?? val.no ?? val.seq);
                const goodsId = realId && realId >= REAL_ID_MIN ? realId : (toNum(key) >= REAL_ID_MIN ? toNum(key) : null);
                const index = realId && realId >= REAL_ID_MIN && String(realId).length >= 3
                    ? Number(String(realId).slice(-2))
                    : (idLike && idLike < REAL_ID_MIN ? idLike : toNum(key));
                out.push({
                    goodsId,
                    index: index && index < REAL_ID_MIN ? index : null,
                    name: val.name ?? val.goodsName ?? val.itemName ?? null,
                    maxCount: toNum(val.maxCount ?? val.limit ?? val.buyLimit ?? val.max ?? val.times) || null,
                });
            } else {
                const gid = toNum(key);
                if (gid && gid >= REAL_ID_MIN) out.push({ goodsId: gid, index: Number(String(gid).slice(-2)), name: null, maxCount: null });
            }
        }
        return out;
    };

    const buildFixedGoods = (activityId) =>
        EXCHANGE_GOODS_FALLBACK.map((g) => ({
            index: g.index, name: g.name, maxCount: g.maxCount,
            goodsId: activityId ? Number(String(activityId) + String(g.index).padStart(2, '0')) : null,
        }));

    function resolveExchangeShop(data) {
        const empty = { activityId: null, goods: [], source: 'none', listKey: null, entryFields: [] };
        const activityMap = extractActivityMap(data);
        if (!activityMap) return empty;
        const entries = Object.entries(activityMap).filter(([k, v]) => /^\d+$/.test(String(k)) && isObj(v));
        if (entries.length === 0) return empty;
        const entryFields = entries.map(([k, v]) => `${k}:${Object.keys(v).join('/')}`);
        const slotKeys = entries.map(([k]) => String(k));

        const consumePrefix = (() => {
            for (const [k, v] of entries) {
                const task = getTaskMap(v);
                if (task && Object.keys(task).some((key) => { const id = Number(key); return Number.isFinite(id) && id >= 1 && id <= 5; })) {
                    const m = /^(\d{5,8})\d$/.exec(String(k));
                    if (m) return m[1];
                }
            }
            const m = /^(\d{5,8})\d$/.exec(slotKeys[0] || '');
            return m ? m[1] : null;
        })();
        const prefixOf = (id) => { const m = /^(\d{5,8})\d\d$/.exec(String(id || '')); return m ? m[1] : null; };
        const isCurrentPeriod = (id) => !consumePrefix || prefixOf(id) === consumePrefix;
        const done = (activityId, source, listKey = null) => ({ activityId, goods: buildFixedGoods(activityId), source, listKey, entryFields });

        for (const [key, entry] of entries) {
            for (const [field, val] of Object.entries(entry)) {
                if (!val || typeof val !== 'object') continue;
                if (!GOODS_FIELD_HINT.test(field)) continue;
                const raw = collectGoods(val);
                if (raw.filter((g) => g.goodsId).length === 0) continue;
                if (!isCurrentPeriod(Number(key))) continue;
                return done(Number(key), 'list', field);
            }
        }
        for (const [key, entry] of entries) {
            for (const [field, val] of Object.entries(entry)) {
                if (!isObj(val)) continue;
                const ids = Object.keys(val).map((k) => toNum(k)).filter((n) => n && n >= REAL_ID_MIN);
                if (ids.length === 0) continue;
                const activityId = Number(String(ids[0]).slice(0, -2)) || Number(key);
                if (!isCurrentPeriod(activityId)) continue;
                return done(activityId, 'record', field);
            }
        }
        if (consumePrefix && slotKeys.includes(`${consumePrefix}3`)) return done(Number(`${consumePrefix}3`), 'slot');
        if (entries.length >= 3) return done(Number(entries[2][0]), 'position');
        return { ...empty, entryFields };
    }

    function resolveExchangeGoodsId(shop, suffixOrName) {
        const activityId = shop && shop.activityId;
        if (!activityId) return null;
        let idx = toNum(suffixOrName);
        if (idx === null) idx = EXCHANGE_GOODS_FALLBACK.find((g) => g.name === String(suffixOrName))?.index ?? null;
        if (idx === null) idx = shop.goods.find((g) => g.name && g.name === String(suffixOrName))?.index ?? null;
        if (!idx) return null;
        return Number(String(activityId) + String(idx).padStart(2, '0'));
    }

    /** 在活动 Map 里定位「消耗活动」条目：含任务进度（task 键 1~5）的那个，命中最多者优先 */
    function resolveConsumeEntry(activityMap) {
        if (!activityMap || typeof activityMap !== 'object') return null;
        const matches = [];
        for (const [key, activity] of Object.entries(activityMap)) {
            if (!activity || typeof activity !== 'object') continue;
            const task = getTaskMap(activity);
            if (!task) continue;
            const ids = Object.keys(task).map((k) => Number(k)).filter((id) => Number.isFinite(id) && id >= 1 && id <= 5);
            if (ids.length > 0) matches.push({ key, activity, taskKeys: ids });
        }
        if (matches.length === 0) return null;
        matches.sort((a, b) => b.taskKeys.length - a.taskKeys.length || Number(a.key) - Number(b.key));
        return matches[0].activity;
    }

    /** 计算消耗活动进度列表（接收活动 Map，内部先定位消耗活动条目） */
    function calculateProgressList(activityData) {
        if (!activityData) return [];
        // 关键：先定位「消耗活动」条目（活动 Map 里含 task 键 1~5 的那个），否则会读到别的活动进度
        const entry = resolveConsumeEntry(activityData) || activityData;
        const tasks = getTaskMap(entry) || {};
        return Object.keys(TASK_NAMES).map((key) => {
            const id = Number(key);
            const current = Number(tasks[id] || 0);
            const configs = MISSION_TYPES[id] || [];
            let nextTarget = 0;
            let isCompleted = false;
            const nextConfig = configs.find((c) => c > current);
            if (nextConfig) nextTarget = nextConfig;
            else if (configs.length > 0) { nextTarget = configs[configs.length - 1]; isCompleted = true; }
            return { id, name: TASK_NAMES[id], current, nextTarget, isCompleted };
        });
    }

    function getMaxTarget(taskId) {
        const configs = MISSION_TYPES[taskId];
        return configs && configs.length ? configs[configs.length - 1] : 0;
    }

    const formatNum = (n) => {
        if (n == null) return '0';
        return n >= 10000 ? (n / 10000).toFixed(1) + '万' : String(n);
    };

    const isMilestoneSkipError = (msg = '') =>
        /700010|3200010|3200020|700011|-10006|无可领取|未达标|已领取|没有可领取|已达成|no reward|already/i.test(String(msg || ''));
    const isMilestoneNotReachedError = (msg = '') => /200020/.test(String(msg || ''));

    // ==================== 任务调度状态 ====================
    let _taskRunning = false;
    const stopFlag = { value: false };

    function guardBusy() {
        if (_taskRunning) { showTip('已有任务在执行，请先停止或等待完成', 'warning'); return false; }
        return true;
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
            if (!/width\s*=\s*device-width/.test(meta.getAttribute('content') || '')) meta.setAttribute('content', content);
        } catch (e) { }
    }

    let userScaleOverride = null;
    const isMobile = () => {
        const vw = window.innerWidth || 360;
        return vw <= 768;
    };

    /** 计算面板实际宽度（px）：桌面端固定 baseWidth，移动端占屏幕宽度的一定比例 */
    function computePanelWidth() {
        const vw = window.innerWidth || 360;
        if (isMobile()) {
            // 移动端：占屏幕宽度的 mobileMaxWidth%，且不小于 240px（保证可读性）
            return Math.min(vw * (config.ui.mobileMaxWidth / 100), vw - 16);
        }
        return config.ui.baseWidth;
    }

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
        if (vw < 768) auto = Math.min(vw / config.ui.designBase, vh / 640);
        const scale = Math.max(config.ui.minScale, Math.min(config.ui.maxScale, auto * userScale));
        return Math.round(scale * 100) / 100;
    }
    let uiScale = 1;
    function applyResponsive() {
        uiScale = computeScale();
        const vw = window.innerWidth || 360;
        const vh = window.innerHeight || 640;
        const panelWidth = computePanelWidth();
        if (mainPanel) {
            mainPanel.style.width = panelWidth + 'px';
            mainPanel.style.transform = `scale(${uiScale})`;
            mainPanel.style.transformOrigin = 'top right';
            mainPanel.style.maxHeight = Math.floor((vh * 0.82) / uiScale) + 'px';
            mainPanel.style.top = Math.min(config.position.panel.top, Math.max(8, vh - 60)) + 'px';
            mainPanel.style.right = (vw <= 480 ? 8 : config.position.panel.right) + 'px';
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
        const grad = svgEl('linearGradient', { id: 'consumeStarGrad', x1: '5', y1: '3', x2: '19', y2: '21', gradientUnits: 'userSpaceOnUse' });
        [['0', '#BFF3E4'], ['0.45', '#35D0A6'], ['1', '#0E9F7B']].forEach(pair => {
            grad.appendChild(svgEl('stop', { offset: pair[0], 'stop-color': pair[1] }));
        });
        defs.appendChild(grad);
        svg.appendChild(defs);
        svg.appendChild(svgEl('path', {
            d: 'M12 2.9l2.82 5.96 6.48.71-4.8 4.4 1.3 6.37L12 17.14l-5.8 3.2 1.3-6.37-4.8-4.4 6.48-.71z',
            fill: 'url(#consumeStarGrad)', stroke: '#ffffff', 'stroke-width': '1.25', 'stroke-linejoin': 'round',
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
    function bindRobustClick(el, handler, name = 'btn') {
        const key = name + '|' + (el && el.id ? el.id : Math.random().toString(36).slice(2));
        const debounced = (e) => {
            const now = Date.now();
            if (now - (_robustClickLast.get(key) || 0) < 500) { tryStopEvent(e); return; }
            _robustClickLast.set(key, now);
            tryStopEvent(e);
            try { handler(); } catch (err) { console.warn(`[消耗助手] ${name} 处理异常:`, err); }
        };
        el.addEventListener('click', debounced);
        if (window.PointerEvent) el.addEventListener('pointerup', debounced);
        else { el.addEventListener('touchend', debounced); el.addEventListener('mouseup', debounced); }
        const captureTypes = window.PointerEvent ? ['pointerup'] : ['touchend', 'mouseup', 'click'];
        captureTypes.forEach(type => {
            document.addEventListener(type, (e) => { if (containsNode(el, e && e.target)) debounced(e); }, true);
        });
    }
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
        try { contentBuilder(body); } catch (e) {
            console.error('[消耗助手] 分区「' + title + '」构建失败:', e);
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

    function ensureStyleSheet() {
        if (document.getElementById('consumeHelperStyle')) return;
        const style = document.createElement('style');
        style.id = 'consumeHelperStyle';
        style.textContent = `
#consumeHelperPanel {
    padding: 10px !important; border-radius: 18px !important;
    border: 1px solid rgba(53,208,166,0.30) !important;
    background: linear-gradient(165deg, rgba(18,38,32,0.97), rgba(8,18,16,0.97)) !important;
    box-shadow: 0 18px 46px rgba(0,0,0,0.5), inset 0 1px 0 rgba(255,255,255,0.07) !important;
    color: #E7ECFA;
    box-sizing: border-box !important;
    max-width: calc(100vw - 16px) !important;
}
.bkh-head { display:flex; align-items:center; gap:6px; margin:-10px -10px 10px; padding:10px 10px 8px; position:sticky; top:-10px; z-index:6; background:linear-gradient(180deg, rgba(16,34,29,0.99), rgba(10,20,18,0.92)); border-bottom:1px solid rgba(255,255,255,0.08); border-radius:16px 16px 0 0; }
.bkh-title { flex:1; min-width:0; margin:0; font-size:13px; font-weight:800; letter-spacing:.3px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; color:#3FE0B0; }
.bkh-iconbtn { display:flex; align-items:center; justify-content:center; flex:0 0 auto; width:26px; height:26px; border-radius:8px; cursor:pointer; user-select:none; font-size:11px; font-weight:700; color:#6CE6C4; background: rgba(255,255,255,0.08); border:1px solid rgba(255,255,255,0.13); transition: background .15s ease, color .15s ease; }
.bkh-iconbtn:hover { background: rgba(53,208,166,0.22); }
.bkh-iconbtn-close { color:#FCA5A5; }
.bkh-iconbtn-close:hover { background: rgba(239,68,68,0.22); }
.bkh-setrow { display:flex; align-items:center; gap:6px; margin-bottom:8px; padding:6px 8px; border-radius:10px; background:rgba(255,255,255,0.05); border:1px solid rgba(255,255,255,0.08); }
.bkh-label { font-size:11px; color:#9AA8C7; white-space:nowrap; }
.bkh-input, .bkh-select { flex:1; min-width:0; padding:5px 7px; border-radius:8px; outline:none; border:1px solid rgba(255,255,255,0.14); background:rgba(6,10,22,0.65); color:#E9EEFC; font-size:11px; }
.bkh-input:focus, .bkh-select:focus { border-color: rgba(53,208,166,0.55); }
.bkh-val { font-size:10px; color:#3FE0B0; min-width:44px; text-align:right; }
.bkh-progress { height:6px; border-radius:999px; background:rgba(255,255,255,0.10); overflow:hidden; margin-bottom:4px; }
.bkh-progress > div { height:100%; width:0%; border-radius:999px; background:linear-gradient(90deg,#6CE6C4,#0E9F7B); transition:width .2s ease; }
.bkh-progresstext { font-size:10px; color:#9AA8C7; min-height:13px; margin-bottom:8px; }
.bkh-list { display:flex; flex-direction:column; gap:7px; }
.bkh-sec { border-radius:12px; overflow:hidden; background:rgba(255,255,255,0.045); border:1px solid rgba(255,255,255,0.09); }
.bkh-sec-head { display:flex; align-items:center; justify-content:space-between; gap:6px; padding:8px 10px; cursor:pointer; user-select:none; background:rgba(255,255,255,0.05); }
.bkh-sec-title { font-size:12px; font-weight:700; color:#DCE4FA; letter-spacing:.3px; }
.bkh-arrow { font-size:9px; color:#3FE0B0; transition:transform .15s ease; }
.bkh-sec-body { padding:8px 10px 10px; }
.bkh-desc { font-size:10px; line-height:1.5; color:#8E9CBC; margin:0 0 8px; }
.bkh-sub { font-size:10px; color:#8E9CBC; margin:2px 0 5px; }
.bkh-chips { display:flex; flex-wrap:wrap; gap:5px; margin-bottom:7px; }
.bkh-chip { display:inline-flex; align-items:center; gap:4px; padding:4px 8px; border-radius:999px; font-size:10px; cursor:pointer; color:#C7D2EA; background:rgba(255,255,255,0.06); border:1px solid rgba(255,255,255,0.10); }
.bkh-chip input { width:13px; height:13px; margin:0; accent-color:#3FE0B0; }
.bkh-btns { display:grid; grid-template-columns:repeat(auto-fit,minmax(108px,1fr)); gap:6px; }
.bkh-btn { min-height:32px; padding:7px 10px; border-radius:10px; font-size:12px; font-weight:600; cursor:pointer; font-family:inherit; pointer-events:auto; touch-action:manipulation; transition: transform .15s ease, filter .15s ease; }
.bkh-btn-primary { border:none; color:#06231A; background:linear-gradient(135deg,#6CE6C4,#0E9F7B); box-shadow:0 6px 14px rgba(14,159,123,0.28); }
.bkh-btn-ghost { background:rgba(255,255,255,0.07); border:1px solid rgba(255,255,255,0.16); color:#DCE4FA; }
.bkh-btn-danger { border:none; color:#FFFFFF; background:linear-gradient(135deg,#F87171,#DC2626); box-shadow:0 6px 14px rgba(220,38,38,0.28); }
.bkh-btn:hover { transform:translateY(-1px); filter:brightness(1.06); }
.bkh-btn:active { transform:translateY(0); }
.bkh-log { margin-top:8px; max-height:130px; overflow-y:auto; padding:6px 8px; border-radius:10px; background:rgba(4,8,18,0.62); border:1px solid rgba(255,255,255,0.09); font-family:'SF Mono',Consolas,monospace; line-height:1.5; -webkit-overflow-scrolling:touch; }
.bkh-foot { margin-top:8px; padding-top:6px; border-top:1px solid rgba(255,255,255,0.08); text-align:center; font-size:9px; color:#6B7A9C; letter-spacing:.2px; user-select:none; }

/* 移动端适配：更大点击区、更舒适的行高 */
@media (max-width: 768px) {
    #consumeHelperPanel { padding: 9px !important; border-radius: 16px !important; }
    .bkh-btn { min-height: 40px; font-size: 13px; }
    .bkh-sec-head { padding: 10px 10px; }
    .bkh-sec-title { font-size: 13px; }
    .bkh-chip { padding: 6px 10px; font-size: 11px; }
    .bkh-label { font-size: 12px; }
    .bkh-input, .bkh-select { font-size: 12px; padding: 6px 8px; }
    .bkh-desc { font-size: 11px; }
    .bkh-log { max-height: 140px; }
}
`;
        document.head.appendChild(style);
    }

    // ==================== 数据获取 ====================
    /** 获取活动数据（activity_get 返回体） */
    async function fetchActivityData() {
        const res = await sendGameCommand('activity_get', {});
        return res;
    }

    /** 获取角色数据（role_getroleinfo 返回体） */
    async function fetchRoleData() {
        const res = await sendGameCommand('role_getroleinfo', {});
        const role = pick(res, ['role', 'roleInfo']) || res;
        return role;
    }

    /** 读取角色物品数量（兼容对象/Map/数组结构） */
    function getItemCount(items, itemId) {
        if (!items) return 0;
        if (Array.isArray(items)) {
            const found = items.find(it => Number(it.id ?? it.itemId) === itemId);
            if (!found) return 0;
            return Number(found.num ?? found.count ?? found.quantity ?? 0);
        }
        const node = getFromContainer(items, itemId);
        if (node == null) return 0;
        if (typeof node === 'number') return node;
        if (typeof node === 'object') return Number(node.num ?? node.count ?? node.quantity ?? 0);
        return Number(node) || 0;
    }

    // ==================== 核心任务实现 ====================

    /** 0) 查看现有消耗活动数据（只读，不执行任何消耗） */
    const runViewActivityData = async () => {
        stopFlag.value = false;
        setRunning(true);
        try {
            logMessage('获取活动数据...', 'info');
            const actBody = await fetchActivityData();
            const role = await fetchRoleData();

            const activityData = extractActivityMap(actBody);
            if (!activityData) {
                logMessage('未读到消耗活动数据（活动未开启或结构异常）', 'warning');
                showTip('未读到活动数据', 'warning');
                return;
            }
            const progressList = calculateProgressList(activityData);

            // 解析活动 ID
            const ids = resolveConsumeActivityIds(actBody);
            const shop = resolveExchangeShop(actBody);
            const milestoneId = resolveMilestoneActivityId(actBody, shop.activityId);
            logMessage(`活动ID: 消耗=${ids.consumeActivityId || '?'} 免费=${ids.freeActivityId || '?'} 兑换商店=${shop.activityId || '?'} 里程碑=${milestoneId || '?'}`, 'info');

            // 各任务进度
            const items = role && (role.items || role.itemList) || {};
            const diamond = Number((role && role.diamond) || 0);
            for (const p of progressList) {
                const maxT = getMaxTarget(p.id);
                const status = p.isCompleted ? '已满' : `${formatNum(p.current)}/${formatNum(maxT)}（还差${formatNum(Math.max(0, maxT - p.current))}）`;
                logMessage(`[${p.name}] ${status}`, p.isCompleted ? 'success' : 'info');
            }

            // 资源库存
            const chests = CHEST_PRIORITY.map(c => `${c.name.replace('宝箱', '')}${formatNum(getItemCount(items, c.id))}`).join(' ');
            logMessage(`宝箱: ${chests} | 钻石宝箱 ${formatNum(getItemCount(items, 2005))}`, 'info');
            logMessage(`招募令 ${formatNum(getItemCount(items, 1001))} | 鱼竿 ${formatNum(getItemCount(items, 1011))} | 黄金鱼竿 ${formatNum(getItemCount(items, 1012))} | 金砖 ${formatNum(diamond)}`, 'info');
            logMessage(`消耗道具: 普通${formatNum(getItemCount(items, 5261))} 金${formatNum(getItemCount(items, 5262))} 可开${formatNum(getItemCount(items, 5279))} 活动金${formatNum(getItemCount(items, 5280))}`, 'info');

            showTip('活动数据已刷新', 'success');
        } catch (e) {
            logMessage(`查看活动数据异常: ${e.message}`, 'error');
            showTip('查看活动数据出错', 'error');
        } finally {
            setRunning(false);
            resetProgress();
        }
    };

    /** 分批执行命令（每批10个，含 400340 限流重试；singleFill=true 时余数逐个补齐，如招募 recruitNumber 只支持 1 或 10） */
    const executeBatchCmd = async (cmd, getParams, totalQty, label, delay, singleFill = false) => {
        const batchSize = 10;
        const batches = Math.floor(totalQty / batchSize);
        const remainder = totalQty % batchSize;
        let executed = 0;
        const MAX_RETRIES = 3;

        const sendWithRetry = async (qty) => {
            for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
                try {
                    await sendGameCommand(cmd, getParams(qty));
                    return;
                } catch (e) {
                    if (/400340/.test(String(e && e.message || '')) && attempt < MAX_RETRIES) {
                        logMessage(`⚠️ ${label}服务器限流(400340)，等待10秒后重试(${attempt + 1}/${MAX_RETRIES})...`, 'warning');
                        await sleep(10000);
                        continue;
                    }
                    throw e;
                }
            }
        };

        for (let i = 0; i < batches; i++) {
            if (stopFlag.value) throw new Error('用户停止');
            await sendWithRetry(batchSize);
            executed += batchSize;
            logMessage(`${label}${batchSize}个 (${executed}/${totalQty})`, 'info');
            if (delay > 0) await sleep(delay);
        }
        if (remainder > 0) {
            if (singleFill) {
                // 逐个补齐（招募等命令单次只支持 1 或 10）
                for (let i = 0; i < remainder; i++) {
                    if (stopFlag.value) throw new Error('用户停止');
                    await sendWithRetry(1);
                    executed += 1;
                    logMessage(`${label}1个 (${executed}/${totalQty})`, 'info');
                    if (delay > 0) await sleep(delay);
                }
            } else {
                if (stopFlag.value) throw new Error('用户停止');
                await sendWithRetry(remainder);
                executed += remainder;
                logMessage(`${label}${remainder}个 (${executed}/${totalQty})`, 'info');
            }
        }
    };

    /** 1) 一键消耗活动：招募 + 宝箱 + 钓鱼 + 金砖 + 钻石宝箱（onlyPlat=只开铂金，fishTarget=鱼竿目标，goldTier=金砖目标档位，0=满档，openDiamond=开钻石宝箱） */
    const runConsumeActivity = async (delay, onlyPlat = false, fishTarget = 0, goldTier = 0, openDiamond = false) => {
        stopFlag.value = false;
        setRunning(true);
        try {
            logMessage('获取活动数据...', 'info');
            const actBody = await fetchActivityData();
            const role = await fetchRoleData();
            await sleep(delay);

            const activityData = extractActivityMap(actBody);
            if (!activityData) {
                logMessage('未读到消耗活动数据（活动未开启或结构异常）', 'warning');
                showTip('未读到活动数据', 'warning');
                return;
            }
            let progressList = calculateProgressList(activityData);

            const summary = progressList.map(p => {
                const maxT = getMaxTarget(p.id);
                return `${p.name}(${p.isCompleted ? '已满' : formatNum(p.current) + '/' + formatNum(maxT)})`;
            }).join(' | ');
            logMessage(`当前进度: ${summary}`, 'info');

            const items = role && (role.items || role.itemList) || {};

            // ---- 招募（任务1）----
            const RECRUIT_BATCH = 1000;
            let recruitTotalUsed = 0;
            let recruitProg = progressList.find(p => p.id === 1);
            let recruitNoProgress = 0; // 防卡死：连续无进展计数
            while (recruitProg && !recruitProg.isCompleted && !stopFlag.value) {
                const maxTarget = getMaxTarget(1);
                const gap = maxTarget - recruitProg.current;
                if (gap <= 0) break;
                // 每轮重新读取招募令最新数量，避免用超或卡死
                let available = 0;
                try {
                    const freshRole = await fetchRoleData();
                    available = getItemCount(freshRole && (freshRole.items || freshRole.itemList), 1001);
                } catch (e) { available = getItemCount(items, 1001); }
                const thisRound = Math.min(gap, available, RECRUIT_BATCH);
                if (thisRound <= 0) {
                    if (recruitTotalUsed === 0) logMessage(`[招募] 招募令不足（需${formatNum(gap)}，有${formatNum(available)}），跳过`, 'warning');
                    break;
                }
                logMessage(`[招募] 当前${formatNum(recruitProg.current)}，目标${formatNum(maxTarget)}，差${formatNum(gap)}，可用${formatNum(available)}，本轮${formatNum(thisRound)}`, 'info');
                const before = recruitProg.current;
                try {
                    await executeBatchCmd('hero_recruit', (qty) => ({ recruitType: 1, recruitNumber: qty, byClub: false }), thisRound, '招募', delay, true);
                    recruitTotalUsed += thisRound;
                } catch (e) {
                    if (e.message === '用户停止') throw e;
                    logMessage(`[招募] 失败: ${e.message}`, 'warning');
                    break;
                }
                // 刷新进度
                await sleep(500);
                try {
                    const act = await fetchActivityData();
                    const nextList = calculateProgressList(extractActivityMap(act) || activityData);
                    if (nextList && nextList.length > 0) progressList = nextList;
                } catch (e) { }
                recruitProg = progressList.find(p => p.id === 1);
                // 防卡死：进度未增长则计数，连续 3 次无进展停止
                if (recruitProg && recruitProg.current <= before) {
                    recruitNoProgress++;
                    if (recruitNoProgress >= 3) {
                        logMessage(`[招募] 连续 ${recruitNoProgress} 次进度无变化，停止招募`, 'warning');
                        break;
                    }
                } else {
                    recruitNoProgress = 0;
                }
            }
            if (recruitTotalUsed > 0) logMessage(`[招募] 共完成 x${recruitTotalUsed}`, 'success');

            // ---- 宝箱（任务2）循环开箱（抽成函数，可在钓鱼后再次调用以补全）----
            const runChestLoop = async () => {
                let chestProg = progressList.find(p => p.id === 2);
                if (chestProg && !chestProg.isCompleted) {
                    logMessage(`[宝箱] 开始循环开箱 (当前${formatNum(chestProg.current)}分)${onlyPlat ? '，仅开铂金宝箱' : ''}`, 'info');
                    let round = 0, totalOpened = 0, totalPoints = 0;
                    const MAX_ROUNDS = 50;
                    // 只开铂金时，计划来源仅剩铂金宝箱（2004）
                    const priority = onlyPlat ? CHEST_PRIORITY.filter(c => c.id === 2004) : CHEST_PRIORITY;
                    let chestNoProgress = 0; // 防卡死：连续无进展计数
                    let curItems = items;
                    while (round < MAX_ROUNDS && !stopFlag.value) {
                        round++;
                        chestProg = progressList.find(p => p.id === 2);
                        if (!chestProg || chestProg.isCompleted) break;
                        const pointGap = getMaxTarget(2) - chestProg.current;
                        if (pointGap <= 0) break;

                        // 每轮重新读取宝箱真实数量，避免按旧库存一直循环开箱
                        try {
                            const fr = await fetchRoleData();
                            if (fr && (fr.items || fr.itemList)) curItems = fr.items || fr.itemList;
                        } catch (e) { }

                        // 计算本轮开箱计划
                        const plan = [];
                        let rem = pointGap;
                        for (const chest of priority) {
                            if (rem <= 0) break;
                            const available = getItemCount(curItems, chest.id);
                            if (available <= 0) continue;
                            const availableRound = Math.floor(available / 10) * 10;
                            if (availableRound <= 0) continue;
                            const needed = Math.ceil(rem / chest.points);
                            let useCount;
                            if (chest.id === 2001) useCount = Math.min(Math.ceil(needed / 10) * 10, availableRound);
                            else useCount = Math.min(Math.floor(needed / 10) * 10, availableRound);
                            if (useCount <= 0) continue;
                            plan.push({ typeId: chest.id, name: chest.name, qty: useCount, points: chest.points });
                            rem -= useCount * chest.points;
                        }
                        if (plan.length === 0) {
                            logMessage(`[宝箱] ${onlyPlat ? '铂金宝箱' : '宝箱'}不足（${priority.map(c => `${c.name}${formatNum(getItemCount(curItems, c.id))}`).join('/')}），还剩${formatNum(pointGap)}分`, 'warning');
                            break;
                        }
                        const planDesc = plan.map(c => `${c.name}x${c.qty}`).join(' + ');
                        logMessage(`[宝箱] 第${round}轮: 差${formatNum(pointGap)}分 → ${planDesc}`, 'info');

                        let roundOpened = 0;
                        for (const chest of plan) {
                            if (stopFlag.value) break;
                            try {
                                await executeBatchCmd('item_openbox', (qty) => ({ itemId: chest.typeId, number: qty }), chest.qty, `开${chest.name}`, delay);
                                roundOpened += chest.qty;
                                totalOpened += chest.qty;
                                totalPoints += chest.qty * chest.points;
                            } catch (e) {
                                if (e.message === '用户停止') throw e;
                                logMessage(`开${chest.name}失败: ${e.message}`, 'warning');
                            }
                        }
                        // 领取宝箱积分奖励
                        try { await sendGameCommand('item_batchclaimboxpointreward', {}); } catch (e) { }
                        await sleep(500);
                        // 刷新进度
                        const before = chestProg.current;
                        try {
                            const act = await fetchActivityData();
                            const nextList = calculateProgressList(extractActivityMap(act) || activityData);
                            if (nextList && nextList.length > 0) progressList = nextList;
                        } catch (e) { }
                        const newChest = progressList.find(p => p.id === 2);
                        if (!newChest || newChest.isCompleted) { logMessage('[宝箱] 已达满档', 'success'); break; }
                        const newGap = getMaxTarget(2) - newChest.current;
                        logMessage(`[宝箱] 进度 ${formatNum(newChest.current)}/${formatNum(getMaxTarget(2))}，还差${formatNum(newGap)}分`, 'info');
                        if (newGap <= 0) break;
                        if (roundOpened === 0) { logMessage('🛑 本轮开箱全部失败（限流/不足），停止开箱', 'warning'); break; }
                        // 防卡死：进度未增长则计数，连续 3 次无进展停止
                        if (newChest.current <= before) {
                            chestNoProgress++;
                            if (chestNoProgress >= 3) { logMessage(`[宝箱] 连续 ${chestNoProgress} 次进度无变化，停止开箱`, 'warning'); break; }
                        } else {
                            chestNoProgress = 0;
                        }
                    }
                    try { await sendGameCommand('item_batchclaimboxpointreward', {}); } catch (e) { }
                    logMessage(`[宝箱] 完成：共${round}轮，开${totalOpened}个，累计${formatNum(totalPoints)}分`, 'success');
                } else if (chestProg && chestProg.isCompleted) {
                    logMessage('[宝箱] 已达满档，跳过', 'info');
                }
            };
            // 首次宝箱循环
            await runChestLoop();

            // ---- 钻石宝箱（任务3，开箱获得钻石/金砖，先开以提供后续钓鱼所需金砖）----
            if (openDiamond && !stopFlag.value) {
                await openDiamondBoxCore(delay);
            }

            // ---- 金砖（任务5，用钻石[金砖]买黄金鱼竿消耗）----
            const GOLD_PRICE = 600; // 每根黄金鱼竿 = 600 金砖消耗
            let goldProg = progressList.find(p => p.id === 5);
            if (goldProg && !goldProg.isCompleted && goldTier > 0) {
                const goldTarget = goldTier;
                const gap = Math.max(0, goldTarget - goldProg.current);
                if (gap > 0) {
                    // 钻石宝箱开箱后钻石（diamond）可能已变化，重新读取最新余额
                    let diamond = Number((role && role.diamond) || 0);
                    try {
                        const fr = await fetchRoleData();
                        diamond = Number((fr && fr.diamond) || diamond);
                    } catch (e) { }
                    const rodNeeded = Math.ceil(gap / GOLD_PRICE);
                    const cost = rodNeeded * GOLD_PRICE;
                    logMessage(`[金砖] 已消耗${formatNum(goldProg.current)}，目标${formatNum(goldTarget)}，还需${formatNum(gap)}，需买${rodNeeded}根鱼竿（约${formatNum(cost)}💎，余额${formatNum(diamond)}💎）`, 'info');
                    if (diamond >= cost) {
                        try {
                            await sendGameCommand('system_buyitem', { itemId: 1012, buyNum: rodNeeded });
                            logMessage(`[金砖] 购买黄金鱼竿 x${rodNeeded} 成功（消耗约${formatNum(cost)}💎）`, 'success');
                        } catch (e) {
                            if (e.message === '用户停止') throw e;
                            logMessage(`[金砖] 购买鱼竿失败: ${e.message}`, 'warning');
                        }
                    } else {
                        logMessage(`[金砖] 金砖不足（需${formatNum(cost)}💎，余额${formatNum(diamond)}💎），跳过`, 'warning');
                    }
                } else {
                    logMessage(`[金砖] 已达成目标档位 ${formatNum(goldTarget)}，跳过`, 'info');
                }
            } else if (goldProg && goldProg.isCompleted) {
                logMessage('[金砖] 已达满档，跳过', 'info');
            } else if (goldProg && !goldProg.isCompleted && !(goldTier > 0)) {
                logMessage(`[金砖] 当前${formatNum(goldProg.current)}/${formatNum(getMaxTarget(5))}（未选择档位，跳过）`, 'info');
            }

            // ---- 钓鱼（任务5，用金砖买的黄金鱼竿消耗）----
            let fishProg = progressList.find(p => p.id === 3);
            if (fishProg && !fishProg.isCompleted) {
                // 鱼竿目标：未选档位时默认 750，避免用超
                const fishGoal = fishTarget > 0 ? fishTarget : 750;
                const gap = Math.max(0, fishGoal - fishProg.current);
                if (gap > 0) {
                    logMessage(`[钓鱼] 黄金鱼竿 已消耗${formatNum(fishProg.current)}，目标${formatNum(fishGoal)}，还需${formatNum(gap)}`, 'info');
                    // 先领取金鱼竿
                    try { await sendGameCommand('artifact_exchange', {}); logMessage('[钓鱼] 金鱼竿领取成功', 'success'); }
                    catch (e) { if (!/400180/.test(String(e && e.message || ''))) logMessage(`[钓鱼] 金鱼竿领取失败: ${e.message}，继续钓鱼`, 'warning'); }
                    await sleep(delay);
                    const freshRole = await fetchRoleData();
                    const freshItems = freshRole && (freshRole.items || freshRole.itemList) || {};
                    const rodCount = getItemCount(freshItems, 1012);
                    const fishCount = Math.min(gap, rodCount);
                    if (fishCount > 0) {
                        logMessage(`[钓鱼] 黄金鱼竿库存${formatNum(rodCount)}，执行${formatNum(fishCount)}次（仅补差额，避免用超）`, 'info');
                        try {
                            await executeBatchCmd('artifact_lottery', (qty) => ({ type: 2, lotteryNumber: qty, newFree: true }), fishCount, '钓鱼', delay);
                            logMessage(`[钓鱼] 完成 x${fishCount}`, 'success');
                        } catch (e) {
                            if (e.message === '用户停止') throw e;
                            logMessage(`[钓鱼] 失败: ${e.message}`, 'warning');
                        }
                    } else {
                        logMessage(`[钓鱼] 黄金鱼竿不足（需${formatNum(gap)}，有${formatNum(rodCount)}），跳过`, 'warning');
                    }
                }
            } else if (fishProg && fishProg.isCompleted) {
                logMessage('[钓鱼] 已达满档，跳过', 'info');
            }

            // ---- 钓鱼后刷新宝箱条件，若宝箱未满足则继续完成宝箱任务 ----
            if (!stopFlag.value) {
                // 重新拉取最新活动进度，确保基于钓鱼后的真实宝箱状态判断
                try {
                    const act = await fetchActivityData();
                    const nextList = calculateProgressList(extractActivityMap(act) || activityData);
                    if (nextList && nextList.length > 0) progressList = nextList;
                } catch (e) { }
                const chestAfterFish = progressList.find(p => p.id === 2);
                if (chestAfterFish && !chestAfterFish.isCompleted) {
                    logMessage('[宝箱] 钓鱼后刷新条件，宝箱未满足，继续完成宝箱任务', 'info');
                    await runChestLoop();
                } else {
                    logMessage('[宝箱] 钓鱼后检查：宝箱已满足，无需补充', 'info');
                }
            }

            // ---- 盐罐（任务4，无法自动执行，仅提示）----
            const torchProg = progressList.find(p => p.id === 4);
            logMessage(`[盐罐] ${torchProg?.isCompleted ? '已满' : formatNum(torchProg?.current || 0) + '/' + formatNum(getMaxTarget(4))}（需手动完成）`, 'info');

            if (stopFlag.value) { logMessage('消耗活动已停止', 'warning'); showTip('已停止', 'warning'); }
            else { logMessage('消耗活动执行完成', 'success'); showTip('消耗活动完成!', 'success'); }
        } catch (e) {
            if (e.message === '用户停止') { logMessage('已停止', 'warning'); showTip('已停止', 'warning'); }
            else { logMessage(`消耗活动异常: ${e.message}`, 'error'); showTip('消耗活动出错', 'error'); }
        } finally {
            setRunning(false);
            resetProgress();
        }
    };

    /** 钻石宝箱开箱核心逻辑（不管理 setRunning/stopFlag，供独立按钮与一键消耗活动复用） */
    const openDiamondBoxCore = async (delay) => {
        const DIAMOND_BOX_ID = 2005;
        const BATCH_SIZE = 10; // 每次开 10 个
        logMessage('[钻石宝箱] 开始开启钻石宝箱...', 'info');
        const fr = await fetchRoleData();
        const frItems = fr && (fr.items || fr.itemList) || {};
        let remaining = getItemCount(frItems, DIAMOND_BOX_ID);
        if (remaining <= 0) {
            logMessage('[钻石宝箱] 没有钻石宝箱，跳过', 'info');
            return 0;
        }
        logMessage(`[钻石宝箱] 拥有 ${formatNum(remaining)} 个，开始开启（10 个一批，个位数逐个开）`, 'info');
        let opened = 0;
        while (remaining > 0 && !stopFlag.value) {
            // 余量 ≥10 时一次开 10 个；剩下个位数时逐个开
            const num = remaining >= BATCH_SIZE ? BATCH_SIZE : 1;
            try {
                await sendGameCommand('item_openbox', { itemId: DIAMOND_BOX_ID, number: num, index: 0 });
                opened += num;
                remaining -= num;
                logMessage(`[钻石宝箱] 开启 x${num} 成功（累计 ${formatNum(opened)}，剩余 ${formatNum(remaining)}）`, 'success');
            } catch (e) {
                if (e.message === '用户停止') throw e;
                logMessage(`[钻石宝箱] 开启失败: ${e.message}`, 'warning');
                break;
            }
            await sleep(delay);
        }
        logMessage(`[钻石宝箱] 完成：共开启 ${formatNum(opened)} 个`, 'success');
        return opened;
    };

    /** 单独开钻石宝箱（itemId 2005，不计积分，开箱获得钻石） */
    const runOpenDiamondBox = async (delay) => {
        stopFlag.value = false;
        setRunning(true);
        try {
            const opened = await openDiamondBoxCore(delay);
            if (stopFlag.value) { showTip('已停止', 'warning'); }
            else if (opened > 0) { showTip('钻石宝箱开启完成!', 'success'); }
            else { showTip('没有钻石宝箱', 'info'); }
        } catch (e) {
            if (e.message === '用户停止') { logMessage('已停止', 'warning'); showTip('已停止', 'warning'); }
            else { logMessage(`[钻石宝箱] 异常: ${e.message}`, 'error'); showTip('钻石宝箱开启出错', 'error'); }
        } finally {
            setRunning(false);
            resetProgress();
        }
    };

    /** 开指定 itemId 的活动道具（item_openpack；qty=0 时开全部） */
    const runUseActivityItem = async (delay, itemId, qty = 0) => {
        stopFlag.value = false;
        setRunning(true);
        try {
            const id = Number(itemId);
            if (!id || isNaN(id)) { showTip('请输入有效的道具ID', 'error'); return; }
            logMessage(`[开道具] 查询道具 ${id} 数量...`, 'info');
            const fr = await fetchRoleData();
            const frItems = fr && (fr.items || fr.itemList) || {};
            const total = getItemCount(frItems, id);
            if (total <= 0) {
                logMessage(`[开道具] 没有道具 ${id}，跳过`, 'warning');
                showTip('没有该道具', 'warning');
                return;
            }
            const useQty = qty > 0 ? Math.min(qty, total) : total;
            // 助威道具（消耗活动）必须用 autumn_useitem 消耗（参数 itemNum，单次上限 3000，使用后需等约10分钟冷却）；
            // 默认ID 5278，并读取项目保存的 consume_cheer_item_id 以兼容自定义助威道具ID。
            // 普通/金/活动金等活动道具用 item_consume 消耗；可打开类道具（如 5279）用 item_openpack 开箱。
            let cheerId = 5278;
            try { const cid = Number(localStorage.getItem('consume_cheer_item_id')); if (cid > 0) cheerId = cid; } catch (e) { }
            const CHEER_ITEMS = new Set([5278, cheerId]);
            const CONSUME_ITEMS = new Set([5261, 5262, 5280]);
            let cmd, getParams, BATCH;
            if (CHEER_ITEMS.has(id)) {
                cmd = 'autumn_useitem';
                getParams = (num) => ({ itemNum: num });
                BATCH = 3000;
            } else if (CONSUME_ITEMS.has(id)) {
                cmd = 'item_consume';
                getParams = (num) => ({ itemId: id, quantity: num });
                BATCH = 3000;
            } else {
                cmd = 'item_openpack';
                getParams = (num) => ({ itemId: id, number: num, index: 0 });
                BATCH = 999;
            }
            logMessage(`[开道具] 拥有 ${formatNum(total)} 个，本次开 ${formatNum(useQty)} 个（指令 ${cmd}，单批≤${BATCH}）`, 'info');
            let remaining = useQty, opened = 0;
            while (remaining > 0 && !stopFlag.value) {
                const num = Math.min(remaining, BATCH);
                try {
                    await sendGameCommand(cmd, getParams(num));
                    opened += num;
                    remaining -= num;
                    logMessage(`[开道具] 开 x${num} 成功（累计 ${formatNum(opened)}，剩余 ${formatNum(remaining)}）`, 'success');
                } catch (e) {
                    if (e.message === '用户停止') throw e;
                    const msg = String(e && e.message || '');
                    if (/3200020/.test(msg)) logMessage(`[开道具] 道具 ${id} 已领取过`, 'info');
                    else if (/冷却|cool|wait|10\s*分/i.test(msg)) {
                        logMessage(`[开道具] 助威冷却中，需等待约10分钟后再试（本次已消耗 ${formatNum(opened)}）`, 'warning');
                    }
                    else logMessage(`[开道具] 失败: ${msg}`, 'warning');
                    break;
                }
                await sleep(delay);
            }
            if (stopFlag.value) { logMessage('[开道具] 已停止', 'warning'); showTip('已停止', 'warning'); }
            else { logMessage(`[开道具] 完成：共开 ${formatNum(opened)} 个`, 'success'); showTip('开道具完成!', 'success'); }
        } catch (e) {
            if (e.message === '用户停止') { logMessage('已停止', 'warning'); showTip('已停止', 'warning'); }
            else { logMessage(`[开道具] 异常: ${e.message}`, 'error'); showTip('开道具出错', 'error'); }
        } finally {
            setRunning(false);
            resetProgress();
        }
    };

    /** 2) 一键领取奖励：免费道具 + 档位奖励 + 里程碑奖励 */
    const runClaimRewards = async (delay, claimMilestone = true) => {
        stopFlag.value = false;
        setRunning(true);
        const CLAIM_STEP = Math.max(100, Number(delay) || 150);
        try {
            logMessage('获取活动数据...', 'info');
            const actBody = await fetchActivityData();
            const resolved = resolveConsumeActivityIds(actBody);
            const milestoneInfo = resolveMilestoneActivityId(actBody, null);
            const consumeId = resolved.consumeActivityId;
            const freeActivityId = resolved.freeActivityId;
            const freeGoodsId = resolved.freeGoodsId;
            const milestoneId = milestoneInfo;

            if (!consumeId && !freeActivityId) {
                logMessage(`未解析到消耗活动数据（活动条目: ${resolved.entryKeys.slice(0, 10).join(',') || '无'}）`, 'warning');
                showTip('未找到活动数据', 'warning');
                return;
            }
            logMessage(`消耗活动ID: ${consumeId}，免费道具ID: ${freeActivityId}，里程碑ID: ${milestoneId}`, 'info');

            // 1. 免费道具
            if (freeActivityId && freeGoodsId) {
                logMessage(`领取免费道具 (goodsId: ${freeGoodsId})...`, 'info');
                try {
                    await sendGameCommand('activity_commonbuygoods', { goodsId: freeGoodsId, num: 1 });
                    logMessage('免费道具领取成功', 'success');
                } catch (e) {
                    const msg = String(e && e.message || '');
                    if (/700010|1100010|already/.test(msg)) logMessage('免费道具已领取过', 'info');
                    else logMessage(`免费道具领取失败: ${msg}`, 'warning');
                }
                await sleep(CLAIM_STEP);
            } else {
                logMessage('无免费道具活动，跳过', 'info');
            }

            // 2. 档位奖励 1~100 档
            let claimed = 0, skipped = 0;
            const claimedIds = [], failedItems = [];
            if (consumeId) {
                for (let missionId = 1; missionId <= 100; missionId++) {
                    if (stopFlag.value) break;
                    try {
                        await sendGameCommand('activity_claimtaskreward', { activityId: consumeId, missionId });
                        claimed++;
                        claimedIds.push(missionId);
                    } catch (e) {
                        const msg = String(e && e.message || '');
                        if (isMilestoneSkipError(msg)) skipped++;
                        else { failedItems.push({ missionId, msg }); logMessage(`第${missionId}档领取失败: ${msg}`, 'warning'); }
                    }
                    if (missionId % 20 === 0) {
                        updateProgress(missionId, 100, '领取档位');
                        logMessage(`档位进度 ${missionId}/100（成功${claimed}，跳过${skipped}，失败${failedItems.length}）`, 'info');
                    }
                    await sleep(CLAIM_STEP);
                }
                logMessage(`档位领取完成: 成功${claimed}档，跳过${skipped}档，失败${failedItems.length}档`, failedItems.length > 0 ? 'warning' : 'success');
            }

            // 3. 里程碑奖励
            let milestoneClaimed = 0;
            if (milestoneId && claimMilestone) {
                for (let i = 0; i < MILESTONE_CLAIM_MAX_TIMES; i++) {
                    if (stopFlag.value) break;
                    try {
                        await sendGameCommand('activity_claimmilestone', { activityId: milestoneId });
                        milestoneClaimed++;
                        await sleep(CLAIM_STEP);
                    } catch (e) {
                        const msg = String(e && e.message || '');
                        const notReached = isMilestoneNotReachedError(msg);
                        if (notReached || isMilestoneSkipError(msg)) {
                            if (milestoneClaimed === 0) logMessage(`里程碑奖励: ${notReached ? '当前未达标' : '暂无可领取'}`, 'info');
                            break;
                        }
                        logMessage(`里程碑奖励失败: ${msg}`, 'warning');
                        break;
                    }
                }
                if (milestoneClaimed > 0) logMessage(`里程碑奖励领取成功 x${milestoneClaimed}`, 'success');
            }

            if (stopFlag.value) { logMessage('领取已停止', 'warning'); showTip('已停止', 'warning'); }
            else { logMessage('奖励领取完成', 'success'); showTip('领取完成!', 'success'); }
        } catch (e) {
            if (e.message === '用户停止') { logMessage('已停止', 'warning'); showTip('已停止', 'warning'); }
            else { logMessage(`领取异常: ${e.message}`, 'error'); showTip('领取出错', 'error'); }
        } finally {
            setRunning(false);
            resetProgress();
        }
    };

    /** 2.1) 单独领取里程碑进度奖励（activity_claimmilestone），可独立执行 */
    const runClaimMilestone = async (delay) => {
        stopFlag.value = false;
        setRunning(true);
        const STEP = Math.max(100, Number(delay) || 150);
        try {
            logMessage('获取活动数据...', 'info');
            const actBody = await fetchActivityData();
            const milestoneId = resolveMilestoneActivityId(actBody, null);
            if (!milestoneId) {
                logMessage('未识别到里程碑活动ID，跳过里程碑领取', 'info');
                showTip('未找到里程碑活动', 'warning');
                return;
            }
            logMessage(`里程碑活动ID: ${milestoneId}`, 'info');
            let milestoneClaimed = 0;
            for (let i = 0; i < MILESTONE_CLAIM_MAX_TIMES; i++) {
                if (stopFlag.value) break;
                try {
                    await sendGameCommand('activity_claimmilestone', { activityId: milestoneId });
                    milestoneClaimed++;
                    await sleep(STEP);
                } catch (e) {
                    const msg = String(e && e.message || '');
                    const notReached = isMilestoneNotReachedError(msg);
                    if (notReached || isMilestoneSkipError(msg)) {
                        if (milestoneClaimed === 0) logMessage(`里程碑奖励: ${notReached ? '当前未达标' : '暂无可领取'}`, 'info');
                        break;
                    }
                    logMessage(`里程碑奖励失败: ${msg}`, 'warning');
                    break;
                }
            }
            if (milestoneClaimed > 0) logMessage(`里程碑奖励领取成功 x${milestoneClaimed}`, 'success');
            if (stopFlag.value) { logMessage('领取已停止', 'warning'); showTip('已停止', 'warning'); }
            else { logMessage('里程碑领取完成', 'success'); showTip('里程碑领取完成!', 'success'); }
        } catch (e) {
            if (e.message === '用户停止') { logMessage('已停止', 'warning'); showTip('已停止', 'warning'); }
            else { logMessage(`里程碑领取异常: ${e.message}`, 'error'); showTip('领取出错', 'error'); }
        } finally {
            setRunning(false);
            resetProgress();
        }
    };

    /** 3) 兑换商店购买 */
    const runExchange = async (delay, selectedGoods) => {
        stopFlag.value = false;
        setRunning(true);
        try {
            if (!selectedGoods || selectedGoods.length === 0) { showTip('请至少选择一个商品', 'error'); return; }
            logMessage('获取兑换商店数据...', 'info');
            const actBody = await fetchActivityData();
            const shop = resolveExchangeShop(actBody);
            const exchangeId = shop.activityId;
            if (!exchangeId) {
                logMessage('未解析到兑换商店（活动未开启或结构异常）', 'warning');
                showTip('未找到兑换商店', 'warning');
                return;
            }
            logMessage(`兑换商店ID: ${exchangeId}`, 'info');
            let ok = 0, fail = 0;
            for (const suffix of selectedGoods) {
                if (stopFlag.value) break;
                const goodsDef = EXCHANGE_GOODS_FALLBACK.find(g => g.index === suffix);
                const goodsId = resolveExchangeGoodsId(shop, Number(suffix));
                if (!goodsId) { logMessage(`商品序号${suffix} 未能解析 goodsId，跳过`, 'warning'); fail++; continue; }
                const name = goodsDef ? goodsDef.name : `商品${suffix}`;
                const maxCount = goodsDef ? goodsDef.maxCount : 1;
                try {
                    await sendGameCommand('activity_exchange', { activityId: exchangeId, goodsId, quantity: Math.min(1, maxCount) });
                    ok++;
                    logMessage(`兑换成功: ${name}`, 'success');
                } catch (e) {
                    fail++;
                    logMessage(`兑换失败 ${name}: ${e.message}`, 'warning');
                }
                await sleep(Math.max(100, Number(delay) || 150));
            }
            logMessage(`兑换完成：成功${ok}项，失败${fail}项`, 'success');
            showTip('兑换完成!', 'success');
        } catch (e) {
            if (e.message === '用户停止') { logMessage('已停止', 'warning'); showTip('已停止', 'warning'); }
            else { logMessage(`兑换异常: ${e.message}`, 'error'); showTip('兑换出错', 'error'); }
        } finally {
            setRunning(false);
            resetProgress();
        }
    };

    // ==================== 面板构建 ====================
    function buildPanel() {
        if (_panelBuilt) return;
        _panelBuilt = true;
        ensureStyleSheet();

        let savedDelay = 300;
        try { savedDelay = Math.max(0, parseInt(localStorage.getItem(config.storageKeys.delay), 10) || 300); } catch (e) { }

        const panel = document.createElement('div');
        panel.id = 'consumeHelperPanel';
        panel.style.cssText = `
            position: fixed; top: ${config.position.panel.top}px; right: ${config.position.panel.right}px;
            width: ${computePanelWidth()}px; max-width: calc(100vw - 16px); box-sizing: border-box;
            overflow-y: auto; -webkit-overflow-scrolling: touch;
            backdrop-filter: blur(16px) saturate(160%);
            z-index: ${config.ui.zIndex} !important;
            display: none; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
            pointer-events: auto !important;
        `;
        mainPanel = panel;

        // 标题
        const header = document.createElement('div');
        header.className = 'bkh-head';
        const starIcon = createStarIcon(18);
        starIcon.style.flex = '0 0 auto';
        header.appendChild(starIcon);
        const title = document.createElement('h3');
        title.textContent = '肝王之王消耗活动助手';
        title.className = 'bkh-title';
        header.appendChild(title);

        const zoomWrap = document.createElement('div');
        zoomWrap.style.cssText = 'display:flex;align-items:center;gap:4px;flex:0 0 auto;';
        const btnMinus = document.createElement('span');
        btnMinus.textContent = 'A-';
        btnMinus.className = 'bkh-iconbtn';
        const btnPlus = document.createElement('span');
        btnPlus.textContent = 'A+';
        btnPlus.className = 'bkh-iconbtn';
        [btnMinus, btnPlus].forEach(el => zoomWrap.appendChild(el));
        bindRobustClick(btnMinus, () => setUserScale((userScaleOverride || 1) - 0.1), 'zoomOut');
        bindRobustClick(btnPlus, () => setUserScale((userScaleOverride || 1) + 0.1), 'zoomIn');
        header.appendChild(zoomWrap);

        const closeBtn = document.createElement('div');
        closeBtn.title = '关闭面板（Esc 也可关闭）';
        closeBtn.className = 'bkh-iconbtn bkh-iconbtn-close';
        closeBtn.appendChild(createCloseIcon(13));
        const hidePanel = () => { panel.style.display = 'none'; _panelVisible = false; };
        hidePanelFn = hidePanel;
        bindRobustClick(closeBtn, hidePanel, 'closeBtn');
        header.appendChild(closeBtn);
        panel.appendChild(header);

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

        // 分区0：查看活动数据
        container.appendChild(createCollapsibleSection('查看活动数据', (body) => {
            const desc = document.createElement('div');
            desc.className = 'bkh-desc';
            desc.textContent = '读取当前消耗活动进度与库存（只读，不执行任何消耗）';
            body.appendChild(desc);
            const btn = createButton('查看活动数据', async () => {
                if (!guardBusy()) return;
                await runViewActivityData();
            }, false);
            const row = document.createElement('div');
            row.className = 'bkh-btns';
            row.appendChild(btn);
            body.appendChild(row);
        }, true));

        // 分区0.5：开钻石宝箱 / 开道具
        container.appendChild(createCollapsibleSection('钻石宝箱 / 开道具', (body) => {
            const desc = document.createElement('div');
            desc.className = 'bkh-desc';
            desc.textContent = '单独开钻石宝箱，或添加多个道具 ID 批量开启（每个可设数量，0=全部），支持存入脚本';
            body.appendChild(desc);

            // 单独开钻石宝箱按钮
            const diamondBtn = createButton('单独开钻石宝箱', async () => {
                if (!guardBusy()) return;
                await runOpenDiamondBox(getDelay());
            }, true);
            const diamondRow = document.createElement('div');
            diamondRow.className = 'bkh-btns';
            diamondRow.appendChild(diamondBtn);
            body.appendChild(diamondRow);

            // 内置默认项（不出现在用户添加列表里）
            const KNOWN_DEFAULTS = new Set([5261, 5262, 5279, 5280, 2005]);
            // 开道具：支持多个 ID（含名称与数量），可存入脚本，点击批量开启
            const OPEN_ITEM_KEY = 'bkh_openItemIds';
            const openItemIds = [];
            // 载入：localStorage + 脚本内 USER_OPEN_ITEMS
            try {
                const saved = JSON.parse(localStorage.getItem(OPEN_ITEM_KEY) || '[]');
                if (Array.isArray(saved)) {
                    for (const o of saved) {
                        const nid = Number(typeof o === 'number' ? o : (o && o.id));
                        const nm = (o && o.name) ? String(o.name) : ('道具' + nid);
                        const nq = Number((o && o.qty) || 0);
                        if (nid && !KNOWN_DEFAULTS.has(nid) && !openItemIds.some(x => x.id === nid)) openItemIds.push({ id: nid, name: nm, qty: nq });
                    }
                }
            } catch (e) { }
            try {
                if (Array.isArray(USER_OPEN_ITEMS)) {
                    for (const o of USER_OPEN_ITEMS) {
                        const nid = Number(typeof o === 'number' ? o : (o && o.id));
                        const nm = (o && o.name) ? String(o.name) : ('道具' + nid);
                        const nq = Number((o && o.qty) || 0);
                        if (nid && !KNOWN_DEFAULTS.has(nid) && !openItemIds.some(x => x.id === nid)) openItemIds.push({ id: nid, name: nm, qty: nq });
                    }
                }
            } catch (e) { }
            const persistOpenItems = () => {
                try { localStorage.setItem(OPEN_ITEM_KEY, JSON.stringify(openItemIds)); } catch (e) { }
            };

            const openItemDesc = document.createElement('div');
            openItemDesc.className = 'bkh-sub';
            openItemDesc.textContent = '开道具（可添加多个 ID，每个可设数量，0=全部；数量实时显示，可存入脚本）';
            body.appendChild(openItemDesc);

            const openItemRow = document.createElement('div');
            openItemRow.className = 'bkh-setrow';
            openItemRow.style.flexWrap = 'wrap';
            const openItemLabels = {};
            const queryOpenItems = async () => {
                try {
                    const fr = await fetchRoleData();
                    const items = fr && (fr.items || fr.itemList) || {};
                    for (const it of openItemIds) {
                        const cnt = getItemCount(items, it.id);
                        const lbl = openItemLabels[it.id];
                        if (!lbl) continue;
                        lbl.text.textContent = `${it.name}: 拥有 ${formatNum(cnt)}`;
                        lbl.wrap.style.color = '#67c23a';
                    }
                } catch (e) { }
            };
            const removeOpenItem = (it, wrap) => {
                const idx = openItemIds.indexOf(it);
                if (idx >= 0) openItemIds.splice(idx, 1);
                if (wrap && wrap.parentNode) wrap.parentNode.removeChild(wrap);
                delete openItemLabels[it.id];
                persistOpenItems();
            };
            const addOpenItemLabel = (it) => {
                const wrap = document.createElement('span');
                wrap.className = 'bkh-sub';
                wrap.style.margin = '0 8px 4px 0';
                wrap.style.color = '#9AA8C7';
                wrap.style.display = 'inline-flex';
                wrap.style.alignItems = 'center';
                wrap.style.gap = '2px';
                const text = document.createElement('span');
                text.textContent = `${it.name}: -`;
                // 单独开此道具
                const openOne = createButton('开', async () => {
                    if (!guardBusy()) return;
                    await runUseActivityItem(getDelay(), it.id, it.qty || 0);
                    showTip(`已开 ${it.name}`, 'success');
                }, false);
                openOne.style.minHeight = '20px';
                openOne.style.fontSize = '10px';
                openOne.style.padding = '1px 6px';
                openOne.style.marginLeft = '4px';
                const del = document.createElement('span');
                del.textContent = '×';
                del.title = '删除';
                del.style.cursor = 'pointer';
                del.style.color = '#FCA5A5';
                del.style.fontWeight = '700';
                del.style.marginLeft = '2px';
                del.addEventListener('click', () => removeOpenItem(it, wrap));
                wrap.appendChild(text);
                wrap.appendChild(openOne);
                wrap.appendChild(del);
                openItemRow.appendChild(wrap);
                openItemLabels[it.id] = { wrap, text };
                return wrap;
            };
            for (const it of openItemIds) addOpenItemLabel(it);
            const refreshOpenBtn = createButton('刷新', () => { queryOpenItems(); }, false);
            refreshOpenBtn.style.minHeight = '24px';
            refreshOpenBtn.style.fontSize = '10px';
            refreshOpenBtn.style.padding = '3px 8px';
            openItemRow.appendChild(refreshOpenBtn);
            body.appendChild(openItemRow);

            // 添加行：道具ID + 名称 + 数量
            const openAddRow = document.createElement('div');
            openAddRow.className = 'bkh-setrow';
            openAddRow.style.marginTop = '4px';
            const openAddInput = document.createElement('input');
            openAddInput.type = 'number';
            openAddInput.placeholder = '道具ID';
            openAddInput.className = 'bkh-input';
            openAddInput.style.flex = '1';
            const openAddName = document.createElement('input');
            openAddName.type = 'text';
            openAddName.placeholder = '名称';
            openAddName.className = 'bkh-input';
            openAddName.style.flex = '1';
            const openAddQty = document.createElement('input');
            openAddQty.type = 'number';
            openAddQty.placeholder = '数量0=全部';
            openAddQty.value = '0';
            openAddQty.className = 'bkh-input';
            openAddQty.style.flex = '0 0 70px';
            const openAddBtn = createButton('添加', () => {
                const nid = Number(openAddInput.value);
                if (!nid || isNaN(nid)) { showTip('请输入有效道具ID', 'error'); return; }
                if (KNOWN_DEFAULTS.has(nid)) { showTip('该ID为内置项，无需添加', 'warning'); return; }
                if (openItemIds.some(x => x.id === nid)) { showTip('该ID已存在', 'warning'); return; }
                const nm = openAddName.value.trim() || ('道具' + nid);
                const nq = Math.max(0, Number(openAddQty.value) || 0);
                const it = { id: nid, name: nm, qty: nq };
                openItemIds.push(it);
                addOpenItemLabel(it);
                openAddInput.value = '';
                openAddName.value = '';
                openAddQty.value = '0';
                persistOpenItems();
                queryOpenItems();
            }, false);
            openAddBtn.style.minHeight = '26px';
            openAddBtn.style.fontSize = '10px';
            openAddBtn.style.padding = '4px 8px';
            // 复制配置：导出为可粘贴到脚本 USER_OPEN_ITEMS 的 JS 片段
            const openCopyBtn = createButton('复制配置', () => {
                const snippet = `USER_OPEN_ITEMS = ${JSON.stringify(openItemIds)};`;
                try {
                    if (navigator.clipboard && navigator.clipboard.writeText) {
                        navigator.clipboard.writeText(snippet).then(
                            () => showTip('配置已复制，粘贴到脚本 USER_OPEN_ITEMS 即可永久保存', 'success'),
                            () => { prompt('复制以下配置到脚本 USER_OPEN_ITEMS：', snippet); }
                        );
                    } else {
                        prompt('复制以下配置到脚本 USER_OPEN_ITEMS：', snippet);
                    }
                } catch (e) {
                    prompt('复制以下配置到脚本 USER_OPEN_ITEMS：', snippet);
                }
            }, false);
            openCopyBtn.style.minHeight = '26px';
            openCopyBtn.style.fontSize = '10px';
            openCopyBtn.style.padding = '4px 8px';
            openAddRow.appendChild(openAddInput);
            openAddRow.appendChild(openAddName);
            openAddRow.appendChild(openAddQty);
            openAddRow.appendChild(openAddBtn);
            openAddRow.appendChild(openCopyBtn);
            body.appendChild(openAddRow);

            // 批量开道具：依次开启列表中的每一项（若中途停止则结束）
            const openAllBtn = createButton('批量开道具', async () => {
                if (!guardBusy()) return;
                if (openItemIds.length === 0) { showTip('请先添加要开的道具ID', 'warning'); return; }
                for (const it of openItemIds) {
                    if (stopFlag.value) break;
                    await runUseActivityItem(getDelay(), it.id, it.qty || 0);
                    if (stopFlag.value) break;
                }
                showTip('批量开道具完成', 'success');
            }, true);
            const openAllRow = document.createElement('div');
            openAllRow.className = 'bkh-btns';
            openAllRow.appendChild(openAllBtn);
            body.appendChild(openAllRow);
            // 面板打开时按已存ID查询一次数量
            queryOpenItems();


        }, false));

        // 分区1：一键消耗活动
        container.appendChild(createCollapsibleSection('一键消耗活动', (body) => {
            const desc = document.createElement('div');
            desc.className = 'bkh-desc';
            desc.textContent = '自动完成招募、宝箱、钓鱼、金砖消耗任务，按已消耗进度补差额，避免用超';
            body.appendChild(desc);

            // 只开铂金宝箱 + 开钻石宝箱勾选
            const optRow = document.createElement('div');
            optRow.className = 'bkh-chips';
            const optLabel = document.createElement('label');
            optLabel.className = 'bkh-chip';
            const onlyPlatCb = document.createElement('input');
            onlyPlatCb.type = 'checkbox';
            optLabel.appendChild(onlyPlatCb);
            optLabel.appendChild(document.createTextNode('宝箱只开铂金宝箱'));
            optRow.appendChild(optLabel);
            const diamondLabel = document.createElement('label');
            diamondLabel.className = 'bkh-chip';
            const diamondCb = document.createElement('input');
            diamondCb.type = 'checkbox';
            diamondLabel.appendChild(diamondCb);
            diamondLabel.appendChild(document.createTextNode('开钻石宝箱'));
            optRow.appendChild(diamondLabel);
            body.appendChild(optRow);

            // 鱼竿目标档位
            const fishRow = document.createElement('div');
            fishRow.className = 'bkh-setrow';
            const fishLabel = document.createElement('span');
            fishLabel.textContent = '鱼竿档位';
            fishLabel.className = 'bkh-label';
            const fishSelect = document.createElement('select');
            fishSelect.className = 'bkh-select';
            const fishOpt0 = document.createElement('option');
            fishOpt0.value = '0';
            fishOpt0.textContent = '默认 750';
            fishSelect.appendChild(fishOpt0);
            (MISSION_TYPES[3] || []).forEach((v, i) => {
                const opt = document.createElement('option');
                opt.value = String(v);
                opt.textContent = `档${i + 1}（${formatNum(v)}）`;
                fishSelect.appendChild(opt);
            });
            fishRow.appendChild(fishLabel);
            fishRow.appendChild(fishSelect);
            body.appendChild(fishRow);

            // 金砖目标档位
            const goldRow = document.createElement('div');
            goldRow.className = 'bkh-setrow';
            const goldLabel = document.createElement('span');
            goldLabel.textContent = '金砖档位';
            goldLabel.className = 'bkh-label';
            const goldSelect = document.createElement('select');
            goldSelect.className = 'bkh-select';
            const goldOpt0 = document.createElement('option');
            goldOpt0.value = '0';
            goldOpt0.textContent = '不消耗（跳过）';
            goldSelect.appendChild(goldOpt0);
            (MISSION_TYPES[5] || []).forEach((v, i) => {
                const opt = document.createElement('option');
                opt.value = String(v);
                opt.textContent = `档${i + 1}（${formatNum(v)}）`;
                goldSelect.appendChild(opt);
            });
            goldRow.appendChild(goldLabel);
            goldRow.appendChild(goldSelect);
            body.appendChild(goldRow);

            const btn = createButton('一键消耗活动', async () => {
                if (!guardBusy()) return;
                await runConsumeActivity(getDelay(), onlyPlatCb.checked, Number(fishSelect.value) || 0, Number(goldSelect.value) || 0, diamondCb.checked);
            }, true);
            const row = document.createElement('div');
            row.className = 'bkh-btns';
            row.appendChild(btn);
            body.appendChild(row);
        }, true));

        // 分区2：一键领取奖励
        container.appendChild(createCollapsibleSection('一键领取奖励', (body) => {
            const desc = document.createElement('div');
            desc.className = 'bkh-desc';
            desc.textContent = '领取免费道具 + 任务档位奖励(1~100档) + 里程碑进度奖励';
            body.appendChild(desc);
            // 里程碑领取勾选（默认勾选，可取消以在“一键领取奖励”中跳过里程碑）
            const msRow = document.createElement('div');
            msRow.className = 'bkh-chips';
            const msLabel = document.createElement('label');
            msLabel.className = 'bkh-chip';
            const msCb = document.createElement('input');
            msCb.type = 'checkbox';
            msCb.checked = false;
            msLabel.appendChild(msCb);
            msLabel.appendChild(document.createTextNode('里程碑领取'));
            msRow.appendChild(msLabel);
            body.appendChild(msRow);
            const row = document.createElement('div');
            row.className = 'bkh-btns';
            const btn = createButton('一键领取奖励', async () => {
                if (!guardBusy()) return;
                await runClaimRewards(getDelay(), msCb.checked);
            }, true);
            row.appendChild(btn);
            // 单独执行：仅领取里程碑进度奖励
            const msBtn = createButton('领取里程碑', async () => {
                if (!guardBusy()) return;
                await runClaimMilestone(getDelay());
            }, false);
            row.appendChild(msBtn);
            body.appendChild(row);
        }, false));

        // 分区3：兑换商店
        container.appendChild(createCollapsibleSection('兑换商店', (body) => {
            const desc = document.createElement('div');
            desc.className = 'bkh-desc';
            desc.textContent = '勾选要兑换的商品（goodsId 动态解析，每个默认购买 1 次）';
            body.appendChild(desc);
            const chipRow = document.createElement('div');
            chipRow.className = 'bkh-chips';
            const exchangeCheckboxes = {};
            EXCHANGE_GOODS_FALLBACK.forEach(g => {
                const label = document.createElement('label');
                label.className = 'bkh-chip';
                const cb = document.createElement('input');
                cb.type = 'checkbox';
                exchangeCheckboxes[g.index] = cb;
                label.appendChild(cb);
                label.appendChild(document.createTextNode(g.name));
                chipRow.appendChild(label);
            });
            body.appendChild(chipRow);
            const btn = createButton('兑换选中商品', async () => {
                if (!guardBusy()) return;
                const selected = EXCHANGE_GOODS_FALLBACK.filter(g => exchangeCheckboxes[g.index].checked).map(g => g.index);
                await runExchange(getDelay(), selected);
            }, true);
            const row = document.createElement('div');
            row.className = 'bkh-btns';
            row.appendChild(btn);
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

        // 版权
        const copyright = document.createElement('div');
        copyright.className = 'bkh-foot';
        copyright.textContent = '© 肝王之王 · 版权为肝王之王所有。未尽允许不可盈利';
        panel.appendChild(copyright);

        document.body.appendChild(panel);
        mainPanel = panel;
        applyResponsive();
        flushLogBuffer();
    }

    // ==================== 悬浮按钮 ====================
    function createToggleBtn() {
        const btn = document.createElement('div');
        btn.id = 'consumeHelperToggleBtn';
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

        try {
            const saved = JSON.parse(localStorage.getItem(config.storageKeys.pos) || 'null');
            if (saved && typeof saved.left === 'number' && typeof saved.top === 'number') {
                btn.style.left = saved.left + 'px';
                btn.style.top = saved.top + 'px';
                btn.style.right = 'auto';
                toggleBtnMoved = true;
            }
        } catch (e) { }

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
            try {
                if (!_panelBuilt) buildPanel();
                if (!mainPanel) return;
                _panelVisible = !_panelVisible;
                if (_panelVisible) {
                    try { if (mainPanel.parentNode !== document.body) document.body.appendChild(mainPanel); } catch (e) { }
                    mainPanel.style.display = 'block';
                    try { applyResponsive(); } catch (e) { }
                } else {
                    mainPanel.style.display = 'none';
                }
            } catch (e) {
                console.error('[消耗助手] 切换面板异常:', e);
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
        if (!document.body) { setTimeout(init, 300); return; }
        ensureViewportMeta();
        createToggleBtn();
        applyResponsive();
        window.addEventListener('resize', applyResponsive);
        window.addEventListener('orientationchange', () => setTimeout(applyResponsive, 250));
        document.addEventListener('keydown', (e) => {
            if ((e.key === 'Escape' || e.key === 'Esc') && _panelVisible && hidePanelFn) hidePanelFn();
        });
        setTimeout(() => {
            const hasReq = !!safeRequire('data-index');
            const hasWs = !!findGameWebSocket(true);
            logMessage(hasReq || hasWs ? '游戏环境已就绪' : '未检测到游戏环境（请在游戏页面使用本脚本）', hasReq || hasWs ? 'success' : 'warning');
            console.log('[消耗助手] 已加载，游戏环境:', hasReq || hasWs);
        }, 500);
        console.log('[肝王之王消耗活动助手] 已加载 v1.0.0');
        console.log('[消耗助手] 版权为肝王之王所有。未尽允许不可盈利');
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
