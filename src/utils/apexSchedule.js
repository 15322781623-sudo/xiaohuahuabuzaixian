/**
 * 逐鹿盐山（Apex）赛程服务
 *
 * 数据来源：游戏官方 CDN
 *   1. data/version.json            → { version: "f954bf2b6d" }
 *   2. data/<version>/config.json   → ApexScheduleConf 赛程表
 *
 * 缓存策略（按需求）：
 *   - 每小时检查一次 version.json（版本没变就只刷新检查时间，不重复下载 config）
 *   - 赛程缓存最长有效 6 小时；超过 6 小时且本次更新失败 → 返回 ok:false，调用方应暂停竞猜
 *
 * 窗口规则：
 *   - serverDate：比赛日期，按北京时间 +08:00 解析
 *   - 只生成 ApexStage ≥ 4（即每轮 20-26 号槽位：64强…决赛）的竞猜窗口
 *   - fightTime：当天开战时间（当天秒数）＝竞猜截止时间
 *   - endTime：同一天同届有第二场时，前一场的结束时间作为第二场的开放时间
 *   - 触发时间 = max(opensAt, closesAt - advanceMinutes)，默认提前 60 分钟（最长 10 小时）
 */

export const APEX_CDN = "https://xxz-xyzw-res.hortorgames.com";
const VERSION_URL = `${APEX_CDN}/data/version.json`;
const configUrl = (version) => `${APEX_CDN}/data/${version}/config.json`;

const CACHE_KEY = "apex_schedule_cache_v1";
const CACHE_MAX_AGE_MS = 6 * 60 * 60 * 1000; // 缓存最长有效 6 小时
const CHECK_INTERVAL_MS = 60 * 60 * 1000; // 每小时检查一次更新
const FETCH_TIMEOUT_MS = 20000;

/** 每轮的场次数：1-19 为小组赛，20-26 为淘汰赛（64强…决赛） */
export const APEX_ROUND_SIZE = 26;

/** 淘汰赛槽位（local）→ 阶段名 */
export const APEX_STAGE_LABELS = {
  20: "64强",
  21: "32强",
  22: "16强",
  23: "8强",
  24: "4强",
  25: "半决赛",
  26: "决赛",
};

/** ApexStage 最小值（≥4 才是淘汰赛，才生成竞猜窗口） */
const MIN_APEX_STAGE = 4;

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

const readCache = () => {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch (_) {
    return null;
  }
};

const writeCache = (data) => {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(data));
  } catch (e) {
    console.warn("[apexSchedule] 写入缓存失败", e);
  }
};

const fetchJson = async (url, timeout = FETCH_TIMEOUT_MS) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, { signal: controller.signal, cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
};

/** 把 "2026/11/02" 按北京时间解析成当天 00:00 的时间戳 */
export const parseBeijingDate = (serverDate) => {
  const m = String(serverDate || "").match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (!m) return null;
  const [, y, mo, d] = m;
  return Date.UTC(Number(y), Number(mo) - 1, Number(d)) - BEIJING_OFFSET_MS;
};

/** 当天秒数 → 时间戳（允许负数，表示当天 00:00 之前） */
const daySecondsToTs = (dayStartTs, seconds) => {
  const n = Number(seconds);
  if (!Number.isFinite(n) || !dayStartTs) return null;
  return dayStartTs + n * 1000;
};

/**
 * 拉取赛程（带缓存）
 * @returns {Promise<{ok:boolean, stale:boolean, version:string|null, conf:object|null, checkedAt:number, fetchedAt:number, error:string|null}>}
 */
export const loadApexSchedule = async ({ force = false } = {}) => {
  const now = Date.now();
  const cache = readCache();

  const freshEnough = cache && cache.conf && now - cache.fetchedAt < CACHE_MAX_AGE_MS;
  const needCheck = force || !cache || !cache.checkedAt || now - cache.checkedAt >= CHECK_INTERVAL_MS;

  if (!needCheck) {
    return {
      ok: true,
      stale: now - cache.fetchedAt >= CACHE_MAX_AGE_MS,
      version: cache.version || null,
      conf: cache.conf,
      checkedAt: cache.checkedAt,
      fetchedAt: cache.fetchedAt,
      error: null,
    };
  }

  // 每小时一次的版本检查
  try {
    const versionRes = await fetchJson(VERSION_URL);
    const version = String(versionRes?.version || "").trim();
    if (!version) throw new Error("version.json 缺少 version 字段");

    // 版本未变化且缓存可用 → 只更新检查时间
    if (cache && cache.conf && cache.version === version) {
      const next = { ...cache, checkedAt: now };
      writeCache(next);
      return {
        ok: true,
        stale: now - next.fetchedAt >= CACHE_MAX_AGE_MS,
        version,
        conf: next.conf,
        checkedAt: now,
        fetchedAt: next.fetchedAt,
        error: null,
      };
    }

    // 版本变化（或无缓存）→ 下载 config.json 并只保留 ApexScheduleConf
    const config = await fetchJson(configUrl(version));
    const conf = config?.ApexScheduleConf;
    if (!conf || typeof conf !== "object") throw new Error("config.json 缺少 ApexScheduleConf");

    const next = { version, checkedAt: now, fetchedAt: now, conf };
    writeCache(next);
    return { ok: true, stale: false, version, conf, checkedAt: now, fetchedAt: now, error: null };
  } catch (e) {
    const message = e?.name === "AbortError" ? "请求超时" : e?.message || String(e);
    console.warn("[apexSchedule] 更新赛程失败:", message);
    // 更新失败：6 小时内仍可用旧缓存，否则判定失效（调用方应暂停竞猜）
    if (freshEnough) {
      const next = { ...cache, checkedAt: now };
      writeCache(next);
      return {
        ok: true,
        stale: true,
        version: cache.version || null,
        conf: cache.conf,
        checkedAt: now,
        fetchedAt: cache.fetchedAt,
        error: message,
      };
    }
    return {
      ok: false,
      stale: true,
      version: cache?.version || null,
      conf: cache?.conf || null,
      checkedAt: now,
      fetchedAt: cache?.fetchedAt || 0,
      error: message,
    };
  }
};

/**
 * 生成竞猜窗口
 * @param {object} conf ApexScheduleConf
 * @param {{advanceMinutes?:number}} options 触发提前量（分钟），默认 60，上限 600（10 小时）
 * @returns {Array<object>} 按触发时间升序
 */
export const buildApexWindows = (conf, { advanceMinutes = 60 } = {}) => {
  if (!conf || typeof conf !== "object") return [];
  const advanceMs = Math.min(600, Math.max(0, Number(advanceMinutes) || 0)) * 60 * 1000;

  const items = Object.values(conf)
    .filter((item) => item && item.serverDate)
    .map((item) => {
      const round = Number(item.round) || 0;
      const id = Number(item.id) || 0;
      const groupId = round > 0 ? round - 1 : 0;
      const local = id && groupId >= 0 ? id - groupId * APEX_ROUND_SIZE : 0;
      const dayStart = parseBeijingDate(item.serverDate);
      return {
        id,
        round,
        groupId,
        local,
        apexStage: Number(item.ApexStage) || 0,
        stageLabel: APEX_STAGE_LABELS[local] || (local ? `第${local}场` : "未知"),
        serverDate: item.serverDate,
        dayStart,
        fightAt: dayStart ? daySecondsToTs(dayStart, item.fightTime) : null,
        endAt: dayStart ? daySecondsToTs(dayStart, item.endTime) : null,
        signStartAt: dayStart ? daySecondsToTs(dayStart, item.signStartTime) : null,
      };
    })
    .filter((x) => x.id && x.dayStart && x.fightAt && x.apexStage >= MIN_APEX_STAGE)
    .sort((a, b) => a.dayStart - b.dayStart || a.fightAt - b.fightAt || a.local - b.local);

  // 同一天、同一届（同 round）的场次，后一场的开放时间 = 前一场的结束时间
  const lastCloseOfDay = new Map();
  return items.map((x) => {
    const dayKey = `${x.round}|${x.serverDate}`;
    const prevClose = lastCloseOfDay.get(dayKey);
    let openAt;
    if (prevClose) {
      openAt = prevClose;
    } else if (x.signStartAt && x.signStartAt > x.dayStart) {
      openAt = x.signStartAt;
    } else {
      openAt = x.dayStart;
    }
    lastCloseOfDay.set(dayKey, x.endAt || x.fightAt);

    const closesAt = x.fightAt;
    const triggerAt = Math.max(openAt, closesAt - advanceMs);
    return { ...x, opensAt: openAt, closesAt, triggerAt };
  });
};

/** 组合：拉赛程 + 生成窗口 */
export const getApexWindows = async ({ force = false, advanceMinutes = 60 } = {}) => {
  const state = await loadApexSchedule({ force });
  const windows = state.ok ? buildApexWindows(state.conf, { advanceMinutes }) : [];
  return { ...state, windows };
};

/** 取下一个未结束的窗口（closesAt > now） */
export const pickNextApexWindow = (windows, now = Date.now()) => {
  if (!Array.isArray(windows)) return null;
  return windows.find((w) => w.closesAt > now) || null;
};

/** 北京时间展示：2026-11-02 21:30 */
export const formatBeijing = (ts, withTime = true) => {
  if (!ts) return "--";
  const d = new Date(Number(ts) + BEIJING_OFFSET_MS);
  const pad = (n) => String(n).padStart(2, "0");
  const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  if (!withTime) return date;
  return `${date} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};

/** 毫秒 → 03:12:45 / 12:45 */
export const formatCountdown = (ms) => {
  if (!Number.isFinite(ms) || ms <= 0) return "00:00";
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
};

/** 清空缓存（调试/强制刷新用） */
export const clearApexScheduleCache = () => {
  try {
    localStorage.removeItem(CACHE_KEY);
  } catch (_) {
    /* ignore */
  }
};

export const APEX_SCHEDULE_CACHE_KEY = CACHE_KEY;
