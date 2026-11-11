<template>
  <div class="status-card daily-task">
    <div class="card-header">
      <img
        alt="每日任务"
        class="status-icon"
        src="/icons/174023274867420.png"
      >
      <div class="status-info">
        <h3>每日任务</h3>
        <p>当前进度</p>
      </div>
      <div class="header-right">
        <div
          class="status-badge"
          :class="{ completed: isFull }"
          @click="showTaskDetails = true"
        >
          <div class="status-dot" :class="{ completed: isFull }"></div>
          <span>任务详情</span>
        </div>

        <button
          class="settings-gear"
          title="任务设置"
          @click="showSettings = true"
        >
          <svg
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            viewBox="0 0 24 24"
          >
            <path
              d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.240.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281z"
            />
            <path d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
        </button>
      </div>
    </div>

    <!-- 卡片内容区域（自适应填充高度，居中展示） -->
    <div class="card-content">
      <!-- 进度条 -->
      <div class="progress-container">
        <n-progress
          rail-color="#f3f4f6"
          type="line"
          :border-radius="4"
          :color="progressColor"
          :height="8"
          :percentage="dailyPointPercentage"
        ></n-progress>
        <div class="progress-text">{{ dailyPoint }}/110</div>
      </div>

      <!-- 提示信息 -->
      <div class="info-container">右上角小齿轮有惊喜</div>
    </div>

    <!-- 一键执行按钮 -->
    <div class="card-actions">
      <button
        class="action-button"
        :disabled="busy || !isConnected"
        @click="runDailyFix"
      >
        <span v-if="busy" class="loading-text">
          <svg class="loading-icon" viewBox="0 0 24 24">
            <path
              d="M12 22c5.421 0 10-4.579 10-10h-2c0 4.337-3.663 8-8 8s-8-3.663-8-8c0-4.336 3.663-8 8-8V2C6.579 2 2 6.58 2 12c0 5.421 4.579 10 10 10z"
              fill="currentColor"
            />
          </svg>
          执行中...
        </span>
        <span v-else-if="!isConnected">WebSocket未连接</span>
        <span v-else>一键补差</span>
      </button>
    </div>

    <!-- 任务设置模态框 -->
    <n-modal
      preset="card"
      style="width: 92%; max-width: 600px"
      v-model:show="showSettings"
      :segmented="{ content: true }"
    >
      <template #header>
        <div class="st-modal-header">
          <span class="st-modal-icon">⚙️</span>
          <span>任务设置</span>
        </div>
      </template>

      <div class="st-settings-body">
        <!-- 阵容配置 -->
        <div class="st-section">
          <div class="st-section-title"><span class="st-section-icon">🎯</span>阵容配置</div>
          <div class="st-section-grid">
            <div class="st-field">
              <label class="st-label">竞技场</label>
              <n-select size="small" v-model:value="settings.arenaFormation" :options="formationOptions" />
            </div>
            <div class="st-field">
              <label class="st-label">BOSS</label>
              <n-select size="small" v-model:value="settings.bossFormation" :options="formationOptions" />
            </div>
          </div>
        </div>

        <!-- 战斗次数 -->
        <div class="st-section">
          <div class="st-section-title"><span class="st-section-icon">⚔️</span>战斗次数</div>
          <div class="st-section-grid st-grid-2">
            <div class="st-field">
              <label class="st-label">俱乐部BOSS</label>
              <n-select size="small" v-model:value="settings.bossTimes" :options="bossTimesOptions" />
            </div>
            <div class="st-field">
              <label class="st-label">每日BOSS</label>
              <n-select size="small" v-model:value="settings.dailyBossTimes" :options="dailyBossTimesOptions" />
            </div>
          </div>
        </div>

        <!-- 延迟设置 -->
        <div class="st-section">
          <div class="st-section-title"><span class="st-section-icon">⏱️</span>延迟设置</div>
          <div class="st-section-grid st-grid-2">
            <div class="st-field">
              <label class="st-label">命令延迟 (ms)</label>
              <n-input-number size="small" v-model:value="settings.commandDelay" :max="5000" :min="0" :step="100" />
            </div>
            <div class="st-field">
              <label class="st-label">任务延迟 (ms)</label>
              <n-input-number size="small" v-model:value="settings.taskDelay" :max="5000" :min="0" :step="100" />
            </div>
          </div>
        </div>

        <!-- 功能开关 -->
        <div class="st-section">
          <div class="st-section-title"><span class="st-section-icon">🔔</span>功能开关</div>
          <div class="st-switch-grid">
            <div class="st-switch-item">
              <span class="st-switch-text">领罐子</span>
              <n-switch v-model:value="settings.claimBottle" size="small" />
            </div>
            <div class="st-switch-item">
              <span class="st-switch-text">领挂机</span>
              <n-switch v-model:value="settings.claimHangUp" size="small" />
            </div>
            <div class="st-switch-item">
              <span class="st-switch-text">竞技场</span>
              <n-switch v-model:value="settings.arenaEnable" size="small" />
              <n-input-number v-model:value="settings.arenaFightCount" :min="1" :max="100" :step="1" size="small" style="width: 60px; margin-left: 4px;" />
            </div>
            <div class="st-switch-item">
              <span class="st-switch-text">开宝箱</span>
              <n-switch v-model:value="settings.openBox" size="small" />
            </div>
            <div class="st-switch-item">
              <span class="st-switch-text">邮件奖励</span>
              <n-switch v-model:value="settings.claimEmail" size="small" />
            </div>
            <div class="st-switch-item">
              <span class="st-switch-text">俱乐部签到</span>
              <n-switch v-model:value="settings.clubSignin" size="small" />
            </div>
            <div class="st-switch-item">
              <span class="st-switch-text">黑市购买</span>
              <n-switch v-model:value="settings.blackMarketPurchase" size="small" />
            </div>
            <div class="st-switch-item">
              <span class="st-switch-text">付费招募</span>
              <n-switch v-model:value="settings.payRecruit" size="small" />
            </div>
          </div>
        </div>
      </div>
    </n-modal>

    <!-- 任务详情模态框 -->
    <n-modal
      preset="card"
      style="width: 90%; max-width: 400px"
      title="每日任务详情"
      v-model:show="showTaskDetails"
    >
      <template #header>
        <div class="modal-header">
          <n-icon>
            <Calendar></Calendar>
          </n-icon>
          <span>每日任务详情</span>
          <button
            class="refresh-button"
            :disabled="busy"
            @click="handleRefreshTaskStatus"
          >
            <n-icon>
              <Refresh></Refresh>
            </n-icon>
            刷新状态
          </button>
        </div>
      </template>

      <div class="task-list">
        <div v-for="task in tasks" :key="task.id" class="task-item">
          <div class="task-item-left">
            <n-icon
              class="task-status-icon"
              :class="{ completed: task.completed }"
            >
              <CheckmarkCircle v-if="task.completed"></CheckmarkCircle>
              <EllipseOutline v-else></EllipseOutline>
            </n-icon>
            <span class="task-name">{{ task.name }}</span>
          </div>
          <n-tag size="small" :type="task.completed ? 'success' : 'default'">
            {{ task.completed ? "已完成" : "未完成" }}
          </n-tag>
        </div>
      </div>
    </n-modal>

    <!-- 执行日志模态框 -->
    <n-modal
      preset="card"
      style="width: 90%; max-width: 500px"
      title="任务执行日志"
      v-model:show="showLog"
    >
      <template #header>
        <div class="modal-header">
          <n-icon>
            <DocumentText></DocumentText>
          </n-icon>
          <span>任务执行日志</span>
        </div>
      </template>

      <div ref="logContainer" class="log-container">
        <div
          v-for="logItem in logList"
          :key="logItem.time + logItem.message"
          class="log-item"
        >
          <span class="log-time">{{ logItem.time }}</span>
          <span
            class="log-message"
            :class="{
              error: logItem.type === 'error',
              success: logItem.type === 'success',
              warning: logItem.type === 'warning',
            }"
          >
            {{ logItem.message }}
          </span>
        </div>
      </div>
    </n-modal>
  </div>
</template>

<script setup>
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  watch,
} from "vue";
import { useTokenStore } from "@/stores/tokenStore";
import { DailyTaskRunner } from "@/utils/dailyTaskRunner";
import { useMessage } from "naive-ui";
import {
  Calendar,
  CheckmarkCircle,
  DocumentText,
  EllipseOutline,
  Refresh,
  Settings,
} from "@vicons/ionicons5";

const tokenStore = useTokenStore();
const message = useMessage();

// 响应式数据
const showSettings = ref(false);
const showTaskDetails = ref(false);
const showLog = ref(false);
const busy = ref(false);
const logContainer = ref(null);

// 任务设置
const settings = reactive({
  arenaFormation: 1,
  bossFormation: 1,
  bossTimes: 2,
  dailyBossTimes: 3,
  claimBottle: true,
  payRecruit: true,
  openBox: true,
  arenaEnable: true,
  arenaFightCount: 3,
  claimHangUp: true,
  claimEmail: true,
  clubSignin: true, // 每日俱乐部签到（可在「功能开关」关闭）
  blackMarketPurchase: true,
  purchaseStrategy: 'gameListFirst',
  purchaseList: [],
  purchaseDiscounts: {},
  purchaseCnt: 15,
  commandDelay: 500,
  taskDelay: 500,
});

// 采购清单可选项
const purchaseItemOptions = [
  { itemId: 2002, name: '青铜宝箱' },
  { itemId: 2003, name: '黄金宝箱' },
  { itemId: 2004, name: '铂金宝箱' },
  { itemId: 3007, name: '武将包(红)' },
  { itemId: 3006, name: '武将包(橙)' },
  { itemId: 3005, name: '武将包(紫)' },
  { itemId: 1011, name: '普通鱼竿' },
  { itemId: 1012, name: '黄金鱼竿' },
  { itemId: 1022, name: '白玉' },
  { itemId: 1023, name: '彩玉' },
  { itemId: 1003, name: '进阶石' },
  { itemId: 1006, name: '精铁' },
  { itemId: 1026, name: '扳手' },
  { itemId: 1001, name: '招募令' },
  { itemId: 1007, name: '竞技券' },
  { itemId: 1016, name: '梦魇晶石' },
];

// 采购清单 checkbox 切换辅助函数
const togglePurchaseItem = (arr, discounts, itemId) => {
  const idx = arr.indexOf(itemId);
  if (idx >= 0) {
    arr.splice(idx, 1);
  } else {
    arr.push(itemId);
    if (!discounts) discounts = {};
    if (discounts[itemId] == null) discounts[itemId] = 10;
  }
};

// 确保采购清单折扣全部初始化（返回新对象触发响应式更新）
const initPurchaseDiscounts = (discounts) => {
  const result = { ...(discounts || {}) };
  purchaseItemOptions.forEach(item => {
    if (result[item.itemId] == null) result[item.itemId] = 10;
  });
  return result;
};

// 获取折扣值（始终返回数字，避免 undefined 导致 n-input-number 显示空白）
const getDiscount = (discounts, itemId) => {
  return discounts?.[itemId] ?? 10;
};

// 设置折扣值（显式赋值确保响应式更新）
const setDiscount = (discounts, itemId, val) => {
  const num = (val != null && val !== '') ? Number(val) : 10;
  discounts[itemId] = Math.max(1, Math.min(10, isNaN(num) ? 10 : num));
};

// 同步采购清单到游戏
const syncPurchaseBusy = ref(false);
const syncPurchaseToGame = async () => {
  if (!tokenStore.selectedToken || !isConnected.value) {
    message.warning('WebSocket未连接，无法同步');
    return;
  }
  const purchaseList = settings.purchaseList || [];
  if (purchaseList.length === 0) {
    message.warning('请先勾选采购商品');
    return;
  }
  syncPurchaseBusy.value = true;
  try {
    const discounts = settings.purchaseDiscounts || {};
    const purchaseItemList = purchaseList.map(id => ({ itemId: id, discount: discounts[id] ?? 10 }));
    const purchaseCnt = settings.purchaseCnt ?? 15;
    await tokenStore.sendMessageWithPromise(
      tokenStore.selectedToken.id,
      'store_setpurchase',
      { purchaseItemList, purchaseCnt },
      8000,
    );
    message.success(`采购清单已同步到游戏 (${purchaseItemList.length}项, 次数${purchaseCnt})`);
  } catch (e) {
    message.error(`同步失败: ${e.message}`);
  } finally {
    syncPurchaseBusy.value = false;
  }
};

// 每日任务列表
const tasks = ref([
  { id: 1, name: "登录一次游戏", completed: false, loading: false },
  { id: 2, name: "分享一次游戏", completed: false, loading: false },
  { id: 3, name: "赠送好友3次金币", completed: false, loading: false },
  { id: 4, name: "进行2次招募", completed: false, loading: false },
  { id: 5, name: "领取5次挂机奖励", completed: false, loading: false },
  { id: 6, name: "进行3次点金", completed: false, loading: false },
  { id: 7, name: "开启3次宝箱", completed: false, loading: false },
  {
    id: 12,
    name: "黑市购买1次物品（请设置采购清单）",
    completed: false,
    loading: false,
  },
  { id: 13, name: "进行1场竞技场战斗", completed: false, loading: false },
  { id: 14, name: "收获1个任意盐罐", completed: false, loading: false },
]);

// 选项配置
const formationOptions = [1, 2, 3, 4, 5, 6].map((v) => ({
  label: `阵容${v}`,
  value: v,
}));
const bossTimesOptions = [0, 1, 2, 3, 4].map((v) => ({
  label: `${v}次`,
  value: v,
}));
const dailyBossTimesOptions = [0, 1, 2, 3, 4, 5].map((v) => ({
  label: `${v}次`,
  value: v,
}));

// 计算属性
const roleInfo = computed(() => {
  return tokenStore.selectedTokenRoleInfo;
});

const roleDailyPoint = computed(() => {
  return roleInfo.value?.role?.dailyTask?.dailyPoint ?? 0;
});

const dailyPoint = computed(() => Math.min(roleDailyPoint.value, 110));
const dailyPointPercentage = computed(() => Math.round((dailyPoint.value / 110) * 100));
const isFull = computed(() => dailyPoint.value >= 110);
const progressColor = computed(() => (isFull.value ? "#10b981" : "#3b82f6"));

// WebSocket连接状态
const isConnected = computed(() => {
  if (!tokenStore.selectedToken)
    return false;
  const status = tokenStore.getWebSocketStatus(tokenStore.selectedToken.id);
  return status === "connected";
});

// 是否正在连接中
const isConnecting = computed(() => {
  if (!tokenStore.selectedToken)
    return false;
  const status = tokenStore.getWebSocketStatus(tokenStore.selectedToken.id);
  return status === "connecting" || status === "reconnecting";
});

// 日志系统
const logList = ref([]);
const LOG_MAX = 500;

const log = (message, type = "info") => {
  const time = new Date().toLocaleTimeString();
  logList.value.push({ time, message, type });

  if (logList.value.length > LOG_MAX) {
    logList.value.splice(0, logList.value.length - LOG_MAX);
  }

  nextTick(() => {
    if (logContainer.value) {
      logContainer.value.scrollTop = logContainer.value.scrollHeight;
    }
  });
};

// 同步服务器任务完成状态
const syncCompleteFromServer = (resp) => {
  if (!resp?.role?.dailyTask?.complete) {
    log("角色信息中无任务完成数据", "warning");
    return;
  }

  const complete = resp.role.dailyTask.complete;
  const isDone = (v) => v === -1;

  log("开始同步任务完成状态...");
  log(`服务器返回的任务完成数据: ${JSON.stringify(complete)}`);

  let syncedCount = 0;
  let completedCount = 0;

  // 先重置所有任务为未完成，然后根据服务器数据更新
  tasks.value.forEach((task) => {
    task.completed = false;
  });

  // 同步服务器返回的完成状态
  Object.keys(complete).forEach((k) => {
    const id = Number(k);
    const idx = tasks.value.findIndex((t) => t.id === id);

    if (idx >= 0) {
      const isCompleted = isDone(complete[k]);
      tasks.value[idx].completed = isCompleted;
      syncedCount++;

      if (isCompleted) {
        completedCount++;
      }

      log(
        `任务${id} "${tasks.value[idx].name}": ${isCompleted ? "已完成" : "未完成"}`,
        isCompleted ? "success" : "info",
      );
    } else {
      log(`服务器返回未知任务ID: ${id} (完成值: ${complete[k]})`, "warning");
    }
  });

  log(`任务状态同步完成: ${completedCount}/${syncedCount} 已完成`);
  log(`当前进度: ${roleDailyPoint.value}/100`);
};

// 刷新角色信息
const refreshRoleInfo = async () => {
  if (!tokenStore.selectedToken) {
    throw new Error("没有选中的Token");
  }

  const tokenId = tokenStore.selectedToken.id;
  log("正在获取角色信息...");

  try {
    const response = await tokenStore.sendGetRoleInfo(tokenId);
    log("角色信息获取成功", "success");

    // 同步任务状态
    if (response) {
      syncCompleteFromServer(response);
    }

    return response;
  } catch (error) {
    log(`获取角色信息失败: ${error.message}`, "error");
    throw error;
  }
};

// 一键补差主函数
const runDailyFix = async () => {
  if (!tokenStore.selectedToken || busy.value) {
    message.warning("没有选中Token或正在执行中");
    return;
  }

  if (!isConnected.value && !isConnecting.value) {
    message.error("WebSocket连接未建立，请检查连接状态");
    return;
  }

  busy.value = true;
  showLog.value = true;
  logList.value = [];

  try {
    log("=== 开始执行一键补差任务 ===");

    // 加载全局batchSettings延迟配置
    let batchSettings;
    try {
      const batchSettingsRaw = localStorage.getItem("batchSettings");
      batchSettings = batchSettingsRaw ? JSON.parse(batchSettingsRaw) : {};
    } catch (e) {
      batchSettings = {};
    }

    // 使用 DailyTaskRunner 执行任务
    const runner = new DailyTaskRunner(tokenStore, {
      commandDelay: settings.commandDelay,
      taskDelay: settings.taskDelay,
    }, batchSettings);

    await runner.run(
      tokenStore.selectedToken.id,
      {
        onLog: (logItem) => log(logItem.message, logItem.type),
        onProgress: (progress) => {
          log(`任务进度: ${progress}%`);
        },
      },
      settings,
    ); // 传入当前组件的响应式 settings

    log("=== 任务执行完成 ===", "success");
    message.success("每日任务补差执行完成");

    // 最终刷新角色信息
    setTimeout(async () => {
      try {
        await refreshRoleInfo();
        log("最终角色信息刷新完成", "success");
      } catch (error) {
        log(`最终刷新失败: ${error.message}`, "warning");
      }
    }, 3000);
  } catch (error) {
    log(`任务执行失败: ${error.message}`, "error");
    console.error("详细错误信息:", error);
    message.error(`任务执行失败: ${error.message}`);
  } finally {
    busy.value = false;
  }
};

// 刷新任务状态
const handleRefreshTaskStatus = async () => {
  if (!isConnected.value && !isConnecting.value) {
    message.warning("WebSocket未连接，无法刷新任务状态");
    return;
  }

  try {
    log("手动刷新任务状态...");
    await refreshRoleInfo();
    message.success("任务状态刷新成功");
  } catch (error) {
    log(`刷新失败: ${error.message}`, "error");
    message.error(`刷新失败: ${error.message}`);
  }
};

// 辅助函数
const getCurrentRole = () => {
  return tokenStore.selectedToken
    ? { roleId: tokenStore.selectedToken.id }
    : null;
};

const loadSettings = (roleId) => {
  try {
    const raw = localStorage.getItem(`daily-settings:${roleId}`);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    console.error("Failed to load settings:", error);
    return null;
  }
};

const saveSettings = (roleId, s) => {
  try {
    localStorage.setItem(`daily-settings:${roleId}`, JSON.stringify(s));
  } catch (error) {
    console.error("Failed to save settings:", error);
  }
};

// 监听设置变化
watch(
  settings,
  (cur) => {
    const role = getCurrentRole();
    if (role)
      saveSettings(role.roleId, cur);
  },
  { deep: true },
);

// 监听token选择变化
watch(
  () => tokenStore.selectedToken,
  async (newToken, oldToken) => {
    if (newToken && newToken !== oldToken) {
      log(`切换到Token: ${newToken.name}`);

      // 加载新token的设置
      const saved = loadSettings(newToken.id);
      if (saved)
        Object.assign(settings, saved);
      settings.purchaseDiscounts = initPurchaseDiscounts(settings.purchaseDiscounts);

      // 如果WebSocket已连接，自动获取采购清单
      if (isConnected.value) {
        try {
          const result = await tokenStore.sendMessageWithPromise(newToken.id, 'store_getpurchase', {}, 8000);
          console.log('[采购清单] 切换Token响应:', JSON.stringify(result).substring(0, 500));
          // 兼容多种响应结构
          const purchaseItems = result?.purchaseItemList
            || result?.store?.purchaseItemList
            || result?.data?.purchaseItemList;
          if (purchaseItems?.length > 0) {
            settings.purchaseList = purchaseItems.map(i => i.itemId);
            const discounts = {};
            purchaseItems.forEach(i => { if (i.discount != null) discounts[i.itemId] = i.discount; });
            settings.purchaseDiscounts = initPurchaseDiscounts(discounts);
            const purchaseCnt = result?.purchaseCnt ?? result?.store?.purchaseCnt;
            if (purchaseCnt != null) settings.purchaseCnt = purchaseCnt;
          }
        } catch (e) {
          console.warn('[采购清单] 获取失败:', e?.message || e);
        }

        try {
          await refreshRoleInfo();
        } catch (error) {
          console.warn("切换token后获取角色信息失败:", error.message);
        }
      }
    }
  },
  { immediate: true },
);

// 监听角色信息变化，自动同步任务状态
watch(
  () => tokenStore.selectedTokenRoleInfo,
  (newRoleInfo) => {
    if (newRoleInfo?.role?.dailyTask?.complete) {
      log("角色信息更新，同步任务状态");
      syncCompleteFromServer(newRoleInfo);
    }
  },
  { immediate: true, deep: true },
);

// 生命周期
onMounted(async () => {
  log("组件初始化完成");

  // 首次拉取角色信息（如果有选中的token且已连接）
  if (tokenStore.selectedToken && isConnected.value) {
    try {
      const result = await tokenStore.sendMessageWithPromise(tokenStore.selectedToken.id, 'store_getpurchase', {}, 8000);
      console.log('[采购清单] 初始化响应:', JSON.stringify(result).substring(0, 500));
      // 兼容多种响应结构
      const purchaseItems = result?.purchaseItemList
        || result?.store?.purchaseItemList
        || result?.data?.purchaseItemList;
      if (purchaseItems?.length > 0) {
        settings.purchaseList = purchaseItems.map(i => i.itemId);
        const discounts = {};
        purchaseItems.forEach(i => { if (i.discount != null) discounts[i.itemId] = i.discount; });
        settings.purchaseDiscounts = initPurchaseDiscounts(discounts);
        const purchaseCnt = result?.purchaseCnt ?? result?.store?.purchaseCnt;
        if (purchaseCnt != null) settings.purchaseCnt = purchaseCnt;
      }
    } catch (e) {
      console.warn('[采购清单] 初始化获取失败:', e?.message || e);
    }

    try {
      await refreshRoleInfo();
    } catch (error) {
      console.warn("初始化时获取角色信息失败:", error.message);
    }
  }

  const role = getCurrentRole();
  if (role) {
    const saved = loadSettings(role.roleId);
    if (saved)
      Object.assign(settings, saved);
    settings.purchaseDiscounts = initPurchaseDiscounts(settings.purchaseDiscounts);
  }

  // 初始化时的任务状态同步会通过 watch selectedTokenRoleInfo 自动处理
});

onBeforeUnmount(() => {
  log("组件即将卸载");
});
</script>

<style scoped lang="scss">
// 使用GameStatus中的统一卡片样式
.daily-task {
  border-left: 4px solid #f0a020; // 每日任务专用颜色
  display: flex;
  flex-direction: column;
  min-height: 240px; // 继续缩小整体高度
  padding: var(--spacing-lg);
  gap: var(--spacing-md);

  .status-badge {
    &.completed {
      background: rgba(16, 185, 129, 0.1);
      color: var(--success-color);

      .status-dot {
        background: var(--success-color);
      }
    }
  }
}

.card-header {
  display: flex;
  align-items: flex-start;
  gap: var(--spacing-md);
  margin-bottom: var(--spacing-lg);
}

.daily-task .card-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center; // 使进度和提示在可用空间内居中
}

.progress-container {
  margin-bottom: var(--spacing-md);
}

.progress-text {
  font-size: 12px;
  color: var(--text-secondary);
  margin-top: 4px;
  text-align: right;
  font-weight: 500;
}

.info-container {
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  text-align: center;
}

// 使用GameStatus中的统一按钮样式
.card-actions {
  margin-top: auto;
  padding-top: var(--spacing-sm);
}

.status-icon {
  width: 32px;
  height: 32px;
  object-fit: contain;
  flex-shrink: 0;
}

.header-right {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  margin-left: auto;
}

.settings-gear {
  width: 28px;
  height: 28px;
  padding: var(--spacing-xs);
  border: none;
  border-radius: var(--border-radius-medium);
  background: rgba(107, 114, 128, 0.1);
  color: var(--text-secondary);
  cursor: pointer;
  transition: all var(--transition-fast);
  display: flex;
  align-items: center;
  justify-content: center;

  svg {
    width: 18px;
    height: 18px;
  }

  &:hover {
    background: var(--primary-color);
    color: white;
    transform: rotate(90deg);
  }
}

.action-button {
  width: 100%;
  padding: var(--spacing-sm) var(--spacing-md);
  border: none;
  border-radius: var(--border-radius-medium);
  background: var(--primary-color);
  color: white;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
  transition: all var(--transition-fast);

  &:hover:not(:disabled) {
    background: var(--primary-color-hover);
  }

  &:disabled {
    background: #e5e7eb;
    color: #9ca3af;
    cursor: not-allowed;
  }
}

.loading-text {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-xs);
}

.loading-icon {
  width: 16px;
  height: 16px;
  animation: spin 1s linear infinite;
}

@keyframes spin {
  from {
    transform: rotate(0deg);
  }

  to {
    transform: rotate(360deg);
  }
}

// 模态框样式
.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-sm);
  width: 100%;
}

.refresh-button {
  display: flex;
  align-items: center;
  gap: var(--spacing-xs);
  padding: var(--spacing-xs) var(--spacing-sm);
  border: 1px solid var(--border-light);
  border-radius: var(--border-radius-medium);
  background: var(--bg-primary);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  cursor: pointer;
  transition: all var(--transition-fast);

  &:hover:not(:disabled) {
    background: var(--bg-tertiary);
    border-color: var(--primary-color);
    color: var(--primary-color);
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
}

.settings-content {
  padding: var(--spacing-sm) 0;
}

.settings-grid {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-lg);
}

.setting-item {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
}

.setting-label {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
}

.setting-switches {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
}

.switch-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: var(--spacing-sm) 0;
  border-bottom: 1px solid var(--border-light);

  &:last-child {
    border-bottom: none;
  }
}

.switch-label {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
}

/* ========== Task Settings - New Design ========== */
.st-modal-header {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 16px;
  font-weight: 600;
}
.st-modal-icon { font-size: 18px; }
.st-settings-body {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.st-section {
  padding: 12px 0 8px;
}
.st-section + .st-section {
  border-top: 1px solid #f0f0f0;
}
.st-section-title {
  font-size: 13px;
  font-weight: 600;
  color: #333;
  margin-bottom: 10px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.st-section-icon { font-size: 14px; }
.st-section-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}
.st-section-grid.st-grid-2 {
  grid-template-columns: repeat(2, 1fr);
}
.st-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.st-label {
  font-size: 12px;
  color: #86909c;
  line-height: 1;
}
.st-switch-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 0;
}
.st-switch-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  border-radius: 6px;
  transition: background 0.15s;
}
.st-switch-item:hover {
  background: #f5f7fa;
}
.st-switch-text {
  font-size: 13px;
  color: #4e5969;
}

/* Settings - Responsive */
@media (max-width: 768px) {
  .st-section-grid {
    grid-template-columns: repeat(2, 1fr);
  }
  .st-section-grid.st-grid-2 {
    grid-template-columns: 1fr;
  }
  .st-switch-grid {
    grid-template-columns: 1fr;
  }
  .st-switch-item {
    padding: 10px 8px;
    min-height: 40px;
  }
}

/* Settings - Dark Mode */
html.dark .st-section + .st-section,
html[data-theme="dark"] .st-section + .st-section {
  border-top-color: rgba(255,255,255,0.08);
}
html.dark .st-label,
html[data-theme="dark"] .st-label {
  color: #a0a4b8;
}
html.dark .st-switch-item:hover,
html[data-theme="dark"] .st-switch-item:hover {
  background: rgba(255,255,255,0.06);
}

.task-list {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
}

.task-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--spacing-sm) 0;
  border-bottom: 1px solid var(--border-light);

  &:last-child {
    border-bottom: none;
  }
}

.task-item-left {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
}

.task-status-icon {
  width: 20px;
  height: 20px;
  color: var(--text-tertiary);

  &.completed {
    color: var(--success-color);
  }
}

.task-name {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
}

.log-container {
  background: var(--bg-tertiary);
  border-radius: var(--border-radius-medium);
  padding: var(--spacing-md);
  max-height: 400px;
  overflow-y: auto;
}

.log-item {
  display: flex;
  gap: var(--spacing-sm);
  padding: var(--spacing-xs) 0;
  font-size: var(--font-size-sm);
}

.log-time {
  color: var(--text-tertiary);
  min-width: 80px;
  flex-shrink: 0;
}

.log-message {
  color: var(--text-secondary);

  &.error {
    color: var(--error-color);
  }

  &.success {
    color: var(--success-color);
  }

  &.warning {
    color: #f59e0b;
  }
}

// 响应式设计
@media (max-width: 768px) {
  .daily-task {
    padding: var(--spacing-md);
    min-height: auto;
  }

  .card-header {
    flex-wrap: wrap;
  }

  .header-right {
    width: 100%;
    justify-content: space-between;
    margin-top: var(--spacing-sm);
  }
}
</style>

<!-- 采购清单样式（非scoped，因为n-modal被传送到body） -->
<style>
.purchase-config-area {
  margin: 4px 0 8px;
}
.purchase-list-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
  gap: 6px;
  margin-top: 4px;
}
.purchase-item-label {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  min-width: 0;
  border: 1px solid var(--n-border-color, #e5e7eb);
  border-radius: 4px;
  font-size: 12px;
  cursor: pointer;
  transition: all 0.15s;
}
.purchase-item-label:hover {
  background: var(--n-color-hover, #f0f0f0);
}
.purchase-item-label input[type="checkbox"] {
  margin: 0;
  flex-shrink: 0;
}
.purchase-item-label > span {
  white-space: nowrap;
  flex-shrink: 0;
}
.discount-input {
  width: 38px;
  height: 24px;
  padding: 0 4px;
  border: 1px solid var(--n-border-color, #e0e0e6);
  border-radius: 3px;
  font-size: 12px;
  text-align: center;
  background: var(--n-color, #fff);
  color: var(--n-text-color, #333);
  flex-shrink: 0;
  -moz-appearance: textfield;
}
.discount-input::-webkit-inner-spin-button,
.discount-input::-webkit-outer-spin-button {
  -webkit-appearance: none;
  margin: 0;
}
.discount-input:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.discount-input:focus {
  outline: none;
  border-color: var(--n-color-focus, #36ad6a);
}
.discount-unit {
  font-size: 11px;
  color: var(--n-text-color-3, #9ca3af);
  flex-shrink: 0;
}
</style>
