/**
 * 胶卷活动（相片）领取类任务
 * 包含: filmClaim
 *
 * 抓包来源（2026-10-16）：
 *   1. activity_warordertaskclaim { actId: 2610169, missionId: 261016901 ~ 261016910 }  领取任务奖励
 *   2. activity_photo             { activityId: 2610168, num: 10, pieceId: 11 }          放入胶卷（消耗胶卷 5290）：
 *                                 { activityId: 2610168, num: 5,  pieceId: 12 }          按库存放完、每批最多 10 个；
 *                                                                                        pieceId = 相片槽位：每次都从 11
 *                                                                                        开始，已被占用（200020）则
 *                                                                                        +1 顺延到下一个槽位
 *   3. activity_claimphotoreward  { activityId: 2610168, pieceId: 11 }                  出片领奖（产出满天星 5293，
 *                                                                                        对放入用过的每个 pieceId 各领一次）
 *   4. activity_exchange          { activityId: 26101611, goodsId: 261016211, quantity: 1 } 胶卷商店（消耗满天星 5293）
 *                                 → 响应 Common_RewardResp：
 *                                   activity.commonActivityInfo["26101611"].record["261016211"] = 2（当日已买次数）
 *                                   role.items["5293"].quantity = 20（购买后剩余满天星）
 *
 * 活动 ID 编排：服务端活动 ID = yymmdd(6 位) + 当天槽位（1~2 位，字符串拼接，不是数值运算）。
 *   2026-10-16 activity_get.commonActivityInfo = { 2610161, 2610165, 2610166, 2610167, 26101610, 26101611 }
 *   → maxKey = 26101611 = 商店条目（日期前缀 261016 + 槽位 11）
 *   → 任务 actId       = 前缀 + (槽位 - 2) = 2610169
 *   → 相片 activityId  = 前缀 + (槽位 - 3) = 2610168
 *   → missionId = actId * 100 + 任务序号（与玄武战令 activity_warordertaskclaim 完全一致）
 *   → 商店请求 activityId = 商店条目 key 本身（26101611，即 commonActivityInfo 最大 key）
 *   → 商店 goodsId = 商店自身活动号(2610162 = key 去末位 + 1) * 100 + 两位商品序号 = 261016211
 *     ⚠️ activityId 与 goodsId 不是同一个数，不能都用 key 拼接（详见 buildShopPurchaseCandidates）
 *   推导结果写入日志便于核对；商店请求组合首个购买成功即锁定复用。
 */

import { ref } from "vue";
import {
  getModuleDelayCompat,
  SINGLE_ACCOUNT_DELAY_MULTIPLIER,
} from "@/utils/batch/delayManager";
import { extractActivityMap } from "@/utils/consumeActivityManager";

/** 道具 ID：胶卷（放入相片消耗） / 满天星（胶卷商店消耗） */
const FILM_ITEM_ID = 5290;
const STAR_ITEM_ID = 5293;

/** 相片槽位 id 起始值（抓包：第一批 pieceId 11、第二批 12，逐批 +1） */
const PHOTO_PIECE_ID = 11;

/** 放入胶卷单批数量（抓包 num = 10） */
const PHOTO_BATCH = 10;

/** 任务奖励 missionId 的当日序号（抓包 1~10） */
const TASK_MISSION_SEQ = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/**
 * 胶卷商店可购买商品（末位序号 + 限购次数 + 单价，抓包 2026-10-16）
 * cost = 每次购买消耗的满天星(5293)数量；quantity 固定为 1
 *   斑点蛋 5 满天星/个、成长饼干 10、幻彩灵果 10、白玉 10、彩玉 15、灵贝 25、珍珠 25
 */
export const FILM_SHOP_GOODS = [
  { seq: 11, limit: 5, cost: 5, name: "斑点蛋" },
  { seq: 12, limit: 20, cost: 10, name: "成长饼干" },
  { seq: 13, limit: 10, cost: 10, name: "幻彩灵果" },
  { seq: 14, limit: 50, cost: 10, name: "白玉" },
  { seq: 15, limit: 50, cost: 15, name: "彩玉" },
  { seq: 16, limit: 10, cost: 25, name: "灵贝" },
  { seq: 17, limit: 5, cost: 25, name: "珍珠" },
];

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

/**
 * 商店条目「当日已购次数」：{ [goodsId]: 次数 }
 * 抓包（Common_RewardResp）：commonActivityInfo["26101611"].record["261016211"] = 2
 * @param {Object} shopEntry commonActivityInfo[商店key]
 * @returns {Object} record 映射（无则空对象）
 */
export function extractShopRecord(shopEntry) {
  const rec = shopEntry?.record;
  return rec && typeof rec === "object" ? rec : {};
}

/**
 * 从 activity_get 响应推导当天三个活动 ID
 * @param {Object} activityRes activity_get 响应（完整 body 或 activity 子对象均可）
 * @returns {{ shopId:number|null, taskActId:number|null, photoActId:number|null, maxKey:number|null, prefix:string|null, shopRecord:Object }}
 */
export function deriveFilmActIds(activityRes) {
  const empty = {
    shopId: null,
    taskActId: null,
    photoActId: null,
    maxKey: null,
    prefix: null,
    shopRecord: {},
  };
  const activityMap = extractActivityMap(activityRes);
  if (!activityMap) return empty;

  // 与消耗活动/换皮活动同源：服务端活动 ID = yymmdd(6位) + 当天槽位（1~2 位），
  // 所以只能按「字符串前缀 + 槽位」推导，不能用数值减法（26101611 - 2 = 26101609 ≠ 2610169）
  const keys = Object.keys(activityMap)
    .filter((k) => /^\d{7,9}$/.test(k))
    .map((k) => String(k))
    .sort((a, b) => Number(a) - Number(b));
  if (keys.length === 0) return empty;

  const maxKeyStr = keys[keys.length - 1];
  const prefix = maxKeyStr.slice(0, 6);
  const maxSlot = Number(maxKeyStr.slice(6));
  if (!/^\d{6}$/.test(prefix) || !Number.isFinite(maxSlot) || maxSlot < 6) {
    return { ...empty, maxKey: Number(maxKeyStr) };
  }
  return {
    shopId: Number(maxKeyStr), // 槽位最大的条目 = 胶卷商店（26101611 = 261016 + 槽位 11）
    taskActId: Number(`${prefix}${maxSlot - 2}`), // 任务 = 商店槽位 - 2（11 → 9，得 2610169）
    photoActId: Number(`${prefix}${maxSlot - 3}`), // 相片 = 商店槽位 - 3（11 → 8，得 2610168）
    maxKey: Number(maxKeyStr),
    prefix,
    // 商店条目里当日各商品已买次数（限购核算用，缺省空对象）
    shopRecord: extractShopRecord(activityMap[maxKeyStr]),
  };
}

/** 商店自身活动号：key 去末位 + 1（26101611 → 2610162），goodsId 以它为基数 */
export function buildShopDerivedId(shopId) {
  return Number(String(shopId).slice(0, -1)) + 1;
}

/** 商品 ID：商店自身活动号 * 100 + 两位商品序号（2610162 + 11 → 261016211） */
export function buildShopGoodsId(shopBaseId, seq) {
  return Number(`${shopBaseId}${String(seq).padStart(2, "0")}`);
}

/**
 * 商店购买请求候选（activityId 与 goodsId 是两个独立推导的字段，不能混用同一个数）
 *
 * 抓包（2026-10-16 18:41:30 购买成功）：
 *   activity_exchange { activityId: 26101611, goodsId: 261016211, quantity: 1 }
 *   响应 Common_RewardResp → commonActivityInfo["26101611"].record["261016211"] = 2
 *   → activityId = 商店条目 key（= deriveFilmActIds 的 shopId，8 位 26101611）
 *   → goodsId    = 商店自身活动号(2610162 = key 去末位 + 1) * 100 + 序号(11) = 261016211
 *   ⚠️ 旧口径把两者当同一个数，导致两个候选必然被服务端拒绝：
 *      ① activityId=2610162（key 推导值，服务端不认）+ goodsId=261016211（对但配错 activityId）
 *      ② activityId=26101611（对）+ goodsId=2610161111（key 直接拼序号，多一位，服务端不认）
 *      表现即「胶卷商店无法购买」。
 *
 * 候选顺序：抓包验证组合优先，其余组合仅作兼容兜底（首个成功即锁定复用）。
 * @param {number} shopId 商店条目 key（commonActivityInfo 最大 key）
 * @param {number} seq 商品末位序号（11~17）
 * @returns {Array<{activityId:number, goodsId:number}>}
 */
export function buildShopPurchaseCandidates(shopId, seq) {
  const key = Number(shopId);
  const derived = buildShopDerivedId(shopId);
  const combos = [
    { activityId: key, goodsId: buildShopGoodsId(derived, seq) }, // 抓包验证 ✓
    { activityId: derived, goodsId: buildShopGoodsId(derived, seq) },
    { activityId: key, goodsId: buildShopGoodsId(key, seq) },
  ];
  const seen = new Set();
  return combos.filter((c) => {
    const k = `${c.activityId}-${c.goodsId}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * 创建胶卷领取任务执行器
 * @param {Object} deps 依赖项（与 createTasksTower 一致）
 * @returns {Object} 任务函数集合
 */
export function createTasksFilm(deps) {
  const {
    selectedTokens,
    tokens,
    tokenStatus,
    isRunning,
    shouldStop,
    ensureConnection,
    releaseConnectionSlot,
    runStreaming,
    batchSettings,
    tokenStore,
    addLog,
    message,
    currentRunningTokenId,
  } = deps;

  const log = (msg, type = "info") =>
    addLog?.({ time: new Date().toLocaleTimeString(), message: msg, type });

  const safeDelay = async (ms) => {
    const end = Date.now() + Math.max(ms, 0);
    while (Date.now() < end && !shouldStop.value) {
      await new Promise((r) => setTimeout(r, Math.min(100, end - Date.now())));
    }
  };

  const call = (tokenId, cmd, params = {}, timeout = 8000) =>
    tokenStore.sendMessageWithPromise(tokenId, cmd, params, timeout);

  /**
   * 读取角色数据（背包 items 用于判断胶卷 / 满天星数量）
   * ⚠️ 必须实时请求 role_getroleinfo：本地缓存 gameData.roleInfo 往往不含 items，
   *    直接用缓存会把有库存的账号误判成「背包无胶卷」而跳过。
   */
  const getRole = async (tokenId) => {
    const pickRole = (raw) => raw?.role || raw || null;
    try {
      const res = await call(tokenId, "role_getroleinfo", {}, 10000);
      const fresh = pickRole(res);
      if (fresh) return fresh;
    } catch (e) {
      log(
        `⚠️ 读取最新角色数据失败，回退本地缓存: ${(e?.message || "").substring(0, 60)}`,
        "warning",
      );
    }
    return pickRole(tokenStore.getTokenGameData(tokenId)?.roleInfo);
  };

  /** 读取背包道具数量（兼容键名 number/string 与 quantity/num/count 字段） */
  const getItemCount = (role, itemId) => {
    const items = role?.items || {};
    const node = items[String(itemId)] ?? items[itemId];
    return Number(node?.quantity ?? node?.num ?? node?.count ?? 0);
  };

  /** 胶卷商店商品勾选配置（手动执行弹窗直接绑定本 ref，带单价供弹窗显示 / 计算预计消耗） */
  const filmShopConfig = ref(
    FILM_SHOP_GOODS.map((g) => ({
      seq: g.seq,
      name: g.name,
      limit: g.limit,
      cost: g.cost,
      count: 0,
    })),
  );

  /**
   * 解析本次要购买的商品清单
   * @param {Object|null} shopItems 定时任务传入的配置 { [seq]: { selected, count } }
   * @returns {Array<{seq:number,name:string,limit:number,cost:number,count:number}>|null}
   *          null = 未配置（调用方按「按限购全部购买」处理）；[] = 明确未勾选任何商品
   *          单价 cost 一律以 FILM_SHOP_GOODS 为准（旧配置里没有 cost 也能正确计算花费）
   */
  const resolveShopList = (shopItems) => {
    const withCost = (g, count) => ({
      seq: g.seq,
      name: g.name,
      limit: g.limit,
      cost: Number(g.cost) || 0,
      count,
    });
    if (shopItems && typeof shopItems === "object") {
      return FILM_SHOP_GOODS.filter((g) => shopItems[String(g.seq)]?.selected).map((g) =>
        withCost(g, Math.min(Math.max(Number(shopItems[String(g.seq)]?.count) || 1, 1), g.limit)),
      );
    }
    const picked = filmShopConfig.value.filter((it) => Number(it.count) > 0);
    if (picked.length > 0) {
      return picked.map((it) =>
        withCost(it, Math.min(Math.max(Number(it.count) || 1, 1), it.limit)),
      );
    }
    return null;
  };

  /** 安全关闭连接（与 tasksTower 保持一致） */
  const safeCloseConnection = async (tokenId) => {
    try {
      tokenStore.closeWebSocketConnection(tokenId);
    } catch {
      // 忽略关闭失败
    }
    try {
      releaseConnectionSlot();
    } catch {
      // 忽略释放失败
    }
  };

  /**
   * 胶卷领取
   *
   * ★ 并发 / 延迟 / 单账号加速三处口径与其他批量任务（如玄武活动）保持一致：
   *   - 并发：options.concurrency > 0 用任务级并发数，否则跟随全局 batchSettings.maxActive；
   *          必须显式传给 runStreaming（只靠 batchSettings.maxActive 隐式中继会不生效）
   *   - 延迟：走集中式 delayManager 的「胶卷领取」模块延迟（延迟设置 → 重度操作分组），
   *          可用 options.delay 临时覆盖
   *   - 单账号加速：仅 1 个账号且开启「单账号加速」时按倍率缩短
   *
   * @param {Object} options { label, selectedItems, shopItems, delay, concurrency }
   *   shopItems：胶卷商店勾选配置 { [seq]: { selected, count } }（定时任务传入）；
   *              未传时用手动弹窗的 filmShopConfig；两者都未配置则按限购全部购买（老行为）
   */
  const filmClaim = async (options = {}) => {
    const {
      label = "胶卷领取",
      selectedItems = null,
      shopItems = null,
      delay = 0,
      concurrency = 0,
    } = options && typeof options === "object" ? options : {};

    // 勾选执行：未传（老调用方/老定时任务）时用默认勾选集合（胶卷商店默认不勾选）
    const items =
      Array.isArray(selectedItems) && selectedItems.length > 0
        ? selectedItems.filter((k) => FILM_CLAIM_ITEMS.some((it) => it.key === k))
        : [...DEFAULT_FILM_CLAIM_ITEMS];
    if (items.length === 0) {
      message?.warning?.("请至少勾选一个胶卷领取项");
      return;
    }
    const has = (key) => items.includes(key);

    if (selectedTokens.value.length === 0) return;

    isRunning.value = true;
    shouldStop.value = false;

    // ★ 并发控制：任务级并发优先，否则跟随全局「最大并发数」
    const maxConcurrent =
      Number(concurrency) > 0 ? Number(concurrency) : batchSettings.maxActive || 5;

    // ★ 延迟控制：options.delay 覆盖 > 延迟设置「重度操作」分组里的胶卷领取模块
    let cmdDelay = Number(delay) > 0
      ? Number(delay)
      : getModuleDelayCompat("film", batchSettings);
    // ★ 单账号加速：仅 1 个账号且开启时按倍率缩短（不置位全局标志，避免污染其它任务）
    if (selectedTokens.value.length === 1 && batchSettings.singleAccountSpeedUp && Number(delay) <= 0) {
      const mult = typeof batchSettings.singleAccountMultiplier === "number"
        ? batchSettings.singleAccountMultiplier
        : SINGLE_ACCOUNT_DELAY_MULTIPLIER;
      cmdDelay = Math.round(cmdDelay * mult);
    }
    cmdDelay = Math.max(cmdDelay, 100);

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    const itemLabels = items.map(
      (k) => FILM_CLAIM_ITEMS.find((it) => it.key === k)?.label || k,
    );
    log(`🎞 === ${label} 开始（勾选：${itemLabels.join("、")}）===`);
    log(
      `📊 ${label}：共 ${selectedTokens.value.length} 个账号，并发数 ${maxConcurrent}，命令间隔 ${cmdDelay}ms`,
    );
    // 明确列出未勾选（不执行）的子项，避免「某步骤没有任何日志」时无法判断原因
    const skippedItemLabels = FILM_CLAIM_ITEMS
      .filter((it) => !items.includes(it.key))
      .map((it) => it.label);
    if (skippedItemLabels.length > 0) {
      log(`⏭ ${label} 未勾选、本次不执行：${skippedItemLabels.join("、")}`, "info");
    }

    await runStreaming(selectedTokens.value, async (tokenId) => {
      if (shouldStop.value) return;

      tokenStatus.value[tokenId] = "running";
      currentRunningTokenId.value = tokenId;
      const token = tokens.value.find((t) => t.id === tokenId);
      const name = token?.name || tokenId;
      const usedPieceIds = []; // 本次放入实际使用的碎片位（pieceId 从 11 起逐批 +1），出片时逐个领取

      try {
        log(`=== ${label}: ${name} ===`);
        await ensureConnection(tokenId);

        // ① 推导当天活动 ID
        let actIds = { shopId: null, taskActId: null, photoActId: null, maxKey: null, shopRecord: {} };
        try {
          const activityRes = await call(tokenId, "activity_get", {}, 10000);
          actIds = deriveFilmActIds(activityRes);
        } catch (e) {
          log(`⚠️ ${name} 获取活动数据失败: ${(e.message || "").substring(0, 80)}`, "warning");
        }

        if (!actIds.maxKey) {
          log(`⏭ ${name} 未取到活动 key（胶卷活动可能未开启），跳过`, "warning");
          tokenStatus.value[tokenId] = "completed";
          return;
        }

        log(
          `🎞 ${name} 活动 ID：任务=${actIds.taskActId}，相片=${actIds.photoActId}，商店=${actIds.shopId}（maxKey=${actIds.maxKey}）`,
        );

        // ② 领取任务奖励（missionId = actId*10 + 序号）
        if (has("taskReward")) {
          let ok = 0;
          let already = 0; // 已领取（服务端返回 3200020 等，属正常状态）
          let skip = 0;    // 未达成 / 其它原因
          let firstErr = "";
          for (const seq of TASK_MISSION_SEQ) {
            if (shouldStop.value) break;
            // 与玄武战令一致：missionId = actId * 100 + 当日任务序号（2610169 → 261016901）
            const missionId = actIds.taskActId * 100 + seq;
            try {
              await call(
                tokenId,
                "activity_warordertaskclaim",
                { actId: actIds.taskActId, missionId },
                8000,
              );
              ok++;
              await safeDelay(cmdDelay);
            } catch (e) {
              const msg = e?.message || "";
              // 3200020「已领取消耗道具」/ 3200010「档位未达标无法领取」/ 1100010「已领取」
              // 都属于「无需再领」的正常状态，统一计入已领取，不计入失败
              if (
                msg.includes("3200020") ||
                msg.includes("3200010") ||
                msg.includes("1100010") ||
                msg.includes("已领取") ||
                msg.includes("未达标")
              ) {
                already++;
              } else {
                // 未达成 / 活动未开启 / 参数有误等
                skip++;
                if (!firstErr) {
                  firstErr = msg;
                  log(`📋 ${name} 任务奖励[${seq}]跳过原因: ${msg.substring(0, 60)}`, "info");
                }
              }
              await safeDelay(cmdDelay);
            }
          }
          log(
            `📋 ${name} 任务奖励：领取成功 ${ok} 项，已领取奖励 ${already} 项${skip > 0 ? `，未达成/跳过 ${skip} 项` : ""}`,
            ok > 0 ? "success" : (skip === 0 ? "info" : "warning"),
          );
          if (ok === 0 && skip > 0) {
            // 全部失败且不是「已领取」时，通常意味着任务 actId / missionId 推导有误
            log(
              `⚠️ ${name} 任务奖励未领取成功：使用的是任务 actId=${actIds.taskActId}（来自活动 key ${actIds.maxKey} 的槽位 ${String(actIds.shopId).slice(6)}，任务 = 槽位 - 2）、missionId=${actIds.taskActId * 100 + TASK_MISSION_SEQ[0]}~${actIds.taskActId * 100 + TASK_MISSION_SEQ[TASK_MISSION_SEQ.length - 1]}，首个错误：${firstErr.substring(0, 60)}`,
              "warning",
            );
          }
        }

        // ③ 放入胶卷
        //    抓包（2026-10-16）：
        //      第一批 { activityId: 2610168, num: 10, pieceId: 11 }
        //      第二批 { activityId: 2610168, num: 5,  pieceId: 12 }
        //    ⚠️ pieceId 是「相片槽位」，属一次性：同一个槽位重复使用会返回 200020
        //       （18:22 用 11 成功后，18:29 再用 11 即报错，第二次必须用 12）
        //    每次都从槽位 11 开始尝试，若该槽位已被占用（报 200020 等）则自动 +1 换下一个（最多 5 次）
        if (has("putIn")) {
          const role = await getRole(tokenId);
          const filmCount = getItemCount(role, FILM_ITEM_ID);
          if (filmCount <= 0) {
            log(`⏭ ${name} 背包无胶卷(${FILM_ITEM_ID})，跳过放入`, "warning");
          } else {
            let pieceId = PHOTO_PIECE_ID; // 固定从 11 开始
            let remain = filmCount;
            let put = 0;
            let retry = 0;
            log(
              `🎞 ${name} 胶卷库存：${filmCount}，按每批最多 ${PHOTO_BATCH} 个放完（从槽位 pieceId=${pieceId} 起）`,
            );
            while (remain > 0 && !shouldStop.value) {
              const num = Math.min(remain, PHOTO_BATCH);
              try {
                await call(
                  tokenId,
                  "activity_photo",
                  { activityId: actIds.photoActId, num, pieceId },
                  10000,
                );
                usedPieceIds.push(pieceId);
                put += num;
                remain -= num;
                retry = 0;
                log(
                  `🎞 ${name} 放入胶卷 ${put}/${filmCount}（本次 ${num} 个，pieceId=${pieceId}）`,
                  "success",
                );
                pieceId += 1; // 下一批换下一个槽位
                await safeDelay(cmdDelay);
              } catch (e) {
                const msg = e.message || "";
                // 该槽位已被占用（一次性槽位）→ 换下一个槽位重试
                if (retry < 5 && (msg.includes("200020") || msg.includes("200330") || msg.includes("槽位"))) {
                  retry++;
                  log(
                    `⚠️ ${name} 槽位 pieceId=${pieceId} 不可用，改用 ${pieceId + 1} 重试（${retry}/5）`,
                    "warning",
                  );
                  pieceId += 1;
                  continue;
                }
                log(
                  `⚠️ ${name} 放入胶卷中断（已放入 ${put}/${filmCount}）: ${msg.substring(0, 60)}`,
                  "warning",
                );
                break;
              }
            }
          }
        }

        // ④ 出片领奖（对本次放入的每个碎片位各出一次片）
        if (has("claimPhoto")) {
          const targets = usedPieceIds.length > 0 ? usedPieceIds : [PHOTO_PIECE_ID];
          let claimed = 0;
          for (const pid of targets) {
            if (shouldStop.value) break;
            try {
              await call(
                tokenId,
                "activity_claimphotoreward",
                { activityId: actIds.photoActId, pieceId: pid },
                8000,
              );
              claimed++;
              log(`📸 ${name} 出片领奖成功（pieceId=${pid}）`, "success");
              await safeDelay(cmdDelay);
            } catch (e) {
              // 该碎片位暂无可领取，继续下一个
              log(
                `📸 ${name} 出片领奖跳过（pieceId=${pid}）: ${(e.message || "").substring(0, 60)}`,
                "info",
              );
            }
          }
          log(`📸 ${name} 出片领奖：${claimed}/${targets.length} 次`, claimed > 0 ? "success" : "info");
        }

        // ⑤ 胶卷商店（消耗满天星 5293 按限购购买）
        if (has("shop")) {
          const role = await getRole(tokenId);
          const starCount = getItemCount(role, STAR_ITEM_ID);
          const pickedGoods = resolveShopList(shopItems);
          if (starCount <= 0) {
            log(`⏭ ${name} 无满天星(${STAR_ITEM_ID})，跳过商店购买`, "warning");
          } else if (pickedGoods && pickedGoods.length === 0) {
            log(`⏭ ${name} 未勾选任何商店商品，跳过商店阶段`, "warning");
          } else {
            // 未配置（老调用方 / 老定时任务）→ 沿用「按限购全部购买」
            const goodsList = (
              pickedGoods || FILM_SHOP_GOODS.map((g) => ({ ...g, count: g.limit }))
            ).map((g) => ({ ...g, cost: Number(g.cost) || 0 }));
            // ★ 预计消耗 = Σ 单价 × 数量：先给出明确预期
            const planCost = goodsList.reduce((sum, g) => sum + g.cost * g.count, 0);
            log(
              `🛒 ${name} 满天星库存：${starCount}，待购买 ${goodsList.length} 种商品，预计消耗 ${planCost} 满天星${
                planCost > starCount ? "（余额不足，按下调后的数量购买）" : ""
              }`,
              planCost > starCount ? "warning" : "info",
            );

            // ★ 限购核算：商店 record[goodsId] = 当日已买次数（此前手动/其它工具买过也算），
            //   本次最多再买 = 限购 - 当日已买；已买满则本次不再下单。
            //   record 的 key 是 goodsId，两种候选基数都查一遍取较大值，避免基数判断失误。
            const recordMap = actIds.shopRecord || {};
            const shopBase = buildShopDerivedId(actIds.shopId);
            const boughtToday = (seq) =>
              Math.max(
                0,
                ...[shopBase, Number(actIds.shopId)].map(
                  (base) => Number(recordMap[String(buildShopGoodsId(base, seq))]) || 0,
                ),
              );

            // ★ 余额不足时「减少到能买的对应数量」而不是整段放弃：
            //   按商品顺序（同配置顺序）逐个分配余额，买不满配置数量的商品直接下调到买得起的数量，
            //   余额耗尽后剩余商品数量归 0（仅记日志，不再发起购买请求）。
            const trims = [];
            const limitTrims = [];
            let budgetLeft = starCount;
            for (const goods of goodsList) {
              goods.plannedCount = goods.count; // 原始配置数量（日志对比用）
              if (goods.count <= 0) continue;
              // 先按限购收口，再按余额收口
              const already = boughtToday(goods.seq);
              const remainLimit = Math.max(goods.limit - already, 0);
              if (remainLimit < goods.count) {
                limitTrims.push(`${goods.name} ${goods.count}→${Math.max(remainLimit, 0)}（当日已买 ${already}/${goods.limit}）`);
                goods.count = remainLimit;
              }
              if (goods.count <= 0) continue;
              const affordable = goods.cost > 0 ? Math.floor(budgetLeft / goods.cost) : goods.count;
              if (affordable < goods.count) {
                const adjusted = Math.max(affordable, 0);
                trims.push(`${goods.name} ${goods.count}→${adjusted}`);
                goods.count = adjusted;
              }
              budgetLeft -= goods.count * goods.cost;
            }
            if (limitTrims.length > 0) {
              log(`ℹ️ ${name} 按已购/限购收敛购买数量：${limitTrims.join("、")}`, "info");
            }
            if (trims.length > 0) {
              // 下调后的实际总花费（单价不一定能整除余额，故不能直接用 starCount）
              const trimmedCost = goodsList.reduce((sum, g) => sum + g.cost * g.count, 0);
              log(
                `⚠️ ${name} 满天星不足，已按余额下调购买数量：${trims.join("、")}（余额 ${starCount}，调整后消耗 ${trimmedCost}）`,
                "warning",
              );
            }

            const buyableCount = goodsList.reduce((sum, g) => sum + g.count, 0);
            if (buyableCount <= 0) {
              log(`⏭ ${name} 满天星不足或限购已满，本次不购买任何商品，跳过商店阶段`, "warning");
            } else {
              // ★ 购买请求组合：activityId（商店条目 key）+ goodsId（商店自身活动号 * 100 + 序号），
              //   首个成功的组合锁定复用；两个字段各自独立推导，不能混用同一个数（见 buildShopPurchaseCandidates）
              let locked = null; // { activityId, goodsBase }
              const candidatesFor = (seq) =>
                locked
                  ? [{ activityId: locked.activityId, goodsId: buildShopGoodsId(locked.goodsBase, seq) }]
                  : buildShopPurchaseCandidates(actIds.shopId, seq);
              let total = 0;
              let spent = 0; // 本次已消耗满天星（按单价累加，实时判断余额）
              let zeroStreak = 0;
              let budgetExhausted = false; // 实际余额比快照更少 → 结束整个商店阶段
              let firstError = ""; // 首个购买失败原因（便于定位 ID 配错 / 限购 / 货币不足）
              for (const goods of goodsList) {
                if (shouldStop.value || budgetExhausted) break;
                if (goods.count <= 0) {
                  log(
                    `⏭ ${name} ${goods.name}：余额不足或已买满限购，本次不购买（配置 ${goods.plannedCount} 个）`,
                    "info",
                  );
                  continue;
                }
                const unitCost = Number(goods.cost) || 0;
                let bought = 0;
                let reachedLimit = false; // 服务端返回的当日累计次数已达限购
                for (let i = 0; i < goods.count; i++) {
                  if (shouldStop.value) break;
                  // 每轮重新取候选：首个成功组合会在购买过程中被锁定，后续商品/次数直接复用
                  const tryPairs = candidatesFor(goods.seq);
                  // 安全网：理论上数量已按余额下调过，若仍不够说明实际余额少于快照，立即收手
                  if (unitCost > 0 && starCount - spent < unitCost) {
                    budgetExhausted = true;
                    log(
                      `⏭ ${name} 实际余额低于快照（剩余约 ${Math.max(starCount - spent, 0)}，${goods.name} 单价 ${unitCost}/个），提前结束商店阶段`,
                      "warning",
                    );
                    break;
                  }
                  let boughtThis = false;
                  for (const pair of tryPairs) {
                    try {
                      const res = await call(
                        tokenId,
                        "activity_exchange",
                        { activityId: pair.activityId, goodsId: pair.goodsId, quantity: 1 },
                        8000,
                      );
                      locked = {
                        activityId: pair.activityId,
                        goodsBase: Math.floor(pair.goodsId / 100),
                      };
                      // 响应带回当日该商品累计购买次数（record[goodsId]），据此收敛限购
                      const rec
                        = res?.activity?.commonActivityInfo?.[String(actIds.shopId)]?.record
                          || res?.commonActivityInfo?.[String(actIds.shopId)]?.record
                          || null;
                      const doneCount = Number(rec?.[String(pair.goodsId)]);
                      if (Number.isFinite(doneCount) && doneCount >= goods.limit) {
                        reachedLimit = true;
                      }
                      boughtThis = true;
                      break;
                    } catch (e) {
                      // 当前组合不成立 / 限购用尽 / 货币不足，试下一个候选
                      if (!firstError) firstError = `activityId=${pair.activityId} goodsId=${pair.goodsId}: ${(e?.message || "").substring(0, 60)}`;
                    }
                  }
                  if (!boughtThis) break; // 所有候选都失败 → 换下一个商品
                  bought++;
                  total++;
                  spent += unitCost;
                  await safeDelay(cmdDelay);
                  if (reachedLimit) {
                    log(`⏭ ${name} ${goods.name} 当日已买满限购 ${goods.limit}，停止该商品`, "info");
                    break;
                  }
                }
                log(
                  `🛒 ${name} ${goods.name}：购买 ${bought}/${goods.count} 个${
                    goods.count < goods.plannedCount ? `（配置 ${goods.plannedCount}，余额/限购限 ${goods.count}）` : ""
                  }（单价${unitCost}，限购${goods.limit}，共消耗 ${bought * unitCost} 满天星）`,
                  bought > 0 ? "success" : "info",
                );
                zeroStreak = bought === 0 ? zeroStreak + 1 : 0;
                if (zeroStreak >= 2) {
                  log(
                    `⏭ ${name} 连续两个商品无法购买，提前结束商店阶段${firstError ? `（首个错误：${firstError}）` : ""}`,
                    "warning",
                  );
                  break;
                }
              }
              log(
                `🛒 ${name} 商店共购买 ${total} 个（按余额/限购可买 ${buyableCount} 个），消耗 ${spent} 满天星（余额约剩 ${Math.max(starCount - spent, 0)}）`,
                total > 0 ? "success" : "info",
              );
            }
          }
        }

        tokenStatus.value[tokenId] = "completed";
        log(`=== ${name} ${label} 结束 ===`, "success");
      } catch (error) {
        tokenStatus.value[tokenId] = "failed";
        log(
          `❌ ${name} ${label} 出错: ${(error.message || "").substring(0, 100)}`,
          "error",
        );
      } finally {
        currentRunningTokenId.value = null;
        await safeCloseConnection(tokenId);
      }
    }, maxConcurrent);

    isRunning.value = false;
    message?.success?.("胶卷领取结束");
  };

  return { filmClaim, filmShopConfig };
}
