/**
 * 玄武活动（战令）奖励一键领取
 *
 * 全部命令与参数均来自抓包（玄武活动抓包数据）：
 *   1. activity_commonbuygoods     { goodsId: 26091941 }                 领取免费抽奖
 *   2. activity_claimsignreward    { activityId: 2609195, patchDay: 0 }   领取7天奖励（每天一份，只领当日那份，不逐天循环）
 *   3. activity_lottery            { times: 1 }                          玄武赐福抽奖（每次执行只抽一次）
 *   4. activity_warordertaskclaim  { actId: 2609191, missionId }         领取每日任务（每天可重复领）
 *   5. activity_warordertaskclaim  { actId: 2609191, missionId }         领取本期任务（每项只能领一次）
 *   6. activity_warorderrewardclaim{ actId: 2609191 }                    领取玄武通行证（放最后，等前面奖励入账后再领）
 *   7. activity_claimlotterycumulative { id: 1~20 }                      领取累抽奖励（累计抽奖次数达标奖励，逐档领取）
 *   8. activity_lottery            { times: 1 }                          多次赐福抽奖（默认不勾选，重复抽取直到报错停止）
 *
 * 单账号与批量任务共用本模块，避免两处各写一份导致命令参数漂移。
 */

/** 玄武战令活动ID（每日任务 / 本期任务 / 通行证） */
export const XUANWU_ACT_ID = 2609191;

/** 玄武7天签到奖励活动ID */
export const XUANWU_SIGN_ACT_ID = 2609195;

/** 玄武免费抽奖商品ID */
export const XUANWU_FREE_GOODS_ID = 26091941;

/** 玄武累抽奖励档位ID（累计抽奖次数达标奖励，2026-09-24 抓包确认档位为 id 1~20，此前 11~20 档从未领取） */
export const XUANWU_CUMULATIVE_LOTTERY_IDS = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
  11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
];

/** 玄武商店（第一层）活动ID（2026-09-24 抓包确认） */
export const XUANWU_SHOP_ACT_ID = 2609193;

/** 玄武宝库活动ID（2026-09-24 抓包确认，彩玉在宝库购买） */
export const XUANWU_TREASURE_ACT_ID = 2609196;

/** 玄武商店购买所需消耗的玄武道具ID（背包 items 里的 5285，1个道具可购买1次） */
export const XUANWU_COST_ITEM_ID = 5285;

/**
 * 玄武商店可购买商品（goodsId / activityId 均来自 2026-09-24 抓包，命令统一走 activity_exchange）：
 *   商店第一层（activityId 2609193）：白玉×5000 / 饼干×5000（限购10），复活丹×1（限购1）
 *   宝库（activityId 2609196）：彩玉×10（限购10）
 * maxCount = 限购次数；defaultCount = 弹窗/定时任务里的默认购买次数
 * costItemId = 该商品消耗背包里哪个道具（饼干消耗玄武道具 5285，1个换1次），未配置则不校验背包
 * priority = 购买优先级（数字越小越先买）；未配置的商品保持原有顺序排在已配置商品之后
 */
export const XUANWU_SHOP_GOODS = [
  { goodsId: 260919301, activityId: XUANWU_SHOP_ACT_ID, name: "白玉×5000", maxCount: 10, defaultCount: 10, defaultSelected: false },
  { goodsId: 260919302, activityId: XUANWU_SHOP_ACT_ID, name: "饼干×5000", maxCount: 10, defaultCount: 10, defaultSelected: true, costItemId: XUANWU_COST_ITEM_ID },
  { goodsId: 260919303, activityId: XUANWU_SHOP_ACT_ID, name: "复活丹×1", maxCount: 1, defaultCount: 1, defaultSelected: true, priority: 0 },
  { goodsId: 260919602, activityId: XUANWU_TREASURE_ACT_ID, name: "彩玉×10", maxCount: 10, defaultCount: 1, defaultSelected: true },
];

/**
 * 玄武7天奖励的奖励说明（抓包注释，仅供展示参考）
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

/** 每日任务（每天可重复领） */
export const XUANWU_DAILY_MISSIONS = [
  { missionId: 260919101, name: "登录游戏" },
  { missionId: 260919102, name: "进行竞技场战斗" },
  { missionId: 260919103, name: "进行一次钓鱼" },
  { missionId: 260919104, name: "开启10个宝箱" },
  { missionId: 260919105, name: "玄武赐福抽奖一次" },
  { missionId: 260919106, name: "挑战咸王考验" },
];

/** 本期任务（每项只能领一次） */
export const XUANWU_PHASE_MISSIONS = [
  { missionId: 260919141, name: "领取1000金砖" },
  { missionId: 260919142, name: "领取5000金砖" },
  { missionId: 260919143, name: "领取10000金砖" },
  { missionId: 260919144, name: "进行6次竞技场战斗" },
  { missionId: 260919145, name: "进行12次竞技场战斗" },
  { missionId: 260919146, name: "进行18次竞技场战斗" },
  { missionId: 260919147, name: "收取3个盐罐" },
  { missionId: 260919148, name: "收取6个盐罐" },
  { missionId: 260919149, name: "收取9个盐罐" },
  { missionId: 260919150, name: "5次玄武赐福抽奖" },
  { missionId: 260919151, name: "10次玄武赐福抽奖" },
  { missionId: 260919152, name: "15次玄武赐福抽奖" },
  { missionId: 260919153, name: "20次玄武赐福抽奖" },
  { missionId: 260919154, name: "30次玄武赐福抽奖" },
  { missionId: 260919155, name: "40次玄武赐福抽奖" },
  { missionId: 260919156, name: "50次玄武赐福抽奖" },
  { missionId: 260919157, name: "65次玄武赐福抽奖" },
  { missionId: 260919158, name: "80次玄武赐福抽奖" },
  { missionId: 260919159, name: "90次玄武赐福抽奖" },
  { missionId: 260919160, name: "100次玄武赐福抽奖" },
  { missionId: 260919170, name: "完成一次盐场/夺旗赛" },
  { missionId: 260919171, name: "5次高级钓鱼" },
  { missionId: 260919172, name: "10次高级钓鱼" },
  { missionId: 260919173, name: "15次高级钓鱼" },
];

/**
 * 玄武活动可勾选项（UI 勾选框、定时任务配置、执行口径共用同一份定义）
 */
export const XUANWU_CLAIM_TYPE_OPTIONS = [
  { label: "免费抽奖", value: "free" },
  { label: "7天奖励", value: "sign" },
  { label: "赐福抽奖", value: "lottery" },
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
 * 玄武累抽奖励特有的「可跳过」错误（未放进公共 isBenignError，避免其它命令把真正的未知错误一起吞掉）：
 * 11700040=累抽次数未达标；200120=当前档位已领取过（两者服务器文案均为「未知错误」）
 */
const isCumulativeBenignError = (msg) => {
  const s = String(msg || "");
  return s.includes("11700040") || s.includes("200120") || isBenignError(s);
};

/**
 * 按步骤领取一类任务奖励
 * @returns {{claimed: number, skipped: number}}
 */
const claimMissionGroup = async ({ tokenStore, tokenId, missions, timeout, delayMs, addLog, groupName }) => {
  let claimed = 0;
  let skipped = 0;
  for (const m of missions) {
    try {
      await tokenStore.sendMessageWithPromise(
        tokenId,
        "activity_warordertaskclaim",
        { actId: XUANWU_ACT_ID, missionId: m.missionId },
        timeout,
      );
      claimed++;
      addLog?.(`✅ 玄武${groupName}【${m.name}】领取成功`, "success");
    } catch (e) {
      if (isBenignError(e?.message)) {
        skipped++;
        continue;
      }
      addLog?.(`⚠️ 玄武${groupName}【${m.name}】领取失败: ${e.message}`, "warning");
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
 * @returns {Promise<{free:boolean, signDays:number, signSkipped:number, lottery:number, daily:Object, phase:Object, pass:boolean, lotteryCumulative:number（成功领取的累抽档数）}>}
 */
export const claimXuanwuRewards = async ({
  tokenStore,
  tokenId,
  addLog = null,
  timeout = 5000,
  delayMs = 300,
  types = null,
}) => {
  // 未显式传数组（老调用方）时按全部执行；显式传了空数组视为「什么都不领」
  const typeSet = new Set(Array.isArray(types) ? types : DEFAULT_XUANWU_CLAIM_TYPES);
  const should = (t) => typeSet.has(t);

  const result = {
    free: false,
    signDays: 0,
    signSkipped: 0,
    lottery: 0,
    daily: { claimed: 0, skipped: 0 },
    phase: { claimed: 0, skipped: 0 },
    pass: false,
    lotteryCumulative: 0,
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // 1. 领取免费抽奖
  if (should("free")) {
    try {
      await tokenStore.sendMessageWithPromise(
        tokenId,
        "activity_commonbuygoods",
        { goodsId: XUANWU_FREE_GOODS_ID, num: 1 },
        timeout,
      );
      result.free = true;
      addLog?.("✅ 玄武免费抽奖已领取", "success");
    } catch (e) {
      if (isBenignError(e?.message)) {
        addLog?.("ℹ️ 玄武免费抽奖已领取过", "info");
      } else {
        addLog?.(`⚠️ 玄武免费抽奖领取失败: ${e.message}`, "warning");
      }
    }
    await sleep(delayMs);
  }

  // 2. 领取7天奖励：每次执行只领「当日那一份」，命令固定 patchDay: 0（服务器按当前签到天数发放）
  //    不再逐天循环 0~6 —— 抓包里客户端每天发的都是 patchDay: 0，patchDay 1~6 会被判为未达成（200020）
  if (should("sign")) {
    try {
      await tokenStore.sendMessageWithPromise(
        tokenId,
        "activity_claimsignreward",
        { activityId: XUANWU_SIGN_ACT_ID, patchDay: 0 },
        timeout,
      );
      result.signDays++;
      addLog?.("✅ 玄武7天奖励已领取（今日份）", "success");
    } catch (e) {
      const signErrMsg = String(e?.message || "");
      // 200020：今日份未达成（还没到 / 已过），已领取类同理，均按「跳过」处理，不算失败
      if (signErrMsg.includes("200020") || isBenignError(signErrMsg)) {
        result.signSkipped++;
        addLog?.("ℹ️ 玄武7天奖励今日已领取或暂不可领，跳过", "info");
      } else {
        addLog?.(`⚠️ 玄武7天奖励领取失败: ${e.message}`, "warning");
      }
    }
    addLog?.(
      result.signDays > 0
        ? "📅 玄武7天奖励：今日份已领取"
        : "ℹ️ 玄武7天奖励暂无可领取",
      result.signDays > 0 ? "success" : "info",
    );
    await sleep(delayMs);
  }

  // 3. 玄武赐福抽奖（每次执行只抽一次，剩余次数下轮再抽）
  if (should("lottery")) {
    await sleep(delayMs);
    try {
      await tokenStore.sendMessageWithPromise(tokenId, "activity_lottery", { times: 1 }, timeout);
      result.lottery = 1;
      addLog?.("🎁 玄武赐福抽奖成功 1 次", "success");
    } catch {
      // 次数用尽 / 无道具，跳过
      addLog?.("ℹ️ 玄武赐福抽奖无可抽取次数", "info");
    }
  }

  // 4. 领取每日任务（每天可重复领）
  if (should("daily")) {
    result.daily = await claimMissionGroup({
      tokenStore, tokenId, missions: XUANWU_DAILY_MISSIONS, timeout, delayMs, addLog, groupName: "每日任务",
    });
    addLog?.(`📋 玄武每日任务：成功${result.daily.claimed}项，跳过${result.daily.skipped}项`, "success");
    await sleep(delayMs);
  }

  // 5. 领取本期任务（每项只能领一次）
  if (should("phase")) {
    result.phase = await claimMissionGroup({
      tokenStore, tokenId, missions: XUANWU_PHASE_MISSIONS, timeout, delayMs, addLog, groupName: "本期任务",
    });
    addLog?.(`🏅 玄武本期任务：成功${result.phase.claimed}项，跳过${result.phase.skipped}项`, "success");
  }

  // 6. 领取玄武通行证（放最后：等前面任务奖励入账后再领，避免档位未达标）
  if (should("pass")) {
    await sleep(delayMs);
    try {
      await tokenStore.sendMessageWithPromise(
        tokenId,
        "activity_warorderrewardclaim",
        { actId: XUANWU_ACT_ID },
        timeout,
      );
      result.pass = true;
      addLog?.("✅ 玄武通行证奖励已领取", "success");
    } catch (e) {
      if (isBenignError(e?.message)) {
        addLog?.("ℹ️ 玄武通行证暂无可领取奖励", "info");
      } else {
        addLog?.(`⚠️ 玄武通行证奖励领取失败: ${e.message}`, "warning");
      }
    }
  }

  // 7. 领取累抽奖励（累计抽奖次数达标奖励，按档位 id 1~10 逐档领取）
  if (should("lotteryCumulative")) {
    await sleep(delayMs);
    for (const cumId of XUANWU_CUMULATIVE_LOTTERY_IDS) {
      try {
        await tokenStore.sendMessageWithPromise(tokenId, "activity_claimlotterycumulative", { id: cumId }, timeout);
        result.lotteryCumulative++;
        addLog?.(`✅ 玄武累抽奖励【第${cumId}档】领取成功`, "success");
      } catch (e) {
        const cumErrMsg = String(e?.message || "");
        // 11700040：累抽次数未达标；200120：当前档位已领取过（服务器文案均为「未知错误」）
        // 两者均按「跳过」处理，不算失败也不打断后续档位
        if (!isCumulativeBenignError(cumErrMsg)) {
          addLog?.(`⚠️ 玄武累抽奖励【第${cumId}档】领取失败: ${e.message}`, "warning");
        }
      }
      if (delayMs > 0) await sleep(delayMs);
    }
    addLog?.(
      result.lotteryCumulative > 0
        ? `✅ 玄武累抽奖励已领取 ${result.lotteryCumulative} 档`
        : "ℹ️ 玄武累抽奖励未达标或暂无可领取，跳过",
      result.lotteryCumulative > 0 ? "success" : "info",
    );
  }

  // 8. 多次赐福抽奖（默认不勾选：重复抽取直到报错停止，一次把剩余次数抽干）
  if (should("lotteryMulti")) {
    await sleep(delayMs);
    let multi = 0;
    for (let i = 0; i < 300; i++) {
      try {
        await tokenStore.sendMessageWithPromise(tokenId, "activity_lottery", { times: 1 }, timeout);
        multi++;
      } catch {
        // 抓包逻辑：抽到报错即停止（次数用尽 / 无道具）
        break;
      }
      await sleep(delayMs);
    }
    result.lottery += multi;
    if (multi > 0) {
      addLog?.(`🎁 玄武多次赐福抽奖完成：${multi} 次`, "success");
    } else {
      addLog?.("ℹ️ 玄武多次赐福抽奖无可抽取次数", "info");
    }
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

  // 按商品优先级排序：配置了 priority 的先买（复活丹优先），未配置的保持原相对顺序
  const priorityOf = (goodsId) => {
    const entry = XUANWU_SHOP_GOODS.find((x) => x.goodsId === goodsId);
    return Number.isFinite(entry?.priority) ? entry.priority : Number.MAX_SAFE_INTEGER;
  };
  const orderedGoods = [...goods].sort(
    (a, b) => priorityOf(a.goodsId) - priorityOf(b.goodsId),
  );

  for (const g of orderedGoods) {
    const entry = XUANWU_SHOP_GOODS.find((x) => x.goodsId === g.goodsId);
    const name = entry?.name || `商品${g.goodsId}`;
    const activityId = entry?.activityId;
    let quantity = Math.max(1, Math.min(Number(g.quantity) || 1, entry?.maxCount || 99));

    if (!activityId) {
      result.failed++;
      addLog?.(`⚠️ 玄武商店【${name}】未知的商品配置，已跳过`, "warning");
      continue;
    }

    // 配置了消耗道具的商品（如饼干消耗玄武道具 5285）：先按背包数量裁剪本次购买次数
    if (entry?.costItemId) {
      const owned = await getBagItemCount({ tokenStore, tokenId, itemId: entry.costItemId, timeout });
      if (owned <= 0) {
        result.skipped++;
        addLog?.(`ℹ️ 玄武商店【${name}】背包无玄武道具(ID:${entry.costItemId})，跳过`, "info");
        continue;
      }
      if (quantity > owned) {
        addLog?.(`ℹ️ 玄武商店【${name}】设置 x${quantity}，背包玄武道具仅 ${owned} 个，按 ${owned} 个购买`, "info");
        quantity = owned;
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
        addLog?.(`✅ 玄武商店【${name}】购买成功 x${tryQty}`, "success");
        done = true;
      } catch (e) {
        // 3200030：该商品当前已购买（服务器文案为「未知错误」），按跳过处理，不再降级重试
        if (String(e?.message || "").includes("3200030")) {
          result.skipped++;
          addLog?.(`ℹ️ 玄武商店【${name}】当前已购买，跳过`, "info");
          break;
        }
        if (tryQty > 1) {
          // 数量买不下（道具不足或已达限购），降一档继续尝试
          addLog?.(`ℹ️ 玄武商店【${name}】x${tryQty} 购买失败（${e?.message || "未知错误"}），降为 x${tryQty - 1} 重试`, "info");
          tryQty -= 1;
          if (delayMs > 0) await sleep(delayMs);
          continue;
        }
        if (isBenignError(e?.message)) {
          // 已购买（限购达上限）/ 货币不足，均按「跳过」处理，不算失败
          result.skipped++;
          addLog?.(`ℹ️ 玄武商店【${name}】已达限购或货币不足，跳过`, "info");
        } else {
          result.failed++;
          addLog?.(`⚠️ 玄武商店【${name}】购买失败: ${e.message}`, "warning");
        }
        break;
      }
    }

    if (delayMs > 0) await sleep(delayMs);
  }

  return result;
};
