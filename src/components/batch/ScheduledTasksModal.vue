<template>
  <n-modal
    :show="visible"
    preset="card"
    title="📋 定时任务列表"
    style="width: 95%; max-width: 850px;"
    :segmented="{ content: true }"
    @update:show="(v) => { if (!v) close(); }"
  >
    <!-- 定时任务搜索：只过滤下方列表，不改变任务数据 -->
    <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 10px; flex-wrap: wrap;">
      <n-input
        v-model:value="taskSearchKeyword"
        placeholder="搜索任务名称 / 功能模块 / 账号 / 运行时间 / 状态"
        clearable
        size="small"
        style="flex: 1; min-width: 220px"
      >
        <template #prefix><n-icon><SearchOutline /></n-icon></template>
      </n-input>
      <span v-if="taskSearchKeyword" style="font-size: 12px; color: var(--text-color-3); white-space: nowrap;">
        匹配 {{ visibleScheduledTasks.length }} / {{ scheduledTasks.length }}
      </span>
    </div>
    <div v-if="taskSearchKeyword" style="font-size: 12px; color: var(--text-color-3); margin: -4px 0 12px;">
      搜索仅过滤列表展示，下方「启动/关闭所有任务、全选账号、批量删除」等全局操作仍作用于全部任务
    </div>

    <!-- 全局操作按钮 -->
    <div v-if="scheduledTasks.length > 0" style="display: flex; gap: 8px; margin-bottom: 12px; flex-wrap: wrap;">
      <n-button
        size="small"
        :type="allTasksEnabled ? 'error' : 'success'"
        @click="allTasksEnabled ? $emit('disable-all') : $emit('enable-all')"
      >
        {{ allTasksEnabled ? '关闭所有任务' : '启动所有任务' }}
      </n-button>
      <n-button size="small" type="primary" @click="$emit('select-all-tokens')">
        <template #icon><n-icon><CheckmarkCircleOutline /></n-icon></template>
        全选账号
      </n-button>
      <n-button size="small" type="warning" @click="$emit('clear-all-tokens')">
        <template #icon><n-icon><CloseCircleOutline /></n-icon></template>
        取消账号
      </n-button>
      <n-button size="small" type="error" @click="$emit('delete-all')">
        <template #icon><n-icon><TrashOutline /></n-icon></template>
        批量删除所有任务
      </n-button>
    </div>

    <div class="tasks-list-container" style="max-height: 70vh; overflow-y: auto;">
      <n-empty
        v-if="scheduledTasks.length === 0"
        description="暂无定时任务，点击上方'新增任务'按钮创建"
        style="padding: 60px 0"
      >
        <template #icon>
          <n-icon :size="48" color="#c0c4cc"><DocumentTextOutline /></n-icon>
        </template>
      </n-empty>

      <n-empty
        v-else-if="visibleScheduledTasks.length === 0"
        description="没有匹配的定时任务，换个关键词或清空搜索"
        style="padding: 60px 0"
      >
        <template #icon>
          <n-icon :size="48" color="#c0c4cc"><SearchOutline /></n-icon>
        </template>
      </n-empty>

      <div v-else class="tasks-grid">
        <div v-for="task in visibleScheduledTasks" :key="task.id" class="task-card">
          <!-- 任务头部 -->
          <div class="task-card-header">
            <div class="task-header-left">
              <span class="task-status-dot" :class="{ 'enabled': task.enabled, 'disabled': !task.enabled }"></span>
              <span class="task-name">{{ task.name }}</span>
            </div>
            <div class="task-header-actions">
              <n-switch
                :value="(task.selectedTokens || []).length > 0"
                @update:value="(val) => val ? $emit('select-task-tokens', task) : $emit('clear-task-tokens', task)"
                size="small"
                class="feature-switch"
              >
                <template #checked>全选</template>
                <template #unchecked>取消</template>
              </n-switch>
              <n-switch
                :value="task.enabled"
                @update:value="(val) => $emit('toggle-enabled', task.id, val)"
                size="small"
                class="feature-switch"
              >
                <template #checked>禁用</template>
                <template #unchecked>禁用</template>
              </n-switch>
            </div>
          </div>

          <!-- 任务信息 -->
          <div class="task-card-body">
            <div class="task-info-grid">
              <div class="task-info-item">
                <span class="info-label">运行类型</span>
                <span class="info-value">
                  <n-tag size="small" :type="task.taskType === 'push_map' ? 'success' : (task.runType === 'daily' ? 'blue' : 'purple')" :bordered="false">
                    {{ task.taskType === 'push_map' ? '🗺️批量推图' : (task.runType === 'daily' ? '每天固定时间' : 'Cron表达式') }}
                  </n-tag>
                </span>
              </div>

              <!-- 推图任务 -->
              <template v-if="task.taskType === 'push_map'">
                <div class="task-info-item">
                  <span class="info-label">开始时间</span>
                  <span class="info-value code">{{ task.pushStartTime || task.runTime }}</span>
                </div>
                <div class="task-info-item" v-if="task.pushStopTime">
                  <span class="info-label">停止时间</span>
                  <span class="info-value code" style="color:#ff4d4f;">{{ task.pushStopTime }}</span>
                </div>
                <div class="task-info-item">
                  <span class="info-label">下次开始</span>
                  <BatchTaskCountdown :task="task" />
                </div>
              </template>

              <!-- 普通任务 -->
              <template v-else>
                <div class="task-info-item">
                  <span class="info-label">运行时间</span>
                  <span class="info-value code">
                    {{ task.runType === 'daily' ? task.runTime : task.cronExpression }}
                  </span>
                </div>
                <div class="task-info-item">
                  <span class="info-label">下次执行</span>
                  <BatchTaskCountdown :task="task" />
                </div>
                <div class="task-info-item">
                  <span class="info-label">选中账号</span>
                  <span class="info-value">
                    <n-tag size="small" type="info" :bordered="false">
                      {{ (task.selectedTokens || []).length }} 个
                    </n-tag>
                    <n-button size="tiny" text @click="$emit('open-account-selector', task)" style="margin-left: 8px; padding: 0 6px;">
                      <template #icon><n-icon><Person /></n-icon></template>
                      选择
                    </n-button>
                  </span>
                </div>
                <div class="task-info-item" v-if="task.maxActive > 0">
                  <span class="info-label">并发执行</span>
                  <span class="info-value">
                    <n-tag size="small" type="warning" :bordered="false">{{ task.maxActive }} 个并发</n-tag>
                  </span>
                </div>

                <div class="task-info-item">
                  <span class="info-label">选中任务</span>
                  <span class="info-value">
                    <n-tag size="small" type="success" :bordered="false">
                      {{ (task.selectedTasks || []).length }} 个
                    </n-tag>
                  </span>
                </div>

                <div class="task-info-item" v-if="task.offlineTimeEnabled">
                  <span class="info-label">不上线时段</span>
                  <span class="info-value">
                    <n-tag size="small" type="warning" :bordered="false">已开启</n-tag>
                  </span>
                </div>

                <!-- 各商店配置计数（统一走 selectedCount 计算，一次遍历） -->
                <div
                  v-for="shop in shopFields"
                  :key="shop.task"
                  class="task-info-item"
                  v-show="task.selectedTasks && task.selectedTasks.includes(shop.task) && task[shop.field]"
                >
                  <span class="info-label">{{ shop.label }}</span>
                  <span class="info-value">
                    <n-tag size="small" type="blue" :bordered="false">
                      {{ shop.count(task) }} 件商品
                    </n-tag>
                  </span>
                </div>

                <!-- 碎片礼包 -->
                <div
                  class="task-info-item"
                  v-if="task.selectedTasks && task.selectedTasks.includes('batchOpenFragmentPacks') && task.fragmentPackItems"
                >
                  <span class="info-label">碎片礼包</span>
                  <span class="info-value">
                    <n-tag size="small" type="blue" :bordered="false">{{ task.fragmentPackItems.length }} 种礼包</n-tag>
                  </span>
                </div>

                <!-- 宝箱周奖励 -->
                <div
                  class="task-info-item"
                  v-if="task.selectedTasks && task.selectedTasks.includes('batchClaimBoxWeeklyRewards') && task.boxWeeklyRewards"
                >
                  <span class="info-label">宝箱周奖励</span>
                  <span class="info-value">
                    <n-tag size="small" type="orange" :bordered="false">
                      {{ sumWeeklyRewards(task.boxWeeklyRewards) }}/4次
                    </n-tag>
                  </span>
                </div>
              </template>
            </div>
          </div>

          <!-- 快捷并发控制 -->
          <div style="display: flex; align-items: center; gap: 8px; padding: 8px 16px; border-top: 1px solid #e8eaed; background: #fafbfc;">
            <span style="font-size: 12px; opacity: 0.65; white-space: nowrap;">⚡ 并发数</span>
            <n-input-number
              :value="task.maxActive || 0"
              @update:value="(val) => $emit('update-max-active', task, val)"
              :min="0"
              :max="50"
              :step="1"
              size="tiny"
              style="width: 90px;"
            />
            <span style="font-size: 11px; opacity: 0.5;">0=全局</span>
          </div>

          <!-- 任务操作 -->
          <div class="task-card-footer">
            <n-button size="small" @click="$emit('edit-task', task)">
              <template #icon><n-icon><CreateOutline /></n-icon></template>
              编辑
            </n-button>
            <n-button size="small" @click="$emit('copy-task', task)">
              <template #icon><n-icon><CopyOutline /></n-icon></template>
              复制
            </n-button>
            <n-button
              size="small"
              type="info"
              secondary
              :loading="(executingTaskIds || []).includes(task.id)"
              @click="$emit('manual-execute', task)"
            >
              <template #icon><n-icon><PlayOutline /></n-icon></template>
              立即执行
            </n-button>
            <n-button size="small" type="error" @click="$emit('delete-task', task.id)">
              <template #icon><n-icon><TrashOutline /></n-icon></template>
              删除
            </n-button>
          </div>
        </div>
      </div>
    </div>
  </n-modal>
</template>

<script setup>
import { computed, ref } from 'vue';
import {
  SearchOutline, CheckmarkCircleOutline, CloseCircleOutline,
  TrashOutline, DocumentTextOutline, Person,
  CreateOutline, CopyOutline, PlayOutline,
} from '@vicons/ionicons5';
import BatchTaskCountdown from '@/components/BatchTaskCountdown.vue';

/**
 * 定时任务列表弹窗（从 BatchDailyTasks.vue 抽离）
 *
 * 抽离原因：`showTasksModal` 原本被 31k 行父组件的 render 函数引用，
 * 打开即触发整页重渲染（实测 2.685ms，WebView2 上约 20~27ms 主线程阻塞）。
 * 现改为命令式打开（父组件通过 ref 调 open()），父组件 render 完全不引用本组件可见性。
 *
 * 状态划分：搜索关键词与列表展示属于纯 UI 状态，内聚在本组件；
 * 任务数据本身由父组件传入（是共享业务数据，不复制）。
 */
const props = defineProps({
  scheduledTasks: { type: Array, default: () => [] },
  /** 已按搜索过滤的可见任务（父组件计算，保证与列表页一致） */
  visibleScheduledTasks: { type: Array, default: () => [] },
  allTasksEnabled: { type: Boolean, default: false },
  executingTaskIds: { type: Array, default: () => [] },
  /** v-model:taskSearchKeyword 的双向绑定值 */
  taskSearchKeyword: { type: String, default: '' },
});

const emit = defineEmits([
  'update:taskSearchKeyword',
  'enable-all', 'disable-all', 'select-all-tokens', 'clear-all-tokens', 'delete-all',
  'select-task-tokens', 'clear-task-tokens', 'toggle-enabled',
  'open-account-selector', 'update-max-active',
  'edit-task', 'copy-task', 'manual-execute', 'delete-task',
]);

const visible = ref(false);
const open = () => { visible.value = true; };
const close = () => { visible.value = false; };
defineExpose({ open, close });

// 搜索关键词：本地代理到父组件（父组件用它算 visibleScheduledTasks）
const taskSearchKeyword = computed({
  get: () => props.taskSearchKeyword,
  set: (v) => emit('update:taskSearchKeyword', v),
});

// 商店配置字段表：原先模板里 9 段几乎相同的 Object.values(...).filter(...) 重复代码，
// 收成一份配置 + 统一的计数函数，渲染期只需一次遍历。
const countSelected = (obj) => {
  if (!obj) return 0;
  let n = 0;
  for (const k in obj) {
    const it = obj[k];
    if (it && it.selected) n++;
  }
  return n;
};

const shopFields = [
  { task: 'legion_buy_store_items', field: 'legionStoreItems', label: '助威商店', count: (t) => countSelected(t.legionStoreItems) },
  { task: 'batchActivityExchange', field: 'activityExchangeItems', label: '兑换商店', count: (t) => countSelected(t.activityExchangeItems) },
  { task: 'salt_crystal_shop_buy', field: 'saltCrystalShopItems', label: '盐晶商店', count: (t) => countSelected(t.saltCrystalShopItems) },
  { task: 'salt_ingot_shop_buy', field: 'saltIngotShopItems', label: '盐锭商店', count: (t) => countSelected(t.saltIngotShopItems) },
  { task: 'filmClaim', field: 'filmShopItems', label: '胶卷商店', count: (t) => countSelected(t.filmShopItems) },
  { task: 'manual_buy', field: 'manualBuyItems', label: '黑市多选', count: (t) => countSelected(t.manualBuyItems) },
  { task: 'collection_exchange', field: 'collectionExchangeItems', label: '珍宝阁购买', count: (t) => countSelected(t.collectionExchangeItems) },
  { task: 'weekly_market_buy', field: 'weeklyMarketItems', label: '黑市周购买', count: (t) => countSelected(t.weeklyMarketItems) },
  { task: 'batchXuanwuShopBuy', field: 'xuanwuShopItems', label: '凤仪商店', count: (t) => countSelected(t.xuanwuShopItems) },
];

const sumWeeklyRewards = (obj) => {
  if (!obj) return 0;
  let s = 0;
  for (const k in obj) s += Number(obj[k]) || 0;
  return s;
};
</script>

<style scoped>
/* 这些样式原先定义在 BatchDailyTasks.vue 的 <style scoped> 中，
   抽离组件时必须一并迁移过来 —— 否则 scoped 作用域导致样式完全失效（弹窗裸奔）。 */
.tasks-list-container {
  padding: 8px 0;
}

.tasks-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(380px, 1fr));
  gap: 16px;
}

.task-card {
  background: #ffffff;
  border-radius: 12px;
  border: 1px solid #e8eaed;
  overflow: hidden;
  transition: all 0.3s ease;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
}

.task-card:hover {
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.08);
  transform: translateY(-2px);
  border-color: #d0d3d8;
}

/* 任务头部 */
.task-card-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 14px 16px;
  background: linear-gradient(135deg, #f5f7fa 0%, #e8eaed 100%);
  border-bottom: 1px solid #e8eaed;
}

.task-header-left {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1;
  min-width: 0;
}

.task-header-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
}

.task-status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.task-status-dot.enabled {
  background: #52c41a;
  box-shadow: 0 0 0 3px rgba(82, 196, 26, 0.2);
}

.task-status-dot.disabled {
  background: #d9d9d9;
}

.task-name {
  font-size: 15px;
  font-weight: 600;
  color: #1f2329;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 任务内容 */
.task-card-body {
  padding: 16px;
}

.task-info-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 12px;
}

.task-info-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.info-label {
  font-size: 11px;
  color: #86909c;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.info-value {
  font-size: 13px;
  color: #1f2329;
  font-weight: 500;
}

.info-value.code {
  font-family: 'Courier New', monospace;
  font-size: 12px;
  background: #f7f8fa;
  padding: 4px 8px;
  border-radius: 4px;
  word-break: break-all;
}

/* 任务底部操作 */
.task-card-footer {
  display: flex;
  gap: 8px;
  padding: 12px 16px;
  background: #fafbfc;
  border-top: 1px solid #e8eaed;
}

.task-card-footer .n-button {
  flex: 1;
}
</style>
