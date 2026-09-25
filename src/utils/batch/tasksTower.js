/**
 * 爬塔类任务
 * 包含: climbTower, climbWeirdTower, batchClaimFreeEnergy
 */

import { getModuleDelayCompat, awaitBatchInterval } from "@/utils/batch/delayManager";

/**
 * 创建爬塔类任务执行器
 * @param {Object} deps - 依赖项
 * @returns {Object} 任务函数集合
 */
export function createTasksTower(deps) {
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
    currentSettings,
    loadSettings,
    getModuleDelay,
  } = deps;

  // 使用集中式延迟管理器（兼容新旧API，确保至少1000ms避免连续请求被服务端拒绝）
  const _getModuleDelay = (moduleName) => {
    let delay;
    if (getModuleDelay) {
      delay = getModuleDelay(moduleName);
    } else {
      delay = getModuleDelayCompat(moduleName, batchSettings);
    }
    return Math.max(delay, 1000);
  };

  // 默认配置
  const DEFAULT_CONFIG = {
    commandDelay: 1000,
    maxActive: 3,
    maxClimbCount: 100,
    maxRetries: 3,
    retryDelay: 2000,
    connectionTimeout: 30000,
  };

  /**
   * 安全延迟函数，支持停止信号
   */
  const safeDelay = async (ms, checkInterval = 100) => {
    const endTime = Date.now() + ms;
    while (Date.now() < endTime && !shouldStop.value) {
      await new Promise(r => setTimeout(r, Math.min(checkInterval, endTime - Date.now())));
    }
    return !shouldStop.value;
  };

  /**
   * 带重试的API调用
   * ✅ 优先使用用户配置,智能识别命令类型
   */
  const callWithRetry = async (tokenId, command, params, options = {}) => {
    // ✅ 智能识别命令类型获取超时配置
    const getTimeout = (cmd) => {
      const isBattleCommand = cmd.includes('fight') || 
                              cmd.includes('tower') || 
                              cmd.includes('evo') ||
                              cmd.includes('arena');
      
      return isBattleCommand
        ? (batchSettings.battleCommandTimeout || 15000)
        : (batchSettings.defaultCommandTimeout || 5000);
    };
    
    const { 
      timeout = getTimeout(command),  // ✅ 优先使用智能识别的配置
      retries = batchSettings.defaultRetryCount !== undefined ? batchSettings.defaultRetryCount : 2, 
      retryDelay = batchSettings.retryDelay || 1000 
    } = options;
    
    // ✅ 可重试的错误码：仅 400340、200750、11800010
    const RETRYABLE_ERRORS = ['400340', '200750', '11800010'];
    const isRetryable = (msg) => RETRYABLE_ERRORS.some(code => msg.includes(code));

    for (let i = 0; i <= retries; i++) {
      if (shouldStop.value) throw new Error('用户取消操作');
      
      try {
        const result = await tokenStore.sendMessageWithPromise(
          tokenId, command, params, timeout
        );
        return result;
      } catch (err) {
        const errorMsg = err.message || '';
        const isLastAttempt = i === retries;
        
        // ✅ 200020错误：换皮闯关未开启或状态异常，不重试
        if (errorMsg.includes('200020')) {
          if (command === 'towers_start') {
            throw new Error(`换皮闯关未开启或状态异常 (200020)`);
          }
          throw err;
        }
        
        // ✅ 7900021错误：换皮闯关不在活动时间内，不重试
        if (errorMsg.includes('7900021')) {
          throw new Error(`换皮闯关不在活动时间内 (7900021)`);
        }
        
        // ✅ 200330错误：无效的ID（通常是重复start导致），不重试
        if (errorMsg.includes('200330')) {
          if (command === 'towers_start') {
            throw new Error(`换皮闯关已开启，无需重复start (200330)`);
          }
          throw err;
        }
        
        // ✅ 400000错误：已上限，不重试
        if (errorMsg.includes('400000')) {
          throw new Error('已达次数上限 (400000)');
        }
        
        // 某些错误不需要重试
        if (err.message?.includes('1500010') || // 已通关
            err.message?.includes('1500020')) { // 能量不足
          throw err;
        }
        
        // ✅ tower_claimreward 的 -10006 错误不输出日志（当前未有宝箱触发）
        if (command === 'tower_claimreward' && err.message?.includes('-10006')) {
          throw err;
        }
        
        // ✅ 怪异塔 evotower_claimreward 的 12200030 错误：无可领取奖励，不重试
        if (command === 'evotower_claimreward' && errorMsg.includes('12200030')) {
          throw new Error('暂无可领取的宝箱奖励 (12200030)');
        }
        
        // ✅ 怪异塔 evotower_claimtask 的 12200040 错误：任务奖励已领取或不存在，不重试
        if (command === 'evotower_claimtask' && errorMsg.includes('12200040')) {
          throw new Error('任务奖励已领取或不存在 (12200040)');
        }
        
        // ✅ 怪异塔 evotower_readyfight 的错误不重试（由调用方处理）
        if (command === 'evotower_readyfight') {
          throw err;
        }
        
        // ✅ 仅对可重试错误码（400340、200750、11800010）直接抛出，交由批量重试处理
        if (isRetryable(errorMsg)) {
          // retries=0 表示调用方自行处理错误，不打 warning 干扰日志
          if (retries > 0) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `API ${command}: ${errorMsg.substring(0, 50)}，交由批量重试处理`,
              type: 'warning',
            });
          }
          throw err;
        }
        
        // 非可重试错误也直接抛出
        throw err;
      }
    }
  };

  /**
   * 安全恢复阵容
   */
  const safeRestoreFormation = async (tokenId, tokenName, originalFormation) => {
    if (!originalFormation) return;
    
    try {
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `${tokenName} 正在恢复原阵容...`,
        type: "info",
      });
      
      await tokenStore.sendMessageWithPromise(
        tokenId,
        "presetteam_saveteam",
        { teamId: originalFormation },
        5000,
      );
      
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `${tokenName} 已恢复原阵容${originalFormation}`,
        type: "success",
      });
    } catch (restoreErr) {
      const errorMsg = restoreErr.message || '';
      if (errorMsg.includes('200020')) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${tokenName} 原阵容${originalFormation}已是当前阵容`,
          type: "info",
        });
      } else {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${tokenName} 恢复阵容失败: ${restoreErr.message}`,
          type: "warning",
        });
      }
    }
  };

  /**
   * 安全关闭连接
   */
  const safeCloseConnection = async (tokenId, tokenName) => {
    // ✅ 分离关闭WS和释放槽位，确保即使关闭WS失败，槽位也一定会释放
    try {
      tokenStore.closeWebSocketConnection(tokenId);
    } catch (closeErr) {
      // 忽略关闭失败
    }
    try {
      releaseConnectionSlot();
    } catch (releaseErr) {
      // 忽略释放失败
    }
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `${tokenName} 连接已关闭 (队列: ${connectionQueue.active}/${batchSettings.maxActive})`,
      type: "info",
    });
  };

  /**
   * 爬塔
   */
  const climbTower = async () => {
    if (selectedTokens.value.length === 0) return;

    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    const processClimbTower = async (tokenId) => {
      if (shouldStop.value) return;

      tokenStatus.value[tokenId] = "running";

      const token = tokens.value.find((t) => t.id === tokenId);
      const tokenSettings = loadSettings ? (loadSettings(tokenId) || currentSettings) : currentSettings;

      let originalFormation = null;
      let isSwitched = false;
      let roleInfo = null;

      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 开始爬塔: ${token.name} ===`,
          type: "info",
        });

        await ensureConnection(tokenId);

        // 获取初始信息
        await callWithRetry(tokenId, "tower_getinfo", {}).catch(() => {});
        roleInfo = await callWithRetry(tokenId, "role_getroleinfo", {});
        let energy = roleInfo?.role?.tower?.energy || 0;
        
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 初始体力: ${energy}`,
          type: "info",
        });

        // ✅ 判断体力是否为0，无体力则跳过执行
        if (energy <= 0) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 当前无体力，无法爬塔，跳过执行`,
            type: "warning",
          });
          tokenStatus.value[tokenId] = "completed";
          return;
        }

        // 获取并保存原始阵容
        const teamInfo = await callWithRetry(tokenId, "presetteam_getinfo", {}, { retries: 2 });
        
        originalFormation = teamInfo?.presetTeamInfo?.useTeamId;
        
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 原始阵容: ${originalFormation}`,
          type: "info",
        });

        // 切换阵容
        if (originalFormation !== tokenSettings.towerFormation) {
          await callWithRetry(tokenId, "presetteam_saveteam", { teamId: tokenSettings.towerFormation });
          isSwitched = true;
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `成功切换到阵容${tokenSettings.towerFormation}`,
            type: "info",
          });
        }

        // ✅ 爬塔前尝试领取宝箱奖励
        try {
          await callWithRetry(tokenId, "tower_claimreward", {}, { retries: 1 });
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 成功领取宝箱奖励`,
            type: "success",
          });
        } catch (err) {
          // 忽略无可领取奖励的错误 (1500030)
          if (err.message?.includes("1500030")) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 暂无可领取的宝箱奖励`,
              type: "info",
            });
          } 
          // 忽略-10006错误（当前未有宝箱触发）
          else if (err.message?.includes("-10006")) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 领取宝箱奖励失败，当前无宝箱触发`,
              type: "info",
            });
          }
          // ✅ 忽略200120错误（奖励已领取/重复领奖）
          else if (err.message?.includes("200120")) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 宝箱奖励已领取，无需重复领取`,
              type: "info",
            });
          } else {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 领取宝箱奖励失败: ${err.message?.substring(0, 50)}`,
              type: "warning",
            });
          }
        }

        let count = 0;
        let successCount = 0;
        let failCount = 0;
        let consecutiveFailures = 0;
        let serverErrorCount = 0; // ✅ 服务器错误计数
        let rateLimitCount = 0; // ✅ 200400 操作过快计数
        let rewardClaimAttempt = 0; // ✅ 1500040 领奖尝试计数
        let serverErrorBreak = false; // ✅ 400340/200750/11800010导致的中断标记
        const claimedFloors = new Set(); // ✅ 本地缓存已领奖楼层，避免重复发包
        const MAX_CLIMB = tokenSettings.maxClimbCount || DEFAULT_CONFIG.maxClimbCount;

        while (energy > 0 && count < MAX_CLIMB && !shouldStop.value) {
          try {
            const towerResult = await callWithRetry(tokenId, "fight_starttower", {}, { retries: 2 });
            
            const battleData = towerResult?.battleData;
            let isSuccess = false;
            let curHP = 0;
            
            if (battleData) {
              curHP = battleData.result?.sponsor?.ext?.curHP || 0;
              isSuccess = curHP > 0;
            }
            
            count++;
            
            if (isSuccess) {
              successCount++;
              consecutiveFailures = 0;
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `✅ ${token.name} 爬塔第 ${count} 次 - 胜利`,
                type: "success",
              });
            } else {
              failCount++;
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `❌ ${token.name} 爬塔第 ${count} 次 - 失败`,
                type: "warning",
              });
            }

            // 间隔至少1秒，避免连续请求被服务端拒绝
            await safeDelay(_getModuleDelay('tower'));

            // 每5次刷新体力
            if (count % 5 === 0) {
              try {
                roleInfo = await callWithRetry(tokenId, "role_getroleinfo", {}, { retries: 1 });
                energy = roleInfo?.role?.tower?.energy || 0;
              } catch (e) {
                energy = Math.max(0, energy - 1);
              }
            } else {
              energy = Math.max(0, energy - 1);
            }
            
          } catch (err) {
            const errorMsg = err.message || '';
            
            // 已通关
            if (errorMsg.includes("1500010")) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 爬塔已全部通关`,
                type: "info",
              });
              break;
            }
            
            // 200020错误：战斗未结算，重试一次
            if (errorMsg.includes("200020")) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 战斗未结算(200020)，等待2秒后重试...`,
                type: "warning",
              });
              await safeDelay(2000);
              try {
                const retryResult = await callWithRetry(tokenId, "fight_starttower", {}, { retries: 0 });
                const retryBattleData = retryResult?.battleData;
                const retrySuccess = retryBattleData && retryBattleData.result?.sponsor?.ext?.curHP > 0;
                count++;
                if (retrySuccess) {
                  successCount++;
                  consecutiveFailures = 0;
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `✅ ${token.name} 爬塔第 ${count} 次(重试) - 胜利`,
                    type: "success",
                  });
                } else {
                  failCount++;
                  consecutiveFailures++;
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `❌ ${token.name} 爬塔第 ${count} 次(重试) - 失败`,
                    type: "warning",
                  });
                }
                await safeDelay(_getModuleDelay('tower'));
                if (count % 5 === 0) {
                  try {
                    roleInfo = await callWithRetry(tokenId, "role_getroleinfo", {}, { retries: 1 });
                    energy = roleInfo?.role?.tower?.energy || 0;
                  } catch (e) {
                    energy = Math.max(0, energy - 1);
                  }
                } else {
                  energy = Math.max(0, energy - 1);
                }
                continue;
              } catch (retryErr) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 重试仍失败: ${retryErr.message?.substring(0, 50)}`,
                  type: "error",
                });
                failCount++;
                consecutiveFailures++;
                if (consecutiveFailures >= 3) {
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 连续失败3次，停止爬塔`,
                    type: "error",
                  });
                  break;
                }
                await safeDelay(2000);
                try {
                  roleInfo = await callWithRetry(tokenId, "role_getroleinfo", {}, { retries: 1 });
                  energy = roleInfo?.role?.tower?.energy || 0;
                } catch (e) {}
                continue;
              }
            }
            
            // 操作过快 - 有重试上限
            if (errorMsg.includes("200400")) {
              rateLimitCount++;
              if (rateLimitCount >= 5) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 操作过快(200400)超过5次，停止爬塔`,
                  type: "error",
                });
                break;
              }
              await safeDelay(3000);
              continue;
            }
            
            // 奖励未领取
            if (errorMsg.includes("1500040")) {
              rewardClaimAttempt++;
              
              // ✅ 安全阀：领奖尝试超过3次仍失败，刷新状态后强制跳过
              if (rewardClaimAttempt > 3) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 奖励领取尝试超过3次仍被拦截，刷新状态后继续`,
                  type: "warning",
                });
                try {
                  roleInfo = await callWithRetry(tokenId, "role_getroleinfo", {}, { retries: 1 });
                  energy = roleInfo?.role?.tower?.energy || energy;
                } catch (_) {}
                rewardClaimAttempt = 0; // 重置计数，允许后续新楼层再次尝试
                continue;
              }
              
              const towerId = roleInfo?.role?.tower?.id;
              const rewardFloor = towerId !== undefined ? Math.floor(towerId / 10) : 0;
              
              // ✅ 本地缓存检查：该楼层是否已领取过
              if (rewardFloor > 0 && claimedFloors.has(rewardFloor)) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 第${rewardFloor}层奖励已领取过，跳过领奖直接继续`,
                  type: "info",
                });
                continue;
              }
              
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 检测到上座塔奖励未领取，尝试领取...`,
                type: "warning",
              });
              
              // ✅ 冷却延时3秒，防止高频请求被限流
              await safeDelay(3000);
              
              try {
                if (rewardFloor > 0) {
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 领取第${rewardFloor}层奖励...`,
                    type: "info",
                  });
                  
                  await tokenStore.sendGameMessage(tokenId, "tower_claimreward", { rewardId: rewardFloor }, { usePromise: true });
                  
                  // ✅ 领奖成功：立即标记已领取，并刷新 roleInfo 同步塔层状态
                  claimedFloors.add(rewardFloor);
                  rewardClaimAttempt = 0;
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 领取奖励成功`,
                    type: "success",
                  });
                  
                  try {
                    roleInfo = await callWithRetry(tokenId, "role_getroleinfo", {}, { retries: 1 });
                    energy = roleInfo?.role?.tower?.energy || energy;
                  } catch (_) {}
                  
                  await safeDelay(2000);
                  continue;
                } else {
                  // ✅ rewardFloor=0 无法获取塔层ID：刷新 roleInfo 同步状态，标记当前楼层避免重复
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 无法获取塔层ID，刷新状态后继续`,
                    type: "warning",
                  });
                  try {
                    roleInfo = await callWithRetry(tokenId, "role_getroleinfo", {}, { retries: 1 });
                    energy = roleInfo?.role?.tower?.energy || energy;
                    const newTowerId = roleInfo?.role?.tower?.id;
                    if (newTowerId !== undefined) {
                      const newFloor = Math.floor(newTowerId / 10);
                      if (newFloor > 0) claimedFloors.add(newFloor);
                    }
                  } catch (_) {}
                  await safeDelay(2000);
                  continue;
                }
              } catch (claimError) {
                const claimMsg = claimError.message || "";
                
                // ✅ 200120 重复领奖：标记已领取，跳过不再重试
                if (claimMsg.includes("200120")) {
                  claimedFloors.add(rewardFloor);
                  rewardClaimAttempt = 0;
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 第${rewardFloor}层奖励已被领取(200120)，跳过`,
                    type: "info",
                  });
                  try {
                    roleInfo = await callWithRetry(tokenId, "role_getroleinfo", {}, { retries: 1 });
                    energy = roleInfo?.role?.tower?.energy || energy;
                  } catch (_) {}
                  continue;
                }
                
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 领取奖励失败: ${claimMsg.substring(0, 50)}`,
                  type: "warning",
                });
                // ✅ 其他领奖失败也刷新 roleInfo 同步状态
                try {
                  roleInfo = await callWithRetry(tokenId, "role_getroleinfo", {}, { retries: 1 });
                  energy = roleInfo?.role?.tower?.energy || energy;
                } catch (_) {}
              }
              
              await safeDelay(3000);
              continue;
            }
            
            // ✅ 400340/200750/11800010 服务器错误 - 停止当前账号，交由批量重试处理
            if (errorMsg.includes("400340") || errorMsg.includes("200750") || errorMsg.includes("11800010")) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 服务器错误(${errorMsg.substring(0, 20)})，停止爬塔，等待批量重试`,
                type: "warning",
              });
              serverErrorBreak = true;
              break;
            }
            
            // 能量不足 - 结束
            if (errorMsg.includes("1500020")) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 能量不足`,
                type: "info",
              });
              break;
            }
            
            failCount++;
            consecutiveFailures++;
            
            if (!errorMsg.includes("1500020")) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `战斗出错: ${errorMsg.substring(0, 100)}`,
                type: "warning",
              });
            }
            
            // 连续失败3次，停止
            if (consecutiveFailures >= 3) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 连续失败3次，停止爬塔`,
                type: "error",
              });
              break;
            }
            
            await safeDelay(2000);
            
            // 刷新体力
            try {
              roleInfo = await callWithRetry(tokenId, "role_getroleinfo", {}, { retries: 1 });
              energy = roleInfo?.role?.tower?.energy || 0;
            } catch (e) {}
          }
        }
        
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `🗼 ${token.name} 爬塔完成：${count}次 (胜:${successCount}/败:${failCount})`,
          type: "info",
        });
        
        // ✅ 如果是服务器错误导致的中断，标记为failed以便批量重试
        if (serverErrorBreak) {
          tokenStatus.value[tokenId] = "failed";
        } else {
          tokenStatus.value[tokenId] = "completed";
        }
        
      } catch (error) {
        console.error(error);
        tokenStatus.value[tokenId] = "failed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 爬塔失败: ${error.message?.substring(0, 100) || "未知错误"}`,
          type: "error",
        });
      } finally {
        if (isSwitched && originalFormation) {
          await safeRestoreFormation(tokenId, token.name, originalFormation);
        }
        await safeCloseConnection(tokenId, token.name);
      }
    };

    await runStreaming(selectedTokens.value, processClimbTower);

    // 批量重试失败账号
    const retryCount_max = batchSettings.defaultRetryCount || 2;
    const retryWaitMs = batchSettings.retryDelay || 60000;
    let failedTokenIds = selectedTokens.value.filter(id => tokenStatus.value[id] === "failed");

    for (let retryRound = 0; retryRound < retryCount_max && failedTokenIds.length > 0; retryRound++) {
      if (shouldStop.value) break;
      addLog({ time: new Date().toLocaleTimeString(), message: `等待${retryWaitMs/1000}秒后重试 ${failedTokenIds.length} 个失败账号（第${retryRound+1}/${retryCount_max}轮）`, type: "info" });
      await safeDelay(retryWaitMs);
      const currentRetry = [...failedTokenIds];
      failedTokenIds = [];
      await runStreaming(currentRetry, processClimbTower);
      currentRetry.forEach(id => { if (tokenStatus.value[id] === "failed") failedTokenIds.push(id); });
    }

    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("批量爬塔结束");
  };

  /**
   * 爬怪异塔
   */
  const climbWeirdTower = async () => {
    // ✅ 定时任务每次执行前重新检查 token 列表
    if (selectedTokens.value.length === 0) {
      addLog({
        time: new Date().toLocaleTimeString(),
        message: "⚠️ 选择的 Token 数量为 0，停止执行",
        type: "warning",
      });
      return;
    }

    isRunning.value = true;
    shouldStop.value = false;

    // ✅ 固定 token 列表快照，防止定时任务执行过程中列表变化
    const tokenListSnapshot = [...selectedTokens.value];
    
    tokenListSnapshot.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    const processClimbWeirdTower = async (tokenId) => {
      if (shouldStop.value) return;

      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);
      const tokenSettings = loadSettings ? (loadSettings(tokenId) || currentSettings) : currentSettings;

      let originalFormation = null;
      let isSwitched = false;

      const executeClimb = async () => {
        let currentEnergy = 0;
        
        try {
          await ensureConnection(tokenId);

          // 获取并保存原始阵容
          const teamInfo = await callWithRetry(tokenId, "presetteam_getinfo", {});
          originalFormation = teamInfo?.presetTeamInfo?.useTeamId;
          
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 原始阵容: ${originalFormation}`,
            type: "info",
          });

          if (originalFormation !== tokenSettings.towerFormation) {
            await callWithRetry(tokenId, "presetteam_saveteam", { teamId: tokenSettings.towerFormation });
            isSwitched = true;
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `成功切换到阵容${tokenSettings.towerFormation}`,
              type: "info",
            });
          }

          // 获取怪异塔信息
          const evotowerinfo = await callWithRetry(tokenId, "evotower_getinfo", {});
          currentEnergy = evotowerinfo?.evoTower?.energy || 0;

          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 初始能量: ${currentEnergy}`,
            type: "info",
          });

          // 领取宝箱奖励
          try {
            await callWithRetry(tokenId, "evotower_claimreward", {}, { retries: 1 });
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 成功领取宝箱奖励`,
              type: "success",
            });
          } catch (err) {
            const claimErrorMsg = err.message || '';
            
            // 12200030：无可领取奖励（正常情况）
            if (claimErrorMsg.includes('12200030')) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 暂无可领取的宝箱奖励`,
                type: "info",
              });
            }
            // 1500030：无可领取奖励（旧错误码）
            else if (claimErrorMsg.includes('1500030')) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 暂无可领取的宝箱奖励`,
                type: "info",
              });
            }
            // 其他错误
            else {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 领取宝箱奖励失败: ${claimErrorMsg.substring(0, 80)}`,
                type: "warning",
              });
            }
          }

          let count = 0;
          let consecutiveFailures = 0;
          let serverErrorCount = 0; // ✅ 服务器错误计数
          let readyFailCount = 0; // ✅ 200020/7800008 准备战斗失败计数
          let rewardClaimFailCount = 0; // ✅ 1500030 领奖失败计数
          let serverErrorBreak = false; // ✅ 400340/200750/11800010 导致的中断标记
          let energyZeroConfirmed = false; // ✅ 体力为 0 确认标记
          const MAX_CLIMB = tokenSettings.maxClimbCount || DEFAULT_CONFIG.maxClimbCount;
          
          while (currentEnergy > 0 && count < MAX_CLIMB && !shouldStop.value) {
            // ✅ 体力估算为 0 时，获取一次真实数据确认是否真的为 0
            if (currentEnergy <= 0 && !energyZeroConfirmed) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 💡 体力估算为 0，正在获取真实数据确认...`,
                type: "info",
              });
              try {
                const checkInfo = await callWithRetry(tokenId, "evotower_getinfo", {}, { retries: 1 });
                const realEnergy = checkInfo?.evoTower?.energy || 0;
                          
                if (realEnergy > 0) {
                  // 还有体力，继续执行
                  currentEnergy = realEnergy;
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} ✅ 真实体力为 ${realEnergy}，继续爬塔`,
                    type: "success",
                  });
                  energyZeroConfirmed = false;
                } else {
                  // 确实没体力了，停止爬塔
                  currentEnergy = 0;
                  energyZeroConfirmed = true;
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 确认体力为 0，停止爬塔`,
                    type: "info",
                  });
                  break;
                }
              } catch (checkErr) {
                // 获取失败，按无体力处理
                currentEnergy = 0;
                energyZeroConfirmed = true;
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} ⚠️ 获取体力信息失败，按无体力处理`,
                  type: "warning",
                });
                break;
              }
            }
            try {
              // 战斗前领取通关奖励（静默处理12200030错误）
              try {
                await callWithRetry(tokenId, "evotower_claimreward", {}, { retries: 1 });
              } catch (claimErr) {
                const claimErrorMsg = claimErr.message || '';
                // 12200030和1500030：无可领取奖励，静默处理
                if (!claimErrorMsg.includes('12200030') && !claimErrorMsg.includes('1500030')) {
                  // 其他错误忽略，不影响主流程
                }
              }
              
              // ✅ 准备战斗（添加错误处理）
              try {
                await callWithRetry(tokenId, "evotower_readyfight", {}, { 
                  timeout: 10000,  // ✅ 使用10秒超时（与组件保持一致）
                  retries: 1 
                });
              } catch (readyErr) {
                const readyErrorMsg = readyErr.message || '';
                
                // 1500010：已通关
                if (readyErrorMsg.includes('1500010')) {
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 怪异塔已全部通关`,
                    type: "info",
                  });
                  break;  // 跳出战斗循环
                }
                
                // 200020：状态异常
                if (readyErrorMsg.includes('200020')) {
                  readyFailCount++;
                  if (readyFailCount >= 3) {
                    addLog({
                      time: new Date().toLocaleTimeString(),
                      message: `${token.name} 怪异塔状态异常(200020)超过3次，停止爬塔`,
                      type: "error",
                    });
                    break;
                  }
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 怪异塔状态异常 (200020)，刷新后继续 (${readyFailCount}/3)`,
                    type: "warning",
                  });
                  try {
                    const refreshInfo = await callWithRetry(tokenId, "evotower_getinfo", {});
                    currentEnergy = refreshInfo?.evoTower?.energy || 0;
                  } catch (e) {}
                  await safeDelay(_getModuleDelay('tower'));
                  continue;
                }
                
                // ✅ 7800008：战斗准备失败
                if (readyErrorMsg.includes('7800008')) {
                  readyFailCount++;
                  if (readyFailCount >= 3) {
                    addLog({
                      time: new Date().toLocaleTimeString(),
                      message: `${token.name} 准备战斗失败(7800008)超过3次，停止爬塔`,
                      type: "error",
                    });
                    break;
                  }
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 准备战斗失败 (7800008)，刷新状态后重试 (${readyFailCount}/3)`,
                    type: "warning",
                  });
                  try {
                    const refreshInfo = await callWithRetry(tokenId, "evotower_getinfo", {});
                    currentEnergy = refreshInfo?.evoTower?.energy || 0;
                    await safeDelay(_getModuleDelay('tower'));
                  } catch (e) {}
                  continue;
                }
                
                // 其他错误：忽略，继续尝试战斗
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 准备战斗失败: ${readyErrorMsg.substring(0, 80)}`,
                  type: "warning",
                });
              }
              
              const fightResult = await callWithRetry(tokenId, "evotower_fight", { battleNum: 1, winNum: 1 });

              count++;
              consecutiveFailures = 0;
              
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 爬怪异塔第 ${count} 次 ${fightResult?.winList?.[0] ? '✅胜利' : '❌失败'}`,
                type: fightResult?.winList?.[0] ? "success" : "warning",
              });

              await safeDelay(_getModuleDelay('tower'));

              // ✅ 每 10 次胜利后刷新能量（进入下一关卡体力恢复满）
              if (count % 10 === 0) {
                try {
                  const newInfo = await callWithRetry(tokenId, "evotower_getinfo", {}, { retries: 1 });
                  currentEnergy = newInfo?.evoTower?.energy || 0;
                    
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 💡 第${count}次后刷新 - 剩余能量：${currentEnergy}, 总次数：${count}`,
                    type: "info",
                  });
                  
                  // 检查并领取每日任务
                  const taskClaimMap = newInfo?.evoTower?.taskClaimMap;
                  if (taskClaimMap) {
                    const now = new Date();
                    const dateKey = `${now.getFullYear().toString().slice(2)}${(now.getMonth()+1).toString().padStart(2,'0')}${now.getDate().toString().padStart(2,'0')}`;
                    const dailyTasks = taskClaimMap[dateKey] || {};
                    
                    for (const taskId of [1, 2, 3]) {
                      if (!dailyTasks[taskId]) {
                        try {
                          await callWithRetry(tokenId, "evotower_claimtask", { taskId }, { retries: 1 });
                          addLog({
                            time: new Date().toLocaleTimeString(),
                            message: `${token.name} 成功领取怪异塔每日宝箱 ${taskId} 奖励`,
                            type: "success",
                          });
                        } catch (taskErr) {
                          const taskErrorMsg = taskErr.message || '';
                          
                          // 12200040：任务奖励已领取或不存在（正常情况）
                          if (taskErrorMsg.includes('12200040')) {
                            // 静默处理，不输出日志
                          } else {
                            addLog({
                              time: new Date().toLocaleTimeString(),
                              message: `${token.name} 领取任务 ${taskId} 失败：${taskErrorMsg.substring(0, 50)}`,
                              type: "warning",
                            });
                          }
                        }
                        await safeDelay(200);
                      }
                    }
                  }
                } catch (refreshError) {
                  // 刷新失败时减少能量估算
                  currentEnergy = Math.max(0, currentEnergy - 1);
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} ⚠️ 刷新能量/任务信息失败，按减少能量估算：${currentEnergy}`,
                    type: "warning",
                  });
                }
              } else {
                // 非刷新周期，按正常消耗估算（不再调用 API）
                currentEnergy = Math.max(0, currentEnergy - 1);
              }
            
            } catch (err) {
              const errorMsg = err.message || '';
              
              // ✅ 1500010：已通关
              if (errorMsg.includes("1500010")) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 怪异塔已全部通关`,
                  type: "info",
                });
                break;
              }
              
              // ✅ 200020：战斗未结算，重试一次
              if (errorMsg.includes("200020")) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 战斗未结算(200020)，等待2秒后重试...`,
                  type: "warning",
                });
                await safeDelay(2000);
                try {
                  const retryFightResult = await callWithRetry(tokenId, "evotower_fight", { battleNum: 1, winNum: 1 }, { retries: 0 });
                  count++;
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 爬怪异塔第 ${count} 次 (重试) ${retryFightResult?.winList?.[0] ? '✅胜利' : '❌失败'}`,
                    type: retryFightResult?.winList?.[0] ? "success" : "warning",
                  });
                  await safeDelay(_getModuleDelay('tower'));
                                    
                  // ✅ 重试成功后也按每 10 次刷新策略
                  if (count % 10 === 0) {
                    const retryInfo = await callWithRetry(tokenId, "evotower_getinfo", {}, { retries: 1 });
                    currentEnergy = retryInfo?.evoTower?.energy || 0;
                  } else {
                    currentEnergy = Math.max(0, currentEnergy - 1);
                  }
                  continue;
                } catch (retryErr) {
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 重试仍失败: ${retryErr.message?.substring(0, 50)}`,
                    type: "error",
                  });
                  consecutiveFailures++;
                  if (consecutiveFailures >= 3) {
                    addLog({
                      time: new Date().toLocaleTimeString(),
                      message: `${token.name} 连续失败3次，停止爬塔`,
                      type: "error",
                    });
                    break;
                  }
                  await safeDelay(_getModuleDelay('tower'));
                  try {
                    // ✅ 错误处理时也遵循每 10 次刷新策略
                    if (count % 10 === 0) {
                      const refreshInfo = await callWithRetry(tokenId, "evotower_getinfo", {}, { retries: 1 });
                      currentEnergy = refreshInfo?.evoTower?.energy || 0;
                    } else {
                      currentEnergy = Math.max(0, currentEnergy - 1);
                    }
                  } catch (e) {
                    currentEnergy = Math.max(0, currentEnergy - 1);
                  }
                  continue;
                }
              }
              
              // ✅ 200330：无效ID（可能是重复调用导致）
              if (errorMsg.includes("200330")) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 无效ID错误 (200330)，刷新状态后继续`,
                  type: "warning",
                });
                // 刷新状态
                try {
                  const refreshInfo = await callWithRetry(tokenId, "evotower_getinfo", {});
                  currentEnergy = refreshInfo?.evoTower?.energy || 0;
                  consecutiveFailures = 0;  // 重置失败计数
                  continue;
                } catch (refreshErr) {
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 刷新状态失败: ${refreshErr.message?.substring(0, 50)}`,
                    type: "error",
                  });
                  break;
                }
              }
              
              // ✅ 7800008：战斗失败（网络波动或服务器问题）
              if (errorMsg.includes("7800008")) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 战斗错误 (7800008)，刷新状态后继续`,
                  type: "warning",
                });
                // 刷新状态
                try {
                  const refreshInfo = await callWithRetry(tokenId, "evotower_getinfo", {});
                  currentEnergy = refreshInfo?.evoTower?.energy || 0;
                  consecutiveFailures = 0;  // 重置失败计数
                  // 等待后继续
                  await safeDelay(_getModuleDelay('tower'));
                  continue;
                } catch (refreshErr) {
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 刷新状态失败: ${refreshErr.message?.substring(0, 50)}`,
                    type: "error",
                  });
                  break;
                }
              }
              
              // ✅ 400340/200750/11800010 服务器错误 - 停止爬塔，交由批量重试处理
              if (errorMsg.includes("400340") || errorMsg.includes("200750") || errorMsg.includes("11800010")) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 服务器错误(${errorMsg.substring(0, 20)})，停止爬塔，等待批量重试`,
                  type: "warning",
                });
                serverErrorBreak = true;
                break;
              }
              
              // ✅ 1500030：需要领取宝箱奖励
              if (errorMsg.includes("1500030")) {
                rewardClaimFailCount++;
                if (rewardClaimFailCount >= 3) {
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 宝箱奖励领取失败超过3次(1500030)，停止爬塔`,
                    type: "error",
                  });
                  break;
                }
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 尝试领取宝箱奖励... (${rewardClaimFailCount}/3)`,
                  type: "warning",
                });
                try {
                  await callWithRetry(tokenId, "evotower_claimreward", {}, { retries: 1 });
                  consecutiveFailures = 0;
                  rewardClaimFailCount = 0; // 领取成功，重置计数
                  await safeDelay(_getModuleDelay('tower'));
                  continue;
                } catch (claimErr) {
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 领取宝箱失败: ${claimErr.message?.substring(0, 50)}`,
                    type: "warning",
                  });
                }
              }
              
              // ✅ 1500020：能量不足（不显示错误日志）
              if (errorMsg.includes("1500020")) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 能量不足，停止爬塔`,
                  type: "info",
                });
                break;
              }
              
              // 其他错误
              consecutiveFailures++;
              
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 战斗出错: ${errorMsg.substring(0, 100)}`,
                type: "warning",
              });
              
              if (consecutiveFailures >= 3) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 连续失败3次，停止爬塔`,
                  type: "error",
                });
                break;
              }
              
              await safeDelay(_getModuleDelay('tower'));
              
              try {
                const info = await callWithRetry(tokenId, "evotower_getinfo", {});
                currentEnergy = info?.evoTower?.energy || 0;
              } catch (e) {}
            }
          }
          
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `=== ${token.name} 爬怪异塔结束，共 ${count} 次 ===`,
            type: "success",
          });
          
          // ✅ 如果是服务器错误导致的中断，标记为failed以便批量重试
          if (serverErrorBreak) {
            tokenStatus.value[tokenId] = "failed";
          } else {
            tokenStatus.value[tokenId] = "completed";
          }
          
        } catch (error) {
          throw error;
        } finally {
          if (isSwitched && originalFormation) {
            await safeRestoreFormation(tokenId, token.name, originalFormation);
          }
          await safeCloseConnection(tokenId, token.name);
        }
      };

      // 直接执行，失败由批量重试处理
      try {
        await executeClimb();
      } catch (error) {
        tokenStatus.value[tokenId] = "failed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 爬怪异塔失败: ${error.message?.substring(0, 100) || "未知错误"}`,
          type: "error",
        });
      }
    };

    // ✅ 分批并发执行：每批 maxActive 个账号，本批全部完成后才执行下一批
    const maxActive = batchSettings.maxActive || 5;
    const totalTokens = tokenListSnapshot.length;  // ✅ 使用快照
    const totalBatches = Math.ceil(totalTokens / maxActive);
    
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `📊 共 ${totalTokens} 个账号（快照）,分 ${totalBatches} 批执行，每批 ${maxActive} 个`,
      type: "info",
    });
    
    for (let batchIndex = 0; batchIndex < totalBatches; batchIndex++) {
      if (shouldStop.value) break;
      
      const startIdx = batchIndex * maxActive;
      const endIdx = Math.min(startIdx + maxActive, totalTokens);
      const batchTokens = tokenListSnapshot.slice(startIdx, endIdx);  // ✅ 使用快照
      
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `📦 批次 ${batchIndex + 1}/${totalBatches} 开始执行 ${batchTokens.length} 个账号`,
        type: "info",
      });
      
      // 使用 Promise.all 并发执行本批所有账号
      await Promise.all(batchTokens.map(tokenId => processClimbWeirdTower(tokenId)));

      addLog({
        time: new Date().toLocaleTimeString(),
        message: `✅ 批次 ${batchIndex + 1}/${totalBatches} 执行完成`,
        type: "success",
      });
      await awaitBatchInterval(batchSettings, addLog, { batchNum: batchIndex + 1, totalBatches, shouldStop });
    }

    // 批量重试失败账号
    const retryCount_max = batchSettings.defaultRetryCount || 2;
    const retryWaitMs = batchSettings.retryDelay || 60000;
    // ✅ 从快照中筛选失败的账号（防止定时任务过程中列表变化）
    let failedTokenIds = tokenListSnapshot.filter(id => tokenStatus.value[id] === "failed");

    for (let retryRound = 0; retryRound < retryCount_max && failedTokenIds.length > 0; retryRound++) {
      if (shouldStop.value) break;
      addLog({ time: new Date().toLocaleTimeString(), message: `等待${retryWaitMs/1000}秒后重试 ${failedTokenIds.length} 个失败账号（第${retryRound+1}/${retryCount_max}轮）`, type: "info" });
      await safeDelay(retryWaitMs);
      
      // ✅ 重试也采用分批并发模式
      const retryBatches = Math.ceil(failedTokenIds.length / maxActive);
      for (let batchIndex = 0; batchIndex < retryBatches; batchIndex++) {
        if (shouldStop.value) break;
        
        const startIdx = batchIndex * maxActive;
        const endIdx = Math.min(startIdx + maxActive, failedTokenIds.length);
        const retryBatch = failedTokenIds.slice(startIdx, endIdx);
        
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `📦 重试批次 ${batchIndex + 1}/${retryBatches} 开始执行 ${retryBatch.length} 个账号`,
          type: "info",
        });
        
        await Promise.all(retryBatch.map(tokenId => processClimbWeirdTower(tokenId)));
        await awaitBatchInterval(batchSettings, addLog, {
          batchNum: batchIndex + 1,
          totalBatches: retryBatches,
          shouldStop,
        });
      }
      
      // ✅ 从快照中重新筛选失败的账号
      failedTokenIds = tokenListSnapshot.filter(id => tokenStatus.value[id] === "failed");
    }

    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("批量爬怪异塔结束");
  };

  /**
   * 领取怪异塔免费道具
   */
  const batchClaimFreeEnergy = async () => {
    if (selectedTokens.value.length === 0) return;
    
    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    const processClaimFreeEnergy = async (tokenId) => {
      if (shouldStop.value) return;
      
      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);
      
      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 领取免费道具: ${token.name} ===`,
          type: "info",
        });

        await ensureConnection(tokenId);

        const freeEnergyResult = await callWithRetry(tokenId, "mergebox_getinfo", { actType: 1 });
        
        await safeDelay(_getModuleDelay('tower'));
        
        const freeEnergy = freeEnergyResult?.mergeBox?.freeEnergy || 0;
        
        if (freeEnergy > 0) {
          await callWithRetry(tokenId, "mergebox_claimfreeenergy", { actType: 1 });
          await safeDelay(_getModuleDelay('tower'));
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `✅ ${token.name} 成功领取免费道具 ${freeEnergy} 个`,
            type: "success",
          });
        } else {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 暂无免费道具可领取`,
            type: "info",
          });
        }

        tokenStatus.value[tokenId] = "completed";
        
      } catch (error) {
        const errorMsg = error.message || '';
        
        if (errorMsg.includes('400000')) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 不在活动领取时间内`,
            type: "info",
          });
          tokenStatus.value[tokenId] = "completed";
        } else {
          tokenStatus.value[tokenId] = "failed";
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 领取失败: ${errorMsg.substring(0, 100)}`,
            type: "error",
          });
        }
      } finally {
        await safeCloseConnection(tokenId, token.name);
      }
    };

    await runStreaming(selectedTokens.value, processClaimFreeEnergy);

    // 批量重试失败账号
    const retryCount_max = batchSettings.defaultRetryCount || 2;
    const retryWaitMs = batchSettings.retryDelay || 60000;
    let failedTokenIds = selectedTokens.value.filter(id => tokenStatus.value[id] === "failed");

    for (let retryRound = 0; retryRound < retryCount_max && failedTokenIds.length > 0; retryRound++) {
      if (shouldStop.value) break;
      addLog({ time: new Date().toLocaleTimeString(), message: `等待${retryWaitMs/1000}秒后重试 ${failedTokenIds.length} 个失败账号（第${retryRound+1}/${retryCount_max}轮）`, type: "info" });
      await safeDelay(retryWaitMs);
      const currentRetry = [...failedTokenIds];
      failedTokenIds = [];
      await runStreaming(currentRetry, processClaimFreeEnergy);
      currentRetry.forEach(id => { if (tokenStatus.value[id] === "failed") failedTokenIds.push(id); });
    }

    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("批量领取免费道具结束");
  };

  // 新区换皮活动兜底种子参数（抓包获取 2026-08-09：towers_getinfo actId=2603131）
  // 新区模式优先从 activity_get commonActivityInfo 最高 key（新区免费礼包 key，尾号3）推导闯关 actId = maxKey - 2；礼包 key 未命中时回退该种子
  // 寻宝活动ID = 闯关actId + 1（即 maxKey - 1）
  const NEW_SERVER_TOWERS_ACT_ID = 2603131;

  /**
  * 换皮闯关（分批并发执行）
  * @param {Object} [options] - 可选 { fixedActId: 兜底活动ID, newServer: 新区模式(从 commonActivityInfo 最高 key 推导 actId，跳过日期校验), label: 日志名称 }
   */
  const skinChallenge = async (options = {}) => {
    const { fixedActId = null, newServer = false, label = '换皮闯关' } = (options && typeof options === 'object') ? options : {};
    if (selectedTokens.value.length === 0) return;

    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    try {
    // ✅ 外层 try-finally：确保 isRunning 一定会被重置，防止任务卡死阻塞整个调度器

    // ✅ 处理单个账号的换皮闯关逻辑
    const processSkinChallenge = async (tokenId) => {
      if (shouldStop.value) return;

      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);
      const tokenSettings = loadSettings ? (loadSettings(tokenId) || currentSettings) : currentSettings;

      let actId = fixedActId && !newServer ? Number(fixedActId) : null; // 新区模式 fixedActId 仅作兜底种子，优先 commonActivityInfo 推导

      // ✅ 单账号整体超时保护（防止 ensureConnection 或 WebSocket 无响应导致永远挂起）
      const SINGLE_ACCOUNT_TIMEOUT = 8 * 60 * 1000; // 8分钟超时
      const startTime = Date.now();
      let timedOut = false; // ✅ 超时标记，供 finally 判断是否跳过连接操作
      
      const timeoutPromise = new Promise((_, reject) => {
        setTimeout(() => reject(new Error(`单账号执行超时(${SINGLE_ACCOUNT_TIMEOUT/1000}s)，强制结束`)), SINGLE_ACCOUNT_TIMEOUT);
      });
      
      const executePromise = async () => {
      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${label}: ${token.name} ===`,
          type: "info",
        });

        await ensureConnection(tokenId);

        // 先获取活动信息：普通模式从 actEGameInfo.actId 推导换皮闯关 actId；新区模式从 commonActivityInfo 最高 key 推导（maxKey - 2）
        if (!actId) try {
          const activityRes = await callWithRetry(tokenId, "activity_get", {}, { retries: 1 });

          if (newServer) {
            // ✅ 新区模式：排除普通闯关礼包 key（actEGameInfo.actId + 1）后，commonActivityInfo 最高 key 即新区免费礼包 key（尾号3），闯关 actId = maxKey - 2
            const commonActivityInfo = activityRes?.commonActivityInfo || activityRes?.activity?.commonActivityInfo || {};
            const actEGameInfo = activityRes?.activity?.actEGameInfo || activityRes?.actEGameInfo;
            const normalKey = actEGameInfo?.actId ? String(Number(actEGameInfo.actId) + 1) : null;
            const giftKeys = Object.keys(commonActivityInfo).filter(k => /\d{6,7}3$/.test(k) && k !== normalKey);
            if (giftKeys.length > 0) {
              giftKeys.sort((a, b) => Number(b) - Number(a));
              const maxKey = giftKeys[0];
              actId = Number(maxKey) - 2;
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} commonActivityInfo 最高 key ${maxKey} 推导新区闯关 actId=${actId}`,
                type: "info",
              });
              console.log(`[${token.name}] 新区闯关从 commonActivityInfo 最高 key ${maxKey} 推导 actId: ${actId}`);
            } else if (fixedActId) {
              // ✅ 兜底：礼包 key 完全未命中时使用抓包种子，交由 towers_getinfo 验证
              actId = Number(fixedActId);
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} commonActivityInfo 无新区礼包 key，回退抓包种子 actId=${actId}，交由 towers_getinfo 验证`,
                type: "warning",
              });
            } else {
              console.log(`[${token.name}] commonActivityInfo 无新区礼包 key，新区闯关未开启`);
            }
          } else {
          // 从 actEGameInfo 获取换皮闯关活动 ID
          // actEGameInfo.actId 为本周活动 ID，减 1 即为 towers_getinfo 的 actId
          const actEGameInfo = activityRes?.activity?.actEGameInfo || activityRes?.actEGameInfo;
          if (actEGameInfo?.actId) {
            actId = Number(actEGameInfo.actId) - 1;
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 换皮闯关活动已开启`,
              type: "info",
            });
            console.log(`[${token.name}] 从 actEGameInfo.actId=${actEGameInfo.actId} 推导 towers actId: ${actId}`);
            // ✅ 缓存活动状态，供后续检测失败时回退使用
            try {
              localStorage.setItem('skinChallenge_activityCache', JSON.stringify({
                actId: Number(actEGameInfo.actId),
                timestamp: Date.now(),
              }));
            } catch {}
          } else {
            console.log(`[${token.name}] activity_get 中未找到 actEGameInfo.actId，换皮闯关活动未开启`);
            // ✅ 回退：检查缓存，如果近期已成功检测过活动开启，则使用缓存的 actId
            try {
              const cache = JSON.parse(localStorage.getItem('skinChallenge_activityCache') || 'null');
              if (cache?.actId && cache?.timestamp && (Date.now() - cache.timestamp) < 24 * 60 * 60 * 1000) {
                actId = Number(cache.actId) - 1;
                const hoursAgo = Math.round((Date.now() - cache.timestamp) / 3600000);
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 活动检测返回空，使用 ${hoursAgo}小时前的缓存 actId=${cache.actId} 推演活动已开启`,
                  type: "warning",
                });
              }
            } catch {}
          }
          }
        } catch (e) {
          console.log(`[${token.name}] activity_get 失败:`, e.message);
          // ✅ 新区模式兜底：activity_get 失败时使用抓包种子，交由 towers_getinfo 验证
          if (newServer && !actId && fixedActId) {
            actId = Number(fixedActId);
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} activity_get 失败，回退抓包种子 actId=${actId}，交由 towers_getinfo 验证`,
              type: "warning",
            });
          }
          // ✅ 回退：请求失败时也检查缓存（仅普通模式）
          if (!newServer) try {
            const cache = JSON.parse(localStorage.getItem('skinChallenge_activityCache') || 'null');
            if (cache?.actId && cache?.timestamp && (Date.now() - cache.timestamp) < 24 * 60 * 60 * 1000) {
              actId = Number(cache.actId) - 1;
              const hoursAgo = Math.round((Date.now() - cache.timestamp) / 3600000);
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} activity_get 失败，使用 ${hoursAgo}小时前的缓存 actId=${cache.actId} 推演活动已开启`,
                type: "warning",
              });
            }
          } catch {}
          // ✅ 400340/200750/11800010 限流错误且无缓存可回退时，抛出交由外层批量重试，避免误判为活动未开启而跳过
          if (!actId) {
            const em = e.message || '';
            if (em.includes('400340') || em.includes('200750') || em.includes('11800010')) {
              throw e;
            }
          }
        }

        // 获取换皮闯关信息（传入 actId，towers_getinfo 实测抓数据动态赋值；7900021/7900022 判定未开启）
        let res;
        let activityNotOpenFlag = false;
        if (actId) {
          try {
            res = await callWithRetry(tokenId, "towers_getinfo", { actId: Number(actId) });
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 成功获取闯关信息`,
              type: "success",
            });
          } catch (e) {
            const errMsg = e.message || '';
            // 7900021 或其他错误表示活动未开启
            if (errMsg.includes('7900021') || errMsg.includes('7900022')) {
              activityNotOpenFlag = true;
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 换皮闯关活动未开启 (actId=${actId})`,
                type: "warning",
              });
            } else {
              throw e;
            }
          }
        } else {
          // 未推导出活动ID，活动未开启
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} ${label}活动未开启 (未推导出活动ID)`,
            type: "warning",
          });
          tokenStatus.value[tokenId] = "completed";
          return;
        }

        // 如果活动未开启，标记并跳过
        if (activityNotOpenFlag || !res) {
          tokenStatus.value[tokenId] = "completed";
          return;
        }

        let towerData = res.actId ? res : (res.towerData?.actId ? res.towerData : res);

        if (!towerData?.actId) {
          throw new Error("获取活动信息失败");
        }

        // ✅ 直接用 towers_getinfo 响应返回的 actId 动态赋值，后续 towers_start/towers_fight/刷新均使用服务器实际返回值
        if (Number(towerData.actId) !== Number(actId)) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} towers_getinfo 返回 actId=${towerData.actId}，已动态替换请求值 ${actId}`,
            type: "info",
          });
        }
        actId = Number(towerData.actId);

        // 检查活动时间（新区模式跳过，actId 不含有效日期）
        const resActId = String(towerData.actId);
        if (!newServer && !fixedActId && resActId.length >= 6) {
          const year = 2000 + parseInt(resActId.substring(0, 2));
          const month = parseInt(resActId.substring(2, 4)) - 1;
          const day = parseInt(resActId.substring(4, 6));
          const startDate = new Date(year, month, day);
          const endDate = new Date(startDate);
          endDate.setDate(startDate.getDate() + 7);
          const now = new Date();
          
          if (now < startDate || now >= endDate) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 活动已结束`,
              type: "warning",
            });
            tokenStatus.value[tokenId] = "completed";
            return;
          }
        }

        // ✅ 使用 let 而不是 const，因为后续需要重新赋值
        let levelRewardMap = towerData.levelRewardMap || {};
        const todayWeekDay = new Date().getDay();
        
        const openTowerMap = {
          5: [1],  // Friday
          6: [2],  // Saturday
          0: [3],  // Sunday
          1: [4],  // Monday
          2: [5],  // Tuesday
          3: [6],  // Wednesday
          4: [1, 2, 3, 4, 5, 6]  // Thursday
        };
        
        const todayOpenTowers = newServer ? [1, 2, 3, 4, 5, 6] : (openTowerMap[todayWeekDay] || []); // ✅ 新区模式：旧赛季换皮不适用星期硬编码，轮巡尝试全部 BOSS，未开放的由 towers_start 错误码（200020/7900021）自动跳过

        const isTowerCleared = (type, map) => {
          const key = `${type}008`;
          return !!(map[key] || map[Number(key)]);
        };
        
        const getCurrentLevel = (type, map) => {
          for (let i = 8; i >= 1; i--) {
            const key = `${type}00${i}`;
            if (map[key] || map[Number(key)]) {
              return i === 8 ? 8 : i + 1;
            }
          }
          return 1;
        };

        const targetTowers = todayOpenTowers.filter(type => !isTowerCleared(type, levelRewardMap));

        if (targetTowers.length === 0) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 今日BOSS已通关`,
            type: "info",
          });
          tokenStatus.value[tokenId] = "completed";
          return;
        }

        let usageLimitReached = false;  // ✅ 7900023 次数上限标记，账号级限制，命中后直接结束所有BOSS

        for (const type of targetTowers) {
          if (shouldStop.value || usageLimitReached) break;

          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 挑战 BOSS ${type}`,
            type: "info",
          });

          let needStart = true;
          let loop = true;
          let failCount = 0;
          const MAX_FAIL = newServer ? 1 : (batchSettings.skinChallengeMaxFail || 5); // ✅ 新区轮巡模式：一次不行就下一个，不重复重试浪费轮巡时间

          while (loop && !shouldStop.value && failCount < MAX_FAIL) {
            try {
              if (needStart) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} BOSS ${type} 准备开启换皮闯关...`,
                  type: "info",
                });
                
                try {
                  await callWithRetry(tokenId, "towers_start", { towerType: type, actId: Number(actId) });
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} BOSS ${type} 开启成功`,
                    type: "success",
                  });
                } catch (startErr) {
                  const startErrorMsg = startErr.message || '';
                  
                  // 200020错误：活动未开启或不在开放时间
                  if (startErrorMsg.includes('200020')) {
                    addLog({
                      time: new Date().toLocaleTimeString(),
                      message: `${token.name} BOSS ${type} 换皮闯关未开启或不在开放时间 (200020)`,
                      type: "warning",
                    });
                    loop = false;
                    break;
                  }
                  
                  // 7900021错误：不在活动时间内
                  if (startErrorMsg.includes('7900021')) {
                    addLog({
                      time: new Date().toLocaleTimeString(),
                      message: `${token.name} BOSS ${type} 换皮闯关不在活动时间内 (7900021)，跳过`,
                      type: "warning",
                    });
                    loop = false;
                    break;
                  }
                  
                  // ✅ 7900023错误：已达到使用次数上限（账号级当日硬限制），重试无意义，直接结束整个账号的换皮闯关
                  if (startErrorMsg.includes('7900023')) {
                    addLog({
                      time: new Date().toLocaleTimeString(),
                      message: `${token.name} 已达到使用次数上限 (7900023)，结束换皮闯关`,
                      type: "warning",
                    });
                    usageLimitReached = true;
                    loop = false;
                    break;
                  }
                  
                  // 200330错误：已经开启过了，视为成功，继续战斗
                  if (startErrorMsg.includes('200330')) {
                    addLog({
                      time: new Date().toLocaleTimeString(),
                      message: `${token.name} BOSS ${type} 换皮闯关已开启，继续战斗 (200330)`,
                      type: "info",
                    });
                    // 不设置 needStart = false，因为这是第一次调用
                    // 继续执行后续的 towers_fight
                  } else {
                    // 其他错误
                    addLog({
                      time: new Date().toLocaleTimeString(),
                      message: `${token.name} BOSS ${type} 开启失败: ${startErrorMsg.substring(0, 80)}`,
                      type: "error",
                    });
                    throw startErr;
                  }
                }
                
                await safeDelay(_getModuleDelay('tower'));  // ✅ 使用爬塔/怪塔延迟模块控制
              }

              const fightRes = await callWithRetry(tokenId, "towers_fight", { towerType: type, actId: Number(actId) });
              const battleData = fightRes?.battleData;
              const curHP = battleData?.result?.accept?.ext?.curHP;
              
              const currentLevel = getCurrentLevel(type, levelRewardMap);

              if (curHP === 0) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} BOSS ${type} 第 ${currentLevel} 层胜利`,
                  type: "success",
                });

                needStart = false;
                failCount = 0;

                // 刷新数据
                res = actId
                  ? await callWithRetry(tokenId, "towers_getinfo", { actId: Number(actId) })
                  : await callWithRetry(tokenId, "towers_getinfo", {});
                towerData = res.actId ? res : (res.towerData?.actId ? res.towerData : res);
                levelRewardMap = towerData.levelRewardMap || {};

                if (isTowerCleared(type, levelRewardMap)) {
                  loop = false;
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} BOSS ${type} 全部通关`,
                    type: "success",
                  });
                } else {
                  await safeDelay(_getModuleDelay('tower'));
                }
              } else {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} BOSS ${type} 第 ${currentLevel} 层失败`,
                  type: "warning",
                });

                needStart = true;
                failCount++;

                if (failCount >= MAX_FAIL) {
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} BOSS ${type} 连续失败${MAX_FAIL}次，跳过`,
                    type: "error",
                  });
                  loop = false;
                } else {
                  await safeDelay(_getModuleDelay('tower'));
                }
              }
            } catch (err) {
              const errorMsg = err.message || '';

              // ✅ 400340/200750/11800010 服务器错误 - 立即停止当前账号，交由外层批量重试处理
              if (errorMsg.includes("400340") || errorMsg.includes("200750") || errorMsg.includes("11800010")) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} BOSS ${type} 服务器错误(${errorMsg.substring(0, 30)})，停止当前账号，等待批量重试`,
                  type: "warning",
                });
                // 抛出错误，让外层 catch 标记为 failed，由重试队列拾起
                throw err;
              }

              // ✅ 7900023 已达到使用次数上限 - 账号级当日硬限制，重试无意义，直接结束整个账号（不算失败）
              if (errorMsg.includes("7900023")) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 已达到使用次数上限 (7900023)，结束换皮闯关`,
                  type: "warning",
                });
                usageLimitReached = true;
                loop = false;
                break;
              }

              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} BOSS ${type} 战斗出错: ${errorMsg.substring(0, 80)}`,
                type: "warning",
              });
              
              needStart = true;
              failCount++;
              
              if (failCount >= MAX_FAIL) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} BOSS ${type} 连续失败${MAX_FAIL}次，跳过`,
                  type: "error",
                });
                loop = false;
              } else {
                await safeDelay(_getModuleDelay('tower'));
              }
            }
          }
        }

        tokenStatus.value[tokenId] = "completed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${token.name} ${label}结束 ===`,
          type: "success",
        });

      } catch (error) {
        let errorMsg = error.message || '';
        
        // 7900021错误：不在活动时间内，标记为完成（不失败、不刷新Token）
        if (errorMsg.includes('7900021')) {
          tokenStatus.value[tokenId] = "completed";
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 换皮闯关不在活动时间内，跳过`,
            type: "warning",
          });
        } else {
          tokenStatus.value[tokenId] = "failed";
          
          if (errorMsg.includes("200330")) {
            errorMsg = "存在未完成的挑战，请手动处理";
          }
          
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 换皮闯关失败: ${errorMsg.substring(0, 100)}`,
            type: "error",
          });
        }
      } finally {
        // ✅ 超时后连接已由超时处理器关闭，不再尝试操作已关闭的连接
        if (!timedOut) {
          // 换皮闯关结束前刷新闯关状态并同步到账号卡片
          try {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 正在刷新闯关状态...`,
              type: "info",
            });
            
            // 获取最新的闯关数据（传入 actId）
            // ✅ 加超时保护（10秒），防止 WebSocket 无响应导致 finally 永远挂起
            const TOWER_REFRESH_TIMEOUT = 10000;
            const towerRes = await Promise.race([
              actId 
                ? callWithRetry(tokenId, "towers_getinfo", { actId: Number(actId) })
                : callWithRetry(tokenId, "towers_getinfo", {}),
              new Promise((_, reject) => setTimeout(() => reject(new Error('刷新闯关状态超时(10s)')), TOWER_REFRESH_TIMEOUT))
            ]);
            
            // 更新到 tokenStore 的 tokenGameDataMap，触发账号卡片自动刷新
            const towerData = towerRes.actId ? towerRes : (towerRes.towerData?.actId ? towerRes.towerData : towerRes);
            
            if (towerData?.actId) {
              tokenStore.updateTokenGameData(tokenId, {
                towerInfo: {
                  actId: towerData.actId,
                  levelRewardMap: towerData.levelRewardMap || {},
                  dailyFightNum: towerData.todayUseTickCnt || 0,
                  finishedCount: Object.keys(towerData.levelRewardMap || {}).filter(key => {
                    const numKey = Number(key);
                    return numKey % 1000 === 8; // 第8层标记通关
                  }).length,
                  isActivityValid: true,
                  updatedAt: new Date().toISOString()
                }
              });
              
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 闯关状态已刷新并同步`,
                type: "success",
              });
            } else {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 闯关状态已刷新`,
                type: "success",
              });
            }
          } catch (refreshErr) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 刷新闯关状态失败: ${refreshErr.message}`,
              type: "warning",
            });
          }
          
          await safeCloseConnection(tokenId, token.name);
        } else {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 超时触发，跳过 finally 中的连接操作`,
            type: "info",
          });
        }
      }
      }; // ✅ 闭合 executePromise 函数
      
      // ✅ 使用 Promise.race 实现超时保护
      try {
        await Promise.race([executePromise(), timeoutPromise]);
      } catch (timeoutErr) {
        timedOut = true; // ✅ 标记超时，防止 finally 重复操作连接
        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `⚠️ ${token.name} ${label}超时(${elapsed}s)，强制结束: ${timeoutErr.message}`,
          type: "error",
        });
        tokenStatus.value[tokenId] = "failed";
        // 尝试关闭可能卡住的连接
        try { await safeCloseConnection(tokenId, token.name); } catch {}
      }
    };

    // ✅ 分批并发执行：每批 maxActive 个账号，本批全部完成后才执行下一批
    const maxActive = batchSettings.maxActive || 5;
    const totalTokens = selectedTokens.value.length;
    const totalBatches = Math.ceil(totalTokens / maxActive);
    
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `📊 共 ${totalTokens} 个账号，分 ${totalBatches} 批执行，每批 ${maxActive} 个`,
      type: "info",
    });
    
    for (let batchIndex = 0; batchIndex < totalBatches; batchIndex++) {
      if (shouldStop.value) break;
      
      const startIdx = batchIndex * maxActive;
      const endIdx = Math.min(startIdx + maxActive, totalTokens);
      const batchTokens = selectedTokens.value.slice(startIdx, endIdx);
      
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `📦 批次 ${batchIndex + 1}/${totalBatches} 开始执行 ${batchTokens.length} 个账号`,
        type: "info",
      });
      
      // ✅ 使用 Promise.allSettled 代替 Promise.all，防止单个账号挂起阻塞整批
      const batchResults = await Promise.allSettled(batchTokens.map(tokenId => processSkinChallenge(tokenId)));
      // 记录被拒绝的 promise（rejected = 未捕获异常，不应发生但做兜底）
      const rejectedCount = batchResults.filter(r => r.status === 'rejected').length;
      if (rejectedCount > 0) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `⚠️ 批次 ${batchIndex + 1} 有 ${rejectedCount} 个账号异常退出`,
          type: "warning",
        });
      }
      
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `✅ 批次 ${batchIndex + 1}/${totalBatches} 执行完成`,
        type: "success",
      });
      await awaitBatchInterval(batchSettings, addLog, { batchNum: batchIndex + 1, totalBatches, shouldStop });
    }

    // ✅ 批量重试失败账号（400340/200750/11800010 等服务器错误）
    const retryCount_max = batchSettings.defaultRetryCount || 2;
    const retryWaitMs = batchSettings.retryDelay || 60000;
    let failedTokenIds = selectedTokens.value.filter(id => tokenStatus.value[id] === "failed");

    for (let retryRound = 0; retryRound < retryCount_max && failedTokenIds.length > 0 && !shouldStop.value; retryRound++) {
      addLog({ time: new Date().toLocaleTimeString(), message: `⏱️ 等待${retryWaitMs/1000}秒后重试 ${failedTokenIds.length} 个失败账号（第${retryRound+1}/${retryCount_max}轮）`, type: "info" });
      await safeDelay(retryWaitMs);
      if (shouldStop.value) break;

      const currentRetry = [...failedTokenIds];
      failedTokenIds = [];

      const retryBatches = Math.ceil(currentRetry.length / maxActive);
      for (let batchIndex = 0; batchIndex < retryBatches; batchIndex++) {
        if (shouldStop.value) break;
        const startIdx = batchIndex * maxActive;
        const endIdx = Math.min(startIdx + maxActive, currentRetry.length);
        const batchTokens = currentRetry.slice(startIdx, endIdx);
        addLog({ time: new Date().toLocaleTimeString(), message: `📦 重试批次 ${batchIndex + 1}/${retryBatches} 开始执行 ${batchTokens.length} 个账号`, type: "info" });
        await Promise.allSettled(batchTokens.map(tokenId => processSkinChallenge(tokenId)));
        await awaitBatchInterval(batchSettings, addLog, {
          batchNum: batchIndex + 1,
          totalBatches: retryBatches,
          shouldStop,
        });
      }

      currentRetry.forEach(id => { if (tokenStatus.value[id] === "failed") failedTokenIds.push(id); });
    }
    
    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success(`批量${label}结束`);

    } finally {
      // ✅ 兜底：无论任何异常，确保 isRunning 一定被重置
      isRunning.value = false;
      currentRunningTokenId.value = null;
    }
  };

  /**
   * 换皮寻宝（寻宝发射 + 闯关免费礼包）
   * @param {Object} [options] - 可选 { fixedTreasureActId: 兜底寻宝活动ID, newServer: 新区模式(从 commonActivityInfo 最高 key 推导寻宝 actId), label: 日志名称 }
   */
  const skinTreasure = async (options = {}) => {
    const { fixedTreasureActId = null, newServer = false, label = '换皮寻宝' } = (options && typeof options === 'object') ? options : {};
    if (selectedTokens.value.length === 0) return;

    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    await runStreaming(selectedTokens.value, async (tokenId) => {
      if (shouldStop.value) return;

      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);

      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${label}: ${token.name} ===`,
          type: "info",
        });

        await ensureConnection(tokenId);

        // 从 activity_get 动态获取寻宝活动ID和免费礼包ID
        // activity.actEGameInfo.actId = 寻宝活动ID（用于 activity_startactegame / activity_actegamestageclaim）
        // commonActivityInfo yymmdd3 = 免费礼包界面ID，拼接1 = goodsId（用于 activity_commonbuygoods）
        let treasureActId = null;
        let giftGoodsId = null;
        let latestGiftKey = null; // ✅ commonActivityInfo 最高 key（新区模式推导寻宝 actId = maxKey - 1）
        let newServerDeriveFailed = false; // ✅ activity_get 失败标记（新区模式仅此时回退抓包种子）
        try {
          const activityRes = await callWithRetry(tokenId, "activity_get", {}, { retries: 1 });
          // ✅ 移除冗余 debug 日志（2026-07-13 清理）
          
          // 从 actEGameInfo 获取寻宝活动ID
          const actEGameInfo = activityRes?.activity?.actEGameInfo || activityRes?.actEGameInfo;
          if (actEGameInfo?.actId) {
            treasureActId = Number(actEGameInfo.actId);
          } else {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 未找到寻宝活动 ID`,
              type: "warning",
            });
          }
          
          // 从 commonActivityInfo 获取免费礼包 goodsId
          // key 格式: \d{6,7}3，goodsId = key + "1" (如 key=2607103 → goodsId=26071031)
          const commonActivityInfo = activityRes?.commonActivityInfo || activityRes?.activity?.commonActivityInfo || {};
          const giftKeys = Object.keys(commonActivityInfo).filter(k => /\d{6,7}3$/.test(k));
          if (giftKeys.length > 0) {
            // 取数值最大的 key（即最新的）；新区模式先排除普通闯关礼包 key（actEGameInfo.actId + 1）取新区礼包 key
            giftKeys.sort((a, b) => Number(b) - Number(a));
            let latestKey = giftKeys[0];
            if (newServer) {
              const actEGameInfo = activityRes?.activity?.actEGameInfo || activityRes?.actEGameInfo;
              const normalKey = actEGameInfo?.actId ? String(Number(actEGameInfo.actId) + 1) : null;
              latestKey = giftKeys.find(k => k !== normalKey) || null;
            }
            if (latestKey) {
              latestGiftKey = latestKey;
              giftGoodsId = Number(`${latestKey}1`);
            }
          } else {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 未找到免费礼包`,
              type: "info",
            });
          }
        } catch (e) {
          newServerDeriveFailed = true;
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 获取寻宝信息失败：${e.message}`,
            type: "warning",
          });
        }

        // 新区模式：寻宝 actId = commonActivityInfo 最高 key - 1（即推导闯关 actId + 1）；无礼包 key 时回退抓包固定值
        if (newServer) {
          if (latestGiftKey) {
            treasureActId = Number(latestGiftKey) - 1;
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} commonActivityInfo 最高 key ${latestGiftKey} 推导新区寻宝 actId=${treasureActId}`,
              type: "info",
            });
          } else if (newServerDeriveFailed && fixedTreasureActId) {
            treasureActId = Number(fixedTreasureActId);
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} activity_get 失败，回退抓包种子寻宝 actId=${treasureActId}`,
              type: "warning",
            });
          } else {
            treasureActId = null; // ✅ 新区礼包 key 不存在，视为活动未开启
          }
        } else if (fixedTreasureActId) {
          treasureActId = Number(fixedTreasureActId);
        }

        // ✅ 新区模式未推导出新区礼包 key：视为活动未开启，跳过（防止误用普通寻宝数据）
        if (newServer && !treasureActId) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} ${label}活动未开启 (commonActivityInfo 无新区礼包 key)`,
            type: "warning",
          });
          tokenStatus.value[tokenId] = "completed";
          return;
        }

        // 寻宝发射
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 开始寻宝发射...`,
          type: "info",
        });

        // 先尝试领取发射次数
        try {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 尝试领取发射次数...`,
            type: "info",
          });
          
          await tokenStore.sendMessageWithPromise(
            tokenId,
            "activity_actegamestageclaim",
            { actId: treasureActId },
            10000
          );
          
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 发射次数领取成功`,
            type: "success",
          });
          
          await safeDelay(500);
        } catch (claimErr) {
          const claimErrorMsg = claimErr.message || '';
          if (claimErrorMsg.includes('1100010')) {
            addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 发射次数已领取过`, type: "info" });
          } else if (claimErrorMsg.includes('5000031')) {
            addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 发射次数不足无法领取`, type: "info" });
          } else {
            addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 发射次数领取失败: ${claimErrorMsg.substring(0, 80)}`, type: "warning" });
          }
        }

        let launchCount = 0;
        let hasMoreLaunches = true;
        const MAX_LAUNCHES = 50;
        
        while (hasMoreLaunches && !shouldStop.value && launchCount < MAX_LAUNCHES) {
          try {
            await callWithRetry(tokenId, "activity_startactegame", { actId: treasureActId });
            launchCount++;
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 寻宝发射成功 (第${launchCount}次)`,
              type: "success",
            });
            await safeDelay(500);
            
            // 每发射5次，尝试领取发射次数
            if (launchCount % 5 === 0) {
              try {
                addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 尝试领取发射次数...`, type: "info" });
                await tokenStore.sendMessageWithPromise(tokenId, "activity_actegamestageclaim", { actId: treasureActId }, 10000);
                addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 发射次数领取成功，继续寻宝...`, type: "success" });
                await safeDelay(500);
              } catch (claimErr) {
                const claimErrorMsg = claimErr.message || '';
                if (claimErrorMsg.includes('1100010')) {
                  addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 发射次数已领取过`, type: "info" });
                } else if (claimErrorMsg.includes('5000031')) {
                  addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 发射次数不足无法领取`, type: "info" });
                } else {
                  addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 发射次数领取失败: ${claimErrorMsg.substring(0, 80)}`, type: "warning" });
                }
              }
            }
          } catch (actErr) {
            const actErrorMsg = actErr.message || '';
            if (actErrorMsg.includes('200020') || actErrorMsg.includes('200330') || actErrorMsg.includes('400000')) {
              addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 发射次数不足，尝试领取...`, type: "info" });
              try {
                await tokenStore.sendMessageWithPromise(tokenId, "activity_actegamestageclaim", { actId: treasureActId }, 10000);
                addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 发射次数领取成功，继续寻宝...`, type: "success" });
                await safeDelay(500);
                continue;
              } catch (claimErr) {
                const claimErrorMsg = claimErr.message || '';
                if (claimErrorMsg.includes('1100010')) {
                  addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 发射次数已领取过`, type: "info" });
                } else if (claimErrorMsg.includes('5000031')) {
                  addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 发射次数不足无法领取`, type: "info" });
                } else {
                  addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 发射次数领取失败: ${claimErrorMsg.substring(0, 80)}`, type: "warning" });
                }
                hasMoreLaunches = false;
                if (launchCount === 0) {
                  addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 寻宝发射次数已用完`, type: "info" });
                } else if (actErrorMsg.includes('400000')) {
                  addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 寻宝发射完成，共发射${launchCount}次（已达次数上限）`, type: "success" });
                } else {
                  addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 寻宝发射完成，共发射${launchCount}次`, type: "success" });
                }
              }
            } else {
              hasMoreLaunches = false;
              addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 寻宝发射失败: ${actErrorMsg.substring(0, 80)}`, type: "warning" });
            }
          }
        }

        await safeDelay(1000);

        // 领取闯关免费礼包
        if (!giftGoodsId) {
          addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 未找到今日免费礼包ID，跳过领取`, type: "info" });
        } else {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 开始领取闯关免费礼包 (goodsId: ${giftGoodsId})...`,
            type: "info",
          });
        
          try {
            await tokenStore.sendMessageWithPromise(
              tokenId,
              "activity_commonbuygoods",
              { goodsId: giftGoodsId, num: 1 },
              10000
            );
            addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 闯关免费礼包领取成功`, type: "success" });
          } catch (giftErr) {
            const giftErrorMsg = giftErr.message || '';
            if (giftErrorMsg.includes('1100010')) {
              addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 闯关免费礼包已领取`, type: "info" });
            } else if (giftErrorMsg.includes('已领取') || giftErrorMsg.includes('超出上限')) {
              addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 闯关免费礼包已领取过或已达上限`, type: "info" });
            } else if (giftErrorMsg.includes('-10006')) {
              addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 闯关免费礼包不满足领取条件 (-10006)`, type: "info" });
            } else {
              addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 闯关免费礼包领取失败: ${giftErrorMsg.substring(0, 80)}`, type: "warning" });
            }
          }
        }

        tokenStatus.value[tokenId] = "completed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${token.name} ${label}结束 ===`,
          type: "success",
        });

      } catch (error) {
        tokenStatus.value[tokenId] = "failed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} ${label}出错: ${error.message?.substring(0, 100)}`,
          type: "error",
        });
      } finally {
        await safeCloseConnection(tokenId, token.name);
      }
    });

    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success(`批量${label}结束`);
  };

  /**
   * 批量使用道具
   */
  const batchUseItems = async () => {
    if (selectedTokens.value.length === 0) return;
    
    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    const processUseItems = async (tokenId) => {
      if (shouldStop.value) return;
      
      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);

      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 使用道具: ${token.name} ===`,
          type: "info",
        });

        await ensureConnection(tokenId);

        const infoRes = await callWithRetry(tokenId, "mergebox_getinfo", { actType: 1 });
        const towerInfoRes = await callWithRetry(tokenId, "evotower_getinfo", {});

        if (!infoRes?.mergeBox) {
          throw new Error("获取活动信息失败");
        }

        let costTotalCnt = infoRes.mergeBox.costTotalCnt || 0;
        let lotteryLeftCnt = towerInfoRes?.evoTower?.lotteryLeftCnt || 0;

        if (lotteryLeftCnt <= 0) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 没有剩余道具`,
            type: "warning",
          });
          tokenStatus.value[tokenId] = "completed";
          return;
        }

        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 剩余道具: ${lotteryLeftCnt}`,
          type: "info",
        });

        let processedCount = 0;
        const MAX_PROCESS = lotteryLeftCnt;

        while (processedCount < MAX_PROCESS && lotteryLeftCnt > 0 && !shouldStop.value) {
          let pos = { gridX: 4, gridY: 5 };
          if (costTotalCnt >= 2) pos = { gridX: 7, gridY: 3 };
          if (costTotalCnt >= 102) pos = { gridX: 6, gridY: 3 };

          await callWithRetry(tokenId, "mergebox_openbox", { actType: 1, pos });

          costTotalCnt++;
          lotteryLeftCnt--;
          processedCount++;

          await safeDelay(_getModuleDelay('tower'));
        }

        // 领取累计奖励
        try {
          const claimResult = await callWithRetry(tokenId, "mergebox_claimcostprogress", { actType: 1 }, { retries: 0 });
          // 提取响应信息，便于判断是否真正领取成功
          const rewards = claimResult?.rewards || claimResult?.rewardList || claimResult?.items;
          if (rewards && Array.isArray(rewards) && rewards.length > 0) {
            const rewardDesc = rewards.map(r => `${r.name || r.itemId || '奖励'}×${r.count || r.num || 1}`).join(', ');
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 累抽奖励领取成功：${rewardDesc}`,
              type: "success",
            });
          } else {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 累抽奖励领取成功`,
              type: "success",
            });
          }
        } catch (e) {
          const errorMsg = e.message || '';
          if (errorMsg.includes('11800010')) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 累抽奖励无奖励可领取`,
              type: "info",
            });
          }
        }

        tokenStatus.value[tokenId] = "completed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `✅ ${token.name} 使用道具 ${processedCount} 次`,
          type: "success",
        });

      } catch (error) {
        tokenStatus.value[tokenId] = "failed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 使用道具失败: ${error.message?.substring(0, 100)}`,
          type: "error",
        });
      } finally {
        await safeCloseConnection(tokenId, token.name);
      }
    };

    await runStreaming(selectedTokens.value, processUseItems);

    // 批量重试失败账号
    const retryCount_max = batchSettings.defaultRetryCount || 2;
    const retryWaitMs = batchSettings.retryDelay || 60000;
    let failedTokenIds = selectedTokens.value.filter(id => tokenStatus.value[id] === "failed");

    for (let retryRound = 0; retryRound < retryCount_max && failedTokenIds.length > 0; retryRound++) {
      if (shouldStop.value) break;
      addLog({ time: new Date().toLocaleTimeString(), message: `等待${retryWaitMs/1000}秒后重试 ${failedTokenIds.length} 个失败账号（第${retryRound+1}/${retryCount_max}轮）`, type: "info" });
      await safeDelay(retryWaitMs);
      const currentRetry = [...failedTokenIds];
      failedTokenIds = [];
      await runStreaming(currentRetry, processUseItems);
      currentRetry.forEach(id => { if (tokenStatus.value[id] === "failed") failedTokenIds.push(id); });
    }
    
    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("批量使用道具结束");
  };

  /**
   * 批量合成
   */
  const batchMergeItems = async () => {
    if (selectedTokens.value.length === 0) return;
    
    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    const processMergeItems = async (tokenId) => {
      if (shouldStop.value) return;
      
      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);

      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 一键合成: ${token.name} ===`,
          type: "info",
        });

        await ensureConnection(tokenId);

        let loopCount = 0;
        const MAX_LOOPS = 20;

        const rewardMapping = {
          2: "短裙手套", 3: "拽拽菜篮", 4: "狂野菜板",
          5: "大胃锅", 6: "幽影茶壶", 7: "愤怒面包机",
          8: "惊讶榨汁机", 9: "动感电饭锅", 10: "迅捷烤炉",
          11: "至尊打蛋机", 12: "完美烤炉"
        };

        while (loopCount < MAX_LOOPS && !shouldStop.value) {
          loopCount++;

          const infoRes = await callWithRetry(tokenId, "mergebox_getinfo", { actType: 1 });

          if (!infoRes?.mergeBox) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 获取信息失败`,
              type: "warning",
            });
            break;
          }

          // 领取合成奖励
          const taskMap = infoRes.mergeBox.taskMap || {};
          const taskClaimMap = infoRes.mergeBox.taskClaimMap || {};

          for (const taskId in taskMap) {
            if (shouldStop.value) break;
            if (taskMap[taskId] !== 0 && !taskClaimMap[taskId]) {
              await callWithRetry(tokenId, "mergebox_claimmergeprogress", { actType: 1, taskId: parseInt(taskId) }, { retries: 1 }).catch(() => {});
              
              const lastTwo = parseInt(String(taskId).slice(-2));
              const taskName = rewardMapping[lastTwo] || `任务${taskId}`;
              
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 领取合成奖励: ${taskName}`,
                type: "success",
              });
              await safeDelay(_getModuleDelay('tower'));
            }
          }

          // 收集可合成物品
          const gridMap = infoRes.mergeBox.gridMap || {};
          const items = [];

          for (const xStr in gridMap) {
            for (const yStr in gridMap[xStr]) {
              const item = gridMap[xStr][yStr];
              if (item.gridConfId === 0 && item.gridItemId > 0 && !item.isLock) {
                items.push({
                  x: parseInt(xStr),
                  y: parseInt(yStr),
                  id: item.gridItemId
                });
              }
            }
          }

          // 分组
          const groupedItems = {};
          items.forEach(item => {
            if (!groupedItems[item.id]) groupedItems[item.id] = [];
            groupedItems[item.id].push(item);
          });

          const hasMergeable = Object.values(groupedItems).some(group => group.length >= 2);
          
          if (!hasMergeable) {
            if (loopCount === 1) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 无可用合成物品`,
                type: "info",
              });
            }
            break;
          }

          // 检查是否达到8级
          const isLevel8OrAbove = infoRes.mergeBox.taskMap?.["251212208"] > 0;

          if (isLevel8OrAbove) {
            await callWithRetry(tokenId, "mergebox_automergeitem", { actType: 1 });
            await safeDelay(_getModuleDelay('tower'));
          } else {
            for (const id in groupedItems) {
              if (shouldStop.value) break;
              const group = groupedItems[id];
              
              while (group.length >= 2 && !shouldStop.value) {
                const source = group.shift();
                const target = group.shift();

                await callWithRetry(tokenId, "mergebox_mergeitem", {
                  actType: 1,
                  sourcePos: { gridX: source.x, gridY: source.y },
                  targetPos: { gridX: target.x, gridY: target.y }
                }, { retries: 1 }).catch(() => {});
                
                await safeDelay(300);
              }
            }
          }
          
          await safeDelay(_getModuleDelay('tower'));
        }

        tokenStatus.value[tokenId] = "completed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `✅ ${token.name} 一键合成完成`,
          type: "success",
        });

      } catch (error) {
        tokenStatus.value[tokenId] = "failed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 合成失败: ${error.message?.substring(0, 100)}`,
          type: "error",
        });
      } finally {
        await safeCloseConnection(tokenId, token.name);
      }
    };

    await runStreaming(selectedTokens.value, processMergeItems);

    // 批量重试失败账号
    const retryCount_max = batchSettings.defaultRetryCount || 2;
    const retryWaitMs = batchSettings.retryDelay || 60000;
    let failedTokenIds = selectedTokens.value.filter(id => tokenStatus.value[id] === "failed");

    for (let retryRound = 0; retryRound < retryCount_max && failedTokenIds.length > 0; retryRound++) {
      if (shouldStop.value) break;
      addLog({ time: new Date().toLocaleTimeString(), message: `等待${retryWaitMs/1000}秒后重试 ${failedTokenIds.length} 个失败账号（第${retryRound+1}/${retryCount_max}轮）`, type: "info" });
      await safeDelay(retryWaitMs);
      const currentRetry = [...failedTokenIds];
      failedTokenIds = [];
      await runStreaming(currentRetry, processMergeItems);
      currentRetry.forEach(id => { if (tokenStatus.value[id] === "failed") failedTokenIds.push(id); });
    }
    
    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("批量一键合成结束");
  };

  return {
    climbTower,
    climbWeirdTower,
    batchClaimFreeEnergy,
    skinChallenge,
    skinTreasure,
    // 新区换皮（commonActivityInfo 最高 key 推导 actId=maxKey-2 经 towers_getinfo 验证；寻宝=maxKey-1；礼包 key 未命中时回退抓包种子 2603131）
    newSkinChallenge: () => skinChallenge({ fixedActId: NEW_SERVER_TOWERS_ACT_ID, newServer: true, label: '新区换皮闯关' }),
    newSkinTreasure: () => skinTreasure({ fixedTreasureActId: NEW_SERVER_TOWERS_ACT_ID + 1, newServer: true, label: '新区换皮寻宝' }),
    batchUseItems,
    batchMergeItems,
  };
}