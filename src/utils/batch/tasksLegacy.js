/**
 * 功法类任务
 * 包含: batchLegacyClaim, batchLegacyGiftSendEnhanced
 */

import { getModuleDelayCompat } from "@/utils/batch/delayManager";

/**
 * 功法残卷赠送/接收上限配置 (LegacyGiftConf)
 * 根据VIP等级决定每日赠送上限(giftLegacyMax)和接收上限(receiveLegacyMax)
 * 数据来源: gf.json
 */
const LegacyGiftConf = [
  { vipLevel: 0,  giftDustMax: 0,    receiveDustMax: 0,     giftLegacyMax: 0,    receiveLegacyMax: 25 },
  { vipLevel: 1,  giftDustMax: 0,    receiveDustMax: 1000,  giftLegacyMax: 0,    receiveLegacyMax: 30 },
  { vipLevel: 2,  giftDustMax: 0,    receiveDustMax: 2000,  giftLegacyMax: 0,    receiveLegacyMax: 35 },
  { vipLevel: 3,  giftDustMax: 0,    receiveDustMax: 3000,  giftLegacyMax: 0,    receiveLegacyMax: 40 },
  { vipLevel: 4,  giftDustMax: 0,    receiveDustMax: 4000,  giftLegacyMax: 0,    receiveLegacyMax: 45 },
  { vipLevel: 5,  giftDustMax: 0,    receiveDustMax: 5000,  giftLegacyMax: 500,  receiveLegacyMax: 50 },
  { vipLevel: 6,  giftDustMax: 0,    receiveDustMax: 6000,  giftLegacyMax: 600,  receiveLegacyMax: 50 },
  { vipLevel: 7,  giftDustMax: 0,    receiveDustMax: 7000,  giftLegacyMax: 700,  receiveLegacyMax: 50 },
  { vipLevel: 8,  giftDustMax: 0,    receiveDustMax: 8000,  giftLegacyMax: 800,  receiveLegacyMax: 50 },
  { vipLevel: 9,  giftDustMax: 0,    receiveDustMax: 9000,  giftLegacyMax: 900,  receiveLegacyMax: 50 },
  { vipLevel: 10, giftDustMax: 0,    receiveDustMax: 10000, giftLegacyMax: 1000, receiveLegacyMax: 50 },
  { vipLevel: 11, giftDustMax: 0,    receiveDustMax: 10000, giftLegacyMax: 1000, receiveLegacyMax: 50 },
  { vipLevel: 12, giftDustMax: 0,    receiveDustMax: 10000, giftLegacyMax: 1000, receiveLegacyMax: 50 },
  { vipLevel: 13, giftDustMax: 0,    receiveDustMax: 10000, giftLegacyMax: 1000, receiveLegacyMax: 50 },
  { vipLevel: 14, giftDustMax: 0,    receiveDustMax: 10000, giftLegacyMax: 1000, receiveLegacyMax: 50 },
  { vipLevel: 15, giftDustMax: 0,    receiveDustMax: 10000, giftLegacyMax: 1000, receiveLegacyMax: 50 },
  { vipLevel: 16, giftDustMax: 0,    receiveDustMax: 10000, giftLegacyMax: 1000, receiveLegacyMax: 50 },
  { vipLevel: 17, giftDustMax: 0,    receiveDustMax: 10000, giftLegacyMax: 1000, receiveLegacyMax: 50 },
  { vipLevel: 18, giftDustMax: 0,    receiveDustMax: 10000, giftLegacyMax: 1000, receiveLegacyMax: 50 },
];

/**
 * 根据VIP等级获取功法残卷赠送上限
 * @param {number} vipLevel - VIP等级
 * @returns {number} 每日赠送上限
 */
function getGiftLegacyMax(vipLevel) {
  const conf = LegacyGiftConf.find(c => c.vipLevel === vipLevel);
  return conf ? conf.giftLegacyMax : 0;
}

/**
 * 根据VIP等级获取功法残卷接收上限
 * @param {number} vipLevel - VIP等级
 * @returns {number} 每日接收上限
 */
function getReceiveLegacyMax(vipLevel) {
  const conf = LegacyGiftConf.find(c => c.vipLevel === vipLevel);
  return conf ? conf.receiveLegacyMax : 25;
}

/**
 * 功法赠送任务奖励配置 (LegacyGiftTaskConf)
 * 完成任务可获得额外的赠送上限加成
 * giftDreamDustReward 数组索引对应 VIP 等级 (0-18)
 * 数据来源: gf.json
 */
const LegacyGiftTaskConf = {
  1: { Id: 1, taskDesc: "通关1次十殿试炼3", giftDreamDustReward: [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000] },
  2: { Id: 2, taskDesc: "通关1次十殿试炼5", giftDreamDustReward: [100, 200, 400, 600, 800, 1000, 1200, 1400, 1600, 1800, 2000, 2000, 2000, 2000, 2000, 2000, 2000, 2000, 2000] },
  3: { Id: 3, taskDesc: "通关1次十殿试炼8", giftDreamDustReward: [120, 240, 480, 720, 960, 1200, 1440, 1680, 1920, 2160, 2400, 2400, 2400, 2400, 2400, 2400, 2400, 2400, 2400] },
  4: { Id: 4, taskDesc: "盐场累计击杀1人", giftDreamDustReward: [30, 60, 120, 180, 240, 300, 360, 420, 480, 540, 600, 600, 600, 600, 600, 600, 600, 600, 600] },
  5: { Id: 5, taskDesc: "盐场累计击杀10人", giftDreamDustReward: [150, 300, 600, 900, 1200, 1500, 1800, 2100, 2400, 2700, 3000, 3000, 3000, 3000, 3000, 3000, 3000, 3000, 3000] },
};

/**
 * 计算功法残卷赠送总上限（基础VIP上限 + 已完成任务奖励）
 * @param {number} vipLevel - VIP等级
 * @param {object} giftTaskClaim - 已领取的任务记录 { taskId: status }
 * @returns {object} { baseMax, taskBonus, totalMax, taskDetails }
 */
function calculateGiftLegacyTotal(vipLevel, giftTaskClaim = {}) {
  const baseMax = getGiftLegacyMax(vipLevel);
  let taskBonus = 0;
  const taskDetails = [];

  for (const [taskId, taskConf] of Object.entries(LegacyGiftTaskConf)) {
    const claimStatus = giftTaskClaim[taskId];
    // 任务已完成且已领取
    if (claimStatus && claimStatus > 0) {
      const rewardIndex = Math.min(vipLevel, 18);
      const reward = taskConf.giftDreamDustReward[rewardIndex] || 0;
      taskBonus += reward;
      taskDetails.push({
        taskId: Number(taskId),
        desc: taskConf.taskDesc,
        reward,
        claimed: true,
      });
    } else {
      taskDetails.push({
        taskId: Number(taskId),
        desc: taskConf.taskDesc,
        reward: 0,
        claimed: false,
      });
    }
  }

  return {
    baseMax,
    taskBonus,
    totalMax: baseMax + taskBonus,
    taskDetails,
  };
}

/**
 * 创建功法类任务执行器
 * @param {object} deps - 依赖项
 * @returns {object} 任务函数集合
 */
export function createTasksLegacy(deps) {
  const {
    selectedTokens,
    tokens,
    tokenStatus,
    tokenFailReasons,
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
    recipientIdInput,
    recipientInfo,
    securityPassword,
    getModuleDelay,
    safeDelay,
    registerConnectionRetry,
  } = deps;

  // 使用集中式延迟管理器（兼容新旧API）
  const _getModuleDelay = (moduleName) => {
    if (getModuleDelay) return getModuleDelay(moduleName);
    return getModuleDelayCompat(moduleName, batchSettings);
  };

  // 预期内的业务结果：重跑也改变不了结果，不应占用补跑冷却与轮数
  // 200160 = 模块未开启（与 12400160 同义，服务器两种返回码都出现过）
  const LEGACY_EXPECTED_FAILURE_RE = /12400160|200020|200160|12400000|800040|12400050|700010|12400170|12400180|挂机奖励领取过于频繁/;

  /**
   * 把「请求级失败」登记进主页面的连接失败补跑队列。
   * 本模块各领取/接收任务在内部 catch 里吞掉异常、只标 failed 并写 error 日志，
   * runStreaming 的 runPass 拿不到错误、超时兜底也只认「请求超时」，
   * 因此请求失败（连接断开 / 服务器错误 / 未知网络错误）不会进补跑队列，需显式登记。
   * 登记后由连接设置的开关 / 冷却 / 轮数决定何时补跑（手动走页内，定时任务走跨刷新计划）。
   */
  const markRequestFailureForRetry = (tokenId, error) => {
    if (typeof registerConnectionRetry !== "function" || shouldStop.value) return false;
    const msg = String(error?.message || error || "").trim();
    if (!msg || LEGACY_EXPECTED_FAILURE_RE.test(msg)) return false;
    registerConnectionRetry(tokenId, `请求失败: ${msg}`);
    return true;
  };

  /**
   * 批量领取功法残卷
   */
  const batchLegacyClaim = async () => {
    if (selectedTokens.value.length === 0)
      return;
    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    await runStreaming(selectedTokens.value, async (tokenId) => {
      if (shouldStop.value)
        return;
      tokenStatus.value[tokenId] = "running";

      const token = tokens.value.find((t) => t.id === tokenId);
      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 开始领取功法残卷: ${token.name} ===`,
          type: "info",
        });
        await ensureConnection(tokenId);

        // 领取残卷（供首次执行与「自动开启挂机后重试」复用）
        const claimLegacyHangup = () => tokenStore.sendMessageWithPromise(
          tokenId,
          "legacy_claimhangup",
          {},
          5000,
        );

        let LegacyClaimHangUpResp;
        try {
          LegacyClaimHangUpResp = await claimLegacyHangup();
        } catch (claimError) {
          const claimErrMsg = claimError.message || "";
          // 错误码 12400160 / 200020 / 200160：功法模块未开启（残卷挂机未开启）
          const moduleNotOpen = claimErrMsg.includes("12400160") || claimErrMsg.includes("200020") || claimErrMsg.includes("200160");
          if (!moduleNotOpen) throw claimError;

          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 模块未开启无法领取功法，正在自动开启残卷挂机后重试`,
            type: "warning",
          });

          // 复用「开启残卷挂机」按钮的流程：先查残卷信息，再开启挂机
          await tokenStore.sendMessageWithPromise(tokenId, "legacy_getinfo", {}, 5000);
          await tokenStore.sendMessageWithPromise(tokenId, "legacy_beginhangup", {}, 5000);
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 残卷挂机已开启，重新领取功法残卷`,
            type: "info",
          });
          if (typeof safeDelay === "function") await safeDelay(1000);

          // 重试领取一次；仍失败则抛出，由外层按原逻辑给出「模块未开启无法领取功法」
          LegacyClaimHangUpResp = await claimLegacyHangup();
        }

        const claimedValue = LegacyClaimHangUpResp?.reward?.[0]?.value ?? 0;
        const ownedQuantity = LegacyClaimHangUpResp?.role?.items?.[37007]?.quantity ?? 0;
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${token.name} 成功领取功法残卷${claimedValue}，共有${ownedQuantity}个`,
          type: "success",
        });
        tokenStatus.value[tokenId] = "completed";
      } catch (error) {
        const errorMsg = error.message || "";
        // 预期内的失败（功法模块未开启 12400160·200160 / 残卷为0 12400000·800040 / 领取频繁 200020）
        // 已通过下方分支给出明确中文日志，此处不再打印完整堆栈，避免被误认为程序错误
        if (!/12400160|200020|200160|12400000|800040/.test(errorMsg))
          console.error(error);

        // 错误码12400160/200020/200160表示未达到开启残卷关卡
        if (errorMsg.includes("12400160") || errorMsg.includes("服务器错误: 12400160")
          || errorMsg.includes("200020") || errorMsg.includes("服务器错误: 200020")
          || errorMsg.includes("200160") || errorMsg.includes("服务器错误: 200160")) {
          const failReason = '模块未开启无法领取功法';
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 模块未开启无法领取功法`,
            type: "error",
          });
          tokenStatus.value[tokenId] = "failed";
          tokenFailReasons.value[tokenId] = failReason;
        } else if (errorMsg.includes("12400000") || errorMsg.includes("挂机奖励领取过于频繁")
          || errorMsg.includes("800040") || errorMsg.includes("服务器错误: 800040")) {
          // 错误码 12400000 或 800040 表示残卷为 0
          const failReason = '残卷为 0 无法领取';
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `=== ${token.name} 领取失败：残卷为 0 无法领取 ===`,
            type: "error",
          });
          tokenStatus.value[tokenId] = "failed";
          tokenFailReasons.value[tokenId] = failReason;
        } else {
          tokenStatus.value[tokenId] = "failed";
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `=== ${token.name} 领取功法残卷失败：${errorMsg}`,
            type: "error",
          });
          tokenFailReasons.value[tokenId] = errorMsg.substring(0, 100);
        }
        // 非预期业务错误（请求超时 / 连接断开 / 服务器错误等）纳入连接失败补跑
        markRequestFailureForRetry(tokenId, error);
      } finally {
        tokenStore.closeWebSocketConnection(tokenId);
        releaseConnectionSlot();
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 连接已关闭  (队列: ${connectionQueue.active}/${batchSettings.maxActive})`,
          type: "info",
        });
      }
    });

    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("批量领取功法残卷结束");
  };

  /**
   * 批量开启残卷挂机
   */
  const batchLegacyHangup = async () => {
    if (selectedTokens.value.length === 0)
      return;
    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    await runStreaming(selectedTokens.value, async (tokenId) => {
      if (shouldStop.value)
        return;
      tokenStatus.value[tokenId] = "running";

      const token = tokens.value.find((t) => t.id === tokenId);
      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 开始开启残卷挂机: ${token.name} ===`,
          type: "info",
        });
        await ensureConnection(tokenId);

        // 先获取残卷信息
        const legacyInfo = await tokenStore.sendMessageWithPromise(
          tokenId,
          "legacy_getinfo",
          {},
          5000,
        );
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 获取残卷信息成功`,
          type: "info",
        });

        // 开启残卷挂机
        await tokenStore.sendMessageWithPromise(
          tokenId,
          "legacy_beginhangup",
          {},
          5000,
        );
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${token.name} 残卷挂机已开启 ===`,
          type: "success",
        });
        tokenStatus.value[tokenId] = "completed";
      } catch (error) {
        const errorMsg = error.message || "";
        // 预期内的失败（功法模块未开启 12400160·200160 / 残卷为0 12400000·800040 / 领取频繁 200020）
        // 已通过下方分支给出明确中文日志，此处不再打印完整堆栈，避免被误认为程序错误
        if (!/12400160|200020|200160|12400000|800040/.test(errorMsg))
          console.error(error);

        if (errorMsg.includes("12400160") || errorMsg.includes("200020") || errorMsg.includes("200160")) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `=== ${token.name} 未达到关卡无法开启残卷挂机 ===`,
            type: "info",
          });
        } else {
          tokenStatus.value[tokenId] = "failed";
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `=== ${token.name} 开启残卷挂机失败: ${errorMsg}`,
            type: "error",
          });
        }
      } finally {
        tokenStore.closeWebSocketConnection(tokenId);
        releaseConnectionSlot();
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 连接已关闭  (队列: ${connectionQueue.active}/${batchSettings.maxActive})`,
          type: "info",
        });
      }
    });

    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("批量开启残卷挂机结束");
  };

  /**
   * 增强版批量赠送功法残卷（含完善的验证和错误处理）
   */
  const batchLegacyGiftSendEnhanced = async (isScheduledTask = false) => {
    if (selectedTokens.value.length === 0) {
      message.warning("请先选择要操作的角色");
      return;
    }

    const recipientId = isScheduledTask
      ? batchSettings.receiverId
      : recipientIdInput.value;

    const baseGiftConfig = {
      recipientId: Number(recipientId),
      itemId: 37007,
      serverName: recipientInfo.value?.serverName || "",
      name: recipientInfo.value?.name || "",
    };

    if (!isScheduledTask) {
      if (!baseGiftConfig.recipientId || baseGiftConfig.recipientId <= 0) {
        message.error("请输入有效的接收者ID");
        return;
      }
    }

    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    const processLegacyGift = async (tokenId) => {
      if (shouldStop.value)
        return;
      tokenStatus.value[tokenId] = "running";

      const token = tokens.value.find((t) => t.id === tokenId);

      // 每个账号独立拷贝配置，避免并发覆盖
      const giftConfig = { ...baseGiftConfig, quantity: 0 };

      try {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `=== 开始赠送功法残卷: ${token.name} ===`,
            type: "info",
          });

          await ensureConnection(tokenId);

          // 获取当前账号的密码：统一从账号独立设置获取（任务模板/账号设置）
          let password;
          try {
            const settingsRaw = localStorage.getItem(`daily-settings:${tokenId}`);
            if (settingsRaw) {
              const accountSettings = JSON.parse(settingsRaw);
              if (accountSettings?.legacyGiftPassword) {
                password = accountSettings.legacyGiftPassword;
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 使用账号配置的密码 (密码长度: ${password.length})`,
                  type: "info",
                });
              }
            }
          } catch (error) {
            console.error(`读取账号 ${tokenId} 设置失败:`, error);
          }

          if (!password) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `=== ${token.name} 密码未配置，请在账号设置或任务模板中配置功法赠送密码 ===`,
              type: "error",
            });
            tokenStatus.value[tokenId] = "failed";
            return;
          }

          const roleInfo = await tokenStore.sendGetRoleInfo(tokenId);
          // 获取实际残卷数量（不截断）
          const actualFragmentCount = roleInfo?.role?.items?.[giftConfig.itemId]?.quantity || 0;
          // 非特权模式下单次最多赠送9999
          const legacyFragmentCount = Math.min(actualFragmentCount, 9999);

          // 根据VIP等级获取基础赠送上限
          const vipLevel = roleInfo?.role?.vip || 0;

          // 检查赛季充值特权：
          // 通过28天赛季周期计算当前赛季开始时间
          // statistics["legacy:charge"] = 赛季累计充值金额（3000=30元）
          // statisticsTime["today:charge"] = 实际充值时间戳
          // 判断条件：充值金额≥3000 且 充值时间落在当前赛季区间内
          const statistics = roleInfo?.role?.statistics || {};
          const statisticsTime = roleInfo?.role?.statisticsTime || {};
          const legacyCharge = statistics["legacy:charge"] || 0;
          const chargeTime = statisticsTime["today:charge"] || 0;

          // 计算当前赛季开始时间（28天周期，新赛季中午12:00开启）
          const SEASON_REF_DATE = new Date(2026, 0, 16, 12, 0, 0); // 第1赛季: 2026-01-16 12:00
          const SEASON_DURATION_MS = 28 * 24 * 60 * 60 * 1000; // 28天（毫秒）
          const now = Date.now();
          const elapsed = now - SEASON_REF_DATE.getTime();
          const completedCycles = Math.floor(elapsed / SEASON_DURATION_MS);
          const currSeasonStartMs = SEASON_REF_DATE.getTime() + completedCycles * SEASON_DURATION_MS;
          const currSeasonStartSec = Math.floor(currSeasonStartMs / 1000); // 转秒级时间戳
          const currSeasonStartDate = new Date(currSeasonStartMs);

          // 特权判断：充值金额≥30元 且 充值发生在当前赛季区间内
          const hasLegacyPrivilege = legacyCharge >= 3000 && chargeTime > 0 && chargeTime >= currSeasonStartSec;
          if (hasLegacyPrivilege) {
            const chargeDate = new Date(chargeTime * 1000).toLocaleDateString();
            const seasonDate = currSeasonStartDate.toLocaleDateString();
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 赛季充值 ${legacyCharge / 100}元（充值时间: ${chargeDate}，当前赛季: ${seasonDate}），特权开启，赠送无上限`,
              type: "info",
            });
          } else if (legacyCharge >= 3000 && (chargeTime === 0 || chargeTime < currSeasonStartSec)) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 充值 ${legacyCharge / 100}元但非本赛季（充值时间: ${chargeTime > 0 ? new Date(chargeTime * 1000).toLocaleDateString() : '无'}，当前赛季: ${currSeasonStartDate.toLocaleDateString()}），特权未开启`,
              type: "info",
            });
          } else if (legacyCharge > 0) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 赛季累计充值 ${legacyCharge / 100}元（<30元），特权未开启`,
              type: "info",
            });
          } else {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 无充值记录，特权未开启`,
              type: "info",
            });
          }

          // 获取功法残卷信息（包含赠送任务状态）
          const legacyInfo = await tokenStore.sendMessageWithPromise(
            tokenId,
            "legacy_getinfo",
            {},
            5000,
          );

          // 解析 roleLegacy 对象
          const roleLegacy = legacyInfo?.roleLegacy || {};



          // 解析已领取的任务记录 giftTaskClaim（数据在 roleLegacy 内）
          const giftTaskClaim = roleLegacy?.giftTaskClaim || legacyInfo?.giftTaskClaim || {};

          // 特权开启时跳过上限计算，使用实际残卷数量
          if (hasLegacyPrivilege) {
            giftConfig.quantity = Math.min(actualFragmentCount, 9999);
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 特权模式，无赠送上限，总拥有: ${actualFragmentCount}，本次赠送: ${giftConfig.quantity}`,
              type: "info",
            });
          } else {
            // 无特权：按VIP等级计算上限
            // 计算总赠送上限（基础VIP上限 + 已完成任务奖励）
            const giftLimitInfo = calculateGiftLegacyTotal(vipLevel, giftTaskClaim);
            const giftLegacyMax = giftLimitInfo.totalMax;

            // 获取已赠送数量（字段: sendItemCnt = 累计送出的礼物总数）
            const giftedToday = roleLegacy?.sendItemCnt ?? 0;

            // 计算剩余可赠送数量 = 总上限 - 已赠送
            const remainingGiftLimit = Math.max(0, giftLegacyMax - giftedToday);

            // 调试日志：输出已赠送相关字段
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} sendItemCnt: ${roleLegacy?.sendItemCnt ?? "未定义"}，sendGiftCnt: ${roleLegacy?.sendGiftCnt ?? "未定义"}`,
              type: "info",
            });

            // 输出任务完成情况
            const claimedTasks = giftLimitInfo.taskDetails.filter(t => t.claimed);
            const unclaimedTasks = giftLimitInfo.taskDetails.filter(t => !t.claimed);
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} VIP${vipLevel}，基础上限: ${giftLimitInfo.baseMax}，任务加成: ${giftLimitInfo.taskBonus}，总上限: ${giftLegacyMax}，已赠送: ${giftedToday}，剩余可赠: ${remainingGiftLimit}`,
              type: "info",
            });
            if (claimedTasks.length > 0) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 已完成任务(${claimedTasks.length}): ${claimedTasks.map(t => `${t.desc}(+${t.reward})`).join(", ")}`,
                type: "info",
              });
            }
            if (unclaimedTasks.length > 0) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 未完成任务(${unclaimedTasks.length}): ${unclaimedTasks.map(t => t.desc).join(", ")}`,
                type: "info",
              });
            }

            if (legacyFragmentCount === 0) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `=== ${token.name} 功法残卷不足，当前拥有: 0 ===`,
                type: "error",
              });
              tokenStatus.value[tokenId] = "failed";
              return;
            }

            // 总上限为0则无法赠送
            if (giftLegacyMax === 0) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `=== ${token.name} VIP等级${vipLevel}且无任务加成，赠送上限为0，无法赠送功法残卷 ===`,
                type: "warning",
              });
              tokenStatus.value[tokenId] = "failed";
              return;
            }

            // 根据剩余可赠送上限限制赠送数量，取拥有数量和剩余可赠的较小值
            giftConfig.quantity = Math.min(legacyFragmentCount, remainingGiftLimit);

            // 剩余可赠为0则跳过赠送（不标记为failed，避免触发重试）
            if (remainingGiftLimit === 0) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `=== ${token.name} 今日已赠送 ${giftedToday}，达到总上限 ${giftLegacyMax}，无法继续赠送 ===`,
                type: "warning",
              });
              tokenStatus.value[tokenId] = "completed";
              return;
            }

            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} VIP${vipLevel}，总上限: ${giftLegacyMax}，已赠送: ${giftedToday}，剩余可赠: ${remainingGiftLimit}，拥有: ${legacyFragmentCount}，实际赠送: ${giftConfig.quantity}`,
              type: "info",
            });
          }

          // 特权模式：检查残卷数量
          if (hasLegacyPrivilege && actualFragmentCount === 0) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `=== ${token.name} 功法残卷不足，当前拥有: 0 ===`,
              type: "error",
            });
            tokenStatus.value[tokenId] = "failed";
            return;
          }

          // 查询接收者信息（特权/非特权都需要）
          const rankroleinfo = await tokenStore.sendMessageWithPromise(
            tokenId,
            "rank_getroleinfo",
            {
              bottleType: 0,
              includeBottleTeam: false,
              isSearch: false,
              roleId: giftConfig.recipientId,
            },
            5000,
          );
          giftConfig.serverName = rankroleinfo?.roleInfo?.serverName || "";
          giftConfig.name = rankroleinfo?.roleInfo?.name || "";
          if (!rankroleinfo?.roleInfo?.roleId) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `=== ${token.name} 赠送功法残卷失败: 接收者${giftConfig.recipientId}不存在 ===`,
              type: "error",
            });
            tokenStatus.value[tokenId] = "failed";
            return;
          }

          addLog({
            time: new Date().toLocaleTimeString(),
            message: `=== 开始解除安全密码验证 ===`,
            type: "info",
          });

          const commitPasswordResp = await tokenStore.sendMessageWithPromise(
            tokenId,
            "role_commitpassword",
            {
              password,
              passwordType: 1,
            },
            5000,
          );

          if (!commitPasswordResp) {
            throw new Error("安全密码验证请求无响应");
          }
          if (!commitPasswordResp.role?.statistics?.["que:wh:tm"]) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} === 密码解除失败,请检查密码是否配置正确 ===`,
              type: "error",
            });
            tokenStatus.value[tokenId] = "failed";
            return;
          }
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `=== 安全密码验证成功 ===`,
            type: "success",
          });

          // 安全校验：确保赠送数量大于0
          if (!giftConfig.quantity || giftConfig.quantity <= 0) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `=== ${token.name} 赠送数量为0，跳过赠送 ===`,
              type: "warning",
            });
            tokenStatus.value[tokenId] = "completed";
            return;
          }

          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} === 开始赠送功法残卷${giftConfig.quantity}个,目标:[${giftConfig.serverName}] ID:${giftConfig.recipientId} ${giftConfig.name} ===`,
            type: "info",
          });

          const legacySendGiftResp = await tokenStore.sendMessageWithPromise(
            tokenId,
            "legacy_sendgift",
            {
              itemCnt: giftConfig.quantity,
              legacyUIds: [],
              targetId: giftConfig.recipientId,
            },
            5000,
          );

          if (!legacySendGiftResp) {
            throw new Error("赠送请求无响应");
          }

          let totalGifted = giftConfig.quantity;
          let needsRetry = false;
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `=== ${token.name} 成功赠送功法残卷${giftConfig.quantity}个给[${giftConfig.serverName}] ID:${giftConfig.recipientId} ${giftConfig.name} ===`,
            type: "success",
          });

          // 特权模式：循环赠送剩余残卷（每次最多9999）
          if (hasLegacyPrivilege && actualFragmentCount > 9999) {
            let remaining = actualFragmentCount - giftConfig.quantity;
            let batchNum = 1;
            let hitServerLimit = false;
            while (remaining > 0 && !hitServerLimit) {
              batchNum++;
              const batchQty = Math.min(remaining, 9999);

              // 批次间等待30秒，避免触发服务器限制(400312)
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 等待30秒后赠送第${batchNum}批（剩余: ${remaining}，本次: ${batchQty}）...`,
                type: "info",
              });
              // 每5秒检查一次shouldStop，最多等30秒
              for (let w = 0; w < 6; w++) {
                if (shouldStop.value) { hitServerLimit = true; break; }
                await new Promise(r => setTimeout(r, 5000));
              }
              if (hitServerLimit || shouldStop.value) break;

              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 特权模式第${batchNum}批，剩余: ${remaining}，本次赠送: ${batchQty}`,
                type: "info",
              });

              try {
                const batchResp = await tokenStore.sendMessageWithPromise(
                  tokenId,
                  "legacy_sendgift",
                  {
                    itemCnt: batchQty,
                    legacyUIds: [],
                    targetId: giftConfig.recipientId,
                  },
                  5000,
                );

                if (!batchResp) {
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 第${batchNum}批赠送请求无响应，停止循环`,
                    type: "warning",
                  });
                  break;
                }

                totalGifted += batchQty;
                remaining -= batchQty;
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `=== ${token.name} 第${batchNum}批成功赠送${batchQty}个，累计已赠: ${totalGifted} ===`,
                  type: "success",
                });
              } catch (batchError) {
                const batchErrMsg = batchError.message || "";
                // 仅 400340（限流）重试有意义；200020 是服务端通用异常（模块未开启/状态异常），
                // 重跑也改变不了结果，不再标重试
                if (batchErrMsg.includes("400340")) {
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 第${batchNum}批触发服务器限制(${batchErrMsg.match(/\d{6,}/)?.[0] || ""})，已赠送${totalGifted}个，标记重试`,
                    type: "warning",
                  });
                  hitServerLimit = true;
                  needsRetry = true;
                } else if (batchErrMsg.includes("400312") || batchErrMsg.includes("12400080")) {
                  // ✅ 400312/12400080 = 今日赠送次数已达上限（并非限流），重试也不会成功，直接停止本账号
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 第${batchNum}批已达今日赠送上限(${batchErrMsg.match(/\d{6,}/)?.[0] || ""})，已赠送${totalGifted}个，停止赠送（不重试）`,
                    type: "warning",
                  });
                  break;
                } else {
                  // 其他错误：记录并停止循环，保留已成功的批次
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 第${batchNum}批赠送失败: ${batchErrMsg}，已赠送${totalGifted}个，停止循环`,
                    type: "error",
                  });
                  break;
                }
              }
            }
          }

          await tokenStore.sendMessage(tokenId, "role_getroleinfo");

          addLog({
            time: new Date().toLocaleTimeString(),
            message: `=== ${token.name} 赠送完成，共赠送${totalGifted}个残卷给[${giftConfig.serverName}] ID:${giftConfig.recipientId} ${giftConfig.name} ===`,
            type: "success",
          });

          tokenStatus.value[tokenId] = needsRetry ? "retryable" : "completed";
        } catch (error) {
          console.error(`赠送失败: ${error.message}`);

          let errorMsg = error.message || "未知错误";
          let errorType = "error";

          // 先判断是否可重试（检查原始错误信息）
          // ✅ 仅 400340（限流）值得重试；
          //    200020 是服务端通用异常（模块未开启 / 状态异常），400312 / 12400080 是「今日赠送次数已达上限」，
          //    这些重跑也改变不了结果，标成 retryable 只会白等 60 秒再整轮重跑一遍、必然再失败。
          const isRetryable = errorMsg.includes("400340");

          // 检测特定错误码，优化显示文案
          if (errorMsg.includes("400312") || errorMsg.includes("12400080")) {
            errorMsg = "赠送次数达到服务器每日上限";
            errorType = "warning";
          } else if (errorMsg.includes("400340")) {
            errorMsg = "服务器限制(400340)";
            errorType = "warning";
          } else if (errorMsg.includes("200020")) {
            errorMsg = "服务器异常(200020)";
            errorType = "warning";
          } else if (errorMsg.includes("400010")) {
            errorMsg = "残卷数量不足";
          } else if (errorMsg.includes("200160")) {
            errorMsg = "模块未开启";
          } else if (errorMsg.includes("timeout")) {
            errorMsg = "请求超时";
            errorType = "warning";
          } else if (errorMsg.includes("网络")) {
            errorMsg = "网络错误";
            errorType = "warning";
          }
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `=== ${token.name} 赠送功法残卷失败: ${errorMsg}${isRetryable ? "，待重试" : ""} ===`,
            type: errorType,
          });
          tokenStatus.value[tokenId] = isRetryable ? "retryable" : "failed";
        } finally {
          tokenStore.closeWebSocketConnection(tokenId);
          releaseConnectionSlot();
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 连接已关闭  (队列: ${connectionQueue.active}/${batchSettings.maxActive})`,
            type: "info",
          });
        }
    };

    await runStreaming(selectedTokens.value, processLegacyGift);

    // 第一轮全部完成，检查是否有需要重试的账号
    const retryableIds = selectedTokens.value.filter((id) => tokenStatus.value[id] === "retryable");
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `=== 第一轮全部完成，共 ${selectedTokens.value.length} 个账号，需重试: ${retryableIds.length} 个 ===`,
      type: "info",
    });

    // 重试 400340（限流）的账号（第一轮全部完成后统一重试；200020/400312/12400080 不重试）
    const retryMax = retryableIds.length > 0 ? (batchSettings.defaultRetryCount || 2) : 0;
    const retryWait = batchSettings.retryDelay || 60000;
    let currentRetryIds = retryableIds;
    for (let r = 0; r < retryMax && currentRetryIds.length > 0 && !shouldStop.value; r++) {
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `=== 等待 ${retryWait / 1000}s 后重试 ${currentRetryIds.length} 个受限账号 (第${r + 1}/${retryMax}轮) ===`,
        type: "warning",
      });
      // 重置状态为 running
      currentRetryIds.forEach((id) => { tokenStatus.value[id] = "running"; });
      if (!(await safeDelay(retryWait))) break;
      await runStreaming(currentRetryIds, processLegacyGift);
      currentRetryIds = selectedTokens.value.filter((id) => tokenStatus.value[id] === "retryable");
    }
    // 剩余仍为 retryable 的标记为 failed
    selectedTokens.value.filter((id) => tokenStatus.value[id] === "retryable").forEach((id) => {
      tokenStatus.value[id] = "failed";
    });

    isRunning.value = false;
    currentRunningTokenId.value = null;

    const totalSuccess = selectedTokens.value.filter((id) => tokenStatus.value[id] === "completed").length;
    const totalFailed = selectedTokens.value.filter((id) => tokenStatus.value[id] === "failed").length;

    addLog({
      time: new Date().toLocaleTimeString(),
      message: `=== 批量赠送功法残卷完成: 成功 ${totalSuccess} 个，失败 ${totalFailed} 个 ===`,
      type: "success",
    });

    message.success(
      `批量赠送功法残卷结束，成功 ${totalSuccess} 个，失败 ${totalFailed} 个`,
    );
  };

  /**
   * 批量接收功法残卷（一键领取所有未接收的赠送）
   *
   * 抓包协议：
   *   legacy_getgifts { typ: 0, p: 1 } → { gifts: [{ id, itemCnt, sender, state, ... }], p, total }
   *   legacy_claimgift { id: "" }      → { role: { items: { 37007: { quantity } } },
   *                                        reward: [{ type: 3, itemId: 37007, value, ext: 0 }],
   *                                        roleLegacy: { receivedItemCnt } }
   * 请求 id 为空字符串表示批量领取全部；单个领取时传 gift.id。
   */
  const batchLegacyGiftReceive = async () => {
    if (selectedTokens.value.length === 0) return;
    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => { tokenStatus.value[id] = "waiting"; });

    await runStreaming(selectedTokens.value, async (tokenId) => {
      if (shouldStop.value) return;
      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);
      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 开始接收功法残卷: ${token.name} ===`,
          type: "info",
        });
        await ensureConnection(tokenId);

        // 先查未接收列表，仅用于日志展示；查询失败不阻断一键领取
        let pendingTotal = 0;
        let pendingItemCnt = 0;
        try {
          const giftsResp = await tokenStore.sendMessageWithPromise(
            tokenId,
            "legacy_getgifts",
            { typ: 0, p: 1 },
            5000,
          );
          const gifts = Array.isArray(giftsResp?.gifts) ? giftsResp.gifts : [];
          pendingTotal = Number(giftsResp?.total) || gifts.length;
          pendingItemCnt = gifts
            .filter((g) => Number(g?.state ?? 0) === 0)
            .reduce((sum, g) => sum + (Number(g?.itemCnt) || 0), 0);
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 当前未接收残卷赠送 ${pendingTotal} 份（本页合计 ${pendingItemCnt} 个残卷）`,
            type: "info",
          });
        } catch (listError) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 查询未接收列表失败，仍尝试一键领取: ${listError.message || listError}`,
            type: "warning",
          });
        }

        const claimResp = await tokenStore.sendMessageWithPromise(
          tokenId,
          "legacy_claimgift",
          { id: "" },
          8000,
        );

        const rewardList = Array.isArray(claimResp?.reward) ? claimResp.reward : [];
        const claimedValue = rewardList.reduce((sum, r) => sum + (Number(r?.value) || 0), 0);
        const ownedQuantity = claimResp?.role?.items?.[37007]?.quantity ?? 0;
        const receivedItemCnt = claimResp?.roleLegacy?.receivedItemCnt ?? 0;
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${token.name} 成功接收 ${rewardList.length} 份赠送，共 ${claimedValue} 个残卷；当前持有 ${ownedQuantity}，累计已接收 ${receivedItemCnt} ===`,
          type: "success",
        });
        tokenStatus.value[tokenId] = "completed";
      } catch (error) {
        const errorMsg = error.message || "";
        // 12400050 = 当前没有待接收的残卷赠送，属于正常空态：
        // 不要显示「服务器错误: ... - 未知错误」，也不要把账号标成失败。
        if (errorMsg.includes("12400050")) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `=== ${token.name} 当前无残卷可接收 ===`,
            type: "info",
          });
          tokenStatus.value[tokenId] = "completed";
          return;
        }
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${token.name} 接收功法残卷失败: ${errorMsg} ===`,
          type: "error",
        });
        tokenStatus.value[tokenId] = "failed";
        tokenFailReasons.value[tokenId] = errorMsg.substring(0, 100);
        // 12400050 已按正常空态 return；其余请求级失败纳入连接失败补跑
        markRequestFailureForRetry(tokenId, error);
      } finally {
        tokenStore.closeWebSocketConnection(tokenId);
        releaseConnectionSlot();
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 连接已关闭  (队列: ${connectionQueue.active}/${batchSettings.maxActive})`,
          type: "info",
        });
      }
    });

    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("批量接收功法残卷结束");
  };

  /**
   * 批量领取残卷赠送奖励
   * 领取功法赠送任务的奖励（任务ID 1-6）
   */
  const batchLegacyClaimGiftTask = async (maxConcurrent = 0) => {
    if (selectedTokens.value.length === 0)
      return;
    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    // 任务ID列表：直接取自 LegacyGiftTaskConf，保证与奖励配置同步，
    // 避免写死数组时漏掉新增任务（如「盐场累计击杀10人」id=5）或残留不存在的幽灵 id（如 6）
    const taskIds = Object.keys(LegacyGiftTaskConf).map(Number).sort((a, b) => a - b);

    await runStreaming(selectedTokens.value, async (tokenId) => {
      if (shouldStop.value)
        return;
      tokenStatus.value[tokenId] = "running";

      const token = tokens.value.find((t) => t.id === tokenId);
      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 开始领取残卷赠送奖励: ${token.name} ===`,
          type: "info",
        });
        await ensureConnection(tokenId);

        let successCount = 0;
        let skipCount = 0;
        let failCount = 0;
        // 多个任务 id 都请求失败时只登记一次补跑，避免重复调用 registerConnectionRetry
        let retryRegistered = false;

        for (const taskId of taskIds) {
          if (shouldStop.value)
            break;

          try {
            const result = await tokenStore.sendMessageWithPromise(
              tokenId,
              "legacy_claimgifttask",
              { id: taskId },
              5000,
            );

            if (result?.roleLegacy) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 领取任务${taskId}奖励成功`,
                type: "success",
              });
              successCount++;
            } else {
              // 服务器正常响应但无 roleLegacy 字段，视为成功
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 领取任务${taskId}奖励成功`,
                type: "success",
              });
              successCount++;
            }

            await new Promise((r) => setTimeout(r, _getModuleDelay('legacy')));
          } catch (error) {
            const errorMsg = error.message || "";
            // 错误码700010表示本任务未达成完成条件：仅跳过当前任务，
            // 不要 break 中止整轮，否则后续本可独立领取的任务（如盐场击杀10人）会被一并漏掉
            if (errorMsg.includes("700010")) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 任务${taskId}未达成完成条件，跳过该任务`,
                type: "info",
              });
              skipCount++;
              continue;
            } else if (errorMsg.includes("12400170")) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 任务${taskId}未完成，跳过`,
                type: "info",
              });
              skipCount++;
            } else if (errorMsg.includes("12400180")) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 任务${taskId}已领取，跳过`,
                type: "info",
              });
              skipCount++;
            } else {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 领取任务${taskId}失败: ${errorMsg}`,
                type: "error",
              });
              failCount++;
              // 700010/12400170/12400180 是「未达成/已领取」类业务结果，helper 会跳过；
              // 其余请求级失败即使账号最终标 completed，也要登记补跑重跑该账号
              if (!retryRegistered) {
                retryRegistered = markRequestFailureForRetry(tokenId, error);
              }
            }
          }
        }

        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${token.name} 领取残卷赠送奖励完成: 成功 ${successCount}，跳过 ${skipCount}，失败 ${failCount} ===`,
          type: "success",
        });
        tokenStatus.value[tokenId] = "completed";
      } catch (error) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${token.name} 领取残卷赠送奖励失败: ${error.message} ===`,
          type: "error",
        });
        tokenStatus.value[tokenId] = "failed";
        markRequestFailureForRetry(tokenId, error);
      } finally {
        tokenStore.closeWebSocketConnection(tokenId);
        releaseConnectionSlot();
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 连接已关闭  (队列: ${connectionQueue.active}/${batchSettings.maxActive})`,
          type: "info",
        });
      }
    }, maxConcurrent || undefined);

    isRunning.value = false;
    currentRunningTokenId.value = null;

    const totalSuccess = selectedTokens.value.filter((id) => tokenStatus.value[id] === "completed").length;
    const totalFailed = selectedTokens.value.filter((id) => tokenStatus.value[id] === "failed").length;

    addLog({
      time: new Date().toLocaleTimeString(),
      message: `=== 批量领取残卷赠送奖励完成: 成功 ${totalSuccess} 个，失败 ${totalFailed} 个 ===`,
      type: "success",
    });

    message.success(
      `批量领取残卷赠送奖励结束，成功 ${totalSuccess} 个，失败 ${totalFailed} 个`,
    );
  };

  return {
    batchLegacyClaim,
    batchLegacyHangup,
    batchLegacyGiftSendEnhanced,
    batchLegacyGiftReceive,
    batchLegacyClaimGiftTask,
  };
}
