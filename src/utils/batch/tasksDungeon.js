import { isDungeonOpen, merchantConfig } from "@/utils/dreamConstants";
import { getModuleDelayCompat } from "@/utils/batch/delayManager";

/**
 * 宝库、梦境类任务
 * 包含: batchbaoku13, batchbaoku45, batchmengjing, batchBuyDreamItems
 */

/**
 * 创建宝库、梦境类任务执行器
 * @param {object} deps - 依赖项
 * @returns {object} 任务函数集合
 */
export function createTasksDungeon(deps) {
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
   * 一键宝库前3层
   */
  const batchbaoku13 = async () => {
    if (selectedTokens.value.length === 0)
      return;
    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    const processBaoku13 = async (tokenId) => {
      if (shouldStop.value)
        return;
      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);
      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 开始一键宝库: ${token.name} ===`,
          type: "info",
        });
        await ensureConnection(tokenId);
        const bosstowerinfo = await tokenStore.sendMessageWithPromise(
          tokenId,
          "bosstower_getinfo",
          {},
        );
        const towerId = bosstowerinfo.bossTower.towerId;
        if (towerId >= 1 && towerId <= 3) {
          for (let i = 0; i < 2; i++) {
            if (shouldStop.value)
              break;
            try {
              await tokenStore.sendMessageWithPromise(
                tokenId,
                "bosstower_startboss",
                {},
              );
            } catch (bossErr) {
              if (bossErr.message?.includes("200020")) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 宝库BOSS服务器处理中(200020)，等待1秒后重试...`,
                  type: "warning",
                });
                await new Promise(r => setTimeout(r, 1000));
                await tokenStore.sendMessageWithPromise(tokenId, "bosstower_startboss", {});
              } else {
                throw bossErr;
              }
            }
            await new Promise((r) => setTimeout(r, _getModuleDelay('treasure')));
          }
          for (let i = 0; i < 9; i++) {
            if (shouldStop.value)
              break;
            try {
              await tokenStore.sendMessageWithPromise(
                tokenId,
                "bosstower_startbox",
                {},
              );
            } catch (boxErr) {
              if (boxErr.message?.includes("200020")) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 宝库宝箱服务器处理中(200020)，等待1秒后重试...`,
                  type: "warning",
                });
                await new Promise(r => setTimeout(r, 1000));
                await tokenStore.sendMessageWithPromise(tokenId, "bosstower_startbox", {});
              } else {
                throw boxErr;
              }
            }
            await new Promise((r) => setTimeout(r, _getModuleDelay('treasure')));
          }
        }
        tokenStatus.value[tokenId] = "completed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${token.name} 宝库战斗已完成，请上线手动领取奖励 ===`,
          type: "success",
        });
      } catch (error) {
        console.error(error);
        tokenStatus.value[tokenId] = "failed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 宝库战斗失败: ${error.message || "未知错误"}`,
          type: "error",
        });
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

    await runStreaming(selectedTokens.value, processBaoku13);

    // 批量重试失败账号
    const retryMax = batchSettings.defaultRetryCount || 2;
    const retryWait = batchSettings.retryDelay || 60000;
    let failed = selectedTokens.value.filter(id => tokenStatus.value[id] === "failed");
    for (let r = 0; r < retryMax && failed.length > 0; r++) {
      if (shouldStop.value) break;
      addLog({ time: new Date().toLocaleTimeString(), message: `等待${retryWait/1000}秒后重试 ${failed.length} 个失败账号（第${r+1}/${retryMax}轮）`, type: "info" });
      await new Promise(r2 => setTimeout(r2, retryWait));
      const cur = [...failed]; failed = [];
      await runStreaming(cur, processBaoku13);
      cur.forEach(id => { if (tokenStatus.value[id] === "failed") failed.push(id); });
    }

    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("批量宝库结束");
  };

  /**
   * 一键宝库4,5层
   */
  const batchbaoku45 = async () => {
    if (selectedTokens.value.length === 0)
      return;
    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    const processBaoku45 = async (tokenId) => {
      if (shouldStop.value)
        return;
      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);
      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 开始一键宝库: ${token.name} ===`,
          type: "info",
        });
        await ensureConnection(tokenId);
        const bosstowerinfo = await tokenStore.sendMessageWithPromise(
          tokenId,
          "bosstower_getinfo",
          {},
        );
        const towerId = bosstowerinfo.bossTower.towerId;
        if (towerId >= 4 && towerId <= 5) {
          for (let i = 0; i < 2; i++) {
            if (shouldStop.value)
              break;
            try {
              await tokenStore.sendMessageWithPromise(
                tokenId,
                "bosstower_startboss",
                {},
              );
            } catch (bossErr) {
              if (bossErr.message?.includes("200020")) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 宝库BOSS服务器处理中(200020)，等待1秒后重试...`,
                  type: "warning",
                });
                await new Promise(r => setTimeout(r, 1000));
                await tokenStore.sendMessageWithPromise(tokenId, "bosstower_startboss", {});
              } else {
                throw bossErr;
              }
            }
            await new Promise((r) => setTimeout(r, _getModuleDelay('treasure')));
          }
        }
        tokenStatus.value[tokenId] = "completed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${token.name} 宝库战斗已完成 ===`,
          type: "success",
        });
      } catch (error) {
        console.error(error);
        tokenStatus.value[tokenId] = "failed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 宝库战斗失败: ${error.message || "未知错误"}`,
          type: "error",
        });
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

    await runStreaming(selectedTokens.value, processBaoku45);

    // 批量重试失败账号
    const retryMax = batchSettings.defaultRetryCount || 2;
    const retryWait = batchSettings.retryDelay || 60000;
    let failed = selectedTokens.value.filter(id => tokenStatus.value[id] === "failed");
    for (let r = 0; r < retryMax && failed.length > 0; r++) {
      if (shouldStop.value) break;
      addLog({ time: new Date().toLocaleTimeString(), message: `等待${retryWait/1000}秒后重试 ${failed.length} 个失败账号（第${r+1}/${retryMax}轮）`, type: "info" });
      await new Promise(r2 => setTimeout(r2, retryWait));
      const cur = [...failed]; failed = [];
      await runStreaming(cur, processBaoku45);
      cur.forEach(id => { if (tokenStatus.value[id] === "failed") failed.push(id); });
    }

    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("批量宝库结束");
  };

  /**
   * 一键梦境
   */
  const batchmengjing = async () => {
    if (selectedTokens.value.length === 0)
      return;
    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    const processMengjing = async (tokenId) => {
      if (shouldStop.value)
        return;
      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);
      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 开始咸王梦境: ${token.name} ===`,
          type: "info",
        });
        await ensureConnection(tokenId);
        if (shouldStop.value)
          return;

        // 1. 获取角色信息，检查关卡数和梦境状态
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 获取角色信息...`,
          type: "info",
        });
        const roleInfo = await tokenStore.sendMessageWithPromise(
          tokenId,
          "role_getroleinfo",
          {},
          10000,
        );

        const levelId = roleInfo?.role?.levelId || 0;
        const dungeonData = roleInfo?.role?.dungeon || {};
        const dungeonStatus = dungeonData.status;
        const dungeonLevel = dungeonData.maxId || 0;

        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 梦境关卡: ${dungeonLevel}`,
          type: "info",
        });

        // 2. 检查关卡数（梦境需要200关以上）
        if (levelId < 200) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 关卡数不足(${levelId} < 200)，无法进行梦境挑战，跳过`,
            type: "warning",
          });
          tokenStatus.value[tokenId] = "completed";
          tokenStore.closeWebSocketConnection(tokenId);
          releaseConnectionSlot();
          return;
        }

        // 3. 检查梦境是否已完成
        if (dungeonStatus === 2 || dungeonStatus === "completed") {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 梦境已完成，无需重复执行`,
            type: "info",
          });
          tokenStatus.value[tokenId] = "completed";
          tokenStore.closeWebSocketConnection(tokenId);
          releaseConnectionSlot();
          return;
        }

        // 4. 检查开放时间
        const dayOfWeek = new Date().getDay();
        const isOpen = dayOfWeek === 0 || dayOfWeek === 1 || dayOfWeek === 3 || dayOfWeek === 4;

        if (!isOpen) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 当前未在开放时间（开放：周日/周一/周三/周四）`,
            type: "warning",
          });
          tokenStatus.value[tokenId] = "completed";
          tokenStore.closeWebSocketConnection(tokenId);
          releaseConnectionSlot();
          return;
        }

        // 5. 执行梦境挑战 - 选择阵容
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 选择梦境阵容...`,
          type: "info",
        });

        const heroId = 107;
        const mjbattleTeam = { 0: heroId };
        try {
          await tokenStore.sendMessageWithPromise(
            tokenId,
            "dungeon_selecthero",
            { battleTeam: mjbattleTeam },
            10000,
          );
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 阵容选择成功`,
            type: "info",
          });
        } catch (selectError) {
          // 2600040 表示阵容已选择过，不是真正完成，继续执行战斗
          const errMsg = selectError.message || "";
          if (errMsg.includes("2600040")) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 阵容已设置，直接开始战斗`,
              type: "info",
            });
          } else {
            throw selectError; // 其他错误向上抛出
          }
        }

        // 添加延迟，等待服务器处理阵容选择
        await new Promise((r) => setTimeout(r, _getModuleDelay('treasure')));

        // 6. 循环发起梦境战斗，直到次数耗尽或出错
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 开始梦境战斗...`,
          type: "info",
        });

        let winCount = 0;
        let loseCount = 0;
        let fightCount = 0;
        let consecutiveLosses = 0; // 连续失败计数
        const MAX_CONSECUTIVE_LOSSES = 15; // 连续失败上限
        const maxFights = 200; // 安全上限，防止无限循环

        while (fightCount < maxFights) {
          if (shouldStop.value) break;

          try {
            // 6a. 发起梦境战斗（支持200020重试）
            let fightResult;
            try {
              fightResult = await tokenStore.sendMessageWithPromise(
                tokenId,
                "fight_startdungeon",
                { heroId },
                15000,
              );
            } catch (fightErr) {
              // 200020：战斗未结算，等待1秒后重试一次
              if (fightErr.message?.includes("200020")) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 梦境战斗服务器处理中(200020)，等待1秒后重试...`,
                  type: "warning",
                });
                await new Promise(r => setTimeout(r, 1000));
                fightResult = await tokenStore.sendMessageWithPromise(
                  tokenId,
                  "fight_startdungeon",
                  { heroId },
                  15000,
                );
              } else {
                throw fightErr;
              }
            }

            fightCount++;
            const isWin = fightResult?.isWin;
            const dungeonId = fightResult?.dungeonId || fightResult?.stageId || 0;
            const star = fightResult?.star || 0;

            if (isWin) {
              winCount++;
              consecutiveLosses = 0;
            } else {
              loseCount++;
              consecutiveLosses++;
            }

            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 第${fightCount}场${isWin ? "胜利" : "失败"}${star ? `（${star}星）` : ""}${!isWin ? `（连续失败${consecutiveLosses}次）` : ""}`,
              type: isWin ? "success" : "warning",
            });

            // 连续失败达到上限，停止该账号
            if (consecutiveLosses >= MAX_CONSECUTIVE_LOSSES) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 连续失败${consecutiveLosses}次，自动停止梦境战斗`,
                type: "warning",
              });
              break;
            }

            await new Promise((r) => setTimeout(r, _getModuleDelay('treasure')));

            // 6b. 领取本关梦境奖励
            if (dungeonId) {
              try {
                await tokenStore.sendMessageWithPromise(
                  tokenId,
                  "dungeon_reward",
                  { dungeonId },
                  10000,
                );
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 梦境奖励已领取（关卡${dungeonId}）`,
                  type: "info",
                });
              } catch (rewardErr) {
                // 奖励领取失败不阻断流程
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 梦境奖励领取失败: ${rewardErr.message || "未知"}`,
                  type: "warning",
                });
              }
            }

            // 战斗间隔，避免过快触发限流
            await new Promise((r) => setTimeout(r, _getModuleDelay('treasure')));
          } catch (fightError) {
            const fightErrorMsg = fightError.message || "";
            if (fightErrorMsg.includes("2600080") || fightErrorMsg.includes("2600050") || fightErrorMsg.includes("2600040")) {
              // 2600080: 无剩余次数, 2600050: 梦境未开放, 2600040: 已完成
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 梦境挑战结束（武将已阵亡）`,
                type: "info",
              });
              break; // 正常结束，跳出循环
            } else {
              // 其他错误，记录并退出
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 第${fightCount + 1}场战斗出错: ${fightErrorMsg}`,
                type: "error",
              });
              break;
            }
          }
        }

        tokenStatus.value[tokenId] = "completed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${token.name} 咸王梦境已完成（${winCount}胜${loseCount}负，共${fightCount}场） ===`,
          type: "success",
        });
      } catch (error) {
        const errorMsg = error.message || "";

        // 检查是否是2600040错误（已完成梦境挑战）
        if (errorMsg.includes("2600040") || errorMsg.includes("已完成梦境挑战")) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 已完成梦境挑战无需执行，跳过`,
            type: "info",
          });
          tokenStatus.value[tokenId] = "completed";
        } else if (errorMsg.includes("2600080") || errorMsg.includes("2600050")) {
          // 2600080: 已无剩余挑战次数, 2600050: 梦境未开放
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 梦境挑战已结束（无剩余次数或未开放）`,
            type: "info",
          });
          tokenStatus.value[tokenId] = "completed";
        } else {
          console.error(error);
          tokenStatus.value[tokenId] = "failed";
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 咸王梦境失败: ${error.message || "未知错误"}`,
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
    };

    await runStreaming(selectedTokens.value, processMengjing);

    // 批量重试失败账号
    const retryMax = batchSettings.defaultRetryCount || 2;
    const retryWait = batchSettings.retryDelay || 60000;
    let failed = selectedTokens.value.filter(id => tokenStatus.value[id] === "failed");
    for (let r = 0; r < retryMax && failed.length > 0; r++) {
      if (shouldStop.value) break;
      addLog({ time: new Date().toLocaleTimeString(), message: `等待${retryWait/1000}秒后重试 ${failed.length} 个失败账号（第${r+1}/${retryMax}轮）`, type: "info" });
      await new Promise(r2 => setTimeout(r2, retryWait));
      const cur = [...failed]; failed = [];
      await runStreaming(cur, processMengjing);
      cur.forEach(id => { if (tokenStatus.value[id] === "failed") failed.push(id); });
    }

    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("批量梦境结束");
  };

  /**
   * 一键购买梦境商品
   */
  const batchBuyDreamItems = async () => {
    if (selectedTokens.value.length === 0)
      return;

    if (!isDungeonOpen()) {
      message.warning("当前不是梦境开放时间（周三/周四/周日/周一）");
      return;
    }

    const purchaseList = batchSettings.dreamPurchaseList || [];
    if (purchaseList.length === 0) {
      message.warning("请先在设置中配置购买清单");
      return;
    }

    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    const processBuyDream = async (tokenId) => {
      if (shouldStop.value)
        return;
      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);
      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 开始梦境购买: ${token.name} ===`,
          type: "info",
        });
        await ensureConnection(tokenId);

        // 1. 获取角色信息以获得商店数据
        const roleInfo = await tokenStore.sendMessageWithPromise(
          tokenId,
          "role_getroleinfo",
          {},
          15000,
        );

        if (!roleInfo || !roleInfo.role || !roleInfo.role.dungeon || !roleInfo.role.dungeon.merchant) {
          throw new Error("无法获取梦境商店数据");
        }

        const merchantData = roleInfo.role.dungeon.merchant;
        const levelId = roleInfo.role.levelId || 0;
        let successCount = 0;
        let failCount = 0;

        const operations = [];

        for (const itemKey of purchaseList) {
          const [targetMerchantId, targetItemIndex] = itemKey.split("-").map(Number);

          const merchantItems = merchantData[targetMerchantId];
          if (merchantItems) {
            for (let pos = 0; pos < merchantItems.length; pos++) {
              if (merchantItems[pos] === targetItemIndex) {
                operations.push({
                  merchantId: targetMerchantId,
                  index: targetItemIndex,
                  pos,
                });
              }
            }
          }
        }
        operations.sort((a, b) => {
          if (a.merchantId !== b.merchantId)
            return a.merchantId - b.merchantId;
          return b.pos - a.pos;
        });

        for (const op of operations) {
          if (shouldStop.value)
            break;

          if (levelId < 4000) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 关卡数小于4000，无法购买`,
              type: "warning",
            });
            return;
          }

          try {
            const response = await tokenStore.sendMessageWithPromise(
              tokenId,
              "dungeon_buymerchant",
              {
                id: op.merchantId,
                index: op.index,
                pos: op.pos,
              },
              5000,
            );

            if (response && response.reward) {
              successCount++;
              const merchantName = merchantConfig[op.merchantId] ? merchantConfig[op.merchantId].name : `商人${op.merchantId}`;
              const itemName = merchantConfig[op.merchantId] && merchantConfig[op.merchantId].items[op.index] ? merchantConfig[op.merchantId].items[op.index] : `商品${op.index}`;

              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 购买成功: ${merchantName} - ${itemName}`,
                type: "success",
              });
            } else {
              failCount++;
            }
          } catch (err) {
            failCount++;
          }
          await new Promise((r) => setTimeout(r, _getModuleDelay('treasure')));
        }

        tokenStatus.value[tokenId] = "completed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${token.name} 梦境购买完成: 成功${successCount}, 失败${failCount} ===`,
          type: "success",
        });
      } catch (error) {
        console.error(error);
        tokenStatus.value[tokenId] = "failed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 梦境购买失败: ${error.message || "未知错误"}`,
          type: "error",
        });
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

    await runStreaming(selectedTokens.value, processBuyDream);

    // 批量重试失败账号
    const retryMax = batchSettings.defaultRetryCount || 2;
    const retryWait = batchSettings.retryDelay || 60000;
    let failed = selectedTokens.value.filter(id => tokenStatus.value[id] === "failed");
    for (let r = 0; r < retryMax && failed.length > 0; r++) {
      if (shouldStop.value) break;
      addLog({ time: new Date().toLocaleTimeString(), message: `等待${retryWait/1000}秒后重试 ${failed.length} 个失败账号（第${r+1}/${retryMax}轮）`, type: "info" });
      await new Promise(r2 => setTimeout(r2, retryWait));
      const cur = [...failed]; failed = [];
      await runStreaming(cur, processBuyDream);
      cur.forEach(id => { if (tokenStatus.value[id] === "failed") failed.push(id); });
    }

    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("批量梦境购买结束");
  };

  // 灯神势力信息：魏1/蜀2/吴3/群4/深海5（深海不限阵营、最多10层；魏蜀吴群最多17层）
  const GENIE_NAMES = { 1: "魏国", 2: "蜀国", 3: "吴国", 4: "群雄", 5: "深海" };
  // 深海挑战统计键（role.statistics）：值=本周已用次数；role.statisticsTime 同键记录最近一次挑战时间，
  // 仅当最近一次挑战落在"本周一 00:00 之后"才计为本周已用，否则本周按 0 处理（每周一自动刷新）
  const WEEKLY_GENIE_KEY = "pearl:genie:battle";

  /**
   * 灯神挑战
   * 按用户指定的势力（魏/蜀/吴/群/深海）逐层挑战灯神，使用批量设置中选择的预设阵容。
   * 魏蜀吴群：从该势力"当前进度层"（role.genie 已通关数 + 1）开始，赢则推进下一层；
   * 失败不停止，停留当前层继续挑战直到当日次数用尽/全部通关/出错或结果无法判定才停止该势力；每日 10 次（四国共享）。
   * 深海(5)：不限阵营，按账号设置的"深海预设阵容"逐层挑战（最高 10 层），次数为每周 10 次（每周一刷新），与魏蜀吴群互不影响。
   * @param {number[]} [genieIds=[1,2,3,4]] - 要挑战的势力 id 列表（魏1/蜀2/吴3/群4/深海5）
   * @param {number} [formation=1] - 使用的预设阵容编号（1-6）
   * @param {object|number} [options={}] - 附加配置；可传 { dailyLimit: 每日总次数上限(默认10) } 或 { weeklyLimit: 深海每周次数上限(默认10) }
   */
  const batchGenieChallenge = async (genieIds = [1, 2, 3, 4], formation = 1, options = {}) => {
    const genieOpts = options && typeof options === "object" ? options : { dailyLimit: Number(options) || undefined };
    const genieDailyLimit = Math.max(1, Math.floor(Number(genieOpts.dailyLimit) || 10));
    if (selectedTokens.value.length === 0)
      return;

    const targetGenieIds = Array.isArray(genieIds) && genieIds.length > 0
      ? genieIds.filter((g) => GENIE_NAMES[g] !== undefined)
      : [1, 2, 3, 4];
    if (targetGenieIds.length === 0) {
      message.warning("灯神挑战：请至少选择一个势力（魏/蜀/吴/群/深海）");
      return;
    }
    const targetFormation = Number(formation) || 1;
    const targetGenieNames = targetGenieIds.map((g) => GENIE_NAMES[g]).join("、");

    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    const processGenieChallenge = async (tokenId) => {
      if (shouldStop.value)
        return;
      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);
      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 开始灯神挑战: ${token.name}（${targetGenieNames}）===`,
          type: "info",
        });
        await ensureConnection(tokenId);
        if (shouldStop.value)
          return;

        // 1. 角色信息辅助：拉取 role（含灯神进度 role.genie 与今日统计）
        const fetchRole = async () => {
          const res = await tokenStore.sendMessageWithPromise(
            tokenId,
            "role_getroleinfo",
            {},
            batchSettings.defaultCommandTimeout || 5000,
          );
          return res?.role || res?.data?.role || {};
        };

        // 挑战次数上限：魏蜀吴群为每日共享（默认 10 次/天）；深海为每周独立（默认 10 次/周，每周一刷新）
        const dailyLimit = genieDailyLimit;
        const weeklyLimit = Math.max(1, Math.floor(Number(genieOpts.weeklyLimit) || 10));

        // 从 role 探测"已用灯神挑战次数"：
        // 服务器把次数记录在 role.statistics / role.statisticsTime（键随版本可能变化）。
        const probeKeys = [
          "genie:challenge", "genie:battle", "genie:daily:challenge",
          "genie:daily:battle", "genie:fight", "genie:daily:fight",
        ];
        const toMs = (v) => {
          if (v === undefined || v === null || v === "")
            return null;
          const n = Number(v);
          if (Number.isNaN(n))
            return null;
          return n < 1e12 ? n * 1000 : n; // 兼容秒/毫秒时间戳
        };
        const detectUsed = (role, genieId) => {
          const stats = (role && (role.statistics || role.stats)) || {};
          const timeMap = (role && (role.statisticsTime || role.statsTime)) || {};
          if (genieId === 5) {
            // 深海挑战：周计数。最近一次挑战在本周内 → statistics 即本周已用；不在本周/无记录 → 本周为 0
            const now = new Date();
            const monday0 = new Date(now);
            monday0.setHours(0, 0, 0, 0);
            monday0.setDate(monday0.getDate() - ((monday0.getDay() + 6) % 7)); // 本周一 00:00
            const lastTs = toMs(timeMap[WEEKLY_GENIE_KEY]);
            const rawUsed = Math.max(0, Math.floor(Number(stats[WEEKLY_GENIE_KEY]) || 0));
            return {
              key: WEEKLY_GENIE_KEY,
              used: lastTs !== null && lastTs >= monday0.getTime() ? rawUsed : 0,
            };
          }
          const today0 = new Date();
          today0.setHours(0, 0, 0, 0);
          const isToday = (v) => {
            const ms = toMs(v);
            return ms !== null && ms >= today0.getTime();
          };
          for (const key of probeKeys) {
            if (isToday(timeMap[key])) {
              return { key, used: Math.max(0, Math.floor(Number(stats[key]) || 0)) };
            }
          }
          // 兜底：扫描所有含 genie 且今天有记录的键（排除深海周统计键/免费扫荡/购买类，取数值最大的作为挑战计数）
          const found = Object.keys(timeMap)
            .filter((k) => /genie|Genie/.test(k) && k !== WEEKLY_GENIE_KEY && isToday(timeMap[k]) && !/(free|sweep|buy|benefit)/i.test(k))
            .map((k) => ({ key: k, used: Math.max(0, Math.floor(Number(stats[k]) || 0)) }))
            .sort((a, b) => b.used - a.used);
          return found[0] || null;
        };

        const role = await fetchRole();
        if (shouldStop.value)
          return;
        const petUId = role?.pet?.petUId || role?.petUId || "";

        await new Promise((r) => setTimeout(r, _getModuleDelay('tower')));

        // 2. 获取预设队伍（阵容 + 主公武器）
        // 说明：presetteam_getinfo 每次实时读取服务器，但游戏端刚保存预设时服务器存在同步窗口
        // （仅发 getinfo 可能读到旧数据），需要"切换保存"动作触发服务器把账号最新预设同步到当前会话，
        // 这与「游戏功能→阵容卡片→刷新数据」的内部逻辑一致（getinfo→saveteam 切到其他槽→切回原槽→再 getinfo）。
        // 因此挑战开始时先执行一次该刷新机制，并在每个势力开始前重读一次，批量运行期间游戏端修改阵容也能被感知。
        const loadPresetTeam = async () => {
          const presetTeamRes = await tokenStore.sendMessageWithPromise(
            tokenId,
            "presetteam_getinfo",
            {},
            batchSettings.defaultCommandTimeout || 5000,
          );
          const presetInfo =
            presetTeamRes?.presetTeamInfo?.presetTeamInfo
            || presetTeamRes?.presetTeamInfo
            || presetTeamRes?.presetTeamMap
            || {};
          let teamData = presetInfo[String(targetFormation)] || presetInfo[targetFormation] || {};
          if (!teamData?.teamInfo || Object.keys(teamData.teamInfo).length === 0) {
            // 目标队伍为空时回退到第一个有阵容的队伍
            const firstValid = Object.entries(presetInfo).find(([, t]) => t?.teamInfo && Object.keys(t.teamInfo).length > 0);
            if (firstValid) {
              teamData = firstValid[1];
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `⚠️ ${token.name} 预设阵容${targetFormation}为空，自动使用队伍${firstValid[0]}`,
                type: "warning",
              });
            }
          }
          const lordWeaponId = teamData?.weapon?.weaponId || 0;
          const battleTeam = {};
          for (const [slot, hero] of Object.entries(teamData?.teamInfo || {})) {
            if (hero?.heroId !== undefined && hero?.heroId !== null) {
              battleTeam[slot] = hero.heroId;
            }
          }
          return { presetInfo, teamData, lordWeaponId, battleTeam };
        };

        // 阵容→刷新数据 同步机制：通过"切换保存"触发服务器下发账号最新预设
        const syncPresetFromServer = async () => {
          const t = batchSettings.defaultCommandTimeout || 5000;
          const r1 = await tokenStore.sendMessageWithPromise(
            tokenId,
            "presetteam_getinfo",
            {},
            t,
          );
          const teams = r1?.presetTeamInfo?.presetTeamInfo || {};
          const ids = Object.keys(teams)
            .filter((k) => /^\d+$/.test(k))
            .map(Number)
            .sort((a, b) => a - b);
          const useId = r1?.presetTeamInfo?.useTeamId || 1;
          const otherId = ids.find((i) => i !== useId);
          if (otherId) {
            await tokenStore.sendMessageWithPromise(
              tokenId,
              "presetteam_saveteam",
              { teamId: otherId },
              t,
            );
            await new Promise((r) => setTimeout(r, 250));
            await tokenStore.sendMessageWithPromise(
              tokenId,
              "presetteam_saveteam",
              { teamId: useId },
              t,
            );
            await new Promise((r) => setTimeout(r, 250));
          } else {
            // 只有一个预设槽时，仅做一次 saveteam 触发服务器同步
            await tokenStore.sendMessageWithPromise(
              tokenId,
              "presetteam_saveteam",
              { teamId: useId },
              t,
            );
            await new Promise((r) => setTimeout(r, 250));
          }
        };
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 正在同步服务器预设（复用"阵容→刷新数据"机制）...`,
          type: "info",
        });
        try {
          await syncPresetFromServer();
        } catch (e) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `⚠️ ${token.name} 预设同步失败，继续读取：${e?.message || e}`,
            type: "warning",
          });
        }
        if (shouldStop.value)
          return;

        let { lordWeaponId, battleTeam } = await loadPresetTeam();

        if (Object.keys(battleTeam).length === 0) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `⚠️ ${token.name} 未获取到有效上阵阵容（预设${targetFormation}），跳过灯神挑战`,
            type: "warning",
          });
          tokenStatus.value[tokenId] = "completed";
          return;
        }

        // 3. 逐个势力发起灯神挑战：从该势力当前进度层（role.genie 已通关层数+1）开始，
        //    赢则推进下一层；失败不停止势力，继续挑战当前层直到次数用尽/全部通关/出错才停止。
        //    魏蜀吴群每日 10 次共享（用尽后不再挑战剩余每日势力）；深海每周 10 次独立（每周一刷新）。
        const MAX_ROUNDS = 25; // 安全上限（魏蜀吴群最高 17 层、深海 10 层，含冗余防御）
        for (const genieId of targetGenieIds) {
          if (shouldStop.value)
            break;
          const isDeepSea = genieId === 5;
          const periodLabel = isDeepSea ? "本周" : "今日";
          const periodLimit = isDeepSea ? weeklyLimit : dailyLimit;
          // 每个势力开始前重读一次服务器预设（刷新机制后拿到最新数据），
          // 批量运行期间在游戏端修改阵容也能被感知
          try {
            const freshTeam = await loadPresetTeam();
            if (Object.keys(freshTeam.battleTeam).length > 0) {
              lordWeaponId = freshTeam.lordWeaponId;
              battleTeam = freshTeam.battleTeam;
            }
          } catch (_) { /* 重读失败则沿用现有阵容 */ }
          // 进入该势力时按对应周期（日/周）检测已用次数
          const detected = detectUsed(role, genieId);
          let usedToday = detected ? detected.used : 0; // 已用次数（读不到时为本地计数）
          let usedTodayKnown = !!detected;
          let winCount = 0;
          let loseCount = 0;
          // 当前已通关层数索引：0 表示尚未通关（下一场打第 1 层）
          let curIndex = Number(role.genie?.[genieId]);
          if (Number.isNaN(curIndex) || curIndex < 0)
            curIndex = 0;
          const startLayer = curIndex + 1;
          const maxLayer = isDeepSea ? 10 : 17; // 深海最高 10 层，魏蜀吴群最高 17 层
          // 已全部通关（如深海第10层、魏蜀吴第17层）则跳过该势力
          if (curIndex >= maxLayer - 1) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `✅ ${token.name} ${GENIE_NAMES[genieId]}灯神已全部通关（第${maxLayer}层满），无需挑战`,
              type: "success",
            });
            continue;
          }
          let exhaustToday = false; // 次数用尽标志（魏蜀吴群用尽后不再挑战剩余每日势力）

          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 挑战${GENIE_NAMES[genieId]}灯神：当前进度第${startLayer}层，使用预设阵容${targetFormation}${usedTodayKnown ? `，${periodLabel}已挑战 ${usedToday}/${periodLimit} 次` : `（未能读取${periodLabel}已用次数，本地按≤${periodLimit}次控制，超限以服务器为准）`}`,
            type: "info",
          });

          for (let round = 0; round < MAX_ROUNDS; round++) {
            if (shouldStop.value || exhaustToday)
              break;

            // 次数用尽则停止（仅当能从 role 读到周期已用时生效）
            if (usedTodayKnown && usedToday >= periodLimit) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `ℹ️ ${token.name} ${GENIE_NAMES[genieId]}灯神${periodLabel}挑战次数已用尽（${usedToday}/${periodLimit}），停止挑战`,
                type: "info",
              });
              exhaustToday = true;
              break;
            }

            const curLayer = curIndex + 1;
            let fightResp;
            let fightErrMsg = "";
            try {
              fightResp = await tokenStore.sendMessageWithPromise(
                tokenId,
                "fight_startgenie",
                { genieId, battleTeam, lordWeaponId, petUId },
                batchSettings.battleCommandTimeout || 12000,
              );
            } catch (fightErr) {
              // 200020：战斗未结算/服务器处理中，等待后重试一次
              if (fightErr.message?.includes("200020")) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} ${GENIE_NAMES[genieId]}灯神战斗服务器处理中(200020)，等待1秒后重试...`,
                  type: "warning",
                });
                await new Promise((r) => setTimeout(r, 1000));
                try {
                  fightResp = await tokenStore.sendMessageWithPromise(
                    tokenId,
                    "fight_startgenie",
                    { genieId, battleTeam, lordWeaponId, petUId },
                    batchSettings.battleCommandTimeout || 12000,
                  );
                } catch (e2) {
                  fightErrMsg = e2?.message || "";
                }
              } else {
                fightErrMsg = fightErr.message || "";
              }
            }

            if (!fightResp || fightErrMsg) {
              const errMsg = fightErrMsg || (fightResp && fightResp.code ? String(fightResp.code) : "");
              // 无剩余次数/未开放/已通关等情况视为正常结束
              if (errMsg.includes("2600040") || errMsg.includes("2600050") || errMsg.includes("2600080")) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `ℹ️ ${token.name} ${GENIE_NAMES[genieId]}灯神第${curLayer}层挑战结束（${errMsg}）`,
                  type: "info",
                });
                break;
              }
              // 3300020：进度不一致（本地读到的目标层可能已通关/服务器结算延迟）
              // → 先刷新服务器真实进度；若已推进则校准后从下一层继续，否则等待重试一次
              if (errMsg.includes("3300020")) {
                let calIdx = curIndex;
                try {
                  const calRole = await fetchRole();
                  const calN = Number(calRole?.genie?.[genieId]);
                  if (!Number.isNaN(calN))
                    calIdx = calN;
                  const calDet = detectUsed(calRole, genieId);
                  if (calDet) {
                    usedToday = calDet.used;
                    usedTodayKnown = true;
                  }
                } catch (_) {
                  /* 刷新失败按本地进度处理 */
                }
                if (calIdx > curIndex) {
                  curIndex = calIdx;
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `ℹ️ ${token.name} ${GENIE_NAMES[genieId]}灯神第${curLayer}层返回进度不一致(3300020)，检测到服务器实际进度已至第${curIndex + 1}层，已校准并继续挑战`,
                    type: "warning",
                  });
                  continue; // 重新按校准后进度挑战下一层
                }
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `ℹ️ ${token.name} ${GENIE_NAMES[genieId]}灯神第${curLayer}层返回进度不一致(3300020)，等待2秒后按当前进度重试...`,
                  type: "warning",
                });
                await new Promise((r) => setTimeout(r, 2000));
                try {
                  fightResp = await tokenStore.sendMessageWithPromise(
                    tokenId,
                    "fight_startgenie",
                    { genieId, battleTeam, lordWeaponId, petUId },
                    batchSettings.battleCommandTimeout || 12000,
                  );
                  fightErrMsg = "";
                } catch (e2) {
                  fightErrMsg = e2?.message || "";
                }
                if (!fightResp || fightErrMsg) {
                  if (fightErrMsg.includes("3300020")) {
                    addLog({
                      time: new Date().toLocaleTimeString(),
                      message: `${token.name} ${GENIE_NAMES[genieId]}灯神第${curLayer}层重试仍返回3300020（本地索引=${curIndex}，刷新索引=${calIdx}，role.genie=${JSON.stringify(role?.genie ?? null)?.slice(0, 200) ?? "null"}），请核对游戏内实际进度后手动挑战`,
                      type: "error",
                    });
                  } else {
                    addLog({
                      time: new Date().toLocaleTimeString(),
                      message: `${token.name} ${GENIE_NAMES[genieId]}灯神第${curLayer}层重试仍出错: ${fightErrMsg || "未知错误"}`,
                      type: "error",
                    });
                  }
                  break;
                }
                // 重试成功，继续执行下方胜负判定流程
              } else {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} ${GENIE_NAMES[genieId]}灯神第${curLayer}层挑战出错: ${errMsg || "未知错误"}`,
                  type: "error",
                });
                break;
              }
            }

            usedToday += 1; // 本地次数推进（若可读周期统计，随后按刷新结果校准）

            // 4. 判定胜负：
            //    - 战斗响应 battleData.result.sponsor=我方 / accept=守关（历史实现漏了 .result 层级导致误判失败）
            //    - 兜底：每场后刷新角色，若 role.genie 进度推进则视为胜利
            const bdResult = fightResp?.battleData?.result || {};
            const sponsorHp = Number(bdResult?.sponsor?.ext?.curHP);
            const acceptHp = Number(bdResult?.accept?.ext?.curHP);
            const hpOk = !Number.isNaN(sponsorHp) && !Number.isNaN(acceptHp);
            const winByHp = hpOk && sponsorHp > 0 && acceptHp === 0;

            // 刷新角色：校准进度层 + 更新周期已用次数
            let nextIndex = curIndex;
            let winByProgress = false;
            let refreshFailed = false;
            try {
              const freshRole = await fetchRole();
              const freshIdx = Number(freshRole?.genie?.[genieId]);
              if (!Number.isNaN(freshIdx)) {
                nextIndex = freshIdx;
                if (nextIndex > curIndex)
                  winByProgress = true;
              }
              const freshDetected = detectUsed(freshRole, genieId);
              if (freshDetected) {
                usedToday = freshDetected.used;
                usedTodayKnown = true;
              }
            } catch (e) {
              refreshFailed = true;
            }

            // 进度推进一定为胜；血量可读时以血量判定为准
            const isWin = winByProgress || (hpOk && winByHp);

            if (isWin) {
              winCount++;
              curIndex = Math.max(nextIndex, curIndex + 1);
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} ${GENIE_NAMES[genieId]}灯神第${curLayer}层挑战成功🎉${hpOk ? `（我方剩余${sponsorHp} / 敌方剩余${acceptHp}）` : ""}，当前进度第${curIndex + 1}层`,
                type: "success",
              });
              // 达到该势力最高层（魏蜀吴群 17 层 / 深海 10 层）即全部通关，结束本势力挑战
              if (curIndex >= maxLayer - 1) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `🎉 ${token.name} ${GENIE_NAMES[genieId]}灯神已全部通关（第${maxLayer}层满）`,
                  type: "success",
                });
                break;
              }
            } else {
              loseCount++;
              if (!hpOk && refreshFailed) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} ${GENIE_NAMES[genieId]}灯神第${curLayer}层结果无法判定（血量字段缺失且角色刷新失败），为安全起见停止该势力`,
                  type: "warning",
                });
                break;
              }
              // 单次失败不停止势力：停留当前层继续挑战，直到打赢推进/次数用尽/正常结束（次数用尽由循环顶部判断退出）
              const remainCnt = Math.max(0, periodLimit - usedToday);
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} ${GENIE_NAMES[genieId]}灯神第${curLayer}层挑战失败（我方剩余${hpOk ? sponsorHp : "?"} / 敌方剩余${hpOk ? acceptHp : "?"}），继续挑战${remainCnt > 0 ? `（${periodLabel}剩余约 ${remainCnt} 次）` : ""}`,
                type: "warning",
              });
            }
            await new Promise((r) => setTimeout(r, _getModuleDelay('tower')));
          }

          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} ${GENIE_NAMES[genieId]}灯神挑战结束：${winCount}胜${loseCount}负${usedTodayKnown ? `（${periodLabel}已挑战 ${usedToday}/${periodLimit} 次）` : ""}${winCount > 0 ? `，已推进至第${curIndex + 1}层` : ""}`,
            type: "info",
          });

          if (exhaustToday)
            break; // 次数用尽，不再挑战同周期的剩余势力
        }

        tokenStatus.value[tokenId] = "completed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${token.name} 灯神挑战完成（${targetGenieNames}） ===`,
          type: "success",
        });
      } catch (error) {
        console.error(error);
        tokenStatus.value[tokenId] = "failed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 灯神挑战失败: ${error.message || "未知错误"}`,
          type: "error",
        });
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

    await runStreaming(selectedTokens.value, processGenieChallenge);

    // 批量重试失败账号
    const retryMax = batchSettings.defaultRetryCount || 2;
    const retryWait = batchSettings.retryDelay || 60000;
    let failed = selectedTokens.value.filter(id => tokenStatus.value[id] === "failed");
    for (let r = 0; r < retryMax && failed.length > 0; r++) {
      if (shouldStop.value) break;
      addLog({ time: new Date().toLocaleTimeString(), message: `等待${retryWait/1000}秒后重试 ${failed.length} 个失败账号（第${r+1}/${retryMax}轮）`, type: "info" });
      await new Promise(r2 => setTimeout(r2, retryWait));
      const cur = [...failed]; failed = [];
      await runStreaming(cur, processGenieChallenge);
      cur.forEach(id => { if (tokenStatus.value[id] === "failed") failed.push(id); });
    }

    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("批量灯神挑战结束");
  };

  /**
   * 深海挑战（副本）
   * 深海即灯神第 5 个势力（genieId=5）：深海怪物，不限阵营、最多 10 层。
   * 阵容使用账号设置中单独配置的"深海预设阵容"（deepSeaFormation，1-6，与灯神预设相互独立）。
   * 次数规则：与魏蜀吴群灯神互不影响，按"每周 10 次"计（每周一 00:00 刷新，统计键 role.statistics["pearl:genie:battle"]）。
   * 战斗请求复用 fight_startgenie（genieId=5）。
   * @param {number} [formation=1] - 使用的预设阵容编号（1-6）
   * @param {object|number} [options={}] - 附加配置；可传 { weeklyLimit: 每周挑战次数上限(默认10) } 或直接传数字
   */
  const batchDeepSeaChallenge = async (formation = 1, options = {}) => {
    const genieOpts = options && typeof options === "object" ? options : { weeklyLimit: Number(options) || undefined };
    const weeklyLimit = Math.max(1, Math.floor(Number(genieOpts.weeklyLimit) || 10));
    if (selectedTokens.value.length === 0)
      return;
    // 深海挑战次数为"每周"周期，内部按 genieId=5 走周计数检测；weeklyLimit 作为每周次数上限传入
    return batchGenieChallenge([5], formation, { weeklyLimit });
  };

  return {
    batchbaoku13,
    batchbaoku45,
    batchmengjing,
    batchBuyDreamItems,
    batchGenieChallenge,
    batchDeepSeaChallenge,
  };
}
