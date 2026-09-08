<template>
  <div class="status-card goldfish-stats-card">
    <!-- 顶栏 -->
    <div class="gf-header">
      <div class="gf-header-left">
        <span class="gf-icon">🐟</span>
        <span class="gf-title">金鱼达标账号统计</span>
        <n-tag
          v-if="statsList.length > 0"
          :type="metRows.length > 0 ? 'success' : 'default'"
          size="tiny"
          :bordered="false"
        >
          {{ metRows.length }}/{{ statsList.length }} 达标
        </n-tag>
        <n-tag v-if="isScanning" type="info" size="tiny" :bordered="false">
          扫描中 {{ scanProgress.current }}/{{ scanProgress.total }}
        </n-tag>
      </div>
      <div class="gf-header-right">
        <n-button size="tiny" type="primary" :loading="isScanning" :disabled="isScanning" @click="runScan">
          {{ isScanning ? '扫描中...' : '🔍 扫描统计' }}
        </n-button>
        <n-button size="tiny" :disabled="isScanning" @click="useLocalData">使用本地数据</n-button>
      </div>
    </div>

    <!-- 统计汇总 -->
    <div class="gf-summary">
      <div class="gf-sum-item">
        <span class="gf-sum-num">{{ statsList.length }}</span>
        <span class="gf-sum-label">全部账号</span>
      </div>
      <div class="gf-sum-item met">
        <span class="gf-sum-num">{{ metRows.length }}</span>
        <span class="gf-sum-label">已达标</span>
      </div>
      <div class="gf-sum-item unmet">
        <span class="gf-sum-num">{{ unmetRows.length }}</span>
        <span class="gf-sum-label">未达标</span>
      </div>
      <div class="gf-sum-item nodata">
        <span class="gf-sum-num">{{ noDataRows.length }}</span>
        <span class="gf-sum-label">无数据</span>
      </div>
    </div>

    <!-- 条件说明 -->
    <div class="gf-rule-tip">📋 {{ RULE_TEXT }}</div>

    <!-- 筛选 -->
    <div class="gf-toolbar">
      <n-tabs v-model:value="filterMode" type="segment" size="small" style="flex-shrink: 0">
        <n-tab name="all">全部</n-tab>
        <n-tab name="met">已达标</n-tab>
        <n-tab name="unmet">未达标</n-tab>
      </n-tabs>
      <n-input
        v-model:value="keyword"
        size="small"
        placeholder="搜索账号名..."
        clearable
        style="width: 180px; margin-left: auto"
      />
    </div>

    <!-- 数据表 -->
    <div v-if="displayRows.length === 0 && !isScanning" class="gf-empty">
      暂无统计数据，点击「🔍 扫描统计」获取各账号金鱼达标情况
    </div>
    <n-data-table
      v-else
      :columns="columns"
      :data="displayRows"
      :bordered="true"
      :single-line="false"
      size="small"
      :max-height="420"
      :scroll-x="980"
    />
  </div>
</template>

<script setup>
import { computed, h, ref, watch } from 'vue';
import { useMessage } from 'naive-ui';
import { useTokenStore, gameTokens } from '@/stores/tokenStore';
import {
  calcGoldFishStatus,
  calcGoldFishShortage,
  formatWan,
  GOLD_FISH_RULE_TEXT,
} from '@/utils/goldFishStats';

const tokenStore = useTokenStore();
const message = useMessage();
const RULE_TEXT = GOLD_FISH_RULE_TEXT;

// ====== localStorage 持久化 ======
const LS_KEY = 'goldfish_stats_results';
const loadLS = (key, fallback) => {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
};
const saveLS = (key, val) => { try { localStorage.setItem(key, JSON.stringify(val)); } catch {} };

// ====== 状态 ======
const isScanning = ref(false);
const scanProgress = ref({ current: 0, total: 0 });
const keyword = ref('');
const filterMode = ref('all');
const statsList = ref(loadLS(LS_KEY, []));

// ====== 工具 ======
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const isConnected = (tokenId) => tokenStore.getWebSocketStatus(tokenId) === 'connected';
const waitForConnected = async (tokenId, timeout = 10000) => {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (isConnected(tokenId)) return true;
    await delay(500);
  }
  return false;
};
const ensureConnection = async (token) => {
  if (isConnected(token.id)) return true;
  await tokenStore.createWebSocketConnection(token.id, token.token, token.wsUrl);
  return waitForConnected(token.id, 10000);
};
const tokenName = (token) => token.name || token.server || token.id.slice(0, 8);

// ====== 计算展示行 ======
// 合并：id / name / status / shortage / isNoData
const buildRows = (list) => {
  const tokenMap = new Map((gameTokens.value || []).map((t) => [t.id, t]));
  const rows = [];
  for (const item of list) {
    const token = tokenMap.get(item.id);
    const name = token ? tokenName(token) : (item.name || item.id.slice(0, 8));
    if (!item.status) {
      rows.push({ id: item.id, name, status: null, shortage: [], isNoData: true });
      continue;
    }
    rows.push({
      id: item.id,
      name,
      status: item.status,
      shortage: calcGoldFishShortage(item.status),
      isNoData: !item.status.hasData,
    });
  }
  return rows;
};
const allRows = computed(() => buildRows(statsList.value));
const metRows = computed(() => allRows.value.filter((r) => r.status?.allMet));
const unmetRows = computed(() => allRows.value.filter((r) => r.status && !r.status.allMet));
const noDataRows = computed(() => allRows.value.filter((r) => r.isNoData));
const displayRows = computed(() => {
  let list = allRows.value;
  if (filterMode.value === 'met') list = list.filter((r) => r.status?.allMet);
  if (filterMode.value === 'unmet') list = list.filter((r) => r.status && !r.status.allMet && !r.isNoData);
  const kw = keyword.value.trim().toLowerCase();
  if (kw) list = list.filter((r) => r.name.toLowerCase().includes(kw));
  return list;
});

// ====== 列渲染辅助 ======
const cellStyle = (ok) => (ok ? 'color:#059669;font-weight:600' : 'color:#dc2626;font-weight:600');
const renderCell = (value, ok, extra) =>
  h('span', { style: ok ? cellStyle(true) : cellStyle(false) }, (extra ? extra + ' ' : '') + String(value ?? 0));

// ====== 表格列 ======
const columns = [
  {
    title: '账号', key: 'name', width: 130, fixed: 'left',
    ellipsis: { tooltip: true },
    render: (row) => h('span', { style: 'font-weight:600' }, row.name),
  },
  {
    title: '金砖', key: 'gold', width: 100,
    render: (row) => row.status
      ? renderCell(formatWan(row.status.gold) + `/${formatWan(row.status.goldTarget)}`, row.status.goldMet)
      : renderCell('-', false),
  },
  {
    title: '招募令', key: 'recruitTickets', width: 90,
    render: (row) => row.status
      ? renderCell(`${row.status.recruitTickets}/${row.status.recruitTarget}`, row.status.recruitMet)
      : renderCell('-', false),
  },
  {
    title: '宝箱积分', key: 'boxScore', width: 130,
    render: (row) => {
      if (!row.status) return renderCell('-', false);
      const detail = `青${row.status.bronzeCount}·金${row.status.goldChestCount}·铂${row.status.platinumCount}`;
      return renderCell(`${row.status.boxScore}/${row.status.boxesTarget}`, row.status.boxesMet, detail);
    },
  },
  {
    title: '金鱼竿', key: 'goldRods', width: 120,
    render: (row) => {
      if (!row.status) return renderCell('-', false);
      const reduced = row.status.rodsTarget < 750;
      return renderCell(
        `${row.status.goldRods}/${row.status.rodsTarget}${reduced ? '↓' : ''}`,
        row.status.rodsMet,
        reduced ? '(减免)' : ''
      );
    },
  },
  {
    title: '缺项', key: 'shortage', width: 150,
    ellipsis: { tooltip: true },
    render: (row) => {
      if (row.isNoData) return h('span', { style: 'color:#999' }, '无数据');
      if (!row.status) return h('span', { style: 'color:#999' }, '无数据');
      if (row.status.allMet) return h('span', { style: 'color:#059669;font-weight:600' }, '—');
      return h('span', { style: 'color:#fa8c16' }, row.shortage.length ? row.shortage.join('、') : '—');
    },
  },
  {
    title: '状态', key: 'statusText', width: 100, fixed: 'right',
    render: (row) => {
      if (row.isNoData) return h('span', { style: 'color:#999' }, '无数据');
      if (!row.status) return h('span', { style: 'color:#999' }, '无数据');
      return h(
        'span',
        {
          style: row.status.allMet
            ? 'display:inline-block;padding:1px 8px;border-radius:10px;background:#e6f7ee;color:#059669;font-weight:600'
            : 'display:inline-block;padding:1px 8px;border-radius:10px;background:#fde8e8;color:#dc2626;font-weight:600',
        },
        row.status.allMet ? '已达标' : '未达标'
      );
    },
  },
];

// ====== 数据获取 ======
const refreshRoleInfo = async (token) => {
  const name = tokenName(token);
  const connected = await ensureConnection(token);
  if (!connected) {
    return { id: token.id, name, status: null };
  }
  await delay(300);
  try {
    // 直接使用返回值，避免共享 gameData 并发错乱
    const roleBody = await tokenStore.sendMessageWithPromise(token.id, 'role_getroleinfo', {}, 10000);
    const status = calcGoldFishStatus(roleBody);
    return { id: token.id, name, status };
  } catch (e) {
    // 失败时回退本地缓存数据
    const cached = statsList.value.find((s) => s.id === token.id);
    return { id: token.id, name, status: cached?.status || null };
  }
};

const useLocalData = () => {
  const tokens = gameTokens.value || [];
  if (!tokens.length) { message.warning('无账号数据'); return; }
  const list = [];
  for (const t of tokens) {
    const roleInfo = tokenStore.getTokenGameData(t.id)?.roleInfo;
    const status = calcGoldFishStatus(roleInfo);
    list.push({ id: t.id, name: tokenName(t), status: status.hasData ? status : null });
  }
  statsList.value = list;
  saveLS(LS_KEY, list);
  const metCount = list.filter((s) => s.status?.allMet).length;
  message.success(`本地数据统计完成：${metCount}/${list.length} 达标`);
};

const runScan = async () => {
  const tokens = gameTokens.value || [];
  if (!tokens.length) { message.warning('无账号可统计'); return; }
  isScanning.value = true;
  statsList.value = [];
  saveLS(LS_KEY, []);
  scanProgress.value = { current: 0, total: tokens.length };

  const savedTokenId = tokenStore.selectedToken?.id;
  const SCAN_CONCURRENCY = 3;
  const results = new Array(tokens.length);
  let nextIdx = 0;
  const worker = async () => {
    while (nextIdx < tokens.length) {
      const idx = nextIdx++;
      results[idx] = await refreshRoleInfo(tokens[idx]);
      scanProgress.value.current = idx + 1;
    }
  };
  const workers = Array.from({ length: Math.min(SCAN_CONCURRENCY, tokens.length) }, () => worker());
  await Promise.all(workers);

  statsList.value = results.filter(Boolean);
  saveLS(LS_KEY, statsList.value);
  const metCount = statsList.value.filter((s) => s.status?.allMet).length;
  const noDataCount = statsList.value.filter((s) => !s.status).length;
  message.success(`扫描完成：${metCount}/${tokens.length} 达标${noDataCount ? `，${noDataCount} 无数据` : ''}`);

  if (savedTokenId) tokenStore.selectToken(savedTokenId);
  isScanning.value = false;
};

// ====== 初始化 ======
// 首次打开时若已有本地角色数据，直接展示（无需全部连接）
const initFromLocal = () => {
  const tokens = gameTokens.value || [];
  if (!tokens.length) return;
  const existing = statsList.value.filter((s) => tokens.some((t) => t.id === s.id));
  if (existing.length > 0) return; // 有缓存直接用
  useLocalData();
};

watch(() => gameTokens.value?.length, () => {
  if (!isScanning.value) initFromLocal();
}, { immediate: true });
</script>

<style scoped lang="scss">
.goldfish-stats-card {
  background: var(--bg-secondary);
  border-radius: var(--radius-lg);
  padding: 12px 16px;
  border: 1px solid var(--border-light);
  font-size: 12px;
}
.gf-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}
.gf-header-left {
  display: flex;
  align-items: center;
  gap: 6px;
  .gf-icon { font-size: 1rem; }
  .gf-title { font-weight: 700; font-size: 13px; color: var(--text-primary); }
}
.gf-header-right {
  display: flex;
  align-items: center;
  gap: 8px;
}
.gf-summary {
  display: flex;
  gap: 8px;
  margin-bottom: 8px;
}
.gf-sum-item {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 8px 4px;
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.04);
  border: 1px solid rgba(0, 0, 0, 0.05);
  .gf-sum-num { font-size: 18px; font-weight: 700; }
  .gf-sum-label { font-size: 11px; color: var(--text-secondary); }
  &.met { .gf-sum-num { color: #059669; } }
  &.unmet { .gf-sum-num { color: #dc2626; } }
  &.nodata { .gf-sum-num { color: #999; } }
}
.gf-rule-tip {
  font-size: 11px;
  color: #888;
  background: rgba(24, 144, 255, 0.06);
  border-radius: 6px;
  padding: 5px 8px;
  margin-bottom: 8px;
}
.gf-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}
.gf-empty {
  text-align: center;
  padding: 24px 0;
  color: #999;
  font-size: 13px;
}
</style>
