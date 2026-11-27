import { useLocalStorage } from "@vueuse/core";
import { defineStore } from "pinia";
import { computed, onUnmounted, ref } from "vue";

import type { ProtoMsg } from "@/utils/bonProtocol";
import { g_utils } from "@/utils/bonProtocol";
import { gameLogger, tokenLogger, wsLogger } from "@/utils/logger";
import { downloadFile } from "@/utils/imageExport";
import { XyzwWebSocketClient } from "@/utils/xyzwWebSocket";

import useIndexedDB from "@/hooks/useIndexedDB";
import { generateRandomSeed } from "@/utils/randomSeed";
import { transformToken } from "@/utils/token";
import { saveBinBackup, getBinBackup, getBinBackupWithFallback, verifyAllBinBackups } from "@/utils/binBackup";
import {
  wrapWithProxyTunnel,
  releaseProxyFor,
  reportProxyFailure,
  fetchTunnelError,
  markProxySuccess,
  handle400340ForToken,
  isProxied,
  forceSwitchProxyFor,
  consumeImmediateSwitchPending,
  lastTunnelErrorReason,
} from "@/utils/proxyPool.js";
import { emitPlus } from "./events/index.js";
import router from "@/router";

const { getArrayBuffer, storeArrayBuffer, deleteArrayBuffer, clearAll } = useIndexedDB();

declare interface TokenData {
  id: string;
  name: string;
  token: string; // 原始Base64 token
  wsUrl: string | null; // 可选的自定义WebSocket URL
  server: string;
  remark?: string; // 备注信息
  importMethod?: "manual" | "bin" | "url" | "wxQrcode" | "yybQrcode" | "qqQrcode" | "douyinQrcode"; // 导入方式：manual（手动）、bin文件、url链接、微信扫码、应用宝扫码、QQ扫码或抖音扫码
  sourceUrl?: string; // 当importMethod为url时，存储url链接
  yybOpenid?: string; // 当importMethod为yybQrcode时，应用宝账号openid（用于免扫码续期）
  yybServer?: string; // 当importMethod为yybQrcode时，应用宝协议服务地址
  yybAppId?: string; // 当importMethod为yybQrcode时，小程序AppID
  avatar?: string; // 用户头像URL
  keepAlive?: boolean; // 保活连接：开启后连接不随任务收尾/切页/连接池回收自动断开，被挤号或异常断开时自动重连
  upgradedToPermanent?: boolean; // 是否升级为长期有效
  upgradedAt?: string; // 升级时间
  updatedAt?: string; // 更新时间
  expiresAt?: string; // Token过期时间
  lastRefreshAt?: string; // 最后刷新时间
}

declare interface WebSocketConnection {
  status: "connecting" | "connected" | "disconnected" | "error";
  client: XyzwWebSocketClient | null;
  origin?: "manual" | "batch" | string; // 连接发起方：manual=用户手动/页面入口，batch=批量/定时任务
  lastError: { timestamp: string; error: string } | null;
  tokenId: string;
  sessionId: string;
  createdAt: string;
  connectedAt: string | null;
  lastMessageAt: string | null;
  randomSeedSynced?: boolean;
  lastRandomSeedSource?: number | null;
  lastRandomSeed?: number | null;
  /** 当前连接对象的唯一标识（用于过滤「已被替换的旧连接」的迟到事件；
   *  不能直接用 client 引用比较——wsConnections 是响应式对象，取出的 client 是 Proxy 而非原始实例） */
  clientKey?: string;
  /** 本次连接实际使用的明文 Token（用于判断能否复用现有连接） */
  actualToken?: string;
  /** 本次连接实际使用的 WebSocket 地址（可能已替换为代理隧道地址） */
  wsUrl?: string;
}

declare type WebCtx = Record<string, Partial<WebSocketConnection>>;

declare interface ConnectLock {
  tokenId: string;
  operation: "connect" | "disconnect";
  timestamp: number;
  sessionId: string;
}
declare type LockCtx = Record<string, Partial<ConnectLock>>;

// 分组接口定义
declare interface TokenGroup {
  id: string;
  name: string;
  color: string; // 分组颜色，用于UI显示
  tokenIds: string[]; // 属于该分组的token ID列表
  createdAt?: string;
  updatedAt?: string;
}

export const gameTokens = useLocalStorage<TokenData[]>("gameTokens", []);

/**
 * 立即把账号列表同步写入 localStorage。
 *
 * useLocalStorage 的持久化依赖 Vue watch（flush:'pre'，异步执行），且默认只把 setItem 的
 * 异常打到 console、不会向上抛；本项目会把 MB 级 BIN 备份写进同一个 localStorage，配额写满时
 * 写入静默失败，界面依旧提示「添加成功」，退出重开账号就没了。新增账号是关键写入，
 * 这里同步落盘并让失败可见，也避免添加后立刻关闭软件时 watch 还没执行。
 */
export const persistGameTokens = () => {
  try {
    localStorage.setItem("gameTokens", JSON.stringify(gameTokens.value));
  } catch (e: any) {
    throw new Error(
      `本地存储写入失败，账号未保存（可能是存储空间已满，请清理 BIN 备份/缓存后重试）：${e?.message || e}`,
    );
  }
};

export const hasTokens = computed(() => gameTokens.value.length > 0);
export const selectedTokenId = useLocalStorage("selectedTokenId", "");
export const selectedToken = computed(() => {
  return gameTokens.value?.find((token) => token.id === selectedTokenId.value);
});
export const selectedRoleInfo = useLocalStorage<any>("selectedRoleInfo", null);

// 跨标签页连接协调
const activeConnections = useLocalStorage("activeConnections", {});

// Token分组管理
export const tokenGroups = useLocalStorage<TokenGroup[]>("tokenGroups", []);

/**
 * 重构后的Token管理存储
 * 以名称-token列表形式管理多个游戏角色
 */
export const useTokenStore = defineStore("tokens", () => {
  const wsConnections = ref<WebCtx>({}); // WebSocket 连接状态
  const connectionLocks = ref<LockCtx>({}); // 连接操作锁，防止竞态条件
  const intentionallyDisconnected = new Set<string>(); // 主动断开的连接，禁止自动重连
  
  // ✅ 新增：竞技场运行状态标记（用于并发控制）
  const arenaRunningMark = ref<Record<string, boolean>>({});

  // 游戏数据存储（当前选中token的数据）
  const gameData = ref({
    roleInfo: null,
    legionInfo: null,
    carInfo: null, // 赛车信息
    commonActivityInfo: null, // 消耗活动进度（完整body，向后兼容）
    activityInfo: null, // activity_get 完整活动数据
    myMonthInfo: null, // 月度任务数据（鱼竿等）
    myArenaInfo: null, // 竞技场月任务
    warOrderActivityInfo: null, // 竞技场通行证进度
    actEGameInfo: null, // 换皮闯关活动
    bossTowerInfo: null, // 宝库
    evoTowerInfo: null, // 怪异塔
    monthActivity: null, // 月度任务数据
    presetTeam: null,
    nmextInfo: null, // 星级挑战信息
    purchaseInfo: null, // 采购清单状态
    battleVersion: null as number | null, // 战斗版本号
    studyStatus: {
      isAnswering: false,
      questionCount: 0,
      answeredCount: 0,
      status: "", // '', 'starting', 'answering', 'claiming_rewards', 'completed'
      timestamp: null,
    },
    lastUpdated: null as string | null,
  });

  // 每个token的游戏数据存储（用于批量显示）
  const tokenGameDataMap = ref<Record<string, any>>({});

  // 静默拉取 role 的 token 集合：账号卡片上的非灯神功能按钮（一键补齐/月度竞技场/钓鱼/答题/盐罐等）
  // 以静默方式调用 sendGetRoleInfo({ silentRole: true })，收到 role_getroleinforesp 时消费该标记并
  // 跳过 tokenGameDataMap.roleInfo 写入，使账号卡片的灯神数据只被 连接按钮/灯神挑战/深海挑战 刷新。
  const silentRoleGetTokenIds = new Set<string>();

  // 每个token的活跃度存储（用于批量排序）
  const tokenActivityMap = ref<Record<string, number>>({});

  // 获取指定token的游戏数据
  const getTokenGameData = (tokenId: string) => {
    return tokenGameDataMap.value[tokenId] || {};
  };

  // 更新指定token的游戏数据
  const updateTokenGameData = (tokenId: string, data: any) => {
    tokenGameDataMap.value[tokenId] = {
      ...tokenGameDataMap.value[tokenId],
      ...data,
      lastUpdated: new Date().toISOString(),
    };

    // 同时更新活跃度（兼容两种数据路径：roleInfo.role.dailyTask 和 roleInfo.dailyTask）
    const roleInfo = data.roleInfo || tokenGameDataMap.value[tokenId]?.roleInfo;
    const dailyTask = roleInfo?.role?.dailyTask || roleInfo?.dailyTask;
    if (dailyTask?.dailyPoint !== undefined) {
      tokenActivityMap.value[tokenId] = dailyTask.dailyPoint;
      wsLogger.debug(`更新活跃度 [${tokenId}]: ${dailyTask.dailyPoint}/110`);
    }
  };

  // 获取指定token的活跃度
  const getTokenActivity = (tokenId: string): number => {
    return tokenActivityMap.value[tokenId] ?? 0;
  };

  // 设置指定token的活跃度
  const setTokenActivity = (tokenId: string, activity: number) => {
    tokenActivityMap.value[tokenId] = activity;
    wsLogger.debug(`设置活跃度 [${tokenId}]: ${activity}/100`);
  };

  // 获取当前选中token的角色信息
  const selectedTokenRoleInfo = computed(() => {
    return gameData.value.roleInfo;
  });

  const readStatisticsValue = (stats: any, key: string) => {
    if (!stats)
      return undefined;
    try {
      if (typeof stats.get === "function") {
        return stats.get(key);
      }
      if (Object.prototype.hasOwnProperty.call(stats, key)) {
        return stats[key];
      }
    } catch (error) {
      gameLogger.warn("读取统计数据失败:", error);
    }
    return undefined;
  };

  const extractLastLoginTimestamp = (payload: any) => {
    if (!payload)
      return null;

    const candidateSources = [
      payload?.role?.statistics,
      payload?.statistics,
      payload?.role?.statisticsTime,
      payload?.statisticsTime,
    ];

    const candidateKeys = [
      "last:login:time",
      "lastLoginTime",
      "last_login_time",
    ];

    for (const stats of candidateSources) {
      if (!stats)
        continue;
      for (const key of candidateKeys) {
        const value = readStatisticsValue(stats, key);
        if (value !== undefined && value !== null) {
          const numeric = Number(value);
          if (!Number.isNaN(numeric) && numeric > 0) {
            return numeric;
          }
        }
      }
    }
    return null;
  };

  const syncRandomSeedFromStatistics = (
    tokenId: string,
    rolePayload: any,
    client: XyzwWebSocketClient | null,
  ) => {
    if (!client)
      return;
    const connection = wsConnections.value[tokenId];
    if (!connection || connection.status !== "connected") {
      return;
    }

    const lastLoginTime = extractLastLoginTimestamp(rolePayload);
    if (!lastLoginTime) {
      return;
    }

    if (
      connection.randomSeedSynced
      && connection.lastRandomSeedSource === lastLoginTime
    ) {
      return;
    }

    const randomSeed = generateRandomSeed(lastLoginTime);

    try {
      client.send("system_custom", {
        key: "randomSeed",
        value: randomSeed,
      });
      connection.randomSeedSynced = true;
      connection.lastRandomSeedSource = lastLoginTime;
      connection.lastRandomSeed = randomSeed;
      wsLogger.info(`同步 randomSeed [${tokenId}]`, {
        lastLoginTime,
        randomSeed,
      });
    } catch (error) {
      wsLogger.error(`发送 randomSeed 失败 [${tokenId}]`, error);
    }
  };

  // Token管理
  const addToken = (tokenData: TokenData) => {
    const id = tokenData.id || `token_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const newToken = {
      id,
      name: tokenData.name,
      token: tokenData.token, // 保存原始Base64 token
      wsUrl: tokenData.wsUrl || null, // 可选的自定义WebSocket URL
      server: tokenData.server || "",
      remark: tokenData.remark || "", // 备注信息
      level: tokenData.level || 1,
      profession: tokenData.profession || "",
      createdAt: new Date().toISOString(),
      lastUsed: new Date().toISOString(),
      isActive: true,
      // URL 获取相关信息
      sourceUrl: tokenData.sourceUrl, // Token 来源 URL（用于刷新）
      importMethod: tokenData.importMethod || "manual", // 导入方式：manual 或 url
      avatar: tokenData.avatar || "", // 用户头像
      // 应用宝扫码相关信息（用于免扫码续期）
      yybOpenid: tokenData.yybOpenid,
      yybServer: tokenData.yybServer,
      yybAppId: tokenData.yybAppId,
    };

    gameTokens.value.push(newToken);
    try {
      persistGameTokens();
    } catch (e) {
      // 回滚内存，避免界面显示一个根本没保存下来的账号
      gameTokens.value = gameTokens.value.filter((t) => t.id !== id);
      throw e;
    }
    return newToken;
  };

  const updateToken = (tokenId: string, updates: Partial<TokenData>) => {
    const index = gameTokens.value.findIndex((token) => token.id === tokenId);
    if (index !== -1) {
      const updatedToken = {
        ...gameTokens.value[index],
        ...updates,
        updatedAt: new Date().toISOString(),
      };

      // 如果更新了token字段，记录最后刷新时间
      if (updates.token) {
        updatedToken.lastRefreshAt = new Date().toISOString();
        // 简单估算过期时间（假设24小时）
        const expiresAt = new Date();
        expiresAt.setHours(expiresAt.getHours() + 24);
        updatedToken.expiresAt = expiresAt.toISOString();
      }

      gameTokens.value[index] = updatedToken as TokenData;
      return true;
    }
    return false;
  };

  const removeToken = async (tokenId: string) => {
    gameTokens.value = gameTokens.value.filter((token) => token.id !== tokenId);

    // 关闭对应的WebSocket连接（删除账号必须真正断开，忽略保活）
    cancelKeepAliveReconnect(tokenId);
    if (wsConnections.value[tokenId]) {
      closeWebSocketConnection(tokenId, { force: true });
    }

    // 如果删除的是当前选中token，清除选中状态
    if (selectedTokenId.value === tokenId) {
      selectedTokenId.value = null;
    }

    // 同时删除IndexedDB中的数据
    await deleteArrayBuffer(tokenId);

    // 清理该账号的游戏窗口登录备份（game.html 刷新重登恢复用）
    try {
      localStorage.removeItem(`__game_login_backup_${tokenId}__`);
    } catch { /* ignore */ }

    return true;
  };

  // 刷新游戏数据的方法
  const refreshGameData = async (tokenId: string) => {
    try {
      const connection = wsConnections.value[tokenId];

      // 如果该连接是主动断开的，跳过自动重连
      if (intentionallyDisconnected.has(tokenId)) {
        wsLogger.debug(`跳过刷新游戏数据，连接已主动断开 [${tokenId}]`);
        return;
      }

      // ✅ 如果未连接，先尝试自动重连
      if (!connection || connection.status !== "connected") {
        wsLogger.info(`刷新游戏数据时发现未连接，尝试自动重连 [${tokenId}]`);

        // 尝试刷新Token并重连
        const refreshSuccess = await attemptTokenRefresh(tokenId, true);

        if (!refreshSuccess) {
          wsLogger.error(`刷新游戏数据失败: Token ${tokenId} 自动重连失败`);
          return;
        }

        // 等待连接建立
        await new Promise((resolve) => setTimeout(resolve, 2000));

        // 再次检查连接状态
        const updatedConnection = wsConnections.value[tokenId];
        if (!updatedConnection || updatedConnection.status !== "connected") {
          wsLogger.error(`刷新游戏数据失败: Token ${tokenId} 重连后仍未连接`);
          return;
        }

        wsLogger.info(`自动重连成功，开始刷新游戏数据 [${tokenId}]`);
      }

      wsLogger.info(`开始刷新游戏数据 [${tokenId}]`);

      // 1. 2秒后刷新阵容（角色信息）
      setTimeout(async () => {
        try {
          const conn = wsConnections.value[tokenId];
          if (conn?.status === "connected") {
            await sendGetRoleInfo(tokenId);
            wsLogger.info(`刷新阵容数据完成 [${tokenId}]`);
          }
        } catch (error) {
          // 超时错误不显示为错误，只是警告
          const errorMsg = (error as Error).message || "";
          if (errorMsg.includes("超时")) {
            wsLogger.warn(`刷新阵容数据超时 [${tokenId}]，将在下次连接时重试`);
          } else {
            wsLogger.error(`刷新阵容数据失败 [${tokenId}]:`, error);
          }
        }
      }, 2000);

      // 2. 1秒后刷新俱乐部信息
      setTimeout(async () => {
        try {
          const conn = wsConnections.value[tokenId];
          if (conn?.status === "connected") {
            await sendMessageWithPromise(
              tokenId,
              "legion_getinfo",
              {},
              20000, // 增加超时时间到20秒
            );
            wsLogger.info(`刷新俱乐部信息完成 [${tokenId}]`);
          }
        } catch (error) {
          // 超时错误不显示为错误，只是警告
          if (error.message?.includes("超时")) {
            wsLogger.warn(`刷新俱乐部信息超时 [${tokenId}]，将在下次连接时重试`);
          } else {
            wsLogger.error(`刷新俱乐部信息失败 [${tokenId}]:`, error);
          }
        }
      }, 1000);

      // 3. 3秒后刷新赛车游戏信息（缩短延迟时间，确保用户能快速看到最新状态）
      setTimeout(async () => {
        try {
          const conn = wsConnections.value[tokenId];
          if (conn?.status === "connected") {
            await sendMessageWithPromise(
              tokenId,
              "car_getrolecar",
              {},
              20000, // 增加超时时间到20秒
            );
            wsLogger.info(`刷新赛车游戏信息完成 [${tokenId}]`);
          }
        } catch (error) {
          // 超时错误不显示为错误，只是警告
          if (error.message?.includes("超时")) {
            wsLogger.warn(`刷新赛车游戏信息超时 [${tokenId}]，将在下次连接时重试`);
          } else {
            wsLogger.error(`刷新赛车游戏信息失败 [${tokenId}]:`, error);
          }
        }
      }, 3000);

      // 4. 4秒后刷新怪异塔信息
      setTimeout(async () => {
        try {
          const conn = wsConnections.value[tokenId];
          if (conn?.status === "connected") {
            // 检查是否在怪异塔开放时间内
            const now = new Date();
            const day = now.getDay();
            const hour = now.getHours();
            const minute = now.getMinutes();
            const currentTime = hour * 60 + minute;

            // 计算当前是否是黑市周（简化版：每3周循环，第1周是黑市周）
            const start = new Date("2025-12-12T12:00:00");
            const weekDuration = 7 * 24 * 60 * 60 * 1000;
            const cycleDuration = 3 * weekDuration;
            const elapsed = now.getTime() - start.getTime();
            const cyclePosition = elapsed % cycleDuration;
            const isBlackMarketWeek = cyclePosition < weekDuration;

            // 判断是否在开放时间
            let isWeirdTowerOpen = false;
            if (isBlackMarketWeek) {
              if (day === 5) {
                // 周五：11:00前 或 12:00后开放
                const morningEnd = 11 * 60;
                const afternoonStart = 12 * 60;
                isWeirdTowerOpen = currentTime < morningEnd || currentTime >= afternoonStart;
              } else {
                // 其他时间全天开放
                isWeirdTowerOpen = true;
              }
            }

            if (!isWeirdTowerOpen) {
              wsLogger.info(`不在怪异塔开放时间内，跳过刷新 [${tokenId}]`);
              return;
            }

            await sendMessageWithPromise(
              tokenId,
              "evotower_getinfo",
              {},
              20000, // 增加超时时间到20秒
            );
            wsLogger.info(`刷新怪异塔信息完成 [${tokenId}]`);
          }
        } catch (error) {
          // 超时错误不显示为错误，只是警告
          if (error.message?.includes("超时")) {
            wsLogger.warn(`刷新怪异塔信息超时 [${tokenId}]，将在下次连接时重试`);
          } else {
            wsLogger.error(`刷新怪异塔信息失败 [${tokenId}]:`, error);
          }
        }
      }, 4000);

      wsLogger.info(`游戏数据刷新计划已安排 [${tokenId}]`);
    } catch (error) {
      wsLogger.error(`刷新游戏数据失败 [${tokenId}]:`, error);
    }
  };

  // ✅ 轻量级刷新角色信息（仅用于批量任务获取活跃度）
  const refreshForBatchRoleOnly = async (tokenId: string) => {
    try {
      const connection = wsConnections.value[tokenId];

      // 如果未连接，返回 null
      if (!connection || connection.status !== "connected") {
        wsLogger.warn(`刷新角色信息失败：连接未建立 [${tokenId}]`);
        return null;
      }

      // 发送获取角色信息请求
      const roleInfo = await sendMessageWithPromise(
        tokenId,
        "role_getroleinfo",
        {},
        10000,
      );

      // 更新 tokenGameDataMap 中的 roleInfo
      if (roleInfo) {
        updateTokenGameData(tokenId, { roleInfo });
      }

      return roleInfo;
    } catch (error) {
      wsLogger.error(`批量刷新角色信息失败 [${tokenId}]:`, error);
      return null;
    }
  };

  const selectToken = (tokenId: string, forceReconnect = false) => {
    const token = gameTokens.value.find((t) => t.id === tokenId);
    if (!token) {
      return null;
    }

    // 检查是否已经是当前选中的token
    const isAlreadySelected = selectedTokenId.value === tokenId;
    const existingConnection = wsConnections.value[tokenId];
    const isConnected = existingConnection?.status === "connected";
    const isConnecting = existingConnection?.status === "connecting";

    tokenLogger.debug(`选择Token: ${tokenId}`, {
      isAlreadySelected,
      isConnected,
      isConnecting,
      forceReconnect,
    });

    // 断开旧的WebSocket连接（如果存在）
    if (!isAlreadySelected && selectedTokenId.value) {
      const oldTokenId = selectedTokenId.value;
      if (wsConnections.value[oldTokenId]) {
        wsLogger.info(`断开旧Token的连接: ${oldTokenId}`);
        closeWebSocketConnection(oldTokenId);
      }
    }

    // 重置游戏数据
    gameData.value = {
      roleInfo: null,
      legionInfo: null,
      carInfo: null, // 赛车信息
      commonActivityInfo: null, // 消耗活动进度（完整body，向后兼容）
      activityInfo: null, // activity_get 完整活动数据
      myMonthInfo: null, // 月度任务数据（鱼竿等）
      myArenaInfo: null, // 竞技场月任务
      warOrderActivityInfo: null, // 竞技场通行证进度
      actEGameInfo: null, // 换皮闯关活动
      bossTowerInfo: null, // 宝库
      evoTowerInfo: null, // 怪异塔
      monthActivity: null, // 月度任务数据
      presetTeam: null,
      nmextInfo: null, // 星级挑战信息
      purchaseInfo: null, // 采购清单状态
      battleVersion: null as number | null, // 战斗版本号
      studyStatus: {
        isAnswering: false,
        questionCount: 0,
        answeredCount: 0,
        status: "", // '', 'starting', 'answering', 'claiming_rewards', 'completed'
        timestamp: null,
      },
      lastUpdated: null as string | null,
    };

    // 更新选中状态
    selectedTokenId.value = tokenId;

    // 更新最后使用时间
    updateToken(tokenId, { lastUsed: new Date().toISOString() });

    // 如果已经连接，直接刷新游戏数据
    if (isConnected) {
      wsLogger.info(`Token已连接，刷新游戏数据: ${tokenId}`);
      refreshGameData(tokenId);
      return token;
    }

    // 智能连接判断
    const shouldCreateConnection
      = forceReconnect // 强制重连
        || !isAlreadySelected // 首次选择此token
        || !existingConnection // 没有现有连接
        || existingConnection.status === "disconnected" // 连接已断开
        || existingConnection.status === "error"; // 连接出错

    if (shouldCreateConnection) {
      if (isAlreadySelected && !forceReconnect) {
        wsLogger.info(`Token已选中但无连接，创建新连接: ${tokenId}`);
      } else if (!isAlreadySelected) {
        wsLogger.info(`切换到新Token，创建连接: ${tokenId}`);
      } else if (forceReconnect) {
        wsLogger.info(`强制重连Token: ${tokenId}`);
      }

      // 创建WebSocket连接，传入onConnect回调
      const wsClient = createWebSocketConnection(tokenId, token.token, token.wsUrl, () => {
        // 连接成功后刷新游戏数据
        wsLogger.info(`连接成功，开始刷新游戏数据 [${tokenId}]`);
        refreshGameData(tokenId);
      });
    } else {
      if (isConnected) {
        wsLogger.debug(`Token已连接，跳过连接创建: ${tokenId}`);
      } else if (isConnecting) {
        wsLogger.debug(`Token连接中，跳过连接创建: ${tokenId}`);
      } else {
        wsLogger.debug(`Token已选中且有连接，跳过连接创建: ${tokenId}`);
      }
    }

    return token;
  };

  // Token刷新尝试记录
  const tokenRefreshAttempts = ref<Record<string, number>>({});

  // Token自动刷新状态记录
  const tokenAutoRefreshStatus = ref<Record<string, {
    lastRefresh: number;
    status: "success" | "failed" | "pending";
    error?: string;
  }>>({});

  // 连接/刷新错误日志（tokenId → 日志条目数组），供 UI 执行日志展示
  const wsConnectionLogs = ref<Record<string, Array<{ message: string; type: "error" | "warn" | "info" }>>>({});
  const pushConnectionLog = (tokenId: string, message: string, type: "error" | "warn" | "info" = "error") => {
    const current = wsConnectionLogs.value[tokenId] || [];
    const updated = [...current, { message, type }];
    // 限制每个 token 最多保留 200 条日志
    wsConnectionLogs.value[tokenId] = updated.length > 200 ? updated.slice(-200) : updated;
  };

  // 全局日志（云端同步恢复结果等），每个 TokenCard 启动时消费一次
  const globalLogs = ref<Array<{ message: string; type: "error" | "warn" | "info"; id: string }>>([]);
  let _globalLogId = 0;
  const pushGlobalLog = (message: string, type: "error" | "warn" | "info" = "info") => {
    const id = `glog_${++_globalLogId}_${Date.now()}`;
    globalLogs.value = [...globalLogs.value.slice(-30), { message, type, id }];
  };

  // 正在刷新的Token集合（防止循环调用）
  const refreshingTokenIds = ref<Set<string>>(new Set());

  // Token刷新连续失败计数（用于退避策略）
  const tokenRefreshFailCount = ref<Record<string, number>>({});

  // onDisconnect 触发的自动刷新次数（防止无限重连循环）
  const disconnectRefreshCount = ref<Record<string, number>>({});
  const MAX_DISCONNECT_REFRESH = 3; // 最多允许 3 次握手失败后的自动刷新
  // 连接稳定计时器：连接成功 30s 后才清零 disconnectRefreshCount，
  // 避免「连上几秒又断」不断清零，使 MAX_DISCONNECT_REFRESH 失效 → 无限刷新 Token+重连
  const disconnectRefreshResetTimers: Record<string, any> = {};

  // 上游 WS 握手超时：同一账号连续「立即换 IP 重建」次数上限，连接成功即清零。
  // 防止池中所有出口都不通时陷入「换 IP → 又超时 → 再换 IP」的无限快速循环。
  const handshakeSwitchAttempts: Record<string, number> = {};
  const MAX_HANDSHAKE_SWITCH = 3;

  // ==================== 保活连接（Keep-Alive） ====================
  // 开启保活的账号：连接建立后不随批量任务收尾 / 切换选中账号 / 连接池回收自动断开；
  // 被顶号（_sys/fatal）或异常断开后按退避策略自动重连，直到用户手动断开或关闭保活。
  const keepAliveReconnectTimers: Record<string, any> = {};
  const keepAliveReconnectAttempts = ref<Record<string, number>>({});

  /** 该账号是否开启保活 */
  const isTokenKeepAlive = (tokenId: string) => !!gameTokens.value.find((t) => t.id === tokenId)?.keepAlive;

  /** 取消待执行的保活重连 */
  const cancelKeepAliveReconnect = (tokenId: string) => {
    const timer = keepAliveReconnectTimers[tokenId];
    if (timer) {
      clearTimeout(timer);
      delete keepAliveReconnectTimers[tokenId];
    }
  };

  /** 安排一次保活重连（幂等：已有待执行重连 / 已在连接中时直接跳过） */
  const scheduleKeepAliveReconnect = (tokenId: string, reason = "") => {
    if (!isTokenKeepAlive(tokenId)) return;
    if (intentionallyDisconnected.has(tokenId)) return; // 用户主动断开，不重连
    if (keepAliveReconnectTimers[tokenId]) return;
    const current = wsConnections.value[tokenId]?.status;
    if (current === "connected" || current === "connecting") return;

    const attempts = (keepAliveReconnectAttempts.value[tokenId] || 0) + 1;
    keepAliveReconnectAttempts.value[tokenId] = attempts;
    // ✅ 加重连上限与退避：2s 起、最长 60s；连续失败 60 次后停止自动重连，
    //    避免坏出口/服务器不可达时无限重连刷屏，并放大「刷新 Token + 重连」循环。
    const MAX_KEEPALIVE_RECONNECT = 60;
    if (attempts > MAX_KEEPALIVE_RECONNECT) {
      wsLogger.error(`[保活] ${tokenId} 连续自动重连已达上限(${MAX_KEEPALIVE_RECONNECT}次)，停止自动重连，请检查网络/代理后手动重连`);
      return;
    }
    const delay = Math.min(60000, 2000 * Math.min(attempts, 30)); // 2s 起，最长 60s
    wsLogger.info(
      `[保活] ${tokenId} 连接已断开（${reason || "未知原因"}），${Math.round(delay / 1000)} 秒后第 ${attempts} 次自动重连`,
    );

    keepAliveReconnectTimers[tokenId] = setTimeout(async () => {
      delete keepAliveReconnectTimers[tokenId];
      if (!isTokenKeepAlive(tokenId) || intentionallyDisconnected.has(tokenId)) return;
      const status = wsConnections.value[tokenId]?.status;
      if (status === "connected" || status === "connecting") return;
      const latest = gameTokens.value.find((t) => t.id === tokenId);
      if (!latest) return;
      try {
        await createWebSocketConnection(tokenId, latest.token, latest.wsUrl);
      } catch (e) {
        wsLogger.warn(`[保活] ${tokenId} 自动重连异常: ${(e as Error)?.message || e}`);
      }
      // 连接结果是异步的：8 秒后复查，仍未连上则继续退避重连
      setTimeout(() => {
        const st = wsConnections.value[tokenId]?.status;
        if (st === "connected" || st === "connecting") return;
        scheduleKeepAliveReconnect(tokenId, "重连未成功");
      }, 8000);
    }, delay);
  };

  /** 开启/关闭账号保活 */
  const setTokenKeepAlive = (tokenId: string, enabled: boolean) => {
    const token = gameTokens.value.find((t) => t.id === tokenId);
    if (!token) return false;
    updateToken(tokenId, { keepAlive: !!enabled });

    if (enabled) {
      keepAliveReconnectAttempts.value[tokenId] = 0;
      intentionallyDisconnected.delete(tokenId); // 允许自动重连
      wsLogger.info(`[保活] 已开启 [${tokenId}]：连接不会随任务收尾/切页自动断开，被挤号或异常断开会自动重连`);
      const st = wsConnections.value[tokenId]?.status;
      if (st !== "connected" && st !== "connecting") {
        scheduleKeepAliveReconnect(tokenId, "开启保活");
      }
    } else {
      cancelKeepAliveReconnect(tokenId);
      keepAliveReconnectAttempts.value[tokenId] = 0;
      wsLogger.info(`[保活] 已关闭 [${tokenId}]`);
    }
    return true;
  };

  // 尝试自动刷新Token（带重试机制）
  const attemptTokenRefresh = async (tokenId: string, forceReconnect = false, retryCount = 0) => {
    // 防止重复进入：如果正在刷新此token，直接返回
    if (refreshingTokenIds.value.has(tokenId)) {
      wsLogger.warn(`Token正在刷新中，跳过重复请求 [${tokenId}]`);
      return false;
    }

    // 检查冷却时间 (10秒基础冷却)
    const lastAttempt = tokenRefreshAttempts.value[tokenId] || 0;
    const now = Date.now();
    const failCount = tokenRefreshFailCount.value[tokenId] || 0;

    // 只在非重试情况下检查冷却（重试时应立即执行）
    if (retryCount === 0) {
      const cooldownMs = Math.min(10000 + failCount * 5000, 20000); // 递增冷却：10秒 + 失败次数*5秒，最多20秒
      if (now - lastAttempt < cooldownMs) {
        wsLogger.warn(`Token刷新冷却中，跳过 [${tokenId}]，剩余${Math.ceil((cooldownMs - (now - lastAttempt)) / 1000)}秒`);
        return false;
      }
    }

    // 标记为正在刷新
    refreshingTokenIds.value.add(tokenId);
    tokenRefreshAttempts.value[tokenId] = now;

    const gameToken = gameTokens.value.find((t) => t.id === tokenId);
    if (!gameToken) {
      wsLogger.error(`Token刷新失败: 未找到Token [${tokenId}]`);
      tokenAutoRefreshStatus.value[tokenId] = {
        lastRefresh: now,
        status: "failed",
        error: "未找到Token",
      };
      refreshingTokenIds.value.delete(tokenId);
      return false;
    }

    // 设置自动刷新状态为待处理
    tokenAutoRefreshStatus.value[tokenId] = {
      lastRefresh: now,
      status: "pending",
    };

    wsLogger.info(`尝试自动刷新Token [${tokenId}] - 导入方式: ${gameToken.importMethod}${retryCount > 0 ? ` (重试 ${retryCount}/3)` : ""}`);
    let refreshSuccess = false;
    let errorMessage = "";

    try {
      if (gameToken.importMethod === "url" && gameToken.sourceUrl) {
        // URL形式token刷新
        wsLogger.debug(`从 URL刷新Token: ${gameToken.sourceUrl}`);
        // ✅ fetch 必须带超时：源站半开/无响应时 fetch 会一直 pending，
        //    会把 attemptTokenRefresh → ensureConnection → 整个批量任务一起挂住（只能等外层总超时）
        const _urlCtrl = new AbortController();
        const _urlTimer = setTimeout(() => _urlCtrl.abort(), 15000);
        let response: Response;
        try {
          response = await fetch(gameToken.sourceUrl, {
            headers: {
              "Cache-Control": "no-cache",
              "Pragma": "no-cache",
            },
            signal: _urlCtrl.signal,
          });
        } catch (fetchErr) {
          throw new Error(`URL请求超时或失败: ${(fetchErr as Error)?.message || fetchErr}`);
        } finally {
          clearTimeout(_urlTimer);
        }

        if (response.ok) {
          const data = await response.json();
          if (data.token) {
            updateToken(tokenId, {
              ...gameToken,
              token: data.token,
              lastRefreshed: now,
            });
            wsLogger.info(`从 URL获取token成功: ${gameToken.name}`);
            refreshSuccess = true;
          } else {
            errorMessage = "URL返回数据中没有token字段";
            wsLogger.error(`Token刷新失败: ${errorMessage} [${tokenId}]`);
          }
        } else {
          errorMessage = `URL请求失败: ${response.status} ${response.statusText}`;
          wsLogger.error(`Token刷新失败: ${errorMessage} [${tokenId}]`);
        }
      } else if (
        gameToken.importMethod === "bin"
        || gameToken.importMethod === "wxQrcode"
        || gameToken.importMethod === "yybQrcode"
        || gameToken.importMethod === "qqQrcode"
        || gameToken.importMethod === "douyinQrcode"
      ) {
        // Bin形式token刷新
        wsLogger.debug(`从 BIN数据刷新Token`);

        // 应用宝扫码导入的Token：优先通过应用宝协议服务免扫码重新登录，生成全新BIN
        // （getCode 内部会自动完成 MSDK 凭证续期，实现长期免扫码保活）
        if (
          gameToken.importMethod === "yybQrcode"
          && gameToken.yybOpenid
          && gameToken.yybServer
        ) {
          try {
            wsLogger.info(`尝试通过应用宝服务免扫码刷新Token: ${gameToken.name}`);
            const { yybLoginForBin, YYB_DEFAULT_APPID } = await import("@/utils/yybApi");
            const newBin = await yybLoginForBin(
              gameToken.yybServer,
              gameToken.yybOpenid,
              // 旧版小游戏 appid 已废弃：续期取码必须用 APP 微信开放平台 appid 配对 app-we 通道
              gameToken.yybAppId && gameToken.yybAppId !== "wx0840558555a454ed"
                ? gameToken.yybAppId
                : YYB_DEFAULT_APPID,
            );
            const newBinBuffer = newBin.buffer as ArrayBuffer;
            // 应用宝重新登录返回的BIN serverId 为空，需沿用原角色的区服
            const oldBinBuffer = await getArrayBuffer(tokenId);
            let finalBin: ArrayBuffer | Uint8Array = newBin;
            if (oldBinBuffer) {
              const parseBin = (buf: ArrayBuffer) => {
                const msg = g_utils.parse(buf);
                let data = msg.getData();
                if (!data && (msg as any)._raw) {
                  data = { ...(msg as any)._raw };
                }
                return data;
              };
              const oldData = parseBin(oldBinBuffer);
              const newData = parseBin(newBinBuffer);
              if (!oldData?.serverId || !newData) {
                // 无法保留区服信息时抛出，走外层 catch 回退本地BIN刷新
                throw new Error("无法合并应用宝BIN的区服信息");
              }
              newData.serverId = oldData.serverId;
              finalBin = g_utils.encode(newData) as ArrayBuffer;
            }
            const finalBuffer = finalBin instanceof Uint8Array ? finalBin.buffer as ArrayBuffer : finalBin;
            await storeArrayBuffer(tokenId, finalBuffer);
            saveBinBackup(tokenId, finalBuffer); // fire-and-forget, 不阻塞
            const token = await transformToken(finalBuffer);
            updateToken(tokenId, {
              ...gameToken,
              token,
              lastRefreshAt: new Date().toISOString(),
            });
            refreshSuccess = true;
            wsLogger.info(`应用宝免扫码刷新Token成功: ${gameToken.name}`);
          } catch (yybError) {
            // 应用宝服务不可用或凭证失效时，回退到本地BIN刷新
            wsLogger.warn(`应用宝免扫码刷新失败，回退本地BIN刷新 [${tokenId}]: ${(yybError as Error).message}`);
          }
        }

        let userToken: ArrayBuffer | null = refreshSuccess ? null : await getArrayBuffer(tokenId);
        let usedOldKey = false;

        if (!userToken) {
          wsLogger.debug(`尝试使用名称作为键查找BIN数据: ${gameToken.name}`);
          const tokenByName = await getArrayBuffer(gameToken.name);
          if (tokenByName) {
            userToken = tokenByName;
            usedOldKey = true;
            wsLogger.info(`使用名称作为键找到BIN数据: ${gameToken.name}`);
          } else {
            // 兜底：从 localStorage 备份读取（云端恢复后 IndexedDB 可能为空）
            const backupBuffer = await getBinBackupWithFallback(tokenId, gameToken.name);
            if (backupBuffer) {
              userToken = backupBuffer;
              await storeArrayBuffer(tokenId, backupBuffer); // 回填 IndexedDB
              wsLogger.info(`从 localStorage 备份找到BIN数据: ${gameToken.name}`);
            } else {
              errorMessage = "未找到BIN数据";
              wsLogger.error(`Token刷新失败: ${errorMessage} [${tokenId}]`);
              pushConnectionLog(tokenId, `❌ 账号「${gameToken.name}」连接失败：未找到BIN数据，请重新导入`, "error");
            }
          }
        }

        if (userToken) {
          // 自愈：IndexedDB 中找到了 BIN，确保 localStorage 备份也存在
          const existingBackup = await getBinBackup(tokenId);
          if (!existingBackup) {
            await saveBinBackup(tokenId, userToken);
            wsLogger.debug(`从 IndexedDB 回填 localStorage BIN 备份 [${tokenId}]`);
          } else if (usedOldKey) {
            // 旧键迁移后也确保新键备份
            await saveBinBackup(tokenId, userToken);
          }
          try {
            const token = await transformToken(userToken);
            updateToken(tokenId, {
              ...gameToken,
              token,
              lastRefreshAt: new Date().toISOString(),
            });
            if (usedOldKey) {
              const saved = await storeArrayBuffer(tokenId, userToken);
              if (saved) {
                await deleteArrayBuffer(gameToken.name);
                wsLogger.info(`更新BIN数据存储键为Token ID [${tokenId}]`);
              }
            }
            refreshSuccess = true;
            wsLogger.info(`从 BIN数据刷新Token成功: ${gameToken.name}`);
          } catch (transformError) {
            errorMessage = `BIN数据转换失败: ${(transformError as Error).message}`;
            wsLogger.error(`Token刷新失败: ${errorMessage} [${tokenId}]`);
          }
        }
      } else if (gameToken.importMethod === "manual") {
        // 手动导入的Token，尝试使用现有token重新连接
        wsLogger.info(`手动导入的Token，尝试重新连接: ${gameToken.name}`);
        // 对于手动导入的Token，我们无法自动刷新，但可以尝试重新连接
        refreshSuccess = true;
        wsLogger.info(`手动导入Token重新连接尝试: ${gameToken.name}`);
      } else {
        errorMessage = `不支持的导入方式: ${gameToken.importMethod}`;
        wsLogger.error(`Token刷新失败: ${errorMessage} [${tokenId}]`);
      }

      // 重试机制：如果失败且重试次数小于3，等待后重试
      if (!refreshSuccess && retryCount < 3) {
        wsLogger.info(`Token刷新失败，${retryCount + 1}秒后重试 [${tokenId}]`);
        await new Promise((resolve) => setTimeout(resolve, (retryCount + 1) * 1000));
        // ⚠️ 这里不再 delete 标记后直接递归：
        //    原实现删标记 → 递归（递归帧会重新 add）→ 递归帧 finally 因 retryCount!==0 不清理，
        //    而唯一的清理点（删除）只在递归之前执行一次，
        //    于是 refreshingTokenIds 永久为 true —— 该账号此后所有刷新请求都被
        //    「Token正在刷新中」直接拦掉，Token 一过期就再也连不上，只能刷新页面恢复。
        //    现在把重试链路完整包在同一个标记生命周期内（标记由最外层 finally 统一清理）。
        return await attemptTokenRefresh(tokenId, forceReconnect, retryCount + 1);
      }
    } catch (error) {
      errorMessage = `刷新过程出错: ${(error as Error).message}`;
      wsLogger.error(`Token刷新过程出错 [${tokenId}]:`, error);
    } finally {
      // 更新自动刷新状态
      tokenAutoRefreshStatus.value[tokenId] = {
        lastRefresh: now,
        status: refreshSuccess ? "success" : "failed",
        error: errorMessage,
      };

      // ✅ 统一在最外层清理刷新标记：无论成功、失败、重试链路、还是抛异常，
      //    都保证 refreshingTokenIds 不会残留（否则该账号永久无法再刷新）。
      if (retryCount === 0) {
        refreshingTokenIds.value.delete(tokenId);
      }

      // 更新失败计数
      if (refreshSuccess) {
        tokenRefreshFailCount.value[tokenId] = 0; // 成功后重置失败计数
      } else {
        tokenRefreshFailCount.value[tokenId] = (tokenRefreshFailCount.value[tokenId] || 0) + 1;
        wsLogger.warn(`Token刷新失败计数: ${tokenId} = ${tokenRefreshFailCount.value[tokenId]}`);
      }
    }

    if (refreshSuccess) {
      wsLogger.info(`Token刷新成功 [${tokenId}]`);

      // 获取当前选中的Token
      const currentSelectedTokenId = selectedTokenId.value;
      const isCurrentToken = tokenId === currentSelectedTokenId;

      wsLogger.info(`Token刷新成功 - 当前选中Token: ${currentSelectedTokenId}, 刷新Token: ${tokenId}, 是否当前Token: ${isCurrentToken}`);

      const currentPath = router.currentRoute.value.path;
      const shouldReconnect
        = forceReconnect
          || isCurrentToken // 如果是当前切换的Token，需要重连
          || currentPath === "/tokens"
          || currentPath === "/admin/game-features";

      // 批量任务页面不自动重连（保活账号例外：无论当前在哪个页面都要连回去）
      const intentionallyClosed = intentionallyDisconnected.has(tokenId);
      const keepAliveReconnect = isTokenKeepAlive(tokenId) && !intentionallyClosed;
      // ✅ 主动断开（任务收尾 / 手动断开 / 删除账号）的账号不再自动重连：
      //    未开启保活的账号，任务执行完后必须断开连接，不能因 1006/握手失败在非批量页被 attemptTokenRefresh 重新连上；
      //    真实掉线（未置 intentionallyDisconnected）仍可正常重连，不受此限制。
      // ✅ 修复路径判断：实际路由是 /admin/batch-daily-tasks（见 router/index.js），
      //    原先比较的是不存在的 "/batch-tasks"，条件恒真 —— 批量页里刷新成功后
      //    照样自动重连，与 ensureConnection 自己建的 batch 连接并存 →
      //    同一账号双连接互相顶号，任务报「请求超时 / other login」，越跑越连不上。
      const isBatchTasksPage = currentPath === "/admin/batch-daily-tasks"
        || currentPath.startsWith("/admin/batch")
        || currentPath === "/batch-tasks"; // 兼容历史写法
      if (shouldReconnect && !intentionallyClosed && (!isBatchTasksPage || keepAliveReconnect)) {
        wsLogger.info(`触发自动重连 [${tokenId}] - 原因: ${isCurrentToken ? "当前切换的Token" : (forceReconnect ? "强制重连" : "页面要求")}`);

        // 先彻底关闭旧连接
        if (wsConnections.value[tokenId]) {
          wsLogger.info(`关闭旧连接以进行重连 [${tokenId}]`);
          await closeWebSocketConnectionAsync(tokenId);
          // 清除连接状态
          delete wsConnections.value[tokenId];
        }

        // 获取最新的token信息
        const updatedToken = gameTokens.value.find((t) => t.id === tokenId);
        if (updatedToken) {
          // 直接创建新连接，不依赖selectToken
          wsLogger.info(`使用新Token创建连接 [${tokenId}]`);
          await createWebSocketConnection(tokenId, updatedToken.token, updatedToken.wsUrl);

          // 如果是当前选中的Token，刷新游戏数据
          if (isCurrentToken) {
            wsLogger.info(`当前Token重连成功，刷新游戏数据 [${tokenId}]`);
            // 等待连接建立后再刷新数据
            await new Promise((resolve) => setTimeout(resolve, 1000));
            refreshGameData(tokenId);
          }
        }
      }
      return true;
    } else {
      wsLogger.error(`Token刷新失败，请手动重新导入 [${tokenId}] - ${errorMessage}`);
      // 推送到 UI 执行日志（仅最终失败时，不在重试期间重复输出）
      const logName = gameToken?.name || tokenId;
      if (errorMessage.includes("未找到BIN数据")) {
        pushConnectionLog(tokenId, `❌ 账号「${logName}」连接失败：BIN数据丢失，请重新导入`, "error");
      } else if (errorMessage.includes("BIN数据转换失败")) {
        pushConnectionLog(tokenId, `❌ 账号「${logName}」连接失败：BIN数据损坏(${errorMessage})，请重新导入`, "error");
      } else {
        pushConnectionLog(tokenId, `❌ 账号「${logName}」连接失败：${errorMessage}`, "error");
      }

      // BIN数据转换失败时，标记连接为断开并阻止无效重连
      // 因为旧token无效，重连也会被服务器拒绝，避免无限循环
      if (errorMessage.includes("BIN数据转换失败") || errorMessage.includes("未找到BIN数据")) {
        wsLogger.error(`[WS] BIN数据已失效，停止自动重连，请重新导入Token [${tokenId}]`);
        if (wsConnections.value[tokenId]) {
          wsConnections.value[tokenId].status = "disconnected";
          const client = wsConnections.value[tokenId].client as any;
          if (client) {
            try {
              client.disconnect();
            } catch (e) {
              // 忽略断开失败
            }
          }
        }
      }

      // 失败时增加冷却时间（已经在前面处理了）
      return false;
    }
  };

  // 游戏消息处理
  const handleGameMessage = async (
    tokenId: string,
    message: ProtoMsg,
    client: any,
  ) => {
    try {
      if (!message) {
        gameLogger.warn(`消息处理跳过 [${tokenId}]: 无效消息`);
        return;
      }
      if (message.error) {
        const errText = String(message.error).toLowerCase();

        // 检查是否是Token相关错误
        if (errText.includes("token") && (errText.includes("expired") || errText.includes("error"))) {
          const conn = wsConnections.value[tokenId];
          if (conn) {
            conn.status = "error";
            conn.lastError = {
              timestamp: new Date().toISOString(),
              error: message.error,
            };
          }

          const gameToken = gameTokens.value.find((t) => t.id === tokenId);
          if (gameToken && !refreshingTokenIds.value.has(tokenId)) {
            // 调用统一的Token刷新逻辑（带保护检查）
            wsLogger.info(`检测到Token错误，尝试自动刷新 [${tokenId}]`);
            const refreshed = await attemptTokenRefresh(tokenId);
            if (!refreshed) {
              wsLogger.warn(`Token 刷新失败 [${tokenId}]，请检查Token是否有效或重新导入`);
            }
          } else if (refreshingTokenIds.value.has(tokenId)) {
            wsLogger.debug(`Token正在刷新中，跳过重复刷新请求 [${tokenId}]`);
          }
        } else {
          // 非Token错误的其他错误
          gameLogger.warn(`消息处理跳过 [${tokenId}]:`, message.error);
        }
        return;
      }

      const cmd = message.cmd?.toLowerCase();
      const body = message.getData();

      if (cmd === "role_getroleinforesp") {
        syncRandomSeedFromStatistics(tokenId, body, client);

        // 消费静默拉取标记（一次性）：静默请求（账号卡片非灯神功能按钮）不写 tokenGameDataMap，
        // 保证卡片灯神数据只在 连接按钮 / 灯神挑战 / 深海挑战 时被更新
        const silentRoleGet = silentRoleGetTokenIds.delete(tokenId);

        // 更新角色信息（当前选中token）
        if (body?.role) {
          gameData.value.roleInfo = body.role;
          gameData.value.lastUpdated = new Date().toISOString();
          wsLogger.debug(`更新角色信息 [${tokenId}]`);

          // 同时更新到tokenGameDataMap（用于批量显示）；静默拉取跳过，避免非灯神功能刷新卡片灯神数据
          if (!silentRoleGet) {
            updateTokenGameData(tokenId, { roleInfo: body });
          }
        }

        // 更新头像
        if (body?.role?.headImg) {
          const token = gameTokens.value.find((t) => t.id === tokenId);
          if (token && token.avatar !== body.role.headImg) {
            updateToken(tokenId, { avatar: body.role.headImg });
            wsLogger.debug(`更新头像 [${tokenId}]: ${body.role.headImg}`);
          }
        }
      } else if (cmd === "legion_getinforesp") {
        // 更新俱乐部信息（当前选中token）
        if (body) {
          gameData.value.legionInfo = body;
          gameData.value.lastUpdated = new Date().toISOString();
          wsLogger.debug(`更新俱乐部信息 [${tokenId}]`);

          // 同时更新到tokenGameDataMap
          updateTokenGameData(tokenId, { legionInfo: body });
        }
      } else if (cmd === "car_getrolecarresp") {
        // 更新赛车信息（当前选中token）
        if (body) {
          gameData.value.carInfo = body;
          gameData.value.lastUpdated = new Date().toISOString();
          wsLogger.debug(`更新赛车信息 [${tokenId}]`);

          // 同时更新到tokenGameDataMap
          updateTokenGameData(tokenId, { carInfo: body });
        }
      } else if (cmd === "evotowerinforesp" || cmd === "evotower_getinforesp" || cmd === "evotower_getinfo") {
        // 更新怪异塔信息（当前选中token）
        if (body) {
          gameData.value.evoTowerInfo = body;
          gameData.value.lastUpdated = new Date().toISOString();
          wsLogger.debug(`更新怪异塔信息 [${tokenId}]`);

          // 同时更新到tokenGameDataMap（用于批量显示）
          updateTokenGameData(tokenId, { evoTowerInfo: body });
        }
      } else if (cmd === "nmext_getinforesp" || cmd === "nmext_getinfo") {
        // 更新星级挑战信息（当前选中token）
        console.log("[tokenStore] 收到星级挑战响应, cmd:", cmd, "body:", body);
        const nmextData = body?.roleNMExt || body;
        console.log("[tokenStore] 解析后的 nmextData:", nmextData);
        if (nmextData) {
          gameData.value.nmextInfo = nmextData;
          gameData.value.lastUpdated = new Date().toISOString();
          wsLogger.debug(`更新星级挑战信息 [${tokenId}]`);
          console.log("[tokenStore] 已更新 gameData.nmextInfo:", gameData.value.nmextInfo);

          // 同时更新到tokenGameDataMap（用于批量显示）
          updateTokenGameData(tokenId, { nmextInfo: nmextData });
        }
      } else if (cmd === "activity_getresp" || cmd === "activity_notify") {
        // 更新活动数据（当前选中token）
        if (body) {
          // 完整body保持向后兼容
          gameData.value.commonActivityInfo = body;
          gameData.value.lastUpdated = new Date().toISOString();

          // 提取 activity 子对象中的各活动数据
          const activity = body.activity || body;
          if (activity) {
            gameData.value.activityInfo = activity;

            if (activity.myMonthInfo) {
              gameData.value.myMonthInfo = activity.myMonthInfo;
            }
            if (activity.myArenaInfo) {
              gameData.value.myArenaInfo = activity.myArenaInfo;
            }
            if (activity.warOrderActivityInfo) {
              gameData.value.warOrderActivityInfo = activity.warOrderActivityInfo;
            }
            if (activity.actEGameInfo) {
              gameData.value.actEGameInfo = activity.actEGameInfo;
            }
          }

          wsLogger.debug(`更新活动数据 [${tokenId}]`);

          // 同时更新到tokenGameDataMap（用于批量显示）
          const updateData: any = { commonActivityInfo: body, activityInfo: gameData.value.activityInfo };
          if (gameData.value.myMonthInfo) updateData.myMonthInfo = gameData.value.myMonthInfo;
          if (gameData.value.myArenaInfo) updateData.myArenaInfo = gameData.value.myArenaInfo;
          if (gameData.value.warOrderActivityInfo) updateData.warOrderActivityInfo = gameData.value.warOrderActivityInfo;
          if (gameData.value.actEGameInfo) updateData.actEGameInfo = gameData.value.actEGameInfo;
          updateTokenGameData(tokenId, updateData);
        }
      } else if (cmd === "store_setpurchaseresp" || cmd === "store_getpurchaseresp") {
        // 更新采购清单状态
        if (body) {
          gameData.value.purchaseInfo = body;
          gameData.value.lastUpdated = new Date().toISOString();
          wsLogger.debug(`更新采购清单状态 [${tokenId}]`);
          updateTokenGameData(tokenId, { purchaseInfo: body });
        }
      }

      emitPlus(cmd, {
        tokenId,
        body,
        message,
        client,
        gameData,
      });

      gameLogger.gameMessage(tokenId, cmd, !!body);
    } catch (error) {
      gameLogger.error(`处理消息失败 [${tokenId}]:`, error);
    }
  };

  // 验证token有效性
  const validateToken = (token: any) => {
    if (!token)
      return false;
    if (typeof token !== "string")
      return false;
    if (token.trim().length === 0)
      return false;
    // 简单检查：token应该至少有一定长度
    if (token.trim().length < 10)
      return false;
    return true;
  };

  // Base64解析功能（增强版）
  const parseBase64Token = (base64String: string) => {
    try {
      // 输入验证
      if (!base64String || typeof base64String !== "string") {
        throw new Error("Token字符串无效");
      }

      // 移除可能的前缀和空格
      const cleanBase64 = base64String.replace(/^data:.*base64,/, "").trim();

      if (cleanBase64.length === 0) {
        throw new Error("Token字符串为空");
      }

      // 解码base64
      let decoded;
      try {
        decoded = atob(cleanBase64);
      } catch (decodeError) {
        // 如果不是有效的Base64，作为纯文本token处理
        decoded = base64String.trim();
      }

      // 尝试解析为JSON
      let tokenData;
      try {
        tokenData = JSON.parse(decoded);
      } catch {
        // 不是JSON格式，作为纯token处理
        tokenData = { token: decoded };
      }

      // 提取实际token
      const actualToken = tokenData.token || tokenData.gameToken || decoded;

      // 验证token有效性
      if (!validateToken(actualToken)) {
        throw new Error(`提取的token无效: "${actualToken}"`);
      }

      return {
        success: true,
        data: {
          ...tokenData,
          actualToken, // 添加提取出的实际token
        },
      };
    } catch (error) {
      return {
        success: false,
        error: `解析失败：${(error as Error).message}`,
      };
    }
  };

  const importBase64Token = (
    name: string,
    base64String: string,
    additionalInfo = {},
  ) => {
    const parseResult = parseBase64Token(base64String);

    if (!parseResult.success) {
      return {
        success: false,
        error: parseResult.error,
        message: `Token "${name}" 导入失败: ${parseResult.error}`,
      };
    }

    const tokenData = {
      name,
      token: parseResult.data.actualToken, // 使用验证过的实际token
      ...additionalInfo,
      ...parseResult.data, // 解析出的数据覆盖手动输入
    };

    try {
      const newToken = addToken(tokenData);

      // 添加更多验证信息到成功消息
      const tokenInfo = parseResult.data.actualToken;
      const displayToken
        = tokenInfo.length > 20
          ? `${tokenInfo.substring(0, 10)}...${tokenInfo.substring(tokenInfo.length - 6)}`
          : tokenInfo;

      return {
        success: true,
        token: newToken,
        tokenName: name,
        message: `Token "${name}" 导入成功`,
        details: `实际Token: ${displayToken}`,
      };
    } catch (error) {
      return {
        success: false,
        error: (error as Error).message,
        message: `Token "${name}" 添加失败: ${(error as Error).message}`,
      };
    }
  };

  // 连接管理辅助函数
  const generateSessionId = () =>
    `session_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  const currentSessionId = generateSessionId();

  // 获取连接锁
  const acquireConnectionLock = async (
    tokenId: string,
    operation: ConnectLock["operation"] = "connect",
  ) => {
    const lockKey = `${tokenId}_${operation}`;
    const connect = connectionLocks.value;
    if (connect[lockKey]) {
      wsLogger.debug(`等待连接锁释放: ${tokenId} (${operation})`);
      // ✅ 增加等待时间到30秒，适应批量连接场景
      let attempts = 0;
      const maxAttempts = 300; // 30秒 (300 * 100ms)
      while (connect[lockKey] && attempts < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        attempts++;
        // ✅ 每5秒输出一次等待日志
        if (attempts % 50 === 0) {
          wsLogger.debug(`连接锁等待中: ${tokenId} (${operation}) - ${Math.floor(attempts / 10)}秒`);
        }
      }
      if (connect[lockKey]) {
        wsLogger.warn(`连接锁等待超时: ${tokenId} (${operation}) - 前一个操作可能卡住`);
        // ✅ 强制释放旧锁，允许新操作继续
        wsLogger.warn(`强制释放旧锁: ${lockKey}`);
        delete connect[lockKey];
      }
    }
    connect[lockKey] = {
      tokenId,
      operation,
      timestamp: Date.now(),
      sessionId: currentSessionId,
    };
    wsLogger.connectionLock(tokenId, operation, true);
    return true;
  };

  // 释放连接锁
  const releaseConnectionLock = (tokenId: string, operation = "connect") => {
    const lockKey = `${tokenId}_${operation}`;
    if (connectionLocks.value[lockKey]) {
      delete connectionLocks.value[lockKey];
      wsLogger.connectionLock(tokenId, operation, false);
    }
  };

  // 更新跨标签页连接状态
  const updateCrossTabConnectionState = (
    tokenId: string,
    action: string,
    sessionId: string = currentSessionId,
  ) => {
    const payload = {
      action, // 'connecting', 'connected', 'disconnecting', 'disconnected'
      sessionId,
      timestamp: Date.now(),
      url: window.location.href,
    };
    // ✅ 关键修复：原实现用 useLocalStorage 建了一个新 ref 却**从未给 state.value 赋值**，
    //    而 useStorage 只在 key 为空时才写默认值，key 已有值时新建 ref 读到旧值、
    //    后续 watch 又因 data 没变而不写盘 —— 结果是每个 token 的 ws_connection_*
    //    永远冻结在「本标签页第一次调用时」的 action 与 timestamp。
    //    连带后果：
    //      · 刷新页面后 30 秒内，checkCrossTabConnection 会把这个过期的
    //        {action:"connecting"} 当成「其他标签页正在连接」，直接放弃建连；
    //      · getWebSocketStatus 回退读它，返回 connecting → 卡片一直转圈、按钮 disabled。
    //    这里直接写 localStorage + 同步 activeConnections，保证状态真实反映当前动作。
    try {
      localStorage.setItem(`ws_connection_${tokenId}`, JSON.stringify(payload));
    } catch (e) {
      wsLogger.warn(`写入跨标签页状态失败: ${tokenId}`, e);
    }

    if (activeConnections.value) {
      activeConnections.value[tokenId] = payload;
    }
  };

  // 检查是否有其他标签页的活跃连接
  const crossTabLoggedTokens = new Set<string>(); // 记录已输出日志的token
  const checkCrossTabConnection = (tokenId: string) => {
    const storageKey = `ws_connection_${tokenId}`;
    try {
      const stored = localStorage.getItem(storageKey);
      if (stored) {
        const state = JSON.parse(stored);
        const isRecent = Date.now() - state.timestamp < 30000; // 30秒内的状态认为是活跃的
        const isDifferentSession = state.sessionId !== currentSessionId;

        if (
          isRecent
          && isDifferentSession
          && (state.action === "connecting" || state.action === "connected")
        ) {
          // 只在首次检测到时输出日志，避免刷屏
          if (!crossTabLoggedTokens.has(tokenId)) {
            wsLogger.debug(`检测到其他标签页的活跃连接: ${tokenId}`);
            crossTabLoggedTokens.add(tokenId);

            // 30秒后清除记录，允许再次提示
            setTimeout(() => {
              crossTabLoggedTokens.delete(tokenId);
            }, 30000);
          }
          return state;
        }
      }
    } catch (error) {
      wsLogger.warn("检查跨标签页连接状态失败:", error);
    }
    return null;
  };

  // 获取连接状态（兼容跨标签页场景）
  const getWebSocketStatus = (tokenId: string): string => {
    const connection = wsConnections.value[tokenId];
    if (connection) {
      return connection.status;
    }

    // 如果本地没有连接，检查是否有其他标签页的活跃连接
    const crossTabState = checkCrossTabConnection(tokenId);
    if (crossTabState) {
      return crossTabState.action;
    }

    return "disconnected";
  };

  // WebSocket连接管理（重构版 - 防重连）
  /**
   * 连接复用判定：同一账号已连接、且 Token 未变化时，直接复用现有连接。
   * 各功能卡片/按钮都是直接调用 createWebSocketConnection，原实现每调一次就
   * 「优雅关闭旧连接 → 重新握手」，重建窗口内必然经历一次断连（任务在途的命令会失败），
   * 断连还会进入刷新 Token 判定 → 用户感知就是「点个按钮连接就不稳定」。
   * @returns 可复用则返回现有 client，否则 null
   */
  const reuseExistingConnection = (
    tokenId: string,
    base64Token: string,
    onConnect?: () => void,
  ) => {
    const existing = wsConnections.value[tokenId];
    if (!existing || existing.status !== "connected" || !existing.client) return null;
    let incoming = base64Token;
    try {
      const parsed = parseBase64Token(base64Token);
      incoming = parsed.success ? parsed.data.actualToken : base64Token;
    } catch {
      /* 解析异常时按原串比较 */
    }
    // Token 变了（刚刷新过）必须重建，否则会拿旧凭证的会话继续用
    if (existing.actualToken && incoming && existing.actualToken !== incoming) return null;
    wsLogger.debug(`复用已有连接，跳过重建: ${tokenId}`);
    if (onConnect) {
      try {
        onConnect();
      } catch {
        /* 回调异常不影响复用 */
      }
    }
    return existing.client;
  };

  const createWebSocketConnection = async (
    tokenId: string,
    base64Token: string,
    customWsUrl = null,
    onConnect?: () => void,
    options: { origin?: "manual" | "batch" | string; force?: boolean } = {},
  ) => {
    wsLogger.info(`开始创建连接: ${tokenId}`);

    // ✅ 提升到函数级：catch 中需要用它判断「当前 store 条目是否仍属于本次尝试」，
    //    避免异常清理时误删后来者（并发调用）新建的连接。
    let attemptClientKey: string | null = null;

    // ✅ 已连接且 Token 未变 → 直接复用（force=true 时跳过，用于换代理 / 400340 等确需重建的场景）
    if (!options.force) {
      const reused = reuseExistingConnection(tokenId, base64Token, onConnect);
      if (reused) return reused;
    }

    // 清除主动断开标记，允许后续自动重连
    intentionallyDisconnected.delete(tokenId);

    // 1. 获取连接锁，防止竞态条件
    const lockAcquired = await acquireConnectionLock(tokenId, "connect");
    if (!lockAcquired) {
      wsLogger.error(`无法获取连接锁: ${tokenId}`);
      return null;
    }

    try {
      // 2. 拿到锁后再判一次复用：等锁期间其它调用可能已经把连接建好了，
      //    此时不应再把刚建好的连接拆掉重建（并发点多个功能按钮时最容易撞上）
      if (!options.force) {
        const reusedAfterLock = reuseExistingConnection(tokenId, base64Token, onConnect);
        if (reusedAfterLock) {
          releaseConnectionLock(tokenId, "connect");
          return reusedAfterLock;
        }
      }

      // 2.1 检查跨标签页连接状态
      const crossTabState = checkCrossTabConnection(tokenId);
      if (crossTabState) {
        wsLogger.debug(`跳过创建，其他标签页已有连接: ${tokenId}`);
        releaseConnectionLock(tokenId, "connect");
        return null;
      }

      // 3. 更新跨标签页状态为连接中
      updateCrossTabConnectionState(tokenId, "connecting");

      // 4. 如果存在现有连接，先优雅关闭
      if (wsConnections.value[tokenId]) {
        wsLogger.debug(`优雅关闭现有连接: ${tokenId}`);
        await closeWebSocketConnectionAsync(tokenId);
      }

      // 5. 解析token
      const parseResult = parseBase64Token(base64Token);
      let actualToken;
      if (parseResult.success) {
        actualToken = parseResult.data.actualToken;
      } else {
        if (validateToken(base64Token)) {
          actualToken = base64Token;
        } else {
          throw new Error(`Token无效: ${parseResult.error}`);
        }
      }
      // 6. 构建WebSocket URL
      const baseWsUrl = `wss://xxz-xyzw.hortorgames.com/agent?p=${encodeURIComponent(actualToken)}&e=x&lang=chinese`;

      let wsUrl: string = customWsUrl || baseWsUrl;

      // 6.5 代理池：启用且本地隧道服务可用时，经「本地隧道 + 分配的代理」建连。
      //     批量任务 / 定时任务 / 手动连接均走此入口，统一生效。
      //     未启用、隧道不可用、无可用代理时自动回退直连。
      try {
        const wrapped = await wrapWithProxyTunnel(tokenId, wsUrl);
        if (wrapped) {
          wsLogger.info(`[代理池] ${tokenId} 经代理连接: ${wrapped.proxyUrl}`);
          wsUrl = wrapped.tunnelUrl;
        }
      } catch (e: any) {
        wsLogger.warn(`[代理池] 包装失败，回退直连: ${e?.message || e}`);
      }

      wsLogger.debug(
        `Token: ${actualToken.substring(0, 10)}...${actualToken.slice(-4)}`,
      );

      // 7. 创建新的WebSocket客户端（增强版）
      const wsClient = new XyzwWebSocketClient({
        url: wsUrl,
        utils: g_utils,
        heartbeatMs: 5000,
        idleTimeout: 5 * 60 * 1000, // 5分钟空闲超时
      });

      // 8. 设置连接状态（带会话ID）
      // 每次建连生成一个标识，供事件回调判断「事件是否属于当前连接」
      const clientKey = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      attemptClientKey = clientKey; // ✅ 供 catch 判断归属
      (wsClient as any).__connKey = clientKey;
      wsConnections.value[tokenId] = {
        client: wsClient,
        clientKey,
        status: "connecting",
        tokenId,
        // ✅ 记录连接发起方：批量/定时任务传 batch，其余（页面入口、手动按钮、保活重连）为 manual
        origin: options.origin || "manual",
        wsUrl,
        actualToken,
        sessionId: currentSessionId,
        connectedAt: null,
        lastMessage: null,
        lastError: null,
        reconnectAttempts: 0,
        randomSeedSynced: false,
        lastRandomSeedSource: null,
        lastRandomSeed: null,
      };

      // 9. 设置事件监听（增强版）
      wsClient.onConnect = () => {
        // ✅ 忽略已被替换掉的旧连接事件（重建连接时旧 socket 的 onopen 迟到）
        const curKey = wsConnections.value[tokenId]?.clientKey;
        if (curKey && curKey !== clientKey) return;
        wsLogger.wsConnect(tokenId);
        if (wsConnections.value[tokenId]) {
          wsConnections.value[tokenId].status = "connected";
          wsConnections.value[tokenId].connectedAt = new Date().toISOString();
          wsConnections.value[tokenId].reconnectAttempts = 0;
          wsConnections.value[tokenId].randomSeedSynced = false;
          wsConnections.value[tokenId].lastRandomSeedSource = null;
          wsConnections.value[tokenId].lastRandomSeed = null;
        }
        // APK 环境自动开启入站报文诊断：捕获前 20 条报文以便定位“所有命令均超时”的根因
        // 仅在 Capacitor 原生平台下生效，浏览器端不受影响
        try {
          if (
            (typeof window !== 'undefined')
            && (window as any).Capacitor
            && typeof (window as any).Capacitor.isNativePlatform === 'function'
            && (window as any).Capacitor.isNativePlatform()
          ) {
            (wsClient as any).debugInbound = true;
            (wsClient as any).debugInboundCount = 0;
            wsLogger.info(`[APK] 已启用入站报文诊断（前20条）: ${tokenId}`);
          }
        } catch (_e) { /* 诊断启用失败不影响正常流程 */ }
        // ✅ 连接成功不立即清零断开刷新计数：若「连上几秒又断」会不断清零，
        //    导致 MAX_DISCONNECT_REFRESH 失效，形成无限「刷新 Token + 重连」。
        //    改为连接稳定 30s 后再清零；断开时取消计时器（见 onDisconnect）。
        if (disconnectRefreshResetTimers[tokenId]) {
          clearTimeout(disconnectRefreshResetTimers[tokenId]);
        }
        disconnectRefreshResetTimers[tokenId] = setTimeout(() => {
          delete disconnectRefreshResetTimers[tokenId];
          if (wsConnections.value[tokenId]?.status === "connected") {
            disconnectRefreshCount.value[tokenId] = 0;
          }
        }, 30000);
        // 保活重连成功 → 重置退避次数，下次断开仍从最短间隔开始
        keepAliveReconnectAttempts.value[tokenId] = 0;
        // 换 IP 重建已成功，清空连续换路计数与未消费的「立即换 IP」标记
        handshakeSwitchAttempts[tokenId] = 0;
        try { consumeImmediateSwitchPending(tokenId); } catch { /* 忽略 */ }
        // ✅ 连接成功：清除该代理的失败累计（避免偶发抖动把可用代理误判为坏）
        try { markProxySuccess(tokenId); } catch { /* 忽略 */ }
        // ✅ 连接已成功建立，清除「主动断开」标记。
        //    内部重建连接时会先 closeWebSocketConnectionAsync（它会写入该标记），
        //    若不清除，后续断开会被当成"用户主动断开"，保活就不会自动重连了
        intentionallyDisconnected.delete(tokenId);
        updateCrossTabConnectionState(tokenId, "connected");
        releaseConnectionLock(tokenId, "connect");
        localStorage.removeItem("xyzw_chat_msg_list");
        // ✅ 深度精简：连接成功后不再自动发送 role_getroleinfo / store_getpurchase
        // 各数据改为按需获取，避免功能按钮连接时产生无关API调用：
        // - Dashboard 选中Token流程：通过 connectToken 的 onConnect 回调 → refreshGameData 获取
        // - 批量账号卡片数据：通过 refreshForBatchRoleOnly 按需获取
        // - 采购清单：由设置面板（BatchDailyTasks 设置弹窗 / DailyTaskStatus）打开时主动拉取
        // - 战斗命令的 randomSeed/battleVersion：在 sendMessageWithPromise 中懒加载
        // 调用传入的onConnect回调
        if (onConnect) {
          try {
            onConnect();
          } catch (error) {
            wsLogger.error(`onConnect回调执行失败 [${tokenId}]:`, error);
          }
        }
      };

      wsClient.onDisconnect = async (event) => {
        // ✅ 忽略「已被替换掉的旧连接」的迟到断开事件：
        //    重建连接时旧 socket 的 onclose 可能在新连接对象就位之后才到达，
        //    若不校验会直接把新连接改成 disconnected，甚至触发刷新 Token / 重连，
        //    表现为「刚连上又失败、频繁刷新 Token」
        const curKey = wsConnections.value[tokenId]?.clientKey;
        // ⚠️ 注意不能写成 `curKey && curKey !== clientKey`：
        //    条目已被 closeWebSocketConnectionAsync 删除时 curKey 为 undefined，
        //    守卫会失效，旧 socket 迟到的 onopen/onclose 仍会执行，
        //    把已删除的连接重新标记状态、甚至触发 refreshGameData 再建一条连接。
        if (curKey !== undefined && curKey !== clientKey) {
          wsLogger.debug(`忽略旧连接的断开事件（已被新连接替换） [${tokenId}]`);
          return;
        }
        // ✅ 任何断开都必须释放 connect 锁：
        //    原先只有「代理上游握手超时换 IP」这一个分支放锁，
        //    普通断开（含只触发 onclose、未触发 onerror 的握手失败）会把锁占满 30 秒，
        //    下一次连接必须空等到 300×100ms 强拆旧锁才继续 ——
        //    用户感知就是「点一下卡半分钟才动」、「换 IP 后要等半分钟」。
        try { releaseConnectionLock(tokenId, "connect"); } catch (_e) { /* ignore */ }
        const client = wsClient as any;
        const reason = event.code === 1006 ? "异常断开" : event.reason || "";
        wsLogger.wsDisconnect(tokenId, reason);
        if (wsConnections.value[tokenId]) {
          const conn = wsConnections.value[tokenId];
          conn.status = "disconnected";
          conn.randomSeedSynced = false;

          // 断开即取消「稳定 30s 清零」计时器（本次未稳定，不应清零刷新次数）
          if (disconnectRefreshResetTimers[tokenId]) {
            clearTimeout(disconnectRefreshResetTimers[tokenId]);
            delete disconnectRefreshResetTimers[tokenId];
          }

          // 判断是否需要触发Token刷新
          const refreshCount = disconnectRefreshCount.value[tokenId] || 0;
          const gameToken = gameTokens.value.find((t) => t.id === tokenId);
          // ✅ 保活账号：主动断开标记存在时不再自动重连
          //    刷新 Token 仍保留原有次数上限（避免被顶号后高频刷新），
          //    重连本身不走这里，而是交给下方 scheduleKeepAliveReconnect 的退避重连（最多 60 次）
          const keepAliveActive = isTokenKeepAlive(tokenId) && !intentionallyDisconnected.has(tokenId);
          const canRefresh = (gameToken?.importMethod === "bin" || gameToken?.importMethod === "wxQrcode" || gameToken?.importMethod === "yybQrcode" || gameToken?.importMethod === "qqQrcode" || gameToken?.importMethod === "douyinQrcode" || gameToken?.importMethod === "url")
            && !refreshingTokenIds.value.has(tokenId)
            && !intentionallyDisconnected.has(tokenId) // ✅ 主动断开（任务收尾/手动断开/400340 强制重建）不刷新 Token
            && refreshCount < MAX_DISCONNECT_REFRESH;

          // ✅ 是否经代理：经代理时 1006 更可能是出口 IP / 隧道问题，不能当 Token 失效去刷新
          const proxied = isProxied(tokenId);
          // 经代理 + 握手阶段就断开（onopen 从未触发）：浏览器只看到 1006，
          // 真实原因要问隧道服务（上游 WS 握手超时 / DNS / 拒绝等），见下方独立分支。
          const proxyHandshakeFailed =
            event.code === 1006 &&
            !conn.connectedAt &&
            !client?.fatalError &&
            proxied &&
            !intentionallyDisconnected.has(tokenId);

          // ✅ 记录顶号时间：服务端以 other login 拒绝连接时（fatalError）打标，
          //    即使连接对象随后被删除，批量任务仍能靠 isAccountConflict() 识别「被顶号」
          if (client?.fatalError) {
            markAccountConflict(tokenId, client.fatalReason);
          }

          // 情况A: _sys/fatal 导致的断开（服务端拒绝连接，如Token无效）
          if (client?.fatalError && canRefresh) {
            disconnectRefreshCount.value[tokenId] = refreshCount + 1;
            wsLogger.warn(`[WS] 服务端拒绝连接(_sys/fatal): ${client.fatalReason || '未知原因'}，触发Token刷新 (${refreshCount + 1}/${MAX_DISCONNECT_REFRESH}) [${tokenId}]`);
            await attemptTokenRefresh(tokenId, true);
          }
          // 情况B: 连接成功后极短时间内异常断开（<5秒）
          else if (event.code === 1006 && conn.connectedAt && canRefresh) {
            const connectedDuration = Date.now() - new Date(conn.connectedAt).getTime();
            if (connectedDuration < 5000) {
              if (proxied) {
                // 经代理：上报坏代理（累计到阈值自动淘汰 → 下次换出口），不刷新 Token
                const r = reportProxyFailure(tokenId, "连接后极短时间内异常断开(1006)");
                wsLogger.warn(`[WS] 经代理连接后${Math.round(connectedDuration)}ms内异常断开，判定为代理/出口问题，不刷新Token${r?.disabled ? "（该代理已拉黑）" : ""} [${tokenId}]`);
              } else {
                disconnectRefreshCount.value[tokenId] = refreshCount + 1;
                wsLogger.warn(`[WS] 连接后${Math.round(connectedDuration)}ms内异常断开，触发Token刷新 (${refreshCount + 1}/${MAX_DISCONNECT_REFRESH}) [${tokenId}]`);
                await attemptTokenRefresh(tokenId, true);
              }
            }
          }
          // 情况C: 直连握手失败（socket.onopen 未触发就断开）→ 按 Token 失效处理
          //    经代理的握手失败由下方 proxyHandshakeFailed 分支独立处理（含真实原因与换 IP）
          else if (event.code === 1006 && !conn.connectedAt && canRefresh && !proxied) {
            disconnectRefreshCount.value[tokenId] = refreshCount + 1;
            wsLogger.warn(`检测到握手失败(1006)，尝试刷新Token (${refreshCount + 1}/${MAX_DISCONNECT_REFRESH}) [${tokenId}]`);
            await attemptTokenRefresh(tokenId, true);
          }
          else if (event.code === 1006 && refreshCount >= MAX_DISCONNECT_REFRESH && !keepAliveActive) {
            wsLogger.error(`异常断开(1006)已达最大自动刷新次数(${MAX_DISCONNECT_REFRESH})，停止自动重连 [${tokenId}]，请手动重新连接`);
          }

          // ✅ 经代理握手失败：向隧道服务取回真实原因（浏览器侧只有 1006）。
          //    原实现把上报挂在 canRefresh 上、且写死「握手失败(1006)」，
          //    既读不到「上游 WS 握手超时」，也命中不了 fatal 判定，
          //    结果是同一个坏出口 IP 被反复重试、账号一直卡在刷新 Token / 阶梯退避里。
          let handshakeSwitching = false;
          if (proxyHandshakeFailed) {
            // Node 版隧道该接口「读后即删」，被别处消费时用本地缓存兜底
            const tunnelReason = (await fetchTunnelError(tokenId)) || lastTunnelErrorReason(tokenId);
            const failReason = tunnelReason || "握手失败(1006)";
            if (/上游\s*WS\s*握手超时/i.test(tunnelReason || "")) {
              const sw = forceSwitchProxyFor(tokenId, failReason);
              const attempts = (handshakeSwitchAttempts[tokenId] || 0) + 1;
              handshakeSwitchAttempts[tokenId] = attempts;
              if (sw && sw.remaining > 0 && attempts <= MAX_HANDSHAKE_SWITCH) {
                handshakeSwitching = true;
                // 让批量页 waitForConnection 不因这次断开触发 2s 快速失败（马上要用新 IP 重建）
                conn.status = "connecting";
                // 本次连接已结束，主动释放可能仍被占用的 connect 锁，避免立即重建等满 30s 超时
                releaseConnectionLock(tokenId, "connect");
                // 取消保活重连，避免 2s 后又叠一条同账号的退避重连
                cancelKeepAliveReconnect(tokenId);
                const latest = gameTokens.value.find((t) => t.id === tokenId);
                if (latest) {
                  wsLogger.warn(
                    `[代理池] [${tokenId}] 上游 WS 握手超时：弃用 ${sw.from}，立即切换下一个出口 IP 重连（第 ${attempts}/${MAX_HANDSHAKE_SWITCH} 次），不再在原 IP 上重试`,
                  );
                  createWebSocketConnection(
                    tokenId,
                    latest.token,
                    latest.wsUrl,
                    undefined,
                    { origin: (conn as any).origin || "manual", force: true },
                  ).catch((e: any) => {
                    wsLogger.warn(`[代理池] [${tokenId}] 换 IP 立即重连异常: ${e?.message || e}`);
                  });
                }
              } else {
                // 不再重建：清掉待消费标记，避免批量页误以为新连接已在进行中
                consumeImmediateSwitchPending(tokenId);
                wsLogger.warn(
                  `[代理池] [${tokenId}] 上游 WS 握手超时已弃用 ${sw?.from || "当前出口"}：` +
                    (sw?.remaining ? `连续换 IP 已达上限(${MAX_HANDSHAKE_SWITCH})` : "暂无其它可用出口 IP") +
                    "，本账号停止重试",
                );
              }
            } else {
              // 非握手超时的经代理失败：沿用原「坏代理累计/拉黑」逻辑，但带上真实原因
              const r = reportProxyFailure(tokenId, failReason);
              wsLogger.warn(`[WS] 经代理握手失败(1006): ${failReason}，判定为代理/出口问题，不刷新Token${r?.disabled ? "（该代理已拉黑）" : ""} [${tokenId}]`);
            }
          }

          // ✅ 保活兜底：无论是否触发了 Token 刷新（手动导入的 token 无法刷新、刷新失败、上号优先等待等），
          //    只要该账号开着保活且不是用户主动断开，就安排自动重连（已连上时 schedule 内部会跳过）。
          //    换 IP 立即重建时已自行安排连接，不再叠加一条退避重连。
          if (keepAliveActive && !handshakeSwitching) {
            scheduleKeepAliveReconnect(tokenId, reason || "连接断开");
          }
        }
        updateCrossTabConnectionState(tokenId, "disconnected");
      };

      wsClient.onError = (error) => {
        // ✅ 同上：旧连接的错误事件不再影响当前连接状态
        const curKey = wsConnections.value[tokenId]?.clientKey;
        if (curKey && curKey !== clientKey) return;
        wsLogger.wsError(tokenId, error);
        // ✅ 顶号兜底：连接层报错文本里带 other login 时同样打标
        markAccountConflict(tokenId, error?.message || String(error ?? ""));
        if (wsConnections.value[tokenId]) {
          wsConnections.value[tokenId].status = "error";
          wsConnections.value[tokenId].lastError = {
            timestamp: new Date().toISOString(),
            error: error.toString(),
            url: wsUrl,
          };
        }
        releaseConnectionLock(tokenId, "connect");
      };

      // 10. 设置消息监听
      wsClient.setMessageListener((message: ProtoMsg) => {
        const cmd = message?.cmd || "unknown";
        wsLogger.wsMessage(tokenId, cmd, true);

        if (wsConnections.value[tokenId]) {
          wsConnections.value[tokenId].lastMessage = {
            timestamp: new Date().toISOString(),
            data: message,
            cmd: message?.cmd,
          };
          handleGameMessage(tokenId, message, wsClient);
        }
      });

      // 11. 初始化连接
      wsClient.init();

      wsLogger.verbose(`WebSocket客户端创建成功: ${tokenId}`);
      return wsClient;
    } catch (error) {
      wsLogger.error(`创建连接失败 [${tokenId}]:`, error);
      // ✅ 关键修复：异常时必须清理已写入的 "connecting" 条目。
      //    原实现只做了跨标签页标记和放锁，既没删条目也没改状态，
      //    于是 wsConnections[tokenId].status 永久停在 "connecting" ——
      //    getWebSocketStatus 一直返回 connecting、waitForConnection 空等满 30/60 秒、
      //    卡片一直转圈且连接按钮 disabled，用户只能刷新页面。
      try {
        const stale = wsConnections.value[tokenId];
        // 只有当前条目仍属于本次尝试时才清理，避免误删后来者的新连接
        if (stale && (!attemptClientKey || stale.clientKey === attemptClientKey)) {
          stale.status = "error";
          stale.lastError = {
            timestamp: new Date().toISOString(),
            error: error instanceof Error ? error.message : String(error),
          };
          // 客户端实例若已创建则一并断开，避免残留 socket
          try { stale.client?.disconnect?.(); } catch (_e) { /* ignore */ }
          delete wsConnections.value[tokenId];
        }
      } catch (_e) { /* 清理失败不影响错误返回 */ }
      updateCrossTabConnectionState(tokenId, "disconnected");
      releaseConnectionLock(tokenId, "connect");
      return null;
    }
  };

  // 异步版本的关闭连接（优雅关闭）
  const closeWebSocketConnectionAsync = async (tokenId: string) => {
    const lockAcquired = await acquireConnectionLock(tokenId, "disconnect");
    if (!lockAcquired) {
      wsLogger.warn(`无法获取断开连接锁: ${tokenId}`);
      return;
    }

    try {
      // 标记为主动断开，禁止 refreshGameData 自动重连
      intentionallyDisconnected.add(tokenId);

      const connection = wsConnections.value[tokenId];
      if (connection && connection.client) {
        wsLogger.debug(`开始优雅关闭连接: ${tokenId}`);

        connection.status = "disconnecting";
        updateCrossTabConnectionState(tokenId, "disconnecting");

        connection.client.disconnect();

        // 等待连接完全关闭
        await new Promise((resolve) => {
          const checkDisconnected = () => {
            if (!connection.client.connected) {
              resolve();
            } else {
              setTimeout(checkDisconnected, 100);
            }
          };
          setTimeout(resolve, 5000); // 最多等待5秒
          checkDisconnected();
        });

        delete wsConnections.value[tokenId];
        // 归还代理池配额（若该连接分配过代理）
        try {
          releaseProxyFor(tokenId);
        } catch (_e) { /* 代理池未启用时忽略 */ }
        updateCrossTabConnectionState(tokenId, "disconnected");
        wsLogger.info(`连接已优雅关闭: ${tokenId}`);
      }
    } catch (error) {
      wsLogger.error(`关闭连接失败 [${tokenId}]:`, error);
    } finally {
      releaseConnectionLock(tokenId, "disconnect");
    }
  };

  // 同步版本的关闭连接（保持向后兼容）
  // ✅ 保活：默认遵守保活开关——批量任务 finally、切换选中账号、卡片级功能收尾等"自动断开"会被跳过；
  //    用户手动断开、删除账号、内部重建连接等必须真正断开的场景传 { force: true }
  const closeWebSocketConnection = (tokenId: string, options: { force?: boolean } = {}) => {
    if (!options.force && isTokenKeepAlive(tokenId)) {
      wsLogger.info(`[保活] 跳过自动断开连接 [${tokenId}]（如需断开请手动点击断开或关闭保活）`);
      return;
    }
    // 取消待执行的保活重连（真正断开后不再自动连回）
    cancelKeepAliveReconnect(tokenId);
    // 同步标记主动断开，防止 refreshGameData 触发自动重连
    intentionallyDisconnected.add(tokenId);
    closeWebSocketConnectionAsync(tokenId).catch((error) => {
      wsLogger.error(`关闭连接异步操作失败 [${tokenId}]:`, error);
    });
  };

  // 主动断开连接标记（供批量任务调用，禁止自动重连）
  const markIntentionalDisconnect = (tokenId: string) => {
    intentionallyDisconnected.add(tokenId);
  };

  // 获取WebSocket客户端
  const getWebSocketClient = (tokenId: string) => {
    return wsConnections.value[tokenId]?.client || null;
  };

  // 设置消息监听器
  const setMessageListener = (listener: any) => {
    if (selectedToken.value) {
      const connection = wsConnections.value[selectedToken.value.id];
      if (connection && connection.client) {
        connection.client.setMessageListener(listener);
      }
    }
  };

  // 设置是否显示消息
  const setShowMsg = (show: any) => {
    if (selectedToken.value) {
      const connection = wsConnections.value[selectedToken.value.id];
      if (connection && connection.client) {
        connection.client.setShowMsg(show);
      }
    }
  };

  // 发送消息到WebSocket
  const sendMessage = (
    tokenId: string,
    cmd: string,
    params = {},
    options = {},
  ) => {
    const connection = wsConnections.value[tokenId];
    if (!connection || connection.status !== "connected") {
      wsLogger.error(`WebSocket未连接，无法发送消息 [${tokenId}]`);
      return false;
    }

    try {
      const client = connection.client;
      if (!client) {
        wsLogger.error(`WebSocket客户端不存在 [${tokenId}]`);
        return false;
      }

      client.send(cmd, params, options);
      wsLogger.wsMessage(tokenId, cmd, false);

      return true;
    } catch (error) {
      wsLogger.error(`发送失败 [${tokenId}] ${cmd}:`, error.message);
      return false;
    }
  };

  // ==================== 命令级超时记录 ====================
  // 供批量任务收尾时判断「哪些账号是本轮请求超时」以便冷却补跑。
  // 注意：这两个方法必须真实存在并导出——批量页里曾用 tokenStore.getLastTimeoutError?.(...) 调用，
  // 但 store 从未实现，dev 下可选调用静默失效，打包混淆后可选调用语义丢失，直接抛
  // "_0x....[...] is not a function"（表现为任务结束时莫名报错）。
  const lastTimeoutErrors = ref<Record<string, { cmd: string; at: number; message?: string }>>({});

  const getLastTimeoutError = (tokenId: string) => lastTimeoutErrors.value[tokenId] || null;

  const clearLastTimeoutError = (tokenId: string) => {
    if (lastTimeoutErrors.value[tokenId]) {
      delete lastTimeoutErrors.value[tokenId];
    }
  };

  // ==================== 被顶号（other login）记录 ====================
  // 服务端只在「建连被拒」时回 other login；任务执行中途被顶号往往表现为命令超时 / 连接断开，
  // 错误文本里拿不到「顶号」字样。所以在连接层记录顶号时间，批量任务据此兜底判定
  //（BatchDailyTasks 的双通道判定之一：连接层顶号记录 + 错误文本）。
  // 记录独立于 wsConnections：连接对象被删除后仍能识别（覆盖「等待重连」等待窗口）。
  const CONFLICT_PATTERNS = [
    "other login",
    "other device",
    "顶号",
    "其它地方登录",
    "其他地方登录",
    "账号已在别处登录",
  ];
  /** 顶号记录有效期：30 分钟（覆盖补跑 / 等待重连窗口） */
  const CONFLICT_RECORD_TTL = 30 * 60 * 1000;
  /** tokenId → 最近一次被顶号的时间戳（会话级） */
  const conflictAtMap = new Map<string, number>();

  /** 文本是否含顶号特征 */
  const isConflictText = (text?: unknown) => {
    const msg = String(text ?? "").toLowerCase();
    if (!msg) return false;
    return CONFLICT_PATTERNS.some((p) => msg.includes(p.toLowerCase()));
  };

  /** 记录一次被顶号（非顶号文本直接忽略） */
  const markAccountConflict = (tokenId: string, reason?: unknown) => {
    if (!tokenId || !isConflictText(reason)) return false;
    conflictAtMap.set(tokenId, Date.now());
    return true;
  };

  /**
   * 查询该账号最近是否被顶号（30 分钟内有效）。
   * 用于「错误文本里没有顶号字样」时也能识别被顶号（连接层记录，连接对象被删后仍有效）。
   */
  const isAccountConflict = (tokenId: string) => {
    if (!tokenId) return false;
    const at = conflictAtMap.get(tokenId);
    if (!at) return false;
    if (Date.now() - at > CONFLICT_RECORD_TTL) {
      conflictAtMap.delete(tokenId);
      return false;
    }
    return true;
  };

  /**
   * 清除「被顶号」记录。
   * 用于定时任务执行期间主动断开/切换连接等「不是用户顶号」的场景，
   * 避免推图恢复时误套用顶号等待。
   */
  const clearAccountConflict = (tokenId: string) => {
    if (tokenId) conflictAtMap.delete(tokenId);
  };

  // Promise版发送消息
  const sendMessageWithPromise = async (
    tokenId: string,
    cmd: string,
    params = {},
    timeout = 5000,
  ) => {
    const connection = wsConnections.value[tokenId];
    if (!connection || connection.status !== "connected") {
      return Promise.reject(new Error(`WebSocket未连接 [${tokenId}]`));
    }

    const client = connection.client;
    if (!client) {
      return Promise.reject(new Error(`WebSocket客户端不存在 [${tokenId}]`));
    }

    // 为战斗相关命令自动注入 battleVersion
    const battleCommands = [
      "fight_startareaarena",
      "fight_startpvp",
      "fight_starttower",
      "fight_startboss",
      "fight_startlegionboss",
      "fight_startdungeon",
    ];
    // ★ 蟠桃战场（Payload bf）战斗类命令：官方客户端登录后即上报 randomSeed，
    //   未同步种子就进战场/布阵/行军，服务端算出的战斗数据与客户端预期不一致，
    //   会被判「客户端数据异常」。这里只补种子同步，不注入 battleVersion
    //   （抓包显示 payload_* 命令本身不带 battleVersion 字段）。
    const seedOnlyCommands = [
      "payload_enterbf",
      "payload_setbattleteam",
      "payload_startmarch",
    ];
    if (seedOnlyCommands.includes(cmd) && !connection.randomSeedSynced) {
      try {
        await client.sendWithPromise("role_getroleinfo", {}, 8000);
        wsLogger.info(`🍑 [蟠桃战场] 已按需同步随机种子 [${tokenId}]`);
      } catch (e: any) {
        wsLogger.warn(`🍑 [蟠桃战场] 随机种子同步失败 [${tokenId}]: ${e.message}`);
      }
    }
    if (battleCommands.includes(cmd)) {
      // ✅ 按需初始化1：随机种子未同步时，先拉取角色信息触发 syncRandomSeedFromStatistics
      if (!connection.randomSeedSynced) {
        try {
          await client.sendWithPromise("role_getroleinfo", {}, 8000);
          wsLogger.info(`⚔️ [战斗命令] 已按需拉取角色信息同步随机种子 [${tokenId}]`);
        } catch (e: any) {
          wsLogger.warn(`⚔️ [战斗命令] 按需拉取角色信息失败 [${tokenId}]: ${e.message}`);
        }
      }
      // ✅ 按需初始化2：battleVersion 为空时懒加载（原来在连接建立时统一获取，现改为战斗命令触发时才获取）
      if (gameData.value.battleVersion == null) {
        try {
          const levelRes = await client.sendWithPromise("fight_startlevel", {}, 8000);
          if (levelRes?.battleData?.version) {
            gameData.value.battleVersion = levelRes.battleData.version;
            wsLogger.info(`⚔️ [战斗命令] 已按需获取 battleVersion: ${levelRes.battleData.version} [${tokenId}]`);
          }
        } catch (e: any) {
          wsLogger.warn(`⚔️ [战斗命令] 按需获取 battleVersion 失败 [${tokenId}]: ${e.message}`);
        }
      }
      const battleVersion = gameData.value.battleVersion;
      params = { battleVersion, ...params };
      wsLogger.info(
        `⚔️ [战斗命令] 注入 battleVersion: ${battleVersion} [${cmd}]`,
      );
    }

    try {
      const result = await client.sendWithPromise(cmd, params, timeout);

      // 特殊日志：fight_starttower 响应
      if (cmd === "fight_starttower") {
        wsLogger.info(`🗼 [咸将塔] 收到爬塔响应 [${tokenId}]:`, result);
      }

      return result;
    } catch (error) {
      // 特殊日志：fight_starttower 错误
      if (cmd === "fight_starttower") {
        wsLogger.error(`🗼 [咸将塔] 爬塔请求失败 [${tokenId}]:`, error.message);
      }
      // 记录命令级超时（供批量任务收尾判断是否需要冷却补跑）
      const messageText = String((error as any)?.message || error || "");
      if (/超时|timeout|timed out/i.test(messageText)) {
        lastTimeoutErrors.value[tokenId] = { cmd, at: Date.now(), message: messageText };
      }
      // ✅ 400340 统一换 IP（命令层挂载，覆盖所有执行路径）：
      //    之前只在批量日常 runner（dailyTaskRunner）里检测 400340，定时任务 / 挂机 / 闯关等
      //    独立任务模块完全没接 → 限流后永远直连（表现为「直连 N 次、代理 0 次」）。
      //    所有任务的命令都经过本包装层，在这里检测并切换代理路由 + 打「待重建连接」标记，
      //    由批量页 ensureConnection 建连时强制重建 → 重新分配代理 → 真正换出口 IP。
      if (/服务器错误:\s*400340\b/.test(messageText)) {
        try {
          const switched = handle400340ForToken(tokenId);
          if (switched) {
            wsLogger.warn(
              `🔁 [400340] [${tokenId}] 已切换代理路由（${switched.mode === "switch-proxy" ? `避开 ${switched.proxy}` : "直连→代理"}），下次建连生效`,
            );
          }
        } catch { /* 换 IP 失败不影响原错误抛出 */ }
      }
      return Promise.reject(error);
    }
  };

  // 发送心跳消息
  const sendHeartbeat = (tokenId: string) => {
    return sendMessage(tokenId, "heart_beat");
  };

  // 发送获取角色信息请求（异步处理）
  // options.silentRole=true 时：仅为功能内部取数（返回 roleInfo），响应到达后不更新 tokenGameDataMap，
  // 账号卡片灯神数据不会被该次拉取刷新（静默标记由 handleGameMessage 消费，见 role_getroleinforesp 分支）
  const sendGetRoleInfo = async (
    tokenId: string,
    params = {},
    retryCount = 0,
    options: { silentRole?: boolean } = {},
  ) => {
    try {
      // 静默模式登记：响应到达 handleGameMessage 时消费；超时/异常未收到响应则延时兜底清理，避免残留
      if (options?.silentRole) {
        silentRoleGetTokenIds.add(tokenId);
        setTimeout(() => silentRoleGetTokenIds.delete(tokenId), 20000);
      }
      // 增加超时时间到15秒，并添加重试机制
      const timeout = 15000;
      const roleInfo = await sendMessageWithPromise(
        tokenId,
        "role_getroleinfo",
        params,
        timeout,
      );

      // 手动更新游戏数据（因为响应可能不会自动触发消息处理）
      if (roleInfo) {
        gameData.value.roleInfo = roleInfo;
        gameData.value.lastUpdated = new Date().toISOString();
        gameLogger.verbose("角色信息已通过 Promise 更新");
      }

      // 获取月度任务数据
      try {
        await sendGetMonthlyActivity(tokenId);
      } catch (error) {
        gameLogger.warn(`获取月度任务数据失败 [${tokenId}]:`, error.message);
      }

      return roleInfo;
    } catch (error) {
      gameLogger.error(`获取角色信息失败 [${tokenId}]:`, error.message);

      // 重试机制：最多重试2次，每次间隔1秒
      if (retryCount < 2) {
        gameLogger.info(
          `正在重试获取角色信息 [${tokenId}]，重试次数: ${retryCount + 1}`,
        );
        await new Promise((resolve) => setTimeout(resolve, 1000));
        return sendGetRoleInfo(tokenId, params, retryCount + 1, options);
      }

      throw error;
    }
  };

  // 发送获取月度任务数据请求
  const sendGetMonthlyActivity = async (tokenId: string) => {
    try {
      const result = await sendMessageWithPromise(
        tokenId,
        "activity_get",
        {},
        10000,
      );
      const act = result?.activity || result?.body?.activity || result;
      if (act) {
        // 更新到tokenGameDataMap（用于批量显示）
        updateTokenGameData(tokenId, { monthActivity: act });
        // 更新当前选中token的游戏数据
        if (selectedTokenId.value === tokenId) {
          gameData.value.monthActivity = act;
        }
      }
      return act;
    } catch (error) {
      gameLogger.error(`获取月度任务数据失败 [${tokenId}]:`, error.message);
      throw error;
    }
  };

  // 发送获取数据版本请求
  const sendGetDataBundleVersion = (tokenId: string, params = {}) => {
    return sendMessageWithPromise(tokenId, "system_getdatabundlever", params);
  };

  // 发送签到请求
  const sendSignIn = (tokenId: string) => {
    return sendMessageWithPromise(tokenId, "system_signinreward");
  };

  // 发送领取日常任务奖励
  const sendClaimDailyReward = (tokenId: string, rewardId = 0) => {
    return sendMessageWithPromise(tokenId, "task_claimdailyreward", {
      rewardId,
    });
  };

  // 发送获取队伍信息
  const sendGetTeamInfo = (tokenId: string, params = {}) => {
    return sendMessageWithPromise(tokenId, "presetteam_getinfo", params);
  };

  // 发送消息到世界
  const sendMessageToWorld = (tokenId: string, message: string) => {
    return sendMessageWithPromise(tokenId, "system_sendchatmessage", { channel: 1, emojiId: 0, extra: null, msg: message, msgType: 1 });
  };
  // 发送消息到俱乐部
  const sendMessageToLegion = (tokenId: string, message: string) => {
    return sendMessageWithPromise(tokenId, "system_sendchatmessage", { channel: 2, emojiId: 0, extra: null, msg: message, msgType: 1 });
  };

  // 发送自定义游戏消息
  const sendGameMessage = (
    tokenId: string,
    cmd: string,
    params = {},
    options = {},
  ) => {
    if (options.usePromise) {
      return sendMessageWithPromise(tokenId, cmd, params, options.timeout);
    } else {
      return sendMessage(tokenId, cmd, params, options);
    }
  };

  // 获取当前塔层数
  const getCurrentTowerLevel = () => {
    try {
      // 从游戏数据中获取塔信息
      const roleInfo = gameData.value.roleInfo;
      if (!roleInfo || !roleInfo.role) {
        gameLogger.warn("角色信息不存在");
        return null;
      }

      const tower = roleInfo.role.tower;
      if (!tower) {
        gameLogger.warn("塔信息不存在");
        return null;
      }

      // 可能的塔层数字段（根据实际数据结构调整）
      const level
        = tower.level || tower.currentLevel || tower.floor || tower.stage;

      // 当前塔层数
      return level;
    } catch (error) {
      gameLogger.error("获取塔层数失败:", error);
      return null;
    }
  };

  // 获取详细塔信息
  const getTowerInfo = () => {
    try {
      const roleInfo = gameData.value.roleInfo;
      if (!roleInfo || !roleInfo.role) {
        return null;
      }

      return roleInfo.role.tower || null;
    } catch (error) {
      gameLogger.error("获取塔信息失败:", error);
      return null;
    }
  };

  // 自动刷新Token的定时器
  let autoRefreshTimer: number | null = null;

  // 正在执行任务的Token ID集合
  const runningTokens = ref<Set<string>>(new Set());

  // 标记Token为正在执行任务
  const setTokenRunning = (tokenId: string, isRunning: boolean) => {
    if (isRunning) {
      runningTokens.value.add(tokenId);
      tokenLogger.debug(`Token标记为正在执行任务: ${tokenId}`);
    } else {
      runningTokens.value.delete(tokenId);
      tokenLogger.debug(`Token标记为任务完成: ${tokenId}`);
    }
  };

  // 检查Token是否正在执行任务
  const isTokenRunning = (tokenId: string): boolean => {
    return runningTokens.value.has(tokenId);
  };

  // 启动自动刷新Token（已禁用）
  const startAutoRefresh = () => {
    tokenLogger.info("自动刷新Token功能已禁用");
    // 原有的每3小时自动刷新逻辑已取消
    // 如需启用，请在定时任务执行前手动刷新Token
  };

  // 停止自动刷新Token
  const stopAutoRefresh = () => {
    if (autoRefreshTimer) {
      clearInterval(autoRefreshTimer);
      autoRefreshTimer = null;
      tokenLogger.info("自动刷新Token已停止");
    }
  };

  // 工具方法
  const exportTokens = () => {
    return {
      tokens: gameTokens.value,
      exportedAt: new Date().toISOString(),
      version: "2.0",
    };
  };

  const importTokens = (data: any) => {
    try {
      if (data.tokens && Array.isArray(data.tokens)) {
        gameTokens.value = data.tokens;
        return {
          success: true,
          message: `成功导入 ${data.tokens.length} 个Token`,
        };
      } else {
        return { success: false, message: "导入数据格式错误" };
      }
    } catch (error) {
      return { success: false, message: `导入失败：${error.message}` };
    }
  };

  const clearAllTokens = async () => {
    // 关闭所有WebSocket连接（清空账号属强制操作，忽略保活）
    Object.keys(wsConnections.value).forEach((tokenId) => {
      cancelKeepAliveReconnect(tokenId);
      closeWebSocketConnection(tokenId, { force: true });
    });

    gameTokens.value = [];
    selectedTokenId.value = null;

    // 清空IndexedDB
    await clearAll();
  };

  const cleanExpiredTokens = async () => {
    const now = new Date();
    const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    // 找出需要清理的token
    const tokensToRemove = gameTokens.value.filter((token) => {
      // URL和bin文件导入的token设为长期有效，不会过期
      // 升级为长期有效的token也不会过期
      if (
        token.importMethod === "url"
        || token.importMethod === "bin"
        || token.importMethod === "wxQrcode"
        || token.importMethod === "yybQrcode"
        || token.importMethod === "qqQrcode"
        || token.importMethod === "douyinQrcode"
        || token.upgradedToPermanent
      ) {
        return false;
      }
      // 手动导入的token按原逻辑处理（24小时过期）
      const lastUsed = new Date(token.lastUsed || token.createdAt);
      return lastUsed <= oneDayAgo;
    });

    const cleanedCount = tokensToRemove.length;

    // 逐个删除，触发清理逻辑（WebSocket断开、IndexedDB删除等）
    for (const token of tokensToRemove) {
      await removeToken(token.id);
    }

    return cleanedCount;
  };

  // 将现有token升级为长期有效
  const upgradeTokenToPermanent = (tokenId: string) => {
    const token = gameTokens.value.find((t) => t.id === tokenId);
    if (
      token
      && !token.upgradedToPermanent
      && token.importMethod !== "url"
      && token.importMethod !== "bin"
      && token.importMethod !== "wxQrcode"
      && token.importMethod !== "yybQrcode"
      && token.importMethod !== "qqQrcode"
      && token.importMethod !== "douyinQrcode"
    ) {
      updateToken(tokenId, {
        upgradedToPermanent: true,
        upgradedAt: new Date().toISOString(),
      });
      return true;
    }
    return false;
  };

  // 检查Token是否即将过期（剩余时间小于1小时）
  const isTokenExpiringSoon = (token: TokenData): boolean => {
    if (token.upgradedToPermanent)
      return false; // 长期有效Token不需要检查
    if (!token.expiresAt)
      return true; // 没有过期时间的Token需要检查

    const now = new Date();
    const expiresAt = new Date(token.expiresAt);
    const timeUntilExpiry = expiresAt.getTime() - now.getTime();
    return timeUntilExpiry < 60 * 60 * 1000; // 1小时内过期
  };

  // 定期检查并刷新即将过期的Token
  let tokenRefreshInterval: number | null = null;

  const startTokenRefreshInterval = () => {
    // 每30分钟检查一次
    if (tokenRefreshInterval)
      clearInterval(tokenRefreshInterval);

    tokenRefreshInterval = window.setInterval(async () => {
      wsLogger.info("开始定期检查Token状态");

      // 过滤出需要检查的Token
      const tokensToCheck = gameTokens.value.filter((token) => {
        // 跳过长期有效Token和手动导入的Token
        if (token.upgradedToPermanent)
          return false;
        if (token.importMethod === "manual")
          return false;
        return true;
      });

      wsLogger.info(`检查 ${tokensToCheck.length} 个Token的过期状态`);

      // 检查并刷新即将过期的Token
      let refreshedCount = 0;
      for (const token of tokensToCheck) {
        try {
          // 检查是否需要刷新
          if (isTokenExpiringSoon(token)) {
            wsLogger.info(`Token即将过期，尝试刷新: ${token.name} [${token.id}]`);
            const success = await attemptTokenRefresh(token.id);
            if (success) {
              refreshedCount++;
              wsLogger.info(`Token刷新成功: ${token.name}`);
            } else {
              wsLogger.warn(`Token刷新失败: ${token.name}`);
            }
            // 添加短暂延迟避免请求过于频繁
            await new Promise((resolve) => setTimeout(resolve, 300));
          }
        } catch (error) {
          wsLogger.warn(`检查Token状态时出错 [${token.name}]:`, error.message);
        }
      }

      wsLogger.info(`Token定期检查完成，成功刷新 ${refreshedCount} 个Token`);
    }, 30 * 60 * 1000); // 30分钟

    wsLogger.info("Token定期刷新任务已启动");
  };

  // 停止定期检查
  const stopTokenRefreshInterval = () => {
    if (tokenRefreshInterval) {
      clearInterval(tokenRefreshInterval);
      tokenRefreshInterval = null;
      wsLogger.info("Token定期刷新任务已停止");
    }
  };

  // 连接唯一性验证和监控
  const validateConnectionUniqueness = (tokenId: string) => {
    const connections = Object.values(wsConnections.value).filter(
      (conn) =>
        conn.tokenId === tokenId
        && (conn.status === "connecting" || conn.status === "connected"),
    );

    if (connections.length > 1) {
      wsLogger.warn(
        `检测到重复连接: ${tokenId}, 连接数: ${connections.length}`,
      );
      // 保留最新的连接，关闭旧连接
      const sortedConnections = connections.sort(
        (a, b) => new Date(b.connectedAt || 0) - new Date(a.connectedAt || 0),
      );

      for (let i = 1; i < sortedConnections.length; i++) {
        const oldConnection = sortedConnections[i];
        wsLogger.debug(`关闭重复连接: ${tokenId}`);
        closeWebSocketConnectionAsync(oldConnection.tokenId);
      }

      return false; // 检测到重复连接
    }

    return true; // 连接唯一
  };

  // 连接监控和清理
  const connectionMonitor = {
    // 定期检查连接状态
    startMonitoring: () => {
      setInterval(() => {
        const now = Date.now();

        // 检查连接超时（超过30秒未活动）
        Object.entries(wsConnections.value).forEach(([tokenId, connection]) => {
          const lastActivity
            = connection.lastMessage?.timestamp || connection.connectedAt;
          if (lastActivity) {
            const timeSinceActivity = now - new Date(lastActivity).getTime();
            if (
              timeSinceActivity > 30000
              && connection.status === "connected"
            ) {
              wsLogger.warn(`检测到连接可能已断开: ${tokenId}`);
              // 发送心跳检测
              if (connection.client) {
                connection.client.sendHeartbeat();
              }
            }
          }
        });

        // 清理过期的连接锁（超过10分钟）
        Object.entries(connectionLocks.value).forEach(([tokenId, lock]) => {
          if (now - lock.timestamp > 600000) {
            delete connectionLocks.value[tokenId];
            wsLogger.debug(`清理过期连接锁: ${tokenId}`);
          }
        });

        // 清理过期的跨标签页状态（超过5分钟）
        Object.entries(activeConnections.value).forEach(([tokenId, state]) => {
          if (now - state.timestamp > 300000) {
            wsLogger.debug(`清理过期跨标签页状态: ${tokenId}`);
            delete activeConnections.value[tokenId];
            localStorage.removeItem(`ws_connection_${tokenId}`);
          }
        });
      }, 10000); // 每10秒检查一次
    },

    // 获取连接统计信息
    getStats: () => {
      const duplicateTokens: string[] = [];
      const stats = {
        totalConnections: Object.keys(wsConnections.value).length,
        connectedCount: 0,
        connectingCount: 0,
        disconnectedCount: 0,
        errorCount: 0,
        duplicateTokens,
        activeLocks: Object.keys(connectionLocks.value).length,
        crossTabStates: Object.keys(activeConnections.value).length,
      };

      // 统计连接状态
      const tokenCounts = new Map();
      Object.values(wsConnections.value).forEach((connection) => {
        stats[`${connection.status}Count`]++;

        // 检测重复token
        const count = tokenCounts.get(connection.tokenId) || 0;
        tokenCounts.set(connection.tokenId, count + 1);

        if (count > 0) {
          stats.duplicateTokens.push(connection.tokenId);
        }
      });

      return stats;
    },

    // 强制清理所有连接
    forceCleanup: async () => {
      wsLogger.info("开始强制清理所有连接...");

      const cleanupPromises = Object.keys(wsConnections.value).map((tokenId) =>
        closeWebSocketConnectionAsync(tokenId),
      );

      await Promise.all(cleanupPromises);

      // 清理所有锁和状态
      Object.keys(connectionLocks.value).forEach((key) => {
        delete connectionLocks.value[key];
      });
      Object.keys(activeConnections.value).forEach((key) => {
        delete activeConnections.value[key];
      });

      // 清理localStorage中的跨标签页状态
      Object.keys(localStorage).forEach((key) => {
        if (key.startsWith("ws_connection_")) {
          localStorage.removeItem(key);
        }
      });

      wsLogger.info("强制清理完成");
    },
  };

  // 监听localStorage变化（跨标签页通信）
  const setupCrossTabListener = () => {
    window.addEventListener("storage", (event) => {
      if (event.key?.startsWith("ws_connection_")) {
        const tokenId = event.key.replace("ws_connection_", "");
        wsLogger.debug(
          `检测到跨标签页连接状态变化: ${tokenId}`,
          event.newValue,
        );

        // 如果其他标签页建立了连接，考虑关闭本标签页的连接
        if (event.newValue) {
          try {
            const newState = JSON.parse(event.newValue);
            const localConnection = wsConnections.value[tokenId];

            if (
              newState.action === "connected"
              && newState.sessionId !== currentSessionId
              && localConnection?.status === "connected"
            ) {
              wsLogger.info(
                `检测到其他标签页已连接同一token，关闭本地连接: ${tokenId}`,
              );
              closeWebSocketConnectionAsync(tokenId);
            }
          } catch (error) {
            wsLogger.warn("解析跨标签页状态失败:", error);
          }
        }
      }
    });
  };

  // 初始化
  const initTokenStore = () => {
    // // 恢复数据
    // const savedTokens = localStorage.getItem('gameTokens')
    // const savedSelectedId = localStorage.getItem('selectedTokenId')

    // if (savedTokens) {
    //   try {
    //     gameTokens.value = JSON.parse(savedTokens)
    //   } catch (error) {
    //     tokenLogger.error('解析Token数据失败:', error.message)
    //     gameTokens.value = []
    //   }
    // }

    // if (savedSelectedId) {
    //   selectedTokenId.value = savedSelectedId
    // }

    // 账号是用户手动添加的资产，启动时不再按「24h 未使用」自动删除：
    // 添加后隔天重开会出现「账号全部消失」，且用系统时间判定容易误删。
    // 「清理过期 Token」只保留为 Token 管理页的手动操作入口。
    // 启动连接监控
    connectionMonitor.startMonitoring();
    // // 启动自动刷新Token - 已取消
    // startAutoRefresh();

    // 设置跨标签页监听
    setupCrossTabListener();

    // BIN 备份启动完整性校验（延迟 2s 避免阻塞启动）
    setTimeout(async () => {
      try {
        const stats = await verifyAllBinBackups(gameTokens.value);
        if (stats.repaired > 0) {
          tokenLogger.info(`BIN 备份启动校验完成: 修复 ${stats.repaired}/${stats.total} 个 (${stats.totalSizeKB}KB)`);
        }
      } catch (e) {
        // 静默，备份校验失败不影响主流程
      }
    }, 2000);

    tokenLogger.info("Token Store 初始化完成，连接监控已启动");
  };
  const setBattleVersion = (version: number | null) => {
    gameData.value.battleVersion = version;
    gameData.value.lastUpdated = new Date().toISOString();
  };

  const getBattleVersion = () => {
    return gameData.value.battleVersion;
  };

  // =====================
  // Token分组管理方法
  // =====================

  /**
   * 创建新的分组
   */
  const createTokenGroup = (name: string, color: string = "#1677ff") => {
    const group: TokenGroup = {
      id: `group_${Date.now()}${Math.random().toString(36).slice(2)}`,
      name,
      color,
      tokenIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    tokenGroups.value.push(group);
    return group;
  };

  /**
   * 删除分组
   */
  const deleteTokenGroup = (groupId: string) => {
    const index = tokenGroups.value.findIndex((g) => g.id === groupId);
    if (index !== -1) {
      tokenGroups.value.splice(index, 1);
    }
  };

  /**
   * 更新分组信息
   */
  const updateTokenGroup = (
    groupId: string,
    updates: Partial<TokenGroup>,
  ) => {
    const group = tokenGroups.value.find((g) => g.id === groupId);
    if (group) {
      Object.assign(group, updates, {
        updatedAt: new Date().toISOString(),
      });
    }
  };

  /**
   * 添加token到分组
   */
  const addTokenToGroup = (groupId: string, tokenId: string) => {
    const group = tokenGroups.value.find((g) => g.id === groupId);
    if (group && !group.tokenIds.includes(tokenId)) {
      group.tokenIds.push(tokenId);
      group.updatedAt = new Date().toISOString();
    }
  };

  /**
   * 从分组移除token
   */
  const removeTokenFromGroup = (groupId: string, tokenId: string) => {
    const group = tokenGroups.value.find((g) => g.id === groupId);
    if (group) {
      const index = group.tokenIds.indexOf(tokenId);
      if (index !== -1) {
        group.tokenIds.splice(index, 1);
        group.updatedAt = new Date().toISOString();
      }
    }
  };

  /**
   * 获取token所属的分组
   */
  const getTokenGroups = (tokenId: string): TokenGroup[] => {
    return tokenGroups.value.filter((g) => g.tokenIds.includes(tokenId));
  };

  /**
   * 获取分组中的所有token ID
   */
  const getGroupTokenIds = (groupId: string): string[] => {
    const group = tokenGroups.value.find((g) => g.id === groupId);
    return group ? group.tokenIds : [];
  };

  /**
   * 获取分组中有效的（存在于gameTokens中的）token ID
   */
  const getValidGroupTokenIds = (groupId: string): string[] => {
    const tokenIds = getGroupTokenIds(groupId);
    const validTokenIds = gameTokens.value.map((t) => t.id);
    return tokenIds.filter((id) => validTokenIds.includes(id));
  };

  /**
   * 移除不存在的token从所有分组
   */
  const cleanupInvalidTokens = () => {
    const validTokenIds = new Set(gameTokens.value.map((t) => t.id));
    tokenGroups.value.forEach((group) => {
      group.tokenIds = group.tokenIds.filter((id) => validTokenIds.has(id));
    });
  };

  // 导出分组
  const exportTokenGroups = async () => {
    const exportData = {
      version: "1.0",
      exportDate: new Date().toISOString(),
      groups: tokenGroups.value,
    };

    const dataStr = JSON.stringify(exportData, null, 2);
    const dataBlob = new Blob([dataStr], { type: "application/json" });
    const filename = `token-groups-${new Date().toISOString().split("T")[0]}.json`;

    const result = await downloadFile(dataBlob, filename);

    tokenLogger.info("分组导出成功");
    return result;
  };

  // 导入分组
  const importTokenGroups = (jsonData: string, replace: boolean = false) => {
    try {
      const importData = JSON.parse(jsonData);

      if (!importData.groups || !Array.isArray(importData.groups)) {
        throw new Error("无效的分组数据格式");
      }

      // 验证分组数据结构
      const validGroups = importData.groups.filter((group: any) => {
        return group.id && group.name && Array.isArray(group.tokenIds);
      });

      if (validGroups.length === 0) {
        throw new Error("没有有效的分组数据");
      }

      if (replace) {
        // 替换所有分组
        tokenGroups.value = validGroups;
      } else {
        // 合并分组（避免ID冲突）
        const existingIds = new Set(tokenGroups.value.map((g) => g.id));
        const newGroups = validGroups.filter((group: TokenGroup) => !existingIds.has(group.id));
        tokenGroups.value.push(...newGroups);
      }

      // 清理无效的token引用
      cleanupInvalidTokens();

      tokenLogger.info(`成功导入 ${validGroups.length} 个分组`);
      return true;
    } catch (error) {
      tokenLogger.error("分组导入失败:", error);
      throw error;
    }
  };

  // // 启动Token定期刷新任务 - 已取消
  // startTokenRefreshInterval();

  // 清理函数
  onUnmounted(() => {
    stopTokenRefreshInterval();
    stopAutoRefresh();
  });

  return {
    // 状态
    gameTokens,
    selectedTokenId,
    wsConnections,
    gameData,
    tokenAutoRefreshStatus,
    wsConnectionLogs,
    globalLogs,
    pushGlobalLog,
    runningTokens,

    // 计算属性
    hasTokens,
    selectedToken,
    selectedTokenRoleInfo,

    // Token管理方法
    addToken,
    updateToken,
    removeToken,
    selectToken,

    // Base64解析方法
    parseBase64Token,
    importBase64Token,

    // WebSocket方法
    createWebSocketConnection,
    closeWebSocketConnection,
    markIntentionalDisconnect,
    // 命令级超时记录（批量任务收尾补跑判断用）
    getLastTimeoutError,
    clearLastTimeoutError,
    // 被顶号（other login）记录：连接层打标 + 查询（批量任务兜底判定「被顶号」用）
    markAccountConflict,
    isAccountConflict,
    clearAccountConflict,
    // 保活连接
    setTokenKeepAlive,
    isTokenKeepAlive,
    getWebSocketStatus,
    getWebSocketClient,
    sendMessage,
    sendMessageWithPromise,
    setMessageListener,
    setShowMsg,
    sendHeartbeat,
    sendGetRoleInfo,
    sendGetDataBundleVersion,
    sendSignIn,
    sendClaimDailyReward,
    sendGetTeamInfo,
    sendGameMessage,
    sendGetMonthlyActivity, // ✅ 刷新月度任务数据

    // 工具方法
    startAutoRefresh,
    stopAutoRefresh,
    exportTokens,
    importTokens,
    clearAllTokens,
    cleanExpiredTokens,
    upgradeTokenToPermanent,
    initTokenStore,
    setTokenRunning,
    isTokenRunning,
    attemptTokenRefresh,
    refreshGameData,
    refreshForBatchRoleOnly, // ✅ 轻量级刷新角色信息

    // 游戏内发送消息方法
    sendMessageToLegion,
    sendMessageToWorld,

    // 塔信息方法
    getCurrentTowerLevel,
    getTowerInfo,

    // battleVersion
    setBattleVersion,
    getBattleVersion,

    // 调试工具方法
    validateToken,
    debugToken: (tokenString: string) => {
      console.log("🔍 Token调试信息:");
      console.log("原始Token:", tokenString);
      const parseResult = parseBase64Token(tokenString);
      console.log("解析结果:", parseResult);
      if (parseResult.success) {
        console.log("实际Token:", parseResult.data.actualToken);
        console.log(
          "Token有效性:",
          validateToken(parseResult.data.actualToken),
        );
      }
      return parseResult;
    },

    // 连接管理增强功能
    validateConnectionUniqueness,
    connectionMonitor,
    currentSessionId: () => currentSessionId,

    // Token分组管理方法
    tokenGroups,
    createTokenGroup,
    deleteTokenGroup,
    updateTokenGroup,
    addTokenToGroup,
    removeTokenFromGroup,
    getTokenGroups,
    getGroupTokenIds,
    getValidGroupTokenIds,
    cleanupInvalidTokens,
    exportTokenGroups,
    importTokenGroups,

    // Token游戏数据管理（用于批量显示）
    tokenGameDataMap,
    getTokenGameData,
    updateTokenGameData,

    // Token活跃度管理（用于批量排序）
    tokenActivityMap,
    getTokenActivity,
    setTokenActivity,

    // 开发者工具
    devTools: {
      getConnectionStats: () => connectionMonitor.getStats(),
      forceCleanup: () => connectionMonitor.forceCleanup(),
      showConnectionLocks: () => Object.keys(connectionLocks.value),
      showCrossTabStates: () => Object.keys(activeConnections.value),
      testDuplicateConnection: (tokenId: string) => {
        // 降噪
        const token = gameTokens.value.find((t) => t.id === tokenId);
        if (token) {
          // 故意创建第二个连接进行测试
          createWebSocketConnection(`${tokenId}_test`, token.token);
        }
      },
    },
  };
});
