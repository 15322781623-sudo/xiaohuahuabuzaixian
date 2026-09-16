/**
 * 星级挑战「每关挑战次数」设置（账号级，存放在账号设置 daily-settings:{tokenId}）
 * ============================================================================
 * 字段：starChallengeAttempts
 *   0    = 不启用强制性 → 旧逻辑：每次执行每关最多尝试 3 次，拿到星级即停，已有星级的关卡直接跳过
 *   1~5  = 强制挑战次数 → 不看星数，本关打满 N 次（已拿到 1~2 星的关卡也会被强制打）
 *   默认 3
 *
 * ★ 强制次数是「**每天每关的总次数**」，不是「每次执行的次数」：
 *   本轮可打次数 = 设置值 − 今日已用（starFightCntMap），且不超过「5 − 今日已用」。
 *   因此同一天把日常批量/星级挑战重复执行多次是安全的——
 *     · 设 5、今日已打满 5 次 → 第二次执行全部跳过，不会再打
 *     · 设 3、今日已打 3 次 → 第二次执行同样跳过（只补差额，不会补到上限 5）
 *     · 第一次执行中途停了（例如被打断，只打了 1 次）→ 第二次会把差的 2 次补上
 *     · 当天想再多打几关，把设置值调大（如 3 → 5）后再执行一次即可，只会补差额
 *   跨天由服务端 starFightCntMap 自己重置，本地不维护日期，也不踩「凌晨几点重置」的坑。
 *
 * 仍然会跳过两类关卡（强制只针对「还能提升星数」的关卡）：
 *   · 已达 3 星：星数已满，再打没有任何收益
 *   · 服务端本关次数已满：starFightCntMap 累计到 5 次后无法再挑战
 *
 * 读写方式与账号设置弹窗完全一致（同一个字段、同一条记录），
 * 所以「勾选账号批量设置」与「单个账号在设置里手改」互不冲突、后写的生效。
 * ============================================================================
 */

export const DAILY_SETTINGS_PREFIX = "daily-settings:";

/** 批量设置存储键（与「⚙️ 高级配置」共用一份） */
export const BATCH_SETTINGS_KEY = "batchSettings";

/** 可设置范围：0=不启用强制 */
export const STAR_CHALLENGE_ATTEMPTS_MIN = 0;
export const STAR_CHALLENGE_ATTEMPTS_MAX = 5;
/** 默认值：强制挑战 3 次 */
export const STAR_CHALLENGE_ATTEMPTS_DEFAULT = 3;
/** 服务端每关上限（starFightCntMap 到 5 次后不能再打） */
export const STAR_CHALLENGE_LEVEL_TOTAL_LIMIT = 5;
/** 0（关闭强制）时沿用旧逻辑的尝试上限 */
export const STAR_CHALLENGE_LEGACY_MAX_ATTEMPTS = 3;

/**
 * 标准化：非法值回退默认 3；0 是合法值（表示关闭强制），不能被当成「未设置」
 * @param {*} value
 * @returns {number} 0~5 的整数
 */
export function normalizeStarChallengeAttempts(value) {
  if (value === null || value === undefined || value === "") {
    return STAR_CHALLENGE_ATTEMPTS_DEFAULT;
  }
  const n = Number(value);
  if (!Number.isFinite(n)) return STAR_CHALLENGE_ATTEMPTS_DEFAULT;
  return Math.min(
    STAR_CHALLENGE_ATTEMPTS_MAX,
    Math.max(STAR_CHALLENGE_ATTEMPTS_MIN, Math.round(n)),
  );
}

/** 是否启用强制挑战（>0 才算启用；0=不启用） */
export function isForcedStarChallenge(value) {
  return normalizeStarChallengeAttempts(value) > 0;
}

/** 读取账号设置原始记录（解析失败按空对象处理） */
export function readDailySettings(tokenId) {
  if (!tokenId) return {};
  try {
    const raw = localStorage.getItem(DAILY_SETTINGS_PREFIX + tokenId);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (error) {
    console.warn("[星级挑战] 读取账号设置失败:", error);
    return {};
  }
}

/**
 * 读取该账号的「星级挑战每关挑战次数」
 * 未设置过该字段（老账号/新账号）→ 返回默认 3（强制挑战 3 次）
 */
export function loadStarChallengeAttempts(tokenId) {
  return normalizeStarChallengeAttempts(readDailySettings(tokenId)?.starChallengeAttempts);
}

/**
 * 写入该账号的设置（只改 starChallengeAttempts，保留同一条记录里的其它设置）
 * 与账号设置弹窗写的是同一个字段，因此两种入口不会互相覆盖。
 * @returns {number} 实际写入的标准化值
 */
export function saveStarChallengeAttempts(value, tokenId) {
  const next = normalizeStarChallengeAttempts(value);
  if (!tokenId) return next;
  try {
    const settings = readDailySettings(tokenId);
    settings.starChallengeAttempts = next;
    localStorage.setItem(DAILY_SETTINGS_PREFIX + tokenId, JSON.stringify(settings));
  } catch (error) {
    console.warn("[星级挑战] 保存账号设置失败:", error);
  }
  return next;
}

/**
 * 计算某一关本轮实际可以挑战的次数（同一天重复执行只补差额）
 * @param {object} opts
 * @param {number} opts.setting 账号设置值（0=不启用强制）
 * @param {number} opts.usedCount 本关今日已用次数（starFightCntMap，每次执行前重新拉取）
 * @returns {number} 本轮可挑战次数；0 表示本关今天不用再打
 */
export function resolveLevelAttempts({ setting, usedCount = 0 }) {
  const used = Math.max(0, Number(usedCount) || 0);
  const remainingTotal = Math.max(0, STAR_CHALLENGE_LEVEL_TOTAL_LIMIT - used);
  if (remainingTotal <= 0) return 0; // 服务端本关次数已满（调用方通常已提前跳过）
  const value = normalizeStarChallengeAttempts(setting);
  if (value <= 0) {
    // 未启用强制：沿用旧逻辑「每次执行最多尝试 3 次」，只受服务端剩余次数夹紧
    return Math.min(STAR_CHALLENGE_LEGACY_MAX_ATTEMPTS, remainingTotal);
  }
  // 启用强制：设置值 = 每天每关的总额，扣掉今日已打次数后只补差额
  //（同一天重复执行不会把已经打满的关卡再打一遍）
  return Math.min(Math.max(0, value - used), remainingTotal);
}

/** 读取批量设置（starChallengeCommandDelay / defaultCommandTimeout / battleCommandTimeout 等） */
export function readBatchSettings() {
  try {
    const raw = localStorage.getItem(BATCH_SETTINGS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (error) {
    console.warn("[星级挑战] 读取批量设置失败:", error);
    return {};
  }
}

// ==================== 命令间隔 / 超时（跟随「⚙️ 高级配置 → 延迟设置」的独立设置项） ====================

/** 星级挑战命令间隔的可设下限（ms） */
export const STAR_CHALLENGE_COMMAND_DELAY_MIN = 50;
/** 星级挑战命令间隔的可设上限（ms） */
export const STAR_CHALLENGE_COMMAND_DELAY_MAX = 5000;
/**
 * 星级挑战命令间隔默认值（ms）
 * 原先三处写死 500ms；单账号加速口径验证过 100ms 安全，独立设置项直接取 100 为默认
 */
export const STAR_CHALLENGE_COMMAND_DELAY_DEFAULT = 100;

/**
 * 标准化命令间隔：非法值回退默认 100
 * @param {*} value
 * @returns {number} 50~5000 的整数（ms）
 */
export function normalizeStarChallengeCommandDelay(value) {
  if (value === null || value === undefined || value === "") {
    return STAR_CHALLENGE_COMMAND_DELAY_DEFAULT;
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return STAR_CHALLENGE_COMMAND_DELAY_DEFAULT;
  return Math.min(
    STAR_CHALLENGE_COMMAND_DELAY_MAX,
    Math.max(STAR_CHALLENGE_COMMAND_DELAY_MIN, Math.round(n)),
  );
}

/**
 * 星级挑战的命令间隔（独立设置项「延迟设置 → 星级挑战(ms)」，不与其它功能模块耦合）
 *
 * 背景：单轮星级挑战要连发约 12 条命令（typegetinfo / calcpower / setteteam / startboss 各 ×2~4），
 * 而 TokenCard、tasksStore、StarChallengeCard 三处都把间隔**写死 500ms**，
 * 既不读「⚙️ 高级配置」的「命令延迟」，也不受「单账号加速」影响——这就是「加速没生效、还是很慢」的原因。
 *
 * 现在三条执行路径（单账号卡片 / 批量 / 游戏状态页卡片）统一读独立设置项，默认 100ms；
 * 不再套用全局 commandDelay 或单账号加速倍率，要快要慢直接调这一个值即可。
 *
 * @returns {number} 命令间隔（ms）
 */
export function resolveStarChallengeCommandDelay() {
  return normalizeStarChallengeCommandDelay(readBatchSettings()?.starChallengeCommandDelay);
}

/** 命令间隔的说明文案（写进日志，一眼确认设置到底有没有生效） */
export function describeStarChallengeCommandDelay(delay) {
  const raw = readBatchSettings()?.starChallengeCommandDelay;
  const isCustom =
    raw !== null && raw !== undefined && raw !== "" && Number.isFinite(Number(raw)) && Number(raw) > 0;
  return isCustom
    ? `${delay}ms（独立设置：延迟设置 → 星级挑战）`
    : `${delay}ms（默认值，可在 延迟设置 → 星级挑战 调整）`;
}

/**
 * 星级挑战普通命令的超时：跟随「⚙️ 高级配置 → 默认命令超时」
 * （原先单账号两处写死 5000，与批量路径读 defaultCommandTimeout 的口径不一致）
 */
export function resolveStarChallengeCommandTimeout() {
  const t = Number(readBatchSettings()?.defaultCommandTimeout);
  return Number.isFinite(t) && t >= 1000 ? Math.round(t) : 5000;
}

/**
 * 星级挑战战斗/抽奖类命令（nmext_startboss / drawturntable / claimstarreward）的超时：
 * 跟随「⚙️ 高级配置 → 战斗命令超时」，并保底不低于 8000ms（原先写死 8000）
 */
export function resolveStarChallengeBattleTimeout() {
  const t = Number(readBatchSettings()?.battleCommandTimeout);
  const base = Number.isFinite(t) && t >= 1000 ? Math.round(t) : 8000;
  return Math.max(8000, base);
}

/**
 * 生成一句设置摘要，供日志/界面提示复用
 * @returns {string}
 */
export function describeStarChallengeAttempts(value) {
  const v = normalizeStarChallengeAttempts(value);
  return v > 0
    ? `强制挑战 ${v} 次/关（每天每关总额，重复执行只补差额）`
    : `未启用强制挑战（每次每关最多 ${STAR_CHALLENGE_LEGACY_MAX_ATTEMPTS} 次，得星即停）`;
}
