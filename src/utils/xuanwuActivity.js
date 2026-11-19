/**
 * 玄武活动（战令）奖励一键领取
 *
 * 全部命令与参数均来自抓包：
 *   1. activity_commonbuygoods     { goodsId }            领取免费抽奖（goodsId = 活动ID + "1"）
 *   2. activity_claimsignreward    { activityId, patchDay: 0 }  领取7天奖励（每天只领当日那份）
 *   3. activity_lottery            { actId, times: 1 }    凤仪赐福抽奖（每次执行只抽一次）
 *   4. activity_warordertaskclaim  { actId, missionId }   领取每日任务（每天可重复领）
 *   5. activity_warordertaskclaim  { actId, missionId }   领取本期任务（每项只能领一次）
 *   6. activity_warorderrewardclaim{ actId }              领取凤仪通行证（放最后等奖励入账）
 *   7. activity_claimlotterycumulative { id }             领取累抽奖励（累计抽奖次数达标奖励，逐档领取）
 *      ★ 已领档位本地缓存跳过 + 连续 2 档「次数未达标」提前停止，避免每次执行把 33 个档位全请求一遍
 *   8. activity_lottery            { actId, times: 1 }    多次赐福抽奖（默认不勾选，重复抽取直到报错停止）
 *
 * ★ 常见「看起来像失败」的正常回包（按 info 处理，不刷警告）：
 *   3500020 = 通行证没有可领取的奖励；11700040 = 累抽次数未达标；200120 = 该档已领取过
 *
 * ★ 活动ID**动态获取**（与一键换皮闯关同思路，不写死）：
 *   先 activity_get 拿 commonActivityInfo 的 key 列表，反推活动前缀（6 位），再按槽位生成各功能 actId：
 *     槽位1 = 通行证、槽位2 = 每日任务 / 赐福抽奖、槽位3 = 本期任务、
 *     槽位4 = 免费抽奖（goodsId = 该活动ID 拼 "1"）、槽位5 = 7天奖励。
 *   missionId = 活动actId 拼 2 位任务序号（每日任务 01 起、本期任务 41 起，沿用旧活动序号规则）。
 *   推导失败（activity_get 超时 / 无 key）时：
 *     ① 优先复用「上次成功推导并缓存的前缀」（localStorage，7 天有效）；
 *     ② 连缓存都没有则本轮直接跳过，绝不回退写死的旧前缀——用过期活动 ID 请求
 *        服务端只会一路返回 200020（出了点小问题），既刷屏又领不到任何奖励。
 *
 * 单账号与批量任务共用本模块，避免两处各写一份导致命令参数漂移。
 */

/** 玄武活动槽位（actId = 6 位前缀 + 槽位数字） */
export const XUANWU_ACT_SLOTS = {
  pass: 1,    // 通行证
  daily: 2,   // 每日任务 / 赐福抽奖
  phase: 3,   // 本期任务
  free: 4,    // 免费抽奖
  sign: 5,    // 7天奖励
};

/** 按前缀生成玄武各功能活动ID */
export const buildXuanwuActIds = (prefix) => {
  const p = Number(prefix);
  if (!Number.isFinite(p) || String(p).length !== 6) return null;
  const mk = (slot) => Number(`${p}${XUANWU_ACT_SLOTS[slot]}`);
  const free = mk('free');
  // ★ 抓包（2026-11-13）确认：activity_warordertaskclaim 的 actId 恒为通行证 actId（2611131），
  //   missionId = 2611131 拼 2 位序号（每日任务 01~06、本期任务 41~73）。
  //   commonActivityInfo 里的 daily/phase 只是活动数据 key，领取任务的 actId 仍用 pass。
  return {
    prefix: p,
    pass: mk('pass'),
    daily: mk('pass'),
    lottery: mk('pass'),
    phase: mk('pass'),
    sign: mk('sign'),
    free,
    freeGoodsId: Number(`${free}1`),
  };
};

/**
 * 从 activity_get 的 commonActivityInfo key 列表反推玄武活动前缀（6 位 yymmdd）。
 * key 形如 2609191~2609195（前缀 260919 + 槽位 1~5）；取所有 key 的公共 6 位前缀。
 * @param {Object|null} activityRes activity_get 响应
 * @returns {number|null}
 */
export const deriveXuanwuPrefix = (activityRes) => {
  const info = activityRes?.activity || activityRes || {};
  const keys = Object.keys(info.commonActivityInfo || {})
    .filter((k) => /^\d{7,9}$/.test(k))
    .map((k) => String(k));
  if (keys.length === 0) return null;
  // 玄武活动 key = 6 位前缀 + 1 位槽位（1~5），直接取首个 key 的前 6 位
  for (const k of keys) {
    const prefix = k.slice(0, 6);
    if (/^\d{6}$/.test(prefix)) return Number(prefix);
  }
  return null;
};

/** 累抽奖励档位ID（累计抽奖次数达标奖励，档位为 id 68~100，2026-11-13 抓包确认） */
export const XUANWU_CUMULATIVE_LOTTERY_IDS = Array.from({ length: 33 }, (_, i) => 68 + i); // 68, 69, ..., 100

/** 玄武商店（兑换商店）活动ID（2026-11-13 抓包：activity_exchange 的 activityId = 2611133） */
export const XUANWU_SHOP_ACT_ID = 2611133;

/** 玄武宝库活动ID（旧活动保留，当前兑换商店不再使用彩玉商品） */
export const XUANWU_TREASURE_ACT_ID = 2609196;

/** 兑换商店购买所需消耗的「赤羽」道具ID（背包 items 里的 5297，各商品按数量消耗赤羽） */
export const XUANWU_COST_ITEM_ID = 5297;

/** 凤仪密藏活动ID（2026-11-18 抓包：activity_exchange 的 activityId = 2611136，与兑换商店是两套活动） */
export const XUANWU_HIDDEN_ACT_ID = 2611136;

/** 凤仪密藏购买所需消耗的道具ID（背包 items 里的 5296，每件 1 个，与赤羽互不相通） */
export const XUANWU_HIDDEN_COST_ITEM_ID = 5296;

/** 消耗道具显示名（日志 / 界面共用）：5297=赤羽（兑换商店）、5296=密藏道具（凤仪密藏） */
export const XUANWU_COST_ITEM_LABELS = { 5297: "赤羽", 5296: "密藏道具" };

const costItemLabel = (itemId) => XUANWU_COST_ITEM_LABELS[Number(itemId)] || `道具${itemId}`;

/**
 * 玄武商店（兑换商店）可购买商品（2026-11-13 抓包，命令统一走 activity_exchange，activityId = 2611133）：
 *   共 10 层，goodsId = 2611133 拼 2 位序号（01~30 连续递增），各层消耗「赤羽」(itemId 5297) 购买：
 *     第一层（01~03）：白玉×5000(限购10) / 饼干×5000(限购10) / 复活丹×1(限购1)
 *     第二层（04~06，消耗满50赤羽解锁）：彩玉×8(限购10) / 蓝玉×100(限购8) / 红玉×1(限购8)
 *     第三层（07~09，消耗满100解锁）：白玉×5000(限购10) / 蓝玉×100(限购10) / 红玉×1(限购10)
 *     第四层（10~12，消耗满150解锁）：复活丹(限购4) / 蓝玉×100(限购24) / 红玉×1(限购24)
 *     第五层（13~15，消耗满250解锁）：四圣宝珠×1(限购1) / 蓝玉×100(限购60) / 基因溶剂×1000(限购25)
 *     第六层（16~18，消耗满500解锁）：奇珍鱼灵×1(限购1) / 红玉×1(限购60) / 基因本源液×1(限购25)
 *     第七层（19~21，消耗满750解锁）：幻彩灵果×100(限购50) / 基因溶剂×1000(限购25) / 基因溶剂×1000(限购50)
 *     第八层（22~24，消耗满1250解锁）：蓝玉×100(限购60) / 基因本源液×1(限购25) / 基因本源液×1(限购50)
 *     第九层（25~27，消耗满2000解锁）：红玉×1(限购60) / 基因溶剂×1000(限购80) / 基因本源液×1(限购80)
 *     第十层（28~30，消耗满3500解锁）：金蛋碎片×1(限购10) / 基因溶剂×1000(限购120) / 基因本源液×1(限购120)
 * maxCount = 限购次数；defaultCount = 弹窗/定时任务里的默认购买次数
 * costItemId = 该商品消耗背包里哪个道具（统一为「赤羽」5297），未配置则不校验背包
 * priority = 购买优先级（数字越小越先买）；未配置的商品保持原有顺序排在已配置商品之后
 */
export const XUANWU_SHOP_GOODS = [
  // 第一层
  { goodsId: 261113301, activityId: XUANWU_SHOP_ACT_ID, name: "白玉×5000", layer: 1, layerName: "第一层", maxCount: 10, defaultCount: 10, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 5 },
  { goodsId: 261113302, activityId: XUANWU_SHOP_ACT_ID, name: "饼干×5000", layer: 1, layerName: "第一层", maxCount: 10, defaultCount: 10, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 5 },
  { goodsId: 261113303, activityId: XUANWU_SHOP_ACT_ID, name: "复活丹×1", layer: 1, layerName: "第一层", maxCount: 1, defaultCount: 1, defaultSelected: true, costItemId: XUANWU_COST_ITEM_ID, costCount: 3, priority: 0 },
  // 第二层
  { goodsId: 261113304, activityId: XUANWU_SHOP_ACT_ID, name: "彩玉×8", layer: 2, layerName: "第二层", maxCount: 10, defaultCount: 10, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 5 },
  { goodsId: 261113305, activityId: XUANWU_SHOP_ACT_ID, name: "蓝玉×100", layer: 2, layerName: "第二层", maxCount: 8, defaultCount: 8, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 5 },
  { goodsId: 261113306, activityId: XUANWU_SHOP_ACT_ID, name: "红玉×1", layer: 2, layerName: "第二层", maxCount: 8, defaultCount: 8, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 5 },
  // 第三层
  { goodsId: 261113307, activityId: XUANWU_SHOP_ACT_ID, name: "白玉×5000", layer: 3, layerName: "第三层", maxCount: 10, defaultCount: 10, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 5 },
  { goodsId: 261113308, activityId: XUANWU_SHOP_ACT_ID, name: "蓝玉×100", layer: 3, layerName: "第三层", maxCount: 10, defaultCount: 10, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 6 },
  { goodsId: 261113309, activityId: XUANWU_SHOP_ACT_ID, name: "红玉×1", layer: 3, layerName: "第三层", maxCount: 10, defaultCount: 10, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 6 },
  // 第四层
  { goodsId: 261113310, activityId: XUANWU_SHOP_ACT_ID, name: "复活丹×1", layer: 4, layerName: "第四层", maxCount: 4, defaultCount: 4, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 3 },
  { goodsId: 261113311, activityId: XUANWU_SHOP_ACT_ID, name: "蓝玉×100", layer: 4, layerName: "第四层", maxCount: 24, defaultCount: 24, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 7 },
  { goodsId: 261113312, activityId: XUANWU_SHOP_ACT_ID, name: "红玉×1", layer: 4, layerName: "第四层", maxCount: 24, defaultCount: 24, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 7 },
  // 第五层
  { goodsId: 261113313, activityId: XUANWU_SHOP_ACT_ID, name: "四圣宝珠×1", layer: 5, layerName: "第五层", maxCount: 1, defaultCount: 1, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 200 },
  { goodsId: 261113314, activityId: XUANWU_SHOP_ACT_ID, name: "蓝玉×100", layer: 5, layerName: "第五层", maxCount: 60, defaultCount: 60, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 8 },
  { goodsId: 261113315, activityId: XUANWU_SHOP_ACT_ID, name: "基因溶剂×1000", layer: 5, layerName: "第五层", maxCount: 25, defaultCount: 25, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 8 },
  // 第六层
  { goodsId: 261113316, activityId: XUANWU_SHOP_ACT_ID, name: "奇珍鱼灵×1", layer: 6, layerName: "第六层", maxCount: 1, defaultCount: 1, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 360 },
  { goodsId: 261113317, activityId: XUANWU_SHOP_ACT_ID, name: "红玉×1", layer: 6, layerName: "第六层", maxCount: 60, defaultCount: 60, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 8 },
  { goodsId: 261113318, activityId: XUANWU_SHOP_ACT_ID, name: "基因本源液×1", layer: 6, layerName: "第六层", maxCount: 25, defaultCount: 25, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 8 },
  // 第七层
  { goodsId: 261113319, activityId: XUANWU_SHOP_ACT_ID, name: "幻彩灵果×100", layer: 7, layerName: "第七层", maxCount: 50, defaultCount: 50, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 5 },
  { goodsId: 261113320, activityId: XUANWU_SHOP_ACT_ID, name: "基因溶剂×1000", layer: 7, layerName: "第七层", maxCount: 25, defaultCount: 25, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 8 },
  { goodsId: 261113321, activityId: XUANWU_SHOP_ACT_ID, name: "基因溶剂×1000", layer: 7, layerName: "第七层", maxCount: 50, defaultCount: 50, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 9 },
  // 第八层
  { goodsId: 261113322, activityId: XUANWU_SHOP_ACT_ID, name: "蓝玉×100", layer: 8, layerName: "第八层", maxCount: 60, defaultCount: 60, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 8 },
  { goodsId: 261113323, activityId: XUANWU_SHOP_ACT_ID, name: "基因本源液×1", layer: 8, layerName: "第八层", maxCount: 25, defaultCount: 25, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 8 },
  { goodsId: 261113324, activityId: XUANWU_SHOP_ACT_ID, name: "基因本源液×1", layer: 8, layerName: "第八层", maxCount: 50, defaultCount: 50, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 9 },
  // 第九层
  { goodsId: 261113325, activityId: XUANWU_SHOP_ACT_ID, name: "红玉×1", layer: 9, layerName: "第九层", maxCount: 60, defaultCount: 60, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 8 },
  { goodsId: 261113326, activityId: XUANWU_SHOP_ACT_ID, name: "基因溶剂×1000", layer: 9, layerName: "第九层", maxCount: 80, defaultCount: 80, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 10 },
  { goodsId: 261113327, activityId: XUANWU_SHOP_ACT_ID, name: "基因本源液×1", layer: 9, layerName: "第九层", maxCount: 80, defaultCount: 80, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 10 },
  // 第十层
  { goodsId: 261113328, activityId: XUANWU_SHOP_ACT_ID, name: "金蛋碎片×1", layer: 10, layerName: "第十层", maxCount: 10, defaultCount: 10, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 50 },
  { goodsId: 261113329, activityId: XUANWU_SHOP_ACT_ID, name: "基因溶剂×1000", layer: 10, layerName: "第十层", maxCount: 120, defaultCount: 120, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 10 },
  { goodsId: 261113330, activityId: XUANWU_SHOP_ACT_ID, name: "基因本源液×1", layer: 10, layerName: "第十层", maxCount: 120, defaultCount: 120, defaultSelected: false, costItemId: XUANWU_COST_ITEM_ID, costCount: 10 },

  // ===== 凤仪密藏（另一活动，2026-11-18 抓包：activityId 2611136，消耗道具 5296，每件 1 个）=====
  //   商品 ID 规则与兑换商店一致：activityId(2611136) 拼 2 位序号
  //   609 = 白玉×2500（限购 10，默认购买）；606 = 彩玉×10（限购 50，默认不勾）
  { goodsId: 261113609, activityId: XUANWU_HIDDEN_ACT_ID, name: "白玉×2500", layer: 11, layerName: "凤仪密藏", maxCount: 10, defaultCount: 10, defaultSelected: true, costItemId: XUANWU_HIDDEN_COST_ITEM_ID, costCount: 1 },
  { goodsId: 261113606, activityId: XUANWU_HIDDEN_ACT_ID, name: "彩玉×10", layer: 11, layerName: "凤仪密藏", maxCount: 50, defaultCount: 50, defaultSelected: false, costItemId: XUANWU_HIDDEN_COST_ITEM_ID, costCount: 1 },
];

/**
 * 凤仪7天奖励的奖励说明（抓包注释，仅供展示参考）
 * 注意：领取命令的 patchDay 固定为 0（服务器按当前签到天数发放当日那份），
 *       不再按 0~6 逐天循环，因此该表当前只作说明用，不参与逐天请求。
 */
export const XUANWU_SIGN_DAYS = [
  { patchDay: 0, name: "第1天", reward: "30个招募令" },
  { patchDay: 1, name: "第2天", reward: "10个玄武灵契" },
  { patchDay: 2, name: "第3天", reward: "30个招募令" },
  { patchDay: 3, name: "第4天", reward: "15个玄武灵契" },
  { patchDay: 4, name: "第5天", reward: "40个招募令" },
  { patchDay: 5, name: "第6天", reward: "15个玄武灵契" },
  { patchDay: 6, name: "第7天", reward: "50个招募令+20个玄武灵契+3个岩壳蛋" },
];

/** 每日任务（每天可重复领；missionId = 通行证 actId 拼 2 位序号） */
export const XUANWU_DAILY_MISSIONS = [
  { seq: "01", name: "登录游戏" },
  { seq: "02", name: "进行竞技场战斗" },
  { seq: "03", name: "进行1次抽奖" },
  { seq: "04", name: "进行5次抽奖" },
  { seq: "05", name: "进行10次抽奖" },
];

/** 本期任务（每项只能领一次；序号拼到本期任务 actId 后生成 missionId） */
export const XUANWU_PHASE_MISSIONS = [
  { seq: "42", name: "抽奖10次" },
  { seq: "43", name: "抽奖20次" },
  { seq: "44", name: "抽奖30次" },
  { seq: "45", name: "抽奖40次" },
  { seq: "46", name: "抽奖50次" },
  { seq: "47", name: "抽奖60次" },
  { seq: "48", name: "抽奖70次" },
  { seq: "49", name: "抽奖80次" },
  { seq: "50", name: "抽奖90次" },
  { seq: "51", name: "抽奖100次" },
  { seq: "52", name: "抽奖110次" },
  { seq: "53", name: "抽奖120次" },
  { seq: "54", name: "抽奖130次" },
  { seq: "55", name: "抽奖140次" },
  { seq: "56", name: "抽奖150次" },
  { seq: "41", name: "盐山1次" },

];

/**
 * 玄武活动可勾选项（UI 勾选框、定时任务配置、执行口径共用同一份定义）
 */
export const XUANWU_CLAIM_TYPE_OPTIONS = [
  { label: "免费抽奖", value: "free" },
  { label: "7天奖励", value: "sign" },
  { label: "赐福抽奖10次", value: "lottery" },
  { label: "每日任务", value: "daily" },
  { label: "本期任务", value: "phase" },
  { label: "通行证奖励", value: "pass" },
  { label: "累抽奖励", value: "lotteryCumulative" },
  { label: "多次赐福抽奖", value: "lotteryMulti" },
];

export const XUANWU_CLAIM_TYPE_LABELS = XUANWU_CLAIM_TYPE_OPTIONS.reduce(
  (acc, o) => ((acc[o.value] = o.label), acc),
  {},
);

/** 默认勾选（「多次赐福抽奖」为可选项，默认不勾选） */
export const DEFAULT_XUANWU_CLAIM_TYPES = XUANWU_CLAIM_TYPE_OPTIONS
  .map((o) => o.value)
  .filter((v) => v !== "lotteryMulti");

/**
 * 判断是否为「正常无奖可领」类错误（已领取 / 未达成 / 已购买 等），
 * 这类错误不应打断后续步骤，也不应算作失败。
 */
const isBenignError = (msg) => {
  const s = String(msg || "");
  return (
    s.includes("700010")
    || s.includes("700011")
    || s.includes("1100010")
    || s.includes("3200010")
    || s.includes("3200020")
    || s.includes("-10006")
    || s.includes("400180")
    || s.includes("already")
    || s.includes("已领取")
    || s.includes("未达成")
    || s.includes("未达标")
    || s.includes("已购买")
    || s.includes("不足")
  );
};

/**
 * 凤仪累抽奖励特有的「可跳过」错误（未放进公共 isBenignError，避免其它命令把真正的未知错误一起吞掉）：
 * 11700040=累抽次数未达标；200120=当前档位已领取过（两者服务器文案均为「未知错误」）
 */
const isCumulativeBenignError = (msg) => {
  const s = String(msg || "");
  return s.includes("11700040") || s.includes("200120") || isBenignError(s);
};

// ==================== 累抽奖励「已领取档位」本地缓存 ====================
// 背景：累抽档位 68~100 共 33 档，逐档请求时每档都要等一次步骤间隔（4s 设置下 ≈2 分钟），
//      而绝大多数档位早已领过、更高档位又没达标。缓存已领档位 + 未达标即停，可把重复执行降到 0~几次请求。
// key 按「账号 + 当期活动前缀」隔离：换期前缀变化后自动失效，不会把旧期记录带到新期。
const CUM_CLAIMED_LS_PREFIX = "xuanwu_cum_claimed";
const hasLocalStorage = () => {
  try {
    return typeof localStorage !== "undefined" && !!localStorage;
  } catch (_) {
    return false;
  }
};
const cumClaimedKey = (tokenId, prefix) => `${CUM_CLAIMED_LS_PREFIX}:${tokenId || "unknown"}:${prefix || "unknown"}`;

/** 读取该账号在当前活动期已领取的累抽档位集合 */
const loadCumulativeClaimed = (tokenId, prefix) => {
  if (!hasLocalStorage()) return new Set();
  try {
    const raw = localStorage.getItem(cumClaimedKey(tokenId, prefix));
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.map(Number).filter((n) => Number.isFinite(n)) : []);
  } catch (_) {
    return new Set();
  }
};

/** 记录某档位已领取（写缓存失败不影响领取结果，最多下次多请求一次） */
const markCumulativeClaimed = (tokenId, prefix, cumId) => {
  if (!hasLocalStorage()) return;
  try {
    const set = loadCumulativeClaimed(tokenId, prefix);
    set.add(Number(cumId));
    localStorage.setItem(cumClaimedKey(tokenId, prefix), JSON.stringify([...set]));
  } catch (_) { /* ignore */ }
};

/** 上一次打印过活动 ID 明细的前缀：同一期活动（多账号批量）只打一次明细，避免日志刷屏 */
let _lastLoggedActPrefix = null;

// ==================== 活动前缀缓存（activity_get 超时时的兜底） ====================
// 高并发/代理拥塞时 activity_get 可能超时（15s）。若改用写死的旧前缀去领任务，
// 服务器会一路返回 200020（出了点小问题）刷屏且全部失败。
// 成功推导后缓存前缀（7 天有效），失败时优先复用缓存；连缓存都没有则本轮直接跳过。
const PREFIX_CACHE_KEY = "xuanwu_act_prefix_cache";
const PREFIX_CACHE_TTL = 7 * 24 * 60 * 60 * 1000;

const loadCachedActPrefix = () => {
  if (!hasLocalStorage()) return null;
  try {
    const raw = localStorage.getItem(PREFIX_CACHE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    const prefix = Number(data?.prefix);
    const ts = Number(data?.ts);
    if (!Number.isFinite(prefix) || String(prefix).length !== 6) return null;
    if (Number.isFinite(ts) && Date.now() - ts > PREFIX_CACHE_TTL) return null;
    return prefix;
  } catch (_) {
    return null;
  }
};

const saveCachedActPrefix = (prefix) => {
  if (!hasLocalStorage()) return;
  try {
    localStorage.setItem(PREFIX_CACHE_KEY, JSON.stringify({ prefix: Number(prefix), ts: Date.now() }));
  } catch (_) { /* ignore */ }
};

// ==================== 本次运行的活动前缀（同批只由首个账号推导） ====================
// 同一期活动的 6 位前缀对所有账号完全一致，逐个账号都发一次 activity_get 既浪费请求，
// 高并发 / 代理拥塞时还极易各自撞上 15s 超时（表现为整轮领取全部失败）。
// 因此本次运行只让「第一个进入领取的账号」推导一次，其余账号（含并发执行的账号）复用同一结果。
let _sessionActPrefix = null;   // 本次运行已推导出的活动前缀
let _sessionActPrefixAt = 0;    // 推导时间点（超过 TTL 视为换期，重新推导）
let _sessionActPrefixDay = "";  // 推导时的本地日期（跨天视为换期，避免长期挂页沿用旧前缀）
let _prefixInflight = null;     // 正在进行的推导 Promise（并发账号共享同一次请求）
let _prefixProbeFailures = 0;   // 本次运行连续推导失败次数（达到上限后不再逐个账号重试）
const SESSION_PREFIX_TTL = 2 * 60 * 60 * 1000;
const MAX_PREFIX_PROBE_FAILURES = 2;

const getSessionActPrefix = () => {
  if (!_sessionActPrefix) return null;
  const today = new Date().toDateString();
  if (_sessionActPrefixDay !== today || Date.now() - _sessionActPrefixAt > SESSION_PREFIX_TTL) {
    _sessionActPrefix = null;
    return null;
  }
  return _sessionActPrefix;
};

/** 记住本次运行的活动前缀（同时写入 localStorage 兜底缓存） */
const rememberSessionActPrefix = (prefix) => {
  const p = Number(prefix);
  if (!Number.isFinite(p) || String(p).length !== 6) return;
  _sessionActPrefix = p;
  _sessionActPrefixAt = Date.now();
  _sessionActPrefixDay = new Date().toDateString();
  _prefixProbeFailures = 0;
  saveCachedActPrefix(p);
};

/**
 * 按步骤领取一类任务奖励
 * @returns {{claimed: number, skipped: number}}
 */
const claimMissionGroup = async ({ tokenStore, tokenId, missions, actId, timeout, delayMs, addLog, groupName }) => {
  let claimed = 0;
  let skipped = 0;
  for (const m of missions) {
    try {
      // missionId = 活动 actId 拼 2 位任务序号（每日任务 seq 01~，本期任务 seq 41~）
      const missionId = Number(`${actId}${m.seq}`);
      await tokenStore.sendMessageWithPromise(
        tokenId,
        "activity_warordertaskclaim",
        { actId, missionId },
        timeout,
      );
      claimed++;
      addLog?.(`✅ 凤仪${groupName}【${m.name}】领取成功`, "success");
    } catch (e) {
      if (isBenignError(e?.message)) {
        skipped++;
        continue;
      }
      addLog?.(`⚠️ 凤仪${groupName}【${m.name}】领取失败: ${e.message}`, "warning");
    }
    if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
  }
  return { claimed, skipped };
};

/**
 * 单个账号执行玄武活动奖励领取（严格按抓包顺序）
 *
 * @param {Object}   options
 * @param {Object}   options.tokenStore    tokenStore 实例
 * @param {string}   options.tokenId       账号ID
 * @param {Function} [options.addLog]      (msg, type) => void
 * @param {number}   [options.timeout]     单条命令超时(ms)
 * @param {number}   [options.delayMs]     步骤间隔(ms)
 * @param {string[]} [options.types]       勾选要执行的项（见 XUANWU_CLAIM_TYPE_OPTIONS，不传=全执行）
 * @returns {Promise<{free:boolean, signDays:number, signSkipped:number, lottery:number, daily:Object, phase:Object, pass:boolean, lotteryCumulative:number（成功领取的累抽档数）, skipped:boolean（无法确定活动ID时整轮跳过）}>}
 */
export const claimXuanwuRewards = async ({
  tokenStore,
  tokenId,
  addLog = null,
  timeout = 5000,
  delayMs = 300,
  types = null,
}) => {
  // types = 勾选项数组：数组顺序即执行顺序（勾选顺序）；空数组由调用方拦截，未传时按默认全选顺序

  const result = {
    free: false,
    signDays: 0,
    signSkipped: 0,
    lottery: 0,
    daily: { claimed: 0, skipped: 0 },
    phase: { claimed: 0, skipped: 0 },
    pass: false,
    lotteryCumulative: 0,
    skipped: false,
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // 0. 活动ID推导：同一期活动的 6 位前缀对所有账号相同，本次运行只由「第一个进入的账号」
  //    请求 activity_get 推导，其余账号（含并发账号）直接复用，避免每个账号都发一次请求、逐个撞 15s 超时
  let actIds = null; // { pass, daily, lottery, phase, sign, free, freeGoodsId }

  // 首个账号负责实际推导：activity_get（失败重试一次）→ 反推前缀 → 写入会话 + 本地缓存
  const probeActPrefix = async () => {
    let activityRes = null;
    let activityErr = null;
    // ★ 高并发 / 代理拥塞时 activity_get 容易超时（15s）：失败后稍等再重试一次
    for (let attempt = 0; attempt < 2 && !activityRes; attempt++) {
      try {
        activityRes = await tokenStore.sendMessageWithPromise(tokenId, "activity_get", {}, timeout);
      } catch (e) {
        activityErr = e;
        if (attempt === 0) await sleep(Math.min(1500, Math.max(300, delayMs)));
      }
    }
    if (!activityRes) {
      _prefixProbeFailures++;
      addLog?.(`⚠️ 获取凤仪活动信息失败: ${activityErr?.message || activityErr}`, "warning");
      return null;
    }
    const commonActivityInfo = activityRes?.commonActivityInfo || activityRes?.activity?.commonActivityInfo || {};
    const actKeys = Object.keys(commonActivityInfo)
      .filter((k) => /^\d{7,9}$/.test(k))
      .sort((a, b) => Number(a) - Number(b));
    const derivedPrefix = deriveXuanwuPrefix(activityRes);
    if (!derivedPrefix) {
      _prefixProbeFailures++;
      addLog?.(`⚠️ 凤仪活动信息：commonActivityInfo keys=[${actKeys.join(", ") || "空"}] 未反推出前缀`, "warning");
      return null;
    }
    rememberSessionActPrefix(derivedPrefix);
    // ★ 拆成多行短句输出：手机上长行容易被挤到看不清（尤其末尾的免费抽奖 goodsId），
    //   且同一期活动各账号前缀相同，只打印一次 ID 明细，后续账号只留一行简短提示避免刷屏
    const probeActIds = buildXuanwuActIds(derivedPrefix);
    if (derivedPrefix !== _lastLoggedActPrefix) {
      _lastLoggedActPrefix = derivedPrefix;
      addLog?.(
        `📡 凤仪活动：前缀 ${derivedPrefix}（commonActivityInfo keys=[${actKeys.join(", ") || "空"}]）`,
        "info",
      );
      addLog?.(`🔑 凤仪 actId：通行证 / 每日任务 / 本期任务 = ${probeActIds?.pass}`, "info");
      addLog?.(`🔑 凤仪 actId：7天奖励 = ${probeActIds?.sign}，免费抽奖 goodsId = ${probeActIds?.freeGoodsId}`, "info");
    }
    return derivedPrefix;
  };

  // 最多三轮：① 复用/等待他人结果 → ② 他人失败后由自己补试一次 → ③ 达失败上限则停止重试
  // 实际发起的推导请求由 MAX_PREFIX_PROBE_FAILURES 兜住，轮数本身不会放大请求量
  for (let round = 0; round < 3 && !actIds; round++) {
    // ① 本次运行已有账号推导成功：直接复用，本账号不再请求活动信息
    const sessionPrefix = getSessionActPrefix();
    if (sessionPrefix) {
      actIds = buildXuanwuActIds(sessionPrefix);
      addLog?.(`📡 凤仪活动：复用本次运行已推导的前缀 ${sessionPrefix}，本账号不再请求活动信息`, "info");
      break;
    }
    // ② 其他账号正在推导（并发执行时）：等待同一结果，不重复发请求
    if (_prefixInflight) {
      addLog?.("⏳ 凤仪活动：等待首个账号完成活动ID推导…", "info");
      let sharedPrefix = null;
      try {
        sharedPrefix = await _prefixInflight;
      } catch (_) {
        sharedPrefix = null;
      }
      if (sharedPrefix) {
        actIds = buildXuanwuActIds(sharedPrefix);
        addLog?.(`📡 凤仪活动：沿用首个账号推导的前缀 ${sharedPrefix}`, "info");
        break;
      }
      continue; // 首个账号推导失败：失败次数未超上限时，下一轮由自己再试一次
    }
    // ③ 本次运行已多次推导失败：不再逐个账号重试，直接走缓存兜底
    if (_prefixProbeFailures >= MAX_PREFIX_PROBE_FAILURES) break;
    // ④ 本账号即「首个账号」：负责推导并把结果共享给其余账号
    addLog?.("🔍 凤仪活动：本账号负责获取活动信息并推导活动ID（同批其他账号直接复用）", "info");
    const probe = probeActPrefix();
    _prefixInflight = probe;
    let derived = null;
    try {
      derived = await probe;
    } catch (_) {
      derived = null;
      _prefixProbeFailures++;
    } finally {
      _prefixInflight = null;
    }
    if (derived) actIds = buildXuanwuActIds(derived);
  }
  // ★ 推导失败时优先复用「上次成功推导的前缀」缓存（7 天有效），绝不能再回退写死的旧前缀：
  //   261035 属于老的玄武活动，用它去领当前活动的任务只会一路 200020（出了点小问题）刷屏且全部失败
  if (!actIds) {
    const cachedPrefix = loadCachedActPrefix();
    if (cachedPrefix) {
      actIds = buildXuanwuActIds(cachedPrefix);
      addLog?.(`ℹ️ 改用上次成功推导的活动前缀 ${cachedPrefix}（本次活动信息获取失败）`, "info");
    }
  }
  if (!actIds) {
    addLog?.("⛔ 无法确定凤仪活动ID（活动信息获取失败且无历史缓存），本轮跳过凤仪领取，避免用错误ID请求", "warning");
    result.skipped = true;
    return result;
  }
  await sleep(delayMs);

  // ★ 各领取步骤 runner（每个内部自带步骤间隔 sleep）：
  //   执行顺序由调用方传入的 types 数组顺序决定（勾选顺序），不再固定
  const stepRunners = {
    // 领取免费抽奖
    free: async () => {
      try {
        await tokenStore.sendMessageWithPromise(
          tokenId,
          "activity_commonbuygoods",
          { goodsId: actIds.freeGoodsId, num: 1 },
          timeout,
        );
        result.free = true;
        addLog?.("✅ 凤仪免费抽奖已领取", "success");
      } catch (e) {
        if (isBenignError(e?.message)) {
          addLog?.("ℹ️ 凤仪免费抽奖已领取过", "info");
        } else {
          addLog?.(`⚠️ 凤仪免费抽奖领取失败: ${e.message}`, "warning");
        }
      }
      await sleep(delayMs);
    },

    // 领取7天奖励：每次执行只领「当日那一份」，命令固定 patchDay: 0（服务器按当前签到天数发放）
    //   不再逐天循环 0~6 —— 抓包里客户端每天发的都是 patchDay: 0，patchDay 1~6 会被判为未达成（200020）
    sign: async () => {
      try {
        await tokenStore.sendMessageWithPromise(
          tokenId,
          "activity_claimsignreward",
          { activityId: actIds.sign, patchDay: 0 },
          timeout,
        );
        result.signDays++;
        addLog?.("✅ 凤仪7天奖励已领取（今日份）", "success");
      } catch (e) {
        const signErrMsg = String(e?.message || "");
        // 200020：今日份未达成（还没到 / 已过），已领取类同理，均按「跳过」处理，不算失败
        if (signErrMsg.includes("200020") || isBenignError(signErrMsg)) {
          result.signSkipped++;
          addLog?.("ℹ️ 凤仪7天奖励今日已领取或暂不可领，跳过", "info");
        } else {
          addLog?.(`⚠️ 凤仪7天奖励领取失败: ${e.message}`, "warning");
        }
      }
      addLog?.(
        result.signDays > 0
          ? "📅 凤仪7天奖励：今日份已领取"
          : "ℹ️ 凤仪7天奖励暂无可领取",
        result.signDays > 0 ? "success" : "info",
      );
      await sleep(delayMs);
    },

    // 凤仪赐福抽奖（抽满 10 次即停止；每次 1 次，次数不足时报错提前停止）
    lottery: async () => {
      await sleep(delayMs);
      const MAX_LOTTERY = 10;
      let lotteryCount = 0;
      for (let i = 0; i < MAX_LOTTERY; i++) {
        try {
          await tokenStore.sendMessageWithPromise(tokenId, "activity_lottery", { actId: actIds.lottery, times: 1 }, timeout);
          lotteryCount++;
        } catch {
          // 次数用尽 / 无道具，停止
          break;
        }
        await sleep(delayMs);
      }
      result.lottery = lotteryCount;
      if (lotteryCount > 0) {
        addLog?.(
          lotteryCount >= MAX_LOTTERY
            ? `🎁 凤仪赐福抽奖完成：${lotteryCount} 次（已达 ${MAX_LOTTERY} 次上限）`
            : `🎁 凤仪赐福抽奖完成：${lotteryCount} 次（次数不足提前停止）`,
          "success",
        );
      } else {
        addLog?.("ℹ️ 凤仪赐福抽奖无可抽取次数", "info");
      }
    },

    // 领取每日任务（每天可重复领）
    daily: async () => {
      result.daily = await claimMissionGroup({
        tokenStore, tokenId, missions: XUANWU_DAILY_MISSIONS, actId: actIds.daily, timeout, delayMs, addLog, groupName: "每日任务",
      });
      addLog?.(`📋 凤仪每日任务：成功${result.daily.claimed}项，跳过${result.daily.skipped}项`, "success");
      await sleep(delayMs);
    },

    // 领取本期任务（每项只能领一次）
    phase: async () => {
      result.phase = await claimMissionGroup({
        tokenStore, tokenId, missions: XUANWU_PHASE_MISSIONS, actId: actIds.phase, timeout, delayMs, addLog, groupName: "本期任务",
      });
      addLog?.(`🏅 凤仪本期任务：成功${result.phase.claimed}项，跳过${result.phase.skipped}项`, "success");
    },

    // 领取凤仪通行证（建议放后面：等任务奖励入账后再领，避免档位未达标）
    pass: async () => {
      await sleep(delayMs);
      try {
        await tokenStore.sendMessageWithPromise(
          tokenId,
          "activity_warorderrewardclaim",
          { actId: actIds.pass },
          timeout,
        );
        result.pass = true;
        addLog?.("✅ 凤仪通行证奖励已领取", "success");
      } catch (e) {
        // 3500020：没有可领取的奖励（通行证等级不足 / 已领完），属于正常情况，不应当报警告
        const passErrMsg = String(e?.message || "");
        if (passErrMsg.includes("3500020") || isBenignError(passErrMsg)) {
          addLog?.("ℹ️ 凤仪通行证暂无可领取奖励", "info");
        } else {
          addLog?.(`⚠️ 凤仪通行证奖励领取失败: ${e.message}`, "warning");
        }
      }
    },

    // 领取累抽奖励（累计抽奖次数达标奖励，逐档领取）
    // ★ 不再每次都把 33 个档位全请求一遍（4s 间隔下每账号 ≈2 分钟）：
    //   ① 已领取档位记在本地缓存（按账号 + 当期前缀隔离），下次直接跳过、不发请求；
    //   ② 档位 68→100 按达标次数递增，连续 2 档「次数未达标」(11700040) 即认为后面都未达标，提前停止；
    //   ③ 200120（该档已领取过，服务器文案同为「未知错误」）直接补进缓存，下次跳过。
    lotteryCumulative: async () => {
      await sleep(delayMs);
      const claimedSet = loadCumulativeClaimed(tokenId, actIds.prefix);
      let skippedCached = 0;
      let requested = 0;
      let notReachedStreak = 0;
      for (const cumId of XUANWU_CUMULATIVE_LOTTERY_IDS) {
        if (claimedSet.has(cumId)) {
          skippedCached++;
          continue;
        }
        requested++;
        let stopNow = false;
        try {
          await tokenStore.sendMessageWithPromise(tokenId, "activity_claimlotterycumulative", { id: cumId }, timeout);
          result.lotteryCumulative++;
          markCumulativeClaimed(tokenId, actIds.prefix, cumId);
          notReachedStreak = 0;
          addLog?.(`✅ 凤仪累抽奖励【第${cumId}档】领取成功`, "success");
        } catch (e) {
          const cumErrMsg = String(e?.message || "");
          if (cumErrMsg.includes("11700040")) {
            // 次数未达标：档位按达标次数递增，连续 2 档未达标 → 后面不可能达标，停止请求
            notReachedStreak++;
            if (notReachedStreak >= 2) stopNow = true;
          } else if (cumErrMsg.includes("200120")) {
            // 已领取过（服务器文案同样是「未知错误」）：记缓存，下次不再请求
            markCumulativeClaimed(tokenId, actIds.prefix, cumId);
            notReachedStreak = 0;
          } else if (!isBenignError(cumErrMsg)) {
            addLog?.(`⚠️ 凤仪累抽奖励【第${cumId}档】领取失败: ${e.message}`, "warning");
            notReachedStreak = 0;
          }
        }
        if (stopNow) {
          addLog?.(`ℹ️ 凤仪累抽奖励：第${cumId}档起次数未达标，剩余档位本次不再请求`, "info");
          break;
        }
        if (delayMs > 0) await sleep(delayMs);
      }
      const tail = skippedCached > 0 ? `（已领缓存跳过 ${skippedCached} 档，本次请求 ${requested} 档）` : "";
      if (result.lotteryCumulative > 0) {
        addLog?.(`✅ 凤仪累抽奖励已领取 ${result.lotteryCumulative} 档${tail}`, "success");
      } else if (skippedCached > 0) {
        addLog?.(`ℹ️ 凤仪累抽奖励：可领档位此前已领完，本次无需请求${tail}`, "info");
      } else {
        addLog?.("ℹ️ 凤仪累抽奖励未达标或暂无可领取，跳过", "info");
      }
    },

    // 多次赐福抽奖（默认不勾选：重复抽取直到报错停止，一次把剩余次数抽干）
    lotteryMulti: async () => {
      await sleep(delayMs);
      let multi = 0;
      for (let i = 0; i < 300; i++) {
        try {
          await tokenStore.sendMessageWithPromise(tokenId, "activity_lottery", { actId: actIds.lottery, times: 1 }, timeout);
          multi++;
        } catch {
          // 抓包逻辑：抽到报错即停止（次数用尽 / 无道具）
          break;
        }
        await sleep(delayMs);
      }
      result.lottery += multi;
      if (multi > 0) {
        addLog?.(`🎁 凤仪多次赐福抽奖完成：${multi} 次`, "success");
      } else {
        addLog?.("ℹ️ 凤仪多次赐福抽奖无可抽取次数", "info");
      }
    },
  };

  // ★ 执行顺序 = 勾选顺序：n-checkbox-group 的 value 数组按勾选先后排列，
  //   直接按该顺序逐个执行；未显式传数组（老调用方）时按默认顺序执行
  const orderedTypes = (Array.isArray(types) && types.length > 0 ? types : DEFAULT_XUANWU_CLAIM_TYPES)
    .filter((t) => typeof stepRunners[t] === "function");
  if (orderedTypes.length > 0) {
    addLog?.(`📌 凤仪领取顺序：${orderedTypes.map((t) => XUANWU_CLAIM_TYPE_LABELS[t] || t).join(" → ")}`, "info");
  }
  for (const t of orderedTypes) {
    await stepRunners[t]();
  }

  return result;
};

/**
 * 读取背包里某个道具的持有数量（role_getroleinfo）
 */
const getBagItemCount = async ({ tokenStore, tokenId, itemId, timeout = 8000 }) => {
  try {
    const res = await tokenStore.sendMessageWithPromise(tokenId, "role_getroleinfo", {}, timeout);
    const items = res?.role?.items || res?.data?.role?.items || {};
    return Number(items?.[itemId]?.quantity || 0);
  } catch (_) {
    return 0;
  }
};

/**
 * 单个账号执行玄武商店购买（统一走 activity_exchange，与消耗活动兑换商店同一条命令）
 *
 * @param {Object}   options
 * @param {Object}   options.tokenStore    tokenStore 实例
 * @param {string}   options.tokenId       账号ID
 * @param {Function} [options.addLog]      (msg, type) => void
 * @param {number}   [options.timeout]     单条命令超时(ms)
 * @param {number}   [options.delayMs]    商品间隔(ms)
 * @param {Array<{goodsId:number, quantity:number}>} [options.goods] 要购买的商品（goodsId 见 XUANWU_SHOP_GOODS）
 * @returns {Promise<{bought:number, skipped:number, failed:number}>}
 */
export const buyXuanwuShopGoods = async ({
  tokenStore,
  tokenId,
  addLog = null,
  timeout = 5000,
  delayMs = 300,
  goods = [],
}) => {
  const result = { bought: 0, skipped: 0, failed: 0 };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ★ 购买前按「本次涉及的道具」分别读取背包数量：兑换商店消耗「赤羽」(5297)、
  //   凤仪密藏消耗「密藏道具」(5296)，两者互不相通，必须各读各的余额（不能共用一份）。
  //   之后按勾选顺序逐件扣减，某道具不足以买下一件时跳过或自动降量。
  const costItemIds = [...new Set(goods
    .map((g) => XUANWU_SHOP_GOODS.find((x) => x.goodsId === g.goodsId)?.costItemId)
    .filter(Boolean)
    .map(Number))];
  const bagOwned = new Map(); // itemId -> 剩余数量
  for (const itemId of costItemIds) {
    const owned = await getBagItemCount({ tokenStore, tokenId, itemId, timeout });
    bagOwned.set(itemId, owned);
    addLog?.(`🎒 背包${costItemLabel(itemId)}(ID:${itemId}) 数量：${owned}`, "info");
  }

  // ★ 按传入顺序（勾选顺序）购买，不再按 priority 排序
  for (const g of goods) {
    const entry = XUANWU_SHOP_GOODS.find((x) => x.goodsId === g.goodsId);
    const name = entry?.name || `商品${g.goodsId}`;
    const activityId = entry?.activityId;
    let quantity = Math.max(1, Math.min(Number(g.quantity) || 1, entry?.maxCount || 99));

    if (!activityId) {
      result.failed++;
      addLog?.(`⚠️ 凤仪商店【${name}】未知的商品配置，已跳过`, "warning");
      continue;
    }

    // 消耗指定道具的商品：按「每件 costCount 个」与该道具的背包余额裁剪本次购买数量
    if (entry?.costItemId) {
      const itemId = Number(entry.costItemId);
      const label = costItemLabel(itemId);
      const perCost = entry.costCount ?? 1;
      const owned = bagOwned.get(itemId) ?? 0;
      if (owned <= 0) {
        result.skipped++;
        addLog?.(`ℹ️ 凤仪商店【${name}】背包无${label}(ID:${itemId})，跳过`, "info");
        continue;
      }
      const affordable = Math.floor(owned / perCost);
      if (affordable <= 0) {
        result.skipped++;
        addLog?.(`ℹ️ 凤仪商店【${name}】${label}不足（需 ${perCost}/件，当前 ${owned}），跳过`, "info");
        continue;
      }
      if (quantity > affordable) {
        addLog?.(`ℹ️ 凤仪商店【${name}】设置 x${quantity}，${label}仅够买 ${affordable} 件，按 ${affordable} 件购买`, "info");
        quantity = affordable;
      }
    }

    // 购买：数量偏大（道具不足/限购等）时逐级降低数量重试，直到成功或降到 0
    let done = false;
    let tryQty = quantity;
    while (tryQty > 0 && !done) {
      try {
        await tokenStore.sendMessageWithPromise(
          tokenId,
          "activity_exchange",
          { activityId, goodsId: g.goodsId, quantity: tryQty },
          timeout,
        );
        result.bought += tryQty;
        // 成功扣减对应道具的余额（赤羽 / 密藏道具分开记账）
        if (entry?.costItemId) {
          const itemId = Number(entry.costItemId);
          bagOwned.set(itemId, (bagOwned.get(itemId) || 0) - tryQty * (entry.costCount ?? 1));
        }
        addLog?.(`✅ 凤仪商店【${name}】购买成功 x${tryQty}`, "success");
        done = true;
      } catch (e) {
        // 3200030：该商品当前已购买（服务器文案为「未知错误」），按跳过处理，不再降级重试
        if (String(e?.message || "").includes("3200030")) {
          result.skipped++;
          addLog?.(`ℹ️ 凤仪商店【${name}】当前已购买，跳过`, "info");
          break;
        }
        if (tryQty > 1) {
          // 数量买不下（道具不足或已达限购），降一档继续尝试
          addLog?.(`ℹ️ 凤仪商店【${name}】x${tryQty} 购买失败（${e?.message || "未知错误"}），降为 x${tryQty - 1} 重试`, "info");
          tryQty -= 1;
          if (delayMs > 0) await sleep(delayMs);
          continue;
        }
        if (isBenignError(e?.message)) {
          // 已购买（限购达上限）/ 货币不足，均按「跳过」处理，不算失败
          result.skipped++;
          addLog?.(`ℹ️ 凤仪商店【${name}】已达限购或货币不足，跳过`, "info");
        } else {
          result.failed++;
          addLog?.(`⚠️ 凤仪商店【${name}】购买失败: ${e.message}`, "warning");
        }
        break;
      }
    }

    if (delayMs > 0) await sleep(delayMs);
  }

  return result;
};

/**
 * 读取背包里「凤仪商店相关消耗道具」的持有数量（用于界面勾选时展示、按道具估算可买件数）
 * 返回 { 5297: 赤羽数量, 5296: 密藏道具数量 }
 */
export const getXuanwuShopBagCounts = async ({ tokenStore, tokenId, timeout = 8000 }) => {
  const counts = {};
  const ids = [
    ...new Set(XUANWU_SHOP_GOODS.map((g) => Number(g.costItemId)).filter(Boolean)),
  ];
  for (const itemId of ids) {
    counts[itemId] = await getBagItemCount({ tokenStore, tokenId, itemId, timeout });
  }
  return counts;
};
