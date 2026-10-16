/**
 * 胶卷活动（相片）领取类任务
 * 包含: filmClaim
 *
 * 抓包来源（2026-10-16）：
 *   1. activity_warordertaskclaim { actId: 2610169, missionId: 261016901 ~ 261016910 }  领取任务奖励
 *   2. activity_photo             { activityId: 2610168, num: 10, pieceId: 11 }          放入胶卷（消耗胶卷 5290）
 *   3. activity_claimphotoreward  { activityId: 2610168, pieceId: 11 }                  出片领奖（产出满天星 5293）
 *   4. activity_exchange          { activityId: 2610162, goodsId: 2610162xx, quantity: 1 } 胶卷商店（消耗满天星 5293）
 *
 * 活动 ID 编排：服务端活动 ID = yymmdd(6 位) + 当天槽位（1~2 位，字符串拼接，不是数值运算）。
 *   2026-10-16 activity_get.commonActivityInfo = { 2610161, 2610165, 2610166, 2610167, 26101610, 26101611 }
 *   → maxKey = 26101611 = 商店条目（日期前缀 261016 + 槽位 11）
 *   → 任务 actId       = 前缀 + (槽位 - 2) = 2610169
 *   → 相片 activityId  = 前缀 + (槽位 - 3) = 2610168
 *   → missionId = actId * 100 + 任务序号（与玄武战令 activity_warordertaskclaim 完全一致）
 *   → 商店 goodsId = 商店 activityId * 100 + 两位商品序号（与消耗活动/玄武商店一致）
 *   推导结果写入日志便于核对；商店 activityId 提供两个候选，首个购买成功即锁定复用。
 */

import { getModuleDelayCompat } from "@/utils/batch/delayManager";
import { extractActivityMap } from "@/utils/consumeActivityManager";

/** 道具 ID：胶卷（放入相片消耗） / 满天星（胶卷商店消耗） */
const FILM_ITEM_ID = 5290;
const STAR_ITEM_ID = 5293;

/** 相片槽位 id（抓包固定为 11） */
const PHOTO_PIECE_ID = 11;

/** 放入胶卷单批数量（抓包 num = 10） */
const PHOTO_BATCH = 10;

/** 任务奖励 missionId 的当日序号（抓包 1~10） */
const TASK_MISSION_SEQ = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** 商店商品：末位序号 + 限购数（抓包 2026-10-16） */
const SHOP_GOODS = [
  { seq: 11, limit: 5, name: "斑点蛋" },
  { seq: 12, limit: 20, name: "成长饼干" },
  { seq: 13, limit: 10, name: "幻彩灵果" },
  { seq: 14, limit: 50, name: "白玉" },
  { seq: 15, limit: 50, name: "彩玉" },
  { seq: 16, limit: 10, name: "灵贝" },
  { seq: 17, limit: 5, name: "珍珠" },
];

/**
 * 「胶卷领取」可勾选子项（手动执行弹窗与定时任务配置卡片共用同一份定义）
 * ⚠️ 数组顺序 = 实际执行顺序：领取任务奖励 → 放入胶卷 → 出片领奖 → 胶卷商店
 */
export const FILM_CLAIM_ITEMS = [
  { key: "taskReward", label: "领取任务奖励" },
  { key: "putIn", label: "放入胶卷" },
  { key: "claimPhoto", label: "出片领奖" },
  { key: "shop", label: "胶卷商店(消耗满天星)" },
];

/**
 * 从 activity_get 响应推导当天三个活动 ID
 * @param {Object} activityRes activity_get 响应（完整 body 或 activity 子对象均可）
 * @returns {{ shopId:number|null, taskActId:number|null, photoActId:number|null, maxKey:number|null, prefix:string|null }}
 */
export function deriveFilmActIds(activityRes) {
  const empty = { shopId: null, taskActId: null, photoActId: null, maxKey: null, prefix: null };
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
  };
}

/**
 * 商店 activityId 候选（按顺序尝试，首个成功即锁定后续复用）：
 *   ① 抓包规律：商店 activityId = shopId 去末位 + 1（26101611 → 2610162）
 *   ② shopId 本身（服务端若直接用 commonActivityInfo 最大 key 作 activityId）
 */
export function buildShopActivityIdCandidates(shopId) {
  const derived = Number(String(shopId).slice(0, -1)) + 1;
  return derived === shopId ? [shopId] : [derived, shopId];
}

/**
 * 商店商品 ID：与消耗活动 / 玄武商店一致，goodsId = activityId * 100 + 两位序号
 * 例：activityId 2610162 + 序号 11 → 261016211
 */
export function buildShopGoodsId(shopActivityId, seq) {
  return Number(`${shopActivityId}${String(seq).padStart(2, "0")}`);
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

  const _delay = () => Math.max(getModuleDelayCompat("default", batchSettings), 500);

  const call = (tokenId, cmd, params = {}, timeout = 8000) =>
    tokenStore.sendMessageWithPromise(tokenId, cmd, params, timeout);

  /** 读取角色数据（优先缓存，回退请求） */
  const getRole = async (tokenId) => {
    const pickRole = (raw) => raw?.role || raw || null;
    let role = pickRole(tokenStore.getTokenGameData(tokenId)?.roleInfo);
    if (!role) {
      try {
        const res = await tokenStore.sendGetRoleInfo(tokenId);
        role = pickRole(res) || pickRole(tokenStore.getTokenGameData(tokenId)?.roleInfo);
      } catch {
        // 忽略，调用方按 0 处理
      }
    }
    return role || null;
  };

  /** 读取背包道具数量（兼容键名 number/string 与 quantity/num/count 字段） */
  const getItemCount = (role, itemId) => {
    const items = role?.items || {};
    const node = items[String(itemId)] ?? items[itemId];
    return Number(node?.quantity ?? node?.num ?? node?.count ?? 0);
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
   * @param {Object} options { label, selectedItems }
   */
  const filmClaim = async (options = {}) => {
    const { label = "胶卷领取", selectedItems = null } =
      options && typeof options === "object" ? options : {};

    // 勾选执行：未传（老调用方/老定时任务）时默认全选
    const items =
      Array.isArray(selectedItems) && selectedItems.length > 0
        ? selectedItems.filter((k) => FILM_CLAIM_ITEMS.some((it) => it.key === k))
        : FILM_CLAIM_ITEMS.map((it) => it.key);
    if (items.length === 0) {
      message?.warning?.("请至少勾选一个胶卷领取项");
      return;
    }
    const has = (key) => items.includes(key);

    if (selectedTokens.value.length === 0) return;

    isRunning.value = true;
    shouldStop.value = false;
    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    const itemLabels = items.map(
      (k) => FILM_CLAIM_ITEMS.find((it) => it.key === k)?.label || k,
    );
    log(`🎞 === ${label} 开始（勾选：${itemLabels.join("、")}）===`);

    await runStreaming(selectedTokens.value, async (tokenId) => {
      if (shouldStop.value) return;

      tokenStatus.value[tokenId] = "running";
      currentRunningTokenId.value = tokenId;
      const token = tokens.value.find((t) => t.id === tokenId);
      const name = token?.name || tokenId;
      let putBatches = 0; // 放入胶卷的批次数（决定出片尝试次数）

      try {
        log(`=== ${label}: ${name} ===`);
        await ensureConnection(tokenId);

        // ① 推导当天活动 ID
        let actIds = { shopId: null, taskActId: null, photoActId: null, maxKey: null };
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
          let skip = 0;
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
              await safeDelay(_delay());
            } catch {
              skip++; // 已领取 / 未达成，均按跳过处理
            }
          }
          log(
            `📋 ${name} 任务奖励：领取成功 ${ok} 项，跳过 ${skip} 项`,
            ok > 0 ? "success" : "info",
          );
        }

        // ③ 放入胶卷（按背包胶卷数量 5290 分批放入）
        if (has("putIn")) {
          const role = await getRole(tokenId);
          const filmCount = getItemCount(role, FILM_ITEM_ID);
          if (filmCount <= 0) {
            log(`⏭ ${name} 背包无胶卷(${FILM_ITEM_ID})，跳过放入`, "warning");
          } else {
            log(`🎞 ${name} 胶卷库存：${filmCount}`);
            const batches = Math.floor(filmCount / PHOTO_BATCH);
            const rest = filmCount % PHOTO_BATCH;
            let put = 0;
            for (let i = 0; i < batches && !shouldStop.value; i++) {
              try {
                await call(
                  tokenId,
                  "activity_photo",
                  { activityId: actIds.photoActId, num: PHOTO_BATCH, pieceId: PHOTO_PIECE_ID },
                  10000,
                );
                put += PHOTO_BATCH;
                putBatches++;
                log(`🎞 ${name} 放入胶卷：${put}/${filmCount}`, "info");
                await safeDelay(_delay());
              } catch (e) {
                log(`⚠️ ${name} 放入胶卷中断: ${(e.message || "").substring(0, 60)}`, "warning");
                break;
              }
            }
            if (rest > 0 && !shouldStop.value) {
              try {
                await call(
                  tokenId,
                  "activity_photo",
                  { activityId: actIds.photoActId, num: rest, pieceId: PHOTO_PIECE_ID },
                  10000,
                );
                put += rest;
                putBatches++;
                log(`🎞 ${name} 放入胶卷：${put}/${filmCount}`, "info");
              } catch {
                // 余数放入失败忽略
              }
            }
          }
        }

        // ④ 出片领奖（每次放入后出一次片）
        if (has("claimPhoto")) {
          const maxTry = putBatches > 0 ? putBatches : 1;
          let claimed = 0;
          for (let i = 0; i < maxTry && !shouldStop.value; i++) {
            try {
              await call(
                tokenId,
                "activity_claimphotoreward",
                { activityId: actIds.photoActId, pieceId: PHOTO_PIECE_ID },
                8000,
              );
              claimed++;
              await safeDelay(_delay());
            } catch {
              break; // 无可领取，停止
            }
          }
          log(`📸 ${name} 出片领奖：${claimed} 次`, claimed > 0 ? "success" : "info");
        }

        // ⑤ 胶卷商店（消耗满天星 5293 按限购购买）
        if (has("shop")) {
          const role = await getRole(tokenId);
          const starCount = getItemCount(role, STAR_ITEM_ID);
          if (starCount <= 0) {
            log(`⏭ ${name} 无满天星(${STAR_ITEM_ID})，跳过商店购买`, "warning");
          } else {
            log(`🛒 ${name} 满天星库存：${starCount}`);
            const shopCandidates = buildShopActivityIdCandidates(actIds.shopId);
            let shopActivityId = null; // 首个成功购买后锁定，后续商品复用
            let total = 0;
            let zeroStreak = 0;
            for (const goods of SHOP_GOODS) {
              if (shouldStop.value) break;
              const tryActIds = shopActivityId != null ? [shopActivityId] : shopCandidates;
              let bought = 0;
              for (let i = 0; i < goods.limit; i++) {
                if (shouldStop.value) break;
                let boughtThis = false;
                for (const actId of tryActIds) {
                  try {
                    await call(
                      tokenId,
                      "activity_exchange",
                      { activityId: actId, goodsId: buildShopGoodsId(actId, goods.seq), quantity: 1 },
                      8000,
                    );
                    shopActivityId = actId;
                    boughtThis = true;
                    break;
                  } catch {
                    // 当前候选 activityId 不成立或限购用尽/货币不足，试下一个候选
                  }
                }
                if (!boughtThis) break; // 所有候选都失败 → 换下一个商品
                bought++;
                total++;
                await safeDelay(_delay());
              }
              log(
                `🛒 ${name} ${goods.name}(限购${goods.limit})：购买 ${bought} 个`,
                bought > 0 ? "success" : "info",
              );
              zeroStreak = bought === 0 ? zeroStreak + 1 : 0;
              if (zeroStreak >= 2) {
                log(`⏭ ${name} 连续两个商品无法购买（货币不足或限购用尽），提前结束商店阶段`, "warning");
                break;
              }
            }
            log(`🛒 ${name} 商店共购买 ${total} 个`, "success");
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
    });

    isRunning.value = false;
    message?.success?.("胶卷领取结束");
  };

  return { filmClaim };
}
