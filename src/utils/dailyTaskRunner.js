import { useTokenStore } from "@/stores/tokenStore";
import { SINGLE_ACCOUNT_COMMAND_DELAY_CAP, MODULE_DELAY_GROUP_MAP, DELAY_GROUPS } from "@/utils/batch/delayManager";
import { merchantConfig } from "@/utils/dreamConstants";

// ==================== 常量定义 ====================

const RECRUIT_TYPES = {
  FREE: 3,
  PAID: 1,
};

const BOX_TYPES = {
  DIAMOND: { id: 2005, name: '钻石宝箱' },
  WOODEN: { id: 2001, name: '木质宝箱' },
  BRONZE: { id: 1, name: '青铜宝箱' },
};

// 日常黑市商品表：goodsId = store_buy / store_goodslist 中的位置，
// itemId = 采购清单（store_setpurchase / 本地配置）中的物品ID
const BLACK_MARKET_GOODS = [
  { goodsId: 1, itemId: 2002, name: '青铜宝箱' },
  { goodsId: 2, itemId: 2003, name: '黄金宝箱' },
  { goodsId: 3, itemId: 2004, name: '铂金宝箱' },
  { goodsId: 4, itemId: 1003, name: '进阶石' },
  { goodsId: 5, itemId: 1006, name: '精铁' },
  { goodsId: 6, itemId: 1001, name: '招募令' },
  { goodsId: 7, itemId: 3007, name: '随机红将碎片' },
  { goodsId: 8, itemId: 3006, name: '随机橙将碎片' },
  { goodsId: 9, itemId: 3005, name: '随机紫将碎片' },
  { goodsId: 10, itemId: 1016, name: '梦魇晶石' },
  { goodsId: 11, itemId: 1011, name: '普通鱼竿' },
  { goodsId: 12, itemId: 1012, name: '黄金鱼竿' },
  { goodsId: 13, itemId: 1030, name: '咸神门票' },
  { goodsId: 14, itemId: 1022, name: '白玉' },
  { goodsId: 15, itemId: 1023, name: '彩玉' },
  { goodsId: 16, itemId: 1026, name: '扳手' },
];

const PURCHASE_STRATEGY = {
  GAME_LIST_FIRST: 'gameListFirst', // 游戏内采购清单优先（= 一键采购优先）
  THIS_LIST_FIRST: 'thisListFirst', // 此清单优先
  GAME_LIST_ONLY: 'gameListOnly',   // 仅使用游戏内采购清单（= 仅一键采购）
  THIS_LIST_ONLY: 'thisListOnly',   // 仅使用此清单
};

const normalizePurchaseStrategy = (value) => {
  const allowed = Object.values(PURCHASE_STRATEGY);
  return allowed.includes(value) ? value : PURCHASE_STRATEGY.GAME_LIST_FIRST;
};

// VIP 等级对应的黑市最大允许购买轮数（含初始商店，与游戏内刷新上限一致）
const getVipMaxPurchaseRounds = (vip) => {
  const level = Math.max(0, Math.floor(Number(vip) || 0));
  const limits = [
    [0, 2], [2, 3], [4, 4], [6, 5], [8, 6], [10, 7],
    [12, 8], [14, 9], [16, 10], [17, 11], [19, 12],
  ];
  for (const [maxVip, rounds] of limits) {
    if (level <= maxVip) return rounds;
  }
  return 13;
};

// 服务端折扣是 0~1 的小数（如 0.8 表示 8 折），四舍五入保留 1 位折数
const toDiscountLevel = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 10;
  return Math.round(n * 100) / 10;
};

const normalizeDesiredDiscount = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 10;
  return Math.max(1, Math.min(10, n));
};

const ARENA_TIME = {
  START_HOUR: 6,
  END_HOUR: 22,
  MAX_FIGHTS: 3,
};

const CARD_IDS = {
  WEEKLY: 4001,
  MONTHLY: 4002,
  PERMANENT: 4003,
};

const GENIE_COUNT = 4;
const FREE_FISH_COUNT = 3;
const FREE_SWEEP_COUNT = 3;
const GOLD_BUY_COUNT = 3;
const HANG_UP_COUNT = 4;
const DAILY_TASK_COUNT = 10;
const DREAM_WORLD_DAYS = [0, 3]; // 周日、周三

// 精简补齐任务项定义（与活跃度>=90精简模式一致，供"日常精简补齐"功能勾选执行）
export const SIMPLIFIED_TASK_ITEMS = [
  { key: 'deepSeaLamp', label: '深海灯神扫荡' },
  { key: 'freeFish', label: '免费钓鱼（3次免费额度）' },
  { key: 'freeSweep', label: '免费扫荡卷' },
  { key: 'gold', label: '免费点金' },
  { key: 'dailySignin', label: '每日签到' },
  { key: 'reward', label: '任务奖励领取' },
  { key: 'paidRecruit', label: '付费招募' },
  { key: 'todayBoss', label: '今日BOSS' },
  { key: 'clubBoss', label: '俱乐部BOSS' },
  { key: 'study', label: '一键答题' },
  { key: 'arena', label: '一键竞技场3次' },
  { key: 'woodBox', label: '开木质宝箱10个' },
];

/**
 * 精简补齐任务项「配置版本号」
 * 每次增删任务项（SIMPLIFIED_TASK_ITEMS 变更）时递增。
 * 定时任务里保存的 simplifiedDailyItems 是数组快照，老任务不会自动包含新增项；
 * 加载/执行时若检测到任务的 simplifiedDailySchemaVersion 落后于本值，
 * 会补齐新增项并写回新版本；之后一律以用户勾选为准（主动取消的项不会被补回）。
 */
export const SIMPLIFIED_TASK_SCHEMA_VERSION = 2;

/**
 * 归一化「日常精简补齐」勾选项（供定时任务加载 / 保存 / 执行三处共用）
 * @param {Object} task 定时任务对象（含 simplifiedDailyItems / simplifiedDailySchemaVersion）
 * @returns {{ items: string[], schemaVersion: number }}
 */
export function normalizeSimplifiedDailyItems(task) {
  const validKeys = SIMPLIFIED_TASK_ITEMS.map((item) => item.key);
  const validSet = new Set(validKeys);
  const saved = Array.isArray(task?.simplifiedDailyItems) ? task.simplifiedDailyItems : [];
  const schemaVersion = Number(task?.simplifiedDailySchemaVersion) || 1;

  // 未配置过：默认全选
  if (saved.length === 0) {
    return { items: [...validKeys], schemaVersion: SIMPLIFIED_TASK_SCHEMA_VERSION };
  }

  // 过滤已下线的任务项（如已移除的 rodFish）
  const kept = saved.filter((key) => validSet.has(key));

  // 已是最新版本：严格按用户勾选，不补任何项
  if (schemaVersion >= SIMPLIFIED_TASK_SCHEMA_VERSION) {
    return { items: kept, schemaVersion };
  }

  // 旧版本配置：保留原勾选并补齐新增项
  const items = [...kept, ...validKeys.filter((key) => !kept.includes(key))];
  return { items, schemaVersion: SIMPLIFIED_TASK_SCHEMA_VERSION };
}

// 题库预加载缓存（多账号共用同一个模块，避免每个账号重复解析题库 JSON）
let studyQuestionsPromise = null;

// 错误码映射表
const ERROR_MESSAGES = new Map([
  ['400190', '没有可领取的签到奖励'],
  ['2300190', '今日已完成签到'],
  ['1000020', '该奖励今日已领取'],
  ['12000116', '已领取'],
  ['1400010', '没有购买该月卡,不能领取每日奖励'],
  ['3300050', '购买数量超出限制'],
  ['2600040', '条件不满足'],
  ['200750', '临时错误'],
  ['700020', '任务奖励已领取'],
  ['200020', '无法解锁免费扭蛋'],
  ['1300050', '黑市采购次数异常'],
  ['1500020', '能量不足'],
  ['3500020', '暂无可领取奖励'],
  ['200160', '模块未开启无法领取'],
  ['700010', '任务未达成无法领取'],
  ['4100040', '推关未达标，无法解锁领取'],
  ['1100010', '已购买过青铜宝箱'],
  ['400010', '数量不足'],
  ['2000150', '无对应罐子，无法领取'],
  ['400030', '已领取，无需重复操作'],
  ['2300070', '未加入俱乐部'],
  ['2300250', '俱乐部BOSS次数已用完'],
  ['3300060', '灯神扫荡条件不满足'],
  ['400000', '已上限'],  // ✅ 添加400000错误码
  ['200140', '未达到奖励目标'],
  ['200370', '已领取完累抽奖励'],  // ✅ 累抽奖励已领取
]);

/**
 * 仅做文案友好化的错误码：不进入「可忽略错误」名单。
 * 与 ERROR_MESSAGES 的区别：命中这里的错误仍会被调用方感知为失败（保留「xxx - 失败: ...」日志、
 * 仍向上抛出），只是把「服务器错误: 200320 - 未知错误」换成人能看懂的原因。
 */
const FRIENDLY_ONLY_MESSAGES = new Map([
  ['200320', '当前不在开放时间内，无法进行。'],  // 俱乐部BOSS 等玩法非开放时段
]);

// 上下文错误文案
const CONTEXT_ERRORS = {
  dreamWorld: { '200160': '该账号未达到关卡无法解锁梦境' },
  arena: { '200020': '推关关卡未达标无法解锁竞技场' },
  blackMarket: { '1300040': '未解锁关卡，无法使用采购功能' },
  formation: { '200020': '该账号阵容未解锁' },
  genie: { '200020': '该账号灯神扫荡条件未满足' },  // ✅ 添加灯神上下文
  hangUp: { '200020': '加钟请求过于频繁，请稍后重试' },  // ✅ 添加加钟上下文
  collection: { '12000116': '珍宝礼包已领取' },  // ✅ 珍宝阁免费礼包上下文
  gacha: { '400000': '免费扭蛋已上限' },  // ✅ 免费扭蛋上下文
  // ✅ egg 上下文已移除，砸金蛋仅保留在免费礼包领取按钮中
};

// 信息性错误消息集合（用于静默模式下拼接description前缀）
const INFORMATIONAL_MESSAGES = new Set([
  '已领取', '已上限', '该奖励今日已领取', '今日已完成签到',
  '今天已经签到过了', '今天已经领取过奖励了', '已经领取过这个任务',
  '暂无可领取奖励', '没有可领取的签到奖励', '已购买过青铜宝箱',
  '已领取招募', '数量不足', '珍宝礼包已领取', '免费扭蛋已上限',
  '未达到奖励目标', '已领取完累抽奖励', '条件不满足',
]);

// 默认设置
const DEFAULT_SETTINGS = {
  arenaFormation: 1,
  towerFormation: 1,
  bossFormation: 1,
  bossTimes: 2,
  dailyBossTimes: 3,
  claimBottle: true,
  payRecruit: true,
  openBox: true,
  arenaEnable: true,
  claimHangUp: true,
  claimEmail: true,
  clubSignin: true, // 每日俱乐部签到（可在账号设置「功能开关」关闭）
  blackMarketPurchase: true,
  purchaseStrategy: PURCHASE_STRATEGY.GAME_LIST_FIRST,
  purchaseList: [],
  purchaseDiscounts: {},
  purchaseCnt: 15,
  blackMarketStandalonePurchase: false,
  legacyGiftPassword: '',
};

// ==================== 工具函数 ====================

/**
 * 延迟函数
 */
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * 获取错误码
 */
const getErrorCode = (error) => {
  const msg = typeof error === 'string' ? error : error?.message || '';
  const match = msg.match(/\d{6,8}/);  // ✅ 修改为匹配6-8位数字，支持12000116等8位错误码
  return match ? match[0] : '';
};

/**
 * 获取友好错误消息
 */
const getFriendlyError = (error, context = '') => {
  const code = getErrorCode(error);
  
  // 检查上下文错误
  if (context && CONTEXT_ERRORS[context]?.[code]) {
    return CONTEXT_ERRORS[context][code];
  }

  // 仅友好化文案（例如 200320：当前不在开放时间内）
  if (FRIENDLY_ONLY_MESSAGES.has(code)) {
    return FRIENDLY_ONLY_MESSAGES.get(code);
  }

  // 检查通用错误
  if (ERROR_MESSAGES.has(code)) {
    return ERROR_MESSAGES.get(code);
  }
  
  return error?.message || '未知错误';
};

/**
 * 是否为可忽略的错误
 */
const isIgnorableError = (error) => {
  return ERROR_MESSAGES.has(getErrorCode(error));
};

/** 今天日期 YYYY-MM-DD（本地时区；付费招募等本地扣费标记需与本地日对齐，避免跨日窗口误判） */
const todayStr = () => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/**
 * 是否为连接错误
 */
const isConnectionError = (error) => {
  const msg = error?.message || '';
  return msg.includes('连接') || msg.includes('WebSocket');
};

/**
 * ✅ 是否为可重试的错误码（仅 400340、200750、11800010）
 */
const isRetryableError = (error) => {
  const msg = error?.message || '';
  return msg.includes('400340') || msg.includes('200750') || msg.includes('11800010');
};

/**
 * 检查是否为今天
 */
const isToday = (timestamp) => {
  if (!timestamp) return true;
  const today = new Date().toDateString();
  const recordDate = new Date(timestamp * 1000).toDateString();
  return today !== recordDate;
};

/**
 * 获取今日BOSS ID
 */
const getTodayBossId = () => {
  const DAY_BOSS_MAP = [9904, 9905, 9901, 9902, 9903, 9904, 9905];
  return DAY_BOSS_MAP[new Date().getDay()];
};

/**
 * 检查是否为咸王梦境开放日
 */
const isDreamWorldDay = () => DREAM_WORLD_DAYS.includes(new Date().getDay());

/**
 * 安全获取嵌套属性
 */
const safeGet = (obj, path, defaultValue = null) => {
  return path.split('.').reduce((acc, key) => 
    (acc && acc[key] !== undefined) ? acc[key] : defaultValue, obj);
};

// ==================== 竞技场目标选择 ====================

/**
 * 提取目标列表
 */
const extractTargetList = (targets) => {
  if (!targets) return [];
  if (Array.isArray(targets)) return targets;
  
  return targets.rankList || targets.roleList || 
         targets.targets || targets.targetList || 
         targets.list || [];
};

/**
 * 提取目标信息
 */
const extractTargetInfo = (target) => ({
  targetId: target.roleId || target.id || target.targetId || safeGet(target, 'info.roleId'),
  targetName: target.name || safeGet(target, 'info.name', '未知'),
  targetRank: target.rank || safeGet(target, 'info.rank', 0),
  targetPower: target.power || safeGet(target, 'info.power', 0),
});

/**
 * 按战力排序
 */
const sortByPower = (a, b) => {
  const powerA = a.power || safeGet(a, 'info.power', 0);
  const powerB = b.power || safeGet(b, 'info.power', 0);
  return powerA - powerB;
};

/**
 * 智能竞技场目标选择
 */
const pickArenaTargetId = (targets, playerInfo = {}) => {
  if (!targets) return null;

  const targetList = extractTargetList(targets);

  // 兜底：单个目标对象
  if (targetList.length === 0 && (targets.roleId || targets.id || targets.targetId)) {
    return extractTargetInfo(targets);
  }

  if (targetList.length === 0) return null;

  const myRank = playerInfo.rank || 0;

  // 过滤排名比自己高的对手
  let candidates = targetList.filter(target => {
    const targetRank = target.rank || safeGet(target, 'info.rank', 0);
    return !(myRank > 0 && targetRank < myRank);
  });

  // 如果没有可挑战的，使用所有目标
  if (candidates.length === 0) {
    candidates = targetList;
  }

  // 按战力升序，选择最弱的
  const sorted = [...candidates].sort(sortByPower);
  return extractTargetInfo(sorted[0]);
};

// ==================== 主类 ====================

export class DailyTaskRunner {
  constructor(tokenStore, delaySettings = null, batchSettings = null) {
    this.tokenStore = tokenStore;
    this.delaySettings = {
      commandDelay: 500,
      taskDelay: 500,
      ...delaySettings,
    };
    // ✅ 高级配置支持
    this.batchSettings = batchSettings || {};
    this.callbacks = {};
    this.settings = {};
    this.tokenId = '';
    this.originalFormation = null;
    this.has400340Error = false; // 追踪400340错误
  }

  // ==================== 日志系统 ====================
  
  /** 获取当前账号名称（用于日志前缀） */
  get tokenName() {
    if (!this.tokenId) return '';
    const token = this.tokenStore?.gameTokens?.find(t => t.id === this.tokenId);
    return token?.name || '';
  }

  log(message, type = 'info') {
    const prefix = this.tokenName ? `[${this.tokenName}] ` : '';
    this.callbacks?.onLog?.({
      time: new Date().toLocaleTimeString(),
      message: `${prefix}${message}`,
      type,
    });
  }

  success(msg) { this.log(msg, 'success'); }
  warn(msg) { this.log(msg, 'warning'); }
  error(msg) { this.log(msg, 'error'); }
  info(msg) { this.log(msg, 'info'); }

  /**
   * 首字母大写（用于模块名转中文）
   */
  capitalizeFirst(str) {
    if (!str) return str;
    const map = {
      arena: '竞技场',
      treasure: '深海寻宝',
      activity: '活动',
      daily: '日常',
      club: '俱乐部',
      store: '黑市',
    };
    return map[str] || str.charAt(0).toUpperCase() + str.slice(1);
  }

  /**
   * 获取有效的命令延迟（单账号模式自动加速）
   * @returns {number} 实际命令延迟（ms）
   */
  _getEffectiveCommandDelay() {
    const baseDelay = this.delaySettings.commandDelay;
    if (this.batchSettings?.singleAccountMode) {
      return Math.min(baseDelay, SINGLE_ACCOUNT_COMMAND_DELAY_CAP);
    }
    return baseDelay;
  }

  /**
   * 应用单账号加速倍率到任意延迟值
   * @param {number} ms 原始延迟（ms）
   * @param {number} minMs 最小延迟（ms）
   * @returns {number} 实际延迟（ms）
   */
  _accelerateDelay(ms, minMs = 50) {
    if (this.batchSettings?.singleAccountMode) {
      const mult = this.batchSettings.singleAccountMultiplier ?? 0.2;
      return Math.max(minMs, Math.round(ms * mult));
    }
    return ms;
  }

  // ==================== 设置管理 ====================
  
  loadSettings(roleId) {
    try {
      const raw = localStorage.getItem(`daily-settings:${roleId}`);
      return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : { ...DEFAULT_SETTINGS };
    } catch (e) {
      console.error('设置加载失败:', e);
      return { ...DEFAULT_SETTINGS };
    }
  }

  // ✅ 获取超时配置（智能识别命令类型）
  getTimeout(command) {
    const isBattleCommand = command.includes('fight') || 
                            command.includes('tower') || 
                            command.includes('evo') ||
                            command.includes('arena');
    
    return isBattleCommand
      ? (this.batchSettings.battleCommandTimeout || 15000)
      : (this.batchSettings.defaultCommandTimeout || 8000);
  }

  // ==================== 连接管理 ====================
  
  isConnected() {
    return this.tokenStore.wsConnections?.[this.tokenId]?.status === 'connected';
  }

  async ensureConnection(retryCount = 0) {
    const MAX_RETRIES = 3;

    if (this.isConnected()) return true;

    if (retryCount >= MAX_RETRIES) {
      this.error(`连接失败次数已达上限 (${MAX_RETRIES}次)`);
      this.tokenStore.closeWebSocketConnection(this.tokenId);
      return false;
    }

    this.warn(`连接异常，尝试刷新Token (${retryCount + 1}/${MAX_RETRIES})`);

    try {
      const success = await this.tokenStore.attemptTokenRefresh(this.tokenId, true);
      
      if (success) {
        await delay(5000);
        if (this.isConnected()) {
          this.success('连接已恢复');
          return true;
        }
        this.warn('Token刷新成功但连接未建立');
      } else {
        this.error('Token刷新失败');
      }
      
      return false;
    } catch (e) {
      this.error(`刷新Token出错: ${e.message}`);
      return false;
    }
  }

  // ==================== 命令执行 ====================
  
  /**
   * 发送游戏命令（支持重试和静默错误处理）
   */
  async sendCommand(cmd, params = {}, options = {}) {
    const {
      description = '',
      timeout,  // ✅ 移除默认值，改用getTimeout获取
      context = '',
      silentErrors = false,
      silent = false,
      retryCount = 0,
    } = options;

    // ✅ 使用高级配置获取超时时间
    const actualTimeout = timeout || this.getTimeout(cmd);

    // ✅ 连接类错误最多重试 1 次（原先沿用 3 次）：
    //    每次重试都会走 ensureConnection → attemptTokenRefresh，再叠加任务项重试与
    //    runStreaming 的账号补跑，就会表现成「一直重复连接 + 一直刷新 Token」，账号迟迟不判失败、不跳过。
    const MAX_CONNECTION_RETRIES = 1;

    try {
      // 确保连接
      if (!await this.ensureConnection(retryCount)) {
        throw new Error('连接异常');
      }

      // 发送命令
      const result = await this.tokenStore.sendMessageWithPromise(
        this.tokenId, cmd, params, actualTimeout
      );
      
      await delay(this._getEffectiveCommandDelay());
      
      // 检查服务器返回的错误（不抛出异常，由调用者处理）
      if (result && result.error) {
        // 静默错误模式：处理可忽略错误
        if (silentErrors && isIgnorableError(result.error)) {
          const friendlyMsg = getFriendlyError(result.error, context);
          // ✅ 对于信息性错误，拼接description前缀
          if (INFORMATIONAL_MESSAGES.has(friendlyMsg)) {
            this.info(`${description}${friendlyMsg}`);
          } else {
            this.info(friendlyMsg);
          }
          return { success: true, silent: true };
        }
        // 不显示成功消息，直接返回结果
        return result;
      }
      
      if (description && !silent) this.success(`${description} - 成功`);
      
      return result;
    } catch (error) {
      // ✅ 400340/200750/11800010 限流错误：不在内部重试，直接向上抛出交由外层重试机制处理
      if (isRetryableError(error)) {
        this.has400340Error = true;
        const code = getErrorCode(error);
        if (!silent) this.warn(`[${description}] 服务器限流(${code})，停止后续任务，交由外层重试机制处理`);
        throw error;
      }
      
      // ✅ 连接错误重试（最多 MAX_CONNECTION_RETRIES 次，间隔 2 秒）
      if (isConnectionError(error) && retryCount < MAX_CONNECTION_RETRIES && !options.noRetry) {
        if (!silent) this.warn(`[连接错误] ${description}，2秒后重试 (${retryCount + 1}/${MAX_CONNECTION_RETRIES})`);
        await delay(2000);
        return this.sendCommand(cmd, params, { ...options, retryCount: retryCount + 1 });
      }

      // 静默错误模式
      if (silentErrors && isIgnorableError(error)) {
        const friendlyMsg = getFriendlyError(error, context);
        // ✅ 对于信息性错误，拼接description前缀
        if (INFORMATIONAL_MESSAGES.has(friendlyMsg)) {
          this.info(`${description}${friendlyMsg}`);
        } else {
          this.info(friendlyMsg);
        }
        return { success: true, silent: true };
      }

      // ✅ 连接类错误重试用尽：明确提示已跳过，避免看起来像「卡在这一步不动」
      if (isConnectionError(error) && !silent) {
        this.warn('连接无法恢复，跳过该账号剩余任务（本轮不再重试连接）');
      }

      // 记录错误
      if (description && !silent) {
        const friendlyMsg = getFriendlyError(error, context);
        if (!isIgnorableError(error)) {
          this.error(`${description} - 失败: ${friendlyMsg}`);
        }
      }

      throw error;
    }
  }

  /**
   * 发送命令并静默处理可忽略错误
   */
  async sendCommandSafe(cmd, params = {}, options = {}) {
    return this.sendCommand(cmd, params, { ...options, silentErrors: true });
  }

  // ==================== 阵容管理 ====================
  
  async getCurrentFormation() {
    try {
      const teamInfo = await this.sendCommand('presetteam_getinfo', {}, {
        description: '获取阵容信息',
      });
      return safeGet(teamInfo, 'presetTeamInfo.useTeamId');
    } catch {
      return null;
    }
  }

  async switchFormation(formationId) {
    try {
      await this.sendCommand('presetteam_saveteam', { teamId: formationId }, {
        description: `切换到阵容${formationId}`,
        context: 'formation',
      });
      this.success(`已切换到阵容${formationId}`);
      return true;
    } catch (error) {
      this.warn(`切换阵容失败: ${getFriendlyError(error, 'formation')}`);
      return false;
    }
  }

  async switchFormationIfNeeded(targetFormation, name = '') {
    // 0 / 非法值 = 跟随当前出战阵容：不切换，直接用当前阵容出战
    const tf = Math.floor(Number(targetFormation) || 0);
    if (tf < 1 || tf > 6) {
      this.info(`${name || '阵容'}配置为跟随当前出战阵容（${targetFormation}），不切换`);
      return false;
    }

    const current = await this.getCurrentFormation();

    if (current === targetFormation) {
      this.info(`当前已是${name}${targetFormation}，无需切换`);
      return false;
    }

    this.info(`切换阵容: ${current} → ${targetFormation}`);
    return this.switchFormation(targetFormation);
  }

  async restoreFormation() {
    if (!this.originalFormation) return;
    
    try {
      await this.sendCommand('presetteam_saveteam', { teamId: this.originalFormation }, {
        description: '恢复原阵容',
        context: 'formation',
        timeout: this.getTimeout('presetteam_saveteam'),
      });
      this.success(`已恢复阵容${this.originalFormation}`);
    } catch (error) {
      if (getErrorCode(error) === '200020') {
        this.info('✅ 阵容已是当前阵容');
      } else {
        this.warn(`⚠️ 恢复阵容失败：${error.message}`);
      }
    }
  }

  // ==================== 宝箱操作 ====================
  
  async tryOpenBox(boxId, boxName) {
    try {
      const result = await this.tokenStore.sendMessageWithPromise(
        this.tokenId,
        'item_openbox',
        { itemId: boxId, number: 10 },
        3000
      );
      await delay(this._getEffectiveCommandDelay());
      this.success(`开启${boxName}10个 - 成功`);
      return true;
    } catch (error) {
      const errorMsg = error.message || '';
      // 400010错误表示物品数量不足，静默处理不输出日志
      if (errorMsg.includes('400010')) {
        return false;
      }
      // 其他错误也静默处理
      return false;
    }
  }

  /**
   * 领取累抽奖励（第1-10层），逐层尝试
   * - 已领取的层跳过，继续检查下一层
   * - 未达标或其他错误直接停止（后续层需要更多抽取次数）
   */
  async claimGachaStageRewards() {
    for (let stageId = 1; stageId <= 10; stageId++) {
      try {
        await this.tokenStore.sendMessageWithPromise(
          this.tokenId, 'gacha_claimstagereward', { stageId }, 5000);
        // 领取成功
        this.info(`累抽奖励 第${stageId}层 领取成功`);
      } catch (error) {
        const errorMsg = error.message || '';
        if (errorMsg.includes('200370') || errorMsg.includes('3500020')
            || errorMsg.includes('400000') || errorMsg.includes('物品不存在')) {
          continue; // 已领取，跳过检查下一层
        }
        // 未达标或其他错误，直接停止
        if (errorMsg.includes('200140')) {
          this.info(`累抽奖励 第${stageId}层 未达标，停止领取`);
        }
        break;
      }
    }
  }

  // ==================== 任务构建器 ====================

  /**
   * 基础每日任务
   */
  buildBasicTasks(completedTasks, statistics, statisticsTime, roleData = null) {
    const tasks = [];
    const isDone = (id) => completedTasks[id] === -1;
    const available = (key) => isToday(statisticsTime[key]);

    // 分享游戏
    if (!isDone(2)) {
      tasks.push(() => this.sendCommand('system_mysharecallback', 
        { isSkipShareCard: true, type: 2 }, { description: '分享游戏', silent: true }));
    }

    // 赠送好友金币
    if (!isDone(3)) {
      tasks.push(() => this.sendCommandSafe('friend_batch', {}, { description: '赠送好友金币' }));
    }

    // 免费招募（每日任务"招募"未完成时执行；已完成说明今日已招募过，无需重复）
    if (!isDone(4)) {
      tasks.push(() => this.sendCommandSafe('hero_recruit', 
        { recruitType: RECRUIT_TYPES.FREE, recruitNumber: 1 }, 
        { description: '免费招募' }));
    } else {
      tasks.push(() => this.info('招募每日任务已完成，跳过免费招募'));
    }

    // 付费招募：与"招募每日任务是否已完成"解耦（避免个别账号当天先完成任务4后漏做付费招募）
    // 仅在真正消耗成功后才写入当日标记；失败不写，便于当日后续运行重试
    if (this.settings.payRecruit) {
      const paidKey = `paidRecruit:${this.tokenId}:${todayStr()}`;
      if (localStorage.getItem(paidKey)) {
        // 当天已有成功消耗记录（含历史旧逻辑可能写入的残留标记），明确提示便于排查
        tasks.push(() => this.info('今日已消耗过付费招募（本地标记），跳过'));
      } else {
        tasks.push(() => this.tryPaidRecruitOnce(paidKey));
      }
    } else {
      tasks.push(() => this.info('付费招募未开启（配置 payRecruit=false），跳过'));
    }

    // 免费点金
    if (!isDone(6) && available('buy:gold')) {
      for (let i = 0; i < GOLD_BUY_COUNT; i++) {
        tasks.push(() => this.sendCommandSafe('system_buygold', { buyNum: 1 }, 
          { description: `免费点金 ${i + 1}/${GOLD_BUY_COUNT}` }));
      }
    }

    // 挂机奖励
    if (!isDone(5) && this.settings.claimHangUp) {
      // ✅ 智能领取挂机：先检查状态，再决定是否领取和加钟
      tasks.push(async () => {
        // ✅ Step 1: 获取挂机状态（独立try-catch，避免与后续逻辑冲突）
        let hangUpStatus;
        try {
          hangUpStatus = await this.getHangUpStatus({ 
            checkAddTime: false,  // 领取时不检查加钟
            thresholdSeconds: 0,  // 开关关闭时不设阈值
            maxHangUpTime: 43200,    // 12小时上限
            roleData,                // ✅ 传入已有的roleData，避免重复请求
          });
        } catch (error) {
          // 状态获取失败时，仅尝试领取，不盲目加钟（避免浪费时间）
          this.warn(`获取挂机状态失败，仅尝试领取: ${error.message}`);
          await this.sendCommand('system_mysharecallback', {}, 
            { timeout: this.getTimeout('system_mysharecallback'), silent: true });
          await this.sendCommand('system_claimhangupreward', {}, 
            { description: '领取挂机奖励', timeout: this.getTimeout('system_claimhangupreward') });
          return;
        }
        
        // ✅ Step 2: 判断是否满足领取条件（有挂机数据即可领取）
        const canClaim = hangUpStatus.hasData;
        
        if (!canClaim) {
          this.info(`无挂机数据，跳过领取`);
          // ✅ 刷新角色信息（独立try-catch，不影响跳过决策）
          try {
            await this.sendCommand('role_getroleinfo', {}, { timeout: this.getTimeout('role_getroleinfo') });
          } catch { /* 刷新失败不影响流程 */ }
          return;
        }
        
        // ✅ Step 3: 满足条件，初始化 + 领取奖励
        this.info(`挂机时间${this.formatTime(hangUpStatus.elapsedTime)}，满足领取条件，开始领取...`);
        await this.sendCommand('system_mysharecallback', {}, 
          { timeout: this.getTimeout('system_mysharecallback'), silent: true });
        await this.sendCommand('system_claimhangupreward', {}, 
          { description: '领取挂机奖励', timeout: this.getTimeout('system_claimhangupreward') });
        
        // ✅ Step 4: 加钟4次（不受状态限制）
        for (let i = 0; i < HANG_UP_COUNT; i++) {
          await this.sendCommandSafe('system_mysharecallback', 
            { isSkipShareCard: true, type: 2 }, 
            { timeout: this.getTimeout('system_mysharecallback'), context: 'hangUp', silent: true });
        }
      });
    }

    // 开启宝箱
    if (!isDone(7) && this.settings.openBox) {
      tasks.push(async () => {
        // 从全局批量设置读取宝箱类型（与批量功能共享配置）
        let boxTypeId = 2001; // 默认木质宝箱
        try {
          const batchSettingsRaw = localStorage.getItem('batchSettings');
          if (batchSettingsRaw) {
            const batchSettings = JSON.parse(batchSettingsRaw);
            if (batchSettings.defaultBoxType) {
              boxTypeId = batchSettings.defaultBoxType;
            }
          }
        } catch (_) { /* 读取失败使用默认值 */ }
        // 宝箱类型映射
        const boxTypeMap = {
          2001: { id: 2001, name: '木质宝箱' },
          2002: { id: 2002, name: '青铜宝箱' },
          2003: { id: 2003, name: '黄金宝箱' },
          2004: { id: 2004, name: '铂金宝箱' },
          2005: { id: 2005, name: '钻石宝箱' },
        };
        const selectedBox = boxTypeMap[boxTypeId] || boxTypeMap[2001];
        const opened = await this.tryOpenBox(selectedBox.id, selectedBox.name);
        // 如果配置的宝箱开启失败，且不是木质宝箱，则尝试木质宝箱作为兜底
        if (!opened && selectedBox.id !== 2001) {
          await this.tryOpenBox(BOX_TYPES.WOODEN.id, BOX_TYPES.WOODEN.name);
        }
      });
    }

    return tasks;
  }

  /**
   * 盐罐任务
   */
  buildSaltBottleTasks(completedTasks) {
    const tasks = [];
    const isDone = (id) => completedTasks[id] === -1;

    tasks.push(
      () => this.sendCommandSafe('bottlehelper_stop', {}, { description: '停止盐罐计时' }),
      () => this.sendCommandSafe('bottlehelper_start', {}, { description: '开始盐罐计时' }),
    );

    if (!isDone(14) && this.settings.claimBottle) {
      tasks.push(() => this.sendCommandSafe('bottlehelper_claim', {}, 
        { description: '领取盐罐奖励' }));
    }

    return tasks;
  }

  /**
   * 竞技场任务
   */
  buildArenaTask(force = false, fightCount = null) {
    // force=true（精简补齐）：勾选即执行，忽略账号级「竞技场」开关
    if (!force && !this.settings.arenaEnable) return [];

    return [async () => {
      const hour = new Date().getHours();
      if (hour < ARENA_TIME.START_HOUR || hour > ARENA_TIME.END_HOUR) {
        this.warn(`竞技场未开放 (${ARENA_TIME.START_HOUR}:00-${ARENA_TIME.END_HOUR}:00)`);
        return;
      }

      this.info('开始竞技场战斗流程');
      
      // 切换阵容
      const switched = await this.switchFormationIfNeeded(this.settings.arenaFormation);
      if (switched) {
        await delay(this._accelerateDelay(4000, 500)); // 切换后短暂等待（单账号加速）
      }

      try {
        // 开启竞技场
        try {
          await this.sendCommand('arena_startarea', {}, { 
            description: '开始竞技场', 
            timeout: this.getTimeout('arena_startarea'), 
            context: 'arena' 
          });
        } catch (error) {
          if (getErrorCode(error) === '200020') {
            this.warn('关卡未达标，无法开启竞技场');
            return;
          }
          throw error;
        }

        // 获取 battleVersion（战斗必需，否则服务器返回"版本过低"）
        if (!this.tokenStore.getBattleVersion()) {
          try {
            const levelResult = await this.sendCommand('fight_startlevel', {}, {
              description: '获取战斗版本',
              timeout: 5000,
              silent: true,
            });
            if (levelResult?.battleData?.version) {
              this.tokenStore.setBattleVersion(levelResult.battleData.version);
              this.info(`获取 battleVersion: ${levelResult.battleData.version}`);
            }
          } catch (err) {
            this.warn(`获取 battleVersion 失败: ${err.message}`);
          }
        }

        // 执行战斗（优先使用账号设置的竞技场次数，否则用默认值）
        const maxFights = fightCount || this.settings.arenaFightCount || ARENA_TIME.MAX_FIGHTS;
        this.info(`竞技场战斗次数：${maxFights} 次`);
        for (let i = 1; i <= maxFights; i++) {
          await this.executeArenaFight(i, maxFights);
          if (i < maxFights) {
            // ✅ 新增独立 delayPriority 链式配置（优先级从高到低）
            const baseDelay = 
              this.batchSettings?.moduleDelays?.arena ||      // 优先使用竞技场专用延迟
              this.batchSettings?.delayGroups?.arena ||       // 其次使用 arena 分组延迟
              this.batchSettings?.delayGroups?.battle ||      // 再其次使用 battle 分组延迟
              this.batchSettings?.moduleDelays?.battle ||     // 最后使用 moduleDelays.battle
              3000;                                             // 默认 3000ms
            const delayMs = this._accelerateDelay(baseDelay, 500);
            await delay(delayMs);
          }
        }

        this.success('竞技场战斗流程完成');
        
        // ✅ 新增统计摘要
        this.success(`━━━━━━━━━`);
        this.success(`✅ 竞技场模块执行完毕`);
        this.success(`━━━━━━━━━`);
      } finally {
        if (switched) await this.restoreFormation();
      }
    }];
  }

  /**
   * 执行单次竞技场战斗
   */
  async executeArenaFight(fightIndex, maxFights = ARENA_TIME.MAX_FIGHTS) {
    this.info(`🔸 第 ${fightIndex}/${maxFights} 场`);
    
    // 获取目标
    let targets;
    try {
      targets = await this.sendCommand('arena_getareatarget', {}, 
        { description: `获取目标${fightIndex}` });
    } catch (error) {
      // ✅ 限流错误向上传播，触发主循环 break
      if (isRetryableError(error)) {
        const code = getErrorCode(error);
        this.error(`⏱️ 服务器限流 (${code}) - 停止竞技场战斗`);
        throw error;
      }
      this.error(`❌ 获取目标失败：${error.message}`);
      return;
    }
    
    if (!targets || (extractTargetList(targets).length === 0 && 
        !targets.roleId && !targets.id && !targets.targetId)) {
      this.warn(`⚠️ 无可用目标`);
      return;
    }
    
    // 选择目标
    const roleInfo = safeGet(this.tokenStore, 'gameData.roleInfo.role', {});
    const target = pickArenaTargetId(targets, roleInfo);
    
    if (!target?.targetId) {
      this.warn(`⚠️ 未找到合适目标`);
      return;
    }
    
    const opponentName = target.targetName;
    const opponentRank = target.targetRank || 'N/A';
    this.info(`🎯 对手：${opponentName} (排名:${opponentRank})`);

    // ✅ 执行战斗（支持一次重试）
    try {
      await this.sendCommand('fight_startareaarena', { targetId: target.targetId }, 
        { description: `竞技场战斗${fightIndex}`, timeout: this.getTimeout('fight_startareaarena') });
    } catch (error) {
      // ✅ 限流错误 (400340/200750/11800010)：不再局部重试，直接向上抛出，让主循环 break
      if (isRetryableError(error)) {
        const code = getErrorCode(error);
        this.error(`⏱️ 服务器限流 (${code}) - 停止竞技场战斗`);
        throw error; // ✅ 向上抛出，触发主循环 break
      }
      this.error(`❌ 战斗失败：${error.message}`);
      return;
    }
  }

  /**
   * BOSS任务
   */
  buildBossTasks(statistics, statisticsTime) {
    const tasks = [];

    // 俱乐部BOSS（legion = 俱乐部/公会，命令 fight_startlegionboss）
    let legionBossCount = statistics['legion:boss'] ?? 0;
    if (isToday(statisticsTime['legion:boss'])) legionBossCount = 0;
    
    const remaining = Math.max(this.settings.bossTimes - legionBossCount, 0);

    if (remaining > 0) {
      let switched = false;

      tasks.push(async () => {
        switched = await this.switchFormationIfNeeded(this.settings.bossFormation, 'BOSS阵容');
      });

      for (let i = 0; i < remaining; i++) {
        tasks.push(() => this.sendCommandSafe('fight_startlegionboss', {}, 
          { description: `俱乐部BOSS ${i + 1}/${remaining}` }));
      }

      tasks.push(async () => {
        if (switched) await this.restoreFormation();
      });
    }

    // 今日BOSS（每日BOSS，命令 fight_startboss）
    let dailyBossCount = statistics['boss'] ?? 0;
    if (isToday(statisticsTime['boss'])) dailyBossCount = 0;

    const dailyBossMax = this.settings.dailyBossTimes ?? 3;
    const dailyBossRemaining = Math.max(dailyBossMax - dailyBossCount, 0);

    if (dailyBossRemaining > 0) {
      let dailySwitched = false;

      tasks.push(async () => {
        dailySwitched = await this.switchFormationIfNeeded(this.settings.bossFormation, 'BOSS阵容');
      });
      for (let i = 0; i < dailyBossRemaining; i++) {
        tasks.push(() => this.sendCommandSafe('fight_startboss', 
          { bossId: getTodayBossId() }, { description: `今日BOSS ${i + 1}/${dailyBossRemaining}` }));
      }

      tasks.push(async () => {
        if (dailySwitched) await this.restoreFormation();
      });
    }

    return tasks;
  }

  /**
   * 固定奖励任务
   */
  buildFixedRewardTasks() {
    const tasks = [];

    // 俱乐部签到（账号设置「功能开关 → 俱乐部签到」可关闭）
    if (this.settings.clubSignin !== false) {
      tasks.push(() => this.sendCommandSafe('legion_signin', {}, { description: '俱乐部' }));
    }

    // 各类礼包
    const rewards = [
      { name: '福利签到', cmd: 'system_signinreward' },
      { name: '每日礼包', cmd: 'discount_claimreward' },
      { name: '免费礼包', cmd: 'card_claimreward' },
      { name: '周卡礼包', cmd: 'card_claimreward', params: { cardId: CARD_IDS.WEEKLY } },
      { name: '月卡礼包', cmd: 'card_claimreward', params: { cardId: CARD_IDS.MONTHLY } },
      { name: '永久卡礼包', cmd: 'card_claimreward', params: { cardId: CARD_IDS.PERMANENT } },
      // ✅ 砸金蛋已移除，仅保留在免费礼包领取按钮中
      // ✅ collection_claimfreereward 已在珍宝阁部分调用，此处删除避免重复
    ];

    if (this.settings.claimEmail) {
      rewards.push({ name: '邮件奖励', cmd: 'mail_claimallattachment' });
    }

    rewards.forEach(({ name, cmd, params = {}, context }) => {
      tasks.push(() => this.sendCommandSafe(cmd, params, { description: name, context }));
    });

    // 珍宝阁免费礼包
    tasks.push(
      () => this.sendCommandSafe('collection_claimfreereward', {}, { description: '珍宝阁免费礼包', context: 'collection' }),
    );

    return tasks;
  }

  /**
   * 免费扫荡卷任务（独立方法，用于活跃度>=90时的精简模式）
   */
  buildFreeSweepTickets() {
    const tasks = [];
    
    // 免费扫荡卷（每次间隔3-5秒防限流）
    for (let i = 0; i < FREE_SWEEP_COUNT; i++) {
      tasks.push(async () => {
        await this.sendCommandSafe('genie_buysweep', {}, 
          { description: `免费扫荡卷 ${i + 1}/${FREE_SWEEP_COUNT}` });
        if (i < FREE_SWEEP_COUNT - 1) {
          await delay(this._accelerateDelay(3000 + Math.random() * 2000, 200));
        }
      });
    }
    
    return tasks;
  }

  /**
   * 免费点金任务（独立方法，用于活跃度>=90时的精简模式）
   */
  buildGoldTask(statisticsTime) {
    const tasks = [];
    
    // 免费点金（检查是否已完成、是否可用）
    if (isToday(statisticsTime['buy:gold'])) {
      for (let i = 0; i < GOLD_BUY_COUNT; i++) {
        tasks.push(() => this.sendCommandSafe('system_buygold', { buyNum: 1 }, 
          { description: `免费点金 ${i + 1}/${GOLD_BUY_COUNT}` }));
      }
    }
    
    return tasks;
  }

  /**
   * 执行一次付费招募（完整日常流程用）
   * - 与"招募"每日任务完成状态无关，只要当日尚未成功消耗过就尝试
   * - 仅在服务端确认成功后写入当日标记；失败（招募令/元宝不足、连接异常等）不写标记，
   *   避免个别账号因一次失败被标记而当天无法再使用付费招募
   * @param {string} paidKey 当日防重复标记 key
   */
  async tryPaidRecruitOnce(paidKey) {
    try {
      const result = await this.sendCommand('hero_recruit',
        { recruitType: RECRUIT_TYPES.PAID, recruitNumber: 1 },
        { description: '付费招募', noRetry: true, silent: true });
      if (result && result.error) {
        // 服务端业务错误（未消耗成功），保留当日重试机会
        this.info(`付费招募未消耗：${getFriendlyError(result.error)}`);
        return;
      }
      // 消耗成功：写入当日标记，避免当天重复消耗元宝/招募令
      localStorage.setItem(paidKey, '1');
      this.success('付费招募 - 成功');
    } catch (error) {
      // 连接异常等：同样不写标记，允许后续运行重试
      this.warn(`付费招募执行失败（${getFriendlyError(error)}），当天仍可重试`);
    }
  }

  /**
   * 付费招募任务（独立方法，用于日常精简补齐）
   * 每次运行都消耗一次招募令，不做"今日已完成"跳过判断，
   * 便于持续消耗招募令来领取累计招募奖励 / 冲达标进度。
   */
  buildPaidRecruitTask() {
    const tasks = [];
    tasks.push(() => this.sendCommandSafe('hero_recruit',
      { recruitType: RECRUIT_TYPES.PAID, recruitNumber: 1 },
      { description: '付费招募', noRetry: true }));
    return tasks;
  }

  /**
   * 每日签到（独立方法，用于日常精简补齐）
   * 命令与完整日常流程 buildFixedRewardTasks 里的「福利签到」一致（system_signinreward）；
   * 精简补齐口径：不判断今日是否已签到，直接请求，
   * 已签到由服务端错误码（2300190 / 400190）静默兜底。
   */
  buildDailySigninTask() {
    return [() => this.sendCommandSafe('system_signinreward', {}, { description: '每日签到' })];
  }

  /**
   * 免费钓鱼任务（独立方法，供活动任务/精简模式/精简补齐复用）
   * 只在「今日尚未抽过鱼」时执行：免费次数每天 3 次，
   * 上次抽奖时间（statisticsTime['artifact:normal:lottery:time']）不是今天即视为仍免费可用。
   * 注意：该字段在 statisticsTime 里，不要从 statistics 读取（那里没有，会导致判断恒为 true）。
   */
  buildFreeFishTasks(statisticsTime = {}) {
    const tasks = [];
    const lastLotteryTime = Number(statisticsTime['artifact:normal:lottery:time'] || 0);
    if (isToday(lastLotteryTime)) {
      for (let i = 0; i < FREE_FISH_COUNT; i++) {
        tasks.push(() => this.sendCommandSafe('artifact_lottery', 
          { lotteryNumber: 1, newFree: true, type: 1 }, 
          { description: `免费钓鱼 ${i + 1}/${FREE_FISH_COUNT}` }));
      }
    }
    return tasks;
  }


  /**
   * 开木质宝箱（一键精简补齐）
   * 单次请求开 10 个（itemId 2001），数量不足时静默跳过
   */
  buildWoodBoxTask() {
    return [async () => {
      const ok = await this.tryOpenBox(2001, '木质宝箱');
      if (!ok) this.info('木质宝箱数量不足或开启失败，已跳过');
    }];
  }

  /**
   * 活动任务
   */
  buildActivityTasks(statistics, statisticsTime) {
    const tasks = [];

    // 免费钓鱼（复用独立方法，今日免费次数未用才执行）
    tasks.push(...this.buildFreeFishTasks(statisticsTime));

    // 灯神扫荡（每次间隔3-5秒防限流）
    const kingdoms = ['魏国', '蜀国', '吴国', '群雄'];
    const genieSweeps = [];
    for (let gid = 1; gid <= GENIE_COUNT; gid++) {
      if (isToday(statisticsTime[`genie:daily:free:${gid}`])) {
        genieSweeps.push({ gid, name: kingdoms[gid - 1] });
      }
    }
    genieSweeps.forEach(({ gid, name }, idx) => {
      tasks.push(async () => {
        await this.sendCommandSafe('genie_sweep', { genieId: gid }, 
          { description: `${name}灯神扫荡`, timeout: this.getTimeout('genie_sweep'), context: 'genie' });
        if (idx < genieSweeps.length - 1) {
          await delay(this._accelerateDelay(3000 + Math.random() * 2000, 200));
        }
      });
    });

    // 免费扫荡卷（复用独立方法）
    tasks.push(...this.buildFreeSweepTickets());

    // 免费扭蛋（仅在周二、周四、周六执行）
    const now = new Date();
    const dayOfWeek = now.getDay(); // 0=周日, 1=周一, 2=周二, ..., 6=周六
    const allowedDays = [2, 4, 6]; // 周二、周四、周六
    
    if (allowedDays.includes(dayOfWeek)) {
      tasks.push(async () => {
        // ✅ 免费扭蛋（sendCommandSafe已处理400000等可忽略错误，自动输出信息日志）
        await this.sendCommandSafe('gacha_drawreward', 
          { isGroup: false, num: 1 }, 
          { description: '免费扭蛋', context: 'gacha' });
        
        // ✅ 无论扭蛋成功还是已上限/失败，都尝试领取累抽奖励
        // claimGachaStageRewards 内部有独立的错误处理和 break 逻辑
        await this.claimGachaStageRewards();
      });
    }

    return tasks;
  }

  /**
   * 黑市任务：按「日常黑市采购」弹窗配置的策略执行
   * - gameListFirst：先游戏内一键采购(store_purchase)，失败再按此清单逐个买
   * - thisListFirst：先按此清单逐个买，一件没买到再游戏内一键采购
   * - gameListOnly：仅游戏内一键采购
   * - thisListOnly：仅按此清单逐个买
   * 任一方式买到即算成功；全部失败则购买一个青铜宝箱兜底。
   */
  buildBlackMarketTask(roleData = null) {
    if (!this.settings.blackMarketPurchase) return [];

    const strategy = normalizePurchaseStrategy(this.settings.purchaseStrategy);
    const vip = Math.max(0, Math.floor(Number(roleData?.vip ?? roleData?.role?.vip ?? 0) || 0));
    const vipMaxRounds = getVipMaxPurchaseRounds(vip);
    const userRounds = Math.max(1, Number(this.settings.purchaseCnt) || 1);
    const maxRounds = Math.min(userRounds, vipMaxRounds);

    // 方式一：游戏内采购清单（一键采购）
    const purchaseByGameList = async () => {
      try {
        const result = await this.sendCommand('store_purchase', {},
          { context: 'blackMarket', description: '游戏内一键采购', timeout: this.getTimeout('store_purchase') });
        if (result?.error) throw new Error(String(result.error));
        const hasItems = result && (
          result.buyList?.length || result.goodsList?.length ||
          result.items?.length || result.reward?.length ||
          result.rewards?.length || result.code === 0 || result.ret === 0
        );
        if (!hasItems) throw new Error('未购买到物品');
        this.success('游戏内采购清单购买成功');
        return true;
      } catch (error) {
        this.warn(`游戏内一键采购失败：${error.message || error}`);
        return false;
      }
    };

    // 方式二：按此清单逐个买（store_goodslist → store_buy，多轮用 store_refresh）
    const purchaseByThisList = async () => {
      const list = Array.isArray(this.settings.purchaseList) ? this.settings.purchaseList : [];
      const discounts = this.settings.purchaseDiscounts || {};
      const wanted = BLACK_MARKET_GOODS
        .filter(goods => list.includes(goods.itemId))
        .map(goods => ({ ...goods, desired: normalizeDesiredDiscount(discounts[goods.itemId]) }));
      if (wanted.length === 0) {
        this.info('本地采购清单为空，跳过清单购买');
        return 0;
      }

      let goodsList = {};
      let refresh = 0;
      try {
        const resp = await this.sendCommand('store_goodslist', { storeId: 1 },
          { description: '获取黑市商品', silent: true, timeout: this.getTimeout('store_goodslist') });
        if (resp?.error) throw new Error(String(resp.error));
        goodsList = resp?.goodsList || {};
        refresh = Number(resp?.refresh ?? 0) || 0;
      } catch (error) {
        this.warn(`获取黑市商品失败：${error.message || error}`);
        return 0;
      }

      let bought = 0;
      let executedRounds = 0;
      for (let round = 1; round <= maxRounds; round++) {
        executedRounds = round;
        for (const item of wanted) {
          const goods = goodsList?.[item.goodsId] ?? goodsList?.[String(item.goodsId)];
          // buy_quantity > 0 表示该位置今日已购买，跳过
          if (!goods || Number(goods.buy_quantity) > 0) continue;
          const level = toDiscountLevel(goods.discount);
          if (level > item.desired) continue;
          try {
            const buyResp = await this.sendCommand('store_buy', { goodsId: item.goodsId },
              { description: `${item.name}(${level}折)`, silent: true, timeout: this.getTimeout('store_buy') });
            if (buyResp?.error) throw new Error(String(buyResp.error));
            bought++;
            // 用响应刷新本地商品状态，避免同一轮重复购买
            if (buyResp?.goodsList) goodsList = buyResp.goodsList;
            else if (goodsList?.[item.goodsId]) goodsList[item.goodsId] = { ...goods, buy_quantity: 1 };
            else if (goodsList?.[String(item.goodsId)]) goodsList[String(item.goodsId)] = { ...goods, buy_quantity: 1 };
            this.success(`清单购买成功：${item.name} ${level}折`);
          } catch (error) {
            this.warn(`清单购买失败：${item.name}（${error.message || error}）`);
          }
        }
        // 响应的 refresh + 1 即已用轮数，达到「用户设定与 VIP 上限取小」就停止刷新
        if (round >= maxRounds || refresh + 1 >= maxRounds) break;
        try {
          const refreshResp = await this.sendCommand('store_refresh', { storeId: 1 },
            { description: `刷新黑市(${round}/${maxRounds})`, silent: true, timeout: this.getTimeout('store_refresh') });
          if (refreshResp?.error) throw new Error(String(refreshResp.error));
          goodsList = refreshResp?.goodsList || goodsList;
          refresh = Number(refreshResp?.refresh ?? refresh + 1) || refresh + 1;
        } catch (error) {
          this.warn(`刷新黑市失败，停止后续购买：${error.message || error}`);
          break;
        }
      }
      this.info(`清单购买结束：共 ${bought} 件，${executedRounds}/${maxRounds} 轮（VIP${vip} 上限 ${vipMaxRounds}）`);
      return bought;
    };

    const buyBronzeFallback = async () => {
      try {
        await this.sendCommand('store_buy', { goodsId: BOX_TYPES.BRONZE.id },
          { description: '青铜宝箱(兜底)', timeout: this.getTimeout('store_buy') });
        this.success('兜底购买成功');
      } catch (bronzeError) {
        if (getErrorCode(bronzeError) === '1100010') {
          this.info('青铜宝箱已购买过');
        } else {
          this.error(`兜底购买失败: ${bronzeError.message}`);
        }
      }
    };

    return [async () => {
      let gameListOk = false;
      let listBought = 0;
      try {
        if (strategy === PURCHASE_STRATEGY.THIS_LIST_FIRST) {
          listBought = await purchaseByThisList();
          if (listBought === 0) gameListOk = await purchaseByGameList();
        } else if (strategy === PURCHASE_STRATEGY.GAME_LIST_ONLY) {
          gameListOk = await purchaseByGameList();
        } else if (strategy === PURCHASE_STRATEGY.THIS_LIST_ONLY) {
          listBought = await purchaseByThisList();
        } else {
          gameListOk = await purchaseByGameList();
          if (!gameListOk) listBought = await purchaseByThisList();
        }

        if (gameListOk || listBought > 0) {
          this.success(`黑市采购完成（游戏内清单${gameListOk ? '成功' : '未成功'}，此清单购买 ${listBought} 件）`);
          return;
        }
        this.warn('两种方式都没买到商品，购买青铜宝箱兜底');
      } catch (error) {
        this.warn(`黑市采购异常，购买青铜宝箱兜底：${error.message || error}`);
      }
      await buyBronzeFallback();
    }];
  }

  /**
   * 梦境任务
   * 与「一键购买梦境商品」保持同一套逻辑：按批量设置的购买清单（dreamPurchaseList，
   * 形如 "商人ID-商品序号"）拉取梦境商店并用 dungeon_buymerchant 逐个购买。
   * 未配置购买清单时才退回原来的「咸王梦境」选英雄指令，避免无清单时空跑。
   */
  buildDreamWorldTask() {
    if (!isDreamWorldDay()) return [];

    const purchaseList = Array.isArray(this.batchSettings?.dreamPurchaseList)
      ? this.batchSettings.dreamPurchaseList
      : [];

    if (purchaseList.length === 0) {
      return [() => this.sendCommandSafe('dungeon_selecthero', 
        { battleTeam: { 0: 107 } }, 
        { description: '咸王梦境', context: 'dreamWorld' })];
    }

    return [async () => {
      // 1. 进入梦境（与原来一致，失败不阻断后续购买）
      try {
        await this.sendCommandSafe('dungeon_selecthero',
          { battleTeam: { 0: 107 } },
          { description: '咸王梦境', context: 'dreamWorld' });
      } catch {
        /* 进入梦境失败不影响商品购买 */
      }

      // 2. 拉取角色数据，取梦境商店与关卡数
      let roleInfo = null;
      try {
        roleInfo = await this.sendCommand('role_getroleinfo', {}, {
          description: '获取梦境商店数据',
          timeout: this.getTimeout('role_getroleinfo'),
        });
      } catch (error) {
        this.info(`梦境商品购买跳过：获取角色数据失败（${error.message || '未知错误'}）`);
        return;
      }

      const merchantData = roleInfo?.role?.dungeon?.merchant;
      const levelId = roleInfo?.role?.levelId || 0;

      if (!merchantData) {
        this.info('梦境商品购买跳过：未获取到梦境商店数据');
        return;
      }
      if (levelId < 4000) {
        this.info('梦境商品购买跳过：关卡数小于4000，无法购买');
        return;
      }

      // 3. 组装购买操作（商人ID升序、位置降序，与一键购买梦境商品一致）
      const operations = [];
      for (const itemKey of purchaseList) {
        const [targetMerchantId, targetItemIndex] = String(itemKey).split('-').map(Number);
        const merchantItems = merchantData[targetMerchantId];
        if (!merchantItems) continue;
        for (let pos = 0; pos < merchantItems.length; pos++) {
          if (merchantItems[pos] === targetItemIndex) {
            operations.push({ merchantId: targetMerchantId, index: targetItemIndex, pos });
          }
        }
      }

      if (operations.length === 0) {
        this.info('梦境商品购买跳过：当前商店没有清单中的商品');
        return;
      }

      operations.sort((a, b) => {
        if (a.merchantId !== b.merchantId) return a.merchantId - b.merchantId;
        return b.pos - a.pos;
      });

      // 4. 逐个购买
      const buyDelay = this._accelerateDelay(this.batchSettings?.moduleDelays?.treasure || 500, 100);
      let successCount = 0;
      let failCount = 0;

      for (const op of operations) {
        try {
          const response = await this.sendCommandSafe('dungeon_buymerchant', {
            id: op.merchantId,
            index: op.index,
            pos: op.pos,
          }, { description: `梦境购买 ${op.merchantId}-${op.index}`, context: 'dreamWorld' });

          if (response && response.reward) {
            successCount++;
            const merchantName = merchantConfig[op.merchantId]?.name || `商人${op.merchantId}`;
            const itemName = merchantConfig[op.merchantId]?.items?.[op.index] || `商品${op.index}`;
            this.info(`梦境购买成功: ${merchantName} - ${itemName}`);
          } else {
            failCount++;
          }
        } catch {
          failCount++;
        }
        await delay(buyDelay);
      }

      this.info(`咸王梦境购买完成：成功${successCount}，失败${failCount}`);
    }];
  }

  /**
   * 深海灯神任务
   * @param {Object} statisticsTime 统计时间
   * @param {boolean} force 为true时跳过周一限制与当日已扫判断（精简补齐使用）
   */
  buildDeepSeaLampTask(statisticsTime, force = false) {
    if (!force && (new Date().getDay() !== 1 || !isToday(statisticsTime['genie:daily:free:5']))) {
      return [];
    }

    return [() => this.sendCommandSafe('genie_sweep', 
      { genieId: 5, sweepCnt: 1 }, { description: '深海灯神' })];
  }

  /**
   * 今日BOSS（每日BOSS）任务 —— 与日常完整流程里的 buildBossTasks 同一套逻辑
   * 按统计里的今日已打次数，补足到 dailyBossTimes 次（差额执行）；
   * bossId 由 getTodayBossId() 按星期取当日BOSS。
   * @param {Object} statistics 角色统计（statistics['boss'] = 今日已打次数）
   * @param {Object} statisticsTime 统计时间（判断今日是否已重置）
   */
  buildTodayBossTask(statistics = {}, statisticsTime = {}) {
    let done = statistics['boss'] ?? 0;
    if (isToday(statisticsTime['boss'])) done = 0;

    const max = this.settings.dailyBossTimes ?? 3;
    const remaining = Math.max(max - done, 0);

    if (remaining <= 0) {
      return [() => this.info(`今日BOSS已完成（${done}/${max}），跳过`)];
    }

    const tasks = [];
    const bossId = getTodayBossId();
    let switched = false;

    tasks.push(async () => {
      switched = await this.switchFormationIfNeeded(this.settings.bossFormation, 'BOSS阵容');
    });

    for (let i = 0; i < remaining; i++) {
      tasks.push(() => this.sendCommandSafe('fight_startboss',
        { bossId }, { description: `今日BOSS ${i + 1}/${remaining}` }));
    }

    tasks.push(async () => {
      if (switched) await this.restoreFormation();
    });

    return tasks;
  }

  /**
   * 俱乐部BOSS（独立方法，用于日常精简补齐）
   * 与「今日BOSS」是两个不同玩法：
   *   - 今日BOSS：fight_startboss + bossId（按星期取当日BOSS）+ statistics['boss'] + settings.dailyBossTimes
   *   - 俱乐部BOSS：fight_startlegionboss（legion = 俱乐部/公会）+ statistics['legion:boss'] + settings.bossTimes
   * 按统计里的今日已打次数补足到 bossTimes 次（差额执行），与完整流程 buildBossTasks 口径一致。
   * @param {Object} statistics 角色统计（statistics['legion:boss'] = 今日已打次数）
   * @param {Object} statisticsTime 统计时间（判断今日是否已重置）
   */
  buildClubBossTask(statistics = {}, statisticsTime = {}) {
    let done = statistics['legion:boss'] ?? 0;
    if (isToday(statisticsTime['legion:boss'])) done = 0;

    const max = this.settings.bossTimes ?? 2;
    const remaining = Math.max(max - done, 0);

    if (remaining <= 0) {
      return [() => this.info(`俱乐部BOSS已完成（${done}/${max}），跳过`)];
    }

    const tasks = [];
    let switched = false;

    tasks.push(async () => {
      switched = await this.switchFormationIfNeeded(this.settings.bossFormation, 'BOSS阵容');
    });

    for (let i = 0; i < remaining; i++) {
      tasks.push(() => this.sendCommandSafe('fight_startlegionboss',
        {}, { description: `俱乐部BOSS ${i + 1}/${remaining}` }));
    }

    tasks.push(async () => {
      if (switched) await this.restoreFormation();
    });

    return tasks;
  }

  /**
   * 任务奖励领取
   */
  buildRewardTasks() {
    const tasks = [];
    // ✅ 从 batchSettings 读取奖励领取延迟（默认 3000ms，单账号加速）
    const claimDelay = this._accelerateDelay(
      this.batchSettings?.rewardClaimDelay ?? 3000, 100
    );

    // 每日任务奖励（使用sendCommandSafe静默处理已领取的）
    for (let i = 1; i <= DAILY_TASK_COUNT; i++) {
      tasks.push(async () => {
        await this.sendCommandSafe('task_claimdailypoint', { taskId: i }, 
          { description: `任务奖励${i}` });
        if (i < DAILY_TASK_COUNT && claimDelay > 0) {
          await delay(claimDelay);
        }
      });
    }

    // 日常奖励（领取类操作使用可配置延迟，防止触发限流）
    tasks.push(async () => {
      await this.sendCommandSafe('task_claimdailyreward', {}, { description: '日常奖励' });
      if (claimDelay > 0) await delay(claimDelay);
    });

    // 周常奖励
    tasks.push(async () => {
      await this.sendCommandSafe('task_claimweekreward', {}, { description: '周常奖励' });
      if (claimDelay > 0) await delay(claimDelay);
    });

    // 通行证奖励
    tasks.push(() => this.sendCommandSafe('activity_recyclewarorderrewardclaim', { actId: 1 }, 
      { description: '通行证奖励' }));

    return tasks;
  }

  /**
   * 一键答题（题库答题，直接执行不判断）
   * 精简补齐口径：不读取 study.maxCorrectNum 判断「本周是否已完成」，直接发起 study_startgame；
   * 答题次数用完 / 活动未开启由服务端错误码兜底跳过。
   */
  buildStudyTask() {
    return [async () => {
      // 题库按需加载（模块级缓存，多账号共用，避免重复解析题库 JSON）
      if (!studyQuestionsPromise) {
        studyQuestionsPromise = (async () => {
          const mod = await import('@/utils/studyQuestionsFromJSON.js');
          await mod.preloadQuestions();
          return mod.getQuestionCount();
        })().catch((err) => {
          studyQuestionsPromise = null; // 失败允许下次重试
          throw err;
        });
      }
      const questionCount = await studyQuestionsPromise;
      this.info(`📚 题库就绪（${questionCount} 题），直接开始答题`);

      // 直接开答：不做「本周是否已完成」预判断
      let startResp = null;
      try {
        startResp = await this.sendCommand('study_startgame', {}, { description: '开始答题' });
      } catch (error) {
        const msg = String(error?.message || error || '');
        if (msg.includes('3100080') || msg.includes('3100030')) {
          this.info('答题未开始（答题次数已用完或活动未开启），跳过');
          return;
        }
        throw error;
      }
      if (startResp && startResp.error) {
        this.info('答题未开始（服务端返回错误），跳过');
        return;
      }

      await delay(2000); // 等待服务端初始化答卷

      // 轮询等待答题完成（最长 120 秒）
      let remain = 120;
      let completed = false;
      let lastAnswered = -1;

      while (remain > 0 && !completed) {
        const status = this.tokenStore.getTokenGameData(this.tokenId)?.studyStatus;
        if (status) {
          const answered = status.answeredCount || 0;
          const maxCorrectNum = status.maxCorrectNum || 0;

          if (answered !== lastAnswered) {
            lastAnswered = answered;
            this.info(`📝 答题进度：${answered}/${status.questionCount || 10}`);
          }

          if (status.status === 'completed' && (answered >= 10 || maxCorrectNum >= 10)) {
            completed = true;
            this.success(`🎉 答题完成（已答 ${answered}/10，正确 ${maxCorrectNum}/10），奖励已领取`);
            break;
          }

          if (status.status === 'failed_need_retry') {
            if (maxCorrectNum >= 10) {
              completed = true;
              this.success(`🎉 答题完成（服务端验证 ${maxCorrectNum}/10）`);
            } else {
              this.warn(`答题未完成（正确 ${maxCorrectNum}/10），需重新执行`);
            }
            break;
          }
        }

        await delay(1000);
        remain--;
      }

      if (!completed) this.warn('答题未完成或超时');
    }];
  }

  // ==================== 主流程 ====================

  /**
   * 获取角色数据
   */
  async fetchRoleData() {
    try {
      const resp = await this.tokenStore.sendGetRoleInfo(this.tokenId);
      this.success('角色信息获取成功');
      
      if (!resp?.role) throw new Error('角色数据不存在');
      
      return resp.role;
    } catch (error) {
      if (isConnectionError(error)) {
        this.warn('获取角色信息失败，尝试刷新Token');
        
        if (!await this.ensureConnection(1)) {
          throw error;
        }
        
        const resp = await this.tokenStore.sendGetRoleInfo(this.tokenId);
        this.success('角色信息获取成功');
        
        if (!resp?.role) throw new Error('角色数据不存在');
        return resp.role;
      }
      
      throw error;
    }
  }

  /**
   * 获取当前挂机状态
   * @param {Object} options 配置选项
   * @param {boolean} options.checkAddTime 是否检查是否需要加钟（默认false）
   * @param {number} options.thresholdSeconds 加钟阈值（秒），默认3600秒（1小时）
   * @param {number} options.maxHangUpTime 最大挂机时间（秒），默认36000秒（10小时）
   * @param {Object} options.roleData 已获取的角色数据（可选，避免重复fetch）
   * @returns {Object} 挂机状态信息
   */
  async getHangUpStatus(options = {}) {
    const { checkAddTime = false, thresholdSeconds = 3600, maxHangUpTime = 36000, roleData: existingRoleData = null } = options;
    
    try {
      // ✅ 优先使用已传入的roleData，避免重复请求
      const roleData = existingRoleData || await this.fetchRoleData();
      const hangUpData = roleData?.hangUp;
      
      if (!hangUpData) {
        return {
          hasData: false,
          message: '无挂机数据',
          needAddTime: false,
          addTimeMessage: '',
        };
      }
      
      const now = Date.now() / 1000;
      const lastTime = hangUpData.lastTime || 0;
      const hangUpTime = hangUpData.hangUpTime || 0;
      const elapsed = now - lastTime;
      
      // 计算状态
      const isActive = elapsed <= hangUpTime;
      const remainingTime = isActive ? Math.floor(hangUpTime - elapsed) : 0;
      const elapsedTime = isActive ? Math.floor(elapsed) : Math.floor(hangUpTime);
      
      // 计算进度百分比
      const progress = hangUpTime > 0 ? Math.min(100, Math.floor((elapsedTime / hangUpTime) * 100)) : 0;
      
      // ✅ 智能判断是否需要加钟
      let needAddTime = false;
      let addTimeMessage = '';
      
      if (checkAddTime) {
        // 场景 1: 挂机已完成，必须加钟
        if (!isActive) {
          needAddTime = true;
          addTimeMessage = '挂机已完成，立即加钟';
        } 
        // 场景 2: 剩余时间不足 2 小时，建议加钟
        else if (remainingTime < 7200) {
          needAddTime = true;
          addTimeMessage = `剩余时间不足2小时(${this.formatTime(remainingTime)})，建议加钟`;
        } 
        // 场景 3: 总挂机时间 < 10 小时且剩余时间 < 4 小时，可以加钟
        else if (hangUpTime < maxHangUpTime && remainingTime < 14400) {
          needAddTime = true;
          addTimeMessage = `挂机时间${this.formatTime(hangUpTime)}，剩余${this.formatTime(remainingTime)}，可以加钟`;
        } 
        // 场景 4: 挂机时间已达 10 小时或剩余时间充足，无需加钟
        else {
          needAddTime = false;
          addTimeMessage = hangUpTime >= maxHangUpTime
            ? `总挂机时间已达${this.formatTime(maxHangUpTime)}，剩余${this.formatTime(remainingTime)}，无需加钟`
            : `挂机时间${this.formatTime(hangUpTime)}，剩余${this.formatTime(remainingTime)}，充足，无需加钟`;
        }
      }
      
      const status = {
        hasData: true,
        isActive,  // 是否正在挂机
        lastTime,  // 最后开始挂机的时间戳
        hangUpTime,  // 总挂机时长（秒）
        elapsedTime,  // 已挂机时间（秒）
        remainingTime,  // 剩余挂机时间（秒）
        progress,  // 进度百分比 (0-100)
        needAddTime,  // ✅ 是否需要加钟
        addTimeMessage,  // ✅ 加钟提示信息
        message: isActive 
          ? `挂机中：${this.formatTime(elapsedTime)}/${this.formatTime(hangUpTime)}` 
          : `挂机已完成`,
      };
      
      // 输出日志
      if (checkAddTime) {
        this.info(`挂机状态: ${status.message} | ${addTimeMessage}`);
      } else {
        this.info(`挂机状态: ${status.message}`);
      }
      
      return status;
    } catch (error) {
      this.error(`获取挂机状态失败: ${error.message}`);
      return {
        hasData: false,
        message: `获取失败: ${error.message}`,
        needAddTime: false,
        addTimeMessage: '',
      };
    }
  }

  /**
   * 格式化时间（秒转为可读格式）
   */
  formatTime(seconds) {
    if (!seconds || seconds <= 0) return '0秒';
    
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    
    const parts = [];
    if (hours > 0) parts.push(`${hours}小时`);
    if (minutes > 0) parts.push(`${minutes}分钟`);
    if (secs > 0 || parts.length === 0) parts.push(`${secs}秒`);
    
    return parts.join('');
  }

  /**
   * 检查活跃度
   * @returns {Object} { shouldSkip: boolean, activityPoints: number, isFullActivity: boolean }
   */
  checkActivity(roleData) {
    const activity = roleData.dailyTask?.dailyPoint ?? 0;
    const max = 110;  // 总活跃度改为110
    const skipThreshold = 105;  // 达到105就跳过任务
    
    this.info(`活跃度: ${activity}/${max}`);
    
    if (activity >= skipThreshold) {
      this.success(`活跃度已达标 (${activity}/${max} >= ${skipThreshold})，无需执行任务`);
      if (this.callbacks?.onProgress) this.callbacks.onProgress(100);
      return { shouldSkip: true, activityPoints: activity, isFullActivity: false };
    }
    
    // ✅ 活跃度 >= 90 时，标记为满活跃度状态（精简模式，只执行特定任务）
    if (activity >= 90) {
      this.info(`活跃度已达${activity}，将只执行：竞技场战斗、深海灯神扫荡、免费钓鱼、免费扫荡卷、免费点金、任务奖励领取`);
      return { shouldSkip: false, activityPoints: activity, isFullActivity: true };
    }
    
    return { shouldSkip: false, activityPoints: activity, isFullActivity: false };
  }

  /**
   * 执行主流程
   */
  async run(tokenId, callbacks = {}, customSettings = null) {
    this.tokenId = tokenId;
    this.callbacks = callbacks;
    this.settings = customSettings || this.loadSettings(tokenId) || { ...DEFAULT_SETTINGS };

    // 检查连接
    this.info('检查连接状态...');
    if (!await this.ensureConnection()) {
      this.error('连接失败，无法执行任务');
      throw new Error('连接异常');
    }

    // 获取角色数据
    this.info('获取角色信息...');
    const roleData = await this.fetchRoleData();

    // 检查活跃度
    const activityResult = this.checkActivity(roleData);
    if (activityResult.shouldSkip) {
      this.callbacks?.onProgress?.(100);
      return;
    }

    this.info('开始执行每日任务');

    // 保存当前阵容
    this.originalFormation = await this.getCurrentFormation();
    if (this.originalFormation) {
      this.info(`当前阵容: ${this.originalFormation}`);
    }

    // 提取任务状态
    const completedTasks = roleData.dailyTask?.complete ?? {};
    const statistics = roleData.statistics ?? {};
    const statisticsTime = roleData.statisticsTime ?? {};

    // ✅ 根据活跃度决定执行哪些任务
    let allTasks = []; // 每项格式: { fn, module }
    
    // 获取模块延迟的辅助函数（支持单账号加速）
    const getModuleDelay = (moduleName) => {
      let delayMs;
      // 优先使用 delayGroups（新统一延迟系统）
      if (this.batchSettings?.delayGroups) {
        const group = MODULE_DELAY_GROUP_MAP[moduleName] || 'normal';
        delayMs = this.batchSettings.delayGroups[group] ?? DELAY_GROUPS[group];
      } else {
        const md = this.batchSettings?.moduleDelays;
        delayMs = md ? (md[moduleName] || md.default || this.delaySettings.taskDelay) : this.delaySettings.taskDelay;
      }
      // 单账号加速
      if (this.batchSettings?.singleAccountMode) {
        const multiplier = typeof this.batchSettings.singleAccountMultiplier === 'number'
          ? this.batchSettings.singleAccountMultiplier : 0.2;
        delayMs = Math.max(50, Math.round(delayMs * multiplier));
      }
      return delayMs;
    };

    if (activityResult.isFullActivity) {
      // 活跃度 >= 90 且 < 105：精简模式，只执行有限的几类任务
      this.info('🎯 活跃度>=90，执行精简任务模式');
      
      const limitedTaskBuilders = [
        { build: () => this.buildArenaTask(), module: 'arena' },
        { build: () => this.buildDeepSeaLampTask(statisticsTime), module: 'treasure' },
        { build: () => this.buildFreeFishTasks(statisticsTime), module: 'activity' },
        { build: () => this.buildFreeSweepTickets(), module: 'activity' },
        { build: () => this.buildGoldTask(statisticsTime), module: 'daily' },
        { build: () => this.buildRewardTasks(), module: 'daily' },
      ];
      
      allTasks = limitedTaskBuilders.flatMap(({ build, module }) => 
        build().map(fn => ({ fn, module }))
      );
      this.info(`精简模式：共 ${allTasks.length} 个任务待执行`);
    } else {
      // 活跃度小于90时，执行完整任务列表
      const taskBuilders = [
        { build: () => this.buildBasicTasks(completedTasks, statistics, statisticsTime, roleData), module: 'daily' },
        { build: () => this.buildSaltBottleTasks(completedTasks), module: 'daily' },
        { build: () => this.buildArenaTask(), module: 'arena' },
        { build: () => this.buildBossTasks(statistics, statisticsTime), module: 'treasure' },
        { build: () => this.buildFixedRewardTasks(), module: 'club' },
        { build: () => this.buildActivityTasks(statistics, statisticsTime), module: 'activity' },
        { build: () => this.buildBlackMarketTask(roleData), module: 'store' },
        { build: () => this.buildDreamWorldTask(), module: 'treasure' },
        { build: () => this.buildDeepSeaLampTask(statisticsTime), module: 'treasure' },
        { build: () => this.originalFormation ? [() => this.restoreFormation()] : [], module: 'daily' },
        { build: () => this.buildRewardTasks(), module: 'daily' },
      ];
      
      allTasks = taskBuilders.flatMap(({ build, module }) => 
        build().map(fn => ({ fn, module }))
      );
      this.info(`完整模式：共 ${allTasks.length} 个任务待执行`);
    }

    // 执行任务
    const total = allTasks.length;
    this.has400340Error = false; // ✅ 重置可重试错误标记（400340/200750/11800010）
    let completedCount = 0;

    // ✅ 将任务按模块分组（arena、treasure 等），实现模块级限流隔离
    const groupedTasks = [];
    for (let i = 0; i < allTasks.length; i++) {
      const task = allTasks[i];
      const lastGroup = groupedTasks[groupedTasks.length - 1];
      
      // ✅ 如果上一个组存在且当前任务的 module 与上一组相同，加入同一组
      if (lastGroup && task.module === lastGroup.module) {
        lastGroup.tasks.push(task);
      } else {
        groupedTasks.push({ module: task.module, tasks: [task] });
      }
    }

    // ✅ 逐模块执行任务（非模块间中断），支持模块级限流隔离（如竞技场 200750 不影响其他模块）
    let interruptedModule = null; // ✅ 记录被限流中断的模块名
    
    for (const group of groupedTasks) {
      const { module, tasks } = group;
      
      // ✅ 如果是竞技场模块，检查是否已被之前的限流中断
      if (module === 'arena' && interruptedModule !== 'arena') {
        this.info(`📊 开始执行竞技场模块...`);
      }
      
      try {
        for (let i = 0; i < tasks.length; i++) {
          const { fn } = tasks[i];
          await fn();
          completedCount++;
          this.callbacks?.onProgress?.(Math.floor(((completedCount / total) * 100)));
        }
        
        // ✅ 模块切换时的延迟控制（只在不同模块间切换时应用 getModuleDelay）
        const nextGroup = groupedTasks.find((g, idx) => idx > groupedTasks.indexOf(group) && g.module !== module);
        if (nextGroup) {
          const delayMs = getModuleDelay(module);
          if (delayMs > 0) await delay(delayMs);
        }
        
        this.info(`${this.capitalizeFirst(module)} 模块任务完成`);
      } catch (error) {
        // ✅ 检测模块级别的可重试错误码（400340/200750/11800010）
        const errMsg = error?.message || '';
        if (errMsg.includes('400340') || errMsg.includes('200750') || errMsg.includes('11800010')) {
          this.has400340Error = true;
          const code = errMsg.includes('400340') ? '400340' : errMsg.includes('200750') ? '200750' : '11800010';
          
          // ✅ 仅当前模块被中断，其他模块继续执行
          if (interruptedModule === null) {
            interruptedModule = module;
          }
          
          this.warn(`${this.capitalizeFirst(module)} 模块遇到${code}服务器限流，停止该模块后续任务，其他模块继续执行，该模块交由外层重试机制处理`);
          break; // ✅ 仅退出当前模块的任务循环，继续下一模块
        }
        throw error; // ✅ 非可重试错误直接抛出
      }
    }

    if (!this.has400340Error) {
      this.callbacks?.onProgress?.(100);
      this.success(`任务执行完成 (${completedCount}/${total})`);
    }
    
    return { has400340Error: this.has400340Error, completedCount, totalCount: total };
  }

  /**
   * 执行日常精简补齐（不做任何活跃度判断，按勾选的精简任务项直接执行）
   * @param {string} tokenId Token ID
   * @param {Object} callbacks 回调 { onLog, onProgress }
   * @param {string[]} selectedKeys 勾选的任务项 key（见 SIMPLIFIED_TASK_ITEMS），为空时执行全部
   * @param {Object} customSettings 自定义设置
   */
  async runSimplifiedTasks(tokenId, callbacks = {}, selectedKeys = null, customSettings = null) {
    this.tokenId = tokenId;
    this.callbacks = callbacks;
    this.settings = customSettings || this.loadSettings(tokenId) || { ...DEFAULT_SETTINGS };

    // 检查连接
    this.info('检查连接状态...');
    if (!await this.ensureConnection()) {
      this.error('连接失败，无法执行任务');
      throw new Error('连接异常');
    }

    // 获取角色数据（仅用于 statisticsTime，不做活跃度判断）
    this.info('获取角色信息...');
    const roleData = await this.fetchRoleData();
    const statisticsTime = roleData.statisticsTime ?? {};
    const statistics = roleData.statistics ?? {};

    // 精简补齐任务构建器映射（与活跃度>=90精简模式一致）
    const builderMap = {
      deepSeaLamp: { build: () => this.buildDeepSeaLampTask(statisticsTime, true), module: 'treasure' },
      freeFish: { build: () => this.buildFreeFishTasks(statisticsTime), module: 'activity' },
      freeSweep: { build: () => this.buildFreeSweepTickets(), module: 'activity' },
      gold: { build: () => this.buildGoldTask(statisticsTime), module: 'daily' },
      dailySignin: { build: () => this.buildDailySigninTask(), module: 'daily' },
      reward: { build: () => this.buildRewardTasks(), module: 'daily' },
      paidRecruit: { build: () => this.buildPaidRecruitTask(), module: 'daily' },
      todayBoss: { build: () => this.buildTodayBossTask(statistics, statisticsTime), module: 'treasure' },
      clubBoss: { build: () => this.buildClubBossTask(statistics, statisticsTime), module: 'club' },
      study: { build: () => this.buildStudyTask(), module: 'daily' },
      arena: { build: () => this.buildArenaTask(true, 3), module: 'arena' },
      woodBox: { build: () => this.buildWoodBoxTask(), module: 'activity' },
    };

    const keys = (Array.isArray(selectedKeys) && selectedKeys.length > 0)
      ? selectedKeys.filter(key => builderMap[key])
      : Object.keys(builderMap);

    const keyLabels = keys.map(key => SIMPLIFIED_TASK_ITEMS.find(item => item.key === key)?.label || key);
    this.info(`🎯 日常精简补齐（不判断活跃度），执行：${keyLabels.join('、')}`);

    // 获取模块延迟的辅助函数（与 run() 保持一致，支持单账号加速）
    const getModuleDelay = (moduleName) => {
      let delayMs;
      if (this.batchSettings?.delayGroups) {
        const group = MODULE_DELAY_GROUP_MAP[moduleName] || 'normal';
        delayMs = this.batchSettings.delayGroups[group] ?? DELAY_GROUPS[group];
      } else {
        const md = this.batchSettings?.moduleDelays;
        delayMs = md ? (md[moduleName] || md.default || this.delaySettings.taskDelay) : this.delaySettings.taskDelay;
      }
      if (this.batchSettings?.singleAccountMode) {
        const multiplier = typeof this.batchSettings.singleAccountMultiplier === 'number'
          ? this.batchSettings.singleAccountMultiplier : 0.2;
        delayMs = Math.max(50, Math.round(delayMs * multiplier));
      }
      return delayMs;
    };

    const allTasks = keys.flatMap(key => {
      const { build, module } = builderMap[key];
      return build().map(fn => ({ fn, module }));
    });
    this.info(`精简补齐：共 ${allTasks.length} 个任务待执行`);
    
    // ✅ 将任务按模块分组（支持模块级限流隔离）
    const groupedTasks = [];
    for (let i = 0; i < allTasks.length; i++) {
      const task = allTasks[i];
      const lastGroup = groupedTasks[groupedTasks.length - 1];
          
      // ✅ 如果上一个组存在且当前任务的 module 与上一组相同，加入同一组
      if (lastGroup && task.module === lastGroup.module) {
        lastGroup.tasks.push(task);
      } else {
        groupedTasks.push({ module: task.module, tasks: [task] });
      }
    }
    
    // ✅ 逐模块执行任务（支持模块级限流隔离）
    let interruptedModule = null; // ✅ 记录被限流中断的模块名
    const total = allTasks.length;
    this.has400340Error = false;
    let completedCount = 0;
    
    for (const group of groupedTasks) {
      const { module, tasks } = group;
          
      try {
        for (let i = 0; i < tasks.length; i++) {
          const { fn } = tasks[i];
          await fn();
          completedCount++;
          this.callbacks?.onProgress?.(Math.floor(((completedCount / total) * 100)));
        }
            
        // ✅ 模块切换时的延迟控制
        const nextGroup = groupedTasks.find((g, idx) => idx > groupedTasks.indexOf(group) && g.module !== module);
        if (nextGroup) {
          const delayMs = getModuleDelay(module);
          if (delayMs > 0) await delay(delayMs);
        }
            
        this.info(`${this.capitalizeFirst(module)} 模块任务完成`);
      } catch (error) {
        // ✅ 检测模块级别的可重试错误码（400340/200750/11800010）
        const errMsg = error?.message || '';
        if (errMsg.includes('400340') || errMsg.includes('200750') || errMsg.includes('11800010')) {
          this.has400340Error = true;
          const code = errMsg.includes('400340') ? '400340' : errMsg.includes('200750') ? '200750' : '11800010';
              
          // ✅ 仅当前模块被中断，其他模块继续执行
          if (interruptedModule === null) {
            interruptedModule = module;
          }
              
          this.warn(`${this.capitalizeFirst(module)} 模块遇到${code}服务器限流，停止该模块后续任务，其他模块继续执行`);
          break; // ✅ 仅退出当前模块的任务循环，继续下一模块
        }
        throw error; // ✅ 非可重试错误直接抛出
      }
    }
    
    if (!this.has400340Error) {
      this.callbacks?.onProgress?.(100);
      this.success(`日常精简补齐完成 (${completedCount}/${total})`);
    }

    return { has400340Error: this.has400340Error, completedCount, totalCount: total };
  }
}