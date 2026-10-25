// ==UserScript==
// @name         自动灵贝洗练
// @namespace    http://tampermonkey.net/
// @version      1.1.3
// @description  自动获取金鱼列表并按指定词条进行灵贝洗练，带灵贝数量、活动进度和轮次限制
// @author       Codex
// @match        *://xxz-xyzw-res.hortorgames.com/h5web/*
// @match        *://127.0.0.1:8000/*
// @grant        none
// @run-at       document-end
// 	人类的本质是复读机
// ==/UserScript==

(function () {
    'use strict';

    const windowRef = (typeof unsafeWindow !== 'undefined' && unsafeWindow) ? unsafeWindow : window;
    if (windowRef.__xyzwPearlAutoQuenchLoaded) {
        return;
    }
    windowRef.__xyzwPearlAutoQuenchLoaded = true;

    const SCRIPT_ID = 'xyzw-pearl-auto-quench';
    const STORAGE_KEY = 'xyzw_pearl_auto_quench_config_v1';
    const CONFIG_VERSION = 3;
    const SHELL_ITEM_ID = 1033;
    const PEARL_ITEM_ID = 1034;
    const TOTAL_PEARL_ACTIVITY_ID = 12;
    const ROUND_LIMIT = 200;
    const LOW_ROUND_MIN_SHELL = 130;
    const COMMAND_SYNC_INTERVAL = 3;
    const COMMAND_TIMEOUT_MS = 10000;
    const ORANGE_COLOR_ID = 5;
    const DEFAULT_PEARL_COMMAND_GAP_MS = 520;
    const OPERATION_BACKOFF_MS = [5000, 8000, 10000];
    const ROLE_INFO_FALLBACK_PARAMS = {
        platform: 'hortor',
        platformExt: 'h5',
        inviteUid: 0,
        clientVersion: '1.90.2-h5web',
        scene: ''
    };

    const FISH_NAME_MAP = {
        '1201': '龙鱼·幽影', '1202': '龙鱼·青龙', '1203': '龙鱼·火镰', '1204': '龙鱼·无双',
        '1205': '龙鱼·永霜', '1206': '龙鱼·八卦', '1207': '龙鱼·紫电', '1208': '龙鱼·青囊',
        '1209': '龙鱼·洛神', '1210': '龙鱼·机神', '1211': '龙鱼·霸王', '1212': '龙鱼·蚀骨',
        '1213': '龙鱼·坚盾', '1214': '龙鱼·麒麟', '1215': '龙鱼·古锭', '1216': '龙鱼·义从',
        '1217': '龙鱼·恶来', '1218': '龙鱼·龙胆', '1219': '龙鱼·国色', '1220': '龙鱼·天公',
        '1221': '龙鱼·远见',
        '1301': '月尾', '1302': '焰神', '1303': '红蝶', '1304': '赤羽', '1305': '千年笛',
        '1401': '四带胡椒', '1402': '鬼狮子鱼', '1403': '黑斑雀鲷', '1404': '诅咒花鳅',
        '1405': '九斑刺豚', '1406': '魔鬼刺镰', '1407': '黄背刺鲷', '1408': '黑鳍刺鲷',
        '1409': '长棘刺鲷', '1410': '粒突箱豚', '1411': '大跳跳鱼', '1412': '蓝心胖头',
        '1501': '钱胡椒', '1502': '狮子鱼', '1503': '塔雀鲷', '1504': '紫斑鳅',
        '1505': '密刺豚', '1506': '长鳍镰', '1601': '胖头鱼', '1602': '青刺鲷',
        '1603': '跳跳鱼', '1604': '箱豚鱼', '1101': '黄金锦鲤', '1102': '利刃',
        '1103': '惊涛', '1104': '骇浪', '1105': '星驰', '1106': '同心♂',
        '1107': '同心♀', '1108': '协力♂', '1109': '协力♀', '1110': '月光',
        '1111': '铁血♂', '1112': '铁血♀', '1113': '丹心♂', '1114': '丹心♀',
        '1115': '巨灵', '1116': '剑胆♂', '1117': '剑胆♀', '1118': '璇玑',
        '1119': '琴心♂', '1120': '琴心♀', '1121': '回响', '1122': '惊雷', '1123': '月华'
    };

    const PEARL_ATTRS = {
        1: { name: '破甲', attr: 51, maxValue: 0.2, aliases: ['破甲'] },
        2: { name: '破甲抵抗', attr: 52, maxValue: 0.35, aliases: ['破甲抵抗', '破抵'] },
        3: { name: '精准', attr: 53, maxValue: 0.2, aliases: ['精准'] },
        4: { name: '格挡', attr: 54, maxValue: 0.2, aliases: ['格挡'] },
        5: { name: '暴击', attr: 57, maxValue: 0.2, aliases: ['暴击'] },
        6: { name: '暴击抵抗', attr: 58, maxValue: 0.2, aliases: ['暴击抵抗', '暴抵'] },
        7: { name: '爆伤', attr: 59, maxValue: 0.2, aliases: ['爆伤', '暴伤'] },
        8: { name: '爆伤抵抗', attr: 60, maxValue: 0.2, aliases: ['爆伤抵抗', '暴伤抵抗', '爆抵'] },
        9: { name: '技能伤害', attr: 61, maxValue: 0.2, aliases: ['技能伤害', '技伤'] },
        10: { name: '技能减伤', attr: 62, maxValue: 0.35, aliases: ['技能减伤', '技减'] },
        11: { name: '治疗增强', attr: 71, maxValue: 0.3, aliases: ['治疗增强', '治疗'] },
        12: { name: '怒气速率', attr: 301, maxValue: 0.2, aliases: ['怒气速率', '怒气'] },
        13: { name: '控制命中', attr: 64, maxValue: 0.2, aliases: ['控制命中', '控命'] },
        14: { name: '免控', attr: 63, maxValue: 0.2, aliases: ['免控'] },
        15: { name: '流血命中', attr: 78, maxValue: 0.4, aliases: ['流血命中'] },
        16: { name: '中毒命中', attr: 79, maxValue: 0.4, aliases: ['中毒命中'] },
        17: { name: '灼烧命中', attr: 80, maxValue: 0.4, aliases: ['灼烧命中'] },
        18: { name: '流血免疫', attr: 68, maxValue: 0.4, aliases: ['流血免疫'] },
        19: { name: '中毒免疫', attr: 69, maxValue: 0.4, aliases: ['中毒免疫'] },
        20: { name: '灼烧免疫', attr: 70, maxValue: 0.4, aliases: ['灼烧免疫'] },
        21: { name: '减伤', attr: 56, maxValue: 0.15, aliases: ['减伤'] }
    };

    const COLOR_CONF = {
        0: { name: '任意', color: '#9ca3af' },
        1: { name: '白', color: '#e5e7eb' },
        2: { name: '绿', color: '#22c55e' },
        3: { name: '蓝', color: '#3b82f6' },
        4: { name: '紫', color: '#a855f7' },
        5: { name: '橙', color: '#f97316' },
        6: { name: '红', color: '#ef4444' }
    };

    const state = {
        role: null,
        fishList: [],
        shellCount: null,
        pearlCount: null,
        activity: {
            progress: null,
            rounds: null,
            maxRounds: null,
            id: null,
            complete: null
        },
        running: false,
        activating: false,
        stopRequested: false,
        commandsSinceSync: 0,
        totalPearlCommands: 0,
        quenchTimes: 0,
        nextPearlCommandAt: 0,
        pearlCommandGapMs: DEFAULT_PEARL_COMMAND_GAP_MS,
        operationBackoffIndex: 0,
        lastSyncAt: 0,
        selectedKey: '',
        ui: {
            buttonLeft: null,
            buttonTop: null,
            panelLeft: null,
            panelTop: null
        }
    };

    const els = {};

    function loadConfig() {
        const defaults = {
            configVersion: CONFIG_VERSION,
            targetText: '',
            target1: '',
            target2: '',
            target3: '',
            minColor1: '0', minColor2: '0', minColor3: '0',
            minAttrNum1: '0', minAttrNum2: '0', minAttrNum3: '0',
            minColor: '0',
            minAttrNum: '0',
            maxTimes: '200',
            commandGapMs: String(DEFAULT_PEARL_COMMAND_GAP_MS),
            delayMs: '0',
            allowLowRound: false,
            selectedKey: '',
            panelOpen: true,
            buttonLeft: '',
            buttonTop: '',
            panelLeft: '',
            panelTop: ''
        };
        try {
            const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
            const config = { ...defaults, ...stored, configVersion: CONFIG_VERSION };
            if (stored.configVersion !== CONFIG_VERSION) {
                config.allowLowRound = false;
            }
            return config;
        } catch (_) {
            return defaults;
        }
    }

    function saveConfig(patch = {}) {
        const current = getConfigFromUI(false);
        const next = { ...current, ...patch };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    }

    function getConfigFromUI(readSelected = true) {
        const targetValues = [
            els.targetInputs?.[0]?.value?.trim() || '',
            els.targetInputs?.[1]?.value?.trim() || '',
            els.targetInputs?.[2]?.value?.trim() || ''
        ];
        return {
            targetText: targetValues.filter(Boolean).join(','),
            target1: targetValues[0],
            target2: targetValues[1],
            target3: targetValues[2],
            configVersion: CONFIG_VERSION,
            minColor1: els.minColors?.[0]?.value || '0',
            minColor2: els.minColors?.[1]?.value || '0',
            minColor3: els.minColors?.[2]?.value || '0',
            minAttrNum1: els.minAttrNums?.[0]?.value || '0',
            minAttrNum2: els.minAttrNums?.[1]?.value || '0',
            minAttrNum3: els.minAttrNums?.[2]?.value || '0',
            maxTimes: els.maxTimes?.value || '200',
            commandGapMs: els.commandGapMs?.value || String(DEFAULT_PEARL_COMMAND_GAP_MS),
            delayMs: els.delayMs?.value || '0',
            allowLowRound: !!els.allowLowRound?.checked,
            selectedKey: readSelected ? (els.fishSelect?.value || state.selectedKey || '') : (state.selectedKey || ''),
            panelOpen: !els.panel?.classList.contains('xyzw-paq-hidden'),
            buttonLeft: Number.isFinite(state.ui.buttonLeft) ? Math.round(state.ui.buttonLeft) : '',
            buttonTop: Number.isFinite(state.ui.buttonTop) ? Math.round(state.ui.buttonTop) : '',
            panelLeft: Number.isFinite(state.ui.panelLeft) ? Math.round(state.ui.panelLeft) : '',
            panelTop: Number.isFinite(state.ui.panelTop) ? Math.round(state.ui.panelTop) : ''
        };
    }

    function getWs() {
        return windowRef.ws ||
            windowRef.h5websocket?.ws ||
            windowRef.h5WebSocket?.ws ||
            windowRef.game?.ws ||
            window.ws ||
            window.h5websocket?.ws ||
            window.game?.ws ||
            null;
    }

    function waitForWs(timeout = 10000) {
        const startedAt = Date.now();
        return new Promise((resolve, reject) => {
            const tick = () => {
                const ws = getWs();
                if (ws && (typeof ws.sendAsync === 'function' || typeof ws.send === 'function')) {
                    resolve(ws);
                    return;
                }
                if (Date.now() - startedAt >= timeout) {
                    reject(new Error('WebSocket连接等待超时'));
                    return;
                }
                setTimeout(tick, 200);
            };
            tick();
        });
    }

    async function sendCommandRaw(cmd, params = {}, timeout = COMMAND_TIMEOUT_MS) {
        const ws = await waitForWs();
        const seq = Date.now() + Math.floor(Math.random() * 1000);
        const message = {
            ack: 0,
            cmd,
            params,
            seq,
            time: seq
        };

        if (typeof ws.sendAsync === 'function') {
            return Promise.race([
                ws.sendAsync(message),
                new Promise((_, reject) => setTimeout(() => reject(new Error(`${cmd} 响应超时`)), timeout))
            ]);
        }

        return new Promise((resolve, reject) => {
            const originalOnMessage = ws.onmessage;
            let timerId = null;
            const restore = () => {
                if (timerId) {
                    clearTimeout(timerId);
                    timerId = null;
                }
                ws.onmessage = originalOnMessage;
            };

            ws.onmessage = (event) => {
                try {
                    const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
                    if (data?.seq === seq || data?.resp === seq || data?.ack === seq) {
                        restore();
                        resolve(data);
                        return;
                    }
                    if (typeof originalOnMessage === 'function') {
                        originalOnMessage.call(ws, event);
                    }
                } catch (error) {
                    restore();
                    reject(error);
                }
            };

            timerId = setTimeout(() => {
                restore();
                reject(new Error(`${cmd} 响应超时`));
            }, timeout);

            try {
                ws.send(JSON.stringify(message));
            } catch (error) {
                restore();
                reject(error);
            }
        });
    }

    async function executeCommand(cmd, params = {}, timeout = COMMAND_TIMEOUT_MS) {
        return withOperationBackoff(async () => {
            const response = await sendCommandRaw(cmd, params, timeout);
            const code = getResponseCode(response);
            if (code !== undefined && code !== 0) {
                throw createResponseError(response, cmd);
            }
            return response;
        }, cmd);
    }

    function createResponseError(response, cmd) {
        const code = getResponseCode(response);
        const error = new Error(getResponseMessage(response) || `${cmd} 返回错误码 ${code}`);
        error.code = code;
        return error;
    }

    function isOperationTooFast(error) {
        return Number(error?.code) === 400430 ||
            /操作(?:太快|过快|频繁|太频繁)|请求(?:过快|频繁|太频繁)|too\s+(?:fast|many\s+requests)/i.test(error?.message || String(error));
    }

    function assertNotStopped() {
        if (state.running && state.stopRequested) {
            const error = new Error('已按停止按钮中断');
            error.isStopRequest = true;
            throw error;
        }
    }

    async function waitForOperationBackoff(ms) {
        const deadline = Date.now() + ms;
        while (Date.now() < deadline) {
            assertNotStopped();
            await sleep(Math.min(200, deadline - Date.now()));
        }
        assertNotStopped();
    }

    async function withOperationBackoff(action, desc) {
        while (true) {
            assertNotStopped();
            try {
                const result = await action();
                if (state.operationBackoffIndex > 0) {
                    logLine(`${desc} 恢复成功，操作频繁避让重置为5秒`, 'success');
                }
                state.operationBackoffIndex = 0;
                return result;
            } catch (error) {
                if (!isOperationTooFast(error)) {
                    throw error;
                }
                const delay = OPERATION_BACKOFF_MS[state.operationBackoffIndex];
                state.operationBackoffIndex = Math.min(state.operationBackoffIndex + 1, OPERATION_BACKOFF_MS.length - 1);
                logLine(`${desc}：${error.message}，暂停${delay / 1000}秒后重试`, 'warn');
                await waitForOperationBackoff(delay);
                logLine(`避让结束，重试${desc}`);
            }
        }
    }

    // Native pearl methods swallow service errors. Capture the response only during this call.
    async function captureNativePearlResponse(cmd, params, action) {
        let responseError = null;
        const restorers = [];
        const capture = (response) => {
            const code = getResponseCode(response);
            if (code !== undefined && code !== 0) {
                responseError = createResponseError(response, cmd);
            }
            return response;
        };
        const wrap = (owner, key, matches) => {
            const original = owner?.[key];
            if (typeof original !== 'function') {
                return;
            }
            const wrapped = function (...args) {
                const result = original.apply(this, args);
                return matches(args) ? Promise.resolve(result).then(capture, (error) => {
                    responseError = error?.message ? error : new Error(String(error));
                    throw error;
                }) : result;
            };
            try {
                owner[key] = wrapped;
                if (owner[key] === wrapped) {
                    restorers.push(() => { if (owner[key] === wrapped) owner[key] = original; });
                }
            } catch (_) {
                // Some clients expose readonly service methods; try the websocket below.
            }
        };
        const dataIndex = tryRequireModule('data-index') ||
            tryRequireModule('../../../../extras/orange/generated/data-index');
        const service = dataIndex?.PearlService || windowRef.PearlService;
        const method = { pearl_quench: 'quench', pearl_replace: 'replace', pearl_confirm: 'confirm' }[cmd];
        wrap(service, method, ([request]) => String(request?.pearlId) === String(params.pearlId));
        wrap(getWs(), 'sendAsync', ([message]) => message?.cmd === cmd &&
            String(message?.params?.pearlId) === String(params.pearlId));
        try {
            const result = await action();
            if (responseError) {
                throw responseError;
            }
            return result;
        } catch (error) {
            throw responseError || error;
        } finally {
            restorers.reverse().forEach((restore) => restore());
        }
    }

    function unwrapResponse(response) {
        if (!response) {
            return null;
        }
        if (typeof response.getData === 'function') {
            try {
                const data = response.getData();
                if (data) {
                    return data;
                }
            } catch (_) {
                // ignore getter failures from proxied game responses
            }
        }
        return response._rawData || response.rawData || response.body || response.data || response;
    }

    function getResponseCode(response) {
        const body = unwrapResponse(response);
        const candidates = [
            response?.code,
            response?.errCode,
            body?.code,
            body?.errCode,
            body?.body?.code,
            body?.data?.code
        ];
        for (const candidate of candidates) {
            if (candidate !== undefined && candidate !== null && Number.isFinite(Number(candidate))) {
                return Number(candidate);
            }
        }
        return undefined;
    }

    function getResponseMessage(response) {
        const body = unwrapResponse(response);
        return response?.msg ||
            response?.message ||
            response?.tips ||
            body?.msg ||
            body?.message ||
            body?.tips ||
            body?.error ||
            body?.body?.msg ||
            '';
    }

    function toNumber(value, fallback = 0) {
        const num = Number(value);
        return Number.isFinite(num) ? num : fallback;
    }

    function toStoredCoord(value) {
        if (value === '' || value === null || value === undefined) {
            return null;
        }
        const num = Number(value);
        return Number.isFinite(num) ? num : null;
    }

    function clampNumber(value, min, max) {
        if (max < min) {
            return min;
        }
        return Math.min(Math.max(value, min), max);
    }

    function getViewportSize() {
        return {
            width: Math.max(document.documentElement.clientWidth || 0, windowRef.innerWidth || 0),
            height: Math.max(document.documentElement.clientHeight || 0, windowRef.innerHeight || 0)
        };
    }

    function setFixedPosition(element, left, top) {
        element.style.left = `${Math.round(left)}px`;
        element.style.top = `${Math.round(top)}px`;
        element.style.right = 'auto';
        element.style.bottom = 'auto';
    }

    function getElementSize(element, fallbackWidth, fallbackHeight) {
        const rect = element.getBoundingClientRect();
        return {
            width: rect.width || element.offsetWidth || fallbackWidth,
            height: rect.height || element.offsetHeight || fallbackHeight
        };
    }

    function clampElementPosition(element, left, top, padding = 8) {
        const viewport = getViewportSize();
        const size = getElementSize(element, element === els.panel ? 370 : 52, element === els.panel ? 520 : 36);
        return {
            left: clampNumber(left, padding, viewport.width - size.width - padding),
            top: clampNumber(top, padding, viewport.height - size.height - padding)
        };
    }

    function toPlainObject(value) {
        if (!value) {
            return {};
        }
        if (value instanceof Map) {
            return Object.fromEntries(value.entries());
        }
        return value;
    }

    function collectionSize(value) {
        if (!value) {
            return 0;
        }
        if (value instanceof Map || value instanceof Set) {
            return value.size;
        }
        if (Array.isArray(value)) {
            return value.length;
        }
        if (typeof value.size === 'number') {
            return value.size;
        }
        if (typeof value.entries === 'function') {
            try {
                return Array.from(value.entries()).length;
            } catch (_) {
                // fall through
            }
        }
        if (typeof value.length === 'number') {
            return value.length;
        }
        if (typeof value.forEach === 'function') {
            let count = 0;
            try {
                value.forEach(() => {
                    count += 1;
                });
                return count;
            } catch (_) {
                // fall through to Object.keys
            }
        }
        if (typeof value === 'object') {
            return Object.keys(value).length;
        }
        return 0;
    }

    function collectionGet(value, key) {
        if (!value || key === undefined || key === null) {
            return undefined;
        }
        const strKey = String(key);
        const numKey = Number(key);
        if (value instanceof Map) {
            return value.get(strKey) ?? (Number.isFinite(numKey) ? value.get(numKey) : undefined);
        }
        if (typeof value.get === 'function') {
            try {
                const byString = value.get(strKey);
                if (byString !== undefined) {
                    return byString;
                }
                if (Number.isFinite(numKey)) {
                    return value.get(numKey);
                }
            } catch (_) {
                // fall through to object lookup
            }
        }
        const plain = toPlainObject(value);
        return plain?.[strKey] ?? (Number.isFinite(numKey) ? plain?.[numKey] : undefined);
    }

    function isUsableRole(role) {
        return !!role && typeof role === 'object' && (
            collectionSize(role.heroes) > 0 ||
            collectionSize(role.pearlMap) > 0
        );
    }

    function entriesOf(value) {
        if (!value) {
            return [];
        }
        if (value instanceof Map) {
            return Array.from(value.entries());
        }
        if (typeof value.entries === 'function') {
            try {
                return Array.from(value.entries());
            } catch (_) {
                // fall through
            }
        }
        if (typeof value.forEach === 'function' && typeof value.entries !== 'function') {
            const entries = [];
            try {
                value.forEach((item, key) => entries.push([key, item]));
                return entries;
            } catch (_) {
                // fall through to Object.entries
            }
        }
        return Object.entries(value);
    }

    const runtimeConfigCache = {
        configModule: undefined,
        languageModule: undefined,
        serverDataModule: undefined,
        moduleManager: undefined
    };

    function tryRequireModule(moduleName) {
        const requireFn = typeof windowRef.__require === 'function' ? windowRef.__require : null;
        if (!requireFn) {
            return null;
        }
        try {
            return requireFn(moduleName);
        } catch (_) {
            return null;
        }
    }

    function hasConfigModule(value) {
        return !!value && typeof value === 'object' && (
            value.ItemConf ||
            value.ArtifactConf ||
            value.SeasonArtifactConf
        );
    }

    function resolveConfigModule() {
        if (runtimeConfigCache.configModule !== undefined) {
            return runtimeConfigCache.configModule;
        }

        const candidates = [
            tryRequireModule('Configs'),
            tryRequireModule('../../../../launcher/config/Configs'),
            tryRequireModule('config/Configs'),
            windowRef.Configs,
            windowRef.Config,
            windowRef.configs,
            windowRef.GameConfig,
            windowRef.game?.Configs,
            windowRef.game?.config,
            windowRef.game?.configs
        ];

        runtimeConfigCache.configModule = candidates.find(hasConfigModule) || null;
        return runtimeConfigCache.configModule;
    }

    function resolveLanguageModule() {
        if (runtimeConfigCache.languageModule !== undefined) {
            return runtimeConfigCache.languageModule;
        }

        const candidates = [
            tryRequireModule('LanguageExt'),
            tryRequireModule('../../../../extras/config/extensions/LanguageExt'),
            tryRequireModule('config/extensions/LanguageExt'),
            windowRef.LanguageExt,
            windowRef.languageExt,
            windowRef.language
        ];

        runtimeConfigCache.languageModule = candidates.find((item) => item && typeof item.GET_CONTENT === 'function') || null;
        return runtimeConfigCache.languageModule;
    }

    function resolveServerDataModule() {
        if (runtimeConfigCache.serverDataModule !== undefined) {
            return runtimeConfigCache.serverDataModule;
        }

        const candidates = [
            tryRequireModule('ServerData'),
            tryRequireModule('../orange/data/ServerData'),
            tryRequireModule('../../orange/data/ServerData'),
            tryRequireModule('../../../../extras/orange/data/ServerData'),
            windowRef.ServerData,
            windowRef.SERVER_DATA,
            windowRef.game?.ServerData
        ];

        runtimeConfigCache.serverDataModule = candidates.find((item) => item && (item.ROLE || item.role || item.SERVER_DATA || item.pearlMap)) || null;
        return runtimeConfigCache.serverDataModule;
    }

    function getNativeRole() {
        const serverData = resolveServerDataModule();
        const role = serverData?.ROLE ||
            serverData?.role ||
            serverData?.SERVER_DATA?.role ||
            windowRef.ROLE ||
            windowRef.SERVER_DATA?.role ||
            null;
        return isUsableRole(role) ? role : null;
    }

    function getNativeActivityRoot() {
        const serverData = resolveServerDataModule();
        return serverData?.SERVER_DATA?.activity || serverData?.activity ||
            windowRef.SERVER_DATA?.activity || null;
    }

    function getNativePearlActivity() {
        const manager = resolveModuleManager();
        const activityType = resolveConfigModule()?.ModuleType?.ACTIVITYTIME ?? windowRef.ModuleType?.ACTIVITYTIME;
        if (!manager || activityType === undefined || activityType === null) {
            return null;
        }
        try {
            const module = manager.GET_MODULE(activityType);
            const dataIndex = tryRequireModule('data-index') ||
                tryRequireModule('../../../../extras/orange/generated/data-index');
            const pearlType = dataIndex?.EMActivityType?.totalPearl ?? windowRef.EMActivityType?.totalPearl;
            const PearlActivity = tryRequireModule('PearlNumActivity')?.PearlNumActivity;
            const activities = module?.weekActivities?.length ? module.weekActivities : module?._activitiesList;
            return entriesOf(activities).map(([, activity]) => activity).find((activity) =>
                !activity?.isRemove && (
                    (pearlType !== undefined && activity?.type === pearlType) ||
                    (typeof PearlActivity === 'function' && activity?.activityObj instanceof PearlActivity) ||
                    /(?:lingbei|baiyu)dabiao/i.test(activity?.icon || '') ||
                    /灵贝.*达标/.test(getCleanGameName(activity?.name))
                )
            ) || null;
        } catch (_) {
            return null;
        }
    }

    function resolveModuleManager() {
        if (runtimeConfigCache.moduleManager !== undefined) {
            return runtimeConfigCache.moduleManager;
        }

        const candidates = [
            tryRequireModule('ModuleManager'),
            tryRequireModule('../modules/ModuleManager'),
            tryRequireModule('../../modules/ModuleManager'),
            windowRef.ModuleManager,
            windowRef.game?.ModuleManager
        ];

        runtimeConfigCache.moduleManager = candidates.find((item) => item && typeof item.GET_MODULE === 'function') || null;
        return runtimeConfigCache.moduleManager;
    }

    function getPearlSystemModule() {
        const manager = resolveModuleManager();
        const configs = resolveConfigModule();
        const pearlSystemType = configs?.ModuleType?.PEARL_SYSTEM ?? windowRef.ModuleType?.PEARL_SYSTEM;
        if (!manager || pearlSystemType === undefined || pearlSystemType === null) {
            return null;
        }

        try {
            return manager.GET_MODULE(pearlSystemType);
        } catch (_) {
            return null;
        }
    }

    function getNativePearlById(pearlId) {
        const role = getNativeRole();
        if (!role || !pearlId) {
            return null;
        }
        return collectionGet(role.pearlMap, pearlId) || null;
    }

    function getRuntimeConfigRow(confName, id) {
        const configModule = resolveConfigModule();
        const conf = configModule?.[confName];
        if (!conf || id === undefined || id === null || id === '') {
            return null;
        }

        try {
            if (typeof conf.getById === 'function') {
                return conf.getById(Number(id)) || conf.getById(String(id)) || null;
            }
            if (conf instanceof Map) {
                return conf.get(Number(id)) || conf.get(String(id)) || null;
            }
            const map = conf.map || conf.data || conf.config || conf.list || conf;
            if (Array.isArray(map)) {
                return map.find((row) => String(row?.id) === String(id)) || null;
            }
            if (map && typeof map === 'object') {
                return map[String(id)] || map[Number(id)] || null;
            }
        } catch (_) {
            return null;
        }
        return null;
    }

    function getRuntimeArtifactRow(artifactId) {
        return getRuntimeConfigRow('ArtifactConf', artifactId) ||
            getRuntimeConfigRow('SeasonArtifactConf', artifactId);
    }

    function translateGameText(text) {
        if (text === undefined || text === null || text === '') {
            return '';
        }

        const raw = String(text);
        const languageModule = resolveLanguageModule();
        if (languageModule) {
            try {
                const translated = languageModule.GET_CONTENT(raw);
                if (translated && translated !== raw) {
                    return String(translated);
                }
            } catch (_) {
                // fall through to raw text
            }
        }

        return raw;
    }

    function getCleanGameName(text) {
        const name = translateGameText(text).trim();
        if (!name || /^(ItemConf|ArtifactConf)_/.test(name)) {
            return '';
        }
        return name;
    }

    function getRuntimeFishBaseId(artifactId) {
        const artifact = getRuntimeArtifactRow(artifactId);
        const baseId = artifact?.artifactId;
        return baseId ? String(baseId) : '';
    }

    function getRuntimeFishName(artifactId) {
        const item = getRuntimeConfigRow('ItemConf', artifactId);
        const itemName = getCleanGameName(item?.name);
        if (itemName) {
            return itemName;
        }

        const baseId = getRuntimeFishBaseId(artifactId);
        return baseId ? (FISH_NAME_MAP[baseId] || '') : '';
    }

    function clonePlain(value) {
        if (!value) {
            return value;
        }
        try {
            return JSON.parse(JSON.stringify(value));
        } catch (_) {
            return value;
        }
    }

    function deepMerge(target, patch) {
        if (!patch || typeof patch !== 'object') {
            return target;
        }
        const base = target && typeof target === 'object' ? target : {};
        for (const [key, value] of Object.entries(patch)) {
            if (value && typeof value === 'object' && !Array.isArray(value)) {
                base[key] = deepMerge(base[key], value);
            } else {
                base[key] = value;
            }
        }
        return base;
    }

    function extractRolePayload(response) {
        const body = unwrapResponse(response);
        return body?.role || body?.body?.role || body?.data?.role || null;
    }

    function extractActivityRoot(response) {
        const body = unwrapResponse(response);
        return body?.activity || body?.body?.activity || body?.data?.activity || body || null;
    }

    function getItemQuantity(items, itemId) {
        const item = collectionGet(items, itemId);
        if (item === undefined || item === null) {
            return null;
        }
        if (typeof item === 'number' || typeof item === 'string') {
            return toNumber(item, null);
        }
        return toNumber(item.quantity ?? item.num ?? item.value ?? item.count, null);
    }

    function getPearlProgressFromRole(role = state.role) {
        const num = Number(collectionGet(role?.statistics, 'wa:pearl'));
        if (!Number.isFinite(num) || num < 0 || num > ROUND_LIMIT) {
            return null;
        }
        return num;
    }

    function updateResourceCounts(role, completeSnapshot = false) {
        for (const [key, itemId] of [['shellCount', SHELL_ITEM_ID], ['pearlCount', PEARL_ITEM_ID]]) {
            const quantity = getItemQuantity(role?.items, itemId);
            if (quantity !== null) {
                state[key] = quantity;
            } else if (completeSnapshot && role?.items) {
                state[key] = 0;
            }
        }
    }

    function syncNativeRoleSnapshot() {
        const nativeRole = getNativeRole();
        if (!nativeRole) {
            return false;
        }

        state.role = nativeRole;
        updateResourceCounts(nativeRole, true);

        const roleProgress = getPearlProgressFromRole(nativeRole);
        if (roleProgress !== null) {
            state.activity.progress = roleProgress;
        }

        updateActivityFromRoot(getNativeActivityRoot());
        rebuildFishList();
        return true;
    }

    function mergeRolePatch(rolePatch, replaceWhole = false) {
        if (!rolePatch) {
            return;
        }
        const nativeRole = getNativeRole();
        if (nativeRole) {
            state.role = nativeRole;
        } else if (replaceWhole || !state.role) {
            state.role = clonePlain(rolePatch);
        } else {
            state.role = deepMerge(state.role, clonePlain(rolePatch));
        }

        updateResourceCounts(state.role, !!nativeRole || replaceWhole);

        const roleProgress = getPearlProgressFromRole();
        if (roleProgress !== null && (roleProgress > 0 || state.activity.progress === null)) {
            state.activity.progress = roleProgress;
        }

        rebuildFishList();
    }

    function syncFromResponse(response) {
        const role = extractRolePayload(response);
        if (role) {
            mergeRolePatch(role, false);
        }

        const activityRoot = extractActivityRoot(response);
        updateActivityFromRoot(activityRoot);
    }

    function updateActivityFromRoot(activityRoot) {
        if (!activityRoot || typeof activityRoot !== 'object') {
            return false;
        }

        const nativeActivity = getNativePearlActivity();
        const activityId = nativeActivity?.id ?? state.activity.id ?? TOTAL_PEARL_ACTIVITY_ID;
        const totalInfo = activityRoot?.myTotalInfo ||
            activityRoot?.activity?.myTotalInfo ||
            activityRoot?.body?.activity?.myTotalInfo ||
            activityRoot?.data?.activity?.myTotalInfo;
        // myTotalInfo is a Map in the game; its keys are activity IDs, not activity types.
        const info = collectionGet(totalInfo, activityId);
        if (!info) {
            return false;
        }

        if (String(state.activity.id) !== String(activityId)) {
            state.activity = { id: activityId, progress: null, rounds: null, maxRounds: null, complete: null };
        }
        const readNumber = (value, previous) => value === null || value === undefined || value === ''
            ? previous : toNumber(value, previous);
        state.activity.progress = readNumber(info.num, state.activity.progress);
        state.activity.rounds = readNumber(info.rounds, state.activity.rounds);
        state.activity.maxRounds = readNumber(nativeActivity?.activityObj?.maxRound, state.activity.maxRounds);
        state.activity.complete = info.complete ?? state.activity.complete;
        return true;
    }

    async function fetchRoleInfo(logIt = true) {
        let response = null;
        let lastError = null;

        try {
            response = await executeCommand('role_getroleinfo', {}, 10000);
        } catch (error) {
            lastError = error;
        }

        if (!response) {
            response = await executeCommand('role_getroleinfo', ROLE_INFO_FALLBACK_PARAMS, 10000).catch((error) => {
                lastError = error;
                return null;
            });
        }

        if (!response) {
            throw lastError || new Error('获取角色信息失败');
        }

        const role = extractRolePayload(response);
        if (!role) {
            throw new Error('角色信息结构不完整');
        }

        mergeRolePatch(role, true);
        if (logIt) {
            logLine('角色信息已刷新');
        }
        return role;
    }

    async function fetchActivityInfo(logIt = true) {
        const response = await executeCommand('activity_get', {}, 10000);
        const ok = updateActivityFromRoot(extractActivityRoot(response)) ||
            updateActivityFromRoot(getNativeActivityRoot());
        if (logIt) {
            logLine(ok ? `灵贝活动已刷新：进度 ${state.activity.progress ?? '--'}/${ROUND_LIMIT}，轮次 ${formatActivityRounds()}` : '未读取到灵贝活动进度与轮次，进度先使用本地/角色统计估算', ok ? 'info' : 'warn');
        }
        return ok;
    }

    async function refreshAll(logIt = true) {
        await fetchRoleInfo(logIt);
        await fetchActivityInfo(logIt).catch((error) => {
            logLine(`活动进度刷新失败：${error.message}`, 'warn');
        });
        state.commandsSinceSync = 0;
        state.lastSyncAt = Date.now();
        renderAll();
    }

    function getFishBaseId(artifactId) {
        const raw = String(artifactId || '');
        if (!raw || raw === '-1' || raw === '0') {
            return '';
        }
        const runtimeBaseId = getRuntimeFishBaseId(raw);
        if (runtimeBaseId) {
            return runtimeBaseId;
        }
        if (FISH_NAME_MAP[raw]) {
            return raw;
        }
        if (/^\d{5}$/.test(raw)) {
            return raw.slice(0, -1);
        }
        return raw;
    }

    function getFishNameByArtifact(artifactId) {
        const raw = String(artifactId || '');
        const runtimeName = getRuntimeFishName(raw);
        if (runtimeName) {
            return runtimeName;
        }
        const baseId = getFishBaseId(artifactId);
        return FISH_NAME_MAP[raw] || FISH_NAME_MAP[baseId] || (baseId ? `鱼灵${baseId}` : '鱼灵-');
    }

    function rebuildFishList() {
        const role = getNativeRole() || state.role || {};
        const heroes = toPlainObject(role.heroes);
        const pearlMap = toPlainObject(role.pearlMap);
        const pearlByArtifact = {};
        const pearlByHero = {};

        for (const [pearlId, pearl] of entriesOf(pearlMap)) {
            if (!pearl || typeof pearl !== 'object') {
                continue;
            }
            const normalized = { ...pearl, pearlId: toNumber(pearl.pearlId ?? pearlId, toNumber(pearlId, 0)) };
            if (normalized.artifactId) {
                pearlByArtifact[String(normalized.artifactId)] = normalized;
            }
            if (normalized.heroId) {
                pearlByHero[String(normalized.heroId)] = normalized;
            }
        }

        const list = [];
        for (const [heroId, hero] of entriesOf(heroes)) {
            if (!hero || typeof hero !== 'object') {
                continue;
            }
            const artifactId = toNumber(hero.artifactId, 0);
            if (artifactId <= 0) {
                continue;
            }

            const pearl = pearlByArtifact[String(artifactId)] || pearlByHero[String(heroId)] || null;
            const pearlId = toNumber(hero.pearlId ?? pearl?.pearlId, 0);
            const fishId = getFishBaseId(artifactId);
            const fishName = getFishNameByArtifact(artifactId);
            const heroName = hero.realName || hero.name || hero.heroName || `咸将${heroId}`;
            const active = pearlId > 0 && !!pearl;

            list.push({
                key: `${heroId}:${artifactId}:${pearlId || 0}`,
                heroId: toNumber(heroId, 0),
                heroName,
                artifactId,
                fishId,
                fishName,
                pearlId,
                pearlData: pearl,
                active
            });
        }

        list.sort((a, b) => {
            if (a.active !== b.active) {
                return a.active ? -1 : 1;
            }
            return a.heroId - b.heroId;
        });
        state.fishList = list;
    }

    function getSelectedFish() {
        const key = els.fishSelect?.value || state.selectedKey || '';
        return state.fishList.find((fish) => fish.key === key) || null;
    }

    function getCurrentPearlData(fish) {
        if (!fish) {
            return null;
        }
        const nativePearl = getNativePearlById(fish.pearlId);
        const role = getNativeRole() || state.role;
        const pearl = nativePearl || collectionGet(role?.pearlMap, fish.pearlId) || fish.pearlData || null;
        if (!pearl) {
            return null;
        }
        return { ...pearl, pearlId: fish.pearlId || toNumber(pearl.pearlId, 0), artifactId: fish.artifactId, heroId: fish.heroId };
    }

    function normalizeText(value) {
        return String(value || '').replace(/\s+/g, '').toLowerCase();
    }

    function splitTargetText(text) {
        return String(text || '').split(/[,\s，、;；|]+/).map((item) => item.trim()).filter(Boolean);
    }

    function getTargetTextsFromConfig(config = {}) {
        const explicit = [config.target1, config.target2, config.target3].map((item) => String(item || '').trim());
        if (explicit.some(Boolean)) {
            return explicit;
        }
        const legacy = splitTargetText(config.targetText).slice(0, 3);
        return [legacy[0] || '', legacy[1] || '', legacy[2] || ''];
    }

    function resolveTargetToken(token) {
        const raw = String(token || '').trim();
        if (!raw) {
            return null;
        }

        const numeric = Number(raw);
        if (Number.isInteger(numeric) && PEARL_ATTRS[numeric]) {
            return numeric;
        }

        const normalized = normalizeText(raw);
        for (const [attrId, conf] of Object.entries(PEARL_ATTRS)) {
            const names = [conf.name, ...(conf.aliases || [])].map(normalizeText);
            if (names.includes(normalized)) {
                return Number(attrId);
            }
        }

        for (const [attrId, conf] of Object.entries(PEARL_ATTRS)) {
            const names = [conf.name, ...(conf.aliases || [])].map(normalizeText);
            if (names.some((name) => name && (name.includes(normalized) || normalized.includes(name)))) {
                return Number(attrId);
            }
        }

        return null;
    }

    function makeTargetCounts(ids) {
        const counts = new Map();
        ids.forEach((id) => counts.set(id, (counts.get(id) || 0) + 1));
        return counts;
    }

    function parseTargetTriplet(values) {
        const ids = [];
        const unknown = [];
        const emptyIndexes = [];

        values.slice(0, 3).forEach((value, index) => {
            const raw = String(value || '').trim();
            if (!raw) {
                emptyIndexes.push(index + 1);
                return;
            }
            const attrId = resolveTargetToken(raw);
            if (attrId) {
                ids.push(attrId);
            } else {
                unknown.push(raw);
            }
        });

        return {
            ids,
            unknown,
            emptyIndexes,
            counts: makeTargetCounts(ids)
        };
    }

    function getTargetRulesFromConfig(config) {
        return [1, 2, 3].map((index) => ({
            attrId: resolveTargetToken(config?.[`target${index}`]),
            minColor: Math.max(0, Math.floor(toNumber(config?.[`minColor${index}`] ?? config?.minColor, 0))),
            minAttrNum: Math.max(0, Math.floor(toNumber(config?.[`minAttrNum${index}`] ?? config?.minAttrNum, 0)))
        }));
    }

    function getSlotAttrId(slot) {
        const attrId = toNumber(slot?.attrId, 0);
        return attrId > 0 ? attrId : 0;
    }

    function normalizeTmpSlot(slot) {
        if (!slot || typeof slot !== 'object') {
            return null;
        }
        const colorId = toNumber(slot.colorId, 0);
        const attrId = toNumber(slot.attrId, 0);
        const attrNum = toNumber(slot.attrNum, 0);
        if (colorId <= 0 && attrId <= 0 && attrNum <= 0) {
            return null;
        }
        return { colorId, attrId, attrNum };
    }

    function targetHasAttr(targetSpec, attrId) {
        return !!targetSpec?.counts?.has(Number(attrId));
    }

    function slotHasTargetAttr(slot, targetSpec) {
        const normalized = normalizeTmpSlot(slot);
        if (!normalized) {
            return false;
        }
        return targetHasAttr(targetSpec, getSlotAttrId(normalized));
    }

    function slotMeetsTargetValue(slot, targetSpec) {
        const normalized = normalizeTmpSlot(slot);
        if (!normalized || !slotHasTargetAttr(normalized, targetSpec)) {
            return false;
        }
        const rule = targetSpec?.rulesByAttr?.get(getSlotAttrId(normalized));
        if (rule?.minColor > 0 && normalized.colorId < rule.minColor) {
            return false;
        }
        if (rule?.minAttrNum > 0 && normalized.attrNum < rule.minAttrNum) {
            return false;
        }
        return true;
    }

    function getSlotProgress(pearlData, targetSpec) {
        const slotMap = toPlainObject(pearlData?.slotMap);
        const slots = [];
        const remaining = new Map(targetSpec.counts);
        let targetCount = 0;
        let valueCount = 0;

        for (let index = 1; index <= 3; index += 1) {
            const slot = slotMap[String(index)] || slotMap[index] || null;
            const attrId = getSlotAttrId(slot);
            const left = remaining.get(attrId) || 0;
            const isTarget = attrId > 0 && left > 0;
            if (isTarget) {
                remaining.set(attrId, left - 1);
                targetCount += 1;
            }
            const meetsValue = isTarget && slotMeetsTargetValue(slot, targetSpec);
            if (meetsValue) {
                valueCount += 1;
            }
            slots.push({ index, slot, isTarget, meetsValue });
        }

        const missingCounts = new Map();
        for (const [attrId] of targetSpec.counts) {
            missingCounts.set(attrId, Math.max(0, remaining.get(attrId) || 0));
        }

        return {
            slots,
            targetCount,
            valueCount,
            missingCounts,
            allTarget: targetCount >= 3,
            allValue: targetCount >= 3 && valueCount >= 3
        };
    }

    function shouldEquipTmpSlot(tmpSlot, progress, targetSpec) {
        const normalized = normalizeTmpSlot(tmpSlot);
        if (!normalized) {
            return false;
        }
        return slotHasTargetAttr(normalized, targetSpec);
    }

    function getTmpEquipReason(progress) {
        return progress?.allTarget ? '装配同名目标词条' : '装配目标待选词条';
    }

    function formatMissingTargets(missingCounts) {
        const missing = [];
        for (const [attrId, count] of missingCounts || new Map()) {
            for (let index = 0; index < count; index += 1) {
                missing.push(PEARL_ATTRS[attrId]?.name || `词条${attrId}`);
            }
        }
        return missing.length ? `，缺 ${missing.join('、')}` : '';
    }

    function formatProgressStage(progress) {
        if (!progress.allTarget) {
            return `三指定 ${progress.targetCount}/3${formatMissingTargets(progress.missingCounts)}`;
        }
        return `数值达标 ${progress.valueCount}/3`;
    }

    function formatPercent(value) {
        const fixed = Number(value).toFixed(1);
        return fixed.endsWith('.0') ? fixed.slice(0, -2) : fixed;
    }

    function formatSlot(slot) {
        const normalized = normalizeTmpSlot(slot);
        if (!normalized || !normalized.attrId) {
            return '空';
        }
        const attr = PEARL_ATTRS[normalized.attrId];
        const color = COLOR_CONF[normalized.colorId] || COLOR_CONF[0];
        const name = attr?.name || `词条${normalized.attrId}`;
        const value = attr ? `${formatPercent(attr.maxValue * normalized.attrNum)}%` : `${normalized.attrNum}`;
        return `${color.name}${name}+${value}`;
    }

    function formatSlotSummary(pearlData) {
        const slotMap = toPlainObject(pearlData?.slotMap);
        const parts = [];
        for (let index = 1; index <= 3; index += 1) {
            const slot = slotMap[String(index)] || slotMap[index];
            parts.push(`${index}:${formatSlot(slot)}`);
        }
        return parts.join('  ');
    }

    function formatTargets(targetSpec) {
        const ids = Array.isArray(targetSpec?.ids) ? targetSpec.ids : Array.from(targetSpec || []);
        return ids.map((id) => PEARL_ATTRS[id]?.name || `词条${id}`).join('、');
    }

    function applyLocalQuenchFallback(beforeShell, beforeProgress) {
        if (state.shellCount === beforeShell && Number.isFinite(Number(beforeShell))) {
            state.shellCount = Math.max(0, Number(beforeShell) - 1);
        }
        if (state.activity.progress === beforeProgress && Number.isFinite(Number(beforeProgress))) {
            state.activity.progress = Math.min(ROUND_LIMIT, Number(beforeProgress) + 1);
        }
    }

    async function waitForPearlCommandCooldown(cmd, params = {}) {
        if (!String(cmd || '').startsWith('pearl_')) {
            return;
        }

        const now = Date.now();
        const waitMs = Math.ceil((state.nextPearlCommandAt || 0) - now);
        if (waitMs > 0) {
            if (waitMs >= 120) {
                logLine(`等待洗练间隔 ${waitMs}ms（设置${state.pearlCommandGapMs}ms）`);
            }
            await sleep(waitMs);
        }
    }

    async function runNativePearlCommand(cmd, params = {}) {
        const module = getPearlSystemModule();
        if (!module) {
            return undefined;
        }

        if (cmd === 'pearl_quench' && typeof module.sendGetRandomAttr === 'function') {
            const data = await module.sendGetRandomAttr(
                params.heroId,
                params.artifactId,
                params.pearlId,
                params.tmpSlot || null,
                toNumber(params.seed, 0)
            );
            if (!data) {
                throw new Error('原生 sendGetRandomAttr 返回失败');
            }
            return { native: true, cmd, data };
        }

        if (cmd === 'pearl_replace' && typeof module.sendReplaceAttr === 'function') {
            const slot = await module.sendReplaceAttr(params.pearlId);
            if (slot === undefined || slot === null || Number(slot) < 0) {
                throw new Error('原生 sendReplaceAttr 返回失败');
            }
            return { native: true, cmd, slot };
        }

        if (cmd === 'pearl_confirm' && typeof module.sendConfirmQuench === 'function') {
            const ok = await module.sendConfirmQuench(params.artifactId, params.pearlId, params.tmpSlot || null);
            if (!ok) {
                throw new Error('原生 sendConfirmQuench 返回失败');
            }
            return { native: true, cmd, ok: true };
        }

        return undefined;
    }

    async function runPearlCommand(cmd, params, desc, timeout = COMMAND_TIMEOUT_MS) {
        const nativeResponse = await withOperationBackoff(async () => {
            await waitForPearlCommandCooldown(cmd, params);
            assertNotStopped();
            const result = await captureNativePearlResponse(cmd, params, () => runNativePearlCommand(cmd, params));
            if (result === undefined) {
                throw new Error(`未找到原生鱼珠函数：${cmd}`);
            }
            return result;
        }, desc);
        const response = nativeResponse;
        state.totalPearlCommands += 1;
        state.commandsSinceSync += 1;
        syncNativeRoleSnapshot();
        state.nextPearlCommandAt = Math.max(
            state.nextPearlCommandAt || 0,
            Date.now() + state.pearlCommandGapMs
        );
        renderAll();
        logLine(`${desc} 成功`);
        return response;
    }

    async function syncIfNeeded() {
        if (state.commandsSinceSync < COMMAND_SYNC_INTERVAL) {
            return;
        }
        logLine(`已执行 ${COMMAND_SYNC_INTERVAL} 次鱼珠命令，刷新真实灵贝数量与活动进度`);
        await refreshAll(false);
    }

    function shouldStopByRoundLimit() {
        const progress = toNumber(state.activity.progress, 0);
        return progress >= ROUND_LIMIT;
    }

    function assertRoundAndShellLimits(maxTimes, allowLowRound) {
        const progress = toNumber(state.activity.progress, 0);
        const shells = toNumber(state.shellCount, 0);
        if (progress === 0 && shells < LOW_ROUND_MIN_SHELL && !allowLowRound) {
            throw new Error(`灵贝数量不足一轮：当前进度 0，灵贝 ${shells}，小于 ${LOW_ROUND_MIN_SHELL}`);
        }
        if (progress >= ROUND_LIMIT) {
            throw new Error(`当前轮灵贝进度已到 ${progress}/${ROUND_LIMIT}，停止洗练`);
        }
        if (shells <= 0) {
            throw new Error('灵贝数量为 0，停止洗练');
        }
        const remainByProgress = Math.max(0, ROUND_LIMIT - progress);
        const allowed = Math.min(maxTimes, remainByProgress);
        if (allowed <= 0) {
            throw new Error('没有可执行的洗练次数');
        }
        if (allowed < maxTimes) {
            logLine(`洗练次数已按当前轮进度限制收缩为 ${allowed} 次`);
        }
        return allowed;
    }

    function sumRewardItem(response, itemId) {
        const body = unwrapResponse(response);
        const rewards = body?.reward || body?.body?.reward || body?.data?.reward || [];
        if (!Array.isArray(rewards)) {
            return 0;
        }
        return rewards.reduce((sum, reward) => {
            const rewardItemId = toNumber(reward?.itemId ?? reward?.id, 0);
            if (rewardItemId !== itemId) {
                return sum;
            }
            return sum + toNumber(reward?.value ?? reward?.num, 0);
        }, 0);
    }

    async function claimMailAndRefresh(reason) {
        logLine(`${reason}：领取一遍邮件，然后重新查询角色与活动数据`);
        let response;
        try {
            response = await executeCommand('mail_claimallattachment', { category: 0 }, 10000);
            syncFromResponse(response);
        } finally {
            await refreshAll(false);
        }
        const claimedShells = sumRewardItem(response, SHELL_ITEM_ID);
        const claimedPearls = sumRewardItem(response, PEARL_ITEM_ID);
        const rewardText = claimedShells > 0 || claimedPearls > 0
            ? `，邮件获得灵贝 ${claimedShells}、灵珠 ${claimedPearls}` : '';
        logLine(`邮件领取并刷新完成：灵珠 ${state.pearlCount ?? '--'}，灵贝 ${state.shellCount ?? '--'}${rewardText}`, 'success');
        return response;
    }

    async function claimMailForShells() {
        const before = toNumber(state.shellCount, 0);
        await claimMailAndRefresh('灵贝数量为 0');
        const after = toNumber(state.shellCount, 0);
        if (after > 0) {
            logLine(`灵贝 ${before} -> ${after}，继续洗练`, 'success');
            return true;
        }

        logLine('邮件领取完成：灵贝仍为 0，停止洗练', 'warn');
        return false;
    }

    async function ensureShellsAvailable(allowLowRound) {
        if (toNumber(state.shellCount, 0) > 0) {
            return true;
        }

        const hasShellAfterMail = await claimMailForShells();
        if (!hasShellAfterMail) {
            return false;
        }

        const progress = toNumber(state.activity.progress, 0);
        const shells = toNumber(state.shellCount, 0);
        if (progress === 0 && shells < LOW_ROUND_MIN_SHELL && !allowLowRound) {
            throw new Error(`灵贝数量不足一轮：当前进度 0，领邮件后灵贝 ${shells}，小于 ${LOW_ROUND_MIN_SHELL}`);
        }

        return true;
    }

    async function replaceMatchedTempSlot(fish, tmpSlot, reason = '装配命中待选词条') {
        const response = await runPearlCommand('pearl_replace', { pearlId: fish.pearlId }, reason, 10000);
        const body = unwrapResponse(response);
        const slotIndex = body?.slot ?? body?.body?.slot ?? body?.data?.slot;
        logLine(`命中词条已装配到孔位 ${slotIndex || '未知'}：${formatSlot(tmpSlot)}`, 'success');
        return response;
    }

    function getQuenchSeed(pearlData, tmpSlot) {
        if (tmpSlot && tmpSlot.colorId < ORANGE_COLOR_ID) {
            return 0;
        }
        return toNumber(pearlData?.seed, 0);
    }

    function getGiveUpReason(tmpSlot, progress, targetSpec, minColor, minAttrNum) {
        if (!tmpSlot) {
            return '';
        }
        if (!progress.allTarget) {
            return '待选不是当前缺少的目标词条';
        }
        if (slotHasTargetAttr(tmpSlot, targetSpec)) {
            return '目标待选词条必须装配';
        }
        return '待选不是目标词条';
    }

    async function confirmGiveUpTempSlot(fish, tmpSlot, reason = '确认放弃待选') {
        const payload = {
            artifactId: fish.artifactId,
            pearlId: fish.pearlId,
            tmpSlot
        };
        await runPearlCommand('pearl_confirm', payload, `${reason} ${formatSlot(tmpSlot)}`, 10000);
    }

    async function quenchOnce(fish) {
        const pearlData = getCurrentPearlData(fish);
        const tmpSlot = normalizeTmpSlot(pearlData?.tmpSlot);
        const payload = {
            heroId: fish.heroId,
            artifactId: fish.artifactId,
            pearlId: fish.pearlId,
            tmpSlot,
            seed: getQuenchSeed(pearlData, tmpSlot)
        };

        const beforeShell = state.shellCount;
        const beforeProgress = state.activity.progress;
        const response = await runPearlCommand('pearl_quench', payload, `开启洗练 #${state.quenchTimes + 1}`, 10000);
        state.quenchTimes += 1;
        applyLocalQuenchFallback(beforeShell, beforeProgress);
        renderAll();
        return response;
    }

    /**
     * 激活金鱼（灵贝）
     * 抓包（2026-10-23 14:34「金鱼使用1个灵贝激活」）确认：
     *   请求 pearl_quench { heroId, artifactId, pearlId: 0, tmpSlot: { colorId:0, attrId:0, attrNum:0 }, seed: 0 }
     *   响应 Pearl_QuenchResp → role.heroes[heroId].pearlId 变为新珠 id，role.pearlMap 新建该珠，
     *   背包灵贝（道具 1033）数量 -1。
     * 也就是「首次洗练」即激活，之后才能正常洗练。
     */
    async function activateSelectedFish() {
        if (state.running || state.activating) {
            return;
        }
        const fish = getSelectedFish();
        if (!fish) {
            logLine('请先点「刷新列表」并选择一条金鱼', 'error');
            return;
        }
        if (fish.active || fish.pearlId) {
            logLine(`${fish.fishName} / ${fish.heroName} 已是激活状态（灵贝ID ${fish.pearlId}），无需重复激活`, 'warn');
            return;
        }
        if (state.shellCount !== null && state.shellCount < 1) {
            logLine(`背包灵贝不足（当前 ${state.shellCount}，激活需要 1 个）`, 'error');
            return;
        }

        const payload = {
            heroId: fish.heroId,
            artifactId: fish.artifactId,
            pearlId: 0,
            tmpSlot: { colorId: 0, attrId: 0, attrNum: 0 },
            seed: 0
        };

        state.activating = true;
        renderButtons();
        try {
            logLine(`开始激活 ${fish.fishName} / ${fish.heroName}（消耗 1 个灵贝）`);
            const beforeShell = state.shellCount;
            await runPearlCommand('pearl_quench', payload, `激活 ${fish.fishName}`, 10000);
            // 兜底：响应里已带背包数量时以响应为准，没带上就本地 -1
            if (typeof beforeShell === 'number' && state.shellCount === beforeShell) {
                state.shellCount = Math.max(0, beforeShell - 1);
            }
            await refreshAll(false).catch(() => {});
            const updated = state.fishList.find(
                (item) => item.heroId === fish.heroId && item.artifactId === fish.artifactId
            );
            if (updated && updated.active) {
                state.selectedKey = updated.key;
                if (els.fishSelect) els.fishSelect.value = updated.key;
                saveConfig({ selectedKey: updated.key });
                renderAll();
                logLine(`✅ ${fish.fishName} 激活成功（灵贝ID ${updated.pearlId}），可直接开始洗练`, 'success');
            } else {
                logLine('激活命令已发送，但暂未读到新的鱼珠数据，请点「刷新列表」确认', 'warn');
            }
        } catch (error) {
            logLine(`激活失败：${error.message || error}`, 'error');
        } finally {
            state.activating = false;
            renderButtons();
        }
    }

    async function startAutoQuench() {
        if (state.running) {
            return;
        }

        const config = getConfigFromUI(true);
        saveConfig(config);
        const parsedTargets = parseTargetTriplet(getTargetTextsFromConfig(config));
        parsedTargets.rulesByAttr = new Map(
            getTargetRulesFromConfig(config)
                .filter((rule) => rule.attrId)
                .map((rule) => [Number(rule.attrId), rule])
        );
        if (parsedTargets.unknown.length) {
            logLine(`无法识别词条：${parsedTargets.unknown.join('、')}`, 'error');
            return;
        }
        if (parsedTargets.emptyIndexes.length || parsedTargets.ids.length !== 3) {
            logLine('请先填写3个目标词条，三个孔会同时判断', 'error');
            return;
        }

        const maxTimes = Math.max(1, Math.floor(toNumber(config.maxTimes, 200)));
        const delayMs = Math.min(5000, Math.max(0, Math.floor(toNumber(config.delayMs, 0))));
        state.pearlCommandGapMs = Math.min(60000, Math.max(0, Math.floor(toNumber(config.commandGapMs, DEFAULT_PEARL_COMMAND_GAP_MS))));
        state.nextPearlCommandAt = 0;
        state.operationBackoffIndex = 0;
        const minColor = Math.max(0, Math.floor(toNumber(config.minColor, 0)));
        const minAttrNum = Math.max(0, Math.floor(toNumber(config.minAttrNum, 0)));

        state.running = true;
        state.stopRequested = false;
        state.quenchTimes = 0;
        state.commandsSinceSync = 0;
        renderButtons();

        try {
            await claimMailAndRefresh('进程开始前');

            state.selectedKey = config.selectedKey || els.fishSelect?.value || '';
            const fish = getSelectedFish();
            if (!fish) {
                throw new Error('请先刷新并选择一条金鱼');
            }
            if (!fish.active || !fish.pearlId) {
                throw new Error(`${fish.fishName} 未激活鱼珠，不能进行灵贝洗练`);
            }

            let allowedTimes = assertRoundAndShellLimits(maxTimes, config.allowLowRound);
            logLine(`目标词条：${formatTargets(parsedTargets)}；选择金鱼：${fish.fishName} / ${fish.heroName}`);
            logLine('流程：待选命中目标词条立即装配；最低颜色/数值只判断已装配三孔');

            while (!state.stopRequested && state.quenchTimes < allowedTimes) {
                const currentFish = getSelectedFish();
                const pearlData = getCurrentPearlData(currentFish);
                if (!currentFish || !pearlData) {
                    throw new Error('当前金鱼或鱼珠数据丢失，请刷新后重试');
                }

                const slotProgress = getSlotProgress(pearlData, parsedTargets, minColor, minAttrNum);
                if (slotProgress.allValue) {
                    logLine(`三孔目标词条且数值达标：${formatSlotSummary(pearlData)}`, 'success');
                    break;
                }

                const tmpSlot = normalizeTmpSlot(pearlData.tmpSlot);
                if (shouldEquipTmpSlot(tmpSlot, slotProgress, parsedTargets)) {
                    const reason = getTmpEquipReason(slotProgress);
                    logLine(`${formatProgressStage(slotProgress)}，准备装配：${formatSlot(tmpSlot)}`);
                    await replaceMatchedTempSlot(currentFish, tmpSlot, reason);
                    await syncIfNeeded();
                    await sleep(delayMs);
                    continue;
                }

                if (shouldStopByRoundLimit()) {
                    logLine(`当前轮进度已到 ${state.activity.progress}/${ROUND_LIMIT}，停止`, 'warn');
                    break;
                }
                if (toNumber(state.shellCount, 0) <= 0) {
                    if (!(await ensureShellsAvailable(config.allowLowRound))) {
                        break;
                    }
                }

                if (tmpSlot && tmpSlot.colorId >= ORANGE_COLOR_ID) {
                    const giveUpReason = getGiveUpReason(tmpSlot, slotProgress, parsedTargets, minColor, minAttrNum);
                    logLine(`${giveUpReason}，橙/红待选需确认放弃：${formatSlot(tmpSlot)}`, 'warn');
                    await confirmGiveUpTempSlot(currentFish, tmpSlot, giveUpReason || '确认放弃橙/红待选');
                    await syncIfNeeded();
                    await sleep(delayMs);
                    if (state.stopRequested) {
                        break;
                    }
                }

                const quenchResp = await quenchOnce(currentFish);
                syncFromResponse(quenchResp);
                const latestPearl = getCurrentPearlData(currentFish);
                const latestTmp = normalizeTmpSlot(latestPearl?.tmpSlot);
                const latestProgress = getSlotProgress(latestPearl, parsedTargets, minColor, minAttrNum);
                logLine(`本次待选：${formatSlot(latestTmp)}；${formatProgressStage(latestProgress)}；灵贝 ${state.shellCount ?? '--'}，进度 ${state.activity.progress ?? '--'}/${ROUND_LIMIT}`);

                if (shouldEquipTmpSlot(latestTmp, latestProgress, parsedTargets)) {
                    const reason = getTmpEquipReason(latestProgress);
                    await replaceMatchedTempSlot(currentFish, latestTmp, reason);
                    await syncIfNeeded();
                    await sleep(delayMs);
                    continue;
                }

                await syncIfNeeded();
                await sleep(delayMs);

                const remainByProgress = Math.max(0, ROUND_LIMIT - toNumber(state.activity.progress, 0));
                allowedTimes = Math.min(allowedTimes, state.quenchTimes + remainByProgress);
            }

            if (state.stopRequested) {
                logLine('已按停止按钮中断', 'warn');
            } else if (state.quenchTimes >= allowedTimes) {
                logLine(`已达到本次洗练次数上限：${state.quenchTimes}/${allowedTimes}`, 'warn');
            }

        } catch (error) {
            logLine(error.message || String(error), error.isStopRequest ? 'warn' : 'error');
        } finally {
            // A previous stop ends quenching; the requested mail cleanup still runs.
            state.stopRequested = false;
            renderButtons();
            try {
                await claimMailAndRefresh('进程结束后');
            } catch (error) {
                logLine(`结束后领取邮件/刷新失败：${error.message || String(error)}`, 'warn');
            } finally {
                logLine(`结束：本次洗练 ${state.quenchTimes} 次，灵珠 ${state.pearlCount ?? '--'}，灵贝 ${state.shellCount ?? '--'}，进度 ${state.activity.progress ?? '--'}/${ROUND_LIMIT}`);
                state.running = false;
                state.stopRequested = false;
                renderButtons();
                saveConfig();
            }
        }
    }

    function sleep(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    function stopAutoQuench() {
        if (!state.running) {
            return;
        }
        state.stopRequested = true;
        renderButtons();
        logLine('收到停止请求，当前命令结束后停止');
    }

    function applyStoredUiPosition(config) {
        state.ui.buttonLeft = toStoredCoord(config.buttonLeft);
        state.ui.buttonTop = toStoredCoord(config.buttonTop);
        state.ui.panelLeft = toStoredCoord(config.panelLeft);
        state.ui.panelTop = toStoredCoord(config.panelTop);
    }

    function positionFloatingButton() {
        if (!els.floatButton) {
            return;
        }
        const viewport = getViewportSize();
        const size = getElementSize(els.floatButton, 52, 38);
        let left = state.ui.buttonLeft;
        let top = state.ui.buttonTop;

        if (!Number.isFinite(left) || !Number.isFinite(top)) {
            left = viewport.width - size.width - 16;
            top = viewport.height - size.height - 176;
        }

        const clamped = clampElementPosition(els.floatButton, left, top, 8);
        setFixedPosition(els.floatButton, clamped.left, clamped.top);
        state.ui.buttonLeft = clamped.left;
        state.ui.buttonTop = clamped.top;
    }

    function positionPanel(useStored = true) {
        if (!els.panel || els.panel.classList.contains('xyzw-paq-hidden')) {
            return;
        }

        let left = useStored ? state.ui.panelLeft : null;
        let top = useStored ? state.ui.panelTop : null;

        if (!Number.isFinite(left) || !Number.isFinite(top)) {
            const buttonRect = els.floatButton?.getBoundingClientRect();
            const panelSize = getElementSize(els.panel, 390, 520);
            const viewport = getViewportSize();

            if (buttonRect) {
                left = buttonRect.left + buttonRect.width - panelSize.width;
                top = buttonRect.top - panelSize.height - 8;
                if (top < 8) {
                    top = buttonRect.bottom + 8;
                }
            } else {
                left = viewport.width - panelSize.width - 16;
                top = viewport.height - panelSize.height - 16;
            }
        }

        const clamped = clampElementPosition(els.panel, left, top, 8);
        setFixedPosition(els.panel, clamped.left, clamped.top);
        state.ui.panelLeft = clamped.left;
        state.ui.panelTop = clamped.top;
    }

    function clampFloatingUi() {
        positionFloatingButton();
        positionPanel(true);
    }

    function installBoundedDrag(handle, target, onMove, onEnd) {
        let drag = null;

        handle.addEventListener('pointerdown', (event) => {
            if (event.button !== undefined && event.button !== 0) {
                return;
            }
            if (handle !== target && event.target.closest('button, input, select, textarea, label, a')) {
                return;
            }
            const rect = target.getBoundingClientRect();
            drag = {
                pointerId: event.pointerId,
                startX: event.clientX,
                startY: event.clientY,
                left: rect.left,
                top: rect.top,
                moved: false
            };
            target.classList.add('xyzw-paq-dragging');
            handle.setPointerCapture?.(event.pointerId);
            event.preventDefault();
        });

        handle.addEventListener('pointermove', (event) => {
            if (!drag || event.pointerId !== drag.pointerId) {
                return;
            }
            const dx = event.clientX - drag.startX;
            const dy = event.clientY - drag.startY;
            if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
                drag.moved = true;
            }
            const clamped = clampElementPosition(target, drag.left + dx, drag.top + dy, 8);
            setFixedPosition(target, clamped.left, clamped.top);
            onMove?.(clamped.left, clamped.top, drag.moved);
            event.preventDefault();
        });

        const finishDrag = (event) => {
            if (!drag || event.pointerId !== drag.pointerId) {
                return;
            }
            const moved = drag.moved;
            handle.releasePointerCapture?.(event.pointerId);
            target.classList.remove('xyzw-paq-dragging');
            drag = null;
            if (moved) {
                target.dataset.dragMoved = '1';
                windowRef.setTimeout(() => {
                    if (target.dataset.dragMoved === '1') {
                        delete target.dataset.dragMoved;
                    }
                }, 250);
            }
            onEnd?.(moved);
        };

        handle.addEventListener('pointerup', finishDrag);
        handle.addEventListener('pointercancel', finishDrag);
    }

    function createUI() {
        const style = document.createElement('style');
        style.textContent = `
            #${SCRIPT_ID}-btn {
                position: fixed;
                right: 16px;
                bottom: 176px;
                z-index: 999998;
                width: 24px;
                height: 24px;
                min-width: 24px;
                min-height: 24px;
                aspect-ratio: 1 / 1;
                flex: 0 0 24px;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                border: 0;
                border-radius: 50%;
                background: transparent;
                color: transparent;
                font-size: 14px;
                font-weight: 700;
                cursor: grab;
                user-select: none;
                touch-action: none;
                box-shadow: none;
                line-height: 0;
            }
            #${SCRIPT_ID}-btn.xyzw-paq-dragging {
                cursor: grabbing;
                opacity: .92;
            }
            #${SCRIPT_ID}-btn .xyzw-paq-palette {
                position: relative;
                display: block;
                width: 18px;
                height: 18px;
                min-width: 18px;
                min-height: 18px;
                aspect-ratio: 1 / 1;
                flex: 0 0 18px;
                border: 2px solid rgba(255, 255, 255, .95);
                border-radius: 50%;
                background:
                    repeating-conic-gradient(from -15deg, rgba(255, 255, 255, .95) 0deg 2deg, transparent 2deg 30deg),
                    conic-gradient(
                    #ff2400 0deg 30deg,
                    #ff7a00 30deg 60deg,
                    #ffd400 60deg 90deg,
                    #a8ef00 90deg 120deg,
                    #29e600 120deg 150deg,
                    #00b879 150deg 180deg,
                    #00cfe8 180deg 210deg,
                    #168cff 210deg 240deg,
                    #3020e8 240deg 270deg,
                    #7a00d9 270deg 300deg,
                    #e000c8 300deg 330deg,
                    #ff0062 330deg 360deg
                );
                box-shadow: 0 1px 4px rgba(0, 0, 0, .4);
            }
            #${SCRIPT_ID}-btn .xyzw-paq-palette::before {
                content: '';
                position: absolute;
                inset: 3px;
                border: 1px solid rgba(255, 255, 255, .95);
                border-radius: 50%;
                background: conic-gradient(#ff9d00, #fff000, #00a86b, #004be8, #a0009c, #ff1717, #ff9d00);
            }
            #${SCRIPT_ID}-btn .xyzw-paq-palette::after {
                content: '';
                position: absolute;
                left: 6px;
                top: 6px;
                width: 3px;
                height: 3px;
                border-radius: 50%;
                background: #fffdf7;
                box-shadow: 0 0 0 1px rgba(70, 45, 25, .28);
            }
            #${SCRIPT_ID}-panel {
                position: fixed;
                right: 16px;
                bottom: 220px;
                z-index: 999998;
                width: min(390px, calc(100vw - 16px));
                max-width: calc(100vw - 16px);
                max-height: calc(100vh - 16px);
                overflow: hidden;
                display: flex;
                flex-direction: column;
                border: 1px solid rgba(120, 72, 36, .34);
                border-radius: 8px;
                background: #fff8ed;
                color: #3f2718;
                box-shadow: 0 12px 36px rgba(45, 30, 18, .32);
                font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif;
                font-size: 13px;
            }
            #${SCRIPT_ID}-panel.xyzw-paq-hidden {
                display: none;
            }
            #${SCRIPT_ID}-panel * {
                box-sizing: border-box;
            }
            .xyzw-paq-head {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                padding: 9px 10px;
                background: #8a4f22;
                color: #fff7ed;
                font-weight: 700;
                cursor: move;
                user-select: none;
                touch-action: none;
            }
            #${SCRIPT_ID}-panel.xyzw-paq-dragging .xyzw-paq-head {
                cursor: grabbing;
            }
            .xyzw-paq-close {
                width: 26px;
                height: 26px;
                border: 0;
                border-radius: 6px;
                background: rgba(255, 255, 255, .16);
                color: #fff;
                cursor: pointer;
                font-size: 16px;
                line-height: 1;
            }
            .xyzw-paq-body {
                overflow: auto;
                padding: 10px;
            }
            .xyzw-paq-stats {
                display: grid;
                grid-template-columns: repeat(5, minmax(0, 1fr));
                gap: 6px;
                margin-bottom: 10px;
            }
            .xyzw-paq-stat {
                border: 1px solid #ead4b8;
                border-radius: 6px;
                background: #fffdf7;
                padding: 6px;
                min-width: 0;
            }
            .xyzw-paq-stat b {
                display: block;
                font-size: 11px;
                color: #8a5a2c;
                font-weight: 600;
                margin-bottom: 2px;
            }
            .xyzw-paq-stat span {
                display: block;
                color: #2d1c11;
                font-weight: 700;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            .xyzw-paq-field {
                margin-bottom: 8px;
            }
            .xyzw-paq-field label {
                display: block;
                color: #6b3f20;
                font-size: 12px;
                font-weight: 700;
                margin-bottom: 4px;
            }
            .xyzw-paq-row {
                display: grid;
                grid-template-columns: repeat(3, minmax(0, 1fr));
                gap: 8px;
            }
            .xyzw-paq-target-grid {
                display: grid;
                grid-template-columns: repeat(3, minmax(0, 1fr));
                gap: 6px;
            }
            .xyzw-paq-target-rule {
                display: grid;
                gap: 4px;
                min-width: 0;
            }
            .xyzw-paq-threshold {
                display: grid;
                grid-template-columns: 56px minmax(0, 1fr);
                align-items: center;
                gap: 3px;
                min-width: 0;
                color: #6b3f20;
                font-size: 11px;
                white-space: nowrap;
            }
            .xyzw-paq-threshold .xyzw-paq-control {
                min-width: 0;
            }
            .xyzw-paq-control {
                width: 100%;
                min-width: 0;
                min-height: 32px;
                border: 1px solid #d7b98d;
                border-radius: 6px;
                background: #fffdf8;
                color: #2f2118;
                padding: 5px 7px;
                outline: none;
                font-size: 13px;
            }
            .xyzw-paq-control:focus {
                border-color: #b7742b;
                box-shadow: 0 0 0 2px rgba(183, 116, 43, .16);
            }
            .xyzw-paq-check {
                display: flex;
                align-items: center;
                gap: 6px;
                color: #5f3b20;
                margin: 7px 0 10px;
                user-select: none;
            }
            .xyzw-paq-help {
                margin: -2px 0 8px;
                color: #8a5a2c;
                font-size: 11px;
                line-height: 1.4;
            }
            .xyzw-paq-actions {
                display: grid;
                grid-template-columns: 1fr 1fr 1fr;
                gap: 8px;
                margin: 10px 0;
            }
            .xyzw-paq-button {
                min-height: 34px;
                border: 0;
                border-radius: 6px;
                cursor: pointer;
                font-weight: 700;
                color: #fff;
                background: #7b4a24;
            }
            .xyzw-paq-button.secondary {
                background: #6b7280;
            }
            .xyzw-paq-button.danger {
                background: #b42318;
            }
            .xyzw-paq-button:disabled {
                cursor: not-allowed;
                opacity: .55;
            }
            .xyzw-paq-log {
                height: 170px;
                overflow: auto;
                border: 1px solid #ead4b8;
                border-radius: 6px;
                background: #2b211b;
                color: #fef3c7;
                padding: 7px;
                font-family: Consolas, "Microsoft YaHei Mono", monospace;
                font-size: 12px;
                line-height: 1.45;
                white-space: pre-wrap;
            }
            .xyzw-paq-ok { color: #86efac; }
            .xyzw-paq-warn { color: #fde68a; }
            .xyzw-paq-error { color: #fca5a5; }
            @media (max-width: 360px) {
                .xyzw-paq-stats {
                    grid-template-columns: repeat(2, 1fr);
                }
                .xyzw-paq-row,
                .xyzw-paq-target-grid,
                .xyzw-paq-actions {
                    grid-template-columns: 1fr;
                }
            }
        `;
        document.documentElement.appendChild(style);

        const config = loadConfig();
        applyStoredUiPosition(config);
        const button = document.createElement('button');
        button.id = `${SCRIPT_ID}-btn`;
        button.type = 'button';
        button.title = '打开自动灵贝洗练';
        button.setAttribute('aria-label', '打开自动灵贝洗练');
        button.innerHTML = '<span class="xyzw-paq-palette" aria-hidden="true"></span>';

        const panel = document.createElement('div');
        panel.id = `${SCRIPT_ID}-panel`;
        if (!config.panelOpen) {
            panel.classList.add('xyzw-paq-hidden');
        }

        panel.innerHTML = `
            <div class="xyzw-paq-head">
                <span>自动灵贝洗练</span>
                <button class="xyzw-paq-close" type="button" data-role="close">×</button>
            </div>
            <div class="xyzw-paq-body">
                <div class="xyzw-paq-stats">
                    <div class="xyzw-paq-stat"><b>灵珠</b><span data-role="pearl">--</span></div>
                    <div class="xyzw-paq-stat"><b>灵贝</b><span data-role="shell">--</span></div>
                    <div class="xyzw-paq-stat"><b>进度</b><span data-role="progress">--/200</span></div>
                    <div class="xyzw-paq-stat"><b>轮次</b><span data-role="rounds">--</span></div>
                    <div class="xyzw-paq-stat"><b>命令</b><span data-role="commands">0</span></div>
                </div>
                <div class="xyzw-paq-field">
                    <label>金鱼</label>
                    <select class="xyzw-paq-control" data-role="fish"></select>
                </div>
                <div class="xyzw-paq-field">
                    <label>目标词条及对应孔位要求（三孔同时判断）</label>
                    <div class="xyzw-paq-target-grid">
                        ${[1, 2, 3].map((index) => `
                            <div class="xyzw-paq-target-rule">
                                <select class="xyzw-paq-control" data-role="target${index}"></select>
                                <div class="xyzw-paq-threshold"><span>最低颜色</span><select class="xyzw-paq-control" data-role="minColor${index}">
                            <option value="0">任意</option>
                            <option value="1">白</option>
                            <option value="2">绿</option>
                            <option value="3">蓝</option>
                            <option value="4">紫</option>
                            <option value="5">橙</option>
                            <option value="6">红</option>
                                </select></div>
                                <div class="xyzw-paq-threshold"><span>最低数值</span><input class="xyzw-paq-control" data-role="minAttrNum${index}" type="number" min="0" max="100" step="1" /></div>
                            </div>`).join('')}
                    </div>
                    <div class="xyzw-paq-help">每个目标词条分别判断已装配孔的颜色和数值；待选只按目标词条匹配。</div>
                </div>
                <div class="xyzw-paq-row">
                    <div class="xyzw-paq-field">
                        <label>目标洗练数</label>
                        <input class="xyzw-paq-control" data-role="maxTimes" type="number" min="1" max="200" step="1" />
                    </div>
                    <div class="xyzw-paq-field">
                        <label>洗练间隔（毫秒）</label>
                        <input class="xyzw-paq-control" data-role="commandGapMs" type="number" min="0" max="60000" step="10" />
                    </div>
                    <div class="xyzw-paq-field">
                        <label>额外等待（毫秒）</label>
                        <input class="xyzw-paq-control" data-role="delayMs" type="number" min="0" max="5000" step="10" />
                    </div>
                </div>
                <div class="xyzw-paq-help">洗练间隔从上一条命令成功后计时，适用于洗练、装配、放弃；额外等待计入间隔，0表示不额外等待。修改后下次开始使用。</div>
                <div class="xyzw-paq-help">操作过快自动避让：5秒 → 8秒 → 10秒，持续失败保持10秒；成功一次重置为5秒，暂停时可停止。</div>
                <label class="xyzw-paq-check">
                    <input type="checkbox" data-role="allowLowRound" />
                    <span>进度0且灵贝少于130也继续</span>
                </label>
                <div class="xyzw-paq-actions">
                    <button class="xyzw-paq-button secondary" type="button" data-role="refresh">刷新列表</button>
                    <button class="xyzw-paq-button secondary" type="button" data-role="activate">激活金鱼</button>
                    <button class="xyzw-paq-button" type="button" data-role="start">开始</button>
                    <button class="xyzw-paq-button danger" type="button" data-role="stop">停止</button>
                </div>
                <div class="xyzw-paq-help">激活金鱼：对选中但「未激活」的金鱼消耗 1 个灵贝完成激活（首次洗练 pearlId=0），激活后自动选中该鱼。</div>
                <div class="xyzw-paq-log" data-role="log"></div>
            </div>
        `;

        document.body.appendChild(button);
        document.body.appendChild(panel);

        els.panel = panel;
        els.floatButton = button;
        els.shell = panel.querySelector('[data-role="shell"]');
        els.pearl = panel.querySelector('[data-role="pearl"]');
        els.progress = panel.querySelector('[data-role="progress"]');
        els.rounds = panel.querySelector('[data-role="rounds"]');
        els.commands = panel.querySelector('[data-role="commands"]');
        els.fishSelect = panel.querySelector('[data-role="fish"]');
        els.targetInputs = [
            panel.querySelector('[data-role="target1"]'),
            panel.querySelector('[data-role="target2"]'),
            panel.querySelector('[data-role="target3"]')
        ];
        els.minColors = [1, 2, 3].map((index) => panel.querySelector(`[data-role="minColor${index}"]`));
        els.minAttrNums = [1, 2, 3].map((index) => panel.querySelector(`[data-role="minAttrNum${index}"]`));
        els.maxTimes = panel.querySelector('[data-role="maxTimes"]');
        els.delayMs = panel.querySelector('[data-role="delayMs"]');
        els.commandGapMs = panel.querySelector('[data-role="commandGapMs"]');
        els.allowLowRound = panel.querySelector('[data-role="allowLowRound"]');
        els.refreshBtn = panel.querySelector('[data-role="refresh"]');
        els.activateBtn = panel.querySelector('[data-role="activate"]');
        els.startBtn = panel.querySelector('[data-role="start"]');
        els.stopBtn = panel.querySelector('[data-role="stop"]');
        els.log = panel.querySelector('[data-role="log"]');

        const targetValues = getTargetTextsFromConfig(config);
        els.targetInputs.forEach((select, index) => {
            select.textContent = '';
            const emptyOption = document.createElement('option');
            emptyOption.value = '';
            emptyOption.textContent = `目标${index + 1}`;
            select.appendChild(emptyOption);
            Object.entries(PEARL_ATTRS).forEach(([attrId, attr]) => {
                const option = document.createElement('option');
                option.value = attr.name;
                option.textContent = attr.name;
                option.dataset.attrId = attrId;
                select.appendChild(option);
            });
            const attrId = resolveTargetToken(targetValues[index]);
            select.value = attrId ? PEARL_ATTRS[attrId].name : '';
        });
        els.minColors.forEach((el, index) => { el.value = config[`minColor${index + 1}`] ?? config.minColor ?? '0'; });
        els.minAttrNums.forEach((el, index) => { el.value = config[`minAttrNum${index + 1}`] ?? config.minAttrNum ?? '0'; });
        els.maxTimes.value = config.maxTimes || '200';
        els.delayMs.value = config.delayMs ?? '0';
        els.commandGapMs.value = config.commandGapMs ?? String(DEFAULT_PEARL_COMMAND_GAP_MS);
        els.allowLowRound.checked = !!config.allowLowRound;
        state.selectedKey = config.selectedKey || '';
        positionFloatingButton();
        positionPanel(true);

        installBoundedDrag(button, button, (left, top) => {
            state.ui.buttonLeft = left;
            state.ui.buttonTop = top;
        }, (moved) => {
            if (moved) {
                saveConfig();
            }
        });

        installBoundedDrag(panel.querySelector('.xyzw-paq-head'), panel, (left, top) => {
            state.ui.panelLeft = left;
            state.ui.panelTop = top;
        }, (moved) => {
            if (moved) {
                saveConfig();
            }
        });

        windowRef.addEventListener('resize', () => {
            clampFloatingUi();
            saveConfig();
        });

        button.addEventListener('click', () => {
            if (button.dataset.dragMoved === '1') {
                delete button.dataset.dragMoved;
                return;
            }
            const willOpen = panel.classList.contains('xyzw-paq-hidden');
            panel.classList.toggle('xyzw-paq-hidden');
            if (willOpen) {
                positionPanel(true);
            }
            saveConfig({ panelOpen: !panel.classList.contains('xyzw-paq-hidden') });
        });
        panel.querySelector('[data-role="close"]').addEventListener('click', () => {
            panel.classList.add('xyzw-paq-hidden');
            saveConfig({ panelOpen: false });
        });
        els.refreshBtn.addEventListener('click', () => {
            refreshAll(true).catch((error) => logLine(error.message || String(error), 'error'));
        });
        els.activateBtn.addEventListener('click', () => {
            activateSelectedFish().catch((error) => logLine(error.message || String(error), 'error'));
        });
        els.startBtn.addEventListener('click', startAutoQuench);
        els.stopBtn.addEventListener('click', stopAutoQuench);
        els.fishSelect.addEventListener('change', () => {
            state.selectedKey = els.fishSelect.value || '';
            saveConfig({ selectedKey: state.selectedKey });
        });

        [...els.targetInputs, ...els.minColors, ...els.minAttrNums, els.maxTimes, els.delayMs, els.commandGapMs, els.allowLowRound].forEach((el) => {
            el.addEventListener('change', () => saveConfig());
            el.addEventListener('input', () => saveConfig());
        });

        renderFishSelect();
        renderAll();
        logLine('脚本已加载，先点“刷新列表”获取金鱼');
    }

    function renderFishSelect() {
        if (!els.fishSelect) {
            return;
        }
        const previous = els.fishSelect.value || state.selectedKey;
        els.fishSelect.textContent = '';

        if (!state.fishList.length) {
            const option = document.createElement('option');
            option.value = '';
            option.textContent = '未获取到金鱼，请刷新';
            els.fishSelect.appendChild(option);
            return;
        }

        state.fishList.forEach((fish) => {
            const option = document.createElement('option');
            option.value = fish.key;
            // ✅ 未激活的金鱼也允许选中：用于「激活金鱼」按钮（点开始洗练时仍会校验是否已激活）
            option.disabled = false;
            const status = fish.active ? '已激活' : '未激活';
            const slots = fish.active ? ` | ${formatSlotSummary(fish.pearlData)}` : '';
            option.textContent = `${status} | ${fish.fishName} | ${fish.heroName} | 鱼${fish.artifactId} | 珠${fish.pearlId || '-'}${slots}`;
            els.fishSelect.appendChild(option);
        });

        const canRestore = Array.from(els.fishSelect.options).some((option) => option.value === previous && !option.disabled);
        if (canRestore) {
            els.fishSelect.value = previous;
        } else {
            const firstActive = state.fishList.find((fish) => fish.active);
            if (firstActive) {
                els.fishSelect.value = firstActive.key;
                state.selectedKey = firstActive.key;
            }
        }
    }

    function formatActivityRounds() {
        const { rounds, maxRounds } = state.activity;
        if (rounds === null) {
            return '--';
        }
        return maxRounds > 0 ? `${rounds}/${maxRounds}` : String(rounds);
    }

    function renderStatus() {
        if (!els.shell) {
            return;
        }
        const progress = state.activity.progress;
        els.shell.textContent = state.shellCount === null ? '--' : String(state.shellCount);
        els.pearl.textContent = state.pearlCount === null ? '--' : String(state.pearlCount);
        els.progress.textContent = progress === null ? `--/${ROUND_LIMIT}` : `${progress}/${ROUND_LIMIT}`;
        els.rounds.textContent = formatActivityRounds();
        els.commands.textContent = `${state.commandsSinceSync}/${COMMAND_SYNC_INTERVAL}`;
    }

    function renderButtons() {
        if (!els.startBtn) {
            return;
        }
        const busy = state.running || state.activating;
        els.startBtn.disabled = busy;
        els.refreshBtn.disabled = busy;
        if (els.activateBtn) {
            els.activateBtn.disabled = busy;
        }
        els.stopBtn.disabled = !state.running || state.stopRequested;
        els.fishSelect.disabled = busy;
    }

    function renderAll() {
        renderFishSelect();
        renderStatus();
        renderButtons();
    }

    function logLine(message, type = 'info') {
        const now = new Date();
        const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
        const text = `[${time}] ${message}`;
        console.log(`[自动灵贝洗练] ${message}`);
        if (!els.log) {
            return;
        }
        const line = document.createElement('div');
        if (type === 'success') {
            line.className = 'xyzw-paq-ok';
        } else if (type === 'warn') {
            line.className = 'xyzw-paq-warn';
        } else if (type === 'error') {
            line.className = 'xyzw-paq-error';
        }
        line.textContent = text;
        els.log.appendChild(line);
        while (els.log.childElementCount > 160) {
            els.log.removeChild(els.log.firstChild);
        }
        els.log.scrollTop = els.log.scrollHeight;
    }

    function boot() {
        if (document.body) {
            createUI();
            return;
        }
        setTimeout(boot, 200);
    }

    boot();
})();
