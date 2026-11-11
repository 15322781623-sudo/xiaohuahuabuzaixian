<template>
  <div class="clear-bin-cache">
    <n-popconfirm @positive-click="handleClear">
      <template #trigger>
        <n-button size="small" tertiary type="warning" :loading="clearing">
          {{ summary.count > 0 ? `清理 BIN 备份缓存（${summary.totalSizeMB}MB）` : "清理 BIN 备份缓存" }}
        </n-button>
      </template>
      <div style="max-width: 320px; line-height: 1.6">
        将清除 {{ summary.count }} 个账号的本地 BIN 备份缓存（{{ summary.totalSizeMB }}MB），
        释放 localStorage 空间以便添加账号。<br />
        不会删除账号、分组、定时任务与设置；BIN 主数据仍保存在 IndexedDB，需要时会自动恢复。
      </div>
    </n-popconfirm>
    <div class="clear-bin-cache__limit">
      <span>软上限</span>
      <n-input-number
        :value="softLimitMB"
        size="tiny"
        :min="1"
        :max="5"
        :step="0.5"
        style="width: 92px"
        @update:value="handleLimitChange"
      />
      <span>MB</span>
    </div>
    <span class="clear-bin-cache__hint">
      本地占用 {{ usageMB }}MB / 软上限 {{ softLimitMB }}MB（可调 1~5MB）。硬配额约 5MB 由 WebView 决定、JS 无法申请更多；
      提示「本地存储写入失败」时先点清理再重试，需要更大容量请把大对象迁到 IndexedDB。
    </span>
  </div>
</template>

<script setup>
import { ref } from "vue";
import { NButton, NInputNumber, NPopconfirm, useMessage } from "naive-ui";
import {
  clearAllBinBackups,
  getBinBackupSummary,
  getLocalStorageSoftLimit,
  getLocalStorageUsage,
  setLocalStorageSoftLimit,
} from "@/utils/binBackup";

const message = useMessage();
const clearing = ref(false);
const summary = ref(getBinBackupSummary());
const usageMB = ref((getLocalStorageUsage() / 1024 / 1024).toFixed(2));
const softLimitMB = ref(+(getLocalStorageSoftLimit() / 1024 / 1024).toFixed(1));

const refresh = () => {
  summary.value = getBinBackupSummary();
  usageMB.value = (getLocalStorageUsage() / 1024 / 1024).toFixed(2);
};

const handleLimitChange = (v) => {
  if (v == null) return;
  const saved = setLocalStorageSoftLimit(v * 1024 * 1024);
  softLimitMB.value = +(saved / 1024 / 1024).toFixed(1);
  refresh();
};

const handleClear = () => {
  clearing.value = true;
  try {
    const result = clearAllBinBackups();
    refresh();
    if (result.keys > 0) {
      message.success(
        `已清除 ${result.count} 个账号的 BIN 备份缓存，释放约 ${result.freedKB}KB，可重新添加账号`,
      );
    } else {
      message.info("当前没有可清理的 BIN 备份缓存");
    }
  } catch (e) {
    message.error(`清理失败：${e?.message || e}`);
  } finally {
    clearing.value = false;
  }
};
</script>

<style scoped>
.clear-bin-cache {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 6px 10px;
  margin-bottom: 10px;
  background: rgba(245, 158, 11, 0.08);
  border: 1px solid rgba(245, 158, 11, 0.25);
  border-radius: 8px;
}
.clear-bin-cache__limit {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: #86909c;
  white-space: nowrap;
}
.clear-bin-cache__hint {
  flex: 1 1 100%;
  font-size: 12px;
  color: #86909c;
  line-height: 1.5;
}
</style>
