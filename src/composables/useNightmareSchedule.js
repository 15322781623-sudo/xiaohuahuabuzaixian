import { computed, reactive, ref, watch } from "vue";
import {
  matchesCronExpression,
  parseCronField,
  validateCronExpression,
} from "@/utils/batch/cronUtils";

/**
 * 十殿阎罗挑战 · 定时（Cron）
 *
 * 需求：
 *   1. 到「启动」时间：自动打开十殿阎罗挑战弹窗，读取「一键挑战预设」里已启用（队伍开关打开）的预设，
 *      并按顺序自动执行；
 *   2. 到「关闭」时间：自动关闭弹窗；若仍有预设队伍在挑战中，则不关闭，等全部结束（无运行中预设）后再关闭；
 *   3. 关掉弹窗不影响定时 —— 调度器是模块级单例，由「批量日常页」「游戏状态页」常驻启动。
 *
 * 实现要点：
 *   - 设置持久化在 localStorage（弹窗可能没打开，调度器要能直接读到）；
 *   - 与逐鹿盐山定时一致，用 cronUtils 的 matchesCronExpression 按分钟匹配，每个分钟只触发一次；
 *   - 打开弹窗后轮询等卡片初始化完成再执行预设（弹窗内容是懒挂载的）。
 */

const PRESET_STORAGE_KEY = "nightmare-presets";
const KEYS = {
  enabled: "nightmare_sched_enabled_v1",
  start: "nightmare_sched_start_cron_v1",
  close: "nightmare_sched_close_cron_v1",
  lastStart: "nightmare_sched_last_start_v1",
  lastClose: "nightmare_sched_last_close_v1",
};
const DEFAULT_START_CRON = "10 22 * * 0";
const DEFAULT_CLOSE_CRON = "25 0 * * 1";
const TICK_INTERVAL_MS = 10000;
/** 打开弹窗后等待卡片初始化完成的上限 */
const CARD_READY_TIMEOUT_MS = 20000;
/** 到点因定时任务占用而挂起的启动，最长等待时间（超时放弃补跑，避免无限挂起） */
const PENDING_START_MAX_WAIT_MS = 6 * 60 * 60 * 1000;
/**
 * 十殿定时会话的绝对上限。
 * 用途：即使某个预设的战斗状态卡在 running/cooling/waiting_midnight 且不再推进，
 * getRunningPresetCount() 恒 > 0 会让 tryCloseIfIdle 永远等不到空闲，
 * nightmareScheduleActive 就会永久为 true —— 而批量日常页的 processPendingQueue
 * 见到它就 return，导致**所有到点定时任务只入队、永不执行**。
 * 这里给会话一个硬上限，超过必然释放（与 PENDING_START_MAX_WAIT_MS 保持同一量级）。
 */
const NIGHTMARE_SESSION_MAX_MS = 6 * 60 * 60 * 1000;
/** 当前会话开始时间戳（0 表示无活跃会话），用于上面的硬上限判定 */
let nightmareSessionStartedAt = 0;
/** 计算「下次执行时间」时向后搜索的最大范围（天） */
const NEXT_FIRE_SEARCH_DAYS = 40;

const readLS = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch (_e) {
    return fallback;
  }
};

const writeLS = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (_e) {
    /* ignore */
  }
};

// ==================== 设置（弹窗 UI 与调度器共用） ====================
export const nightmareScheduleEnabled = ref(!!readLS(KEYS.enabled, false));
export const nightmareScheduleStartCron = ref(readLS(KEYS.start, DEFAULT_START_CRON) || DEFAULT_START_CRON);
export const nightmareScheduleCloseCron = ref(readLS(KEYS.close, DEFAULT_CLOSE_CRON) || DEFAULT_CLOSE_CRON);

watch(nightmareScheduleEnabled, (v) => writeLS(KEYS.enabled, !!v));
watch(nightmareScheduleStartCron, (v) => writeLS(KEYS.start, String(v || "")));
watch(nightmareScheduleCloseCron, (v) => writeLS(KEYS.close, String(v || "")));

export const nightmareStartCronValidation = computed(() =>
  validateCronExpression(nightmareScheduleStartCron.value),
);
export const nightmareCloseCronValidation = computed(() =>
  validateCronExpression(nightmareScheduleCloseCron.value),
);

// ==================== 运行状态（弹窗 UI 展示用） ====================
export const nightmareScheduleState = reactive({
  executing: false, // 正在打开界面 / 启动预设
  closePending: false, // 已到关闭时间，等待预设队伍结束
  closeWaitingLogged: false,
  lastStartAt: 0,
  lastCloseAt: 0,
});

// ==================== 主机桥（由页面注册） ====================
/**
 * host 接口：
 *   open(): void|Promise           打开十殿阎罗挑战弹窗
 *   close(): void                  关闭弹窗
 *   isOpen(): boolean              弹窗当前是否打开
 *   isReady(): boolean             卡片是否初始化完成（可执行预设）
 *   executeEnabledPresets(): Promise<{ok:boolean,count?:number,message?:string}>
 *   getRunningPresetCount(): number 当前仍在挑战中的预设数量
 *   log(message, type): void       写页面日志（可选）
 */
let host = null;

/**
 * 定时会话是否激活：由「定时启动」打开弹窗开始，到「定时关闭」真正关闭弹窗结束。
 * 批量日常页的定时任务调度器读取它，在会话期间把到点的定时任务排队，等界面关闭后再消费队列。
 */
export const nightmareScheduleActive = ref(false);

export const registerNightmareScheduleHost = (nextHost) => {
  host = nextHost || null;
  return () => {
    if (host === nextHost) host = null;
  };
};

const log = (message, type = "info") => {
  try {
    host?.log?.(message, type);
  } catch (_e) {
    /* ignore */
  }
};

// ==================== 预设读取 ====================
const readPresets = () => {
  try {
    const raw = localStorage.getItem(PRESET_STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch (_e) {
    return [];
  }
};

/** 「已启用」的预设 = 队伍开关打开（usePresetTeam !== false） */
export const getEnabledNightmarePresets = () =>
  readPresets().filter((p) => p && p.id && p.usePresetTeam !== false);

// ==================== 下次执行时间（展示用） ====================
const pad2 = (n) => String(n).padStart(2, "0");
const formatLocal = (d) =>
  `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

const isWildcardField = (field) => field === "*" || field === "?";

/**
 * 找出 cron 的下一次触发时间（本地时区）。
 * 与 matchesCronExpression 保持同一套「日/周」语义：两者都指定时取或，否则取与。
 * 复杂语法（L/W/#）交给 matchesCronExpression，这里只做展示，解析不出来就返回 null。
 */
const findNextFire = (cron) => {
  const validation = validateCronExpression(cron);
  if (!validation.valid) return null;
  const [minuteField, hourField, dayOfMonthField, monthField, dayOfWeekField] = String(cron)
    .trim()
    .split(/\s+/);

  let minutes;
  let hours;
  let months;
  let daysOfMonth = null;
  let daysOfWeek = null;
  try {
    minutes = new Set(parseCronField(minuteField, 0, 59));
    hours = new Set(parseCronField(hourField, 0, 23));
    months = new Set(parseCronField(monthField, 1, 12));
    if (!isWildcardField(dayOfMonthField)) daysOfMonth = new Set(parseCronField(dayOfMonthField, 1, 31));
    if (!isWildcardField(dayOfWeekField)) daysOfWeek = new Set(parseCronField(dayOfWeekField, 0, 7));
  } catch (_e) {
    return null;
  }
  if (!minutes.size || !hours.size || !months.size) return null;
  if (daysOfMonth && !daysOfMonth.size) return null;
  if (daysOfWeek && !daysOfWeek.size) return null;

  const cursor = new Date();
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);
  const limit = NEXT_FIRE_SEARCH_DAYS * 24 * 60;
  for (let i = 0; i < limit; i++) {
    if (minutes.has(cursor.getMinutes()) && hours.has(cursor.getHours()) && months.has(cursor.getMonth() + 1)) {
      const domMatch = daysOfMonth ? daysOfMonth.has(cursor.getDate()) : true;
      const dowMatch = daysOfWeek
        ? daysOfWeek.has(cursor.getDay()) || (daysOfWeek.has(7) && cursor.getDay() === 0)
        : true;
      const dayMatch = daysOfMonth && daysOfWeek ? domMatch || dowMatch : domMatch && dowMatch;
      if (dayMatch) return new Date(cursor);
    }
    cursor.setMinutes(cursor.getMinutes() + 1);
  }
  return null;
};

export const nightmareNextStartText = computed(() => {
  if (!nightmareScheduleEnabled.value) return "定时未开启";
  if (!nightmareStartCronValidation.value.valid) return "表达式无效";
  const next = findNextFire(nightmareScheduleStartCron.value);
  return next ? formatLocal(next) : "暂无匹配时间";
});

export const nightmareNextCloseText = computed(() => {
  if (!nightmareScheduleEnabled.value) return "定时未开启";
  if (!nightmareCloseCronValidation.value.valid) return "表达式无效";
  const next = findNextFire(nightmareScheduleCloseCron.value);
  return next ? formatLocal(next) : "暂无匹配时间";
});

// ==================== 调度逻辑 ====================
const minuteKey = (d) =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

let lastStartMinute = readLS(KEYS.lastStart, "");
let lastCloseMinute = readLS(KEYS.lastClose, "");
let tickTimer = null;
/** 页面注入的「其它任务占用中」判据（日常批量 / 定时任务执行中） */
let isBusy = () => false;
/** 到点但因占用而挂起的启动（true=等占用释放后补跑） */
let pendingStart = false;
let pendingStartAt = 0;

const waitForCardReady = async () => {
  const startedAt = Date.now();
  while (Date.now() - startedAt < CARD_READY_TIMEOUT_MS) {
    if (host?.isReady?.()) return true;
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
};

const getRunningPresetCount = () => {
  try {
    const n = Number(host?.getRunningPresetCount?.() ?? 0);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch (_e) {
    return 0;
  }
};

const runScheduledStart = async () => {
  if (!host) return;
  if (nightmareScheduleState.executing) {
    log("⏰ 十殿定时启动：上一次启动流程尚未结束，跳过本次触发", "warning");
    return;
  }
  const presets = getEnabledNightmarePresets();
  if (presets.length === 0) {
    log("⏰ 十殿定时启动：一键挑战预设里没有已启用（队伍开关打开）的预设，跳过本次触发", "warning");
    return;
  }

  nightmareScheduleState.executing = true;
  // 会话开始：批量日常页的定时任务调度器据此把到点任务排队，等本会话关闭后再消费
  nightmareScheduleActive.value = true;
  try {
    log(`⏰ 十殿定时启动：检测到 ${presets.length} 个已启用预设，正在打开十殿阎罗挑战界面...`, "info");
    await host.open?.();
    const ready = await waitForCardReady();
    if (!ready) {
      log("⏰ 十殿定时启动：界面初始化超时，本次未执行（可稍后手动打开检查队伍状态）", "error");
      // ✅ 关键：失败时必须结束会话并关闭界面。
      //    原实现只 return，nightmareScheduleActive 残留为 true；
      //    而 tick() 的兜底条件是「弹窗未打开」，此时弹窗恰恰是开着的，兜底也不会触发，
      //    于是所有到点定时任务只入队不执行，直到用户手动关窗或到下个关闭 cron。
      try { host?.close?.(); } catch (_e) { /* ignore */ }
      nightmareScheduleActive.value = false;
      nightmareScheduleState.closePending = false;
      nightmareScheduleState.closeWaitingLogged = false;
      return;
    }
    const ret = await host.executeEnabledPresets?.();
    nightmareScheduleState.lastStartAt = Date.now();
    if (ret && ret.ok === false) {
      log(`⏰ 十殿定时启动：未开始执行（${ret.message || "无已启用预设"}）`, "warning");
    } else {
      log(`⏰ 十殿定时启动：已开始执行 ${ret?.count ?? presets.length} 个预设`, "success");
    }
  } catch (e) {
    log(`⏰ 十殿定时启动：执行异常（${e?.message || e}）`, "error");
    // ✅ 异常同样要结束会话，否则会话标志永久残留（后果同上）
    try { host?.close?.(); } catch (_e) { /* ignore */ }
    nightmareScheduleActive.value = false;
    nightmareScheduleState.closePending = false;
    nightmareScheduleState.closeWaitingLogged = false;
  } finally {
    nightmareScheduleState.executing = false;
  }
};

const closeDialogNow = () => {
  try {
    host?.close?.();
  } catch (_e) {
    /* ignore */
  }
  // 会话结束：通知页面消费等待中的定时任务队列
  nightmareScheduleActive.value = false;
  nightmareScheduleState.closePending = false;
  nightmareScheduleState.closeWaitingLogged = false;
};

/** 已到关闭时间后：没有正在挑战的预设才真正关闭 */
const tryCloseIfIdle = () => {
  if (!nightmareScheduleState.closePending || !host) return;
  if (!host.isOpen?.()) {
    // 弹窗已被手动关闭，清掉挂起的关闭请求
    nightmareScheduleState.closePending = false;
    nightmareScheduleState.closeWaitingLogged = false;
    return;
  }
  // 启动流程还没结束（正在开界面/起预设）时不关
  if (nightmareScheduleState.executing) return;

  const running = getRunningPresetCount();
  if (running > 0) {
    if (!nightmareScheduleState.closeWaitingLogged) {
      nightmareScheduleState.closeWaitingLogged = true;
      log(`⏰ 十殿定时关闭：仍有 ${running} 个预设队伍在挑战中，等全部结束后再关闭界面`, "warning");
    }
    return;
  }

  nightmareScheduleState.lastCloseAt = Date.now();
  closeDialogNow();
  log("⏰ 十殿定时关闭：已无正在挑战的预设队伍，界面已自动关闭", "success");
};

const requestScheduledClose = () => {
  if (!host) return;
  if (!host.isOpen?.()) {
    log("⏰ 十殿定时关闭：十殿阎罗挑战界面当前未打开，无需关闭", "info");
    return;
  }
  nightmareScheduleState.closePending = true;
  nightmareScheduleState.closeWaitingLogged = false;
  nightmareScheduleState.lastCloseAt = Date.now();
  log("⏰ 十殿定时关闭：到达关闭时间，检测预设队伍状态...", "info");
  tryCloseIfIdle();
};

const tick = () => {
  // 兜底：会话已激活但弹窗被用户手动关闭（且不在启动流程中）→ 结束会话，
  // 让页面 watch 触发队列消费，避免队列因会话标志残留而永远等待
  if (nightmareScheduleActive.value && host && !nightmareScheduleState.executing && !host.isOpen?.()) {
    nightmareScheduleActive.value = false;
    nightmareScheduleState.closePending = false;
    nightmareScheduleState.closeWaitingLogged = false;
    nightmareSessionStartedAt = 0;
  }

  // ✅ 会话硬上限兜底：只在「弹窗被关掉」时才清标志是不够的。
  //    若某个预设的战斗状态停在 running/cooling/waiting_midnight 且不再推进
  //    （卡点等待跨过午夜、战斗 Promise 断裂等），getRunningPresetCount() 恒 > 0，
  //    tryCloseIfIdle 永远不会落地 closePending → nightmareScheduleActive 恒为 true
  //    → 批量日常页的 processPendingQueue 直接 return → **所有到点定时任务只入队不执行**。
  //    这里加一个绝对上限：超过 6 小时必然释放会话，保证队列不会永久饥饿。
  if (nightmareScheduleActive.value && nightmareSessionStartedAt > 0) {
    const heldMs = Date.now() - nightmareSessionStartedAt;
    if (heldMs > NIGHTMARE_SESSION_MAX_MS) {
      log(
        `⚠️ 十殿定时会话已持续 ${Math.round(heldMs / 3600000)} 小时（超过 ${NIGHTMARE_SESSION_MAX_MS / 3600000} 小时上限），` +
        `强制结束会话以释放定时任务队列`,
        "warning",
      );
      nightmareScheduleActive.value = false;
      nightmareScheduleState.closePending = false;
      nightmareScheduleState.closeWaitingLogged = false;
      nightmareSessionStartedAt = 0;
      try { host?.close?.(); } catch (_e) { /* ignore */ }
    }
  }

  if (!nightmareScheduleEnabled.value || !host) return;
  const now = new Date();

  // 定时启动（每个分钟只触发一次，刷新页面也不会重复触发）
  if (nightmareStartCronValidation.value.valid && matchesCronExpression(nightmareScheduleStartCron.value, now)) {
    const key = minuteKey(now);
    if (lastStartMinute !== key) {
      if (isBusy()) {
        // 定时任务/日常批量执行中：不消耗该场次的触发权（不写 lastStartMinute），
        // 挂起等占用释放后补跑，避免与定时任务抢同一批账号的 WebSocket
        pendingStart = true;
        pendingStartAt = Date.now();
        log("⏰ 十殿定时启动：到点但定时任务执行中，已挂起等待，等其结束后补跑", "warning");
      } else {
        // 占用已释放：正常启动，同时清掉可能存在的挂起标志，避免本 tick 的补跑分支重复执行
        pendingStart = false;
        lastStartMinute = key;
        writeLS(KEYS.lastStart, key);
        void runScheduledStart();
      }
    }
  }

  // 挂起的启动：占用释放后补跑（tick 每 10 秒兜底检查）
  if (pendingStart && !isBusy()) tryRunPendingStart();

  // 定时关闭
  if (nightmareCloseCronValidation.value.valid && matchesCronExpression(nightmareScheduleCloseCron.value, now)) {
    const key = minuteKey(now);
    if (lastCloseMinute !== key) {
      lastCloseMinute = key;
      writeLS(KEYS.lastClose, key);
      requestScheduledClose();
    }
  }

  // 关闭请求挂起时持续检测（预设队伍全部结束后自动关闭）
  if (nightmareScheduleState.closePending) tryCloseIfIdle();
};

/** 占用释放后执行挂起的启动（幂等，带超时保护与去重） */
const tryRunPendingStart = () => {
  if (!pendingStart || isBusy()) return;
  // 超过最长等待时间则放弃，避免定时任务长期占用导致几天后突然补跑
  if (Date.now() - pendingStartAt > PENDING_START_MAX_WAIT_MS) {
    pendingStart = false;
    log("⏰ 十殿定时启动：等待定时任务结束已超时（超过 6 小时），放弃本次补跑", "warning");
    return;
  }
  pendingStart = false;
  const key = minuteKey(new Date());
  lastStartMinute = key;
  writeLS(KEYS.lastStart, key);
  log("⏰ 十殿定时启动：定时任务已结束，开始补跑十殿定时挑战", "info");
  void runScheduledStart();
};

/** 启动调度（页面 mounted 时调用，幂等）；busyCheck 用于判断定时任务/日常批量是否占用 */
export const startNightmareScheduler = (busyCheck) => {
  if (typeof busyCheck === "function") isBusy = busyCheck;
  if (tickTimer) return;
  tick();
  tickTimer = setInterval(tick, TICK_INTERVAL_MS);
};

/**
 * 定时任务结束时由页面调用：若之前因占用挂起了十殿启动，立即补跑（不必等下一个 10 秒 tick）
 */
export const wakeNightmareScheduler = () => {
  if (!pendingStart || isBusy()) return;
  tryRunPendingStart();
};

/** 停止调度（页面卸载时调用） */
export const stopNightmareScheduler = () => {
  if (tickTimer) clearInterval(tickTimer);
  tickTimer = null;
};

/** 恢复定时设置到默认值（启动/关闭 Cron；定时开关保持用户当前状态不变） */
export const resetNightmareScheduleSettings = () => {
  nightmareScheduleStartCron.value = DEFAULT_START_CRON;
  nightmareScheduleCloseCron.value = DEFAULT_CLOSE_CRON;
};

/** 弹窗 UI 用：一次性拿到全部状态 */
export const useNightmareSchedule = () => ({
  enabled: nightmareScheduleEnabled,
  startCron: nightmareScheduleStartCron,
  closeCron: nightmareScheduleCloseCron,
  startValidation: nightmareStartCronValidation,
  closeValidation: nightmareCloseCronValidation,
  nextStartText: nightmareNextStartText,
  nextCloseText: nightmareNextCloseText,
  state: nightmareScheduleState,
});
