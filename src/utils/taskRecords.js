import { ref } from 'vue';

/**
 * 共享的「任务完成情况」记录数组。
 *
 * 批量日常页（BatchDailyTasks.vue）与消耗活动卡片（ConsumeActivityCard.vue）
 * 共用同一份数组，使卡片单账号操作（自动完成 / 钓鱼 / 兑换 / 助威 / 使用道具…）
 * 也能在「任务完成情况」面板中留下记录。
 *
 * 注意：批量页原本在本地 `const taskExecutionRecords = ref([])`，
 * 现已改为从这里导入同一 ref，所有 `.value` 读写保持不变。
 */
export const taskExecutionRecords = ref([]);

let _recordSeq = 0;

const formatElapsed = (ms) => {
  if (ms == null) return '执行中...';
  if (ms >= 60000) {
    return `${Math.floor(ms / 60000)}分${Math.floor((ms % 60000) / 1000)}秒`;
  }
  return `${(ms / 1000).toFixed(1)}秒`;
};

/**
 * 新建一条任务完成情况记录（占位 running 状态）。
 * @param {Object} opts
 * @param {string} opts.name 显示名称（模块名）
 * @param {number} [opts.totalAccounts=0] 总账号数
 * @param {*}      [opts.scheduledTime=null] 计划执行时间
 * @param {boolean}[opts.isManual=true] 是否手动执行
 * @returns 记录对象（引用，可直接改属性更新进度）
 */
export function addTaskRecord({
  name,
  type = 'module',
  totalAccounts = 0,
  scheduledTime = null,
  isManual = true,
} = {}) {
  const now = Date.now();
  const record = {
    id: `${now}-${_recordSeq++}-${name}`,
    name,
    type,
    startTime: now,
    endTime: null,
    elapsedStr: '执行中...',
    status: 'running',
    totalAccounts,
    successCount: 0,
    failCount: 0,
    runningCount: totalAccounts,
    progressPercent: 0,
    failedAccounts: [],
    scheduledTime,
    isManual,
    showFailedDetails: false,
  };
  taskExecutionRecords.value.unshift(record);
  return record;
}

/** 直接覆盖/合并记录的若干字段 */
export function updateTaskRecord(record, patch = {}) {
  if (!record) return;
  Object.assign(record, patch);
}

/** 完结一条记录：写入结束时间、进度与最终状态（无 status 时按成功/失败数推断） */
export function finishTaskRecord(record, { status, successCount, failCount, failedAccounts } = {}) {
  if (!record) return;
  const endTime = Date.now();
  record.endTime = endTime;
  record.elapsedStr = formatElapsed(endTime - (record.startTime || endTime));
  record.runningCount = 0;
  if (typeof successCount === 'number') record.successCount = successCount;
  if (typeof failCount === 'number') record.failCount = failCount;
  if (Array.isArray(failedAccounts)) record.failedAccounts = failedAccounts;
  if (record.totalAccounts > 0) {
    record.progressPercent = Math.round(
      ((record.successCount + record.failCount) / record.totalAccounts) * 100,
    );
  }
  if (status) {
    record.status = status;
  } else if (record.failCount === 0 && record.successCount === 0) {
    record.status = 'fail';
  } else if (record.successCount > 0 && record.failCount > 0) {
    record.status = 'partial';
  } else if (record.successCount > 0) {
    record.status = 'success';
  } else {
    record.status = 'fail';
  }
}

/**
 * 便捷封装：创建一条记录并执行 fn，结束后按是否抛错自动完结。
 * 用于卡片单账号按钮，使每次操作都在「任务完成情况」留下记录。
 * @param {string} name 记录名称
 * @param {Function} fn 实际执行函数（可返回结果）
 * @param {Object} [opts] 额外记录字段（totalAccounts 等）
 * @returns fn 的返回值
 */
export async function runWithRecord(name, fn, opts = {}) {
  const record = addTaskRecord({ name, ...opts });
  let ok = true;
  try {
    return await fn();
  } catch (e) {
    ok = false;
    throw e;
  } finally {
    finishTaskRecord(record, { status: ok ? 'success' : 'fail' });
  }
}
