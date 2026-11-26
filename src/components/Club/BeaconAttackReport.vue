<!--
  烽火进攻统计组件
  ---------------------------------------------------------------------------
  数据来源与「营地战报」完全相同（同一份 club_getinfo 响应，只是换个榜单视角）：
    · club.members            我方营地 30 个号位成员
    · club.oppoMap.*.defenders 敌方参战营地成员（每个 legion 一个对手营地）
    · club.dayScore            我方俱乐部篝火
    · legion.dayScore          敌方俱乐部篝火
    · legion_getinfo           我方营地名称与徽标
  成员字段（抓包确认）：idx(号位) / roleId / name / headImg / score(周篝火·周累计)
           / failCnt(被攻击·被击败) / challengeCnt(被挑战) / defeated(是否失守) / mirror
  注意：**成员级没有「今日篝火」**——30 名成员 score 之和 = club.weekScore，
       今日维度只存在于俱乐部级（club.dayScore / club.scoreMap），详见 @/utils/campScore。

  榜单列：排名 | 头像 | 昵称(号位) | 积分(个人篝火) | 防守(成功/被挑战) | 对手(对位同号位) | 状态
  「对手」口径：营地按号位分上/中/下三路对位（1-10 上、11-20 中、21-30 下，与营地战报的三路
  分组一致），因此每行的对手 = 对方营地同号位成员；切到「对手营地」视角时同理反向取我方号位。

  说明：需求截图里还有「赔率 / 已购买 / 预计收益」三列，属助威下注类字段，营地战报这份数据里
  并不存在（club_getinfo 无任何下注/赔率字段），故本榜单不展示；若后续拿到对应协议可再补列。
-->
<template>
  <div ref="exportDom" class="beacon-report">
    <!-- 工具栏 -->
    <div class="toolbar">
      <div class="left">
        <span class="title">烽火进攻统计:</span>
        <span v-if="lastUpdateTime" class="update-time">
          更新于 {{ lastUpdateTime }}
        </span>
      </div>
      <div class="right">
        <NButton
          class="export-btn"
          size="small"
          style="margin-right: 8px"
          :disabled="!hasData"
          @click="handleExportImage"
        >
          <template #icon>
            <NIcon><Copy /></NIcon>
          </template>
          导出图片
        </NButton>
        <NButton
          class="refresh-btn"
          size="small"
          :loading="loading"
          :disabled="loading"
          @click="fetchReport"
        >
          <template #icon>
            <NIcon><Refresh /></NIcon>
          </template>
          刷新
        </NButton>
      </div>
    </div>

    <!-- 加载状态 -->
    <div v-if="loading && !hasData" class="loading-state">
      <NSpin size="large">
        <template #description>正在加载烽火进攻统计...</template>
      </NSpin>
    </div>

    <!-- 空状态 -->
    <div v-else-if="!hasData" class="empty-state">
      <NEmpty
        description="暂无烽火进攻统计数据，请检查是否已加入俱乐部或确认当日是否有营地战报"
      >
        <template #extra>
          <NButton size="small" type="primary" @click="fetchReport">
            立即获取
          </NButton>
        </template>
      </NEmpty>
    </div>

    <!-- 榜单 -->
    <div v-else class="report-content">
      <!-- 头部：视角切换 + 总览 -->
      <header class="report-header">
        <div class="header-left">
          <div class="report-eyebrow">BEACON ATTACK</div>
          <h1 class="report-title">
            烽火进攻统计<span class="title-sep">·</span>
            <span class="title-sub">{{ sideLabel }}</span>
          </h1>
          <div class="report-subtitle">
            <span class="badge-map">{{ ownClubName }}</span>
            <span class="subtitle-sep">·</span>
            <span class="badge-zone">
              {{ side === "own" ? "共 " + rows.length + " 人参战" : enemyClubSummary }}
            </span>
          </div>
        </div>

        <div class="header-right">
          <NRadioGroup v-model:value="side" size="small" class="side-switch">
            <NRadioButton value="own">我方营地</NRadioButton>
            <NRadioButton value="enemy" :disabled="!enemyClub">
              对手营地
            </NRadioButton>
          </NRadioGroup>

          <div class="overview-cards">
            <div class="overview-card">
              <em>参战人数</em>
              <strong>{{ rows.length }}</strong>
            </div>
            <div class="overview-card danger">
              <em>{{ side === "own" ? "我方失守" : "已被击败" }}</em>
              <strong>{{ defeatedCount }}</strong>
            </div>
            <div class="overview-card ok">
              <em>{{ side === "own" ? "驻守人数" : "未击败" }}</em>
              <strong>{{ survivedCount }}</strong>
            </div>
            <div class="overview-card">
              <em>{{ side === "own" ? "我方今日篝火" : "对手今日篝火" }}</em>
              <strong>{{ side === "own" ? myClubScore : enemyClubScore }}</strong>
            </div>
          </div>
        </div>
      </header>

      <!-- 列头 -->
      <div class="list-head">
        <span class="col-rank">排名</span>
        <span class="col-avatar"></span>
        <span class="col-name">昵称</span>
        <span class="col-score">积分(周)</span>
        <span class="col-today" :title="todayColumnHint">今日</span>
        <span class="col-defend">防守(成功/被挑战)</span>
        <span class="col-opponent">对手</span>
        <span class="col-status">状态</span>
      </div>

      <!-- 榜单行 -->
      <div class="list-body">
        <div
          v-for="row in rows"
          :key="(row.legionName || 'own') + '#' + row.idx + '#' + row.roleId"
          class="list-row"
          :class="{ defeated: row.defeated }"
        >
          <div class="col-rank">
            <span class="rank-no" :class="`rank-${row.rank <= 3 ? row.rank : 'n'}`">
              {{ row.rank }}
            </span>
          </div>

          <NAvatar
            round
            class="col-avatar"
            :size="28"
            :src="row.headImg || '/icons/xiaoyugan.png'"
            :fallback-src="'/icons/xiaoyugan.png'"
          />

          <div class="col-name">
            <div class="name-main" :title="row.name">{{ row.name }}</div>
            <div class="name-tags">
              <NTag size="tiny" :bordered="false" type="info">
                {{ row.idx }}号位
              </NTag>
              <NTag
                v-if="row.legionName"
                size="tiny"
                :bordered="false"
                type="warning"
                :title="row.legionName"
              >
                {{ row.legionName }}
              </NTag>
            </div>
          </div>

          <div class="col-score">
            <strong>{{ row.score }}</strong>
            <em>周篝火</em>
          </div>

          <div class="col-today" :title="todayCellHint(row)">
            <strong v-if="row.today !== null" :class="todayClass(row.today)">
              {{ row.today > 0 ? "+" + row.today : row.today }}
            </strong>
            <span v-else class="today-none">—</span>
          </div>

          <div class="col-defend">
            <strong>{{ row.defendSuccess }}</strong>
            <span class="defend-sep">/</span>
            <span class="defend-total">{{ row.defendTotal }}</span>
            <em>被挑战</em>
          </div>

          <div class="col-opponent" :class="{ empty: !row.opponent }">
            <template v-if="row.opponent">
              <NAvatar
                round
                :size="20"
                :src="row.opponent.headImg || '/icons/xiaoyugan.png'"
                :fallback-src="'/icons/xiaoyugan.png'"
              />
              <span class="opp-name" :title="row.opponent.name">
                {{ row.opponent.name }}
              </span>
              <span class="opp-idx">{{ row.opponent.idx }}号位</span>
            </template>
            <span v-else class="opp-none">—</span>
          </div>

          <div class="col-status">
            <NTag
              size="tiny"
              :bordered="false"
              :type="statusType(row.defeated)"
            >
              {{ statusText(row.defeated) }}
            </NTag>
          </div>
        </div>
      </div>

      <!-- 底部统计 -->
      <footer class="list-footer">
        <span>共 {{ rows.length }} 人</span>
        <span class="sep">|</span>
        <span>{{ side === "own" ? "我方失守" : "已被击败" }} {{ defeatedCount }} 人</span>
        <span class="sep">|</span>
        <span>{{ side === "own" ? "驻守" : "未击败" }} {{ survivedCount }} 人</span>
        <span class="sep">|</span>
        <span>{{ side === "own" ? "我方今日篝火" : "对手今日篝火" }} {{ side === "own" ? myClubScore : enemyClubScore }}</span>
        <template v-if="todaySummary">
          <span class="sep">|</span>
          <span :class="{ 'today-warn': todayMismatch }">{{ todaySummary }}</span>
        </template>
        <template v-if="side === 'enemy' && activeEnemyLegions.length > 1">
          <span class="sep">|</span>
          <span>{{ activeEnemyLegions.length }} 个对手营地</span>
        </template>
      </footer>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import {
  NAvatar,
  NButton,
  NEmpty,
  NIcon,
  NRadioButton,
  NRadioGroup,
  NSpin,
  NTag,
  useMessage,
} from "naive-ui";
import { Copy, Refresh } from "@vicons/ionicons5";
import { useTokenStore } from "@/stores/tokenStore";
import {
  clubDayScore,
  memberWeekScore,
  todayOppo,
} from "@/utils/campScore";
import { resolveMemberToday } from "@/utils/campDailySnapshot";
// html2canvas 改为按需动态 import（体积大且仅在导出图片时需要）
import { downloadCanvasAsImage } from "@/utils/imageExport";
import { getCurrentTimeByFormat } from "@/utils/DateTimeUtils";

const tokenStore = useTokenStore();
const message = useMessage();

const exportDom = ref(null);
const loading = ref(false);
const lastUpdateTime = ref("");
const reportData = ref(null);
// 成员「今日篝火」推算结果（服务端不下发，按天快照差分算出；见 utils/campDailySnapshot）
const memberToday = ref(null);
const legionInfoData = ref(null);
// 榜单视角：own=我方营地 / enemy=对手营地（两侧数据结构一致，仅取数来源不同）
const side = ref("own");

/** 我方营地成员（club.members，key 为号位编号） */
const ownMembers = computed(() => {
  const raw = reportData.value?.club?.members;
  if (!raw) return [];
  return Object.entries(raw)
    .map(([k, v]) => ({
      idx: Number(k),
      roleId: v.roleId,
      name: v.name,
      headImg: v.headImg,
      score: memberWeekScore(v),
      today: memberToday.value?.map?.[String(v.roleId)] ?? null,
      failCnt: v.failCnt || 0,
      challengeCnt: v.challengeCnt || 0,
      defeated: !!v.defeated,
      legionName: "",
    }))
    .sort((a, b) => a.idx - b.idx);
});

/**
 * 今日对阵营地：oppoMap 会一次性给出整个营地战周期（周二~周四）三天的对手，
 * 今日榜单只应取当天那一条，否则会把其它天的对手混进今日战报。
 */
const enemyLegions = computed(() => {
  const today = todayOppo(reportData.value?.club);
  return today ? [today] : [];
});

/** 敌方俱乐部当篝火（兼容不同字段路径，与营地战报口径一致） */
function legionDayScore(l) {
  return Number(
    l?.dayScore ?? l?.clubDayScore ?? l?.enemyDayScore ?? l?.club?.dayScore ?? 0,
  );
}

/** 只保留真实参战（dayScore 非 0）的对手营地，避免未参战占位营地混进榜单 */
const activeEnemyLegions = computed(() =>
  enemyLegions.value.filter((l) => legionDayScore(l) > 0),
);

/** 敌方全部成员（多个对手营地会合并，通过 legionName 区分） */
const enemyMembers = computed(() => {
  const list = [];
  activeEnemyLegions.value.forEach((legion) => {
    const defenders = legion?.defenders;
    if (!defenders || typeof defenders !== "object") return;
    const legionName = legion.name || legion.legionName || "";
    Object.entries(defenders).forEach(([k, v]) => {
      list.push({
        idx: Number(k),
        roleId: v.roleId,
        name: v.name,
        headImg: v.headImg,
        score: memberWeekScore(v),
        // 敌方成员分值服务端一律下发 0（抓包确认），今日值同样无从推算
        today: null,
        failCnt: v.failCnt || 0,
        challengeCnt: v.challengeCnt || 0,
        defeated: !!v.defeated,
        legionName,
      });
    });
  });
  return list;
});

/** 号位 → 成员 的索引表，用于「对手」列按号位对位取人 */
const toIdxMap = (list) => {
  const map = new Map();
  list.forEach((m) => {
    // 同号位多个营地时保留首个（主对手），避免后续覆盖
    if (!map.has(m.idx)) map.set(m.idx, m);
  });
  return map;
};
const ownByIdx = computed(() => toIdxMap(ownMembers.value));
const enemyByIdx = computed(() => toIdxMap(enemyMembers.value));

const hasData = computed(
  () => !!reportData.value && (ownMembers.value.length > 0 || enemyMembers.value.length > 0),
);

const myClubName = computed(() => {
  const li = legionInfoData.value;
  const legionName = li?.info?.name || li?.body?.info?.name || "";
  return reportData.value?.club?.name || legionName || "我方营地";
});

const myClubScore = computed(() => clubDayScore(reportData.value?.club));

const enemyClubScore = computed(() =>
  activeEnemyLegions.value.reduce((s, l) => s + legionDayScore(l), 0),
);

/** 主对手营地（当篝火最高的那个），用于「对手营地」视角的标题与禁用判断 */
const enemyClub = computed(() => {
  const list = [...activeEnemyLegions.value].sort(
    (a, b) => legionDayScore(b) - legionDayScore(a),
  );
  return list[0] || null;
});

const enemyClubSummary = computed(() => {
  if (!activeEnemyLegions.value.length) return "暂无对打对手";
  const names = activeEnemyLegions.value
    .map((l) => l.name || l.legionName || "对手营地")
    .join(" / ");
  return `${names} · 共 ${enemyMembers.value.length} 人参战`;
});

/**
 * 生成榜单行：按个人篝火降序编号（排名），并联表对位对手。
 * 「防守」= (被挑战 - 被击败) / 被挑战，与营地战报的成员数据同源。
 * @param {Array} list 当前视角的成员列表
 * @param {Map} opponentByIdx 对方营地的号位索引表
 */
function buildRows(list, opponentByIdx) {
  return [...list]
    .sort((a, b) => (b.score || 0) - (a.score || 0) || a.idx - b.idx)
    .map((m, i) => {
      const total = Math.max(0, m.challengeCnt || 0);
      // 被击败次数不会超过被挑战次数，异常数据直接夹紧，避免出现 5/3 这类倒挂
      const fail = Math.min(Math.max(0, m.failCnt || 0), total);
      const opp = opponentByIdx.get(m.idx) || null;
      return {
        rank: i + 1,
        idx: m.idx,
        roleId: m.roleId,
        name: m.name,
        headImg: m.headImg,
        score: m.score || 0,
        today: m.today ?? null,
        defendTotal: total,
        defendSuccess: Math.max(0, total - fail),
        defeated: !!m.defeated,
        legionName: m.legionName || "",
        opponent: opp
          ? {
            idx: opp.idx,
            name: opp.name,
            headImg: opp.headImg,
            score: opp.score || 0,
          }
          : null,
      };
    });
}

const rows = computed(() =>
  side.value === "own"
    ? buildRows(ownMembers.value, enemyByIdx.value)
    : buildRows(enemyMembers.value, ownByIdx.value),
);

const defeatedCount = computed(() => rows.value.filter((r) => r.defeated).length);
const survivedCount = computed(() => rows.value.length - defeatedCount.value);
const sideLabel = computed(() => (side.value === "own" ? "我方营地" : "对手营地"));

const statusText = (defeated) => {
  if (side.value === "own") return defeated ? "我方失守" : "驻守中";
  return defeated ? "已被击败" : "未击败";
};
const statusType = (defeated) => {
  if (side.value === "own") return defeated ? "error" : "success";
  return defeated ? "success" : "warning";
};

// ---- 成员「今日篝火」：服务端不下发，由 utils/campDailySnapshot 按天快照差分算出 ----
const todayClass = (v) => (v > 0 ? "up" : v < 0 ? "down" : "flat");
const todayColumnHint =
  "今日 = 成员当前累计 − 昨天收盘快照。服务端只发本期累计，今日值由本工具按天快照推算（被掠夺会掉分，故可为负）";
const todayCellHint = (row) => {
  if (row.today === null) {
    return "今日值需要「今天之前」的成员累计快照做基线：同俱乐部任一账号在昨天（或当天更早）抓取过一次即可自动推算";
  }
  const r = memberToday.value;
  const shared = r?.baselineFrom && r.baselineFrom !== tokenStore.selectedTokenId;
  const base = r?.baselineDate
    ? `基线快照 ${r.baselineDate}${shared ? `（借用账号 ${r.baselineFrom} 的快照）` : ""}`
    : "本期首个战斗日，基线按 0";
  return `今日新增 = 当前累计 ${row.score} − ${base}；负值表示今天被掠夺/失守掉分`;
};

/** 底部对账：Σ成员今日 应恒等于 俱乐部今日（club.dayScore） */
const todaySummary = computed(() => {
  if (side.value !== "own") return "";
  const r = memberToday.value;
  if (!r) return "";
  if (r.sumToday === null) return "今日合计：抓到一日快照后自动可算";
  return r.matched
    ? `Σ成员今日 ${r.sumToday}＝俱乐部今日 ${r.clubDay}`
    : `Σ成员今日 ${r.sumToday} ≠ 俱乐部今日 ${r.clubDay}（基线不完整，数值偏大）`;
});
const todayMismatch = computed(() => {
  const r = memberToday.value;
  return !!r && r.sumToday !== null && !r.matched;
});

/** 拉取营地数据（与营地战报同源：club_getinfo + legion_getinfo） */
async function fetchReport() {
  if (!tokenStore.selectedToken) {
    message.warning("请先选择 Token");
    return;
  }
  const tokenId = tokenStore.selectedToken.id;
  const status = tokenStore.getWebSocketStatus(tokenId);
  if (status !== "connected") {
    message.warning("WebSocket 未连接，请先建立连接");
    return;
  }

  loading.value = true;
  try {
    const [clubResp, legionResp] = await Promise.allSettled([
      tokenStore.sendMessageWithPromise(tokenId, "club_getinfo", {}, 8000),
      tokenStore.sendMessageWithPromise(tokenId, "legion_getinfo", {}, 8000),
    ]);
    const resp = clubResp.status === "fulfilled" ? clubResp.value : null;
    legionInfoData.value = legionResp.status === "fulfilled" ? legionResp.value : null;
    if (legionResp.status === "rejected") {
      console.warn("[烽火进攻统计] 获取俱乐部信息失败:", legionResp.reason);
    }
    if (resp) {
      reportData.value = resp;
      // 记录快照并推算成员今日篝火（顺带把当天快照落库，供次日当基线）
      memberToday.value = resolveMemberToday(resp?.club, tokenId);
      const ts = resp?.club?.danUpdateAt;
      lastUpdateTime.value = ts
        ? new Date(ts * 1000).toLocaleString("zh-CN")
        : new Date().toLocaleString("zh-CN");
      // 当前视角没有数据时自动切到有数据的一侧（例如我方全员未参战）
      if (side.value === "enemy" && enemyMembers.value.length === 0) side.value = "own";
    } else {
      message.warning("未获取到烽火进攻统计数据");
    }
  } catch (err) {
    console.error("获取烽火进攻统计失败:", err);
    message.error(`获取烽火进攻统计失败: ${err?.message || "未知错误"}`);
  } finally {
    loading.value = false;
  }
}

/** 导出整份榜单为图片 */
async function handleExportImage() {
  if (!exportDom.value) return;
  try {
    const { default: html2canvas } = await import('html2canvas');

    const canvas = await html2canvas(exportDom.value, {
      backgroundColor: "#f5f7fa",
      scale: 2,
      useCORS: true,
      logging: false,
    });
    // 使用通用导出函数：APK 环境走 Capacitor Filesystem + Share 分享，Web/EXE 走普通下载
    const filename = `烽火进攻统计_${getCurrentTimeByFormat("yyyyMMdd_HHmmss")}.png`;
    const ok = await downloadCanvasAsImage(canvas, filename);
    if (ok === false) {
      message.error("导出图片失败，请稍后重试");
      return;
    }
    message.success(
      window.Capacitor !== undefined
        ? "烽火进攻统计已导出，请查看分享对话框保存"
        : "烽火进攻统计已导出",
    );
  } catch (err) {
    console.error("导出图片失败:", err);
    message.error("导出图片失败，请稍后重试");
  }
}

// 切换 Token 时重置并自动刷新
watch(
  () => tokenStore.selectedTokenId,
  () => {
    reportData.value = null;
    legionInfoData.value = null;
    lastUpdateTime.value = "";
    side.value = "own";
    nextTick(() => fetchReport());
  },
);

// 连接建立后若还没有数据则自动拉取
watch(
  () => {
    if (!tokenStore.selectedToken) return "disconnected";
    return tokenStore.getWebSocketStatus(tokenStore.selectedToken.id);
  },
  (status) => {
    if (status === "connected" && !reportData.value) {
      fetchReport();
    }
  },
);

onMounted(() => {
  if (tokenStore.selectedToken) {
    const status = tokenStore.getWebSocketStatus(tokenStore.selectedToken.id);
    if (status === "connected") {
      fetchReport();
    }
  }
});

onUnmounted(() => {
  reportData.value = null;
  legionInfoData.value = null;
});
</script>

<style scoped lang="scss">
.beacon-report {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  min-width: 0;
}

/* 工具栏 */
.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;

  .left {
    display: flex;
    align-items: baseline;
    gap: 8px;
    flex-wrap: wrap;
  }
  .title {
    font-size: 15px;
    font-weight: 600;
  }
  .update-time {
    font-size: 12px;
    color: var(--text-tertiary);
  }
  .right {
    display: flex;
    align-items: center;
  }
}

.loading-state,
.empty-state {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 240px;
}

.report-content {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

/* 头部 */
.report-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px;
  border-radius: 10px;
  background: linear-gradient(135deg, rgba(255, 138, 61, 0.1), rgba(255, 196, 61, 0.06));
  border: 1px solid rgba(255, 138, 61, 0.18);
}
.report-eyebrow {
  font-size: 11px;
  letter-spacing: 1px;
  color: #d97706;
  font-weight: 600;
}
.report-title {
  margin: 2px 0 4px;
  font-size: 20px;
  font-weight: 700;
  line-height: 1.25;
  .title-sep {
    margin: 0 6px;
    color: var(--text-tertiary);
    font-weight: 400;
  }
  .title-sub {
    font-size: 14px;
    font-weight: 500;
    color: var(--text-secondary);
  }
}
.report-subtitle {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--text-secondary);
  .badge-map,
  .badge-zone {
    padding: 1px 8px;
    border-radius: 10px;
    background: rgba(255, 138, 61, 0.16);
    color: #b45309;
  }
  .subtitle-sep {
    color: var(--text-tertiary);
  }
}
.header-right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
}
.overview-cards {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.overview-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 68px;
  padding: 6px 10px;
  border-radius: 8px;
  background: var(--card-color, #fff);
  border: 1px solid var(--border-color, #eee);
  em {
    font-size: 11px;
    font-style: normal;
    color: var(--text-tertiary);
    white-space: nowrap;
  }
  strong {
    font-size: 17px;
    line-height: 1.2;
  }
  &.danger strong {
    color: #e5484d;
  }
  &.ok strong {
    color: #30a46c;
  }
}

/* 列头与行：统一栅格，保证头部与数据列对齐 */
$cols: 44px 34px minmax(120px, 1.4fr) minmax(88px, 0.7fr) minmax(74px, 0.55fr) minmax(96px, 0.8fr) minmax(130px, 1.6fr) 72px;

.list-head,
.list-row {
  display: grid;
  grid-template-columns: $cols;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.list-head {
  padding: 6px 10px;
  font-size: 12px;
  color: var(--text-tertiary);
  border-bottom: 1px solid var(--border-color, #eee);
}

.list-body {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.list-row {
  padding: 6px 10px;
  border-radius: 8px;
  background: var(--card-color, #fff);
  border: 1px solid var(--border-color, #eee);
  transition: box-shadow 0.15s ease;

  &:hover {
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);
  }
  &.defeated {
    background: rgba(229, 72, 77, 0.06);
    border-color: rgba(229, 72, 77, 0.22);
  }
}

.col-rank {
  display: flex;
  justify-content: center;
}
.rank-no {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  font-size: 12px;
  font-weight: 700;
  background: rgba(0, 0, 0, 0.05);
  color: var(--text-secondary);
  &.rank-1 {
    background: #f5b301;
    color: #4a3200;
  }
  &.rank-2 {
    background: #c9d1d9;
    color: #333;
  }
  &.rank-3 {
    background: #e0a06a;
    color: #4a2c00;
  }
}

.col-avatar {
  justify-self: center;
}

.col-name {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  .name-main {
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .name-tags {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }
}

.col-score,
.col-defend {
  display: flex;
  align-items: baseline;
  gap: 2px;
  white-space: nowrap;
  strong {
    font-size: 15px;
    font-weight: 700;
  }
  em {
    font-size: 10px;
    font-style: normal;
    color: var(--text-tertiary);
    margin-left: 3px;
  }
}
/* 今日篝火：本地推算值，正负用颜色区分 */
.col-today {
  display: flex;
  align-items: baseline;
  gap: 2px;
  white-space: nowrap;
  strong {
    font-size: 15px;
    font-weight: 700;
    &.up {
      color: #30a46c;
    }
    &.down {
      color: #e5484d;
    }
    &.flat {
      color: var(--text-tertiary);
    }
  }
  .today-none {
    font-size: 13px;
    color: var(--text-tertiary);
  }
}

.col-defend {
  .defend-sep {
    color: var(--text-tertiary);
  }
  .defend-total {
    font-size: 13px;
    color: var(--text-secondary);
  }
}

.col-opponent {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  .opp-name {
    font-size: 12px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .opp-idx {
    font-size: 10px;
    color: var(--text-tertiary);
    white-space: nowrap;
  }
  .opp-none {
    color: var(--text-tertiary);
  }
  &.empty {
    opacity: 0.7;
  }
}

.col-status {
  display: flex;
  justify-content: flex-end;
}

.list-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 8px 10px;
  font-size: 12px;
  color: var(--text-secondary);
  border-top: 1px solid var(--border-color, #eee);

  /* 今日合计与俱乐部对不上：基线不完整，提示一下 */
  .today-warn {
    color: #f0a020;
  }
  .sep {
    color: var(--text-tertiary);
  }
}

/* 窄屏：隐藏列头、把行改为两行堆叠，保证手机端可读 */
@media (max-width: 768px) {
  .list-head {
    display: none;
  }
  .list-row {
    grid-template-columns: 32px 30px 1fr auto;
    grid-template-areas:
      "rank avatar name status"
      "score today defend defend"
      "opponent opponent opponent opponent";
    row-gap: 6px;
  }
  .col-rank {
    grid-area: rank;
  }
  .col-avatar {
    grid-area: avatar;
  }
  .col-name {
    grid-area: name;
  }
  .col-status {
    grid-area: status;
  }
  .col-score {
    grid-area: score;
  }
  .col-today {
    grid-area: today;
  }
  .col-defend {
    grid-area: defend;
  }
  .col-opponent {
    grid-area: opponent;
  }
  .header-right {
    align-items: flex-start;
  }
}
</style>
