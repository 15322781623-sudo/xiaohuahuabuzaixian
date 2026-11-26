<template>
  <n-modal
    :show="visible"
    preset="card"
    :title="`定时任务执行完成情况 (${sortedTaskRecords.length})`"
    style="width: 90%; max-width: 580px"
    @update:show="(v) => { if (!v) close(); }"
  >
    <!-- 头部操作栏 -->
    <div class="tr-header-actions" style="margin-bottom: 16px; display: flex; justify-content: space-between; align-items: center;">
      <span style="color: #999; font-size: 12px;">最后更新：{{ new Date().toLocaleString('zh-CN') }}</span>
      <n-button size="small" type="error" @click="$emit('clear-records')">
        <n-icon><TrashOutline /></n-icon>
        清空记录
      </n-button>
    </div>

    <!-- 汇总统计卡片（一次遍历统计，替代原先 4 次 filter） -->
    <div class="tr-summary-bar">
      <div class="tr-stat-card tr-stat-success">
        <span class="tr-stat-num">{{ stats.success }}</span>
        <span class="tr-stat-label">已完成</span>
      </div>
      <div class="tr-stat-card tr-stat-partial">
        <span class="tr-stat-num">{{ stats.partial }}</span>
        <span class="tr-stat-label">部分完成</span>
      </div>
      <div class="tr-stat-card tr-stat-fail">
        <span class="tr-stat-num">{{ stats.fail }}</span>
        <span class="tr-stat-label">失败</span>
      </div>
      <div class="tr-stat-card tr-stat-running">
        <span class="tr-stat-num">{{ stats.running }}</span>
        <span class="tr-stat-label">执行中</span>
      </div>
    </div>

    <!-- 当前执行 & 队列状态 -->
    <div class="tr-queue-section" v-if="isScheduledTaskRunning || queueDisplayList.length > 0">
      <div class="tr-queue-title">
        <span class="tr-queue-icon">⏳</span>
        <span>定时任务队列</span>
      </div>
      <!-- 当前正在执行 -->
      <div class="tr-queue-current" v-if="isScheduledTaskRunning && currentScheduledTaskDisplay">
        <div class="tr-queue-label">执行中：</div>
        <div class="tr-queue-task">
          <span class="tr-dot-running"></span>
          <span class="tr-queue-task-name">{{ currentScheduledTaskDisplay.name }}</span>
          <span class="tr-queue-task-time">{{ currentScheduledTaskDisplay.runTime }}</span>
          <n-button
            size="tiny"
            tertiary
            type="warning"
            style="margin-left: 8px"
            title="定时任务异常卡死（长时间无任何进度推进、也没有账号在执行）时，可强制解除它占用的执行状态；真正在跑的任务请等它执行完"
            @click="$emit('force-release')"
          >
            强制解除
          </n-button>        </div>
      </div>
      <!-- 排队等待列表 -->
      <div class="tr-queue-waiting" v-if="queueDisplayList.length > 0">
        <div class="tr-queue-label">等待中 ({{ queueDisplayList.length }})：</div>
        <div class="tr-queue-list">
          <div v-for="item in queueDisplayList" :key="item.id" class="tr-queue-item">
            <span class="tr-queue-index">{{ item.index }}</span>
            <span class="tr-queue-task-name">{{ item.name }}</span>
            <span class="tr-queue-task-time">{{ item.runTime }}</span>
          </div>
        </div>
      </div>
      <div class="tr-queue-empty" v-else-if="!isScheduledTaskRunning">
        队列为空
      </div>
    </div>

    <!-- 任务列表 -->
    <div class="tr-list">
      <div
        v-for="(record, index) in sortedTaskRecords"
        :key="getRecordKey(record)"
        class="tr-item"
        :class="`tr-item-${record.status}`"
      >
        <!-- 任务基本信息 -->
        <div class="tr-item-header">
          <div class="tr-item-left">
            <span class="tr-status-dot" :class="`tr-dot-${record.status}`"></span>
            <span class="tr-item-index">{{ index + 1 }}</span>
            <span class="tr-item-name">{{ record.name }}</span>
          </div>
          <div class="tr-item-right">
            <span class="tr-item-time">{{ record.elapsedStr || '执行中...' }}</span>
            <span class="tr-item-retry" v-if="record.retryCount > 0">补跑 {{ record.retryCount }} 轮</span>
            <span class="tr-item-badge" :class="`tr-badge-${record.status}`">
              {{ statusText(record.status) }}
            </span>
          </div>
        </div>

        <!-- 执行时间详情 -->
        <div class="tr-time-details" v-if="record.startTime">
          <div class="tr-time-row">
            <span class="tr-time-label">开始：</span>
            <span class="tr-time-value">{{ formatTime(record.startTime) }}</span>
            <span class="tr-time-label" style="margin-left: 16px;">结束：</span>
            <span class="tr-time-value">{{ record.endTime ? formatTime(record.endTime) : '执行中...' }}</span>
          </div>
          <div class="tr-time-row" v-if="record.scheduledTime">
            <span class="tr-time-label">计划：</span>
            <span class="tr-time-value">{{ formatTime(record.scheduledTime) }}</span>
            <span class="tr-time-label" style="margin-left: 16px;">延迟：</span>
            <span class="tr-time-value" :class="getDelayClass(record)">{{ getDelayText(record) }}</span>
          </div>
        </div>

        <!-- 执行进度统计 -->
        <div class="tr-progress-section" v-if="record.totalAccounts > 0">
          <div class="tr-progress-info">
            <span class="tr-progress-text">
              进度：{{ (record.successCount || 0) + (record.failCount || 0) }}/{{ record.totalAccounts }}
              <span class="tr-progress-percent">({{ record.progressPercent || 0 }}%)</span>
            </span>
            <span class="tr-progress-stats">
              <span class="tr-stat-success">成功 {{ record.successCount || 0 }}</span>
              <span class="tr-stat-fail">失败 {{ record.failCount || 0 }}</span>
              <span class="tr-stat-running" v-if="record.runningCount > 0">进行中 {{ record.runningCount }}</span>
            </span>
          </div>
          <div class="tr-progress-bar">
            <div
              class="tr-progress-fill"
              :style="{ width: `${record.progressPercent || 0}%` }"
              :class="`tr-progress-${record.status}`"
            ></div>
          </div>
        </div>

        <!-- 补跑成功账号（可展开） -->
        <div class="tr-recovered-accounts" v-if="record.recoveredAccounts && record.recoveredAccounts.length > 0">
          <div class="tr-recovered-header" @click="toggleExpand(record, 'recovered')">
            <span class="tr-recovered-toggle">{{ isExpanded(record, 'recovered') ? '▼' : '▶' }}</span>
            <span class="tr-recovered-count">补跑成功账号 ({{ record.recoveredAccounts.length }})</span>
          </div>
          <div class="tr-recovered-list" v-show="isExpanded(record, 'recovered')">
            <div v-for="(account, idx) in record.recoveredAccounts" :key="idx" class="tr-recovered-item">
              <span class="tr-recovered-name">{{ account.name }}</span>
              <span class="tr-recovered-meta">第 {{ account.round || 1 }} 轮补跑 · {{ formatTime(account.time) }}</span>
            </div>
          </div>
        </div>

        <!-- 失败账号详情（可展开） -->
        <div class="tr-failed-accounts" v-if="record.failedAccounts && record.failedAccounts.length > 0">
          <div class="tr-failed-header" @click="toggleExpand(record, 'failed')">
            <span class="tr-failed-toggle">{{ isExpanded(record, 'failed') ? '▼' : '▶' }}</span>
            <span class="tr-failed-count">失败账号 ({{ record.failedAccounts.length }})</span>
          </div>
          <div class="tr-failed-list" v-show="isExpanded(record, 'failed')">
            <div v-for="(account, idx) in record.failedAccounts" :key="idx" class="tr-failed-item">
              <span class="tr-failed-name">{{ typeof account === 'string' ? account : account.name }}</span>
              <span class="tr-failed-error">{{ typeof account === 'string' ? '' : (account.error || '') }}</span>
            </div>
          </div>
        </div>
      </div>
      <div v-if="sortedTaskRecords.length === 0" class="tr-empty">
        暂无执行记录
      </div>
    </div>
  </n-modal>
</template>

<script setup>
import { computed, ref } from 'vue';
import { TrashOutline } from '@vicons/ionicons5';
import { taskExecutionRecords } from '@/utils/taskRecords';

/**
 * 定时任务执行完成情况弹窗（从 BatchDailyTasks.vue 抽离）
 *
 * 抽离原因：`showTaskRecordsModal` 原本被 31k 行父组件的 render 函数引用，
 * 打开即触发整页重渲染（实测 2.685ms，WebView2 约 20~27ms 主线程阻塞）。
 * 现改为命令式打开（父组件通过 ref 调 open()），父组件 render 不引用本组件可见性。
 *
 * ⚠️ 样式必须在本组件内重新定义：父组件用了 <style scoped>，
 * scoped 作用域下父组件的类样式不会作用到子组件内部 DOM（否则弹窗会"裸奔"）。
 */
const props = defineProps({
  isScheduledTaskRunning: { type: Boolean, default: false },
  currentScheduledTaskDisplay: { type: Object, default: null },
  queueDisplayList: { type: Array, default: () => [] },
});

defineEmits(['clear-records', 'force-release']);

const visible = ref(false);
const open = () => { visible.value = true; };
const close = () => { visible.value = false; };
defineExpose({ open, close });

// 展开状态放在组件内部，不污染父组件的记录对象
const expanded = ref({});
const toggleExpand = (record, kind) => {
  const key = `${getRecordKey(record)}::${kind}`;
  expanded.value = { ...expanded.value, [key]: !expanded.value[key] };
};
const isExpanded = (record, kind) => !!expanded.value[`${getRecordKey(record)}::${kind}`];

const getRecordKey = (r) => r?.recordKey || r?.id || `${r?.startTime}-${r?.name}`;

// ✅ 直接读共享记录数组：任务进度更新只重渲染本弹窗，不再通过父组件 props 触发整页 render
const sortedTaskRecords = computed(() => {
  const seen = new Set();
  const unique = [];
  for (const r of taskExecutionRecords.value) {
    const id = getRecordKey(r);
    if (seen.has(id)) continue;
    seen.add(id);
    unique.push(r);
  }
  return unique.sort((a, b) => (b.startTime || 0) - (a.startTime || 0));
});

// 一次遍历统计，替代父模板里 4 次独立的 filter
const stats = computed(() => {
  const acc = { success: 0, partial: 0, fail: 0, running: 0 };
  for (const r of sortedTaskRecords.value) {
    if (r.status === 'success') acc.success++;
    else if (r.status === 'partial') acc.partial++;
    else if (r.status === 'fail') acc.fail++;
    else if (r.status === 'running') acc.running++;
  }
  return acc;
});

const statusText = (s) =>
  s === 'success' ? '已完成' : s === 'partial' ? '部分完成' : s === 'fail' ? '失败' : '执行中';

const formatTime = (ts) => {
  if (!ts) return '--';
  try {
    return new Date(ts).toLocaleTimeString('zh-CN', {
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
  } catch (e) {
    return '--';
  }
};

const getDelayText = (record) => {
  if (!record.scheduledTime || !record.startTime) return '--';
  const delay = record.startTime - record.scheduledTime;
  if (delay < 0) return '提前';
  const seconds = Math.floor(delay / 1000);
  if (seconds < 60) return `${seconds}秒`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return `${minutes}分${remainingSeconds}秒`;
};

const getDelayClass = (record) => {
  if (!record.scheduledTime || !record.startTime) return '';
  const delay = record.startTime - record.scheduledTime;
  if (delay < 0) return 'tr-delay-early';
  if (delay < 30000) return 'tr-delay-normal';
  if (delay < 60000) return 'tr-delay-warning';
  return 'tr-delay-error';
};
</script>

<style scoped>
/* 以下样式原定义在 BatchDailyTasks.vue 的 <style scoped> 中，抽离时必须一并迁移，
   否则 scoped 作用域导致子组件内部完全失去样式。 */
.tr-summary-bar {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 10px;
  margin-bottom: 16px;
}

.tr-stat-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 10px 4px;
  border-radius: 10px;
  font-variant-numeric: tabular-nums;
}

.tr-stat-num {
  font-size: 22px;
  font-weight: 700;
  line-height: 1.2;
}

.tr-stat-label {
  font-size: 12px;
  margin-top: 2px;
  opacity: 0.85;
}

.tr-header-actions {
  padding: 12px 16px;
  background: linear-gradient(135deg, #f5f7fa 0%, #e8ecef 100%);
  border-radius: 8px;
}

.tr-summary-bar .tr-stat-success { background: rgba(76, 175, 80, 0.12); color: #4CAF50; }
.tr-summary-bar .tr-stat-partial { background: rgba(255, 152, 0, 0.12); color: #FF9800; }
.tr-summary-bar .tr-stat-fail { background: rgba(244, 67, 54, 0.12); color: #F44336; }
.tr-summary-bar .tr-stat-running { background: rgba(33, 150, 243, 0.12); color: #2196F3; }

.tr-empty {
  text-align: center;
  color: #999;
  padding: 32px;
  font-size: 14px;
}

.tr-queue-section {
  background: linear-gradient(135deg, #f0f7ff 0%, #e8f4f8 100%);
  border: 1px solid #d0e8f7;
  border-radius: 8px;
  padding: 12px;
  margin-bottom: 12px;
}

.tr-queue-title {
  font-size: 13px;
  font-weight: 600;
  color: #2c3e50;
  margin-bottom: 8px;
  display: flex;
  align-items: center;
  gap: 4px;
}

.tr-queue-current,
.tr-queue-waiting {
  margin-bottom: 8px;
}

.tr-queue-label {
  font-size: 11px;
  color: #666;
  margin-bottom: 4px;
  font-weight: 500;
}

.tr-queue-task,
.tr-queue-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  background: rgba(255, 255, 255, 0.6);
  border-radius: 4px;
  margin-bottom: 3px;
  font-size: 12px;
}

.tr-queue-task-name {
  font-weight: 500;
  color: #2c3e50;
  flex: 1;
}

.tr-queue-task-time {
  font-size: 11px;
  color: #888;
  font-family: monospace;
}

.tr-queue-index {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #e0e7ef;
  color: #555;
  font-size: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-weight: 600;
  flex-shrink: 0;
}

.tr-queue-empty {
  font-size: 12px;
  color: #999;
  text-align: center;
  padding: 4px;
}

.tr-status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
  background: #999;
}

.tr-dot-running {
  background: #2196F3;
  box-shadow: 0 0 6px rgba(33, 150, 243, 0.5);
  animation: tr-pulse 1.2s ease-in-out infinite;
}

.tr-dot-success { background: #4CAF50; }
.tr-dot-partial { background: #FF9800; }
.tr-dot-fail { background: #F44336; }

@keyframes tr-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.4; }
}

.tr-list {
  max-height: 55vh;
  overflow-y: auto;
}

.tr-item {
  border: 1px solid #eee;
  border-radius: 8px;
  padding: 10px 12px;
  margin-bottom: 10px;
  background: #fff;
}

.tr-item-partial { border-left: 3px solid #FF9800; }
.tr-item-fail { border-left: 3px solid #F44336; }
.tr-item-success { border-left: 3px solid #4CAF50; }
.tr-item-running { border-left: 3px solid #2196F3; }

.tr-item-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.tr-item-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1;
}

.tr-item-index {
  font-size: 11px;
  color: #999;
  flex-shrink: 0;
}

.tr-item-name {
  font-size: 13px;
  font-weight: 600;
  color: #333;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tr-item-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.tr-item-time {
  font-size: 11px;
  color: #999;
  font-family: monospace;
}

.tr-item-retry {
  font-size: 11px;
  color: #FF9800;
}

.tr-item-badge {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 10px;
  font-weight: 500;
}

.tr-badge-success { background: rgba(76, 175, 80, 0.12); color: #4CAF50; }
.tr-badge-partial { background: rgba(255, 152, 0, 0.12); color: #FF9800; }
.tr-badge-fail { background: rgba(244, 67, 54, 0.12); color: #F44336; }
.tr-badge-running { background: rgba(33, 150, 243, 0.12); color: #2196F3; }

.tr-time-details {
  font-size: 11px;
  color: #888;
  margin-bottom: 6px;
}

.tr-time-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 2px;
  margin-bottom: 2px;
}

.tr-time-label { color: #aaa; }
.tr-time-value { color: #666; font-family: monospace; }

.tr-delay-normal { color: #4CAF50; }
.tr-delay-warning { color: #FF9800; }
.tr-delay-error { color: #F44336; }
.tr-delay-early { color: #2196F3; }

.tr-progress-section { margin-top: 6px; }

.tr-progress-info {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 11px;
  margin-bottom: 4px;
}

.tr-progress-text {
  color: #666;
  font-weight: 500;
}

.tr-progress-percent { color: #999; }

.tr-progress-stats {
  display: flex;
  gap: 8px;
}

.tr-progress-stats .tr-stat-success { color: #4CAF50; }
.tr-progress-stats .tr-stat-fail { color: #F44336; }
.tr-progress-stats .tr-stat-running { color: #2196F3; }

.tr-progress-bar {
  height: 6px;
  background: #f0f0f0;
  border-radius: 3px;
  overflow: hidden;
}

.tr-progress-fill {
  height: 100%;
  border-radius: 3px;
  transition: width 0.3s ease;
  background: #2196F3;
}

.tr-progress-success { background: #4CAF50; }
.tr-progress-partial { background: #FF9800; }
.tr-progress-fail { background: #F44336; }

.tr-failed-accounts {
  border-top: 1px solid rgba(0, 0, 0, 0.1);
  padding-top: 10px;
  margin-top: 8px;
}

.tr-failed-header {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  padding: 6px 8px;
  border-radius: 4px;
  transition: background 0.2s ease;
  font-size: 13px;
  color: #F44336;
  font-weight: 500;
}

.tr-failed-header:hover { background: rgba(244, 67, 54, 0.1); }

.tr-failed-toggle { font-size: 10px; }
.tr-failed-count { flex: 1; }

.tr-failed-list {
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 200px;
  overflow-y: auto;
}

.tr-failed-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  background: rgba(244, 67, 54, 0.05);
  border-radius: 6px;
  border-left: 2px solid #F44336;
  font-size: 12px;
}

.tr-failed-name { font-weight: 600; color: #333; }
.tr-failed-error { color: #F44336; word-break: break-word; line-height: 1.4; }

.tr-recovered-accounts {
  border-top: 1px solid rgba(0, 0, 0, 0.1);
  padding-top: 10px;
  margin-top: 8px;
}

.tr-recovered-header {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  padding: 6px 8px;
  border-radius: 4px;
  transition: background 0.2s ease;
  font-size: 13px;
  color: #4CAF50;
  font-weight: 500;
}

.tr-recovered-header:hover { background: rgba(76, 175, 80, 0.1); }

.tr-recovered-toggle { font-size: 10px; }
.tr-recovered-count { flex: 1; }

.tr-recovered-list {
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 200px;
  overflow-y: auto;
}

.tr-recovered-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  background: rgba(76, 175, 80, 0.06);
  border-radius: 6px;
  border-left: 2px solid #4CAF50;
  font-size: 12px;
}

.tr-recovered-name { font-weight: 600; color: #333; }
.tr-recovered-meta { color: #4CAF50; line-height: 1.4; }
</style>
