import {
  claimXuanwuRewards,
  buyXuanwuShopGoods,
  DEFAULT_XUANWU_CLAIM_TYPES,
  XUANWU_CLAIM_TYPE_LABELS,
} from "@/utils/xuanwuActivity";
import { getModuleDelayCompat, SINGLE_ACCOUNT_DELAY_MULTIPLIER } from "@/utils/batch/delayManager";

/**
 * 玄武活动奖励领取（批量）
 * 单个账号的执行流程见 @/utils/xuanwuActivity，顺序按抓包：
 * 免费抽奖 → 7天奖励(patchDay 0，每次只领当日一份) → 赐福抽奖(每次执行只抽1次) → 每日任务 → 本期任务 → 通行证(最后) → 累抽奖励(id 1~20) → 多次赐福抽奖(可选，抽到报错停)
 *
 * ★ 并发 / 延迟 / 单账号加速三处口径与其他批量任务保持一致：
 *   - 并发：options.concurrency > 0 时按任务级并发数跑，否则跟随全局 batchSettings.maxActive；
 *          必须显式传给 runStreaming，只靠 batchSettings.maxActive 隐式中继会不生效（表现为串行）
 *   - 延迟：走集中式 delayManager 的「玄武活动领取」模块延迟（延迟设置 → 标准操作分组）
 *   - 单账号加速：仅 1 个账号且开启「单账号加速」时，延迟按倍率缩短（先置位再取延迟，否则倍率不生效）
 */

/**
 * 创建玄武活动任务执行器
 * @param {object} deps - 依赖项（与其他 createTasks* 保持一致）
 * @returns {object} 任务函数集合
 */
export function createTasksXuanwu(deps) {
  const {
    selectedTokens,
    tokens,
    tokenStatus,
    isRunning,
    shouldStop,
    ensureConnection,
    releaseConnectionSlot,
    runStreaming,
    connectionQueue,
    batchSettings,
    tokenStore,
    addLog,
    message,
    currentRunningTokenId,
    getModuleDelay,
  } = deps;

  // 使用集中式延迟管理器（兼容新旧API）
  const _getModuleDelay = (moduleName) => {
    if (getModuleDelay) return getModuleDelay(moduleName);
    return getModuleDelayCompat(moduleName, batchSettings);
  };

  /**
   * 批量领取玄武活动奖励
   * @param {string[]|boolean} [types] 勾选要执行的项（见 XUANWU_CLAIM_TYPE_OPTIONS）；
   *                                   兼容旧签名直接传 isScheduledTask 布尔值
   * @param {object} [options] 执行控制
   * @param {number} [options.concurrency] 并发数；>0 用任务级并发，0/未传跟随全局 batchSettings.maxActive
   */
  const batchXuanwuClaim = async (types, options = {}) => {
    if (selectedTokens.value.length === 0) return;

    // 兼容旧的 batchXuanwuClaim(isScheduledTask) 调用
    const isScheduledTask = types === true;
    // ★ 并发控制：任务级并发优先，否则跟随全局设置
    const concurrency = Number(options?.concurrency) > 0 ? Number(options.concurrency) : 0;
    const maxConcurrent = concurrency > 0 ? concurrency : (batchSettings.maxActive || 5);
    // 未显式传数组（老调用方/老定时任务）时按全部执行；显式传了空数组视为「什么都不领」
    const claimTypes = Array.isArray(types) ? types : DEFAULT_XUANWU_CLAIM_TYPES;
    if (claimTypes.length === 0) {
      addLog({
        time: new Date().toLocaleTimeString(),
        message: "⚠️ 玄武活动奖励领取：未勾选任何领取项，已跳过",
        type: "warning",
      });
      return;
    }
    const claimLabelText = claimTypes.map((t) => XUANWU_CLAIM_TYPE_LABELS[t] || t).join("+");
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `🐢 玄武活动奖励领取：执行【${claimLabelText}】`,
      type: "info",
    });

    isRunning.value = true;
    shouldStop.value = false;

    // ★ 单账号加速：仅 1 个账号 + 设置开启时置位（与其他批量任务同一口径）
    //   注意必须先置位再取延迟，否则 getModuleDelay 读到的还是未加速的值
    const prevSingleMode = batchSettings.singleAccountMode;
    const isSingleAccount = selectedTokens.value.length === 1;
    if (batchSettings.singleAccountSpeedUp && isSingleAccount) {
      batchSettings.singleAccountMode = true;
      const mult = typeof batchSettings.singleAccountMultiplier === "number"
        ? batchSettings.singleAccountMultiplier
        : SINGLE_ACCOUNT_DELAY_MULTIPLIER;
      const only = tokens.value.find((t) => t.id === selectedTokens.value[0]);
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `⚡ ${only?.name || "单账号"} 单账号加速模式（延迟×${mult}）`,
        type: "info",
      });
    }

    // ★ 延迟控制：跟随「延迟设置 → 标准操作」分组里的玄武活动领取模块
    const DELAY = _getModuleDelay("xuanwu");

    addLog({
      time: new Date().toLocaleTimeString(),
      message: `📊 玄武活动奖励领取：共 ${selectedTokens.value.length} 个账号，并发数 ${maxConcurrent}，步骤延迟 ${DELAY}ms`,
      type: "info",
    });

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    const processToken = async (tokenId) => {
      if (shouldStop.value) return;

      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);
      currentRunningTokenId.value = tokenId;

      try {
        addLog({ time: new Date().toLocaleTimeString(), message: `=== 开始领取玄武活动奖励: ${token.name} ===`, type: "info" });
        await ensureConnection(tokenId);

        const stat = await claimXuanwuRewards({
          tokenStore,
          tokenId,
          timeout: batchSettings.defaultCommandTimeout || 5000,
          delayMs: DELAY,
          types: claimTypes,
          addLog: (msg, type) => addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} ${msg}`, type }),
        });

        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 玄武活动领取完成：7天奖励${stat.signDays}份，抽奖${stat.lottery}次，每日${stat.daily.claimed}项，本期${stat.phase.claimed}项，通行证${stat.pass ? "已领" : "未领"}，累抽${stat.lotteryCumulative}档`,
          type: "success",
        });

        // 刷新数据
        try {
          await tokenStore.sendMessageWithPromise(tokenId, "role_getroleinfo", {}, batchSettings.defaultCommandTimeout || 5000);
          await tokenStore.sendMessageWithPromise(tokenId, "activity_get", {}, batchSettings.defaultCommandTimeout || 5000);
        } catch (e) { /* 刷新失败不影响结果 */ }

        tokenStatus.value[tokenId] = "completed";
        addLog({ time: new Date().toLocaleTimeString(), message: `=== ${token.name} 玄武活动奖励领取完成 ===`, type: "success" });
      } catch (e) {
        if (e.message === '用户停止') {
          tokenStatus.value[tokenId] = "stopped";
          return;
        }
        addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 领取玄武活动奖励失败: ${e.message}`, type: "error" });
        tokenStatus.value[tokenId] = "failed";
      } finally {
        tokenStore.closeWebSocketConnection(tokenId);
        releaseConnectionSlot();
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 连接已关闭  (队列: ${connectionQueue.active}/${batchSettings.maxActive})`,
          type: "info",
        });
        currentRunningTokenId.value = null;
      }
    };

    try {
      // ★ 显式传并发数：只靠 batchSettings.maxActive 隐式中继时任务级并发会失效（表现为串行）
      await runStreaming(selectedTokens.value, processToken, concurrency > 0 ? concurrency : undefined);

      // 批量重试失败账号
      const retryMax = batchSettings.defaultRetryCount || 2;
      const retryWait = batchSettings.retryDelay || 60000;
      let failed = selectedTokens.value.filter(id => tokenStatus.value[id] === "failed");
      for (let r = 0; r < retryMax && failed.length > 0; r++) {
        if (shouldStop.value) break;
        addLog({ time: new Date().toLocaleTimeString(), message: `等待${retryWait / 1000}秒后重试 ${failed.length} 个失败账号（第${r + 1}/${retryMax}轮）`, type: "info" });
        await new Promise(r2 => setTimeout(r2, retryWait));
        const cur = [...failed]; failed = [];
        await runStreaming(cur, processToken, concurrency > 0 ? concurrency : undefined);
        cur.forEach(id => { if (tokenStatus.value[id] === "failed") failed.push(id); });
      }
    } finally {
      // 还原单账号加速标志，避免污染后续任务/定时任务
      batchSettings.singleAccountMode = prevSingleMode;
      isRunning.value = false;
      currentRunningTokenId.value = null;
    }

    if (!isScheduledTask) {
      message.success("玄武活动奖励领取完毕");
    }
  };

  /**
   * 批量玄武商店购买（玄武商店第一层 + 宝库，统一走 activity_exchange）
   * @param {Array<{goodsId:number, quantity:number}>} [items] 要购买的商品（goodsId 见 XUANWU_SHOP_GOODS）
   * @param {object} [options] 执行控制
   * @param {number} [options.concurrency] 并发数；>0 用任务级并发，0/未传跟随全局 batchSettings.maxActive
   */
  const batchXuanwuShopBuy = async (items, options = {}) => {
    if (selectedTokens.value.length === 0) return;

    const concurrency = Number(options?.concurrency) > 0 ? Number(options.concurrency) : 0;
    const maxConcurrent = concurrency > 0 ? concurrency : (batchSettings.maxActive || 5);
    const buyItems = (Array.isArray(items) ? items : []).filter((it) => it && it.goodsId);
    if (buyItems.length === 0) {
      addLog({
        time: new Date().toLocaleTimeString(),
        message: "⚠️ 玄武商店购买：未勾选任何商品，已跳过",
        type: "warning",
      });
      return;
    }
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `🛒 玄武商店购买：${buyItems.length} 个商品（每账号相同清单）`,
      type: "info",
    });

    isRunning.value = true;
    shouldStop.value = false;

    // ★ 单账号加速：仅 1 个账号 + 设置开启时置位（与其他批量任务同一口径）
    const prevSingleMode = batchSettings.singleAccountMode;
    const isSingleAccount = selectedTokens.value.length === 1;
    if (batchSettings.singleAccountSpeedUp && isSingleAccount) {
      batchSettings.singleAccountMode = true;
      const mult = typeof batchSettings.singleAccountMultiplier === "number"
        ? batchSettings.singleAccountMultiplier
        : SINGLE_ACCOUNT_DELAY_MULTIPLIER;
      const only = tokens.value.find((t) => t.id === selectedTokens.value[0]);
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `⚡ ${only?.name || "单账号"} 单账号加速模式（延迟×${mult}）`,
        type: "info",
      });
    }

    // ★ 延迟控制：与玄武领取共用「玄武活动领取」模块延迟
    const DELAY = _getModuleDelay("xuanwu");

    addLog({
      time: new Date().toLocaleTimeString(),
      message: `📊 玄武商店购买：共 ${selectedTokens.value.length} 个账号，并发数 ${maxConcurrent}，商品间隔 ${DELAY}ms`,
      type: "info",
    });

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    const processToken = async (tokenId) => {
      if (shouldStop.value) return;

      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);
      currentRunningTokenId.value = tokenId;

      try {
        addLog({ time: new Date().toLocaleTimeString(), message: `=== 开始玄武商店购买: ${token.name} ===`, type: "info" });
        await ensureConnection(tokenId);

        const stat = await buyXuanwuShopGoods({
          tokenStore,
          tokenId,
          timeout: batchSettings.defaultCommandTimeout || 5000,
          delayMs: DELAY,
          goods: buyItems,
          addLog: (msg, type) => addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} ${msg}`, type }),
        });

        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 玄武商店购买完成：成功${stat.bought}件，跳过${stat.skipped}件，失败${stat.failed}件`,
          type: "success",
        });

        // 刷新数据
        try {
          await tokenStore.sendMessageWithPromise(tokenId, "role_getroleinfo", {}, batchSettings.defaultCommandTimeout || 5000);
          await tokenStore.sendMessageWithPromise(tokenId, "activity_get", {}, batchSettings.defaultCommandTimeout || 5000);
        } catch (e) { /* 刷新失败不影响结果 */ }

        tokenStatus.value[tokenId] = "completed";
        addLog({ time: new Date().toLocaleTimeString(), message: `=== ${token.name} 玄武商店购买完成 ===`, type: "success" });
      } catch (e) {
        if (e.message === '用户停止') {
          tokenStatus.value[tokenId] = "stopped";
          return;
        }
        addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 玄武商店购买失败: ${e.message}`, type: "error" });
        tokenStatus.value[tokenId] = "failed";
      } finally {
        tokenStore.closeWebSocketConnection(tokenId);
        releaseConnectionSlot();
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 连接已关闭  (队列: ${connectionQueue.active}/${batchSettings.maxActive})`,
          type: "info",
        });
        currentRunningTokenId.value = null;
      }
    };

    try {
      await runStreaming(selectedTokens.value, processToken, concurrency > 0 ? concurrency : undefined);

      // 批量重试失败账号
      const retryMax = batchSettings.defaultRetryCount || 2;
      const retryWait = batchSettings.retryDelay || 60000;
      let failed = selectedTokens.value.filter(id => tokenStatus.value[id] === "failed");
      for (let r = 0; r < retryMax && failed.length > 0; r++) {
        if (shouldStop.value) break;
        addLog({ time: new Date().toLocaleTimeString(), message: `等待${retryWait / 1000}秒后重试 ${failed.length} 个失败账号（第${r + 1}/${retryMax}轮）`, type: "info" });
        await new Promise(r2 => setTimeout(r2, retryWait));
        const cur = [...failed]; failed = [];
        await runStreaming(cur, processToken, concurrency > 0 ? concurrency : undefined);
        cur.forEach(id => { if (tokenStatus.value[id] === "failed") failed.push(id); });
      }
    } finally {
      // 还原单账号加速标志，避免污染后续任务/定时任务
      batchSettings.singleAccountMode = prevSingleMode;
      isRunning.value = false;
      currentRunningTokenId.value = null;
    }

    message.success("玄武商店购买完毕");
  };

  return { batchXuanwuClaim, batchXuanwuShopBuy };
}
