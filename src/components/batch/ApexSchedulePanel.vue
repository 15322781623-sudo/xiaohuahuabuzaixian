<template>
  <div class="apex-sched">
    <div class="apex-sched__head">
      <div class="apex-sched__title">
        <span class="dot" :class="{ on: enabled }"></span>
        逐鹿盐山 · 定时
      </div>
      <n-space :size="8" align="center">
        <n-button size="tiny" :loading="state.loading" @click="refresh({ force: true })">
          <template #icon><n-icon><Refresh /></n-icon></template>
          刷新
        </n-button>
        <n-button size="tiny" type="primary" :disabled="!canRunNow" @click="runNow">
          <template #icon><n-icon><PlayOutline /></n-icon></template>
          立即执行一次
        </n-button>
        <n-button size="tiny" tertiary @click="onClearTriggered">清除已触发</n-button>
      </n-space>
    </div>

    <div class="apex-sched__tips">
      <div>· 只在淘汰赛日（ApexStage ≥ 4：64强…决赛）开放竞猜窗口，非赛程日不建立任何连接。</div>
      <div>· 赛程来自官方 CDN（version.json → config.json 的 ApexScheduleConf），每小时检查更新，缓存最长有效 6 小时；失效且无法更新时暂停竞猜。</div>
      <div>· 触发时点＝开赛时间(fightTime)前 {{ advanceMinutes }} 分钟（可设 1~600 分钟 / 最长 10 小时，默认 60 分钟），且不早于该场开放时间（同日第二场以上一场结束时间为开放时间）。</div>
      <div>· 关闭本窗口不影响定时，调度在页面常驻运行。</div>
    </div>

    <div class="apex-sched__stats">
      <div class="stat">
        <div class="stat__label">定时开关</div>
        <div class="stat__value" :class="{ ok: enabled, off: !enabled }">{{ enabled ? "已开启" : "已关闭" }}</div>
        <div class="stat__sub">每 5 分钟检查一次赛程</div>
      </div>
      <div class="stat">
        <div class="stat__label">下一场</div>
        <div class="stat__value">{{ nextWindow ? nextWindow.stageLabel : "暂无赛程" }}</div>
        <div class="stat__sub">
          {{ nextWindow ? `${nextWindow.serverDate} ${formatBeijing(nextWindow.closesAt).slice(11)}` : statusText }}
        </div>
      </div>
      <div class="stat">
        <div class="stat__label">距下次触发</div>
        <div class="stat__value mono">{{ countdownText }}</div>
        <div class="stat__sub">{{ nextWindow ? formatBeijing(nextWindow.triggerAt) : "--" }}</div>
      </div>
      <div class="stat">
        <div class="stat__label">影响账号</div>
        <div class="stat__value">{{ accountCount }} 个</div>
        <div class="stat__sub">{{ accountSummary }}</div>
      </div>
    </div>

    <div class="apex-sched__meta">
      <span>· 赛程数据：{{ dataStateText }}</span>
      <span>· 服务器时间 {{ nowText }}</span>
      <span>· 当前状态 {{ phaseText }}</span>
    </div>

    <div class="apex-sched__config">
      <div class="config-row">
        <span class="config-label">参与账号</span>
        <n-select
          v-model:value="accountIds"
          multiple
          filterable
          size="small"
          :options="accountOptions"
          :max-tag-count="3"
          placeholder="预设参与定时的账号（保存后长期生效，与页面勾选无关）"
          style="flex: 1; min-width: 220px;"
        />
        <n-button size="tiny" :disabled="accountOptions.length === 0" @click="toggleSelectAll">
          {{ allSelected ? "全不选" : "全选" }}
        </n-button>
        <span class="config-hint">已选 {{ accountCount }} / {{ accountOptions.length }}</span>
      </div>
      <div class="config-row config-row--groups">
        <span class="config-label">按分组添加</span>
        <template v-if="groupOptions.length > 0">
          <n-button
            v-for="group in groupOptions"
            :key="group.id"
            size="tiny"
            ghost
            :style="{ borderColor: group.color, color: group.color }"
            @click="addGroupAccounts(group)"
          >
            {{ group.name }}（{{ group.count }}）
          </n-button>
        </template>
        <span v-else class="config-hint">暂无分组，可在批量日常页「分组管理」创建</span>
        <span v-if="groupOptions.length > 0" class="config-hint">
          点击把分组内账号并入「参与账号」，不会移除已选账号
        </span>
      </div>
      <div class="config-row">
        <span class="config-label">赛前提前量</span>
        <n-input-number
          v-model:value="advanceMinutes"
          size="small"
          :min="1"
          :max="600"
          :step="5"
          style="width: 90px"
        />
        <span class="config-hint">分钟（默认 60 分钟 = 1 小时；最大 600 分钟 = 10 小时）</span>
      </div>
      <div class="config-row">
        <span class="config-label">每账号投票数</span>
        <n-input-number
          v-model:value="cheerVoteCount"
          size="small"
          :min="0"
          :max="9999"
          :step="1"
          style="width: 90px"
        />
        <span class="config-hint">
          默认 5；0 = 全部投出；实际不会超过账号持有量，自动投给「助威数最高」的队伍（跨全部 32 个分组搜索）
        </span>
      </div>
      <div class="config-row">
        <n-switch v-model:value="enabled" size="small" />
        <span class="config-label">定时已开启</span>
      </div>
      <div class="config-options">
        <n-checkbox v-model:checked="options.cheer">逐鹿助威投票</n-checkbox>
        <n-checkbox v-model:checked="options.guess">龙巢竞猜（自动择队）</n-checkbox>
        <n-checkbox v-model:checked="options.claimGuess">领取竞猜奖励</n-checkbox>
        <n-checkbox v-model:checked="options.claimApex">领取逐鹿奖励</n-checkbox>
      </div>
      <div class="config-hint">
        关闭某一项只是不执行它，不影响其它项；领取类动作排在助威与竞猜之后，任何一步失败都不影响后续。
      </div>
    </div>

    <div class="apex-sched__table">
      <div class="table-title">最近赛程（含已结束）</div>
      <n-data-table
        size="small"
        :columns="columns"
        :data="rows"
        :bordered="false"
        :single-line="false"
        :max-height="320"
        :loading="state.loading"
        :locale="{ emptyText: statusText }"
      />
    </div>
  </div>
</template>

<script setup>
import { computed, h, onMounted } from "vue";
import { PlayOutline, Refresh } from "@vicons/ionicons5";
import { gameTokens, tokenGroups } from "@/stores/tokenStore";
import { formatBeijing, formatCountdown } from "@/utils/apexSchedule";
import { useApexScheduler, isTriggered, clearApexTriggeredRecords } from "@/composables/useApexScheduler";

/**
 * 逐鹿盐山 · 定时（面板 UI）
 *
 * 调度逻辑在 composables/useApexScheduler.js（模块级单例，由批量日常页常驻启动），
 * 这里只负责展示与配置，因此关闭弹窗不会中断定时。
 */

const {
  enabled,
  advanceMinutes,
  options,
  accountIds,
  cheerVoteCount,
  now,
  windows,
  state,
  nextWindow,
  refresh,
  runNow,
} = useApexScheduler();

/** 清除「已触发」记录：用于某场被误标记（实际没执行）后按当前赛程重新判定 */
const onClearTriggered = () => {
  const ok = window.confirm(
    "清除全部「已触发」记录？\n清除后调度器会按当前赛程重新判定；已过竞猜截止时间的窗口仍不会补执行。",
  );
  if (!ok) return;
  clearApexTriggeredRecords();
  refresh({ force: true });
};

// 兜底：若页面尚未启动调度器（或状态为空），打开面板时主动拉一次赛程
onMounted(() => {
  if (!state.loadedOnce) refresh();
});

// 账号选项来自本地账号列表，预设保存，与页面勾选无关
const accountOptions = computed(() =>
  (gameTokens.value || []).map((t) => ({ label: t.name || t.id, value: t.id })),
);

// 分组快捷添加：与批量日常页「分组管理」共用同一份 tokenGroups 数据。
// 调度器与定时任务条目都只认账号 id（getApexSchedulerAccountIds），所以这里在 UI 层把
// 分组展开成账号 id 再并入 accountIds，绝不把分组 id 写进去，避免执行时被当成不存在的 token。
const groupOptions = computed(() => {
  const validIds = new Set((gameTokens.value || []).map((t) => t.id));
  return (tokenGroups.value || []).map((g) => {
    const ids = (g.tokenIds || []).filter((id) => validIds.has(id));
    return {
      id: g.id,
      name: g.name || g.id,
      color: g.color || "",
      ids,
      count: ids.length,
    };
  });
});

const addGroupAccounts = (group) => {
  const next = [...(accountIds.value || [])];
  (group.ids || []).forEach((id) => {
    if (!next.includes(id)) next.push(id);
  });
  accountIds.value = next;
};

const existingAccountIds = computed(() => {
  const set = new Set((gameTokens.value || []).map((t) => t.id));
  return (accountIds.value || []).filter((id) => set.has(id));
});

const accountCount = computed(() => existingAccountIds.value.length);

// 全选 / 全不选（以当前账号列表为准，已删除的账号会被自动剔除）
const allSelected = computed(
  () =>
    accountOptions.value.length > 0 &&
    accountOptions.value.every((o) => existingAccountIds.value.includes(o.value)),
);
const toggleSelectAll = () => {
  accountIds.value = allSelected.value ? [] : accountOptions.value.map((o) => o.value);
};

const accountSummary = computed(() => {
  const labels = accountOptions.value
    .filter((o) => existingAccountIds.value.includes(o.value))
    .map((o) => o.label);
  if (labels.length === 0) return "请在下方预设参与账号";
  return labels.length <= 3
    ? labels.join("、")
    : `${labels.slice(0, 3).join("、")} 等 ${labels.length} 个`;
});

const countdownText = computed(() => {
  const w = nextWindow.value;
  if (!w) return "--:--";
  const ms = w.triggerAt - now.value;
  if (ms <= 0) return w.closesAt > now.value ? "00:00" : "--:--";
  return formatCountdown(ms);
});

const canRunNow = computed(() => !state.loading && accountCount.value > 0 && !!nextWindow.value);

const nowText = computed(() => formatBeijing(now.value));

const dataStateText = computed(() => {
  if (!state.loadedOnce) return "加载中…";
  if (!state.ok) return `已失效（${state.error || "更新失败"}），竞猜已暂停`;
  const when = state.updatedAt ? formatBeijing(state.updatedAt) : "--";
  return `${state.stale ? "旧缓存" : "已更新"} ${when}${state.version ? ` · ${state.version}` : ""}`;
});

const phaseText = computed(() => {
  const w = nextWindow.value;
  if (!w) return state.ok ? "当前无比赛" : "赛程失效";
  if (now.value < w.opensAt) return `未开放（${formatBeijing(w.opensAt)} 开放）`;
  if (now.value < w.triggerAt) return `等待触发 · ${w.stageLabel}`;
  if (now.value < w.closesAt) return `可触发 · ${w.stageLabel}`;
  return "已截止";
});

const statusText = computed(() => {
  if (!state.loadedOnce) return "赛程加载中…";
  if (!state.ok) return "赛程缓存已失效，竞猜已暂停";
  return "暂无待触发赛程";
});

const rowStatus = (w) => {
  const key = `${w.id}|${w.serverDate}`;
  if (now.value > w.closesAt) return { text: "已结束", type: "default" };
  // ✅ 用「已触发集合」判定：原来只看 lastTriggerKey（只记最后一场），
  //    跑过后面那场后，前面那场会误显示成「可触发 / 待触发」。
  if (isTriggered(key)) return { text: "已触发", type: "success" };
  if (now.value >= w.triggerAt) return { text: "可触发", type: "warning" };
  return { text: "待触发", type: "info" };
};

const columns = [
  { title: "比赛日", key: "serverDate", width: 96 },
  { title: "阶段", key: "stageLabel", width: 68 },
  { title: "轮次", key: "roundText", width: 64 },
  { title: "开赛", key: "fightText", width: 92 },
  { title: "结束", key: "endText", width: 72 },
  { title: "定时触发", key: "triggerText", width: 108 },
  {
    title: "状态",
    key: "statusText",
    width: 84,
    render: (row) => {
      const s = rowStatus(row);
      return h("span", { class: `row-status row-status--${s.type}` }, s.text);
    },
  },
];

const rows = computed(() => {
  const cutoff = now.value - 3 * 24 * 60 * 60 * 1000;
  return (windows.value || [])
    .filter((w) => w.closesAt > cutoff)
    .slice(0, 24)
    .map((x) => ({
      key: `${x.id}|${x.serverDate}`,
      ...x,
      roundText: `第${x.round}轮`,
      fightText: formatBeijing(x.closesAt).slice(11),
      endText: x.endAt ? formatBeijing(x.endAt).slice(11) : "--",
      triggerText: formatBeijing(x.triggerAt),
    }));
});
</script>

<style scoped>
.apex-sched {
  padding: 0;
  color: inherit;
}
.apex-sched__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}
.apex-sched__title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  font-weight: 600;
}
.apex-sched__title .dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #d9d9d9;
}
.apex-sched__title .dot.on {
  background: #18a058;
  box-shadow: 0 0 6px rgba(24, 160, 88, 0.6);
}
.apex-sched__tips {
  font-size: 12px;
  line-height: 1.7;
  color: #888;
  margin-bottom: 12px;
}
.apex-sched__stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 10px;
}
.stat {
  border: 1px solid #eee;
  border-radius: 8px;
  padding: 10px 12px;
  background: #fafafa;
}
.stat__label {
  font-size: 12px;
  color: #999;
  margin-bottom: 4px;
}
.stat__value {
  font-size: 16px;
  font-weight: 600;
  line-height: 1.3;
}
.stat__value.ok {
  color: #18a058;
}
.stat__value.off {
  color: #999;
}
.stat__value.mono {
  font-variant-numeric: tabular-nums;
  color: #1890ff;
}
.stat__sub {
  margin-top: 2px;
  font-size: 11px;
  color: #aaa;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.apex-sched__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 12px;
  color: #999;
  margin-bottom: 12px;
}
.apex-sched__config {
  border-top: 1px dashed #eee;
  padding-top: 10px;
  margin-bottom: 12px;
  font-size: 13px;
}
.config-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}
.config-row--groups {
  flex-wrap: wrap;
  row-gap: 6px;
}
.config-label {
  color: #555;
}
.config-hint {
  font-size: 12px;
  color: #999;
}
.config-options {
  display: flex;
  flex-wrap: wrap;
  gap: 18px;
  margin: 6px 0;
}
.apex-sched__table .table-title {
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 6px;
  color: #555;
}
.row-status--default {
  color: #999;
}
.row-status--info {
  color: #1890ff;
}
.row-status--warning {
  color: #f0a020;
  font-weight: 600;
}
.row-status--success {
  color: #18a058;
}
</style>
