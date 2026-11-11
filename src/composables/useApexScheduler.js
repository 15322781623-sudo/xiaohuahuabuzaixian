import { computed, reactive, ref, watch } from "vue";
import { getApexWindows, pickNextApexWindow, formatBeijing } from "@/utils/apexSchedule";

/**
 * 逐鹿盐山定时调度器（模块级单例）
 *
 * 为什么放在 composable 而不是面板组件里：
 *   面板改成「按钮 → 弹窗」后，关掉弹窗组件就被销毁了，若把 setInterval 放在组件里，
 *   关掉弹窗定时就停了。这里把状态与定时器提到模块级，由批量日常页常驻启动，
 *   弹窗只是这套状态的 UI。
 *
 * 规则：
 *   - 赛程来自官方 CDN，每小时检查、缓存最长 6 小时、失效暂停（见 utils/apexSchedule）
 *   - 触发时点 = 开赛前 advanceMinutes 分钟，且不早于该场开放时间
 *   - 触发后记录 key，刷新页面不会重复执行同一场
 */

const KEYS = {
  enabled: "apex_sched_enabled_v1",
  // v2：默认值由 30 分钟改为 60 分钟（1 小时）、上限放宽到 600 分钟（10 小时）；
  //     换 key 让老配置也回到新默认（沿用 cheerCount v2 的做法）
  advance: "apex_sched_advance_v2",
  options: "apex_sched_options_v1",
  last: "apex_sched_last_trigger_v1",
  // v2：已触发过的窗口 key 集合（`${windowId}|${serverDate}`）。
  // 旧的 last 只记「最后一场」，既判不出更早的场次是否跑过，也让面板模式与
  // 定时任务条目模式互相误判（一方触发就把另一方的登记吃掉）。
  triggered: "apex_sched_triggered_v1",
  accounts: "apex_sched_accounts_v1",
  // v2：默认值由 1 调整为 5，换 key 让老配置也回到新默认
  cheerCount: "apex_sched_cheer_cnt_v2",
  // 定时任务条目的待触发登记（原先只存内存，定时刷新页面/重启后丢失 → 到点无反应）
  pending: "apex_sched_pending_v1",
};

const readLS = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch (_) {
    return fallback;
  }
};

const writeLS = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (_) {
    /* ignore */
  }
};

const enabled = ref(readLS(KEYS.enabled, false));
/** 赛前提前量：1~600 分钟（最长 10 小时），默认 60 分钟 */
const MIN_ADVANCE_MINUTES = 1;
const MAX_ADVANCE_MINUTES = 600;
const DEFAULT_ADVANCE_MINUTES = 60;
const clampAdvance = (v) =>
  Math.min(MAX_ADVANCE_MINUTES, Math.max(MIN_ADVANCE_MINUTES, Number(v) || DEFAULT_ADVANCE_MINUTES));
const advanceMinutes = ref(clampAdvance(readLS(KEYS.advance, DEFAULT_ADVANCE_MINUTES)));
const options = reactive(
  Object.assign(
    { cheer: true, guess: true, claimGuess: true, claimApex: false },
    readLS(KEYS.options, {}),
  ),
);
const lastTriggerKey = ref(readLS(KEYS.last, ""));

/**
 * 已触发过的窗口 key 集合。
 * 用集合而非单值：单值只能记住最后一场，导致
 *   ① 无法判断更早的场次是否跑过（也就无法识别「错过了某场」）；
 *   ② 面板模式与定时任务条目模式共用一个 last，谁先触发就把另一方的登记吃掉。
 */
const TRIGGERED_MAX = 200; // 只保留最近 N 条，避免长期使用后无限增长
// ⚠️ 本文件是 .js，不能用 TS 泛型写法（ref<string[]> 会直接语法报错）
const triggeredKeys = ref((() => {
  const raw = readLS(KEYS.triggered, []);
  const list = Array.isArray(raw) ? raw.filter((x) => typeof x === "string" && x) : [];
  // 兼容旧版本只记了「最后一场」的写法
  const legacy = readLS(KEYS.last, "");
  if (legacy && !list.includes(legacy)) list.push(legacy);
  return list.slice(-TRIGGERED_MAX);
})());

/** 该场次是否已经执行过（同一场只跑一次，避免重复下注） */
const isTriggered = (key) => !!key && triggeredKeys.value.includes(key);

/** 标记该场次已执行 */
const markTriggered = (key) => {
  if (!key) return;
  if (!triggeredKeys.value.includes(key)) {
    triggeredKeys.value = [...triggeredKeys.value, key].slice(-TRIGGERED_MAX);
  }
  lastTriggerKey.value = key;
  writeLS(KEYS.triggered, triggeredKeys.value);
  writeLS(KEYS.last, key);
};

/**
 * 清除「已触发」记录。
 * 用途：某场因旧逻辑「先标记后执行」被误记为已触发（实际没执行）时，清除后可按当前赛程重新判定；
 * 也用于用户主动重置。已过竞猜截止时间的窗口仍不会补执行。
 */
const clearApexTriggeredRecords = () => {
  triggeredKeys.value = [];
  lastTriggerKey.value = "";
  lastFireAttemptAt = 0;
  writeLS(KEYS.triggered, []);
  writeLS(KEYS.last, "");
};

// 参与账号：在面板里预设保存，不依赖页面上的勾选
const accountIds = ref(
  (() => {
    const raw = readLS(KEYS.accounts, []);
    return Array.isArray(raw) ? raw.filter((x) => typeof x === "string" && x) : [];
  })(),
);

const getApexSchedulerAccountIds = () => (Array.isArray(accountIds.value) ? [...accountIds.value] : []);

// 每个账号本次助威投多少票：0 = 全部投出，>0 = 只投指定数量（剩余保留）；默认 5
const cheerVoteCount = ref(Math.max(0, Number(readLS(KEYS.cheerCount, 5)) || 0));
const getApexSchedulerCheerCount = () => Math.max(0, Number(cheerVoteCount.value) || 0);

const now = ref(Date.now());
const windows = ref([]);
const state = reactive({
  loading: false,
  ok: true,
  stale: false,
  error: "",
  version: "",
  updatedAt: 0,
  loadedOnce: false,
});

const nextWindow = computed(() => pickNextApexWindow(windows.value, now.value));

const refresh = async ({ force = false } = {}) => {
  state.loading = true;
  try {
    const res = await getApexWindows({ force, advanceMinutes: clampAdvance(advanceMinutes.value) });
    state.ok = res.ok;
    state.stale = !!res.stale;
    state.error = res.error || "";
    state.version = res.version || "";
    state.updatedAt = res.fetchedAt || 0;
    windows.value = res.windows || [];
  } catch (e) {
    state.ok = false;
    state.error = e?.message || String(e);
    windows.value = [];
  } finally {
    state.loadedOnce = true;
    state.loading = false;
  }
};

let tickTimer = null;
let refreshTimer = null;
let started = false;
let busy = false;
/** 赛程未就绪的提示是否已打印（避免 tick 每秒刷屏） */
let _notReadyLogged = false;
/** 页面日志注入（由批量日常页提供 addLog） */
let schedulerLogger = null;
const setApexSchedulerLogger = (fn) => {
  schedulerLogger = typeof fn === "function" ? fn : null;
};
const logSched = (msg, type = "info") => {
  try {
    schedulerLogger?.(msg, type);
  } catch (_) {
    /* ignore */
  }
};
/** 触发失败/被跳过后的重试间隔（避免每秒重复触发与刷日志） */
let lastFireAttemptAt = 0;
const FIRE_RETRY_GAP_MS = 10000;

/** 外部注入：真正的任务执行函数（由批量日常页提供） */
let triggerHandler = null;
/** 外部注入：当前是否有其它任务在跑（有则本轮 tick 跳过、不标记已触发） */
let busyChecker = null;

/**
 * 定时任务条目登记的「逐鹿盐山定时」待触发项。
 *
 * 背景：逐鹿盐山定时此前只能通过「月度 → 逐鹿盐山·定时」面板常驻运行，
 * 用户希望把它也做成一个普通定时任务条目。但逐鹿的下注时机由官方赛程窗口决定
 * （开赛前 advanceMinutes 才开放），不能按定时任务自己的 runTime 直接执行。
 * 因此这里约定：定时任务到点只做「登记」，把账号与勾选项交给本常驻调度器，
 * 由 tick 在赛程窗口真正到达时触发；触发后即消费该登记（同一场只跑一次）。
 */
const pendingTasks = new Map(); // key = `${taskId}|${windowId}|${serverDate}` -> { taskId, options, accountIds, cheerCount }

/** 登记项最长保留 24h（防 localStorage 残留脏数据） */
const PENDING_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** 把内存中的登记同步到 localStorage（页面刷新/定时刷新后仍能恢复） */
const persistPending = () => {
  const at = Date.now();
  writeLS(
    KEYS.pending,
    [...pendingTasks.entries()].map(([key, v]) => ({ key, at, ...v })),
  );
};

// 启动时恢复上次登记的待触发项（丢弃超过 24h 的残留）
(() => {
  const list = readLS(KEYS.pending, []);
  if (!Array.isArray(list)) return;
  const at = Date.now();
  for (const it of list) {
    if (!it || !it.key || !it.taskId) continue;
    if (at - (Number(it.at) || 0) > PENDING_MAX_AGE_MS) continue;
    pendingTasks.set(it.key, {
      taskId: it.taskId,
      options: it.options || {},
      accountIds: Array.isArray(it.accountIds) ? it.accountIds : [],
      cheerCount: Math.max(0, Number(it.cheerCount) || 0),
      maxConcurrent: Math.max(0, Number(it.maxConcurrent) || 0),
    });
  }
})();

const registerPendingTask = (payload) => {
  const { taskId, windowId, serverDate, options, accountIds, cheerCount, maxConcurrent } = payload || {};
  if (!taskId || !windowId || !serverDate) return false;
  const key = `${taskId}|${windowId}|${serverDate}`;
  pendingTasks.set(key, {
    taskId,
    options: { ...(options || {}) },
    accountIds: Array.isArray(accountIds) ? [...accountIds] : [],
    cheerCount: Math.max(0, Number(cheerCount) || 0),
    maxConcurrent: Math.max(0, Number(maxConcurrent) || 0),
  });
  persistPending();
  return true;
};

const unregisterPendingTask = (taskId) => {
  for (const [key, val] of pendingTasks.entries()) {
    if (val.taskId === taskId) pendingTasks.delete(key);
  }
  persistPending();
};

/**
 * 取走与当前窗口匹配的所有登记项（触发后消费掉，避免重复执行）。
 *
 * 缺陷修复：原来只取「第一个」匹配项（后登记的会顶掉先登记的），
 * 多个定时任务条目登记同一场时，只有一个条目的配置生效，其余条目的账号/勾选项被静默丢弃。
 * 现在返回全部匹配项，由 fire() 合并（账号取并集、勾选取并集）后仍只执行一次。
 */
const collectPendingTasks = (windowId, serverDate) => {
  const key = `${windowId}|${serverDate}`;
  const list = [];
  for (const [k, val] of pendingTasks.entries()) {
    if (k.endsWith(key)) {
      list.push(val);
      pendingTasks.delete(k);
    }
  }
  if (list.length) persistPending();
  return list;
};

/** 兼容旧调用：仅取最后一个匹配项 */
const consumePendingTask = (windowId, serverDate) => {
  const list = collectPendingTasks(windowId, serverDate);
  return list.length ? list[list.length - 1] : null;
};

const fire = async (w, reason = "定时", extra = {}) => {
  if (!w || typeof triggerHandler !== "function") return false;
  busy = true;
  let ok = true;
  try {
    // ✅ 缺陷修复：同一场可能同时被「面板模式」与多个「定时任务条目」登记。
    //    原来只取最后一个匹配项，其余条目被静默丢弃（账号/勾选项丢失）；
    //    且面板模式先跑时会把条目登记 consume 掉，导致条目指定的账号整场没参加。
    //    现在取全部匹配项并合并后只执行一次：
    //      账号   → 各来源并集（每个来源都是用户明确勾选要参与的账号）
    //      勾选项 → 任一来源勾选即执行（避免某一来源被漏做）
    //      票数/并发 → 取第一个显式设置的值
    const pendings = collectPendingTasks(w.id, w.serverDate);
    const accountIdSet = new Set(getApexSchedulerAccountIds());
    for (const p of pendings) {
      for (const id of p.accountIds || []) accountIdSet.add(id);
    }
    const mergedAccountIds = [...accountIdSet];

    let mergedOptions = { ...options };
    if (pendings.length) {
      mergedOptions = {
        cheer: pendings.some((p) => p.options?.cheer),
        guess: pendings.some((p) => p.options?.guess),
        claimGuess: pendings.some((p) => p.options?.claimGuess),
        claimApex: pendings.some((p) => p.options?.claimApex),
      };
    }
    const pendingCheerCount = pendings.find((p) => Number.isFinite(Number(p.cheerCount)))?.cheerCount;
    const pendingMaxConcurrent = pendings.find((p) => Number(p.maxConcurrent) > 0)?.maxConcurrent;

    if (pendings.length) {
      console.info(
        `[ApexScheduler] ${w.serverDate} ${w.stageLabel} 合并 ${pendings.length} 个定时任务条目登记 + 面板预设账号，共 ${mergedAccountIds.length} 个账号参与`,
      );
    }

    const ret = await triggerHandler({
      window: w,
      options: mergedOptions,
      advanceMinutes: advanceMinutes.value,
      reason,
      accountIds: mergedAccountIds.length ? mergedAccountIds : undefined,
      cheerCount: pendingCheerCount,
      maxConcurrent: pendingMaxConcurrent,
      ...extra,
    });
    // 处理函数返回 false 表示「本轮跳过/未能执行」，不应把该场记为已触发
    ok = ret !== false;
  } catch (e) {
    console.error("[ApexScheduler] 触发失败", e);
    ok = false;
    logSched(`⏰ 逐鹿盐山定时：${w.serverDate} ${w.stageLabel} 执行异常，将稍后重试`, "error");
  } finally {
    busy = false;
  }
  return ok;
};

/**
 * 因「其它任务占用」而错过窗口的记录：窗口 key → 首次跳过的时间戳。
 * 竞猜窗口只有「开战前 advanceMinutes」这么长（默认 60 分钟，最长 10 小时），
 * 一旦被占用持续到窗口结束，这一场就彻底错过，原来没有任何提示。
 */
const skippedWindows = new Map();

/** 报告「已过期但被占用错过」的窗口（精准：只报确实因占用跳过过的） */
const reportMissedWindows = () => {
  const nowTs = Date.now();
  for (const [key, at] of [...skippedWindows.entries()]) {
    const win = windows.value.find((x) => `${x.id}|${x.serverDate}` === key);
    if (!win) {
      skippedWindows.delete(key);
      continue;
    }
    if (win.closesAt <= nowTs) {
      console.warn(
        `[ApexScheduler] 错过了 ${win.serverDate} ${win.stageLabel} 的竞猜窗口（${formatBeijing(win.closesAt)} 截止）：窗口内其它任务一直占用`,
      );
      skippedWindows.delete(key);
    }
  }
};

const tick = () => {
  now.value = Date.now();
  // 检查上一轮是否有「被占用错过」的窗口过期了
  reportMissedWindows();
  // 触发条件：面板「定时已开启」或存在定时任务登记的待触发项（二者满足其一即可）。
  // 这样即使不打开/不开启面板，用户把「逐鹿盐山定时」做成定时任务条目也能正常按赛程触发。
  const hasPending = pendingTasks.size > 0;
  if (!enabled.value && !hasPending) return;
  if (!state.ok) {
    // 赛程没拉到时 tick 会一直空转，登记永远等不到触发 —— 明确提示一次，避免「没反应」
    if (hasPending && !_notReadyLogged) {
      _notReadyLogged = true;
      console.warn("[ApexScheduler] 赛程未就绪（state.ok=false），逐鹿定时暂缓，等待赛程刷新");
    }
    return;
  }
  _notReadyLogged = false;
  if (busy) return;

  if (typeof busyChecker === "function" && busyChecker()) {
    // ✅ 缺陷修复：原先直接静默 return，窗口只有 30 分钟长，
    //    被其它任务占用到窗口结束就彻底错过，用户只看到「没执行」。
    //    现在记录 + 打一条去重日志（窗口内还会继续尝试，busy 结束即可补上）。
    const w0 = nextWindow.value;
    if (w0 && now.value >= w0.triggerAt && now.value < w0.closesAt) {
      const key0 = `${w0.id}|${w0.serverDate}`;
      if (!skippedWindows.has(key0)) {
        skippedWindows.set(key0, Date.now());
        console.warn(
          `[ApexScheduler] ${w0.serverDate} ${w0.stageLabel} 窗口内其它任务仍在执行，等待其结束后执行（窗口内持续重试）`,
        );
        logSched(
          `⏰ 逐鹿盐山定时：${w0.serverDate} ${w0.stageLabel} 到达触发时间，但定时任务仍在执行，等待其结束后执行（窗口内会持续重试）`,
          "info",
        );
      }
    }
    return;
  }

  const w = nextWindow.value;
  if (!w) return;
  const key = `${w.id}|${w.serverDate}`;
  if (isTriggered(key)) {
    // 该窗口已执行过（面板或条目先跑的）：清掉针对它的残留登记（不动已触发记录）
    consumePendingTask(w.id, w.serverDate);
    skippedWindows.delete(key);
    return;
  }
  // 已过截止时间不补触发，仅记录已处理
  if (now.value > w.closesAt) {
    // 若这一场有登记却已过期，明确报出来（原先静默标记，用户只看到「没反应」）
    const hadPending = [...pendingTasks.keys()].some((k) => k.endsWith(key));
    if (hadPending) {
      console.warn(
        `[ApexScheduler] ${w.serverDate} ${w.stageLabel} 已过竞猜截止时间，登记的逐鹿定时未执行（登记时间晚于窗口或窗口内被占用）`,
      );
      logSched(
        `⏰ 逐鹿盐山定时：${w.serverDate} ${w.stageLabel} 已过竞猜截止时间，登记未执行（请检查条目时间是否晚于窗口，或窗口内被其他任务占用）`,
        "warning",
      );
    }
    markTriggered(key);
    consumePendingTask(w.id, w.serverDate);
    return;
  }
  if (now.value < w.triggerAt) return;
  // ✅ 先执行、成功后才标记「已触发」：
  //    原先先 markTriggered 再 fire，若处理函数因临时占用/异常跳过，这一场会被永久标记，
  //    之后再也不会重试（用户只看到「到点没执行」）。
  if (now.value - lastFireAttemptAt < FIRE_RETRY_GAP_MS) return;
  lastFireAttemptAt = now.value;
  logSched(`⏰ 逐鹿盐山定时：${w.serverDate} ${w.stageLabel} 到达触发时间，开始执行`, "info");
  fire(w, "定时").then((ok) => {
    if (ok) {
      markTriggered(key);
      return;
    }
    logSched(
      `⏰ 逐鹿盐山定时：${w.serverDate} ${w.stageLabel} 本轮未能执行，将在 10 秒后重试`,
      "warning",
    );
  });
};

/**
 * 外部唤醒调度器：定时任务 / 日常批量刚结束时调用，
 * 立即重判一次是否有已到触发点的窗口（不必等下一秒 tick，也不受重试节流限制）。
 */
const wakeApexScheduler = () => {
  lastFireAttemptAt = 0;
  tick();
};

/** 启动调度（幂等，由批量日常页在 onMounted 调用） */
const startApexScheduler = (handler, isBusy) => {
  if (typeof handler === "function") triggerHandler = handler;
  if (typeof isBusy === "function") busyChecker = isBusy;
  if (started) return;
  started = true;
  refresh();
  tickTimer = setInterval(tick, 1000);
  // 每 5 分钟刷新赛程（模块内部按 1 小时节流真正的 CDN 请求）
  refreshTimer = setInterval(() => refresh(), 5 * 60 * 1000);
};

/** 停止调度（页面卸载时调用） */
const stopApexScheduler = () => {
  if (tickTimer) clearInterval(tickTimer);
  if (refreshTimer) clearInterval(refreshTimer);
  tickTimer = null;
  refreshTimer = null;
  started = false;
};

/** 面板上的「立即执行一次」；extra 可传 { allowDuringScheduled: true } 供定时任务让路时使用 */
const runApexSchedulerNow = async (extra = {}) => {
  const w = pickNextApexWindow(windows.value, Date.now());
  if (!w) return;
  markTriggered(`${w.id}|${w.serverDate}`);
  await fire(w, extra.reason || "手动", extra);
};

/**
 * 当前是否有一个「已到触发点、还没执行、也还没截止」的窗口。
 * 供定时任务在启动前判断是否要先让逐鹿盐山跑（逐鹿优先）。
 */
const peekPendingWindow = (at = Date.now()) => {
  if (!state.ok) return null;
  // ✅ 缺陷修复：原来强制要求面板「定时已开启」，只用「定时任务条目」的用户永远等不到让路执行
  if (!enabled.value && pendingTasks.size === 0) return null;
  const w = pickNextApexWindow(windows.value, at);
  if (!w) return null;
  const key = `${w.id}|${w.serverDate}`;
  if (isTriggered(key)) return null;
  if (at < w.triggerAt || at >= w.closesAt) return null;
  return w;
};

const hasPendingWindow = () => !!peekPendingWindow();

/**
 * 取下一个未截止的赛程窗口（不论是否已到触发点）。
 * 供「逐鹿盐山定时」任务条目在到点时登记待触发项使用——它需要拿到
 * 下一个窗口的 id / serverDate 作为登记键，等该窗口真正到触发点才执行。
 */
const getNextApexWindow = () => (state.ok ? pickNextApexWindow(windows.value, Date.now()) : null);

/**
 * 取从现在起所有「尚未截止」的赛程窗口（按触发时间升序）。
 *
 * ✅ 缺陷修复：定时任务条目原来只登记「最近一场」（getNextApexWindow），
 *    一天有多场时（今天 16强 18:30 + 8强 21:00）只会登记第一场，
 *    后面的场次没有任何登记 → 永远不会被执行。
 *    现在条目模式登记全部未截止窗口，每场到点各执行一次。
 */
const getUpcomingApexWindows = () => {
  if (!state.ok) return [];
  const at = Date.now();
  return windows.value
    .filter((w) => w.closesAt > at)
    .sort((a, b) => a.triggerAt - b.triggerAt || a.closesAt - b.closesAt);
};

// 配置变更即持久化
watch(enabled, (v) => writeLS(KEYS.enabled, !!v));
watch(
  accountIds,
  (v) => writeLS(KEYS.accounts, Array.isArray(v) ? [...v] : []),
  { deep: true },
);
watch(cheerVoteCount, (v) => writeLS(KEYS.cheerCount, Math.max(0, Number(v) || 0)));
watch(advanceMinutes, (v) => {
  writeLS(KEYS.advance, clampAdvance(v));
  refresh();
});
watch(options, (v) => writeLS(KEYS.options, { ...v }), { deep: true });

export const useApexScheduler = () => ({
  enabled,
  advanceMinutes,
  options,
  accountIds,
  cheerVoteCount,
  lastTriggerKey,
  now,
  windows,
  state,
  nextWindow,
  refresh,
  runNow: runApexSchedulerNow,
});

export {
  setApexSchedulerLogger,
  startApexScheduler,
  stopApexScheduler,
  wakeApexScheduler,
  runApexSchedulerNow,
  getApexSchedulerAccountIds,
  getApexSchedulerCheerCount,
  hasPendingWindow,
  peekPendingWindow,
  getNextApexWindow,
  getUpcomingApexWindows,
  isTriggered,
  clearApexTriggeredRecords,
  registerPendingTask,
  unregisterPendingTask,
};
