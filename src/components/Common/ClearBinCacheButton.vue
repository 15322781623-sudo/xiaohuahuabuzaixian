<template>
  <div class="clear-bin-cache">
    <n-button
      class="clear-bin-cache__btn"
      size="small"
      tertiary
      type="warning"
      :loading="clearing"
      @click="confirmClear"
    >
      {{ summary.count > 0 ? `清理 BIN 备份缓存（${summary.totalSizeMB}MB）` : "清理 BIN 备份缓存" }}
    </n-button>
    <div class="clear-bin-cache__limit">
      <span>软上限</span>
      <n-input-number
        :value="softLimitMB"
        size="tiny"
        :min="1"
        :max="5"
        :step="0.5"
        style="width: 84px"
        @update:value="handleLimitChange"
      />
      <span>MB</span>
    </div>
    <span class="clear-bin-cache__hint">
      本地占用 {{ usageMB }}MB / 软上限 {{ softLimitMB }}MB（可调 1~5MB）。BIN 主数据存于 IndexedDB，
      localStorage 只保留最近 {{ summary.keep }} 个账号的兜底备份；写入失败时先点清理再重试。
    </span>
  </div>
</template>

<script setup>
import { ref } from "vue";
import { NButton, NInputNumber, useDialog, useMessage } from "naive-ui";
import {
  clearAllBinBackups,
  getBinBackupSummary,
  getLocalStorageSoftLimit,
  getLocalStorageUsage,
  setLocalStorageSoftLimit,
} from "@/utils/binBackup";

const message = useMessage();
const dialog = useDialog();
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

// ✅ 用 dialog 做二次确认，不再用 n-popconfirm：
//    该组件被放在「添加游戏Token」等 n-modal 顶部，popconfirm 默认向上弹会被弹窗边缘裁切/溢出到弹窗外
const confirmClear = () => {
  if (summary.value.count <= 0) {
    message.info("当前没有可清理的 BIN 备份缓存");
    return;
  }
  dialog.warning({
    title: "清理 BIN 备份缓存",
    content:
      `将清除 ${summary.value.count} 个账号的本地 BIN 备份缓存（${summary.value.totalSizeMB}MB），释放 localStorage 空间以便添加账号。`
      + "不会删除账号、分组、定时任务与设置；BIN 主数据保存在 IndexedDB，需要时会自动恢复。",
    positiveText: "确认清理",
    negativeText: "取消",
    onPositiveClick: () => {
      handleClear();
    },
  });
};
</script>

<style scoped>
.clear-bin-cache {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  /* ✅ 关键：父容器宽度受限时，padding 会按 content-box 外扩导致整块横向溢出 */
  box-sizing: border-box;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  padding: 6px 10px;
  margin-bottom: 10px;
  background: rgba(245, 158, 11, 0.08);
  border: 1px solid rgba(245, 158, 11, 0.25);
  border-radius: 8px;
}
.clear-bin-cache__btn {
  flex: 0 0 auto;
  max-width: 100%;
}
.clear-bin-cache__limit {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
  font-size: 12px;
  color: #86909c;
  white-space: nowrap;
}
.clear-bin-cache__hint {
  flex: 1 1 100%;
  min-width: 0;
  font-size: 12px;
  color: #86909c;
  line-height: 1.5;
  word-break: break-word;
  overflow-wrap: anywhere;
}
</style>
