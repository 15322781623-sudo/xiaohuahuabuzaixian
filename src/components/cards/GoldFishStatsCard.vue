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
      <div class="gf-seg" role="tablist">
        <button
          v-for="opt in filterOptions"
          :key="opt.value"
          type="button"
          role="tab"
          :aria-selected="filterMode === opt.value"
          class="gf-seg-btn"
          :class="[`is-${opt.value}`, { 'is-active': filterMode === opt.value }]"
          @click="filterMode = opt.value"
        >
          <span class="gf-seg-label">{{ opt.label }}</span>
          <span class="gf-seg-count">{{ opt.count }}</span>
        </button>
      </div>
      <n-input
        v-model:value="keyword"
        size="small"
        placeholder="搜索账号名..."
        clearable
        class="gf-search-input"
        style="width: 180px; margin-left: auto"
      />
    </div>

    <!-- 数据表 -->
    <div v-if="displayRows.length === 0 && !isScanning" class="gf-empty">
      暂无统计数据，点击「🔍 扫描统计」获取各账号金鱼达标情况
    </div>
    <template v-else>
      <!-- 移动端：卡片式列表，全指标平铺展示 -->
      <div v-if="isMobile" class="gf-card-list">
        <div v-for="row in displayRows" :key="row.id" class="gf-card">
          <div class="gf-card-head">
            <span class="gf-card-name">{{ row.name }}</span>
            <span
              v-if="row.isNoData || !row.status"
              class="gf-card-badge gf-card-badge-nodata"
            >无数据</span>
            <span
              v-else
              :class="['gf-card-badge', row.status.allMet ? 'gf-card-badge-met' : 'gf-card-badge-unmet']"
            >{{ row.status.allMet ? '已达标' : '未达标' }}</span>
          </div>
          <template v-if="row.status && !row.isNoData">
            <div class="gf-card-grid">
              <div class="gf-card-item">
                <span class="gf-card-label">金砖</span>
                <span class="gf-card-value" :style="cellStyle(row.status.goldMet)">
                  {{ formatWan(row.status.gold) }}/{{ formatWan(row.status.goldTarget) }}
                </span>
              </div>
              <div class="gf-card-item">
                <span class="gf-card-label">招募令</span>
                <span class="gf-card-value" :style="cellStyle(row.status.recruitMet)">
                  {{ row.status.recruitTickets }}/{{ row.status.recruitTarget }}
                </span>
              </div>
              <div class="gf-card-item">
                <span class="gf-card-label">宝箱积分</span>
                <span class="gf-card-value" :style="cellStyle(row.status.boxesMet)">
                  {{ row.status.boxScore }}/{{ row.status.boxesTarget }}
                  <span class="gf-card-sub">青{{ row.status.bronzeCount }}·金{{ row.status.goldChestCount }}·铂{{ row.status.platinumCount }}</span>
                </span>
              </div>
              <div class="gf-card-item">
                <span class="gf-card-label">金鱼竿</span>
                <span class="gf-card-value" :style="cellStyle(row.status.rodsMet)">
                  {{ row.status.goldRods }}/{{ row.status.rodsTarget }}{{ row.status.rodsTarget < 750 ? '↓' : '' }}
                  <span v-if="row.status.rodsTarget < 750" class="gf-card-sub">(减免)</span>
                </span>
              </div>
            </div>
            <div class="gf-card-shortage">
              <span class="gf-card-label">缺项</span>
              <span class="gf-card-shortage-val">
                {{ row.shortage.length ? row.shortage.join('、') : '—' }}
              </span>
            </div>
          </template>
          <div v-else class="gf-card-nodata">暂无该账号数据</div>
        </div>
        <div v-if="displayRows.length === 0" class="gf-empty">无匹配记录</div>
      </div>

      <!-- 宽屏：表格 -->
      <n-data-table
        v-else
        :columns="columns"
        :data="displayRows"
        :bordered="true"
        :single-line="false"
        size="small"
        :max-height="420"
        :scroll-x="1040"
      />
    </template>
  </div>
</template>

<script setup>
import { computed, h, ref, watch } from 'vue';
import { useMessage } from 'naive-ui';
import { useMediaQuery } from '@vueuse/core';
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
// 窄屏（手机端）时切换为卡片式列表，避免表格横向滑动导致「显示不全」
const isMobile = useMediaQuery('(max-width: 768px)');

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
// 记录本次扫描中由本卡片新建的连接，扫描结束后统一断开，避免一直占用连接槽
const scanCreatedIds = new Set();
const ensureConnection = async (token) => {
  // 原本就已连接的账号（如 Dashboard 正在使用）不记录，扫描结束也不会被断开
  if (isConnected(token.id)) return true;
  // 先登记：即使连接超时，扫描结束后也会断开，避免残留连接一直占用连接槽
  scanCreatedIds.add(token.id);
  await tokenStore.createWebSocketConnection(token.id, token.token, token.wsUrl);
  return waitForConnected(token.id, 10000);
};
// 连接中 / 已连接 / 断开中，都视为连接尚未释放
const isConnectionBusy = (tokenId) =>
  ['connected', 'connecting', 'disconnecting'].includes(tokenStore.getWebSocketStatus(tokenId));
// 断开本次扫描新建的连接，并等待断开完成（避免随后的 selectToken 读到 disconnecting 而跳过重连）
const disconnectScanConnections = async () => {
  const ids = [...scanCreatedIds];
  scanCreatedIds.clear();
  if (!ids.length) return;
  for (const id of ids) {
    try { tokenStore.closeWebSocketConnection(id); } catch (e) { /* 忽略断开失败 */ }
  }
  const start = Date.now();
  while (Date.now() - start < 3000 && ids.some((id) => isConnectionBusy(id))) {
    await delay(100);
  }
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
const unmetRows = computed(() => allRows.value.filter((r) => r.status && !r.status.allMet && !r.isNoData));
const noDataRows = computed(() => allRows.value.filter((r) => r.isNoData));
// 分段筛选控件选项（数量徽标与筛选结果保持一致）
const filterOptions = computed(() => [
  { value: 'all', label: '全部', count: allRows.value.length },
  { value: 'met', label: '已达标', count: metRows.value.length },
  { value: 'unmet', label: '未达标', count: unmetRows.value.length },
]);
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
    title: '宝箱积分', key: 'boxScore', width: 150,
    render: (row) => {
      if (!row.status) return renderCell('-', false);
      const detail = `青${row.status.bronzeCount}·金${row.status.goldChestCount}·铂${row.status.platinumCount}`;
      return renderCell(`${row.status.boxScore}/${row.status.boxesTarget}`, row.status.boxesMet, detail);
    },
  },
  {
    title: '金鱼竿', key: 'goldRods', width: 140,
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
  try {
    const workers = Array.from({ length: Math.min(SCAN_CONCURRENCY, tokens.length) }, () => worker());
    await Promise.all(workers);

    statsList.value = results.filter(Boolean);
    saveLS(LS_KEY, statsList.value);
    const metCount = statsList.value.filter((s) => s.status?.allMet).length;
    const noDataCount = statsList.value.filter((s) => !s.status).length;
    message.success(`扫描完成：${metCount}/${tokens.length} 达标${noDataCount ? `，${noDataCount} 无数据` : ''}`);
  } finally {
    // ✅ 扫描结束后断开本次扫描新建的连接（原本已连接的账号保持不动），释放连接槽
    await disconnectScanConnections();
    if (savedTokenId) tokenStore.selectToken(savedTokenId);
    isScanning.value = false;
  }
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
  gap: 10px;
  margin-bottom: 10px;
}

/* ---- 分段筛选控件（自定义实现，避免依赖 naive-ui tabs 主题被全局样式覆盖） ---- */
.gf-seg {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 8px;
  background: rgba(128, 128, 128, 0.12);
  border: 1px solid var(--border-light);
  flex: 0 0 auto;
}
.gf-seg-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 4px 12px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 18px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.2s ease, color 0.2s ease, box-shadow 0.2s ease;

  &:hover {
    color: var(--text-primary);
  }

  .gf-seg-count {
    min-width: 18px;
    padding: 0 5px;
    border-radius: 9px;
    background: rgba(128, 128, 128, 0.18);
    font-size: 11px;
    line-height: 16px;
    text-align: center;
  }

  /* 选中态：浮起的白底 + 主色文字 */
  &.is-active {
    background: var(--card-bg, #fff);
    color: var(--primary-color);
    font-weight: 600;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.12);

    .gf-seg-count {
      background: rgba(102, 126, 234, 0.15);
    }
  }
  &.is-met.is-active {
    color: #059669;

    .gf-seg-count {
      background: rgba(5, 150, 105, 0.15);
    }
  }
  &.is-unmet.is-active {
    color: #dc2626;

    .gf-seg-count {
      background: rgba(220, 38, 38, 0.15);
    }
  }
}
.gf-empty {
  text-align: center;
  padding: 24px 0;
  color: #999;
  font-size: 13px;
}

/* ---- 移动端卡片列表 ---- */
.gf-card-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.gf-card {
  background: rgba(0, 0, 0, 0.03);
  border: 1px solid var(--border-light);
  border-radius: 8px;
  padding: 10px 12px;
}
.gf-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
  .gf-card-name {
    font-weight: 600;
    color: var(--text-primary);
    font-size: 13px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .gf-card-badge {
    flex-shrink: 0;
    padding: 1px 8px;
    border-radius: 10px;
    font-weight: 600;
    font-size: 11px;
    &-met { background: #e6f7ee; color: #059669; }
    &-unmet { background: #fde8e8; color: #dc2626; }
    &-nodata { background: rgba(0, 0, 0, 0.06); color: #999; }
  }
}
.gf-card-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 8px 12px;
}
.gf-card-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.gf-card-label {
  font-size: 11px;
  color: var(--text-secondary);
}
.gf-card-value {
  font-size: 13px;
  font-weight: 600;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px;
}
.gf-card-sub {
  font-size: 11px;
  font-weight: 400;
  color: var(--text-secondary);
}
.gf-card-shortage {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed var(--border-light);
  .gf-card-shortage-val {
    font-size: 12px;
    color: #fa8c16;
    font-weight: 600;
  }
}
.gf-card-nodata {
  font-size: 12px;
  color: #999;
  padding: 4px 0;
}

/* ---- Mobile responsive ---- */
@media (max-width: 768px) {
  .goldfish-stats-card { padding: 10px 12px; }

  /* 头部：换行排列，按钮占满整行 */
  .gf-header {
    flex-wrap: wrap;
    gap: 8px;
  }
  .gf-header-left {
    flex-wrap: wrap;
    width: 100%;
  }
  .gf-header-right {
    width: 100%;
    .n-button { flex: 1; }
  }

  /* 汇总：改为两列网格，更易读 */
  .gf-summary {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 6px;
  }

  /* 规则提示：允许折行 */
  .gf-rule-tip {
    line-height: 1.5;
    word-break: break-all;
  }

  /* 筛选栏：纵向堆叠，分段控件与搜索框各占一行 */
  .gf-toolbar {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }
  /* 窄屏：分段控件等宽平分整行，点击区域更大 */
  .gf-seg {
    display: flex;
    width: 100%;
  }
  .gf-seg-btn {
    flex: 1;
    padding: 6px 4px;
  }
  .gf-search-input {
    width: 100% !important;
    margin-left: 0 !important;
  }
}

@media (max-width: 400px) {
  .gf-summary { grid-template-columns: 1fr; }
}
</style>

