<template>
  <div class="proxy-pool-panel" :class="{ 'is-plain': plain }">
    <!-- 头部 -->
    <div class="pp-header">
      <div class="pp-title">🌐 IP 代理</div>
      <div class="pp-switch">
        <span style="font-size: 13px; color: #666">启用</span>
        <n-switch v-model:value="proxyEnabled" size="small" @update:value="onToggle" />
      </div>
    </div>

    <!-- 单 IP 安全连接数 -->
    <div class="pp-row">
      <span class="pp-label">单IP安全连接数</span>
      <n-input-number
        v-model:value="proxyMaxConnPerIp"
        size="small"
        :min="1"
        :max="50"
        class="pp-num"
      />
    </div>
    <div class="pp-hint">每个IP连接数达到此值后尝试其他IP</div>

    <!-- 最大延迟过滤 -->
    <div class="pp-row">
      <span class="pp-label" title="仅使用到游戏服延迟 ≤ 该值的代理；0 = 不限制。可剔除明显慢于直连的出口 IP，让整体速度更接近直连">最大延迟(ms)</span>
      <n-input-number
        v-model:value="proxyMaxLatencyMs"
        size="small"
        :min="0"
        :max="2000"
        :step="50"
        class="pp-num"
      />
    </div>
    <div class="pp-hint">0 = 不限；设如 300 则只用 ≤300ms 的快代理</div>

    <!-- 直连优先（400340 自动切换代理） -->
    <div class="pp-row">
      <span
        class="pp-label"
        title="开启后：账号默认直连（与代理链路共用）；检测到 400340 服务器限流的账号在重试时自动切换为经代理执行，代理账号再次 400340 会自动更换出口 IP"
        >直连优先</span
      >
      <n-switch v-model:value="proxyDirectFirst" size="small" :disabled="!proxyEnabled" />
    </div>
    <div class="pp-hint">
      默认直连、仅 400340 的账号换 IP 重试；关闭则所有账号全部经代理
    </div>

    <!-- 操作按钮 -->
    <div class="pp-btns">
      <n-button size="small" type="info" secondary :disabled="testing" @click="testAll">
        ▶ 全测试
      </n-button>
      <n-button size="small" type="warning" secondary :disabled="testing" @click="removeDead">
        🧹 删除无效
      </n-button>
      <!-- 清空列表不可恢复，二次确认防误点 -->
      <n-popconfirm
        trigger="click"
        positive-text="确认清空"
        negative-text="再想想"
        :disabled="proxyList.length === 0"
        @positive-click="clearAll"
      >
        <template #trigger>
          <n-button size="small" type="error" secondary :disabled="proxyList.length === 0">
            🗑 清空列表
          </n-button>
        </template>
        <div class="pp-confirm">
          确定清空全部 {{ proxyList.length }} 个代理？
          <div class="pp-confirm__tip">清空后需要重新导入 IP，且账号会回落到直连。</div>
        </div>
      </n-popconfirm>
    </div>

    <!-- 定时巡检 -->
    <div class="pp-row">
      <span class="pp-label" title="后台按间隔自动重测全部 IP，并自动移除连续失效的 IP">自动巡检</span>
      <n-switch v-model:value="proxyHealthEnabled" size="small" />
      <n-input-number
        v-model:value="proxyHealthIntervalMin"
        size="small"
        :min="1"
        :max="120"
        :disabled="!proxyHealthEnabled"
        class="pp-num"
      />
      <span class="pp-hint">分钟</span>
    </div>
    <div class="pp-row">
      <span class="pp-label" title="巡检失败达到设定次数后自动从池中删除；关闭则只标记失效不删除">无效IP自动删除</span>
      <n-switch v-model:value="proxyHealthAutoRemove" size="small" />
      <n-input-number
        v-model:value="proxyHealthRemoveAfter"
        size="small"
        :min="1"
        :max="10"
        :disabled="!proxyHealthAutoRemove"
        class="pp-num pp-num-sm"
      />
      <span class="pp-hint">次连续失败</span>
    </div>
    <div class="pp-btns">
      <n-button size="small" secondary :loading="healthStatus.running" @click="healthCheckNow">
        ⟳ 立即巡检
      </n-button>
    </div>
    <div class="pp-hint" v-if="healthStatus.lastAt">
      上次巡检：{{ fmtTime(healthStatus.lastAt) }} · 测试 {{ healthStatus.checked }} 个，存活
      {{ healthStatus.alive }} 个，自动移除 {{ healthStatus.removed }} 个
    </div>
    <div class="pp-hint" v-else-if="healthStatus.error">巡检未执行：{{ healthStatus.error }}</div>
    <div class="pp-hint" v-else>尚未巡检（隧道就绪后按间隔自动开始）</div>

    <!-- 导入 -->
    <n-input
      v-model:value="importText"
      class="pp-textarea"
      type="textarea"
      size="small"
      :rows="textRows"
      placeholder="每行一个代理，导入时自动验证，仅保留可用代理&#10;1.2.3.4:8080&#10;user:pass@1.2.3.4:8080&#10;http://user:pass@1.2.3.4:8080&#10;socks5://1.2.3.4:1080"
    />
    <div class="pp-btns" style="margin-top: 8px">
      <n-button
        size="small"
        type="primary"
        :loading="testing"
        :disabled="!importText.trim() || !tunnelOk"
        @click="verifyAndImport"
      >
        ✓ 验证并导入
      </n-button>
    </div>
    <div class="pp-hint" v-if="lastTestSummary">
      测试完成：{{ lastTestSummary.total }} 个，存活 {{ lastTestSummary.alive }}，耗时
      {{ lastTestSummary.cost }}s
    </div>
    <div class="pp-hint pp-warn" v-if="!tunnelOk">
      ⚠ 本地隧道服务未运行 (127.0.0.1:1810){{
        isNativeApp
          ? " — APK 已内置该服务，开启开关时会自动拉起；若持续失败请重启应用"
          : " — 请双击运行 xyzw-proxy-tunnel.exe（桌面端内置服务已停用，运行时保持窗口开启）"
      }}
    </div>

    <!-- 订阅自动更新 -->
    <div class="pp-list-header">
      <span
        >订阅源：<b>{{ proxySubscriptions.length }}</b> 个{{
          subscribedCount ? ` · 已导入 ${subscribedCount} 个 IP` : ""
        }}</span
      >
      <div style="display: flex; gap: 4px">
        <n-button size="tiny" quaternary :loading="subSyncing" @click="syncAllSubs">
          ↻ 更新
        </n-button>
        <n-button size="tiny" quaternary @click="showSubs = true"> ☰ 订阅 </n-button>
      </div>
    </div>
    <div class="pp-hint" v-if="lastSubSyncAt">最近订阅更新：{{ fmtTime(lastSubSyncAt) }}</div>

    <!-- 代理清单 -->
    <div class="pp-list-header">
      <span>代理清单：<b>{{ summary.total }}</b> 个 / 存活 <b>{{ summary.alive }}</b> 个</span>
      <n-button size="tiny" quaternary @click="showManage = true"> ☰ 管理 </n-button>
    </div>

    <!-- 统计 -->
    <div class="pp-stats">
      <span>WS 连接：<b>{{ wsConnCount }}</b></span>
      <span>直连：<b>{{ proxyStats.direct }}</b></span>
      <span>代理：<b>{{ proxyStats.proxied }}</b></span>
      <span>IP：<b>{{ ipCount }}</b></span>
    </div>

    <!-- 订阅管理弹窗 -->
    <n-modal
      v-model:show="showSubs"
      preset="card"
      title="订阅自动更新"
      class="pp-modal"
      :style="{ width: modalWidth }"
    >
      <n-input
        v-model:value="subText"
        class="pp-textarea"
        type="textarea"
        size="small"
        :rows="isNarrow ? 2 : 3"
        placeholder="每行一个订阅地址（支持明文 / base64 订阅）&#10;https://example.com/api/v1/client/subscribe?token=xxxx"
      />
      <div class="pp-btns" style="margin-top: 8px">
        <n-button size="small" type="primary" :disabled="!subText.trim()" @click="addSubs">
          + 添加订阅
        </n-button>
        <n-button size="small" secondary :loading="subSyncing" @click="syncAllSubs">
          ↻ 立即更新全部
        </n-button>
      </div>

      <div class="pp-row" style="margin-top: 12px">
        <span class="pp-label">自动更新</span>
        <n-switch v-model:value="proxySubAutoEnabled" size="small" />
        <n-input-number
          v-model:value="proxySubIntervalMin"
          size="small"
          :min="5"
          :max="1440"
          :step="5"
          class="pp-num pp-num-md"
        />
        <span style="font-size: 12px; color: #999">分钟</span>
      </div>

      <n-data-table
        :columns="subCols"
        :data="proxySubscriptions"
        :row-key="(r) => r.id"
        size="small"
        :max-height="isNarrow ? 220 : 260"
        :scroll-x="subScrollX"
        style="margin-top: 12px"
      />

      <template #footer>
        <div class="pp-hint">
          订阅更新：抓取订阅全部 IP → 逐个连通性测试 → 只保留有效 IP，并替换该订阅上次导入的 IP；
          手动导入的 IP 不受影响。ss / vmess / vless / trojan / hysteria2 / tuic 等协议已支持
          （由内置 sing-box 内核转成本地 SOCKS5 使用；放一个 sing-box 到程序目录或设置
          SING_BOX_BIN 即可）。ssr / wireguard 等个别协议仍不支持。
        </div>
      </template>
    </n-modal>

    <!-- 管理弹窗 -->
    <n-modal
      v-model:show="showManage"
      preset="card"
      title="代理清单管理"
      class="pp-modal"
      :style="{ width: modalWidth }"
    >
      <n-data-table
        :columns="manageCols"
        :data="proxyList"
        :max-height="isNarrow ? 260 : 380"
        size="small"
        :row-key="(r) => r.url"
        :scroll-x="manageScrollX"
      />
      <template #footer>
        <div class="pp-modal-footer">
          <span style="font-size: 12px; color: #999"
            >启用代理后，批量任务/定时任务建连时将按「单IP安全连接数」自动轮换代理</span
          >
          <n-button size="small" @click="showManage = false">关闭</n-button>
        </div>
      </template>
    </n-modal>
  </div>
</template>

<script setup>
import { ref, computed, h, onMounted, onUnmounted } from "vue";
import { NButton, NSwitch, NTag, useMessage } from "naive-ui";
import { storeToRefs } from "pinia";
import { useTokenStore } from "@stores/tokenStore";
import {
  proxyList,
  proxyEnabled,
  proxyDirectFirst,
  proxyMaxConnPerIp,
  proxyMaxLatencyMs,
  proxyStats,
  parseProxyText,
  verifyProxiesViaTunnel,
  isTunnelAlive,
  resetAssignments,
  aliveProxies,
  proxySubscriptions,
  proxySubAutoEnabled,
  proxySubIntervalMin,
  syncSubscription,
  addSubscription,
  removeSubscription,
  startSubscriptionAutoUpdate,
  proxyHealthEnabled,
  proxyHealthIntervalMin,
  proxyHealthAutoRemove,
  proxyHealthRemoveAfter,
  proxyHealthStatus,
  runHealthCheck,
  startProxyHealthCheck,
} from "@utils/proxyPool.js";

const message = useMessage();
const tokenStore = useTokenStore();
const { wsConnections } = storeToRefs(tokenStore);

defineProps({
  /** 内嵌于弹窗时：去掉自身卡片外框/阴影，由弹窗容器提供背景 */
  plain: { type: Boolean, default: false },
});

const importText = ref("");
const testing = ref(false);
const showManage = ref(false);
const tunnelOk = ref(false);
const lastTestSummary = ref(null);
const showSubs = ref(false);
const subText = ref("");
const subSyncing = ref(false);

/** 后台巡检状态（模块级 ref，直接暴露给模板） */
const healthStatus = proxyHealthStatus;

// ────────────────────────── 手机端自适应 ──────────────────────────
// 低端 Android WebView（Chrome 70）不支持 Container Query，这里用 resize + orientationchange
// 维护一个视口宽度 ref，供模板/列定义做断点切换
const viewportWidth = ref(
  typeof window !== "undefined"
    ? window.innerWidth || document.documentElement.clientWidth || 1024
    : 1024
);
/** 手机竖屏：单列布局 + 表格精简列 */
const isNarrow = computed(() => viewportWidth.value <= 480);
/** 平板 / 大屏手机：只收紧间距，不改结构 */
const isCompact = computed(() => viewportWidth.value <= 768);

function syncViewport() {
  viewportWidth.value = window.innerWidth || document.documentElement.clientWidth || viewportWidth.value;
}

/** 弹窗宽度：窄屏铺满留 16px 边距 */
const modalWidth = computed(() =>
  isNarrow.value ? "calc(100vw - 16px)" : isCompact.value ? "min(720px, 92vw)" : "min(720px, 92vw)"
);
/** 导入框行数：窄屏少占几行，避免一屏看不到按钮 */
const textRows = computed(() => (isNarrow.value ? 3 : 5));

const summary = computed(() => ({
  total: proxyList.value.length,
  alive: aliveProxies().length,
}));

const ipCount = computed(() => new Set(aliveProxies().map((p) => p.url.split("@").pop())).size);
const wsConnCount = computed(
  () => Object.values(wsConnections.value || {}).filter((c) => c && c.status === "connected").length
);

const subscribedCount = computed(
  () => proxyList.value.filter((p) => p.source && p.source !== "manual").length
);
const lastSubSyncAt = computed(() =>
  proxySubscriptions.value.reduce((max, s) => Math.max(max, s.lastSyncAt || 0), 0)
);

function fmtTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 订阅上次结果纯文本（宽屏表格用富文本渲染，窄屏折叠成副标题时用这个） */
function subStatusText(row) {
  if (row.lastError) return row.lastError;
  if (!row.lastSyncAt) return "未更新";
  const extra = row.lastUnsupported ? `，跳过 ${row.lastUnsupported} 个不支持协议` : "";
  return `有效 ${row.lastCount}/${row.lastTotal} · ${fmtTime(row.lastSyncAt)}${extra}`;
}

const subColumns = [
  { title: "订阅地址", key: "url", ellipsis: { tooltip: true } },
  {
    title: "上次结果",
    key: "status",
    width: 180,
    render: (row) => {
      if (row.lastError) {
        return h(NTag, { size: "small", type: "error", bordered: false }, { default: () => row.lastError });
      }
      if (!row.lastSyncAt) {
        return h("span", { style: "font-size:12px;color:#999" }, "未更新");
      }
      return h("span", { style: "font-size:12px" }, subStatusText(row));
    },
  },
  {
    title: "启用",
    key: "enabled",
    width: 70,
    render: (row) =>
      h(NSwitch, {
        size: "small",
        value: row.enabled !== false,
        onUpdateValue: (v) => {
          row.enabled = v;
        },
      }),
  },
  {
    title: "操作",
    key: "actions",
    width: 110,
    render: (row) =>
      h("div", { style: "display:flex;gap:4px" }, [
        h(NButton, { size: "tiny", secondary: true, onClick: () => syncOne(row) }, { default: () => "更新" }),
        h(
          NButton,
          { size: "tiny", type: "error", quaternary: true, onClick: () => removeSub(row) },
          { default: () => "删除" }
        ),
      ]),
  },
];

const columns = [
  {
    title: "代理",
    key: "url",
    ellipsis: { tooltip: true },
    // 点击表头按代理地址排序
    sorter: (a, b) => String(a.url || "").localeCompare(String(b.url || "")),
  },
  {
    title: "类型",
    key: "type",
    width: 80,
    sorter: (a, b) => String(a.type || "").localeCompare(String(b.type || "")),
    render: (row) => h(NTag, { size: "small", bordered: false }, { default: () => row.type }),
  },
  {
    title: "状态",
    key: "alive",
    width: 76,
    // 升序：存活在前（alive=true 比较结果更小）
    sorter: (a, b) => Number(b.alive) - Number(a.alive),
    render: (row) =>
      h(
        NTag,
        { size: "small", type: row.alive ? "success" : "error", bordered: false },
        { default: () => (row.alive ? "存活" : "失效") }
      ),
  },
  {
    title: "延迟",
    key: "latency",
    width: 90,
    // 升序：延迟小的在前；无延迟(0/未测)排最后
    sorter: (a, b) => (a.latency || 999999) - (b.latency || 999999),
    // 默认按延迟升序，和「分配优先最低延迟」保持一致，便于直接看到最快的出口
    defaultSortOrder: "ascend",
    render: (row) => (row.latency ? `${row.latency}ms` : "-"),
  },
  {
    title: "上次测试",
    key: "lastTestAt",
    width: 120,
    sorter: (a, b) => (a.lastTestAt || 0) - (b.lastTestAt || 0),
    render: (row) => (row.lastTestAt ? fmtTime(row.lastTestAt) : "-"),
  },
  {
    title: "操作",
    key: "actions",
    width: 70,
    render: (row) =>
      h(
        NButton,
        {
          size: "tiny",
          type: "error",
          quaternary: true,
          onClick: () => removeOne(row.url),
        },
        { default: () => "删除" }
      ),
  },
];

/** 窄屏隐藏「延迟 / 上次测试」两列，保证代理地址和操作列可见 */
const manageCols = computed(() =>
  isNarrow.value ? columns.filter((c) => !["latency", "lastTestAt"].includes(c.key)) : columns
);
/** 窄屏：把「上次结果」折叠成订阅地址副标题，只留 地址 / 启用 / 操作 */
const subCols = computed(() => {
  if (!isNarrow.value) return subColumns;
  return [
    {
      title: "订阅地址",
      key: "url",
      ellipsis: { tooltip: true },
      render: (row) =>
        h("div", { style: "display:flex;flex-direction:column;gap:2px;padding:2px 0" }, [
          h("span", { style: "font-size:12px;word-break:break-all" }, row.url),
          h("span", { style: "font-size:11px;color:#999" }, subStatusText(row)),
        ]),
    },
    ...subColumns.filter((c) => c.key !== "url" && c.key !== "status"),
  ];
});

const manageScrollX = computed(() => (isNarrow.value ? 320 : undefined));
const subScrollX = computed(() => (isNarrow.value ? 260 : undefined));

// ────────────────────────── 行为 ──────────────────────────

/** APK(原生) 环境：隧道服务已内置于安装包，由原生插件自动拉起 */
const isNativeApp = (() => {
  try {
    return !!(
      window.Capacitor &&
      window.Capacitor.isNativePlatform &&
      window.Capacitor.isNativePlatform()
    );
  } catch {
    return false;
  }
})();

let _healthTimer = 0;
onMounted(async () => {
  syncViewport();
  window.addEventListener("resize", syncViewport);
  window.addEventListener("orientationchange", syncViewport);
  tunnelOk.value = await isTunnelAlive(true);
  _healthTimer = setInterval(async () => {
    tunnelOk.value = await isTunnelAlive();
  }, 15000);
  // 订阅自动更新调度（内部按 interval 判定，重复调用无害）
  startSubscriptionAutoUpdate();
  // 代理池巡检调度（全局已在 main.js 启动，这里重复调用无害）
  startProxyHealthCheck();
});
onUnmounted(() => {
  clearInterval(_healthTimer);
  window.removeEventListener("resize", syncViewport);
  window.removeEventListener("orientationchange", syncViewport);
});

function onToggle(on) {
  if (on) {
    resetAssignments();
    if (!tunnelOk.value) {
      message.warning("本地隧道服务未运行，代理不会生效");
    }
  }
  resetAssignments();
}

/** 合并验证结果到代理列表（不覆盖手动状态，直接以最新测试为准） */
function applyVerifyResults(results, { mergeIntoList }) {
  const byUrl = new Map();
  for (const r of results) byUrl.set(r.proxy, r);
  let alive = 0;
  for (const p of proxyList.value) {
    const r = byUrl.get(p.url);
    if (r) {
      p.alive = !!r.ok;
      p.latency = r.ok ? r.latency : 0;
      p.error = r.error || null;
      p.lastTestAt = Date.now();
    }
    if (p.alive) alive++;
  }
  if (mergeIntoList) {
    for (const r of results) {
      if (!byUrl.has(r.proxy)) continue;
      if (!proxyList.value.some((p) => p.url === r.proxy)) {
        const parsed = parseProxyText(r.proxy).valid[0];
        if (parsed) {
          proxyList.value.push({
            url: parsed.url,
            type: parsed.type,
            alive: !!r.ok,
            latency: r.ok ? r.latency : 0,
            lastTestAt: Date.now(),
            error: r.error || null,
          });
          if (r.ok) alive++;
        }
      }
    }
  }
  return alive;
}

async function runVerify(urls, { mergeIntoList }) {
  const started = Date.now();
  testing.value = true;
  try {
    const results = await verifyProxiesViaTunnel(urls);
    const alive = applyVerifyResults(results, { mergeIntoList });
    lastTestSummary.value = {
      total: results.length,
      alive,
      cost: ((Date.now() - started) / 1000).toFixed(1),
    };
    resetAssignments(); // 分配状态失效，下次建连重新按存活列表分配
    return alive;
  } catch (e) {
    message.error("验证失败: " + e.message);
    return 0;
  } finally {
    testing.value = false;
  }
}

async function verifyAndImport() {
  if (!tunnelOk.value) {
    message.warning("隧道服务未就绪，无法验证");
    return;
  }
  const { valid, invalid } = parseProxyText(importText.value);
  if (valid.length === 0) {
    message.warning("未解析到有效代理行");
    return;
  }
  // 导入时只保留验证通过的（与提示一致）
  const alive = await runVerify(valid.map((p) => p.url), { mergeIntoList: true });
  const kept = alive;
  message.success(
    `导入完成：解析 ${valid.length} 个${invalid ? `（${invalid} 行无效）` : ""}，保留可用 ${kept} 个`
  );
  importText.value = "";
}

async function testAll() {
  if (proxyList.value.length === 0) {
    message.info("列表为空");
    return;
  }
  await runVerify(
    proxyList.value.map((p) => p.url),
    { mergeIntoList: false }
  );
}

async function healthCheckNow() {
  if (proxyList.value.length === 0) {
    message.info("列表为空");
    return;
  }
  const r = await runHealthCheck(true);
  if (!r) {
    message.error(proxyHealthStatus.value.error || "巡检未执行，请确认隧道服务已启动");
    return;
  }
  message.success(
    `巡检完成：测试 ${r.checked} 个，存活 ${r.alive} 个${r.removed ? `，自动移除 ${r.removed} 个失效 IP` : ""}`
  );
}

function removeDead() {
  const before = proxyList.value.length;
  proxyList.value = proxyList.value.filter((p) => p.alive);
  resetAssignments();
  message.success(`已删除 ${before - proxyList.value.length} 个无效代理`);
}

function clearAll() {
  proxyList.value = [];
  resetAssignments();
  lastTestSummary.value = null;
  message.success("已清空代理列表");
}

function removeOne(url) {
  proxyList.value = proxyList.value.filter((p) => p.url !== url);
  resetAssignments();
}

// ────────────────────────── 订阅 ──────────────────────────

function shortUrl(u) {
  try {
    const url = new URL(u);
    return `${url.hostname}${url.pathname.length > 12 ? url.pathname.slice(0, 12) + "…" : url.pathname}`;
  } catch {
    return String(u || "").slice(0, 40);
  }
}

function addSubs() {
  const lines = subText.value
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!lines.length) return;
  let added = 0;
  let bad = 0;
  for (const line of lines) {
    if (!/^https?:\/\//i.test(line)) {
      bad++;
      continue;
    }
    if (addSubscription(line)) added++;
  }
  subText.value = "";
  if (bad) message.warning(`${bad} 个地址无效（需以 http(s):// 开头）`);
  if (!added) return;
  message.success(`已添加 ${added} 个订阅源，开始拉取并验证…`);
  syncAllSubs();
}

async function syncAllSubs() {
  const subs = proxySubscriptions.value.filter((s) => s.enabled !== false);
  if (!subs.length) {
    message.info(proxySubscriptions.value.length ? "没有启用的订阅源" : "还没有订阅源");
    return;
  }
  subSyncing.value = true;
  let kept = 0;
  let failed = 0;
  try {
    for (const sub of subs) {
      try {
        const r = await syncSubscription(sub);
        kept += r.kept;
      } catch (e) {
        failed++;
      }
    }
    if (failed === subs.length) {
      const firstErr = subs.find((s) => s.lastError)?.lastError || "未知错误";
      message.error(`订阅更新失败：${firstErr}`);
    } else {
      message.success(
        `订阅更新完成：保留有效 IP ${kept} 个${failed ? `，${failed} 个源失败` : ""}`
      );
    }
  } finally {
    subSyncing.value = false;
  }
}

async function syncOne(sub) {
  subSyncing.value = true;
  try {
    const r = await syncSubscription(sub);
    const skip = r.unsupported ? `，跳过 ${r.unsupported} 个不支持协议` : "";
    message.success(`${shortUrl(sub.url)}：保留有效 IP ${r.kept}/${r.total}${skip}`);
  } catch (e) {
    message.error(`${shortUrl(sub.url)} 更新失败：${e.message}`);
  } finally {
    subSyncing.value = false;
  }
}

function removeSub(sub) {
  removeSubscription(sub.id);
  message.success("已删除订阅源及其导入的 IP");
}
</script>

<style scoped>
.proxy-pool-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
  background: #ffffff;
  border-radius: 10px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
  border: 1px solid #e8e8e8;
}

.pp-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.pp-title {
  font-size: 15px;
  font-weight: 600;
  color: #333;
}

.pp-switch {
  display: flex;
  align-items: center;
  gap: 8px;
}

.pp-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.pp-label {
  font-size: 13px;
  color: #333;
}

.pp-hint {
  font-size: 12px;
  color: #999;
  line-height: 1.5;
}

.pp-warn {
  color: #d97706;
}

.pp-btns {
  display: flex;
  gap: 8px;
}

/* 清空列表二次确认气泡 */
.pp-confirm {
  max-width: 240px;
  font-size: 12px;
  line-height: 1.6;
}

.pp-confirm__tip {
  margin-top: 4px;
  font-size: 11px;
  color: #94a3b8;
}

.pp-list-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  color: #333;
}

.pp-stats {
  display: flex;
  gap: 16px;
  font-size: 12px;
  color: #666;
  border-top: 1px dashed #e8e8e8;
  padding-top: 8px;
}

.pp-stats b {
  color: #1890ff;
}

.proxy-pool-panel.is-plain {
  background: transparent;
  border: none;
  box-shadow: none;
  padding: 0;
}

/* 输入框宽度从内联样式改为类，便于断点调整 */
.pp-num {
  width: 90px;
}

.pp-num-sm {
  width: 70px;
}

.pp-num-md {
  width: 110px;
}

.pp-modal-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

/* ─────────────────── 手机端（≤768px）：收紧间距、允许换行 ─────────────────── */
@media (max-width: 768px) {
  .proxy-pool-panel {
    padding: 12px;
    gap: 12px;
  }

  /* 「自动巡检」「无效IP自动删除」这类长标题 + 开关 + 输入框在一行会挤出容器，允许换行 */
  .pp-row {
    flex-wrap: wrap;
    gap: 8px;
    row-gap: 6px;
  }

  .pp-label {
    flex: 1 1 auto;
    min-width: 0;
  }

  .pp-btns {
    flex-wrap: wrap;
  }

  /* 放大触控区 */
  .pp-btns :deep(.n-button) {
    flex: 1 1 auto;
    min-height: 32px;
  }

  .pp-stats {
    flex-wrap: wrap;
    gap: 6px 14px;
  }

  .pp-textarea :deep(textarea) {
    font-size: 13px;
  }
}

/* ─────────────────── 手机竖屏（≤480px）：单列布局 ─────────────────── */
@media (max-width: 480px) {
  .proxy-pool-panel {
    padding: 10px;
    gap: 10px;
  }

  .pp-title {
    font-size: 14px;
  }

  /* 标题独占一行，开关与输入框排在下一行 */
  .pp-row .pp-label {
    flex: 1 1 100%;
  }

  .pp-num {
    flex: 0 1 100px;
    width: auto;
  }

  .pp-num-sm {
    flex: 0 1 84px;
    width: auto;
  }

  .pp-num-md {
    flex: 0 1 110px;
    width: auto;
  }

  /* 主操作按钮竖排铺满，便于单手点击 */
  .pp-btns {
    flex-direction: column;
    gap: 8px;
  }

  .pp-btns :deep(.n-button) {
    width: 100%;
    min-height: 36px;
  }

  .pp-stats {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px 10px;
  }

  .pp-list-header {
    font-size: 12px;
    gap: 6px;
  }

  .pp-modal-footer {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }
}
</style>

<!-- 订阅/管理弹窗经 Teleport 挂到 body，scoped 属性不一定落到其根节点，这里用全局样式 -->
<style>
@media (max-width: 480px) {
  /* 弹窗内边距过大时会把表格挤到只剩两三列 */
  .pp-modal .n-card-header,
  .pp-modal .n-card__content,
  .pp-modal .n-card__footer {
    padding-left: 14px !important;
    padding-right: 14px !important;
  }

  .pp-modal .n-card__content {
    max-height: 68vh;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
  }
}
</style>
