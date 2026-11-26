/**
 * 爬塔类任务
 * 包含: climbTower, climbWeirdTower, batchClaimFreeEnergy
 */

import { getModuleDelayCompat, awaitBatchInterval } from "@/utils/batch/delayManager";
import { pickArenaTargetId } from "@/utils/batch/connectionManager";
import {
  buildTowerActIdCandidates,
  saveTodayCachedActId,
  readTodayCachedActId,
  resolveTowerActId,
  isTowerActIdMissError,
  isTowerNotOpenError,
  buildAnnivActIds,
  deriveAnnivPrefix,
} from "@/utils/skinChallengeActId";

// 子活动勾选项常量集中定义在 taskItems.js（主页面与页签组件直接引用）
import { ANNIVERSARY_ACTIVITY_ITEMS } from "@/utils/batch/taskItems.js";
export { ANNIVERSARY_ACTIVITY_ITEMS };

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

  // ★ 任务级延迟/并发覆盖（0=不覆盖）：由 anniversaryActivity 在执行期间设置，
  //   使「周年庆换皮活动」的延迟/并发设置统一覆盖其内部所有子阶段（闯关/寻宝/礼包/生日祝福）
  let _delayOverride = 0;
  let _concurrencyOverride = 0;

  // 使用集中式延迟管理器（兼容新旧API，确保至少1000ms避免连续请求被服务端拒绝）
  const _getModuleDelay = (moduleName) => {
    let delay;
    if (getModuleDelay) {
      delay = getModuleDelay(moduleName);
    } else {
      delay = getModuleDelayCompat(moduleName, batchSettings);
    }
    // 任务级覆盖优先（用户显式设置时尊重其值，不再强制 1000ms 下限）
    if (_delayOverride > 0) return Math.max(_delayOverride, 100);
    return Math.max(delay, 1000);
  };

  // ★ 统一并发入口：任务级并发覆盖 > 全局 batchSettings.maxActive（0 时交给 runStreaming 兜底）
  const _runStreaming = (tokenIds, processFn) =>
    runStreaming(tokenIds, processFn, _concurrencyOverride > 0 ? _concurrencyOverride : undefined);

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
      // ★ 优先用可等待的异步关闭：同步版是 fire-and-forget，逐子项执行时
      //   上一个子项的 WS 往往还没关完，下一个子项就重新连接，导致执行结束后仍有账号在线。
      //   这里 await 真正断开（含锁等待与关闭确认）后再继续。
      const closeAsync = tokenStore.closeWebSocketConnectionAsync;
      if (typeof closeAsync === "function") {
        await closeAsync(tokenId);
      } else {
        tokenStore.closeWebSocketConnection(tokenId);
      }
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

        // 切换阵容（0 = 跟随当前出战阵容，无需切换）
        if (Number(tokenSettings.towerFormation) < 1) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `爬塔阵容配置为跟随当前出战阵容（当前阵容${originalFormation}），无需切换`,
            type: "info",
          });
        } else if (originalFormation !== tokenSettings.towerFormation) {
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

    await _runStreaming(selectedTokens.value, processClimbTower);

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
      await _runStreaming(currentRetry, processClimbTower);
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

          if (Number(tokenSettings.towerFormation) < 1) {
            // 0 = 跟随当前出战阵容，无需切换
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `爬塔阵容配置为跟随当前出战阵容（当前阵容${originalFormation}），无需切换`,
              type: "info",
            });
          } else if (originalFormation !== tokenSettings.towerFormation) {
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

    await _runStreaming(selectedTokens.value, processClaimFreeEnergy);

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
      await _runStreaming(currentRetry, processClaimFreeEnergy);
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
      // ✅ 保留本次 activity_get 结果：候选 actId 探测与 finally 里的「刷新闯关状态」都要用它推导/校验，
      //    因此声明在 try 之外（块级作用域内声明的话 finally 取不到）
      let activityRes = null;

      // ✅ 单账号整体超时保护（防止 ensureConnection 或 WebSocket 无响应导致永远挂起）
      const SINGLE_ACCOUNT_TIMEOUT = 8 * 60 * 1000; // 8分钟超时
      const startTime = Date.now();
      let timedOut = false; // ✅ 超时标记，供 finally 判断是否跳过连接操作
      let _towerTimeoutId = null; // ✅ 超时定时器句柄：race 结束后在 finally 中清理，避免挂到超时点占着闭包
      
      const timeoutPromise = new Promise((_, reject) => {
        _towerTimeoutId = setTimeout(() => reject(new Error(`单账号执行超时(${SINGLE_ACCOUNT_TIMEOUT/1000}s)，强制结束`)), SINGLE_ACCOUNT_TIMEOUT);
      });
      
      const executePromise = async () => {
      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${label}: ${token.name} ===`,
          type: "info",
        });

        await ensureConnection(tokenId);

        // ✅ 保留本次 activity_get 结果，供候选 actId 探测使用（服务端活动 ID 编排变化时兜底；变量声明见函数顶部）
        activityRes = null;

        // 先获取活动信息并确定换皮闯关 actId：
        // ★ 首选《5 周年活动》§2 ActFestivalConf 槽位表（actId = 日期前缀 + 槽位；多重塔/换皮闯关 = 前缀 + 3）——
        //   从 commonActivityInfo 的任意子活动 key（如 2610166 商品 / 2610167 累充 / 26101611 道具商店）反推前缀
        //   即可得出 2610163，不再依赖服务端 actEGameInfo（已不再下发，旧逻辑会走「活动检测返回空 → 回退缓存」）
        // 兜底：actEGameInfo.actId-1（老区）/ commonActivityInfo 礼包 key-2（新区）/ 当日缓存
        if (!actId) try {
          activityRes = await callWithRetry(tokenId, "activity_get", {}, { retries: 1 });

          const annivIds = buildAnnivActIds(deriveAnnivPrefix(activityRes));
          if (annivIds?.tower) {
            actId = annivIds.tower;
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 检测到五周年活动组（槽位表）：换皮闯关 actId=${actId}，免费礼包 key=${annivIds.giftKey}、充值礼包 key=${annivIds.chargeKey}`,
              type: "info",
            });
            // ✅ 检测结果即写入当日缓存（+1 语义），同日后续账号 / 卡片刷新可零探测命中
            saveTodayCachedActId(actId);
          } else if (newServer) {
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
          // 从 actEGameInfo 获取换皮闯关活动 ID（老赛季口径：actEGameInfo.actId 为本周活动 ID，减 1 即 towers actId）
          const actEGameInfo = activityRes?.activity?.actEGameInfo || activityRes?.actEGameInfo;
          if (actEGameInfo?.actId) {
            actId = Number(actEGameInfo.actId) - 1;
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 从 actEGameInfo.actId=${actEGameInfo.actId} 推导换皮闯关 actId=${actId}`,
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
            console.log(`[${token.name}] activity_get 未识别到五周年活动组，且未下发 actEGameInfo.actId`);
            // ✅ 最后兜底：用当日缓存里的 actId（仍会被后续 towers_getinfo 候选探测验证，不当作「活动未开启」）
            try {
              const cache = JSON.parse(localStorage.getItem('skinChallenge_activityCache') || 'null');
              if (cache?.actId && cache?.timestamp && (Date.now() - cache.timestamp) < 24 * 60 * 60 * 1000) {
                actId = Number(cache.actId) - 1;
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} activity_get 未识别到活动组，暂用当日缓存的 actId=${actId}，交由 towers_getinfo 候选探测验证`,
                  type: "info",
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
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} activity_get 失败，暂用当日缓存的 actId=${actId}，交由 towers_getinfo 候选探测验证`,
                type: "info",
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
        // ✅ 候选 actId 探测：《5 周年活动》逆向文档 §2 ActFestivalConf 11 行给出固定槽位 ——
        //    actId = 日期前缀 + 槽位，换皮闯关（多重塔）= 前缀 + 3（2610163）、免费礼包 key = 前缀 + 6（2610166）
        //    （旧口径「actEGameInfo.actId-1 / maxKey-2」在新布局下已失配，表现为「活动已开启却取不到活动ID」）。
        //    候选生成见 @/utils/skinChallengeActId（槽位表权威推导排第一），逐个用只读的 towers_getinfo 验证，
        //    命中即用；正常情况第一个候选即命中，只发一次请求。
        const buildActIdCandidates = () => buildTowerActIdCandidates({
          activityRes,
          primaryActId: actId ? Number(actId) : null,
          maxCandidates: 12,
        });

        let res;
        let activityNotOpenFlag = false;
        let actIdUnconfirmed = false; // ✅ 候选均因 200020（actId 不匹配的通用错误）失败 → 未能确认活动ID
        // ✅ 即使主推导（actEGameInfo.actId-1）没拿到值也要继续：服务端 activity_get 可能不再下发 actEGameInfo，
        //    此时用槽位表 / 当日缓存 / 日期前缀+序号 / 同批活动 key 生成候选，交给 towers_getinfo 逐个验证
        const candidates = buildActIdCandidates();
        if (candidates.length > 0) {
          const primaryActId = actId ? Number(actId) : null;
          let lastMissError = '';
          for (const candidate of candidates) {
            try {
              res = await callWithRetry(
                tokenId,
                "towers_getinfo",
                { actId: candidate },
                candidate === primaryActId ? {} : { retries: 0 }, // 主推导保持原有重试策略，候选只试一次
              );
              if (candidate !== primaryActId) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: primaryActId
                    ? `${token.name} 推导 actId=${primaryActId} 未命中，改用候选 actId=${candidate}（towers_getinfo 验证通过）`
                    : `${token.name} 活动数据未给出 actId，候选 actId=${candidate} 经 towers_getinfo 验证通过`,
                  type: "warning",
                });
              }
              actId = candidate;
              // ✅ 缓存本次命中的活动ID（+1 与 actEGameInfo 语义一致，读取处仍按 -1 使用）：
              //    新区/老区都写入 —— 无缓存时批量里每个账号都要从 0 开始推断，写缓存后同一天后续账号零探测命中
              saveTodayCachedActId(candidate);
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 成功获取闯关信息`,
                type: "success",
              });
              break;
            } catch (e) {
              // 7900021/7900022：该候选活动不存在或未开启；200020：actId 不匹配时服务端回的通用
              // 「出了点小问题」—— 都属于「候选不成立」，继续验证下一个，不能让首个候选报错就整任务失败
              if (isTowerActIdMissError(e)) {
                lastMissError = e.message || '';
                // 候选之间加一点间隔：一次探测失败会连试多个候选，避免被服务端判为高频（400340 限流）
                await safeDelay(Math.min(_getModuleDelay('tower'), 1000));
                continue;
              }
              throw e;
            }
          }
          if (!res) {
            activityNotOpenFlag = true;
            // 全部候选都是 200020 → 服务端状态/ID 未确认（不是「活动未开启」），标记失败交由批量重试
            actIdUnconfirmed = !isTowerNotOpenError(lastMissError);
            addLog({
              time: new Date().toLocaleTimeString(),
              message: actIdUnconfirmed
                ? `${token.name} 未能确认换皮闯关活动ID（候选 actId=${candidates.join('/')} 均返回 ${lastMissError.substring(0, 40)}）`
                  + '；若所有候选都是同一错误码，则更可能是本赛季指令已变更（5 周年多重塔文档 §7：cmd 前缀为 tower_*）而非 actId 错误'
                : `${token.name} 换皮闯关活动未开启 (已试 actId=${candidates.join('/')})`,
              type: "warning",
            });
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

        // 如果活动未开启 / 活动ID未确认，标记并跳过
        // ✅ 7900021/7900022（活动真的没开）→ completed；全部候选都是 200020（服务端状态未确认）→ failed
        //    交由批量重试（否则一次瞬时异常就被当成「活动未开启」永久跳过）
        if (activityNotOpenFlag || !res) {
          tokenStatus.value[tokenId] = actIdUnconfirmed ? "failed" : "completed";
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
        // ✅ 写入服务器确认过的 actId（读取处 -1 还原），供同日后续账号/刷新直接命中，不再逐候选探测
        saveTodayCachedActId(actId);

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
          // ✅ 失败次数上限：新区模式与普通换皮共用「设置 → 换皮闯关设置 → 失败次数上限」，
          //    原先新区被写死为 1（轮巡提速），导致设置项对「新区一键换皮闯关」完全不生效。
          //    新区仍是「全部 BOSS 轮巡」策略，MAX_FAIL 只控制单个 BOSS 的重试次数。
          const MAX_FAIL = Math.max(1, Number(batchSettings.skinChallengeMaxFail) || 5);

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
            // ✅ 无 actId 时不再直接发空参请求（服务端会回 200020「出了点小问题」），
            //    改用「当日缓存 → 槽位表候选探测」拿一个可用 actId 再刷新
            const TOWER_REFRESH_TIMEOUT = 10000;
            let refreshActId = actId ? Number(actId) : readTodayCachedActId();
            if (!refreshActId) {
              const annivTowerId = buildAnnivActIds(deriveAnnivPrefix(activityRes))?.tower;
              if (annivTowerId) refreshActId = annivTowerId;
            }
            let _refreshTimeoutId = null;
            let towerRes;
            try {
              towerRes = await Promise.race([
                refreshActId
                  ? callWithRetry(tokenId, "towers_getinfo", { actId: Number(refreshActId) })
                  : callWithRetry(tokenId, "towers_getinfo", {}),
                new Promise((_, reject) => {
                  _refreshTimeoutId = setTimeout(() => reject(new Error('刷新闯关状态超时(10s)')), TOWER_REFRESH_TIMEOUT);
                })
              ]);
            } finally {
              // ✅ 清理超时定时器（正常拿到结果后立刻释放，不挂到 10 秒后）
              if (_refreshTimeoutId) { clearTimeout(_refreshTimeoutId); _refreshTimeoutId = null; }
            }
            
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
      } finally {
        // ✅ 清理超时定时器：任务正常结束也要清掉，否则定时器会挂到超时点才释放
        if (_towerTimeoutId) { clearTimeout(_towerTimeoutId); _towerTimeoutId = null; }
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
   * 换皮寻宝（旧版逻辑，恢复到 v2.45.4）
   * ✅ 流程：activity_get 拿寻宝 actId 与免费礼包 goodsId → activity_actegamestageclaim 领取发射次数
   *    → activity_startactegame 逐次发射（次数不足时尝试领取后继续）→ 领取闯关免费礼包
   *    （activity_commonbuygoods）。发射命令为 activity_startactegame { actId }。
   * @param {Object} [options] - 可选 {
   *    fixedTreasureActId: 新区兜底寻宝活动ID,
   *    newServer: 新区模式(从 commonActivityInfo 最高 key 推导寻宝 actId),
   *    label: 日志名称 }
   */
  const skinTreasure = async (options = {}) => {
    const { fixedTreasureActId = null, newServer = false, label = '换皮寻宝' } = (options && typeof options === 'object') ? options : {};
    if (selectedTokens.value.length === 0) return;

    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    await _runStreaming(selectedTokens.value, async (tokenId) => {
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
        // ★ 服务端已不再下发 actEGameInfo.actId，改为五周年槽位表推导（与换皮闯关同源）：
        //   寻宝（抽奖槽位 gacha=4）actId = 日期前缀 + 4（如 2610164），用于 activity_actegamestageclaim /
        //   activity_startactegame；免费礼包（商品槽位 merchandise=6）key = 前缀 + 6，goodsId = key 拼 1（26101661），
        //   用于 activity_commonbuygoods。槽位表命中不了（老赛季）时回退旧口径 actEGameInfo.actId / 礼包尾号3。
        let treasureActId = null;
        let giftGoodsId = null;
        try {
          const activityRes = await callWithRetry(tokenId, "activity_get", {}, { retries: 1 });

          // ① 槽位表权威推导：寻宝 actId = 前缀 + 4，免费礼包 goodsId = 前缀 + 6 拼 1
          const annivIds = buildAnnivActIds(deriveAnnivPrefix(activityRes));
          if (annivIds) {
            treasureActId = annivIds.gacha ?? null;
            if (annivIds.giftKey) giftGoodsId = Number(`${annivIds.giftKey}1`);
            if (treasureActId) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 槽位表推导寻宝 actId=${treasureActId}`,
                type: "info",
              });
            }
          }

          // ② 老赛季兜底：actEGameInfo.actId（历史上直接下发寻宝活动 ID）
          if (!treasureActId) {
            const actEGameInfo = activityRes?.activity?.actEGameInfo || activityRes?.actEGameInfo;
            if (actEGameInfo?.actId) {
              treasureActId = Number(actEGameInfo.actId);
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 从 actEGameInfo 获取寻宝活动 ID=${treasureActId}`,
                type: "info",
              });
            }
          }

          // ③ 免费礼包兜底：commonActivityInfo 尾号 3 的 key 拼 1
          if (!giftGoodsId) {
            const commonActivityInfo = activityRes?.commonActivityInfo || activityRes?.activity?.commonActivityInfo || {};
            const giftKeys = Object.keys(commonActivityInfo).filter(k => /\d{6,7}3$/.test(k));
            if (giftKeys.length > 0) {
              giftKeys.sort((a, b) => Number(b) - Number(a));
              giftGoodsId = Number(`${giftKeys[0]}1`);
            }
          }

          if (!treasureActId) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 未找到寻宝活动 ID`,
              type: "warning",
            });
          }
          if (!giftGoodsId) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 未找到免费礼包`,
              type: "info",
            });
          }
        } catch (e) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 获取寻宝信息失败：${e.message}`,
            type: "warning",
          });
        }

        // 新区模式：无 actId 时回退抓包固定值
        if (newServer && !treasureActId && fixedTreasureActId) {
          treasureActId = Number(fixedTreasureActId);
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
   * 周年庆：领取免费礼包（免费福袋）+ 充值礼包（累计奖励）
   * 抓包依据（2026-10-16）：activity_commonbuygoods { goodsId: 26101661 }（免费礼包 key 2610166 + "1"）
   *                     common_claimtotalreward { activityId: 2610167, configId: 261016701 }（充值礼包 key + "01"）
   * ✅ 只领这两个 key：《5 周年活动》文档 §2 ActFestivalConf 槽位表给出 ——
   *    免费礼包 key（商品 2610166）= 日期前缀 + 6，充值礼包 key（累充 2610167）= 日期前缀 + 7
   *    （与「闯关 actId + 3 / + 4」同值），等价于「槽位表权威推导」，不必先探测闯关 actId；
   *    旧做法遍历 commonActivityInfo 全部 key（今日 6 个 → 12 条无效请求，日志刷屏），已废弃。
   *    前缀优先用槽位表函数反推（无缓存也能算），其次用闯关 actId 偏移，最后才回退遍历。
   */
  const claimAnniversaryGifts = async (tokenId, token, activityInfo) => {
    const commonActivityInfo = activityInfo?.commonActivityInfo || {};
    const allKeys = Object.keys(commonActivityInfo)
      .filter(k => /^\d{7,9}$/.test(k))
      .map(Number)
      .sort((a, b) => a - b);

    // ① 零请求路径：按槽位表反推日期前缀 → 直接得到两个礼包 key
    const annivIds = buildAnnivActIds(deriveAnnivPrefix(activityInfo));

    // ② 兜底：当日缓存的闯关 actId + 3 / + 4（无缓存时用只读 towers_getinfo 探测）
    let towerActId = readTodayCachedActId();
    if (!annivIds && !towerActId && allKeys.length > 0) {
      try {
        const { actId: probedActId } = await resolveTowerActId({
          probe: (id) => callWithRetry(tokenId, "towers_getinfo", { actId: id }, { retries: 0 }),
          candidateOptions: { activityRes: activityInfo, primaryActId: null, maxCandidates: 8 },
        });
        towerActId = probedActId;
      } catch {
        // 探测失败不阻断，退回下面的遍历兜底
      }
    }

    let targets = [];
    if (annivIds) {
      targets = [
        { key: annivIds.giftKey, kinds: ["gift"] }, // 2610166 商品（免费福袋）
        { key: annivIds.chargeKey, kinds: ["charge"] }, // 2610167 累计充值
      ];
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `${token.name} 按槽位表定位礼包（闯关 actId=${annivIds.tower}）：免费礼包 key=${annivIds.giftKey}、充值礼包 key=${annivIds.chargeKey}`,
        type: "info",
      });
    } else if (towerActId) {
      const giftKey = Number(towerActId) + 3; // 免费福袋
      const chargeKey = Number(towerActId) + 4; // 充值免费领取（累计奖励）
      targets = [
        { key: giftKey, kinds: ["gift"] },
        { key: chargeKey, kinds: ["charge"] },
      ];
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `${token.name} 按闯关 actId=${towerActId} 定位礼包：免费礼包 key=${giftKey}、充值礼包 key=${chargeKey}`,
        type: "info",
      });
    } else if (allKeys.length > 0) {
      targets = allKeys.map((key) => ({ key, kinds: ["gift", "charge"] }));
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `${token.name} 未解析出闯关 actId，回退遍历全部活动 key（${allKeys.length} 个）`,
        type: "warning",
      });
    } else {
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `${token.name} 未找到今日活动 key，跳过免费礼包`,
        type: "info",
      });
      return;
    }

    for (const { key, kinds } of targets) {
      if (shouldStop.value) break;

      const record = commonActivityInfo[key]?.record || commonActivityInfo[String(key)]?.record || {};

      // ① 免费福袋 / 免费道具：goodsId = key + "1"
      if (kinds.includes("gift")) {
        const goodsId = Number(`${key}1`);
        if (record[goodsId] || record[String(goodsId)]) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 免费礼包已领取过 (goodsId=${goodsId})，跳过`,
            type: "info",
          });
        } else {
          try {
            await tokenStore.sendMessageWithPromise(tokenId, "activity_commonbuygoods", { goodsId, num: 1 }, 10000);
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 免费礼包领取成功 (goodsId=${goodsId})`,
              type: "success",
            });
          } catch (e) {
            const msg = e.message || "";
            if (msg.includes("1100010") || msg.includes("已领取") || msg.includes("超出上限")) {
              addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 免费礼包已领取过 (goodsId=${goodsId})`, type: "info" });
            } else if (msg.includes("-10006") || msg.includes("7900021") || msg.includes("200020")) {
              addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 该活动无免费礼包可领 (goodsId=${goodsId})`, type: "info" });
            } else {
              addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 免费礼包领取失败 (goodsId=${goodsId}): ${msg.substring(0, 80)}`, type: "warning" });
            }
          }
          await safeDelay(300);
        }
      }

      // ② 累计奖励（累充/累计领取）：activityId = key, configId = key + "01"
      if (kinds.includes("charge")) {
        const configId = Number(`${key}01`);
        if (record[configId] || record[String(configId)]) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 累计奖励已领取过 (configId=${configId})，跳过`,
            type: "info",
          });
        } else {
          try {
            await tokenStore.sendMessageWithPromise(tokenId, "common_claimtotalreward", { activityId: key, configId }, 10000);
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 累计奖励领取成功 (configId=${configId})`,
              type: "success",
            });
          } catch (e) {
            const msg = e.message || "";
            if (msg.includes("1100010") || msg.includes("已领取")) {
              addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 累计奖励已领取过 (configId=${configId})`, type: "info" });
            } else if (msg.includes("-10006") || msg.includes("7900021") || msg.includes("200020") || msg.includes("5000031")) {
              addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 该活动无累计奖励/未达成 (configId=${configId})`, type: "info" });
            } else {
              addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 累计奖励领取失败 (configId=${configId}): ${msg.substring(0, 80)}`, type: "warning" });
            }
          }
          await safeDelay(300);
        }
      }
    }
  };

  /**
   * 全服达标奖励档位：档位 id → { threshold 全服签到数门槛, name 档位名 }
   *
   * 真实抓包（2026-10-16 18:08:03，seq 46）：
   *   请求 celebrate_claimfullserver { idList: [1] }（rawSize 98 —— 与「1 个档位」一致）
   *   响应 Celebrate_ClaimResp：
   *     role.linkCard["90111"] = { cardId: 90111, quantity: 1, readNum: 0 }
   *     reward = [{ type: 21, itemId: 90111, value: 1 }]
   *     celebrateInfoResp.signCelebrate.fullServerClaimMap = { "1": 1792145284 }（value = 领取时间戳）
   *     celebrateInfoResp.fullServerSignCnt = 693074
   *   → fullServerSignCnt = 693074（69.3 万）只满足 60 万档，所以 idList 仅 [1]，
   *     即「可领档位 = 已达标（signCnt ≥ 门槛）且未出现在 fullServerClaimMap 里」。
   *
   * ⚠️ fullServerClaimMap 的 value 是时间戳而非对象，不能按 canClaimCnt/claimCnt 判断。
   */
  const CELEBRATE_FULL_SERVER_TIERS = {
    1: { threshold: 600000, name: "60万达标奖励" },
    2: { threshold: 1200000, name: "120万达标奖励" },
    3: { threshold: 1800000, name: "180万达标奖励" },
  };

  /**
   * 周年庆：生日祝福（签到 → 读取可领档位 → 领取个人祝福奖励 → 逐条分享 → 分享奖励再领 → 全服达标奖励 → 生日卡标记已读）
   * 抓包依据（2026-10-16）：
   *   celebrate_sign {}（body 为空）
   *   Celebrate_GetCelebrateInfoResp:
   *     signCelebrate.personalClaimMap = { "1": { claimCnt: 0, canClaimCnt: 1, signClaimTime: 0, shareTime: 0, shareClaimTime: 0, signState: 1 } }
   *     signCelebrate.personalSignMap  = { "261016": <时间戳> }（key 为日期前缀，表示当日已签到）
   *     fullServerSignCnt / signCelebrate.fullServerClaimMap = 全服进度奖励
   *   celebrate_claimfullserver { idList: [1, 2, 3] }（17:26 抓包）= 领取「60万 / 120万 / 180万」全服达标奖励
   * ✅ 修复：idList 不再硬编码 1~7（2~7 当日并不存在，会让 celebrate_claimpersonal 整体失败），
   *    改为先 celebrate_getcelebrateinfo 读 personalClaimMap，只对 canClaimCnt > claimCnt 的档位 id 领取；
   *    分享用同一批档位 id，分享后再领一次（对应 shareClaimTime 字段）。
   * ✅ 全服达标奖励（celebrate_claimfullserver）：可领档位 = fullServerSignCnt ≥ 档位门槛 且未领取；
   *    注意 fullServerClaimMap 的 key 为已领档位 id、value 为领取时间戳（不能按 canClaimCnt/claimCnt 判断）。
   *    领取成功后按响应 role.linkCard 把未读生日卡标记已读（linkcard_readcard { cardId, readNum }）。
   *    日志按 CELEBRATE_FULL_SERVER_TIERS 输出档位名称（60万 / 120万 / 180万）。
   */
  const claimCelebrateBlessing = async (tokenId, token) => {
    // ① 点亮/签到生日祝福（celebrate_sign {}）
    try {
      await tokenStore.sendMessageWithPromise(tokenId, "celebrate_sign", {}, 10000);
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `${token.name} 生日祝福签到成功`,
        type: "success",
      });
    } catch (e) {
      const msg = e.message || "";
      if (msg.includes("4600010")) {
        // 4600010：服务端对「当日已签到」返回的通用错误，非真实失败
        addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 已签到过，无需重复签到`, type: "info" });
      } else if (msg.includes("1100010") || msg.includes("已领取") || msg.includes("已签到")) {
        addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 生日祝福已签到`, type: "info" });
      } else {
        addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 生日祝福签到失败: ${msg.substring(0, 80)}`, type: "warning" });
      }
    }
    await safeDelay(300);

    // ② 读取生日祝福信息，取个人祝福档位（顺带取全服达标奖励档位）
    let claimMap = {};
    // 全服达标奖励：fullServerClaimMap 的 key = 已领取档位 id、value = 领取时间戳（不是对象）
    let fullClaimMap = {};
    let fullServerSignCnt = 0; // 全服累计签到数，用于判断哪些档位已达标
    try {
      const infoRes = await tokenStore.sendMessageWithPromise(tokenId, "celebrate_getcelebrateinfo", {}, 10000);
      claimMap = infoRes?.signCelebrate?.personalClaimMap || {};
      fullClaimMap = infoRes?.signCelebrate?.fullServerClaimMap || {};
      fullServerSignCnt = Number(infoRes?.fullServerSignCnt || 0);
    } catch (e) {
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `${token.name} 获取生日祝福信息失败: ${(e.message || "").substring(0, 80)}`,
        type: "warning",
      });
    }

    const allIds = Object.keys(claimMap)
      .map(Number)
      .filter((n) => Number.isFinite(n) && n > 0)
      .sort((a, b) => a - b);
    // 信息拿不到时按抓包默认档位 1 兜底
    const ids = allIds.length > 0 ? allIds : [1];
    const pickClaimable = (map, idList) => idList.filter((id) => {
      const state = map[id] || map[String(id)] || {};
      return Number(state.canClaimCnt || 0) > Number(state.claimCnt || 0);
    });

    // ③ 领取个人祝福奖励（只领可领档位）
    const claimIds = pickClaimable(claimMap, ids);
    if (claimIds.length === 0) {
      addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 生日祝福暂无可领取档位`, type: "info" });
    } else {
      try {
        await tokenStore.sendMessageWithPromise(tokenId, "celebrate_claimpersonal", { idList: claimIds }, 10000);
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 生日祝福奖励领取成功 (idList=${claimIds.join(",")})`,
          type: "success",
        });
      } catch (e) {
        const msg = e.message || "";
        if (msg.includes("1100010") || msg.includes("已领取")) {
          addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 生日祝福奖励已领取过`, type: "info" });
        } else {
          addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 生日祝福奖励领取失败: ${msg.substring(0, 80)}`, type: "warning" });
        }
      }
      await safeDelay(300);
    }

    // ④ 逐条分享（celebrate_share { id }）
    let shareCount = 0;
    for (const id of ids) {
      if (shouldStop.value) break;
      try {
        await tokenStore.sendMessageWithPromise(tokenId, "celebrate_share", { id }, 10000);
        shareCount++;
      } catch (e) {
        const msg = e.message || "";
        if (msg.includes("200020")) {
          // 200020：服务端对「当日已分享」返回的通用错误，非真实失败
          // 计入 shareCount，保证仍会进入「分享奖励再领」阶段（已分享但奖励未领时不会被漏掉）
          shareCount++;
          addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 当前已分享 (id=${id})`, type: "info" });
        } else if (!msg.includes("1100010") && !msg.includes("已领取") && !msg.includes("-10006") && !msg.includes("已分享")) {
          addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 生日祝福分享失败 (id=${id}): ${msg.substring(0, 60)}`, type: "warning" });
        }
      }
      await safeDelay(300);
    }
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `${token.name} 生日祝福分享完成 ${shareCount}/${ids.length}`,
      type: "success",
    });

    // ⑤ 分享后重新读取档位并领取「分享奖励」（对应 shareClaimTime 字段）
    if (shareCount > 0) {
      let shareClaimIds = [];
      try {
        const infoRes2 = await tokenStore.sendMessageWithPromise(tokenId, "celebrate_getcelebrateinfo", {}, 10000);
        const claimMap2 = infoRes2?.signCelebrate?.personalClaimMap || {};
        // 顺带刷新全服达标奖励档位与全服签到数（⑥ 使用）
        fullClaimMap = infoRes2?.signCelebrate?.fullServerClaimMap || fullClaimMap;
        fullServerSignCnt = Number(infoRes2?.fullServerSignCnt || fullServerSignCnt);
        shareClaimIds = pickClaimable(claimMap2, Object.keys(claimMap2).map(Number).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b));
      } catch {
        shareClaimIds = [];
      }
      if (shareClaimIds.length === 0) {
        addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 生日祝福分享后无可领奖励`, type: "info" });
      } else {
        try {
          await tokenStore.sendMessageWithPromise(tokenId, "celebrate_claimpersonal", { idList: shareClaimIds }, 10000);
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 生日祝福分享奖励领取成功 (idList=${shareClaimIds.join(",")})`,
            type: "success",
          });
        } catch (e) {
          const msg = e.message || "";
          if (msg.includes("1100010") || msg.includes("已领取") || msg.includes("-10006")) {
            addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 生日祝福分享奖励已领取过`, type: "info" });
          } else {
            addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} 生日祝福分享奖励领取失败: ${msg.substring(0, 80)}`, type: "warning" });
          }
        }
        await safeDelay(300);
      }
    }

    // ⑥ 逐档领取全服达标奖励（celebrate_claimfullserver { idList }）
    //    ⚠️ 不再依赖硬编码阈值：旧表只有 60/120/180 万 3 档，导致第 4 档之后永远「暂无可领取」
    //       （实测全服签到 403 万、共 17 档，只能领到前几档就停，且 17 档阈值并不在客户端代码里）。
    //    改为对 1~30 档逐个请求：已领取的跳过，未达标的服务器返回业务错误 → 忽略并继续，
    //    这样无需知道每档门槛也能把达标的档位全部领完（活动档位会长期累加，18-20 及以后
    //    新增档位也能覆盖；未达标档位返回 200020 会提前 break，不会对空档位刷屏）。
    //    注：fullServerClaimMap 的 key = 已领取档位 id、value = 领取时间戳。
    const MAX_FULL_SERVER_TIER = 22;
    const tierName = (id) => CELEBRATE_FULL_SERVER_TIERS[id]?.name || `第${id}档`;
    const claimedTiers = new Set(
      Object.keys(fullClaimMap || {})
        .map(Number)
        .filter((n) => Number.isFinite(n) && n > 0),
    );
    const claimedNow = [];
    for (let tierId = 1; tierId <= MAX_FULL_SERVER_TIER; tierId++) {
      if (shouldStop.value) break;
      if (claimedTiers.has(tierId)) continue;
      try {
        // 单档超时收紧到 3s：未达标档位若服务端不回包，也不会把整轮拖到 10s×17
        const claimRes = await tokenStore.sendMessageWithPromise(
          tokenId,
          "celebrate_claimfullserver",
          { idList: [tierId] },
          3000,
        );
        claimedNow.push(tierId);
        await safeDelay(200);

        // ⑦ 把本次获得的生日卡标记为已读（linkcard_readcard { cardId, readNum }）
        //    抓包（18:08:04）：领取后 role.linkCard["90111"] = { quantity: 1, readNum: 0 }，
        //    随后 linkcard_readcard { cardId: 90111, readNum: 1 }，SyncResp 中 readNum 变为 1
        const linkCards = claimRes?.role?.linkCard || {};
        for (const [cardId, cardInfo] of Object.entries(linkCards)) {
          if (shouldStop.value) break;
          const quantity = Number(cardInfo?.quantity || 0);
          const readNum = Number(cardInfo?.readNum || 0);
          if (quantity <= readNum) continue; // 该卡已读，无需重复标记
          try {
            await tokenStore.sendMessageWithPromise(
              tokenId,
              "linkcard_readcard",
              { cardId: Number(cardId), readNum: quantity },
              6000,
            );
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 生日卡${cardId}已标记为已读`,
              type: "success",
            });
          } catch (cardErr) {
            // 该命令的服务端响应是通用 SyncResp，匹配不到对应响应会超时，按非致命处理
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 生日卡${cardId}标记已读未确认: ${(cardErr.message || "").substring(0, 60)}`,
              type: "info",
            });
          }
          await safeDelay(300);
        }
      } catch (e) {
        const msg = e.message || "";
        // ★ 200020（服务器通用错误，实为「该档位未到时间 / 未达标」）：
        //   档位门槛按 id 递增，当前档未达标 → 后续更高档必然也未达标，
        //   直接停止后续尝试，避免对更高档逐条再发请求（每档 3s 超时 + 200020 刷屏）。
        if (msg.includes("200020") || msg.includes("不到时间") || msg.includes("未达标")) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 生日祝福${tierName(tierId)}未到时间，停止继续尝试后续档位`,
            type: "info",
          });
          break;
        }
        // 已领取 / 不存在 / 超时：跳过并继续下一档，不影响其他档位
        if (
          !msg.includes("1100010") &&
          !msg.includes("已领取") &&
          !msg.includes("4600010") &&
          !msg.includes("-10006") &&
          !msg.includes("暂无可领") &&
          !msg.includes("超时") &&
          !msg.includes("timeout")
        ) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 生日祝福${tierName(tierId)}领取失败: ${msg.substring(0, 60)}`,
            type: "warning",
          });
        }
      }
      await safeDelay(200);
    }

    if (claimedNow.length === 0) {
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `${token.name} 生日祝福达标奖励暂无可领取档位（全服签到 ${fullServerSignCnt}，已领 ${claimedTiers.size} 档）`,
        type: "info",
      });
    } else {
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `${token.name} 生日祝福达标奖励领取成功 (${claimedNow
          .map((id) => tierName(id))
          .join("、")}，共 ${claimedNow.length} 档)`,
        type: "success",
      });
    }
  };

  /**
   * 周年庆换皮活动（勾选执行）：换皮闯关 → 免费礼包/累计奖励 + 生日祝福 → 换皮寻宝
   * 抓包依据（2026-10-16）：towers_start / towers_fight actId=2610163（yymmdd*10+当天序号）
   *   activity_commonbuygoods { goodsId: 26101661 }、common_claimtotalreward { activityId: 2610167, configId: 261016701 }
   *   celebrate_sign {} → celebrate_getcelebrateinfo（读 personalClaimMap 取可领档位）
   *   → celebrate_claimpersonal { idList } → celebrate_share { id } → 分享后再领一次
   *   → celebrate_claimfullserver { idList }（全服达标档位：fullServerSignCnt ≥ 门槛且未领）
   *   → linkcard_readcard { cardId, readNum }（把新获得的生日卡标记已读）
   * @param {Object} [options] - 可选 { label: 日志名称,
   *   selectedItems: 勾选执行的子活动 key 数组（见 ANNIVERSARY_ACTIVITY_ITEMS），不传或为空时执行全部 }
   */
  /**
   * 周年庆换皮活动（可勾选子活动执行）
   *
   * ★ 并发 / 延迟 / 单账号加速三处口径与其他批量任务（如玄武活动）保持一致：
   *   - 并发：options.concurrency > 0 用任务级并发数，否则跟随全局 batchSettings.maxActive
   *   - 延迟：options.delay > 0 时覆盖；否则用延迟设置「重度操作」分组里的周年庆模块，
   *          并在本次执行期间统一覆盖其子阶段（换皮闯关/寻宝/免费礼包/生日祝福）
   *   - 单账号加速：仅 1 个账号且开启「单账号加速」时按倍率缩短
   *
   * @param {Object} options { label, selectedItems, delay, concurrency }
   */
  const anniversaryActivity = async (options = {}) => {
    const { label = "周年庆换皮活动", selectedItems = null, delay = 0, concurrency = 0 } =
      (options && typeof options === "object") ? options : {};

    // 勾选执行：只跑勾选的子活动；未传（老调用方/老定时任务）时默认全部执行，保持既有行为
    const items = (Array.isArray(selectedItems) && selectedItems.length > 0)
      ? selectedItems.filter((k) => ANNIVERSARY_ACTIVITY_ITEMS.some((item) => item.key === k))
      : ANNIVERSARY_ACTIVITY_ITEMS.map((item) => item.key);
    if (items.length === 0) {
      message.warning("请至少勾选一个周年庆活动项");
      return;
    }
    const has = (key) => items.includes(key);
    const itemLabels = items.map((k) => ANNIVERSARY_ACTIVITY_ITEMS.find((item) => item.key === k)?.label || k);
    const needGifts = has("gifts");
    const needCelebrate = has("celebrate");
    const needPerAccount = needGifts || needCelebrate;
    const stageTotal = (has("skinChallenge") ? 1 : 0) + (has("skinTreasure") ? 1 : 0) + (needPerAccount ? 1 : 0);
    let stageNo = 0;

    if (selectedTokens.value.length === 0) return;

    // ★ 延迟 / 并发 / 单账号加速控制（与其他批量任务同一口径）
    const prevDelayOverride = _delayOverride;
    const prevConcurrencyOverride = _concurrencyOverride;
    const prevSingleMode = batchSettings.singleAccountMode;
    // 单账号加速：必须先置位再取延迟，否则 getModuleDelay 读到的还是未加速的值
    if (batchSettings.singleAccountSpeedUp && selectedTokens.value.length === 1) {
      batchSettings.singleAccountMode = true;
    }
    _delayOverride = Number(delay) > 0 ? Number(delay) : _getModuleDelay("anniversary");
    _concurrencyOverride = Number(concurrency) > 0 ? Number(concurrency) : 0;
    // 还原：正常结束与中途停止都要调用，避免污染同一批次里后续任务/定时任务的延迟与并发
    const restoreControl = () => {
      _delayOverride = prevDelayOverride;
      _concurrencyOverride = prevConcurrencyOverride;
      batchSettings.singleAccountMode = prevSingleMode;
    };

    addLog({
      time: new Date().toLocaleTimeString(),
      message: `🎂 === ${label} 开始（勾选：${itemLabels.join("、")}）===`,
      type: "info",
    });
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `📊 ${label}：共 ${selectedTokens.value.length} 个账号，并发数 ${_concurrencyOverride > 0 ? _concurrencyOverride : (batchSettings.maxActive || 5)}，命令间隔 ${_delayOverride}ms`,
      type: "info",
    });

    // 阶段：换皮闯关（沿用现有闯关流程，含 actId 候选探测与动态验证）
    if (has("skinChallenge")) {
      addLog({ time: new Date().toLocaleTimeString(), message: `🎂 [${++stageNo}/${stageTotal}] ${label}：换皮闯关`, type: "info" });
      await skinChallenge({ label: `${label}-闯关` });
      if (shouldStop.value) { restoreControl(); return; }
    }

    // 阶段：免费礼包（福袋 + 累计奖励）与生日祝福，同一连接内按账号完成
    if (needPerAccount) {
      const perAccountLabels = [];
      if (needGifts) perAccountLabels.push("免费礼包");
      if (needCelebrate) perAccountLabels.push("生日祝福");
      addLog({ time: new Date().toLocaleTimeString(), message: `🎂 [${++stageNo}/${stageTotal}] ${label}：${perAccountLabels.join(" + ")}`, type: "info" });

      isRunning.value = true;
      shouldStop.value = false;
      selectedTokens.value.forEach((id) => {
        tokenStatus.value[id] = "waiting";
      });

      await _runStreaming(selectedTokens.value, async (tokenId) => {
        if (shouldStop.value) return;

        tokenStatus.value[tokenId] = "running";
        const token = tokens.value.find((t) => t.id === tokenId);

        try {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `=== ${label} 礼包/祝福: ${token.name} ===`,
            type: "info",
          });

          await ensureConnection(tokenId);

          // 免费礼包/累计奖励需要 activity_get 数据，生日祝福不需要，未勾选礼包时省掉这次请求
          if (needGifts) {
            let activityInfo = {};
            try {
              const activityRes = await callWithRetry(tokenId, "activity_get", {}, { retries: 1 });
              activityInfo = activityRes?.activity || activityRes || {};
            } catch (e) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 获取活动数据失败: ${(e.message || "").substring(0, 80)}`,
                type: "warning",
              });
            }
            await claimAnniversaryGifts(tokenId, token, activityInfo);
          }

          if (needCelebrate) {
            await claimCelebrateBlessing(tokenId, token);
          }

          tokenStatus.value[tokenId] = "completed";
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `=== ${token.name} ${label} 结束 ===`,
            type: "success",
          });
        } catch (error) {
          tokenStatus.value[tokenId] = "failed";
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} ${label} 出错: ${(error.message || "").substring(0, 100)}`,
            type: "error",
          });
        } finally {
          await safeCloseConnection(tokenId, token.name);
        }
      });

      isRunning.value = false;
      currentRunningTokenId.value = null;
    }

    // 阶段：换皮寻宝（放在生日祝福之后执行）：循环 activity_maydaylottery { times: 1 }，
    //        次数 = 背包「乐普」数量，不领取发射次数、不依赖 actId，也不再请求免费礼包相关数据
    if (has("skinTreasure")) {
      addLog({ time: new Date().toLocaleTimeString(), message: `🎂 [${++stageNo}/${stageTotal}] ${label}：换皮寻宝`, type: "info" });
      await skinTreasure({ label: `${label}-寻宝` });
      if (shouldStop.value) { restoreControl(); return; }
    }

    addLog({ time: new Date().toLocaleTimeString(), message: `🎂 ${label} 全部结束`, type: "success" });
    restoreControl();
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

    await _runStreaming(selectedTokens.value, processUseItems);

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
      await _runStreaming(currentRetry, processUseItems);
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

    await _runStreaming(selectedTokens.value, processMergeItems);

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
      await _runStreaming(currentRetry, processMergeItems);
      currentRetry.forEach(id => { if (tokenStatus.value[id] === "failed") failedTokenIds.push(id); });
    }
    
    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("批量一键合成结束");
  };

  // ==================== 暑期战令换皮 ====================
  // actId 规则（抓包 261113 期）：前缀 = 活动开始那个周五的日期 YYMMDD，
  //   后缀 1~5 分别是 1 任务和通行证 / 2 抽奖 / 3 兑换 / 4 商城 / 5 签到；
  //   再往后加数字是商品或任务序号（26111341 商城第 1 件免费商品、
  //   261113101~105 今日任务、261113141~160 累计任务）。
  //   活动通常持续一周（周五 ~ 下周四 24 点），少数持续 3 周且沿用起始周五 actId。
  // 执行模型：没有固定「轮次」，每做一件会产生进展的事（抽奖 / 领任务 / 领进度档位 /
  //   领战令等级）就重新计算状态，直到「今日抽奖 10 次 + 所有可领奖励都领完」或再无进展。
  const SUMMER_WO_LOTTERY_TIERS = [
    5, 10, 15, 20, 25, 30, 35, 40, 45, 50,
    60, 70, 80, 90, 100, 120, 140, 160, 180, 200,
    250, 300, 350, 400, 450, 500, 550, 600, 650, 700,
    750, 800, 850, 900, 950, 1000, 1050, 1100, 1150, 1200,
    1250, 1300, 1350, 1400, 1450, 1500, 1600, 1700, 1800, 1900,
    2000, 2100, 2200, 2300, 2400, 2500, 2600, 2700, 2800, 2900,
    3000, 3100, 3200, 3300, 3400, 3500, 3600,
  ];
  const SUMMER_WO_LEVEL_PREFIX = "128"; // 已领等级 key：1281~12810
  const SUMMER_WO_LEVEL_EXP = 1000;     // 每级需要 1000 战令经验
  const SUMMER_WO_MAX_LEVEL = 10;
  const SUMMER_WO_TODAY_TARGET = 10;    // 今日抽奖任务 103/104/105 = 1/5/10 次
  const SUMMER_WO_MAX_STEPS = 80;       // 纯防死循环上限，不是轮数
  const SUMMER_WO_ACTIVITY_DAYS = 7;    // 签到共 7 天：record 的 key 1~7
  const SUMMER_WO_MAX_PATCH_DAYS = SUMMER_WO_ACTIVITY_DAYS - 1; // 第 7 天活动结束，最多补前 6 天
  const SUMMER_WO_TASK_NAME = "暑期战令换皮";

  // ---- 活动周期缓存：同批只由首个账号探测，其余账号全部复用 ----
  // 同一期活动的 actId 对所有账号完全一致，130 个账号各探测 3 次（本周/上周/上上周）
  // 等于 390 次无效请求。因此首个账号探测成功后写入「本次执行内存 + localStorage」，
  // 其余账号（含并发执行的）直接复用同一 actId；各账号仅再查一次自己的战令状态
  //（todayLottery / 累计抽奖 / 已领任务按账号不同，必须各自查询）。
  const SUMMER_WO_ACT_CACHE_KEY = "summerWarOrder_actCache";
  const SUMMER_WO_ACT_CACHE_TTL = 7 * 24 * 60 * 60 * 1000; // 7 天，覆盖一周活动
  const SUMMER_WO_PROBE_MAX_FAIL = 2; // 连续探测失败几次后其余账号不再逐个探测

  let summerWoActMemory = null;       // 本次执行已确定的活动周期（含 mission，无法序列化）
  let summerWoActProbePromise = null; // 探测去重：并发账号共享同一个 Promise
  let summerWoProbeFailCount = 0;
  // 探测时真的遇到超时/断线的账号：「探测不到活动」有两种原因，必须分开——
  //   ① 该周期确实没有活动（服务端按业务错误回包）→ 确定性结果，本轮就是「跳过」；
  //   ② 命令超时/连接断开导致没拿到包 → 结果不确定，应判失败并进补跑重连。
  const summerWoProbeTimedOutIds = new Set();
  const SUMMER_WO_CONN_ERROR_PATTERNS = [
    "请求超时", "连接超时", "WebSocket连接失败", "握手失败",
    "创建WebSocket客户端失败", "重连失败", "等待连接槽位超时",
    "other login", "账号在其它地方登录",
  ];
  const isSummerWoConnError = (err) => {
    const msg = String((err && err.message) || err || "");
    return !!msg && SUMMER_WO_CONN_ERROR_PATTERNS.some((p) => msg.includes(p));
  };

  // 本周五（可回退 N 周），用于兼容 3 周活动沿用起始周五 actId
  const summerWoCycleFriday = (date, back = 0) => {
    const d = new Date(date);
    const diff = (d.getDay() - 5 + 7) % 7;
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - diff - back * 7);
    return d;
  };
  const summerWoPrefixOf = (d) =>
    `${String(d.getFullYear()).slice(-2)}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  const buildSummerWoActIds = (prefix, friday) => ({
    prefix,
    friday,
    warOrder: Number(prefix + "1"),
    lottery: Number(prefix + "2"),
    exchange: Number(prefix + "3"),
    shop: Number(prefix + "4"),
    sign: Number(prefix + "5"),
    goods1: Number(prefix + "41"),
    mission: (n) => Number(prefix + String(n)),
  });
  // 当前生效的那一期：周五 12 点后是本周期，之前仍是上一期
  const getSummerWoEffectiveFriday = (now) => {
    const thisFriday = summerWoCycleFriday(now, 0);
    const openAt = new Date(thisFriday);
    openAt.setHours(12, 0, 0, 0);
    return now >= openAt ? thisFriday : summerWoCycleFriday(now, 1);
  };
  const readSummerWoActCache = (now) => {
    try {
      const raw = localStorage.getItem(SUMMER_WO_ACT_CACHE_KEY);
      if (!raw) return null;
      const cache = JSON.parse(raw);
      if (!cache || !cache.prefix || !cache.fridayTs) return null;
      if (Date.now() - Number(cache.savedAt || 0) > SUMMER_WO_ACT_CACHE_TTL) return null;
      // 换期校验：缓存前缀必须是「当前生效的那一期」，否则重新探测
      if (cache.prefix !== summerWoPrefixOf(getSummerWoEffectiveFriday(now))) return null;
      return buildSummerWoActIds(cache.prefix, new Date(Number(cache.fridayTs)));
    } catch {
      return null;
    }
  };
  const writeSummerWoActCache = (act) => {
    try {
      localStorage.setItem(SUMMER_WO_ACT_CACHE_KEY, JSON.stringify({
        prefix: act.prefix,
        fridayTs: act.friday.getTime(),
        savedAt: Date.now(),
      }));
    } catch {
      // 配额写满时静默失败：缓存只是加速手段，不影响任务本身
    }
  };
  const summerWoBodyOf = (res) => {
    if (!res || typeof res !== "object") return {};
    const b = res.body;
    if (b && typeof b === "object" && (b.activity || b.role || b.lotteryInfo || b.reward)) return b;
    return res;
  };
  // 用已确定的 actId 查该账号自己的战令信息（todayLottery / 累计抽奖 / 已领任务）
  const fetchSummerWoWarOrderInfo = async (tokenId, act, sleep, delayMs) => {
    try {
      const resp = await tokenStore.sendMessageWithPromise(
        tokenId, "activity_warorderget", { actId: act.warOrder }, 6000,
      );
      await sleep(delayMs);
      return resp;
    } catch {
      await sleep(delayMs);
      return null;
    }
  };
  // 探测活动周期：本周五 → 上周五 → 上上周五
  const probeSummerWoAct = async (tokenId, now, sleep, delayMs) => {
    for (let back = 0; back < 3; back++) {
      if (shouldStop.value) return null;
      const friday = summerWoCycleFriday(now, back);
      const ids = buildSummerWoActIds(summerWoPrefixOf(friday), friday);
      try {
        const resp = await tokenStore.sendMessageWithPromise(
          tokenId, "activity_warorderget", { actId: ids.warOrder }, 6000,
        );
        const info = summerWoBodyOf(resp)?.activity?.warOrderActivityInfo?.[String(ids.warOrder)];
        if (info) return { act: ids, firstWoResp: resp, ownerTokenId: tokenId };
      } catch (err) {
        // 该周期无活动时服务端报错，继续回退上一周；
        // 若是超时/断线，记下账号——最终「探测不到活动」时按连接失败处理，而不是当成「没有活动」跳过
        if (isSummerWoConnError(err)) summerWoProbeTimedOutIds.add(tokenId);
      }
      await sleep(delayMs);
    }
    return null;
  };
  /**
   * 取活动周期：本次内存 → localStorage 缓存 → 首个账号探测（并发共享同一 Promise）
   * @returns {Promise<{act:Object, firstWoResp:Object|null}|null>}
   */
  const resolveSummerWoAct = async (tokenId, log, sleep, delayMs, now) => {
    // 1. 本次执行已确定：直接复用，只查本账号状态
    if (summerWoActMemory) {
      const act = summerWoActMemory;
      log(`复用本批次活动周期 ${act.prefix}（战令 ${act.warOrder}，由首个账号探测）`, "info");
      const resp = await fetchSummerWoWarOrderInfo(tokenId, act, sleep, delayMs);
      return { act, firstWoResp: resp };
    }
    // 2. 跨执行缓存（换期后 readSummerWoActCache 会返回 null）
    const cached = readSummerWoActCache(now);
    if (cached) {
      summerWoActMemory = cached;
      log(`复用缓存的活动周期 ${cached.prefix}（战令 ${cached.warOrder}），无需重复探测`, "info");
      const resp = await fetchSummerWoWarOrderInfo(tokenId, cached, sleep, delayMs);
      return { act: cached, firstWoResp: resp };
    }
    // 3. 连续探测失败后不再逐个账号重试（避免全批账号各探 3 次）
    if (summerWoProbeFailCount >= SUMMER_WO_PROBE_MAX_FAIL) {
      log(`已连续 ${summerWoProbeFailCount} 次探测失败，本账号不再重复探测`, "warning");
      return null;
    }
    // 4. 首个账号探测，其余并发账号共享同一个 Promise
    if (!summerWoActProbePromise) {
      summerWoActProbePromise = (async () => {
        try {
          return await probeSummerWoAct(tokenId, now, sleep, delayMs);
        } finally {
          summerWoActProbePromise = null;
        }
      })();
    }
    let probed = null;
    try {
      probed = await summerWoActProbePromise;
    } catch {
      probed = null;
    }
    if (!probed) {
      summerWoProbeFailCount++;
      return null;
    }
    summerWoProbeFailCount = 0;
    summerWoActMemory = probed.act;
    writeSummerWoActCache(probed.act);
    log(`探测到活动周期 ${probed.act.prefix}（战令 ${probed.act.warOrder}），已写入缓存供其余账号复用`, "success");
    // 探测者直接复用探测响应；其余并发账号需各自查一次自己的状态
    if (probed.ownerTokenId === tokenId) {
      return { act: probed.act, firstWoResp: probed.firstWoResp };
    }
    const resp = await fetchSummerWoWarOrderInfo(tokenId, probed.act, sleep, delayMs);
    return { act: probed.act, firstWoResp: resp };
  };

  /**
   * 批量暑期战令换皮
   * 签到（含补签）→ 商城免费商品 → 领任务 → 累抽档位 → 战令等级 → 补今日抽奖
   */
  const batchSummerWarOrder = async (options = {}) => {
    if (selectedTokens.value.length === 0) return;

    const now = new Date();
    // 与「换皮闯关」开始条件一致：周五中午 12 点前活动尚未开始
    if (now.getDay() === 5 && now.getHours() < 12) {
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `当前为周五上午${now.getHours()}:00，${SUMMER_WO_TASK_NAME}活动尚未开始（周五中午12点开始），跳过执行`,
        type: "warning",
      });
      message.warning(`${SUMMER_WO_TASK_NAME}活动尚未开始，周五中午12点后可执行`);
      return;
    }

    // ★ 单账号加速：必须先置位再取延迟，否则 getModuleDelay 读到的还是未加速的值
    //   （与其他批量任务同一口径，结束时统一还原，避免污染同批次的后续任务/定时任务）
    const prevSingleMode = batchSettings.singleAccountMode;
    const isSingleAccount = selectedTokens.value.length === 1;
    if (batchSettings.singleAccountSpeedUp && isSingleAccount) {
      batchSettings.singleAccountMode = true;
    }

    // ★ 延迟控制：任务级 options.delay > 0 时覆盖；否则跟随「延迟设置」中爬塔/换皮分组
    //   （_getModuleDelay 内部已包含单账号加速倍率与任务级 _delayOverride）
    const delayOverride = Number(options?.delay) > 0 ? Number(options.delay) : 0;
    const CMD_DELAY = delayOverride > 0 ? delayOverride : _getModuleDelay("tower");

    // ★ 并发控制：任务级 options.concurrency > 模块级覆盖（周年庆）> 全局 batchSettings.maxActive
    const concurrencyOverride = Number(options?.concurrency) > 0 ? Number(options.concurrency) : 0;
    const maxConcurrent = concurrencyOverride > 0
      ? concurrencyOverride
      : (_concurrencyOverride > 0 ? _concurrencyOverride : (batchSettings.maxActive || 5));

    isRunning.value = true;
    shouldStop.value = false;
    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    if (batchSettings.singleAccountMode && batchSettings.singleAccountSpeedUp && isSingleAccount) {
      const only = tokens.value.find((t) => t.id === selectedTokens.value[0]);
      const mult = typeof batchSettings.singleAccountMultiplier === "number"
        ? batchSettings.singleAccountMultiplier
        : 0.2;
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `⚡ ${only?.name || "单账号"} 单账号加速模式（延迟×${mult}）`,
        type: "info",
      });
    }
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `📊 ${SUMMER_WO_TASK_NAME}：共 ${selectedTokens.value.length} 个账号，并发数 ${maxConcurrent}，步骤延迟 ${CMD_DELAY}ms${delayOverride > 0 ? "（任务级覆盖）" : "（跟随延迟分组·爬塔/换皮）"}`,
      type: "info",
    });

    // 每次执行重新判定：本次执行内只由首个账号探测一次，其余账号（含并发）复用缓存
    summerWoActMemory = null;
    summerWoActProbePromise = null;
    summerWoProbeFailCount = 0;
    summerWoProbeTimedOutIds.clear();

    const processSummerWarOrder = async (tokenId) => {
      if (shouldStop.value) return;

      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);
      const tokenName = token?.name || tokenId;

      const num = (v) => Number(v) || 0;
      const sleep = async (ms) => safeDelay(ms);
      const log = (text, type = "info") => {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `[${tokenName}] ${text}`,
          type,
        });
      };
      // 响应体可能是 body 本身，也可能被包一层 body
      const bodyOf = (res) => {
        if (!res || typeof res !== "object") return {};
        const b = res.body;
        if (b && typeof b === "object" && (b.activity || b.role || b.lotteryInfo || b.reward)) return b;
        return res;
      };

      try {
        await ensureConnection(tokenId);
        log(`=== 开始${SUMMER_WO_TASK_NAME} ===`, "info");

        // ---------- 0. 活动周期（首个账号探测 → 其余账号复用缓存） ----------
        const resolved = await resolveSummerWoAct(tokenId, log, sleep, CMD_DELAY, now);
        if (!resolved) {
          log(`未探测到进行中的${SUMMER_WO_TASK_NAME}活动（本周/上周/上上周均无效），跳过`, "warning");
          // ✅ 与其他任务口径一致（无体力 / 活动未开启 / 已结束都判「跳过」）：
          //    此处原先置 failed，叠加顶层「未 completed + 最近一次命令超时」的兜底，
          //    账号会被记成「因连接问题未完成」并进入补跑队列——可活动本身并不存在，
          //    补跑只会再探测 3 次、再关一次连接，循环误报。
          //    仅当探测过程真的超时/断线（结果不确定）才保留 failed，让补跑重连后再探。
          if (summerWoProbeTimedOutIds.has(tokenId)) {
            tokenStatus.value[tokenId] = "failed";
            log(`探测${SUMMER_WO_TASK_NAME}活动时连接异常，本轮判失败（稍后补跑重连再探测）`, "warning");
          } else {
            tokenStatus.value[tokenId] = "completed";
            // 无活动时服务端不回包，探测请求可能已把「最近一次命令超时」写进 tokenStore；
            // 这里消费掉，否则顶层兜底仍会把「跳过」误判成连接问题
            if (typeof tokenStore.clearLastTimeoutError === "function") {
              try { tokenStore.clearLastTimeoutError(tokenId); } catch (e) { /* 消费失败不影响跳过结果 */ }
            }
          }
          return;
        }
        const act = resolved.act;
        const firstWoResp = resolved.firstWoResp;
        if (!firstWoResp) {
          log("未能读取本账号战令状态（activity_warorderget 无响应），将以 activity_get 结果继续", "warning");
        }
        log(`命中活动周期 ${act.prefix}（战令 ${act.warOrder} / 商城 ${act.shop} / 签到 ${act.sign}）`, "success");
        if (act.prefix !== summerWoPrefixOf(summerWoCycleFriday(now, 0))) {
          log(`本周无新一期活动，沿用 ${act.prefix} 期（3 周活动）`, "info");
        }

        const todayStart = new Date(now);
        todayStart.setHours(0, 0, 0, 0);
        // 签到按「活动第几天」记录：commonActivityInfo[签到ID].record 的 key 1~7 = 第 1~7 天。
        // 每日签到 patchDay 固定 0（服务端按当前天数入账）；补签 patchDay = 漏签那一天的序号。
        const dayIndex = Math.max(
          1,
          Math.min(
            SUMMER_WO_ACTIVITY_DAYS,
            Math.round((todayStart.getTime() - act.friday.getTime()) / 86400000) + 1,
          ),
        );

        const state = {
          info: null,                  // activity_warorderget 的 warOrderActivityInfo[actId]
          warOrderItemId: null,        // 战令经验 ID（本次抓包 5294）
          lotteryItemId: null,         // 抽奖道具 ID = 战令经验 ID + 1（5295）
          warOrderQty: 0,              // 战令经验总量
          lotteryQty: 0,               // 抽奖道具当前存量
          lotteryNum: 0,               // 累计寻宝抽奖次数
          todayLottery: 0,             // 今日寻宝抽奖次数
          claimedTiers: {},            // 已领寻宝进度档位
          tierBase: null,              // 档位基址（本次 68~134，旧活动 1~67）
          tierDirty: true,             // 累计次数变化后才需要重新查档位
          signRecord: {},              // commonActivityInfo[签到ID].record，key 1~7 按天
          signedDone: false,           // 今天（第 dayIndex 天）是否已签
          shopDone: false,
          arenaDone: false,
          blockedTasks: new Set(),     // 本轮领奖被服务端拒绝的任务，避免反复发包
          claimedTasks: 0,
          claimedLevels: 0,
          claimedTiersCnt: 0,
          lotteryTimes: 0,
        };

        // ---------- 命令封装 ----------
        const call = async (cmd, params, desc, timeout = 8000) => {
          const res = await tokenStore.sendMessageWithPromise(tokenId, cmd, params, timeout);
          // 批量调用可能返回 {error} 而不抛异常，统一转成异常便于上层容错
          if (res && (res.error || (typeof res.code === "number" && res.code !== 0))) {
            throw new Error(`${desc} 失败: ${res.error?.message || res.error || res.code}`);
          }
          await sleep(CMD_DELAY);
          return res;
        };
        const safeCall = async (cmd, params, desc, timeout) => {
          try {
            return await call(cmd, params, desc, timeout);
          } catch (callErr) {
            log(`${desc}: ${callErr.message}`, "warning");
            return null;
          }
        };

        // 从任意响应里观察任务状态 / 进度 / 关键道具 ID 与数量
        const observe = (res, kind, deriveIds = false) => {
          const b = bodyOf(res);
          const rewards = Array.isArray(b.reward) ? b.reward : [];
          const items = b.role?.items || {};

          // 关键 ID 只在确定会发放战令经验/抽奖道具的领奖响应里推导；
          // 抽奖结果响应含 5297 等碎片，不能拿它判定 ID
          if (deriveIds && (!state.warOrderItemId || !state.lotteryItemId)) {
            const cand = rewards.find((r) => {
              const iid = num(r.itemId);
              const val = num(r.value);
              if (!(iid >= 5000 && iid < 6000 && val > 0)) return false;
              return kind === "warorder" ? val >= 100 : val < 100;
            });
            if (cand) {
              const iid = num(cand.itemId);
              if (kind === "warorder") {
                state.warOrderItemId = iid;
                state.lotteryItemId = iid + 1;
              } else {
                state.lotteryItemId = iid;
                state.warOrderItemId = iid - 1;
              }
              log(`识别到战令经验ID=${state.warOrderItemId}、抽奖道具ID=${state.lotteryItemId}`, "success");
            }
          }

          // 数量以 role.items 的绝对总量为准
          const woItem = state.warOrderItemId ? items[state.warOrderItemId] : null;
          const ltItem = state.lotteryItemId ? items[state.lotteryItemId] : null;
          if (woItem != null) state.warOrderQty = num(woItem.quantity ?? woItem);
          if (ltItem != null) state.lotteryQty = num(ltItem.quantity ?? ltItem);

          // 领奖响应会带回完整的 complete / taskClaimed / rewardClaimed（权威状态）
          const wo = b.activity?.warOrderActivityInfo?.[String(act.warOrder)];
          if (wo) {
            state.info = wo;
            const c = wo.complete || {};
            const todayVal = c[String(act.mission(103))];
            const cumVal = c[String(act.mission(142))];
            if (todayVal != null) state.todayLottery = Math.max(state.todayLottery, num(todayVal));
            if (cumVal != null) state.lotteryNum = Math.max(state.lotteryNum, num(cumVal));
          }
          const li = b.lotteryInfo;
          if (li) {
            if (li.lotteryNum != null) state.lotteryNum = Math.max(state.lotteryNum, num(li.lotteryNum));
            if (li.cumulativeClaimedMap && typeof li.cumulativeClaimedMap === "object") {
              state.claimedTiers = { ...state.claimedTiers, ...li.cumulativeClaimedMap };
              const keys = Object.keys(li.cumulativeClaimedMap).map(num).filter((x) => x > 0);
              if (keys.length && state.tierBase == null) {
                state.tierBase = Math.min(...keys) >= 68 ? 68 : 1;
              }
            }
          }
          const common = b.activity?.commonActivityInfo;
          if (common) {
            const signRec = common[String(act.sign)]?.record;
            const shopRec = common[String(act.shop)]?.record;
            if (signRec) {
              // record 的 key 就是活动第几天（1=第一天 ... 7=第七天），
              // 合并而不是覆盖，避免抽奖/签到推送只带部分天时丢记录
              state.signRecord = { ...state.signRecord, ...signRec };
              state.signedDone = !!state.signRecord[String(dayIndex)];
            }
            if (shopRec && shopRec[String(act.goods1)]) state.shopDone = true;
          }
        };

        // 运行记录回写任务完成度（不是通过发包回看，是通过运行记录回看）。
        // complete[103/104/105] 共享「今日抽奖次数」，complete[142~160] 共享「累计抽奖次数」。
        const applyLocalProgress = () => {
          if (!state.info) return;
          state.info.complete = state.info.complete || {};
          const c = state.info.complete;
          for (const n of [103, 104, 105]) c[String(act.mission(n))] = state.todayLottery;
          for (let n = 142; n <= 160; n++) c[String(act.mission(n))] = state.lotteryNum;
          if (state.arenaDone) {
            const k = String(act.mission(102));
            c[k] = Math.max(num(c[k]), 1);
          }
        };

        // 任务 ID -> 达成所需次数
        const missionNeed = (id) => {
          const tail = String(id).slice(act.prefix.length);
          if (["101", "102", "103", "141"].includes(tail)) return 1;
          if (tail === "104") return 5;
          if (tail === "105") return 10;
          if (/^1(4[2-9]|5[0-9]|60)$/.test(tail)) return (num(tail) - 141) * 10; // 142→10 ... 160→190
          return null;
        };
        const claimableMissions = () => {
          applyLocalProgress();
          const complete = state.info?.complete || {};
          const claimed = state.info?.taskClaimed || {};
          const out = [];
          for (const [key, val] of Object.entries(complete)) {
            if (!String(key).startsWith(act.prefix)) continue;
            if (state.blockedTasks.has(num(key))) continue;
            if (claimed[key] === true || claimed[key] === 1) continue;
            const need = missionNeed(key);
            if (need != null && num(val) >= need) out.push(num(key));
          }
          return out.sort((a, b) => a - b);
        };

        // 一次只领一个，按 missionId 升序（103→104→105 是链式任务），
        // 每次领完 observe 更新权威状态后重新计算，避免快照列表漏领
        const claimTasks = async () => {
          let n = 0;
          for (let guard = 0; guard < 30; guard++) {
            if (shouldStop.value) break;
            const list = claimableMissions();
            if (!list.length) break;
            const missionId = list[0];
            const res = await safeCall(
              "activity_warordertaskclaim",
              { actId: act.warOrder, missionId },
              `领取任务 ${missionId}`,
            );
            if (!res) {
              state.blockedTasks.add(missionId);
              continue;
            }
            observe(res, "warorder", true);
            state.info.taskClaimed = state.info.taskClaimed || {};
            state.info.taskClaimed[String(missionId)] = true;
            state.claimedTasks++;
            n++;
            log(`领取任务 ${missionId} 成功（战令经验 ${state.warOrderQty}）`, "info");
          }
          return n;
        };

        const claimLevels = async () => {
          let n = 0;
          for (let guard = 0; guard < SUMMER_WO_MAX_LEVEL; guard++) {
            if (shouldStop.value) break;
            const claimedMap = state.info?.rewardClaimed || {};
            const claimed = Object.keys(claimedMap).filter((k) => String(k).startsWith(SUMMER_WO_LEVEL_PREFIX)).length;
            if (claimed >= SUMMER_WO_MAX_LEVEL) break;
            // 战令经验总量 >= (已领等级 + 1) * 1000 才可领下一级
            if (state.warOrderQty < (claimed + 1) * SUMMER_WO_LEVEL_EXP) break;
            const res = await safeCall(
              "activity_warorderrewardclaim",
              { actId: act.warOrder },
              `领取战令经验等级 ${claimed + 1}`,
            );
            if (!res) break;
            observe(res, "lottery", true);
            // 响应未带等级更新时用运行记录兜底，避免重复领取同一级
            // （战令经验数量也可能来自 role_getroleinfo，此时 state.info 尚未建立）
            if (!state.info) state.info = {};
            state.info.rewardClaimed = state.info.rewardClaimed || {};
            state.info.rewardClaimed[SUMMER_WO_LEVEL_PREFIX + String(claimed + 1)] = 1;
            state.claimedLevels++;
            n++;
            log(`领取战令经验等级 ${claimed + 1}（可能产出抽奖道具）`, "info");
          }
          return n;
        };

        const claimTiers = async () => {
          if (!state.tierDirty) return 0;
          if (state.tierBase == null) {
            const infoRes = await safeCall("activity_getlotteryinfo", {}, "查询寻宝进度");
            if (infoRes) observe(infoRes, "lottery");
          }
          // 档位 id 本次延续上一期为 68~134，旧活动为 1~67，两套都兼容
          const bases = state.tierBase == null ? [68, 1] : [state.tierBase];
          let n = 0;
          for (let i = 0; i < SUMMER_WO_LOTTERY_TIERS.length; i++) {
            if (shouldStop.value) break;
            if (state.lotteryNum < SUMMER_WO_LOTTERY_TIERS[i]) break;
            let got = false;
            for (const base of bases) {
              const id = base + i;
              if (state.claimedTiers[String(id)]) {
                state.tierBase = base;
                got = true;
                break;
              }
              const res = await safeCall("activity_claimlotterycumulative", { id }, `领取寻宝进度奖励 ${id}`);
              if (!res) continue;
              state.tierBase = base;
              state.claimedTiers[String(id)] = true;
              observe(res, "lottery", true);
              state.claimedTiersCnt++;
              n++;
              got = true;
              log(`领取寻宝进度奖励 ${id}（抽奖道具 ${state.lotteryQty}）`, "info");
              break;
            }
            if (!got) break; // 当前档位领不到，后续档位也不会开放
          }
          state.tierDirty = false;
          return n;
        };

        const doArenaOnce = async () => {
          const hour = new Date().getHours();
          if (hour < 6 || hour > 22) {
            log("竞技场不在 6:00-22:00 开放，跳过今日竞技场任务", "warning");
            return false;
          }
          await safeCall("arena_startarea", {}, "开始竞技场");
          const targets = await safeCall("arena_getareatarget", {}, "获取竞技场目标");
          const target = pickArenaTargetId(targets, {});
          const targetId = target?.targetId;
          if (!targetId) {
            log("未找到竞技场对手，跳过今日竞技场任务", "warning");
            return false;
          }
          const res = await safeCall("fight_startareaarena", { targetId }, "执行1次竞技场战斗", 10000);
          return !!res;
        };

        const doLottery = async (times) => {
          // 今日抽奖硬上限：任何兜底路径都不允许把 10/10 抽成 11/10
          if (state.todayLottery + times > SUMMER_WO_TODAY_TARGET) {
            log(`今日抽奖已达 ${state.todayLottery}/${SUMMER_WO_TODAY_TARGET}，不再额外抽奖`, "warning");
            return false;
          }
          if (state.lotteryItemId && state.lotteryQty < times) {
            log(`抽奖道具不足（现有 ${state.lotteryQty}，需要 ${times}）`, "warning");
            return false;
          }
          const before = state.lotteryNum;
          const res = await safeCall("activity_lottery", { times }, `寻宝抽奖 ${times} 次`, 10000);
          if (!res) return false;
          observe(res, "lottery");
          if (state.lotteryNum <= before) state.lotteryNum = before + times;
          state.todayLottery += times;
          state.lotteryTimes += times;
          if (state.lotteryItemId) state.lotteryQty = Math.max(0, state.lotteryQty - times);
          state.tierDirty = true;
          state.blockedTasks.clear();
          applyLocalProgress();
          log(
            `寻宝抽奖 ${times} 次：今日 ${state.todayLottery}/${SUMMER_WO_TODAY_TARGET}、`
            + `累计 ${state.lotteryNum}、道具余 ${state.lotteryQty}`,
            "info",
          );
          return true;
        };

        // 今日未满 10 次时按「是否拿到抽奖道具 ID」分两种决策：
        // 1) 已拿到 ID：今日 0 次→补到 1 次、0<N<5→补到 5 次、5<=N<10→补到 10 次，
        //    统计需要的道具数（1 / 5-N / 10-N），够才按命令间隔逐次 times:1 抽相应次数；
        // 2) 还没拿到 ID：只有今日完成度 0 时试抽 1 次，随后领 103 任务奖励反查 ID；
        //    初始完成度 0<N<10 且无 ID 时一律跳过，避免盲抽浪费。
        const lotteryStep = async () => {
          const n = state.todayLottery;
          if (n >= SUMMER_WO_TODAY_TARGET) return false;

          if (!state.lotteryItemId) {
            if (n !== 0) {
              log(`今日抽奖 ${n}/${SUMMER_WO_TODAY_TARGET} 且尚未识别抽奖道具 ID，跳过抽奖避免浪费`, "warning");
              return false;
            }
            const ok = await doLottery(1);
            if (ok) await claimTasks();
            return ok;
          }

          const qty = state.lotteryQty;
          if (qty <= 0) return false;
          const nextTier = n === 0 ? 1 : (n < 5 ? 5 : SUMMER_WO_TODAY_TARGET);
          const times = Math.min(nextTier - n, qty, SUMMER_WO_TODAY_TARGET - n);
          if (times <= 0) return false;
          let done = 0;
          for (let i = 0; i < times; i++) {
            if (shouldStop.value) break;
            if (!(await doLottery(1))) break;
            done++;
          }
          return done > 0;
        };

        // ---------- 1. 权威任务信息 ----------
        if (firstWoResp) {
          observe(firstWoResp, "warorder");
          const c = state.info?.complete || {};
          state.todayLottery = num(c[String(act.mission(103))]);
          state.arenaDone = num(c[String(act.mission(102))]) > 0;
          log(`任务状态：今日抽奖 ${state.todayLottery}/${SUMMER_WO_TODAY_TARGET}、累计抽奖 ${state.lotteryNum}`, "info");
        }

        // ---------- 2. 签到 / 商城免费商品 ----------
        // 抽奖后游戏会推一个只含 warOrderActivityInfo 的 Activity_GetResp，
        // 若它被 activity_get 的 Promise 抢先匹配，就再查一次直到拿到含 commonActivityInfo 的完整响应
        let hasCommonInfo = false;
        for (let retry = 0; retry < 3; retry++) {
          const res = await safeCall("activity_get", {}, "获取活动完成状态");
          if (res) observe(res, "lottery");
          if (res && bodyOf(res)?.activity?.commonActivityInfo) {
            hasCommonInfo = true;
            break;
          }
        }
        // 每日签到：patchDay 固定 0（服务端按当前天数写入 record）
        if (!state.signedDone) {
          const signRes = await safeCall(
            "activity_claimsignreward",
            { activityId: act.sign, patchDay: 0 },
            `第 ${dayIndex} 天签到`,
          );
          if (signRes) {
            observe(signRes, "lottery", true);
            if (bodyOf(signRes)?.activity?.commonActivityInfo) hasCommonInfo = true;
            state.signRecord[String(dayIndex)] = Math.floor(Date.now() / 1000);
            state.signedDone = true;
            log(`第 ${dayIndex} 天签到完成（抽奖道具 ${state.lotteryQty}）`, "success");
          }
        } else {
          log(`第 ${dayIndex} 天已签到，跳过`, "info");
        }

        // 补签：次数不写死，直接按 record 里缺失的天算出来。
        // patchDay = 漏签那一天的序号，只补今天之前（1 ~ dayIndex-1）且不超过最大补签天数。
        const missingDays = [];
        if (hasCommonInfo) {
          for (let day = 1; day < dayIndex && day <= SUMMER_WO_MAX_PATCH_DAYS; day++) {
            if (!state.signRecord[String(day)]) missingDays.push(day);
          }
        } else {
          log("未取到完整签到记录（commonActivityInfo），跳过补签判定", "warning");
        }
        if (missingDays.length) {
          log(`检测到漏签 ${missingDays.length} 天（第 ${missingDays.join("、")} 天），开始补签`, "info");
        }
        let patchedDays = 0;
        for (const day of missingDays) {
          if (shouldStop.value) break;
          const patchRes = await safeCall(
            "activity_claimsignreward",
            { activityId: act.sign, patchDay: day },
            `补签第 ${day} 天`,
          );
          if (!patchRes) continue; // 某天补签失败不影响其余缺失天
          observe(patchRes, "lottery", true);
          state.signRecord[String(day)] = Math.floor(Date.now() / 1000);
          patchedDays++;
          log(`补签第 ${day} 天完成（抽奖道具 ${state.lotteryQty}）`, "success");
        }
        if (missingDays.length) {
          log(`补签完成 ${patchedDays}/${missingDays.length} 天`, "info");
        }

        if (!state.shopDone) {
          const buyRes = await safeCall(
            "activity_commonbuygoods",
            { goodsId: act.goods1 },
            "领取商城免费商品",
            6000,
          );
          if (buyRes) {
            observe(buyRes, "lottery", true);
            state.shopDone = true;
            log("商城免费商品已领取", "success");
          }
        } else {
          log("商城第 1 件免费商品已领取，跳过", "info");
        }

        // ---------- 3. 首轮领奖（登录 101 等），拿到关键道具 ID ----------
        await claimTasks();

        // ---------- 3.5 今日抽奖已达标 ----------
        if (state.todayLottery >= SUMMER_WO_TODAY_TARGET) {
          log(
            `今日抽奖已达 ${state.todayLottery}/${SUMMER_WO_TODAY_TARGET}，`
            + `本次不再执行任何抽奖；未领奖励继续按正常领奖程序处理`,
            "info",
          );
        }

        // ---------- 4. 关键 ID 兜底 ----------
        if (!state.warOrderItemId || !state.lotteryItemId) {
          const extra = await claimTiers();
          if (extra === 0) {
            log("暂无未领的寻宝进度奖励，关键 ID 将在后续领奖/补抽奖时继续识别", "info");
          }
        }

        // ---------- 5. 角色信息补齐道具存量 ----------
        if (state.lotteryItemId || state.warOrderItemId) {
          const roleRes = await safeCall("role_getroleinfo", {}, "获取角色道具存量", 10000);
          if (roleRes) observe(roleRes, "lottery");
        }

        // ---------- 6. 事件驱动主循环 ----------
        // 每做一件有进展的事就重新计算：补竞技场 → 按序领任务 → 领进度档位 →
        // 领战令等级 → 补今日抽奖。没有固定轮次，直到再无任何进展。
        for (let step = 0; step < SUMMER_WO_MAX_STEPS; step++) {
          if (shouldStop.value) break;
          let progress = 0;

          const c102 = num((state.info?.complete || {})[String(act.mission(102))]);
          const claimed102 = state.info?.taskClaimed?.[String(act.mission(102))];
          if (c102 === 0 && !claimed102 && !state.arenaDone) {
            if (await doArenaOnce()) {
              state.arenaDone = true;
              applyLocalProgress();
              progress++;
              log("已补 1 次竞技场战斗，用于满足任务 102", "info");
            }
          }

          progress += await claimTasks();
          progress += await claimTiers();
          progress += await claimLevels();

          if (state.todayLottery < SUMMER_WO_TODAY_TARGET && (await lotteryStep())) {
            progress++;
          }

          if (progress === 0) {
            // 退出前用一次权威查询兜底，防止运行记录与服务端有偏差而漏领
            const recheck = await safeCall("activity_warorderget", { actId: act.warOrder }, "复核战令任务状态");
            if (recheck) observe(recheck, "warorder");
            const again = await claimTasks();
            if (again === 0) break;
            progress += again;
          }
        }

        log(
          `=== ${SUMMER_WO_TASK_NAME}结束：今日抽奖 ${state.todayLottery}/${SUMMER_WO_TODAY_TARGET}、`
          + `累计抽奖 ${state.lotteryNum}、领任务 ${state.claimedTasks}、领等级 ${state.claimedLevels}、`
          + `领进度奖励 ${state.claimedTiersCnt} ===`,
          "success",
        );
        tokenStatus.value[tokenId] = "completed";
      } catch (error) {
        tokenStatus.value[tokenId] = "failed";
        log(`${SUMMER_WO_TASK_NAME}失败: ${error.message}`, "error");
      } finally {
        await safeCloseConnection(tokenId, tokenName);
      }
    };

    const runBody = async () => {
      // 并发由 runStreaming 的 maxConcurrent 控制（任务级 > 模块级 > 全局设置）
      await runStreaming(selectedTokens.value, processSummerWarOrder, maxConcurrent);

      // 批量重试失败账号（与其他任务口径一致）
      const retryCount_max = batchSettings.defaultRetryCount || 2;
      const retryWaitMs = batchSettings.retryDelay || 60000;
      let failedTokenIds = selectedTokens.value.filter(id => tokenStatus.value[id] === "failed");

      for (let retryRound = 0; retryRound < retryCount_max && failedTokenIds.length > 0; retryRound++) {
        if (shouldStop.value) break;
        addLog({ time: new Date().toLocaleTimeString(), message: `等待${retryWaitMs/1000}秒后重试 ${failedTokenIds.length} 个失败账号（第${retryRound+1}/${retryCount_max}轮）`, type: "info" });
        await safeDelay(retryWaitMs);
        const currentRetry = [...failedTokenIds];
        failedTokenIds = [];
        await runStreaming(currentRetry, processSummerWarOrder, maxConcurrent);
        currentRetry.forEach(id => { if (tokenStatus.value[id] === "failed") failedTokenIds.push(id); });
      }
    };

    try {
      await runBody();
    } finally {
      // 还原单账号加速标志与运行状态，避免污染同批次的后续任务/定时任务
      batchSettings.singleAccountMode = prevSingleMode;
      isRunning.value = false;
      currentRunningTokenId.value = null;
    }

    message.success(`${SUMMER_WO_TASK_NAME}结束`);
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
    // 周年庆换皮活动（勾选执行）：换皮闯关 → 寻宝 → 免费礼包/累计奖励 → 生日祝福
    anniversaryActivity,
    // 暑期战令换皮（战令类活动：签到/任务/累抽/通行证等级）
    batchSummerWarOrder,
    batchUseItems,
    batchMergeItems,
  };
}