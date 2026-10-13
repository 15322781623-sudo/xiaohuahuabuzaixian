/**
 * 俱乐部类任务
 * 包含: 俱乐部签到、俱乐部捐献、赛车研究、车队任务等俱乐部相关功能
 */
import { CarresearchItem } from "./constants.js";
import { XyzwLegionWarWebSocketClient } from "@/utils/xyzwLegionWarWebSocket.js";
import { LINEUP_RULES } from "@/utils/HeroList.js";
import { getModuleDelayCompat } from "@/utils/batch/delayManager";
import {
  isCampChallengeClaimedSkip,
  markCampChallengeNotMet,
  clearCampChallengeNotMet,
} from "@/utils/batch/campClaimState";
import { resolveMemberToday } from "@/utils/campDailySnapshot";

// ===== 营地挑战常量 =====
// 统帅节点（基础分8）：3、13、23
const CAMP_COMMANDER_NODES = [3, 13, 23];
// 骁将节点（基础分5）：2、4、8、12、14、18、22、24、28
const CAMP_GENERAL_NODES = [2, 4, 8, 12, 14, 18, 22, 24, 28];
// 每个区域(上/中/下)10个节点，节点1-10=上区, 11-20=中区, 21-30=下区
const campNodeRegion = (node) => Math.floor((node - 1) / 10); // 0=上 1=中 2=下
// 上/中/下区显示名（区域索引 0=上 1=中 2=下）
const CAMP_REGION_LABEL = ["上", "中", "下"];
// 「优先清空区域」配置值 → 区域索引；auto=自动（剩余最少）
const CAMP_REGION_FIRST_INDEX = { auto: -1, top: 0, middle: 1, bottom: 2 };
const campNodeRole = (node) =>
  CAMP_COMMANDER_NODES.includes(node)
    ? "commander"
    : CAMP_GENERAL_NODES.includes(node)
      ? "general"
      : "vanguard";
const campRoleLabel = (role) =>
  role === "commander" ? "统帅" : role === "general" ? "骁将" : "先锋";
const campBaseScore = (node) =>
  CAMP_COMMANDER_NODES.includes(node) ? 8 : CAMP_GENERAL_NODES.includes(node) ? 5 : 1;
// 难度：胜场(challengeCnt-failCnt) 0~2普通(+0) 3困难(+1) 4炼狱(+2) 5已击倒
const campDiffBonus = (wins) => (wins === 4 ? 2 : wins === 3 ? 1 : 0);
const campDiffLabel = (wins) =>
  wins >= 5 ? "已击倒" : wins === 4 ? "炼狱" : wins === 3 ? "困难" : "普通";
// 空投挑战（club_attackmonster，挑战虚拟对手）每日上限 3 次：
// 空投不占用每日真人挑战次数（attackCnt 10/15 次），仅成功后计入成功击败次数（aSuccessCnt）
const CAMP_AIRDROP_MAX = 3;

export const CAMP_SETTINGS_KEY = "camp-challenge-settings";
export const DEFAULT_CAMP_CHALLENGE_SETTINGS = {
  strategy: "clearArea", // clearArea清空区域优先 | rewardFirst挑战奖励优先 | airdropOnly仅空投
  targetFilter: "none", // none无限制 | commanderGeneral仅统帅骁将 | hardHell仅困难炼狱 | both两者
  excludeLineups: [], // 排除阵容（LINEUP_RULES 的 name）
  cowardEnabled: true, // 畏首畏尾总开关：关闭后不因对手过强而退缩
  powerRatio: 1.0, // 对手战力是自己 N 倍时退缩（0.8~5.0）
  quenchRatio: 1.0, // 对手总红淬炼是自己 N 倍时退缩（0.8~5.0）
  formation: "peach", // peach盐场蟠桃预设（账号"盐场蟠桃"配置的预设槽，0=跟随当前不切换）| arena竞技场阵容 | current不切换
  behavior: "airdrop", // airdrop真人无把握时收手、收尾空投补足 | pause收手且不空投 | useAll次数全部用于真人（收尾同样空投补足）
  maxConsecutiveFail: 2, // 同一对手连续失败上限 1~10（默认2：失败2次就换打其他成员）
  regionFirst: "auto", // 清空区域优先时优先清空的区域: auto自动(剩余最少) | top上区 | middle中区 | bottom下区
};
// 对手阵容缓存：同俱乐部共享（按对手俱乐部id/自身俱乐部id+角色id+日期），有效期1天
export const CAMP_TARGET_CACHE_KEY = "camp-target-team-cache";
const CAMP_TARGET_CACHE_TTL = 24 * 60 * 60 * 1000; // 1天
const clampNum = (v, min, max, dft) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return dft;
  return Math.min(max, Math.max(min, n));
};
// 统一标准化：合并默认值 + 兼容旧默认组合 + 数值钳制 + 数组字段兜底
const normalizeCampSettings = (s) => {
  const out = { ...DEFAULT_CAMP_CHALLENGE_SETTINGS, ...(s || {}) };
  // 兼容旧版默认值：曾保存过旧默认（竞技场阵容+屡战屡败3，即未自定义的旧默认组合）时升级为新默认（盐场蟠桃预设+失败2次换人）
  if (out.formation === "arena" && out.maxConsecutiveFail === 3) {
    out.formation = "peach";
    out.maxConsecutiveFail = 2;
  }
  out.cowardEnabled = out.cowardEnabled !== false;
  out.powerRatio = clampNum(out.powerRatio, 0.8, 5.0, 1.0);
  out.quenchRatio = clampNum(out.quenchRatio, 0.8, 5.0, 1.0);
  out.maxConsecutiveFail = Math.round(clampNum(out.maxConsecutiveFail, 1, 10, 2));
  if (!(out.regionFirst in CAMP_REGION_FIRST_INDEX)) out.regionFirst = "auto";
  if (!Array.isArray(out.excludeLineups)) out.excludeLineups = [];
  return out;
};
// 营地挑战预设支持"每账号一份"：camp-challenge-settings:{tokenId} 为账号独立预设。
// 账号未单独保存过时不再沿用可能已过时的全局旧版保存值，直接按应用默认执行（出战阵容默认=盐场蟠桃预设）。
// 不带 tokenId 读取全局 camp-challenge-settings，仅供旧调用方作为基线（兼容历史数据）。
const campAccountKey = (tokenId) =>
  tokenId ? `${CAMP_SETTINGS_KEY}:${tokenId}` : CAMP_SETTINGS_KEY;
// 账号是否已保存过独立营地挑战预设
const hasSavedCampSettings = (tokenId) => {
  if (!tokenId) return false;
  try {
    return !!localStorage.getItem(campAccountKey(tokenId));
  } catch (e) {
    return false;
  }
};
// 读取指定作用域下已保存的设置（无记录/解析失败时返回应用默认）
const loadCampSettings = (tokenId) => {
  try {
    const raw = localStorage.getItem(campAccountKey(tokenId));
    if (!raw) return normalizeCampSettings({});
    return normalizeCampSettings(JSON.parse(raw));
  } catch (e) {
    return normalizeCampSettings({});
  }
};
export const loadCampChallengeSettings = (tokenId) => {
  // 账号粒度（tokenId）：独立预设优先；未单独保存的新账号直接返回应用默认（出战阵容=盐场蟠桃预设）
  if (tokenId) {
    return hasSavedCampSettings(tokenId) ? loadCampSettings(tokenId) : normalizeCampSettings({});
  }
  // 全局粒度：读取全局保存值作为默认基线，兼容历史数据
  return loadCampSettings();
};
export const saveCampChallengeSettings = (settings, tokenId) => {
  const merged = normalizeCampSettings({
    ...loadCampChallengeSettings(tokenId),
    ...(settings || {}),
  });
  try {
    localStorage.setItem(campAccountKey(tokenId), JSON.stringify(merged));
  } catch (e) {
    // 存储失败（如空间不足）时忽略，仍返回内存中的标准化结果
  }
  return merged;
};
const loadTargetCache = () => {
  try {
    const raw = localStorage.getItem(CAMP_TARGET_CACHE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
};
const saveTargetCache = (obj) => {
  try {
    localStorage.setItem(CAMP_TARGET_CACHE_KEY, JSON.stringify(obj));
  } catch (e) {
    // 存储空间不足时忽略缓存
  }
};

const fmtPower = (n) => {
  n = Number(n) || 0;
  if (n >= 1e8) return (n / 1e8).toFixed(2) + "亿";
  if (n >= 1e4) return (n / 1e4).toFixed(1) + "万";
  return String(n);
};

function connectWarWS(tokenStr, sid, battlefieldId, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const url =
      `wss://xxz-xyzw-new.hortorgames.com/agent?p=${encodeURIComponent(tokenStr)}` +
      `&e=x&sid2=${sid}&lang=chinese&sid2=${sid}`;
    const client = new XyzwLegionWarWebSocketClient({
      url,
      utils: null,
      hint: battlefieldId,
      heartbeatMs: 5000,
    });
    const timer = setTimeout(() => {
      try { client.disconnect(); } catch (_) {}
      reject(new Error(`战场WS连接超时(${timeoutMs}ms)`));
    }, timeoutMs);
    client.onConnect = () => {
      clearTimeout(timer);
      resolve(client);
    };
    client.onError = (err) => {
      clearTimeout(timer);
      try { client.disconnect(); } catch (_) {}
      reject(err || new Error("战场WS连接错误"));
    };
    client.onDisconnect = () => {
      clearTimeout(timer);
      reject(new Error("战场WS连接断开"));
    };
    client.init();
  });
}

export function createTasksClub(deps) {
  const {
    selectedTokens,
    tokens,
    tokenStatus,
    isRunning,
    shouldStop,
    isConnectionManaged = { value: false },
    ensureConnection,
    releaseConnectionSlot,
    connectionQueue,
    batchSettings,
    tokenStore,
    addLog,
    message,
    currentRunningTokenId,
    normalizeCars,
    gradeLabel,
    shouldSendCar,
    canClaim,
    delayConfig,
    currentSettings,
    loadSettings,
    getModuleDelay,
    safeDelay,
    runStreaming,
  } = deps;

  // 集中式延迟管理：营地挑战归入 club→battle 战斗分组，
  // 跟随批量设置里的"战斗操作"延迟与单账号加速倍率
  const _getModuleDelay = (moduleName) => {
    if (typeof getModuleDelay === "function") return getModuleDelay(moduleName);
    return getModuleDelayCompat(moduleName, batchSettings);
  };

  /**
   * 俱乐部签到
   */
  const batchclubsign = async () => {
    if (selectedTokens.value.length === 0) return;
    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    for (let index = 0; index < selectedTokens.value.length; index++) {
      if (shouldStop.value) break;

      if (index > 0 && batchSettings.accountSwitchDelay > 0) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `等待 ${batchSettings.accountSwitchDelay}秒 后切换账号...`,
          type: "info",
        });
        await new Promise((r) => setTimeout(r, batchSettings.accountSwitchDelay * 1000));
      }

      const tokenId = selectedTokens.value[index];
      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);
      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 开始俱乐部签到: ${token.name} ===`,
          type: "info",
        });
        await ensureConnection(tokenId);
        if (shouldStop.value) return;
        await tokenStore.sendMessageWithPromise(
          tokenId,
          "legion_signin",
          {},
          5000,
        );
        await new Promise((r) => setTimeout(r, 500));
        tokenStatus.value[tokenId] = "completed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${token.name} 俱乐部签到已完成 ===`,
          type: "success",
        });
      } catch (error) {
        console.error(error);
        tokenStatus.value[tokenId] = "failed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 俱乐部签到失败: ${error.message || "未知错误"}`,
          type: "error",
        });
        const errorCode = error.code || error.error?.code || error.response?.code || (error.message && parseInt(error.message.match(/(\d{6,8})/)?.[0]));
        if ([400340, 200400, 12000030, 200750, 200350].includes(errorCode)) {
          throw error;
        }
      } finally {
        const status = tokenStore.getWebSocketStatus(tokenId);
        if (status === "connected" && !isConnectionManaged.value) {
          tokenStore.closeWebSocketConnection(tokenId);
          releaseConnectionSlot();
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 连接已关闭`,
            type: "info",
          });
        }
      }
    }

    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("批量俱乐部签到结束");
  };

  /**
   * 智能发车
   */
  const batchSmartSendCar = async () => {
    if (selectedTokens.value.length === 0) return;

    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    for (let index = 0; index < selectedTokens.value.length; index++) {
      if (shouldStop.value) break;

      if (index > 0 && batchSettings.accountSwitchDelay > 0) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `等待 ${batchSettings.accountSwitchDelay}秒 后切换账号...`,
          type: "info",
        });
        await new Promise((r) => setTimeout(r, batchSettings.accountSwitchDelay * 1000));
      }

      const tokenId = selectedTokens.value[index];
        tokenStatus.value[tokenId] = "running";

        const token = tokens.value.find((t) => t.id === tokenId);
        
        const tokenSettings = loadSettings ? (loadSettings(tokenId) || currentSettings) : currentSettings;

        try {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `=== 开始智能发车: ${token.name} ===`,
            type: "info",
          });

          await ensureConnection(tokenId);

          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 发车前自动执行一键收车...`,
            type: "info",
          });
          const claimRes = await tokenStore.sendMessageWithPromise(
            tokenId,
            "car_getrolecar",
            {},
            10000,
          );
          let claimCarList = normalizeCars(claimRes?.body ?? claimRes);
          let refreshlevel = claimRes?.roleCar?.research?.[1] || 0;
          let claimedCount = 0;

          for (const car of claimCarList) {
            if (shouldStop.value) break;
            if (canClaim(car)) {
              await new Promise((r) => setTimeout(r, 200));
              try {
                await tokenStore.sendMessageWithPromise(
                  tokenId,
                  "car_claim",
                  { carId: String(car.id) },
                  10000,
                );
                claimedCount++;
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 收车成功: ${gradeLabel(car.color)}`,
                  type: "success",
                });

                if (tokenSettings?.upgradeCar !== false) {
                const roleRes = await tokenStore.sendMessageWithPromise(
                  tokenId,
                  "role_getroleinfo",
                  {},
                  5000,
                );
                let refreshpieces = Number(
                  roleRes?.role?.items?.[35009]?.quantity || 0,
                );
                while (
                  refreshlevel < CarresearchItem.length &&
                  refreshpieces >= CarresearchItem[refreshlevel] &&
                  !shouldStop.value
                ) {
                  try {
                    await tokenStore.sendMessageWithPromise(
                      tokenId,
                      "car_research",
                      { researchId: 1 },
                      5000,
                    );
                    refreshlevel++;
                    const updatedRoleRes = await tokenStore.sendMessageWithPromise(
                      tokenId,
                      "role_getroleinfo",
                      {},
                      5000,
                    );
                    refreshpieces = Number(
                      updatedRoleRes?.role?.items?.[35009]?.quantity || 0,
                    );
                    addLog({
                      time: new Date().toLocaleTimeString(),
                      message: `${token.name} 执行车辆改装升级，当前等级: ${refreshlevel}`,
                      type: "success",
                    });
                    await new Promise((r) => setTimeout(r, batchSettings.actionDelay));
                    await new Promise((r) => setTimeout(r, 1400));
                  } catch (e) {
                    addLog({
                      time: new Date().toLocaleTimeString(),
                      message: `${token.name} 车辆改装升级失败: ${e.message}`,
                      type: "error",
                    });
                    break;
                  }
                }

                try {
                  const rewardRes = await tokenStore.sendMessageWithPromise(
                    tokenId,
                    "car_claimpartconsumereward",
                    {},
                    5000,
                  );
                  if (rewardRes && rewardRes.reward) {
                    addLog({
                      time: new Date().toLocaleTimeString(),
                      message: `${token.name} 领取改装升级累计奖励成功`,
                      type: "success",
                    });
                  }
                } catch (e) {}
              }
            } catch (e) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 收车失败: ${e.message}`,
                type: "warning",
              });
            }
            await new Promise((r) => setTimeout(r, batchSettings.actionDelay));
          }
        }
        if (claimedCount === 0) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 没有可收取的车辆`,
            type: "info",
          });
        }
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 发车前收车完成，共收取 ${claimedCount} 辆`,
          type: "success",
        });

        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 获取车辆信息...`,
          type: "info",
        });
        const res = await tokenStore.sendMessageWithPromise(
          tokenId,
          "car_getrolecar",
          {},
          10000,
        );
        let carList = normalizeCars(res?.body ?? res);

        let refreshTickets = 0;
        let currentRoleId = null;
        try {
          const roleRes = await tokenStore.sendMessageWithPromise(
            tokenId,
            "role_getroleinfo",
            {},
            10000,
          );
          const qty = roleRes?.role?.items?.[35002]?.quantity;
          refreshTickets = Number(qty || 0);
          currentRoleId = roleRes?.role?.roleId ? String(roleRes.role.roleId) : null;
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 剩余刷新次数: ${refreshTickets}`,
            type: "info",
          });
        } catch (_) {}

        let helperUsageMap = {};
        let sortedHelpers = [];

        const updateHelperUsage = async () => {
          try {
            const usageRes = await tokenStore.sendMessageWithPromise(
              tokenId,
              "car_getmemberhelpingcnt",
              {},
              5000
            );
            helperUsageMap =
              usageRes?.body?.memberHelpingCntMap ||
              usageRes?.memberHelpingCntMap ||
              {};
          } catch (e) {}
        };

        try {
          await updateHelperUsage();

          const legionRes = await tokenStore.sendMessageWithPromise(
            tokenId,
            "legion_getinfo",
            {},
            5000
          );
          const membersMap =
            legionRes?.body?.info?.members || legionRes?.info?.members || {};
          
          sortedHelpers = Object.values(membersMap)
            .filter(
              (m) =>
                !currentRoleId || String(m.roleId) !== currentRoleId
            )
            .map((m) => ({
              id: String(m.roleId),
              name: m.name || m.nickname || String(m.roleId),
              redQuench: m.custom?.red_quench_cnt || 0,
            }))
            .sort((a, b) => b.redQuench - a.redQuench);
            
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 获取到 ${sortedHelpers.length} 位潜在护卫`,
            type: "info",
          });
        } catch (e) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 获取护卫数据失败: ${e.message}，将不带护卫发车`,
            type: "warning",
            code: e.code
          });
        }

        const assignHelperIfNeeded = async (car) => {
          const color = Number(car.color || 0);
          if (color < 5) return;
          if (car.helperId) return;

          await updateHelperUsage();

          if (!sortedHelpers.length) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 车辆[${gradeLabel(car.color)}]需要护卫，但未获取到可用护卫列表`,
              type: "warning",
            });
            return;
          }

          const bestHelper = sortedHelpers.find((h) => {
            const used = Number(helperUsageMap[h.id] || 0);
            return used < 4;
          });

          if (bestHelper) {
            car.helperId = bestHelper.id;
            helperUsageMap[bestHelper.id] = Number(helperUsageMap[bestHelper.id] || 0) + 1;
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 车辆[${gradeLabel(car.color)}]自动分配护卫: ${bestHelper.name} (已助战: ${helperUsageMap[bestHelper.id]}/4)`,
              type: "success",
            });
          } else {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 车辆[${gradeLabel(car.color)}]需要护卫，但所有护卫次数已满`,
              type: "warning",
            });
          }
        };

        for (const car of carList) {
          if (shouldStop.value) break;

          if (Number(car.sendAt || 0) !== 0) continue;

          try {
            const effectiveTickets = batchSettings.useGoldRefreshFallback ? 999 : refreshTickets;
            
            const customConditions = {
              gold: batchSettings.smartDepartureGoldThreshold,
              recruit: batchSettings.smartDepartureRecruitThreshold,
              jade: batchSettings.smartDepartureJadeThreshold,
              ticket: batchSettings.smartDepartureTicketThreshold,
            };

            if (shouldSendCar(car, effectiveTickets, batchSettings.carMinColor, customConditions, batchSettings.useGoldRefreshFallback, batchSettings.smartDepartureMatchAll)) {
              await assignHelperIfNeeded(car);
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 车辆[${gradeLabel(car.color)}]满足条件，直接发车`,
                type: "info",
              });
              try {
                await tokenStore.sendMessageWithPromise(
                  tokenId,
                  "car_send",
                  {
                    carId: String(car.id),
                    helperId: car.helperId ? String(car.helperId) : 0,
                    text: "",
                    isUpgrade: false,
                  },
                  10000,
                );
              } catch (sendError) {
                const errorCode = sendError.code || sendError.error?.code || sendError.response?.code || (sendError.message && parseInt(sendError.message.match(/(\d+)/)?.[0]));
                if (errorCode === 12000050) {
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 今日发车次数已达上限，跳过该车辆`,
                    type: "info",
                  });
                  continue;
                }
                throw sendError;
              }
              await new Promise((r) => setTimeout(r, batchSettings.actionDelay));
              continue;
            }

            let shouldRefresh = false;
            const free = Number(car.refreshCount ?? 0) === 0;
            const useGoldFallback = batchSettings.useGoldRefreshFallback && !free && refreshTickets < 6;
            
            if (refreshTickets >= 6) shouldRefresh = true;
            else if (free) shouldRefresh = true;
            else if (useGoldFallback) {
              shouldRefresh = true;
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 车辆[${gradeLabel(car.color)}]仍不满足条件且无刷新次数，将启用金砖刷新`,
                type: "warning",
              });
            }
            else {
              await assignHelperIfNeeded(car);
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 车辆[${gradeLabel(car.color)}]不满足条件且无刷新次数，直接发车`,
                type: "warning",
              });
              try {
                await tokenStore.sendMessageWithPromise(
                  tokenId,
                  "car_send",
                  {
                    carId: String(car.id),
                    helperId: car.helperId ? String(car.helperId) : 0,
                    text: "",
                    isUpgrade: false,
                  },
                  10000,
                );
              } catch (sendError) {
                const errorCode = sendError.code || sendError.error?.code || sendError.response?.code || (sendError.message && parseInt(sendError.message.match(/(\d+)/)?.[0]));
                if (errorCode === 12000050) {
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 今日发车次数已达上限，跳过该车辆`,
                    type: "info",
                  });
                  continue;
                }
                throw sendError;
              }
              await new Promise((r) => setTimeout(r, batchSettings.actionDelay));
              continue;
            }

            while (shouldRefresh && !shouldStop.value) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 车辆[${gradeLabel(car.color)}]尝试刷新...`,
                type: "info",
              });
              let resp;
              try {
                resp = await tokenStore.sendMessageWithPromise(
                  tokenId,
                  "car_refresh",
                  { carId: String(car.id) },
                  10000,
                );
              } catch (refreshError) {
                const errorCode = refreshError.code || refreshError.message;
                if (errorCode === 200060 || String(errorCode).includes("200060")) {
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 车辆[${gradeLabel(car.color)}]刷新失败(错误码: ${errorCode})，金砖和刷新票已用完，直接发车`,
                    type: "warning",
                  });
                  await assignHelperIfNeeded(car);
                  await tokenStore.sendMessageWithPromise(
                    tokenId,
                    "car_send",
                    {
                      carId: String(car.id),
                      helperId: car.helperId ? String(car.helperId) : 0,
                      text: "",
                      isUpgrade: false,
                    },
                    10000,
                  );
                  await new Promise((r) => setTimeout(r, batchSettings.actionDelay));
                  break;
                }
                throw refreshError;
              }
              const data = resp?.car || resp?.body?.car || resp;

              if (data && typeof data === "object") {
                if (data.color != null) car.color = Number(data.color);
                if (data.refreshCount != null)
                  car.refreshCount = Number(data.refreshCount);
                if (data.rewards != null) car.rewards = data.rewards;
              }

              try {
                const roleRes = await tokenStore.sendMessageWithPromise(
                  tokenId,
                  "role_getroleinfo",
                  {},
                  5000,
                );
                refreshTickets = Number(
                  roleRes?.role?.items?.[35002]?.quantity || 0,
                );
              } catch (_) {}

              if (shouldSendCar(car, batchSettings.useGoldRefreshFallback ? 999 : refreshTickets, batchSettings.carMinColor, customConditions, batchSettings.useGoldRefreshFallback, batchSettings.smartDepartureMatchAll)) {
                await assignHelperIfNeeded(car);
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 刷新后车辆[${gradeLabel(car.color)}]满足条件，发车`,
                  type: "success",
                });
                try {
                  await tokenStore.sendMessageWithPromise(
                    tokenId,
                    "car_send",
                    {
                      carId: String(car.id),
                      helperId: car.helperId ? String(car.helperId) : 0,
                      text: "",
                      isUpgrade: false,
                    },
                    10000,
                  );
                } catch (sendError) {
                  const errorCode = sendError.code || sendError.error?.code || sendError.response?.code || (sendError.message && parseInt(sendError.message.match(/(\d+)/)?.[0]));
                  if (errorCode === 12000050) {
                    addLog({
                      time: new Date().toLocaleTimeString(),
                      message: `${token.name} 今日发车次数已达上限，跳过该车辆`,
                      type: "info",
                    });
                    break;
                  }
                  throw sendError;
                }
                await new Promise((r) => setTimeout(r, batchSettings.actionDelay));
                break;
              }

              const freeNow = Number(car.refreshCount ?? 0) === 0;
              const useGoldFallbackNow = batchSettings.useGoldRefreshFallback && !freeNow && refreshTickets < 6;

              if (refreshTickets >= 6) shouldRefresh = true;
              else if (freeNow) shouldRefresh = true;
              else if (useGoldFallbackNow) {
                shouldRefresh = true;
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 刷新后车辆[${gradeLabel(car.color)}]仍不满足条件且无刷新次数，将启用金砖刷新`,
                  type: "warning",
                });
              }
              else {
                assignHelperIfNeeded(car);
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 刷新后车辆[${gradeLabel(car.color)}]仍不满足条件且无刷新次数，发车`,
                type: "warning",
                });
                try {
                  await tokenStore.sendMessageWithPromise(
                    tokenId,
                    "car_send",
                    {
                      carId: String(car.id),
                      helperId: car.helperId ? String(car.helperId) : 0,
                      text: "",
                      isUpgrade: false,
                    },
                    10000,
                  );
                } catch (sendError) {
                  const errorCode = sendError.code || sendError.error?.code || sendError.response?.code || (sendError.message && parseInt(sendError.message.match(/(\d+)/)?.[0]));
                  if (errorCode === 12000050) {
                    addLog({
                      time: new Date().toLocaleTimeString(),
                      message: `${token.name} 今日发车次数已达上限，跳过该车辆`,
                      type: "info",
                    });
                    break;
                  }
                  throw sendError;
                }
                await new Promise((r) => setTimeout(r, batchSettings.actionDelay));
                break;
              }

              await new Promise((r) => setTimeout(r, batchSettings.refreshDelay));
            }
          } catch (carError) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 车辆[${gradeLabel(car.color)}]处理失败: ${carError.message}，跳过该车辆`,
              type: "error",
            });
            continue;
          }
        }

        tokenStatus.value[tokenId] = "completed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${token.name} 智能发车完成 ===`,
          type: "success",
        });
      } catch (error) {
        console.error(error);
        tokenStatus.value[tokenId] = "failed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `智能发车失败: ${error.message}`,
          type: "error",
        });
        const errorCode = error.code || error.error?.code || error.response?.code || (error.message && parseInt(error.message.match(/(\d{6,8})/)?.[0]));
        if ([400340, 200400, 12000030, 200750, 200350].includes(errorCode)) {
          throw error;
        }
      } finally {
        const status = tokenStore.getWebSocketStatus(tokenId);
        if (status === "connected" && !isConnectionManaged.value) {
          tokenStore.closeWebSocketConnection(tokenId);
          releaseConnectionSlot();
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 连接已关闭`,
            type: "info",
          });
        }
      }
    }

    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("批量智能发车结束");
  };

  /**
   * 领取赛车奖励
   */
  const batchClaimCars = async () => {
    if (selectedTokens.value.length === 0) return;

    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    for (let index = 0; index < selectedTokens.value.length; index++) {
      if (shouldStop.value) break;

      if (index > 0 && batchSettings.accountSwitchDelay > 0) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `等待 ${batchSettings.accountSwitchDelay}秒 后切换账号...`,
          type: "info",
        });
        await new Promise((r) => setTimeout(r, batchSettings.accountSwitchDelay * 1000));
      }

      const tokenId = selectedTokens.value[index];
        tokenStatus.value[tokenId] = "running";

        const token = tokens.value.find((t) => t.id === tokenId);
        
        const tokenSettings = loadSettings ? (loadSettings(tokenId) || currentSettings) : currentSettings;

        try {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `=== 开始一键收车: ${token.name} ===`,
            type: "info",
          });

          await ensureConnection(tokenId);

          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 获取车辆信息...`,
            type: "info",
          });
          const res = await tokenStore.sendMessageWithPromise(
            tokenId,
            "car_getrolecar",
            {},
            10000,
          );
          let carList = normalizeCars(res?.body ?? res);
          let refreshlevel = res?.roleCar?.research?.[1] || 0;

          let claimedCount = 0;
          for (const car of carList) {
            if (shouldStop.value) break;
            if (canClaim(car)) {
              try {
                await tokenStore.sendMessageWithPromise(
                  tokenId,
                  "car_claim",
                  { carId: String(car.id) },
                  10000,
                );
                claimedCount++;
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 收车成功: ${gradeLabel(car.color)}`,
                  type: "success",
                });

                if (tokenSettings?.upgradeCar !== false) {
                const roleRes = await tokenStore.sendMessageWithPromise(
                  tokenId,
                  "role_getroleinfo",
                  {},
                  5000,
                );
                let refreshpieces = Number(
                  roleRes?.role?.items?.[35009]?.quantity || 0,
                );
                while (
                  refreshlevel < CarresearchItem.length &&
                  refreshpieces >= CarresearchItem[refreshlevel] &&
                  !shouldStop.value
                ) {
                  try {
                    await tokenStore.sendMessageWithPromise(
                      tokenId,
                      "car_research",
                      { researchId: 1 },
                      5000,
                    );
                    refreshlevel++;

                    const updatedRoleRes = await tokenStore.sendMessageWithPromise(
                      tokenId,
                      "role_getroleinfo",
                      {},
                      5000,
                    );
                    refreshpieces = Number(
                      updatedRoleRes?.role?.items?.[35009]?.quantity || 0,
                    );

                    addLog({
                      time: new Date().toLocaleTimeString(),
                      message: `${token.name} 执行车辆改装升级，当前等级: ${refreshlevel}`,
                      type: "success",
                    });

                    await new Promise((r) => setTimeout(r, batchSettings.actionDelay));
                    await new Promise((r) => setTimeout(r, 1400));
                  } catch (e) {
                    addLog({
                      time: new Date().toLocaleTimeString(),
                      message: `${token.name} 车辆改装升级失败: ${e.message}`,
                      type: "error",
                    });
                    break;
                  }
                }

                try {
                  const rewardRes = await tokenStore.sendMessageWithPromise(
                    tokenId,
                    "car_claimpartconsumereward",
                    {},
                    5000,
                  );
                  if (rewardRes && rewardRes.reward) {
                    addLog({
                      time: new Date().toLocaleTimeString(),
                      message: `${token.name} 领取改装升级累计奖励成功`,
                      type: "success",
                    });
                  }
                } catch (e) {}
              }
            } catch (e) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 收车失败: ${e.message}`,
                type: "warning",
              });
            }
            await new Promise((r) => setTimeout(r, batchSettings.actionDelay));
          }
        }

        if (claimedCount === 0) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 没有可收取的车辆`,
            type: "info",
          });
        }

        tokenStatus.value[tokenId] = "completed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${token.name} 收车完成，共收取 ${claimedCount} 辆 ===`,
          type: "success",
        });
      } catch (error) {
        console.error(error);
        tokenStatus.value[tokenId] = "failed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 收车失败: ${error.message}`,
          type: "error",
        });
        const errorCode = error.code || error.error?.code || error.response?.code || (error.message && parseInt(error.message.match(/(\d{6,8})/)?.[0]));
        if ([400340, 200400, 12000030, 200750, 200350].includes(errorCode)) {
          throw error;
        }
      } finally {
        const status = tokenStore.getWebSocketStatus(tokenId);
        if (status === "connected" && !isConnectionManaged.value) {
          tokenStore.closeWebSocketConnection(tokenId);
          releaseConnectionSlot();
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 连接已关闭`,
            type: "info",
          });
        }
      }
    }

    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("批量一键收车结束");
  };

  /**
   * 军团商店购买
   */
  const legion_storebuygoods = async () => {
    if (selectedTokens.value.length === 0) return;

    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    for (let index = 0; index < selectedTokens.value.length; index++) {
      if (shouldStop.value) break;

      const tokenId = selectedTokens.value[index];

      if (index > 0 && batchSettings.accountSwitchDelay > 0) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `等待 ${batchSettings.accountSwitchDelay}秒 后切换账号...`,
          type: "info",
        });
        await new Promise((r) => setTimeout(r, batchSettings.accountSwitchDelay * 1000));
      }

      tokenStatus.value[tokenId] = "running";

      const token = tokens.value.find((t) => t.id === tokenId);

      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 开始购买四圣碎片: ${token.name} ===`,
          type: "info",
        });

        await ensureConnection(tokenId);

        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 发送购买请求...`,
          type: "info",
        });
        const result = await tokenStore.sendMessageWithPromise(
          tokenId,
          "legion_storebuygoods",
          { id: 6 },
          5000,
        );

        await new Promise((r) => setTimeout(r, batchSettings.actionDelay));

        if (result.error) {
          if (result.error.includes("俱乐部商品购买数量超出上限")) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 本周已购买过四圣碎片，跳过`,
              type: "info",
            });
          } else if (result.error.includes("物品不存在")) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 盐锭不足或未加入军团，购买失败`,
              type: "error",
            });
            tokenStatus.value[tokenId] = "failed";
          } else {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 购买失败: ${result.error}`,
              type: "error",
            });
            tokenStatus.value[tokenId] = "failed";
          }
        } else {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 购买成功，获得四圣碎片`,
            type: "success",
          });
          tokenStatus.value[tokenId] = "completed";
        }
      } catch (error) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 购买过程出错: ${error.message}`,
          type: "error",
        });
        tokenStatus.value[tokenId] = "failed";
        const errorCode = error.code || error.error?.code || error.response?.code || (error.message && parseInt(error.message.match(/(\d{6,8})/)?.[0]));
        if ([400340, 200400, 12000030, 200750, 200350].includes(errorCode)) {
          throw error;
        }
      } finally {
        const status = tokenStore.getWebSocketStatus(tokenId);
        if (status === "connected" && !isConnectionManaged.value) {
          tokenStore.closeWebSocketConnection(tokenId);
          releaseConnectionSlot();
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 连接已关闭  (队列: ${connectionQueue.active}/${batchSettings.maxActive})`,
            type: "info",
          });
        }
      }
    }

    currentRunningTokenId.value = null;
    isRunning.value = false;
    shouldStop.value = false;
  };

  /**
   * 军团商店购买皮肤币
   */
  const legionStoreBuySkinCoins = async () => {
    if (selectedTokens.value.length === 0) return;

    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    for (let index = 0; index < selectedTokens.value.length; index++) {
      if (shouldStop.value) break;

      const tokenId = selectedTokens.value[index];

      if (index > 0 && batchSettings.accountSwitchDelay > 0) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `等待 ${batchSettings.accountSwitchDelay}秒 后切换账号...`,
          type: "info",
        });
        await new Promise((r) => setTimeout(r, batchSettings.accountSwitchDelay * 1000));
      }

      tokenStatus.value[tokenId] = "running";

      const token = tokens.value.find((t) => t.id === tokenId);

      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 开始购买俱乐部5皮肤币: ${token.name} ===`,
          type: "info",
        });

        await ensureConnection(tokenId);

        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 发送购买请求...`,
          type: "info",
        });

        let result = null;
        for (let i = 0; i < 5; i++) {
          if (shouldStop.value) break;
          result = await tokenStore.sendMessageWithPromise(
            tokenId,
            "legion_storebuygoods",
            { id: 1 },
            5000,
          );

          await new Promise((r) => setTimeout(r, batchSettings.actionDelay));
        }

        if (result && result.error) {
          if (result.error.includes("俱乐部商品购买数量超出上限")) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 本周已购买过皮肤币，跳过`,
              type: "info",
            });
          } else if (result.error.includes("物品不存在")) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 盐锭不足或未加入军团，购买失败`,
              type: "error",
            });
            tokenStatus.value[tokenId] = "failed";
          } else {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 购买失败: ${result.error}`,
              type: "error",
            });
            tokenStatus.value[tokenId] = "failed";
          }
        } else {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 购买成功，获得皮肤币`,
            type: "success",
          });
          tokenStatus.value[tokenId] = "completed";
        }
      } catch (error) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 购买过程出错: ${error.message}`,
          type: "error",
        });
        tokenStatus.value[tokenId] = "failed";
        const errorCode = error.code || error.error?.code || error.response?.code || (error.message && parseInt(error.message.match(/(\d{6,8})/)?.[0]));
        if ([400340, 200400, 12000030, 200750, 200350].includes(errorCode)) {
          throw error;
        }
      } finally {
        const status = tokenStore.getWebSocketStatus(tokenId);
        if (status === "connected" && !isConnectionManaged.value) {
          tokenStore.closeWebSocketConnection(tokenId);
          releaseConnectionSlot();
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 连接已关闭  (队列: ${connectionQueue.active}/${batchSettings.maxActive})`,
            type: "info",
          });
        }
      }
    }

    currentRunningTokenId.value = null;
    isRunning.value = false;
    shouldStop.value = false;
  };

  /**
   * 军团购买斑点蛋
   */
  const legionBuyBanDianDan = async () => {
    if (selectedTokens.value.length === 0) return;

    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    for (let index = 0; index < selectedTokens.value.length; index++) {
      if (shouldStop.value) break;

      const tokenId = selectedTokens.value[index];

      if (index > 0 && batchSettings.accountSwitchDelay > 0) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `等待 ${batchSettings.accountSwitchDelay}秒 后切换账号...`,
          type: "info",
        });
        await new Promise((r) => setTimeout(r, batchSettings.accountSwitchDelay * 1000));
      }

      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);

      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 开始购买斑点蛋: ${token.name} ===`,
          type: "info",
        });

        await ensureConnection(tokenId);

        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 发送购买斑点蛋请求...`,
          type: "info",
        });
        const result = await tokenStore.sendMessageWithPromise(
          tokenId,
          "legion_storebuygoods",
          { id: 205, num: 4 },
          5000,
        );

        await new Promise((r) => setTimeout(r, batchSettings.actionDelay));

        if (result.error) {
          if (result.error.includes("俱乐部商品购买数量超出上限")) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 本周已购买过斑点蛋，跳过`,
              type: "info",
            });
          } else if (result.error.includes("物品不存在")) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 盐锭不足或未加入军团，购买失败`,
              type: "error",
            });
            tokenStatus.value[tokenId] = "failed";
          } else {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 购买失败: ${result.error}`,
              type: "error",
            });
            tokenStatus.value[tokenId] = "failed";
          }
        } else {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 购买成功，获得斑点蛋 x4`,
            type: "success",
          });
          tokenStatus.value[tokenId] = "completed";
        }

        await tokenStore.sendMessage(tokenId, "role_getroleinfo");
      } catch (error) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 购买过程出错: ${error.message}`,
          type: "error",
        });
        tokenStatus.value[tokenId] = "failed";
        const errorCode = error.code || error.error?.code || error.response?.code || (error.message && parseInt(error.message.match(/(\d{6,8})/)?.[0]));
        if ([400340, 200400, 12000030, 200750, 200350].includes(errorCode)) {
          throw error;
        }
      } finally {
        const status = tokenStore.getWebSocketStatus(tokenId);
        if (status === "connected" && !isConnectionManaged.value) {
          tokenStore.closeWebSocketConnection(tokenId);
          releaseConnectionSlot();
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 连接已关闭`,
            type: "info",
          });
        }
      }
    }

    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("购买斑点蛋结束");
  };

  /**
   * 盐场报名
   */
  const batchLegionSignup = async () => {
    if (selectedTokens.value.length === 0) return;

    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    for (let index = 0; index < selectedTokens.value.length; index++) {
      if (shouldStop.value) break;

      const tokenId = selectedTokens.value[index];

      if (index > 0 && batchSettings.accountSwitchDelay > 0) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `等待 ${batchSettings.accountSwitchDelay}秒 后切换账号...`,
          type: "info",
        });
        await new Promise((r) => setTimeout(r, batchSettings.accountSwitchDelay * 1000));
      }

      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);

      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 开始盐场报名: ${token.name} ===`,
          type: "info",
        });

        await ensureConnection(tokenId);

        await tokenStore.sendMessageWithPromise(
          tokenId,
          "legion_signup",
          {},
          5000,
        );
        await new Promise((r) => setTimeout(r, 500));

        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 盐场报名成功`,
          type: "success",
        });

        await tokenStore.sendMessage(tokenId, "role_getroleinfo");
        tokenStatus.value[tokenId] = "completed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} === 盐场报名完成 ===`,
          type: "success",
        });

      } catch (error) {
        console.error(error);
        tokenStatus.value[tokenId] = "failed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `盐场报名失败: ${error.message}`,
          type: "error",
        });
      } finally {
        const status = tokenStore.getWebSocketStatus(tokenId);
        if (status === "connected" && !isConnectionManaged.value) {
          tokenStore.closeWebSocketConnection(tokenId);
          releaseConnectionSlot();
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 连接已关闭`,
            type: "info",
          });
        }
      }
    }

    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("批量盐场报名结束");
  };

  /**
   * (payload报名)
   */
  const batchPayloadSignup = async () => {
    if (selectedTokens.value.length === 0) return;
    
    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    for (let index = 0; index < selectedTokens.value.length; index++) {
      if (shouldStop.value) break;

      if (index > 0 && batchSettings.accountSwitchDelay > 0) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `等待 ${batchSettings.accountSwitchDelay}秒 后切换账号...`,
          type: "info",
        });
        await new Promise((r) => setTimeout(r, batchSettings.accountSwitchDelay * 1000));
      }

      const tokenId = selectedTokens.value[index];
      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);

      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 开始蟠桃报名: ${token.name} ===`,
          type: "info",
        });
        
        await ensureConnection(tokenId);
        
        const roleInfo = await tokenStore.sendGetRoleInfo(tokenId);
        const itemId = 1037;
        const quantity = roleInfo?.role?.items?.[itemId]?.quantity || 0;
        
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 当前入梦铃数量: ${quantity}`,
          type: "info",
        });
        
        if (quantity >= 60) {
          try {
            await tokenStore.sendMessageWithPromise(
              tokenId,
              "legion_buypayloaditem",
              { id: 1037, num: 60 },
              5000,
            );
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 已提交60个入梦铃`,
              type: "success",
            });
          } catch (buyError) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 提交入梦铃失败: ${buyError.message}，继续执行报名`,
              type: "warning",
            });
          }
        } else {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 入梦铃数量不足60，跳过提交`,
            type: "info",
          });
        }
        
        try {
          const signupResult = await tokenStore.sendMessageWithPromise(
            tokenId,
            "legion_payloadsignup",
            {},
            5000,
          );
          
          if (signupResult && signupResult.ret === 0) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 蟠桃报名成功`,
              type: "success",
            });
          } else {
            const errorCode = signupResult?.ret || (signupResult?.error && parseInt(signupResult.error.match(/(\d+)/)?.[0]));
            if (errorCode === 10000420) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 蟠桃报名失败: 有效人数不足`,
                type: "warning",
              });
            } else if (errorCode === 8000010) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 蟠桃报名失败: 已报名`,
                type: "warning",
              });
            } else if (errorCode === 2300100) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 蟠桃报名失败: 非团长`,
                type: "warning",
              });
            } else {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 蟠桃报名失败: ${signupResult?.error || "未知错误"}`,
                type: "error",
              });
            }
            
            try {
              await tokenStore.sendMessageWithPromise(
                tokenId,
                "legion_getpayloadlegioninfo",
                {},
                5000,
              );
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 已获取俱乐部信息`,
                type: "info",
              });
            } catch (infoError) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 获取俱乐部信息失败: ${infoError.message}`,
                type: "error",
              });
            }
          }
        } catch (signupError) {
          const errorCode = signupError.code || (signupError.message && parseInt(signupError.message.match(/(\d+)/)?.[0]));
          if (errorCode === 10000420) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 蟠桃报名失败: 有效人数不足`,
              type: "warning",
            });
          } else if (errorCode === 8000010) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 蟠桃报名失败: 已报名`,
              type: "warning",
            });
          } else if (errorCode === 2300100) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 蟠桃报名失败: 非团长`,
              type: "warning",
            });
          } else {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 蟠桃报名失败: ${signupError.message}`,
              type: "error",
            });
          }
          
          try {
            await tokenStore.sendMessageWithPromise(
              tokenId,
              "legion_getpayloadlegioninfo",
              {},
              5000,
            );
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 已获取俱乐部信息`,
              type: "info",
            });
          } catch (infoError) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 获取俱乐部信息失败: ${infoError.message}`,
              type: "error",
            });
          }
        }
        
        tokenStatus.value[tokenId] = "completed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${token.name} 蟠桃报名已完成 ===`,
          type: "success",
        });
      } catch (error) {
        console.error(error);
        tokenStatus.value[tokenId] = "failed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 蟠桃报名失败: ${error.message}`,
          type: "error",
        });
        const errorCode = error.code || error.error?.code || error.response?.code || (error.message && parseInt(error.message.match(/(\d{6,8})/)?.[0]));
        if ([400340, 200400, 12000030, 200750, 200350].includes(errorCode)) {
          throw error;
        }
      } finally {
        const status = tokenStore.getWebSocketStatus(tokenId);
        if (status === "connected" && !isConnectionManaged.value) {
          tokenStore.closeWebSocketConnection(tokenId);
          releaseConnectionSlot();
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 连接已关闭`,
            type: "info",
          });
        }
      }
    }

    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("批量蟠桃报名结束");
  };

  /**
   * 盐场布阵入场抓包
   */
  const batchWarDeployEnter = async () => {
    if (selectedTokens.value.length === 0) return;

    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    for (let index = 0; index < selectedTokens.value.length; index++) {
      if (shouldStop.value) break;

      if (index > 0 && batchSettings.accountSwitchDelay > 0) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `等待 ${batchSettings.accountSwitchDelay}秒 后切换账号...`,
          type: "info",
        });
        await new Promise((r) => setTimeout(r, batchSettings.accountSwitchDelay * 1000));
      }

      const tokenId = selectedTokens.value[index];
      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);

      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 开始盐场布阵入场: ${token.name} ===`,
          type: "info",
        });

        await ensureConnection(tokenId);

        const getCommandDelay = () => batchSettings.commandDelay || 500;

        // 1. 获取战场信息
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 获取战场信息...`,
          type: "info",
        });

        const battlefieldResp = await tokenStore.sendMessageWithPromise(
          tokenId,
          "legion_getbattlefield",
          {},
          10000,
        );
        const battlefieldBody = battlefieldResp?.body !== undefined ? battlefieldResp.body : battlefieldResp;
        const bfInfo = battlefieldBody?.info || {};
        const isInWeekWar = battlefieldBody?.isInWeekWar;
        const battlefieldId = bfInfo.battlefieldId;
        const canEnterWar = bfInfo.canEnterWar;
        const phase = bfInfo.phase;
        const bfType = bfInfo.type;
        const bfSubType = bfInfo.subType;
        const sid = bfInfo.sid;

        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 战场信息 - isInWeekWar: ${isInWeekWar}, battlefieldId: ${battlefieldId}, canEnterWar: ${canEnterWar}, phase: ${phase}, type: ${bfType}/${bfSubType}`,
          type: "info",
        });
        console.log("[盐场布阵入场] battlefield full info:", JSON.stringify(bfInfo));

        if (!battlefieldId) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 未获取到battlefieldId，跳过`,
            type: "warning",
          });
          tokenStatus.value[tokenId] = "completed";
          continue;
        }

        if (canEnterWar === false) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 当前不可入场(canEnterWar=false)，跳过`,
            type: "warning",
          });
          tokenStatus.value[tokenId] = "completed";
          continue;
        }

        if (!sid) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 未获取到sid(无法建立战场WS)，跳过`,
            type: "warning",
          });
          tokenStatus.value[tokenId] = "completed";
          continue;
        }

        await new Promise((r) => setTimeout(r, getCommandDelay()));

        // 2. 获取角色信息
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 获取角色布阵信息...`,
          type: "info",
        });

        const roleInfo = await tokenStore.sendGetRoleInfo(tokenId);
        const role = roleInfo?.role;
        const battleTeamRaw = role?.battleTeam;
        const lordWeaponId = Number(role?.lordWeaponId) || 0;
        const petUId = role?.pet?.petUId || "";

        const battleTeam = {};
        if (battleTeamRaw) {
          for (const [slot, heroInfo] of Object.entries(battleTeamRaw)) {
            if (heroInfo && heroInfo.heroId != null) {
              battleTeam[slot] = Number(heroInfo.heroId);
            }
          }
        }

        if (Object.keys(battleTeam).length === 0) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 阵型为空(battleTeam无数据)，跳过`,
            type: "warning",
          });
          tokenStatus.value[tokenId] = "completed";
          continue;
        }

        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 布阵信息 - battleTeam: ${JSON.stringify(battleTeam)}, lordWeaponId: ${lordWeaponId}, petUId: ${petUId}`,
          type: "info",
        });
        console.log("[盐场布阵入场] warParams preview:", JSON.stringify({ battlefieldId, battleTeam, lordWeaponId, petUId }));

        await new Promise((r) => setTimeout(r, getCommandDelay()));

        // 3. 建立战场 WebSocket 连接 —— war_* 命令需要在战场WS上发送
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 建立战场WS连接...`,
          type: "info",
        });

        let warClient = null;
        try {
          warClient = await connectWarWS(token.token, sid, battlefieldId);
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 战场WS连接成功`,
            type: "info",
          });

          // 进入战场 —— 参考 legionWarStore：用 send() 不等待响应，延时后服务器状态就绪
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 进入战场...`,
            type: "info",
          });
          warClient.send("war_enterbattlefield", { battlefieldId, useGzip: true });
          await new Promise((r) => setTimeout(r, 2000));

          const warParams = {
            battlefieldId,
            battleTeam,
            lordWeaponId,
            petUId,
          };
          console.log("[盐场布阵入场] warParams:", JSON.stringify(warParams));

          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 执行盐场布阵...`,
            type: "info",
          });

          const teamSetResp = await warClient.sendWithPromise(
            "war_teamsetbattleteam",
            warParams,
            10000,
          );
          const teamSetBody = teamSetResp?.body !== undefined ? teamSetResp.body : teamSetResp;

          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 盐场布阵响应: ${JSON.stringify(teamSetBody)}`,
            type: "success",
          });
          console.log("[盐场布阵入场] war_teamsetbattleteam response:", JSON.stringify(teamSetBody));

          await new Promise((r) => setTimeout(r, getCommandDelay()));

          // 5. 执行盐场入场
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 执行盐场入场...`,
            type: "info",
          });

          const setBattleResp = await warClient.sendWithPromise(
            "war_setbattleteam",
            warParams,
            10000,
          );
          const setBattleBody = setBattleResp?.body !== undefined ? setBattleResp.body : setBattleResp;

          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 盐场入场响应: ${JSON.stringify(setBattleBody)}`,
            type: "success",
          });
          console.log("[盐场布阵入场] war_setbattleteam response:", JSON.stringify(setBattleBody));
        } finally {
          if (warClient) {
            try { warClient.disconnect(); } catch (_) {}
            console.log("[盐场布阵入场] 战场WS已关闭");
          }
        }

        tokenStatus.value[tokenId] = "completed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${token.name} 盐场布阵入场完成 ===`,
          type: "success",
        });
      } catch (error) {
        console.error(error);
        tokenStatus.value[tokenId] = "failed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 盐场布阵入场失败: ${error.message}`,
          type: "error",
        });
        const errorCode = error.code || error.error?.code || error.response?.code || (error.message && parseInt(error.message.match(/(\d{6,8})/)?.[0]));
        if ([400340, 200400, 12000030, 200750, 200350].includes(errorCode)) {
          throw error;
        }
      } finally {
        const status = tokenStore.getWebSocketStatus(tokenId);
        if (status === "connected" && !isConnectionManaged.value) {
          tokenStore.closeWebSocketConnection(tokenId);
          releaseConnectionSlot();
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 连接已关闭`,
            type: "info",
          });
        }
      }
    }

    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("盐场布阵入场抓包结束");
  };

  /**
   * 盐场入场抓包（不含布阵）
   */
  const batchWarEnterOnly = async () => {
    if (selectedTokens.value.length === 0) return;

    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    for (let index = 0; index < selectedTokens.value.length; index++) {
      if (shouldStop.value) break;

      if (index > 0 && batchSettings.accountSwitchDelay > 0) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `等待 ${batchSettings.accountSwitchDelay}秒 后切换账号...`,
          type: "info",
        });
        await new Promise((r) => setTimeout(r, batchSettings.accountSwitchDelay * 1000));
      }

      const tokenId = selectedTokens.value[index];
      tokenStatus.value[tokenId] = "running";
      const token = tokens.value.find((t) => t.id === tokenId);

      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 开始盐场入场: ${token.name} ===`,
          type: "info",
        });

        await ensureConnection(tokenId);

        const getCommandDelay = () => batchSettings.commandDelay || 500;

        // 1. 获取战场信息
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 获取战场信息...`,
          type: "info",
        });

        const battlefieldResp = await tokenStore.sendMessageWithPromise(
          tokenId,
          "legion_getbattlefield",
          {},
          10000,
        );
        const battlefieldBody = battlefieldResp?.body !== undefined ? battlefieldResp.body : battlefieldResp;
        const bfInfo = battlefieldBody?.info || {};
        const isInWeekWar = battlefieldBody?.isInWeekWar;
        const battlefieldId = bfInfo.battlefieldId;
        const canEnterWar = bfInfo.canEnterWar;
        const phase = bfInfo.phase;
        const bfType = bfInfo.type;
        const bfSubType = bfInfo.subType;
        const sid = bfInfo.sid;

        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 战场信息 - isInWeekWar: ${isInWeekWar}, battlefieldId: ${battlefieldId}, canEnterWar: ${canEnterWar}, phase: ${phase}, type: ${bfType}/${bfSubType}`,
          type: "info",
        });
        console.log("[盐场入场] battlefield full info:", JSON.stringify(bfInfo));

        if (!battlefieldId) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 未获取到battlefieldId，跳过`,
            type: "warning",
          });
          tokenStatus.value[tokenId] = "completed";
          continue;
        }

        if (canEnterWar === false) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 当前不可入场(canEnterWar=false)，跳过`,
            type: "warning",
          });
          tokenStatus.value[tokenId] = "completed";
          continue;
        }

        if (!sid) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 未获取到sid(无法建立战场WS)，跳过`,
            type: "warning",
          });
          tokenStatus.value[tokenId] = "completed";
          continue;
        }

        await new Promise((r) => setTimeout(r, getCommandDelay()));

        // 2. 获取角色信息
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 获取角色布阵信息...`,
          type: "info",
        });

        const roleInfo = await tokenStore.sendGetRoleInfo(tokenId);
        const role = roleInfo?.role;
        const battleTeamRaw = role?.battleTeam;
        const lordWeaponId = Number(role?.lordWeaponId) || 0;
        const petUId = role?.pet?.petUId || "";

        const battleTeam = {};
        if (battleTeamRaw) {
          for (const [slot, heroInfo] of Object.entries(battleTeamRaw)) {
            if (heroInfo && heroInfo.heroId != null) {
              battleTeam[slot] = Number(heroInfo.heroId);
            }
          }
        }

        if (Object.keys(battleTeam).length === 0) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 阵型为空(battleTeam无数据)，跳过`,
            type: "warning",
          });
          tokenStatus.value[tokenId] = "completed";
          continue;
        }

        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 布阵信息 - battleTeam: ${JSON.stringify(battleTeam)}, lordWeaponId: ${lordWeaponId}, petUId: ${petUId}`,
          type: "info",
        });
        console.log("[盐场入场] warParams preview:", JSON.stringify({ battlefieldId, battleTeam, lordWeaponId, petUId }));

        await new Promise((r) => setTimeout(r, getCommandDelay()));

        // 3. 建立战场 WebSocket 连接 —— war_* 命令需要在战场WS上发送
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 建立战场WS连接...`,
          type: "info",
        });

        let warClient = null;
        try {
          warClient = await connectWarWS(token.token, sid, battlefieldId);
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 战场WS连接成功`,
            type: "info",
          });

          // 进入战场 —— 参考 legionWarStore：用 send() 不等待响应，延时后服务器状态就绪
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 进入战场...`,
            type: "info",
          });
          warClient.send("war_enterbattlefield", { battlefieldId, useGzip: true });
          await new Promise((r) => setTimeout(r, 2000));

          const warParams = {
            battlefieldId,
            battleTeam,
            lordWeaponId,
            petUId,
          };
          console.log("[盐场入场] warParams:", JSON.stringify(warParams));

          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 执行盐场入场...`,
            type: "info",
          });

          const setBattleResp = await warClient.sendWithPromise(
            "war_setbattleteam",
            warParams,
            10000,
          );
          const setBattleBody = setBattleResp?.body !== undefined ? setBattleResp.body : setBattleResp;

          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 盐场入场响应: ${JSON.stringify(setBattleBody)}`,
            type: "success",
          });
          console.log("[盐场入场] war_setbattleteam response:", JSON.stringify(setBattleBody));
        } finally {
          if (warClient) {
            try { warClient.disconnect(); } catch (_) {}
            console.log("[盐场入场] 战场WS已关闭");
          }
        }

        tokenStatus.value[tokenId] = "completed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== ${token.name} 盐场入场完成 ===`,
          type: "success",
        });
      } catch (error) {
        console.error(error);
        tokenStatus.value[tokenId] = "failed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 盐场入场失败: ${error.message}`,
          type: "error",
        });
        const errorCode = error.code || error.error?.code || error.response?.code || (error.message && parseInt(error.message.match(/(\d{6,8})/)?.[0]));
        if ([400340, 200400, 12000030, 200750, 200350].includes(errorCode)) {
          throw error;
        }
      } finally {
        const status = tokenStore.getWebSocketStatus(tokenId);
        if (status === "connected" && !isConnectionManaged.value) {
          tokenStore.closeWebSocketConnection(tokenId);
          releaseConnectionSlot();
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 连接已关闭`,
            type: "info",
          });
        }
      }
    }

    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("盐场入场抓包结束");
  };

  /**
   * 营地挑战
   * 每账号独立读取任务设置里的营地挑战预设执行（未单独保存时按应用默认，出战阵容=盐场蟠桃预设）：
   *  - 清空区域优先 / 挑战奖励优先 / 仅空投
   *  - 目标筛选、排除对手(阵容)、畏首畏尾(战力/红淬炼)、出战阵容、行为管理、屡战屡败
   *  - 营地通行证决定 最大攻击10/15次、最大击杀3/5次
   *  - 传入 customSettings（定时任务内配置）时优先于账号预设生效
   * 结束后自动领取营地任务奖励。
   */
  const batchCampChallenge = async (customSettings) => {
    if (selectedTokens.value.length === 0) return;
    isRunning.value = true;
    shouldStop.value = false;

    selectedTokens.value.forEach((id) => {
      tokenStatus.value[id] = "waiting";
    });

    // 跨账号共享的「守军已阵亡/不可挑战」黑名单（campKey → Set<nodeId>）：
    // 同俱乐部多个账号并发挑战同一批守军时，某个账号确认守军被击败至上限（wins>=5）
    // 或被服务器拒绝（13000070）后立即广播，其他账号不再选中该节点，
    // 避免「守卫已阵亡仍触发挑战」导致的重复报错与无效请求
    const campDownedMap = new Map();

    // 单个账号的完整营地挑战流程（由下方并发调度按设置的最大并发数执行）
    const processToken = async (tokenId) => {
      if (shouldStop.value) return;
      const token = tokens.value.find((t) => t.id === tokenId);
      tokenStatus.value[tokenId] = "running";

      // 每账号独立营地挑战预设：定时任务内配置(customSettings) > 账号任务设置里的营地挑战预设 > 应用默认（未单独保存时出战阵容=盐场蟠桃预设）
      const settings = {
        ...loadCampChallengeSettings(tokenId),
        ...(customSettings || {}),
      };
      // 兼容旧版默认值：任务级/账号保存过旧默认（竞技场阵容+屡战屡败3）时同样升级为新默认
      if (settings.formation === "arena" && settings.maxConsecutiveFail === 3) {
        settings.formation = "peach";
        settings.maxConsecutiveFail = 2;
      }

      // 出战阵容切换/还原状态（与竞技场战斗逻辑一致，finally 中还原）
      let campFormationSwitched = false;
      let campOriginalFormation = null;

      try {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `=== 开始营地挑战: ${token.name} ===`,
          type: "info",
        });

        await ensureConnection(tokenId);
        if (shouldStop.value) return;

        // 命令间隔延迟：走集中式延迟管理器（club→battle 战斗分组，
        // 跟随批量设置里的延迟与单账号加速倍率）
        const delay = () =>
          new Promise((r) => setTimeout(r, _getModuleDelay("club")));

        const send = (cmd, params = {}, timeout = 8000) =>
          tokenStore.sendMessageWithPromise(tokenId, cmd, params, timeout);
        // 部分响应存在 body 包裹，统一解开以便后续直接取字段
        const unwrap = (r) =>
          r &&
          typeof r === "object" &&
          !Array.isArray(r) &&
          r.body &&
          typeof r.body === "object"
            ? r.body
            : r;

        // 领取营地奖励（与「营地奖励领取」同一口径 club_taskclaim）：
        // 读取 taskClaimedMap 跳过已领取档位（taskClaimedMap 键为 taskProgress 4~13，挑战任务
        // taskProgress=4 → confId=1，区域档 5~13 与 confId 一致），其余按 confId 依次尝试领取，
        // 是否达标交给服务端裁决（未达标/已领取等业务码仅提示，不阻塞流程）
        // confId 档位（抓包确认）：1=挑战次数奖励；2~4 无对应任务，不请求；
        // 5-7=区域1通关(普通/困难/炼狱)/8-10=区域2通关(普通/困难/炼狱)/
        // 11-13=区域3通关(普通/困难/炼狱)
        const claimCampTaskRewards = async (fallbackInfo) => {
          const CLAIM_CONF = [
            { id: 1, name: "挑战次数奖励" },
            ...Array.from({ length: 9 }, (_, idx) => {
              const id = idx + 5;
              const NAME = {
                5: "区域1通关奖励（普通难度）",
                6: "区域1通关奖励（困难难度）",
                7: "区域1通关奖励（炼狱难度）",
                8: "区域2通关奖励（普通难度）",
                9: "区域2通关奖励（困难难度）",
                10: "区域2通关奖励（炼狱难度）",
                11: "区域3通关奖励（普通难度）",
                12: "区域3通关奖励（困难难度）",
                13: "区域3通关奖励（炼狱难度）",
              };
              return { id, name: NAME[id] };
            }),
          ];
          // 营地声望升级 + 等级奖励领取（抓包确认：club_upgradelevel / club_claimlevelreward）
          // siege.level = 当前声望等级；siege.levelReward = { 等级: 领取时间戳 }，已领过的等级跳过。
          // 先补领当前等级奖励，再循环升级（升级需消耗营地货币 41003），每升一级立即领取该级奖励，
          // 材料不足/已达上限时服务端报错即停止；过程中任何失败仅提示，不阻塞整体领奖。
          const claimSiegeLevelRewards = async (siege) => {
            let level = Number(siege?.level || 0);
            const levelClaimed = new Set(
              Object.keys(siege?.levelReward || {}).map((k) => Number(k)),
            );
            const logMsg = (msg, type = "info") =>
              addLog({ time: new Date().toLocaleTimeString(), message: `${token.name} ${msg}`, type });
            const claimCurrentLevel = async () => {
              if (level < 1 || levelClaimed.has(level)) return;
              try {
                await send("club_claimlevelreward", {}, 5000);
                await delay();
                levelClaimed.add(level);
                logMsg(`营地声望 Lv${level} 等级奖励领取成功`, "success");
              } catch (e) {
                logMsg(`营地声望 Lv${level} 等级奖励领取：${e.message || "未知错误"}`);
              }
            };
            // 1) 先补领当前等级奖励（材料不足升不了级时也能领到已达标档）
            await claimCurrentLevel();
            // 2) 循环升级并逐级领取
            let upgradedCnt = 0;
            for (let i = 0; i < 50; i++) {
              if (shouldStop.value) break;
              try {
                const res = unwrap(await send("club_upgradelevel", {}, 5000));
                const newLevel = Number(res?.siege?.level);
                if (!newLevel || newLevel <= level) break; // 等级未提升视为不可再升
                const prevLevel = level;
                level = newLevel;
                upgradedCnt++;
                logMsg(`营地声望升级成功：Lv${prevLevel} → Lv${level}`, "success");
                await delay();
                await claimCurrentLevel();
              } catch (e) {
                logMsg(`营地声望升级停止：${e.message || "未知错误"}`);
                break;
              }
            }
            if (upgradedCnt > 0) {
              logMsg(`营地声望共升级 ${upgradedCnt} 级并领取对应等级奖励`);
            }
          };
          try {
            let freshInfo = fallbackInfo;
            try {
              freshInfo = unwrap(await send("club_getinfo", {}, 8000));
            } catch (e) {
              /* 拉取失败沿用传入的营地信息 */
            }
            const siege = freshInfo?.siege || fallbackInfo?.siege || {};
            const claimedMap = siege.taskClaimedMap || {};
            // taskClaimedMap 以服务端 "taskProgress" 参数为键（4~13），与领取 confId（1、5~13）不同：
            // 挑战任务 taskProgress=4 对应 confId=1，故需把 taskProgress 键映射为 confId 后再比较
            const claimedSet = new Set(
              Object.keys(claimedMap).map((k) => {
                const p = Number(k);
                return p === 4 ? 1 : p; // taskProgress 4(挑战3次) → confId 1
              }),
            );
            // 挑战次数奖励（confId 1）当日已确认未达标（服务端无法领取）时本地按已领取跳过，
            // 不再重复请求；营地挑战真正推进次数后会清除该记录重新尝试
            if (isCampChallengeClaimedSkip(tokenId)) claimedSet.add(1);
            let claimCnt = 0;
            for (const conf of CLAIM_CONF) {
              if (shouldStop.value) break;
              if (claimedSet.has(conf.id)) continue;
              try {
                await send("club_taskclaim", { confId: conf.id }, 5000);
                await delay();
                claimCnt++;
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 领取营地奖励成功：${conf.name}`,
                  type: "success",
                });
              } catch (e) {
                const errMsg = e.message || "";
                if (errMsg.includes("13000160") || errMsg.includes("200020")) {
                  // 13000160=奖励未达标；200020=未达标奖励无法领取（服务端统一业务码）
                  // 挑战次数奖励(confId 1)门槛通常高于当日可完成次数：未达标即本地记录为
                  // 按已领取跳过，今日后续执行不再重复请求/提示；挑战进度推进后自动清除记录
                  if (conf.id === 1) {
                    markCampChallengeNotMet(tokenId);
                    addLog({
                      time: new Date().toLocaleTimeString(),
                      message: `${token.name} 挑战次数奖励：未达标奖励无法领取，按已领取处理，今日不再重复尝试`,
                      type: "info",
                    });
                  } else {
                    addLog({
                      time: new Date().toLocaleTimeString(),
                      message: `${token.name} ${conf.name}：未达标奖励无法领取`,
                      type: "info",
                    });
                  }
                } else if (/2600040|2600080|2600060|2300280/.test(errMsg)) {
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} ${conf.name}：${errMsg}`,
                    type: "info",
                  });
                } else {
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 领取营地奖励 ${conf.id} 失败: ${errMsg}`,
                    type: "error",
                  });
                }
              }
            }
            if (claimCnt > 0) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 本轮共领取 ${claimCnt} 项营地奖励`,
                type: "success",
              });
            }

            // 3. 营地声望升级 + 等级奖励领取
            await claimSiegeLevelRewards(siege);

            // 4. 篝火抽奖（club_draw）不在这里执行：
            //    抽奖会消耗抽奖次数，已改为「营地奖励领取」的可选执行项（默认不勾选），
            //    需要时在批量日常/定时任务的「营地奖励领取」里勾选「篝火抽奖」再执行，
            //    营地挑战收场只负责领奖，不再自动抽奖。
          } catch (e) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 领取营地奖励阶段失败: ${e.message}`,
              type: "error",
            });
          }
        };

        // ---------- 1. 自身信息 ----------
        const roleInfo = unwrap(await send("role_getroleinfo", {}, 15000));
        const role = roleInfo?.role || {};
        let selfPower = Number(role.power || 0);
        let lordWeaponId = role.lordWeaponId || 0;
        const selfRedQuench = Number(role.redQuenchCnt || 0);
        let petUId = role.pet?.petUId || "";
        const passExpire = Number(role.statisticsTime?.["paid:car:s"] || 0);
        const hasPass = passExpire > Math.floor(Date.now() / 1000);
        const maxAttack = hasPass ? 15 : 10;
        const maxKill = hasPass ? 5 : 3;

        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 营地通行证${hasPass ? "有效" : "无效"}：上限 攻击${maxAttack}次 / 击败${maxKill}人，自身战力 ${fmtPower(selfPower)}，总红淬炼 ${selfRedQuench}`,
          type: "info",
        });

        // 营地挑战日检查
        const dayKey = String(new Date().getDay());
        if (!["2", "3", "4"].includes(dayKey)) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 今天不是营地挑战日（仅周二~周四），跳过`,
            type: "warning",
          });
          tokenStatus.value[tokenId] = "completed";
          return;
        }

        // ---------- 2. 营地信息（提前拉取：开局判断今日击杀任务是否已完成） ----------
        const now = new Date();
        const yymmdd =
          String(now.getFullYear() % 100).padStart(2, "0") +
          String(now.getMonth() + 1).padStart(2, "0") +
          String(now.getDate()).padStart(2, "0");
        const todayKey = yymmdd;
        const todayKeyFull = `${now.getFullYear()}${String(
          now.getMonth() + 1,
        ).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;

        const clubInfo = unwrap(await send("club_getinfo", {}, 8000));
        // 顺手记录当天成员篝火快照（面板与批量任务共用同一份基线）：
        // 成员今日篝火 = 当前累计 − 昨天收盘快照，服务端不下发，只能靠每天落一份快照
        try {
          resolveMemberToday(clubInfo?.club, tokenId);
        } catch (snapErr) {
          console.warn("[营地挑战] 记录成员篝火快照失败:", snapErr);
        }
        const oppoDay = clubInfo?.club?.oppoMap?.[dayKey];
        const defendersRaw = oppoDay?.defenders || {};

        // 并发黑名单键：按「星期 + 对阵营地」区分——同一天对阵同一敌方俱乐部的账号共享，
        // 不同敌方（legionId 不同）的节点编号互不影响
        const downedKey = `${dayKey}:${
          oppoDay?.legionId || clubInfo?.club?.legionId || tokenId
        }`;
        let downedNodes = campDownedMap.get(downedKey);
        if (!downedNodes) {
          downedNodes = new Set();
          campDownedMap.set(downedKey, downedNodes);
        }

        // 今日是否没有真人守军可挑战（不影响空投：空投打的是虚拟对手）
        const noDefenders = Object.keys(defendersRaw).length === 0;
        if (noDefenders) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 今日营地没有可挑战的真人对手`,
            type: "warning",
          });
        }

        // 今日已用次数与营地任务进度
        const siegeMap = clubInfo?.siege?.attackMap || {};
        const siegeToday = siegeMap[todayKey] || siegeMap[todayKeyFull] || {};
        let attackCnt = Number(siegeToday.attackCnt || 0);
        let killCnt = Number(siegeToday.aSuccessCnt || 0);
        // 挑战目标 = 通行证对应的击败上限（无通行证 3 杀 / 有效通行证 5 杀）。
        // 开局检测：今日击败已达上限 → 无需挑战直接领奖；
        // 仅挑战次数（10/15 次）用尽但击败未达标 → 跳过真人挑战，
        // 收尾阶段用空投补足击败数（空投不占用挑战次数，仅成功后计入成功击败次数）
        if (killCnt >= maxKill) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 开局检测：今日已击败 ${killCnt}/${maxKill}、攻击 ${attackCnt}/${maxAttack}，跳过挑战直接领奖`,
            type: "success",
          });
          await claimCampTaskRewards(clubInfo);
          tokenStatus.value[tokenId] = "completed";
          return;
        }
        if (attackCnt >= maxAttack) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 开局检测：今日挑战次数已用完（攻击 ${attackCnt}/${maxAttack}），但击败仍未达标（${killCnt}/${maxKill}），跳过真人挑战，收尾转空投补足（最多 ${CAMP_AIRDROP_MAX} 次，不占用挑战次数）`,
            type: "warning",
          });
        }

        // ---------- 出战阵容（与竞技场战斗相同的切换/还原逻辑） ----------
        let battleTeam = null;

        // 出战阵容来源：
        //  - peach：盐场蟠桃预设（读取账号设置"盐场蟠桃"的预设槽 1-6；配置为 0=跟随当前出战阵容时不切换）
        //  - arena：竞技场阵容（旧选项，仅兼容历史保存值）
        //  - 其它（current）：不切换，使用当前出战阵容
        let formationMode = "current";
        let targetTeamId = 1;
        let formationLabel = "当前阵容";
        if (settings.formation === "arena" || settings.formation === "peach") {
          const tokenSettings = loadSettings ? loadSettings(tokenId) || {} : {};
          const isPeach = settings.formation === "peach";
          const raw = isPeach
            ? Number(tokenSettings?.saltFieldPeachFormation || 0)
            : Number(tokenSettings?.arenaFormation || 1);
          if (isPeach && raw < 1) {
            // 盐场蟠桃预设 0 = 跟随当前出战阵容，无需切换
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 盐场蟠桃预设配置为跟随当前出战阵容（0），不切换阵容`,
              type: "info",
            });
          } else {
            formationMode = "switch";
            targetTeamId = raw < 1 || raw > 6 ? 1 : raw; // 非法值回退阵容 1
            formationLabel = `${isPeach ? "盐场蟠桃预设" : "竞技场阵容"}${targetTeamId}`;
          }
        }

        if (formationMode === "switch") {
          const teamId = targetTeamId;

          // 解析角色队伍数据（切换阵容响应 / 当前角色信息通用）
          const parseRoleTeam = (r) => {
            const bt = {};
            for (const [pos, hero] of Object.entries(r?.battleTeam || {})) {
              const hid = hero?.heroId ?? hero?.id;
              if (hid) bt[pos] = Number(hid);
            }
            return bt;
          };

          // 1. 读取当前阵容编号并记录（用于结束后还原）
          let currentFormation = null;
          try {
            const preset = unwrap(await send("presetteam_getinfo", {}, 8000));
            await delay();
            currentFormation = preset?.presetTeamInfo?.useTeamId;
            if (currentFormation != null)
              campOriginalFormation = Number(currentFormation) || currentFormation;
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 当前阵容: ${currentFormation}`,
              type: "info",
            });
          } catch (e) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 读取当前阵容失败: ${e.message}，将尝试强制切换`,
              type: "warning",
            });
          }

          // 2. 已是目标阵容则不切换，否则切换（失败则强制切换）
          if (currentFormation === teamId) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 当前已是${formationLabel}，无需切换`,
              type: "success",
            });
          } else {
            const applySaveResp = (saveResp) => {
              const newRole = saveResp?.role || {};
              const bt = parseRoleTeam(newRole);
              if (Object.keys(bt).length > 0) {
                battleTeam = bt;
                if (newRole.lordWeaponId != null)
                  lordWeaponId = Number(newRole.lordWeaponId);
                if (newRole.pet?.petUId) petUId = newRole.pet.petUId;
                if (newRole.power) selfPower = Number(newRole.power);
                return true;
              }
              return false;
            };

            let switchDone = false;
            try {
              switchDone = applySaveResp(
                await send("presetteam_saveteam", { teamId }, 8000),
              );
            } catch (e) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 切换${formationLabel}失败: ${e.message}，尝试强制切换`,
                type: "warning",
              });
            }
            if (!switchDone) {
              try {
                switchDone = applySaveResp(
                  await send("presetteam_saveteam", { teamId }, 8000),
                );
              } catch (e) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 强制切换也失败: ${e.message}，将使用当前阵容`,
                  type: "warning",
                });
              }
            }
            if (switchDone) {
              campFormationSwitched = true;
              await delay();
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 成功切换到${formationLabel}，切换后战力 ${fmtPower(selfPower)}`,
                type: "success",
              });
            }
          }
        }

        if (!battleTeam) {
          // 未切换（当前已是目标阵容）/ 不切换 / 切换失败兜底：使用当前阵容
          const bt = {};
          for (const [pos, hero] of Object.entries(role.battleTeam || {})) {
            const hid = hero?.heroId ?? hero?.id;
            if (hid) bt[pos] = Number(hid);
          }
          battleTeam = bt;
        }
        if (Object.keys(battleTeam).length === 0) {
          throw new Error("无法获取出战阵容");
        }
        const teamSetParams = { lordWeaponId, petUId, battleTeam };
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 出战阵容: ${Object.values(battleTeam).join(", ")}（${formationLabel}）`,
          type: "info",
        });

        // 构建防守者模型
        let defenders = {};
        const buildDefenders = (raw) => {
          const map = {};
          for (let node = 1; node <= 30; node++) {
            const d = raw[String(node)];
            if (!d || d.roleId == null) continue;
            const challengeCnt = Number(d.challengeCnt || 0);
            const failCnt = Number(d.failCnt || 0);
            const wins = challengeCnt - failCnt;
            map[node] = {
              nodeId: node,
              roleId: d.roleId,
              name: d.name || `节点${node}`,
              challengeCnt,
              failCnt,
              wins,
              attackable: wins < 5,
              roleType: campNodeRole(node),
              baseScore: campBaseScore(node),
              // 是否为镜像守军：同一玩家的重复布防（镜像节点），挑战时必须带 targetIsMirror 参数
              mirror: !!d.mirror,
            };
          }
          return map;
        };
        defenders = buildDefenders(defendersRaw);
        // 开局把已阵亡（被击败满 5 次）的节点广播给同场并发账号，
        // 避免其他账号基于旧快照继续选择该节点
        for (const d of Object.values(defenders)) {
          if (!d.attackable) downedNodes.add(d.nodeId);
        }
        // 挑战过程中是否已全量刷新过防守信息（只允许一次）
        let defendersRefreshed = false;

        const scoreOf = (def) => def.baseScore + campDiffBonus(def.wins);

        // ---------- 目标阵容信息（用于排除/畏首畏尾） ----------
        const targetTeamCache = {};
        // 对手阵容缓存 key：对手俱乐部id(或自身俱乐部id)+roleId+日期，同俱乐部账号共享，有效期1天
        const campCacheClubId =
          oppoDay?.legionId ||
          clubInfo?.club?.legionId ||
          clubInfo?.legionId ||
          "";
        const buildCampCacheKey = (def) =>
          `${campCacheClubId || "no-club"}:${def.roleId}:${todayKey}`;
        const fetchTargetTeam = async (def) => {
          if (targetTeamCache[def.nodeId]) return targetTeamCache[def.nodeId];
          const readCached = () => {
            try {
              const cache = loadTargetCache();
              const hit = cache[buildCampCacheKey(def)];
              if (
                hit &&
                hit.savedAt &&
                Date.now() - Number(hit.savedAt) < CAMP_TARGET_CACHE_TTL &&
                Array.isArray(hit.heroes) &&
                hit.heroes.length > 0
              ) {
                return {
                  power: Number(hit.power || 0),
                  redQuench: Number(hit.redQuench || 0),
                  heroes: hit.heroes.map((h) => ({
                    heroId: Number(h.heroId ?? h.id) || 0,
                    level: Number(h.level || 0),
                    star: Number(h.star || 0),
                    redQuenchCnt: Number(h.redQuenchCnt || 0),
                  })),
                };
              }
            } catch (e) {
              /* 忽略缓存读取错误 */
            }
            return null;
          };
          const hit = readCached();
          if (hit) {
            targetTeamCache[def.nodeId] = hit;
            return hit;
          }
          let data = { power: 0, redQuench: 0, heroes: [] };
          try {
            const resp = unwrap(
              await send(
                "club_gettargetteam",
                { targetId: def.roleId },
                5000,
              ),
            );
            const rbt = resp?.roleBattleTeam || {};
            const oppRole = rbt.role || {};
            const oppTeam = rbt.battleTeam || {};
            const heroes = Object.values(oppTeam).map((h) => ({
              heroId: Number(h.heroId ?? h.id),
              level: Number(h.level || 0),
              star: Number(h.star || 0),
              redQuenchCnt: Number(h.redQuenchCnt || 0),
            }));
            const redQuench = heroes.reduce((s, h) => s + h.redQuenchCnt, 0);
            data = {
              power: Number(oppRole.power || 0),
              redQuench,
              heroes,
            };
            // 写回浏览器缓存（同俱乐部通用，1天过期；顺便清理过期条目防止无限膨胀）
            if (data.heroes.length > 0 && campCacheClubId) {
              try {
                const cache = loadTargetCache();
                const key = buildCampCacheKey(def);
                cache[key] = {
                  savedAt: Date.now(),
                  power: data.power,
                  redQuench: data.redQuench,
                  heroes: data.heroes,
                };
                const cutoff = Date.now() - 2 * CAMP_TARGET_CACHE_TTL;
                for (const k of Object.keys(cache)) {
                  if (cache[k]?.savedAt && cache[k].savedAt < cutoff) {
                    delete cache[k];
                  }
                }
                saveTargetCache(cache);
              } catch (e) {
                /* 缓存写入失败不影响主流程 */
              }
            }
          } catch (e) {
            data = { power: 0, redQuench: 0, heroes: [], error: e.message };
          }
          targetTeamCache[def.nodeId] = data;
          return data;
        };

        // 排除阵容：命中已勾选阵容且该阵容所需武将全部 30 星才生效（防止对手刻意降级绕过）
        const lineupExcluded = (team) => {
          if (!settings.excludeLineups || settings.excludeLineups.length === 0)
            return null;
          const heroMap = {};
          for (const h of team.heroes) heroMap[h.heroId] = h;
          const has = (id) => !!heroMap[id];
          for (const rule of LINEUP_RULES) {
            if (!settings.excludeLineups.includes(rule.name)) continue;
            if (rule.required && !rule.required.every(has)) continue;
            if (rule.forbidden && rule.forbidden.some(has)) continue;
            if (
              rule.oneOf &&
              !rule.oneOf.every((group) => group.some(has))
            )
              continue;
            // 参与判定的武将（必需 + 各 oneOf 组命中）均需满级(6000)
            const checkIds = [...(rule.required || [])];
            if (rule.oneOf) {
              for (const group of rule.oneOf) {
                const hit = group.find(has);
                if (hit) checkIds.push(hit);
              }
            }
            const allMax = checkIds.every(
              (id) => (heroMap[id]?.star || 0) >= 30,
            );
            if (allMax) return rule.name;
          }
          return null;
        };

        // 畏首畏尾（开关关闭则不跳过任何对手）
        const tooStrongReason = (team) => {
          if (settings.cowardEnabled === false) return null;
          const pr = Number(settings.powerRatio) || 1.0;
          const qr = Number(settings.quenchRatio) || 1.0;
          if (team.power > 0 && selfPower > 0 && team.power >= selfPower * pr)
            return "战力";
          if (
            team.redQuench > 0 &&
            selfRedQuench > 0 &&
            team.redQuench >= selfRedQuench * qr
          )
            return "红淬炼";
          return null;
        };

        // 目标筛选（挑战奖励优先时生效）
        const passesTargetFilter = (def) => {
          if (settings.strategy !== "rewardFirst") return true;
          const f = settings.targetFilter || "none";
          if (f === "none") return true;
          const isCmdGen = def.roleType !== "vanguard";
          const isHardHell = def.wins === 3 || def.wins === 4;
          if (f === "commanderGeneral") return isCmdGen;
          if (f === "hardHell") return isHardHell;
          if (f === "both") return isCmdGen || isHardHell;
          return true;
        };

        // 按策略排序候选（分数从大到小，同分随机；清空区域优先先锁定区域）。
        // skipRegionLock=true 时忽略区域锁定，返回全营地候选（跨区域/最弱兜底用）
        const orderedCandidates = (
          abandoned,
          skipRegionLock = false,
          ignoreTargetFilter = false,
        ) => {
          let list = Object.values(defenders).filter(
            (d) =>
              d.attackable &&
              !downedNodes.has(d.nodeId) &&
              !abandoned.has(d.nodeId) &&
              (ignoreTargetFilter || passesTargetFilter(d)),
          );

          if (settings.strategy === "clearArea" && !skipRegionLock) {
            // 指定优先清空区域（上/中/下）：只要该区(全量守军中)仍有"未击败且通过目标筛选"的守军，
            // 就始终锁定该区集中清空。基于全量 defenders 判定，不受瞬时不可攻击/并发已击败/软跳过影响，
            // 避免"还没清完指定区域就跳到其他区域"；真正清空后才回落自动选剩余最少区域。
            let chosen = CAMP_REGION_FIRST_INDEX[settings.regionFirst] ?? -1;
            const specChosen = chosen >= 0 && specRegionHasWork(chosen);
            if (!specChosen) chosen = -1;
            // ✅ 始终基于全量 defenders 计算各区剩余可击败数：既供"自动选剩余最少区"使用，
            //    也供下方日志展示。原代码只在 chosen<0 分支内定义 regionRemain，
            //    导致指定优先区域(specChosen=true)时该变量未定义、引用即抛 ReferenceError。
            const regionRemain = [0, 0, 0];
            for (const d of list) {
              regionRemain[campNodeRegion(d.nodeId)] += 5 - d.wins;
            }
            if (chosen < 0) {
              let min = Infinity;
              // 剩余相同时优先下区，其次中区，最后上区
              for (const r of [2, 1, 0]) {
                if (regionRemain[r] > 0 && regionRemain[r] < min) {
                  min = regionRemain[r];
                  chosen = r;
                }
              }
            }
            if (chosen >= 0) {
              list = list.filter((d) => campNodeRegion(d.nodeId) === chosen);
              // 仅锁定区域变化时打印，避免每次选目标重复刷屏
              if (chosen !== lastLockedRegion) {
                lastLockedRegion = chosen;
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 清空区域优先：${
                    specChosen
                      ? `指定优先清空${CAMP_REGION_LABEL[chosen]}区`
                      : `锁定${CAMP_REGION_LABEL[chosen]}区`
                  }（剩余可击败 ${regionRemain[chosen]}）`,
                  type: "info",
                });
              }
            }
          }

          list.sort((a, b) => scoreOf(b) - scoreOf(a));
          // 同分随机
          const shuffled = [];
          let i = 0;
          while (i < list.length) {
            let j = i;
            while (j < list.length && scoreOf(list[j]) === scoreOf(list[i]))
              j++;
            const grp = list.slice(i, j);
            for (let k = grp.length - 1; k > 0; k--) {
              const x = Math.floor(Math.random() * (k + 1));
              [grp[k], grp[x]] = [grp[x], grp[k]];
            }
            shuffled.push(...grp);
            i = j;
          }
          return shuffled;
        };

        const abandoned = new Set();
        const failStreak = {};
        // 已提示过"仅剩唯一可挑战守军"的节点（避免反复告警）
        const soleFightWarning = new Set();
        // 软跳过：命中排除阵容/畏首畏尾的守军，本轮任务内不再反复判断（避免重复日志/请求）
        const softSkip = new Set();
        // 清空区域最近一次锁定的区域（仅锁定变化时打印，避免每轮刷屏）
        let lastLockedRegion = -1;
        // 指定优先区域是否还有"未击败(wins<5)且通过目标筛选、且本账号未放弃"的守军：
        // 基于全量 defenders 判定，不受瞬时不可攻击/并发已击败/软跳过影响，
        // 用于让「清空区域优先+指定上/下区」在真正清空前不跳到其他区域
        const specRegionHasWork = (regionIdx) =>
          Object.values(defenders).some(
            (d) =>
              campNodeRegion(d.nodeId) === regionIdx &&
              d.wins < 5 &&
              passesTargetFilter(d) &&
              !abandoned.has(d.nodeId),
          );
        // 同一守军挑战请求连续失败/无响应的重试上限（网络抖动或服务器偶发错误时重试，
        // 超过上限说明该守军状态已变化，放弃换下一个，不再直接中断整个任务）
        const MAX_REQUEST_RETRY = 3;
        const requestFail = {};
        // 除指定节点外，是否还有其他可挑战（可攻击、未被放弃、未被同场账号标记阵亡、通过目标筛选）的守军
        const hasOtherFightableTarget = (exceptNodeId) =>
          Object.values(defenders).some(
            (d) =>
              d.nodeId !== exceptNodeId &&
              d.attackable &&
              !downedNodes.has(d.nodeId) &&
              !abandoned.has(d.nodeId) &&
              passesTargetFilter(d),
          );

        // 营地防守信息可能在挑战过程中变化（守军被击倒/换防）：
        // 找不到可挑战目标时全量刷新一次，并重置会话内选择状态
        const refreshDefenders = async () => {
          if (defendersRefreshed) return false;
          defendersRefreshed = true;
          try {
            const fresh = unwrap(await send("club_getinfo", {}, 8000));
            await delay();
            const freshRaw = fresh?.club?.oppoMap?.[dayKey]?.defenders || {};
            if (Object.keys(freshRaw).length === 0) return false;
            defenders = buildDefenders(freshRaw);
            // 以服务器最新数据为准重建并发黑名单：清除刷新前可能已过期的阵亡标记，
            // 仅保留新快照中确实已阵亡（击败满 5 次）的节点
            downedNodes.clear();
            for (const d of Object.values(defenders)) {
              if (!d.attackable) downedNodes.add(d.nodeId);
            }
            abandoned.clear();
            for (const k of Object.keys(failStreak)) delete failStreak[k];
            soleFightWarning.clear();
            softSkip.clear();
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 已重新拉取营地防守信息：当前可挑战守军 ${
                Object.values(defenders).filter((d) => d.attackable).length
              } 人`,
              type: "info",
            });
            return true;
          } catch (e) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 刷新营地防守信息失败: ${e.message}`,
              type: "warning",
            });
            return false;
          }
        };

        // 判断单个守军是否"合适"：命中排除阵容/畏首畏尾返回原因，合适返回 null
        const unsuitableReason = (team) => {
          const excl = lineupExcluded(team);
          if (excl) return `命中排除阵容[${excl}]`;
          const strong = tooStrongReason(team);
          if (strong)
            return `对手${strong}过高（战力${fmtPower(team.power)}，红淬${team.redQuench}）`;
          return null;
        };

        // 按给定候选顺序返回第一个"合适"目标；被排除/畏首畏尾跳过的守军
        // 加入 softSkip，本轮任务后续不再反复判断（避免重复日志与重复拉取）
        const pickSuitable = async (list, logSkip) => {
          for (const def of list) {
            if (softSkip.has(def.nodeId)) continue;
            const team = await fetchTargetTeam(def);
            const reason = unsuitableReason(team);
            if (reason) {
              softSkip.add(def.nodeId);
              if (logSkip) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 跳过 ${def.name}(节点${def.nodeId})：${reason}`,
                  type: "info",
                });
              }
              continue;
            }
            return { def, team };
          }
          return null;
        };

        const selectTarget = async (applyFilters) => {
          const candidates = orderedCandidates(abandoned);
          if (candidates.length === 0) return null;

          if (applyFilters) {
            // ① 当前候选（清空区域时为锁定区域）里找第一个"合适"目标
            const hit1 = await pickSuitable(candidates, true);
            if (hit1) return hit1;

            // ② 清空区域策略：锁定区域内没有合适目标
            if (settings.strategy === "clearArea") {
              const specIdx = CAMP_REGION_FIRST_INDEX[settings.regionFirst] ?? -1;
              if (specIdx >= 0 && specRegionHasWork(specIdx)) {
                // 指定区域尚有未击败守军：不在其他区域挑战，返回 wait 让主循环
                // 刷新后重试本区域，避免"指定区域没清完就跳到其他区域"
                return { wait: true };
              }
              const hit2 = await pickSuitable(
                orderedCandidates(abandoned, true),
                true,
              );
              if (hit2) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 锁定区域无合适对手，改在其他区域挑战 ${hit2.def.name}(节点${hit2.def.nodeId})`,
                  type: "info",
                });
                return hit2;
              }
            }

            // ③ 全营地仍无合适目标 → 挑战力/红淬最低（最弱）的守军
            const globalList = orderedCandidates(abandoned, true);
            let weakest = null;
            for (const def of globalList) {
              const team = await fetchTargetTeam(def);
              if (team?.error) continue; // 阵容获取失败的不作为"最弱"候选
              const power = Number(team.power || 0);
              const quench = Number(team.redQuench || 0);
              if (
                !weakest ||
                power < weakest.power ||
                (power === weakest.power && quench < weakest.quench)
              ) {
                weakest = { def, team, power, quench };
              }
            }
            if (weakest) {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 按排除/畏首畏尾均无合适对手，改挑战最弱守军 ${weakest.def.name}(节点${weakest.def.nodeId})（战力${fmtPower(weakest.power)}，红淬${weakest.quench}）`,
                type: "warning",
              });
              // 最弱守军若仍超过畏首畏尾强度阈值 → 说明营地可打的真人都强于自身，
              // 交给主循环按 behavior 决定（airdrop 保底 / pause 领奖 / useAll 硬打）
              const weakestTooStrong = !!tooStrongReason(weakest.team);
              return {
                def: weakest.def,
                team: weakest.team,
                weakestTooStrong,
              };
            }
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 按排除/畏首畏尾筛选后无对手，忽略这些条件重新选择`,
              type: "warning",
            });
          }

          const def = candidates[0];
          const team = await fetchTargetTeam(def);
          return { def, team };
        };

        const syncCounts = (resp) => {
          const am = resp?.siege?.attackMap || {};
          const t = am[todayKey] || am[todayKeyFull];
          if (t) {
            if (t.attackCnt != null) attackCnt = Number(t.attackCnt);
            if (t.aSuccessCnt != null) killCnt = Number(t.aSuccessCnt);
          }
        };
        // 空投专用：空投不占用挑战次数（attackCnt 不变），
        // 仅成功后由服务端累加「成功击败次数」（aSuccessCnt）
        const syncCountsAirdrop = (resp) => {
          const am = resp?.siege?.attackMap || {};
          const t = am[todayKey] || am[todayKeyFull];
          if (t && t.aSuccessCnt != null) killCnt = Number(t.aSuccessCnt);
        };
        const syncDefender = (resp, nodeId) => {
          const upd =
            resp?.club?.oppoMap?.[dayKey]?.defenders?.[String(nodeId)];
          const def = defenders[nodeId];
          if (upd && def) {
            if (upd.challengeCnt != null)
              def.challengeCnt = Number(upd.challengeCnt);
            if (upd.failCnt != null) def.failCnt = Number(upd.failCnt);
            if (upd.mirror != null) def.mirror = !!upd.mirror;
            def.wins = def.challengeCnt - def.failCnt;
            def.attackable = def.wins < 5;
            // 该守军已被击败至阵亡：广播给同场并发账号，避免继续挑战
            if (!def.attackable) downedNodes.add(def.nodeId);
            return true;
          }
          return false;
        };
        const isWinResp = (resp) => {
          if (Array.isArray(resp?.reward) && resp.reward.length > 0) return true;
          if (resp?.battleData?.result?.isWin === true) return true;
          return false;
        };

        // 本账号今日已发起的空投次数（每日上限 3 次，与真人挑战次数互不影响）
        let airdropUsed = 0;

        // 空投（挑战虚拟对手，保底必胜）：
        //  - 不占用每日挑战次数（10/15 次的 attackCnt），仅成功后计入成功击败次数
        //  - 每日上限 3 次，作为真人挑战（守卫）打不满击败数时的收尾补足手段
        const doAirdrop = async (reason) => {
          if (killCnt >= maxKill) return;
          if (airdropUsed >= CAMP_AIRDROP_MAX) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 今日空投挑战次数已用完（${airdropUsed}/${CAMP_AIRDROP_MAX}），跳过`,
              type: "info",
            });
            return;
          }
          if (reason) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} ${reason}，转空投挑战虚拟对手（最多 ${CAMP_AIRDROP_MAX} 次，不占用挑战次数）`,
              type: "warning",
            });
          }
          let guard = 0;
          while (
            !shouldStop.value &&
            killCnt < maxKill &&
            airdropUsed < CAMP_AIRDROP_MAX &&
            guard < 10
          ) {
            guard++;
            try {
              const resp = unwrap(
                await send(
                  "club_attackmonster",
                  { useItem: false, teamSetParams },
                  8000,
                ),
              );
              await delay();
              airdropUsed += 1;
              // 空投不占挑战次数：只同步成功击败次数（成功后服务端才 +1）
              syncCountsAirdrop(resp);
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 空投挑战 ${airdropUsed}/${CAMP_AIRDROP_MAX} 完成（击败 ${killCnt}/${maxKill}，挑战次数 ${attackCnt}/${maxAttack} 不变）`,
                type: "success",
              });
            } catch (e) {
              // 13000030=当前营地未报名，无法进行挑战：所有挑战（真人/空投）都会被拒，
              // 重试/换目标无意义，抛出以终止该账号的整个挑战流程
              if (String(e?.message || "").includes("13000030")) {
                throw new Error(
                  "当前营地未报名，无法挑战，请先执行「营地报名」（13000030）",
                );
              }
              // 2600040=挑战次数已用完：空投每日上限 3 次已打满（服务端计数为准）
              if (String(e?.message || "").includes("2600040")) {
                airdropUsed = CAMP_AIRDROP_MAX;
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 今日空投挑战次数已用完（2600040）`,
                  type: "info",
                });
                break;
              }
              // 2300280=活动未开放/暂不可挑战，重试无意义
              if (String(e?.message || "").includes("2300280")) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 空投挑战未开放或暂不可挑战（2300280）`,
                  type: "info",
                });
                break;
              }
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 空投挑战失败: ${e.message}`,
                type: "error",
              });
              break;
            }
          }
        };

        // 「挑战奖励优先」专用分阶段保底流程（畏首畏尾/屡战屡败/无失败余地判定均不参与）：
        //  阶段A 按挑战奖励积分从高到低强制挑战真人（不限对手强弱），每次失败即放弃该守军
        //        换下一个，累计真人失败达到 maxAttack-6（无通行证10次→4、有通行证15次→9）后停止硬打；
        //  阶段B 改挑全营红淬炼/战力最低的守军冲击杀（最容易赢的补击败数），
        //        名额用尽但仍有挑战次数时继续挑下一个最弱守军，直到次数打满；
        //  收尾 真人挑战次数用尽/提前收手后仍未打满击败 → 空投补足
        //        （空投不占用挑战次数，仅成功后计入成功击败次数，上限 3 次）。
        const runRewardFirstFlow = async () => {
          const forceFailLimit = Math.max(1, maxAttack - 6);
          let phase = "force"; // force硬打高分真人 | weakest挑最弱守军
          let forceFails = 0;
          let weakestLeft = 3;
          const weakestTried = new Set(); // 保底阶段打输过的守军（换次弱）
          let guard = 0;
          let fallbackNotified = false; // 放开目标筛选的提示只打一次，避免刷屏

          // 挑全营最弱守军：忽略目标筛选，仍尊重「排除阵容」；取不到阵容的不参与
          const pickWeakest = async () => {
            let best = null;
            for (const def of Object.values(defenders)) {
              if (!def.attackable) continue;
              if (downedNodes.has(def.nodeId)) continue;
              if (abandoned.has(def.nodeId)) continue;
              if (weakestTried.has(def.nodeId)) continue;
              const team = await fetchTargetTeam(def);
              if (team?.error) continue;
              if (lineupExcluded(team)) {
                softSkip.add(def.nodeId);
                continue;
              }
              const power = Number(team.power || 0);
              const quench = Number(team.redQuench || 0);
              if (
                !best ||
                power < best.power ||
                (power === best.power && quench < best.quench)
              ) {
                best = { def, team, power, quench };
              }
            }
            return best;
          };

          while (
            !shouldStop.value &&
            killCnt < maxKill &&
            attackCnt < maxAttack &&
            guard < 60
          ) {
            guard++;
            let target = null;
            const defName = () =>
              target
                ? `${target.def.name}(节点${target.def.nodeId}·${campRoleLabel(target.def.roleType)}·${campDiffLabel(target.def.wins)}·积分${scoreOf(target.def)})`
                : "";

            if (phase === "force") {
              // 阶段A：不畏首畏尾"强制打"真人守军——先尊重「目标筛选」挑范围内高分目标；
              // 若筛选范围内已无人（目标全被击倒/全被排除），放开难度/类型限制，
              // 继续按奖励积分硬打剩余全部真人，杜绝"营地还有大量守军却提前转空投"。
              const pickFirst = async (list) => {
                for (const def of list) {
                  if (softSkip.has(def.nodeId)) continue;
                  const team = await fetchTargetTeam(def);
                  if (lineupExcluded(team)) {
                    softSkip.add(def.nodeId);
                    continue;
                  }
                  return { def, team };
                }
                return null;
              };
              target = await pickFirst(orderedCandidates(abandoned));
              if (!target) {
                target = await pickFirst(
                  orderedCandidates(abandoned, false, true),
                );
                if (target && !fallbackNotified) {
                  fallbackNotified = true;
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 目标筛选范围内已无可挑战守军，改按奖励积分硬打剩余全部真人（难度不限）`,
                    type: "info",
                  });
                }
              }
              if (!target && !defendersRefreshed) {
                if (await refreshDefenders()) continue;
              }
              if (!target) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 营地已无可挑战的真人守军（刷新后仍无），剩余次数转空投`,
                  type: "warning",
                });
                break;
              }
            } else {
              // 阶段B：打全营最弱守军冲击杀
              const weakest = await pickWeakest();
              if (!weakest) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 没有可挑战的更弱守军，剩余次数转空投`,
                  type: "warning",
                });
                break;
              }
              target = { def: weakest.def, team: weakest.team };
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 改挑最弱守军 ${weakest.def.name}(节点${weakest.def.nodeId})（战力${fmtPower(weakest.power)}，红淬${weakest.quench}），保底阶段剩余 ${weakestLeft} 次`,
                type: "warning",
              });
            }

            const def = target.def;
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} ${
                phase === "weakest" ? "保底" : "强攻"
              }挑战 ${defName()} 战力${fmtPower(target.team.power)} 红淬${target.team.redQuench}`,
              type: "info",
            });

            let resp = null;
            try {
              resp = unwrap(
                await send(
                  "club_attack",
                  {
                    nodeId: def.nodeId,
                    targetId: def.roleId,
                    targetIsMirror: !!def.mirror,
                    challengeCnt: def.challengeCnt,
                    failCnt: def.failCnt,
                    useItem: false,
                    teamSetParams,
                  },
                  10000,
                ),
              );
            } catch (e) {
              // 13000030=当前营地未报名，无法进行挑战：真人/空投挑战都会被服务端拒绝，
              // 重试与换目标均无意义，抛出以终止该账号的整个挑战流程
              if (String(e?.message || "").includes("13000030")) {
                throw new Error(
                  "当前营地未报名，无法挑战，请先执行「营地报名」（13000030）",
                );
              }
              // 已被击败/不可挑战：放弃该守军，换下一个
              if (String(e?.message || "").includes("13000070")) {
                delete requestFail[def.nodeId];
                def.wins = Math.max(def.wins, 5);
                def.attackable = false;
                downedNodes.add(def.nodeId);
                abandoned.add(def.nodeId);
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} ${def.name}(节点${def.nodeId}) 已被击败或当前不可挑战(13000070)，放弃并重新选择`,
                  type: "warning",
                });
                await delay();
                continue;
              }
              requestFail[def.nodeId] = (requestFail[def.nodeId] || 0) + 1;
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 挑战 ${def.name} 请求失败(${requestFail[def.nodeId]}/${MAX_REQUEST_RETRY}): ${e.message}`,
                type: "error",
              });
              if (requestFail[def.nodeId] >= MAX_REQUEST_RETRY) {
                delete requestFail[def.nodeId];
                abandoned.add(def.nodeId);
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 挑战 ${def.name} 连续请求失败 ${MAX_REQUEST_RETRY} 次，放弃该守军并重新选择`,
                  type: "warning",
                });
              }
              await delay();
              continue;
            }
            await delay();
            if (!resp) {
              requestFail[def.nodeId] = (requestFail[def.nodeId] || 0) + 1;
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 挑战 ${def.name} 无响应(${requestFail[def.nodeId]}/${MAX_REQUEST_RETRY})`,
                type: "error",
              });
              if (requestFail[def.nodeId] >= MAX_REQUEST_RETRY) {
                delete requestFail[def.nodeId];
                abandoned.add(def.nodeId);
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 挑战 ${def.name} 连续无响应 ${MAX_REQUEST_RETRY} 次，放弃该守军并重新选择`,
                  type: "warning",
                });
              }
              continue;
            }

            syncCounts(resp);
            clearCampChallengeNotMet(tokenId);
            // 真实发起一次有效挑战（无论胜负）：保底阶段名额 -1，最多打 3 次
            if (phase === "weakest") weakestLeft--;
            const defSynced = syncDefender(resp, def.nodeId);
            const win = isWinResp(resp);

            if (win) {
              delete requestFail[def.nodeId];
              if (!defSynced && def.wins < 5) {
                def.wins += 1;
                def.attackable = def.wins < 5;
              }
              if (!def.attackable) downedNodes.add(def.nodeId);
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 胜利：击败守军 ${def.name}（击败 ${killCnt}/${maxKill}，攻击 ${attackCnt}/${maxAttack}）`,
                type: "success",
              });
              if (killCnt >= maxKill) break;
              // 保底名额用尽仍未打满：仍有挑战次数就继续挑下一个最弱守军
              // （空投不占挑战次数，收尾统一空投补足，无需提前空投）
              if (phase === "weakest" && weakestLeft <= 0) {
                if (attackCnt >= maxAttack) break;
                weakestLeft = 3;
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 保底 3 次仍未打满击败，继续挑下一个最弱守军（挑战次数 ${attackCnt}/${maxAttack}）`,
                  type: "warning",
                });
              }
              // 未打满继续挑战（高分目标可能再次入选，直到被击败至阵亡）
            } else {
              delete requestFail[def.nodeId];
              if (phase === "force") {
                forceFails++;
                abandoned.add(def.nodeId); // 打输即放弃该守军，强制轮换不同真人
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 失败：挑战守军 ${def.name}（真人累计失败 ${forceFails}/${forceFailLimit}）`,
                  type: "error",
                });
                if (forceFails >= forceFailLimit) {
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 真人挑战累计失败 ${forceFails} 次，停止硬打，改挑红淬/战力最低守军冲击杀（最多3次）`,
                    type: "warning",
                  });
                  phase = "weakest";
                }
              } else {
                weakestTried.add(def.nodeId);
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 失败：保底最弱守军 ${def.name}（保底阶段剩余 ${weakestLeft} 次）`,
                  type: "error",
                });
                if (weakestLeft <= 0) {
                  if (attackCnt >= maxAttack) break;
                  weakestLeft = 3;
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 保底 3 次仍未打满击败，继续挑下一个最弱守军（挑战次数 ${attackCnt}/${maxAttack}）`,
                    type: "warning",
                  });
                }
              }
            }
          }

          // 阶段C（空投补足）已改为全流程收尾统一处理：
          // 真人挑战次数用尽/提前收手后仍未打满击败数，再用最多 3 次空投补足
          // （空投不占用挑战次数，仅成功后计入成功击败次数）
        };

        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 今日已攻击 ${attackCnt}/${maxAttack}，已击败 ${killCnt}/${maxKill}`,
          type: "info",
        });

        if (settings.strategy === "airdropOnly") {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 策略：仅空投（挑战虚拟对手）`,
            type: "info",
          });
          await doAirdrop();
        } else if (killCnt >= maxKill || attackCnt >= maxAttack || noDefenders) {
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} ${
              noDefenders
                ? "今日无可挑战的真人守军"
                : "已达今日挑战次数上限"
            }，跳过真人挑战`,
            type: "info",
          });
        } else if (settings.strategy === "rewardFirst") {
          // 「挑战奖励优先」走上方 runRewardFirstFlow 分阶段保底：
          // 阶段A 硬打高分真人（不畏首畏尾），累计真人失败达到上限后停打；
          // 阶段B 改挑全营红淬/战力最低守军（名额用尽且仍有挑战次数则继续挑下一个）；
          // 收尾 仍未打满击败数则用最多 3 次空投补足（空投不占用挑战次数）。
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 策略：挑战奖励优先（先硬打真人，累计失败 ${Math.max(1, maxAttack - 6)} 次后转最弱守军，收尾空投补足）`,
            type: "info",
          });
          await runRewardFirstFlow();
        } else {
          const regionIdx = CAMP_REGION_FIRST_INDEX[settings.regionFirst] ?? -1;
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 策略：清空区域优先${
              regionIdx >= 0 ? `（指定优先清空${CAMP_REGION_LABEL[regionIdx]}区）` : ""
            }`,
            type: "info",
          });

          let guard = 0;
          let current = null; // 当前目标（失败未达上限时保持连续挑战同一对手）
          let regionWaitGuard = 0; // 指定区域未清空时原地重试计数（防死等）
          // 指定区域长时间无进展（守军始终不可挑战）时，放弃该区域剩余守军、
          // 转去挑战其他区域的守军。达到该次数即转移（避免一直循环重试本区域）
          const MAX_REGION_WAIT = 10;
          let noMarginNotified = false; // 「无失败余地」提示只打一次，避免刷屏
          while (
            !shouldStop.value &&
            attackCnt < maxAttack &&
            killCnt < maxKill &&
            guard < 60
          ) {
            guard++;
            if (!current) {
              current = await selectTarget(true);
              // 指定区域尚未清空且当前无合适目标：原地等待/刷新后重试本区域，不跳到其他区域
              if (current && current.wait) {
                if (++regionWaitGuard >= MAX_REGION_WAIT) {
                  // 长时间无进展：放弃指定区域剩余未击败守军，回落到其他区域继续
                  const specIdx = CAMP_REGION_FIRST_INDEX[settings.regionFirst] ?? -1;
                  if (specIdx >= 0) {
                    for (const d of Object.values(defenders)) {
                      if (
                        campNodeRegion(d.nodeId) === specIdx &&
                        d.wins < 5 &&
                        passesTargetFilter(d)
                      ) {
                        abandoned.add(d.nodeId);
                      }
                    }
                    addLog({
                      time: new Date().toLocaleTimeString(),
                      message: `${token.name} 指定${CAMP_REGION_LABEL[specIdx]}区长时间无进展，放弃剩余守军并转其他区域`,
                      type: "warning",
                    });
                  }
                  regionWaitGuard = 0;
                  current = null;
                  await delay();
                  continue;
                }
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 指定区域尚未清空，等待守军可挑战后重试本区域`,
                  type: "info",
                });
                if (!defendersRefreshed) await refreshDefenders();
                current = null;
                await delay();
                continue;
              }
              // 暂时没有候选：防守信息可能已变化（守军被击倒/换防），先全量刷新一次再试
              if (!current && !defendersRefreshed) {
                if (await refreshDefenders()) {
                  current = await selectTarget(true);
                }
              }
              if (!current) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 没有可挑战的真人对手`,
                  type: "warning",
                });
                break;
              }
              regionWaitGuard = 0;
              if (
                current.weakestTooStrong &&
                settings.behavior === "airdrop"
              ) {
                // 畏首畏尾筛选后营地已无「合适」目标（可挑战真人都高于阈值）且行为=空投：
                // 与「挑战奖励优先」保持一致的分阶段保底——不再因最弱守军连败
                // maxConsecutiveFail 次就提前空投收场，而是转入 runRewardFirstFlow：
                // 先按奖励积分强制轮换剩余真人（畏首畏尾不再设限，累计失败预算
                // maxAttack-6），再挑全营最弱守军≤3 次，剩余攻击次数一律留到最后
                // 空投补足——杜绝「攻击次数还很多却先把每日 3 次空投用完就停」
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 畏首畏尾范围内已无合适真人，转入「挑战奖励优先」式分阶段保底：先轮流硬打剩余真人守军，最后保留次数空投补足`,
                  type: "warning",
                });
                await runRewardFirstFlow();
                break;
              }
              if (current.weakestTooStrong) {
                // 纸面判断：全营地可挑战的真人都强于畏首畏尾阈值（大多打不过）。
                // pause/useAll 不再直接转空投/暂停收场——胜负存在临场波动，先给最弱守军
                // maxConsecutiveFail 次实战机会；连败到上限仍赢不了时，
                // 由下方失败分支按行为设置收尾（airdrop 空投补击败数 / pause 暂停领奖）
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 可挑战的真人守军均高于畏首畏尾阈值，先试打最弱守军 ${current.def.name}(节点${current.def.nodeId})，连败${settings.maxConsecutiveFail}次赢不了再按行为处理`,
                  type: "warning",
                });
              }
              const newDef = current.def;
              const newTeam = current.team;
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 挑战 ${newDef.name}（节点${newDef.nodeId}·${campRoleLabel(newDef.roleType)}·${campDiffLabel(newDef.wins)}·积分${scoreOf(newDef)}）战力${fmtPower(newTeam.power)} 红淬${newTeam.redQuench}`,
                type: "info",
              });
            } else {
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 继续挑战 ${current.def.name}（连续失败 ${failStreak[current.def.nodeId] || 0}/${settings.maxConsecutiveFail}）`,
                type: "info",
              });
            }

            const def = current.def;

            let resp = null;
            try {
              resp = unwrap(
                await send(
                  "club_attack",
                  {
                    nodeId: def.nodeId,
                    targetId: def.roleId,
                    targetIsMirror: !!def.mirror,
                    challengeCnt: def.challengeCnt,
                    failCnt: def.failCnt,
                    useItem: false,
                    teamSetParams,
                  },
                  10000,
                ),
              );
            } catch (e) {
              // 13000030=当前营地未报名，无法进行挑战：真人/空投挑战都会被服务端拒绝，
              // 重试与换目标均无意义，抛出以终止该账号的整个挑战流程
              if (String(e?.message || "").includes("13000030")) {
                throw new Error(
                  "当前营地未报名，无法挑战，请先执行「营地报名」（13000030）",
                );
              }
              // 服务器业务拒绝 13000070：该守军已被击败至阵亡/当前不可挑战（批量并发时
              // 常见——其他账号已把该守军击败满 5 次）。重试无意义，立即放弃该守军并
              // 广播给同场账号，换下一个目标继续，不再当网络错误重复重试刷屏
              if (String(e?.message || "").includes("13000070")) {
                delete requestFail[def.nodeId];
                def.wins = Math.max(def.wins, 5);
                def.attackable = false;
                downedNodes.add(def.nodeId);
                current = null;
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} ${def.name}(节点${def.nodeId}) 已被击败或当前不可挑战(13000070)，放弃该守军并重新选择目标`,
                  type: "warning",
                });
                await delay();
                continue;
              }
              requestFail[def.nodeId] = (requestFail[def.nodeId] || 0) + 1;
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 挑战 ${def.name} 请求失败(${requestFail[def.nodeId]}/${MAX_REQUEST_RETRY}): ${e.message}`,
                type: "error",
              });
              if (requestFail[def.nodeId] >= MAX_REQUEST_RETRY) {
                // 连续多次请求失败：大概率该守军状态已变化（被击倒/换防等），
                // 放弃当前守军，重新选下一个目标继续，而不是中断整个任务
                delete requestFail[def.nodeId];
                abandoned.add(def.nodeId);
                current = null;
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 挑战 ${def.name} 连续请求失败 ${MAX_REQUEST_RETRY} 次，放弃该守军并重新选择`,
                  type: "warning",
                });
              }
              await delay();
              continue;
            }
            await delay();
            if (!resp) {
              requestFail[def.nodeId] = (requestFail[def.nodeId] || 0) + 1;
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 挑战 ${def.name} 无响应(${requestFail[def.nodeId]}/${MAX_REQUEST_RETRY})`,
                type: "error",
              });
              if (requestFail[def.nodeId] >= MAX_REQUEST_RETRY) {
                delete requestFail[def.nodeId];
                abandoned.add(def.nodeId);
                current = null;
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 挑战 ${def.name} 连续无响应 ${MAX_REQUEST_RETRY} 次，放弃该守军并重新选择`,
                  type: "warning",
                });
              }
              continue;
            }

            syncCounts(resp);
            // 真实发起了一次有效挑战（无论胜负）：清除挑战次数奖励(confId 1)的
            // 当日未达标记录，让收场领奖阶段重新尝试领取（进度可能已推进达标）
            clearCampChallengeNotMet(tokenId);
            // 挑战响应若携带权威防守数据则同步该守军进度；否则返回 false
            const defSynced = syncDefender(resp, def.nodeId);
            const win = isWinResp(resp);

            if (win) {
              failStreak[def.nodeId] = 0;
              delete requestFail[def.nodeId];
              // 守卫被击败一次：响应未携带权威防守数据时本地推演 wins+1（挑战成功必 +1），
              // 从而能及时识别守军被击败满 5 次阵亡并广播给同场并发账号，
              // 避免其他账号仍基于旧快照继续挑战已阵亡守军
              if (!defSynced && def.wins < 5) {
                def.wins += 1;
                def.attackable = def.wins < 5;
              }
              if (!def.attackable) downedNodes.add(def.nodeId);
              current = null; // 胜利后按规则重新选择对手
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 胜利：击败守军 ${def.name}（击败 ${killCnt}/${maxKill}，攻击 ${attackCnt}/${maxAttack}）`,
                type: "success",
              });
            } else {
              failStreak[def.nodeId] = (failStreak[def.nodeId] || 0) + 1;
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 失败：挑战守军 ${def.name}（连续失败 ${failStreak[def.nodeId]}/${settings.maxConsecutiveFail}）`,
                type: "error",
              });
              // 最弱守军（纸面已高于畏首畏尾阈值）连败到上限仍赢不了 → 说明营地
              // 可挑战真人都没把握：按行为设置收手（airdrop 收尾空投补击败数 /
              // pause 暂停领奖），不再换一个同样打不过的目标反复白送攻击次数；
              // useAll 跳过该收尾，按原逻辑把次数打完。
              // 空投已不占用挑战次数，故不再在此处提前空投，统一由收尾阶段补足
              if (
                current?.weakestTooStrong &&
                settings.behavior !== "useAll" &&
                failStreak[def.nodeId] >= Number(settings.maxConsecutiveFail)
              ) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message:
                    settings.behavior === "airdrop"
                      ? `${token.name} 最弱守军 ${def.name} 连败 ${failStreak[def.nodeId]} 次仍打不过，真人守军均无把握，停止真人挑战，收尾由空投补足击败数（不占挑战次数）`
                      : `${token.name} 最弱守军 ${def.name} 连败 ${failStreak[def.nodeId]} 次仍打不过，真人守军均无把握，按设置暂停真人挑战直接领奖`,
                  type: "warning",
                });
                break;
              }
              if (
                failStreak[def.nodeId] >= Number(settings.maxConsecutiveFail)
              ) {
                // 屡战屡败保护：仅当营地里还有其他可挑战守军时才放弃当前对手换人；
                // 若已是最后一个可挑战守军，则不放弃，继续挑战以尽量打满击败次数
                if (hasOtherFightableTarget(def.nodeId)) {
                  abandoned.add(def.nodeId);
                  current = null; // 达到上限，切换对手（选择时排除已放弃节点）
                  addLog({
                    time: new Date().toLocaleTimeString(),
                    message: `${token.name} 连续 ${failStreak[def.nodeId]} 次失败，放弃 ${def.name} 并切换对手`,
                    type: "warning",
                  });
                } else {
                  if (!soleFightWarning.has(def.nodeId)) {
                    soleFightWarning.add(def.nodeId);
                    addLog({
                      time: new Date().toLocaleTimeString(),
                      message: `${token.name} 营地内已无其他可挑战的真人对手，继续挑战 ${def.name} 直到打满次数`,
                      type: "warning",
                    });
                  }
                  // 无其他可挑战对手时不放弃：重置连败计数，继续挑战同一守军
                  failStreak[def.nodeId] = 0;
                }
              }
              // 未达上限（或唯一守军继续挑战）：保持 current，继续挑战同一对手
            }

            // 无失败余地判定：剩余次数刚好只够凑满击败数（再输一次就打不满）。
            // 空投不占用挑战次数且收尾必然补足，故不再提前转空投：
            // airdrop/useAll 继续打完真人挑战（只赚不亏），pause 按设置停手领奖
            const remainingAttacks = maxAttack - attackCnt;
            if (
              !noMarginNotified &&
              killCnt < maxKill &&
              remainingAttacks + killCnt <= maxKill
            ) {
              if (settings.behavior === "pause") {
                noMarginNotified = true;
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${token.name} 剩余攻击已无失败余地，按设置暂停真人挑战，直接领奖`,
                  type: "warning",
                });
                break;
              }
              noMarginNotified = true;
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${token.name} 剩余攻击已无失败余地（剩余${remainingAttacks}次/还需击败${maxKill - killCnt}人），空投不占挑战次数，继续打完真人挑战，收尾由空投补足`,
                type: "info",
              });
            }
          }
        }

        // ---------- 收尾保底：真人挑战（守卫）用尽/提前收手后仍未打满击败数 → 空投补足 ----------
        // 空投不占用挑战次数（10/15 次），仅成功后计入成功击败次数，每日上限 3 次；
        // 行为设置 = pause 时按用户设置停手，不空投
        if (
          !shouldStop.value &&
          killCnt < maxKill &&
          airdropUsed < CAMP_AIRDROP_MAX &&
          settings.behavior !== "pause"
        ) {
          await doAirdrop(
            `真人挑战结束但击败未达标（击败 ${killCnt}/${maxKill}，挑战次数 ${attackCnt}/${maxAttack}）`,
          );
        }

        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 营地挑战结束：击败 ${killCnt}/${maxKill}，攻击 ${attackCnt}/${maxAttack}，空投 ${airdropUsed}/${CAMP_AIRDROP_MAX}，开始领奖`,
          type: "info",
        });

        // ---------- 领取营地任务奖励 ----------
        await claimCampTaskRewards(clubInfo);

        tokenStatus.value[tokenId] = "completed";
      } catch (error) {
        console.error(error);
        tokenStatus.value[tokenId] = "failed";
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${token.name} 营地挑战失败: ${error.message || "未知错误"}`,
          type: "error",
        });
        const errorCode =
          error.code ||
          error.error?.code ||
          error.response?.code ||
          (error.message && parseInt(error.message.match(/(\d{6,8})/)?.[0]));
        if ([400340, 200400, 12000030, 200750, 200350].includes(errorCode)) {
          throw error;
        }
      } finally {
        // 阵容还原（与竞技场战斗一致：切换过才还原，还原后再关闭连接）
        if (campFormationSwitched && campOriginalFormation != null) {
          try {
            let cur = null;
            try {
              const preset = unwrap(
                await tokenStore.sendMessageWithPromise(
                  tokenId,
                  "presetteam_getinfo",
                  {},
                  8000,
                ),
              );
              cur = preset?.presetTeamInfo?.useTeamId;
              cur = cur != null ? Number(cur) || cur : null;
            } catch (e) {
              // 读取失败则直接强制还原
            }
            if (cur !== campOriginalFormation) {
              await tokenStore.sendMessageWithPromise(
                tokenId,
                "presetteam_saveteam",
                { teamId: campOriginalFormation },
                8000,
              );
            }
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 阵容已还原为 ${campOriginalFormation}`,
              type: "success",
            });
          } catch (e) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${token.name} 阵容还原失败: ${e.message}`,
              type: "warning",
            });
          }
        }
        const status = tokenStore.getWebSocketStatus(tokenId);
        if (status === "connected" && !isConnectionManaged.value) {
          tokenStore.closeWebSocketConnection(tokenId);
          releaseConnectionSlot();
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${token.name} 连接已关闭`,
            type: "info",
          });
        }
      }
    };

    // 并发控制：按批量设置里的最大并发数（任务级 maxActive / 全局）同时挑战多个账号，
    // 每个账号的 WebSocket 连接槽仍由连接池统一限制
    const tokenIds = [...selectedTokens.value];
    const maxConcurrent = Math.max(1, Number(batchSettings.maxActive) || 1);
    addLog({
      time: new Date().toLocaleTimeString(),
      message: `营地挑战批量执行：共 ${tokenIds.length} 个账号，并发数 ${maxConcurrent}（连接槽由连接池控制）`,
      type: "info",
    });
    if (typeof runStreaming === "function") {
      await runStreaming(tokenIds, processToken, maxConcurrent);
    } else {
      for (const tokenId of tokenIds) {
        await processToken(tokenId);
      }
    }

    isRunning.value = false;
    currentRunningTokenId.value = null;
    message.success("批量营地挑战结束");
  };

  return {
    batchclubsign,
    batchSmartSendCar,
    batchClaimCars,
    legion_storebuygoods,
    legionStoreBuySkinCoins,
    legionBuyBanDianDan,
    batchLegionSignup,
    batchPayloadSignup,
    batchWarDeployEnter,
    batchWarEnterOnly,
    batchCampChallenge,
  };
}