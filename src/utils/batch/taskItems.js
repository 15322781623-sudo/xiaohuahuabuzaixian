/**
 * 任务「可勾选项」常量集中定义。
 *
 * 从各 tasksXxx.js 抽出：主页面与页签组件在渲染配置卡片/弹窗时就要用到这些清单，
 * 而任务模块本体已改为按需懒加载；若继续从 tasksXxx.js 静态引入，
 * 会连带把整个任务模块拉进首屏。原模块从本文件导入后再 re-export，保持单一数据源。
 */

// ===== 营地挑战（tasksHangUp） =====
/**
 * 「营地奖励领取」可选领取类型（UI 勾选项与执行口径共用同一份定义，避免两处漂移）
 * 默认勾选「任务奖励领取 + 声望领取」；篝火抽奖会消耗抽奖次数，需手动勾选
 */
export const CAMP_CLAIM_TYPE_OPTIONS = [
  { label: "任务奖励领取", value: "task" },
  { label: "声望领取", value: "prestige" },
  { label: "篝火抽奖", value: "bonfire" },
];
export const CAMP_CLAIM_TYPE_LABELS = CAMP_CLAIM_TYPE_OPTIONS.reduce(
  (acc, o) => ((acc[o.value] = o.label), acc),
  {},
);
export const DEFAULT_CAMP_CLAIM_TYPES = ["task", "prestige"];

// ===== 报名（tasksHangUp） =====
/**
 * 「报名」可选报名类型（盐场报名 / 蟠桃报名 / 营地报名），UI 勾选项与执行口径共用同一份定义
 * 默认全部勾选（均为独立报名动作，互不影响）
 */
export const SIGNUP_TYPE_OPTIONS = [
  { label: "盐场报名", value: "legion" },
  { label: "蟠桃报名", value: "payload" },
  { label: "营地报名", value: "club" },
];
export const SIGNUP_TYPE_LABELS = SIGNUP_TYPE_OPTIONS.reduce(
  (acc, o) => ((acc[o.value] = o.label), acc),
  {},
);
export const DEFAULT_SIGNUP_TYPES = ["legion", "payload", "club"];

// ===== 胶卷商店商品（tasksFilm） =====
// 单价 cost 单位：满天星（5293）
export const FILM_SHOP_GOODS = [
  { seq: 11, limit: 5, cost: 5, name: "斑点蛋" },
  { seq: 12, limit: 20, cost: 10, name: "成长饼干" },
  { seq: 13, limit: 10, cost: 10, name: "幻彩灵果" },
  { seq: 14, limit: 50, cost: 10, name: "白玉" },
  { seq: 15, limit: 50, cost: 15, name: "彩玉" },
  { seq: 16, limit: 10, cost: 25, name: "灵贝" },
  { seq: 17, limit: 5, cost: 25, name: "珍珠" },
];

// ===== 胶卷领领取子项（tasksFilm） =====
/**
 * 「胶卷领取」可勾选子项（手动执行弹窗与定时任务配置卡片共用同一份定义）
 * ⚠️ 数组顺序 = 实际执行顺序：领取任务奖励 → 放入胶卷 → 出片领奖 → 胶卷商店
 * defaultSelected=false 的项（胶卷商店会消耗满天星）默认不勾选，需手动开启
 */
export const FILM_CLAIM_ITEMS = [
  { key: "taskReward", label: "领取任务奖励" },
  { key: "putIn", label: "放入胶卷" },
  { key: "claimPhoto", label: "出片领奖" },
  { key: "shop", label: "胶卷商店(消耗满天星)", defaultSelected: false },
];

/** 默认勾选的子项（胶卷商店默认不勾选，避免误消耗满天星） */
export const DEFAULT_FILM_CLAIM_ITEMS = FILM_CLAIM_ITEMS
  .filter((it) => it.defaultSelected !== false)
  .map((it) => it.key);

// ===== 周年庆换皮活动子项（tasksTower） =====
export const ANNIVERSARY_ACTIVITY_ITEMS = [
  { key: "skinChallenge", label: "换皮闯关" },
  { key: "gifts", label: "免费礼包/累计奖励" },
  { key: "celebrate", label: "生日祝福" },
  { key: "skinTreasure", label: "换皮寻宝" },
];
