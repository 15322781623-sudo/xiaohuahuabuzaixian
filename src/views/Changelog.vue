<template>
  <div class="changelog-page">
    <div class="changelog-container">
      <!-- 页面头部 -->
      <div class="page-header">
        <div class="header-content">
          <h1 class="page-title">
            <i class="icon-history">📜</i>
            更新日志
          </h1>
          <p class="page-description">查看系统的最新更新和改进内容</p>
        </div>

        <!-- 筛选器 -->
        <div class="filter-section">
          <div class="filter-group">
            <label>版本类型：</label>
            <div class="filter-buttons">
              <button
                v-for="type in versionTypes"
                :key="type.value"
                class="filter-btn"
                :class="[{ active: selectedType === type.value }]"
                @click="selectedType = type.value"
              >
                {{ type.label }}
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- 统计信息 -->
      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-icon">🚀</div>
          <div class="stat-content">
            <div class="stat-value">{{ stats.totalVersions }}</div>
            <div class="stat-label">总版本数</div>
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-icon">✨</div>
          <div class="stat-content">
            <div class="stat-value">{{ stats.totalFeatures }}</div>
            <div class="stat-label">新功能</div>
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-icon">🐛</div>
          <div class="stat-content">
            <div class="stat-value">{{ stats.totalFixes }}</div>
            <div class="stat-label">修复问题</div>
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-icon">⬆️</div>
          <div class="stat-content">
            <div class="stat-value">{{ stats.totalImprovements }}</div>
            <div class="stat-label">优化改进</div>
          </div>
        </div>
      </div>

      <!-- 更新服务状态（方案1：永久授权 + 可选年费更新） -->
      <div class="update-service-card" v-if="updateService">
        <div class="us-row">
          <span class="us-title">🔄 更新服务</span>
          <span class="us-badge" :class="updateService.active ? 'us-on' : 'us-off'">
            {{ updateService.active ? '有效' : '已过期' }}
          </span>
          <span class="us-expire" v-if="updateService.expireAt">
            到期 {{ formatExpire(updateService.expireAt) }}
          </span>
        </div>
        <div class="us-hint" v-if="!updateService.active">
          更新服务已过期，购买续费码 <b>¥2/月</b> 或 <b>¥20/年</b> 兑换后可解锁新版本
        </div>
        <div class="us-actions">
          <button class="us-btn" :disabled="usLoading" @click="loadUpdateService">刷新</button>
          <button class="us-btn primary" @click="showRenew = true">续费</button>
        </div>
      </div>

      <!-- 续费说明弹窗 -->
      <div class="us-modal-mask" v-if="showRenew" @click.self="showRenew = false">
        <div class="us-modal">
          <h3>续费更新服务</h3>
          <p>价格：<b>¥2 / 月</b> 或 <b>¥20 / 年</b>（年付优惠）</p>
          <p>续费后您的激活码即可在新版本中激活并使用。</p>
          <p class="us-tip">续费方式：购买续费码后，在「我的激活码与更新服务」弹窗输入兑换，自动续期</p>
          <button class="us-btn primary" @click="showRenew = false">知道了</button>
        </div>
      </div>

      <!-- 更新日志列表 -->
      <div class="changelog-list">
        <transition-group name="changelog-fade">
          <ChangelogCard
            v-for="entry in filteredChangelogs"
            :key="entry.version"
            :entry="entry"
          ></ChangelogCard>
        </transition-group>

        <!-- 空状态 -->
        <div v-if="filteredChangelogs.length === 0" class="empty-state">
          <div class="empty-icon">📭</div>
          <p class="empty-text">暂无该类型的更新日志</p>
          <button class="reset-filter-btn" @click="selectedType = 'all'">
            重置筛选
          </button>
        </div>
      </div>

      <!-- 订阅更新 -->
      <div class="subscribe-section">
        <div class="subscribe-card">
          <div class="subscribe-icon">🔔</div>
          <div class="subscribe-content">
            <h3 class="subscribe-title">订阅更新通知</h3>
            <p class="subscribe-desc">第一时间获取系统更新信息</p>
          </div>
          <button class="subscribe-btn" @click="handleSubscribe">
            {{ isSubscribed ? "已订阅" : "立即订阅" }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from "vue";
import ChangelogCard from "@/components/ChangelogCard.vue";
import { useChangelogStore } from "@/stores/changelogStore";
import { getUpdateServiceInfo, getLocalActivationForThisDevice, getDeviceId } from "@/utils/deviceFingerprint";

const changelogStore = useChangelogStore();

// 方案1：更新服务版本门禁下限（与后端 / deviceFingerprint 保持一致）
const APP_VERSION_CODE = typeof __APK_VERSION_CODE__ !== 'undefined' && __APK_VERSION_CODE__ ? Number(__APK_VERSION_CODE__) : 23800;
const MIN_UPDATE_SERVICE_CODE = 26000; // v2.60.0

// 更新服务状态（方案1：永久授权 + 可选年费更新）
const WORKER_BASE = 'https://apk.xiaohuaxyzw.top';
const updateService = ref(getUpdateServiceInfo());
const usLoading = ref(false);
const showRenew = ref(false);

const formatExpire = (iso) => {
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso || '—';
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  } catch {
    return iso || '—';
  }
};

const loadUpdateService = async () => {
  usLoading.value = true;
  try {
    const record = await getLocalActivationForThisDevice();
    const cardKey = record?.cardKey || null;
    if (!cardKey) {
      updateService.value = { expireAt: null, active: false, required: APP_VERSION_CODE >= MIN_UPDATE_SERVICE_CODE };
      return;
    }
    const deviceId = await getDeviceId();
    const resp = await fetch(`${WORKER_BASE}/api/card/update-service/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cardKey, deviceId }),
    });
    const data = await resp.json();
    if (!data.success && /设备不匹配|已绑定其他设备|卡密不存在/.test(data.error || '')) {
      updateService.value = { expireAt: null, active: false, required: APP_VERSION_CODE >= MIN_UPDATE_SERVICE_CODE };
      return;
    }
    if (data.success) {
      updateService.value = {
        expireAt: data.updateServiceExpireAt,
        active: data.updateServiceActive,
        required: APP_VERSION_CODE >= MIN_UPDATE_SERVICE_CODE,
      };
      // 同步回本地，供 isUpdateServiceActive 判断。
      // ✅ 只更新「已存在且完整」的激活记录：原写法用 || '{}'，key 不存在时会凭空写入 {}，
      //    isActivated() 读到 activated/cardKey 缺失就判未激活 → 弹出重新激活界面。
      try {
        const local = JSON.parse(localStorage.getItem('xyzw_activated') || 'null');
        if (local?.activated && local.cardKey) {
          local.updateServiceExpireAt = data.updateServiceExpireAt;
          localStorage.setItem('xyzw_activated', JSON.stringify(local));
        }
      } catch { /* ignore */ }
    }
  } catch (e) {
    console.warn('[更新服务] 查询失败:', e);
  } finally {
    usLoading.value = false;
  }
};

const selectedType = ref("all");
const isSubscribed = ref(false);

const versionTypes = [
  { value: "all", label: "全部" },
  { value: "major", label: "主要版本" },
  { value: "minor", label: "次要版本" },
  { value: "patch", label: "补丁" },
  { value: "hotfix", label: "热修复" },
];

const filteredChangelogs = computed(() => {
  if (selectedType.value === "all") {
    return changelogStore.changelogs;
  }
  return changelogStore.changelogs.filter(
    (changelog) => changelog.type === selectedType.value,
  );
});

const stats = computed(() => ({
  totalVersions: changelogStore.changelogs.length,
  totalFeatures: changelogStore.changelogs.reduce(
    (sum, log) => sum + (log.features?.length || 0),
    0,
  ),
  totalFixes: changelogStore.changelogs.reduce(
    (sum, log) => sum + (log.fixes?.length || 0),
    0,
  ),
  totalImprovements: changelogStore.changelogs.reduce(
    (sum, log) => sum + (log.improvements?.length || 0),
    0,
  ),
}));

const handleSubscribe = () => {
  isSubscribed.value = !isSubscribed.value;
  if (isSubscribed.value) {
    localStorage.setItem("changelog_subscribed", "true");
    alert("已成功订阅更新通知！");
  } else {
    localStorage.removeItem("changelog_subscribed");
    alert("已取消订阅");
  }
};

onMounted(() => {
  isSubscribed.value = localStorage.getItem("changelog_subscribed") === "true";
  loadUpdateService();
});
</script>

<style scoped>
.changelog-page {
  min-height: 100vh;
  background: var(--bg-color);
  padding: 40px 20px;
}

.changelog-container {
  max-width: 900px;
  margin: 0 auto;
}

/* 页面头部 */
.page-header {
  margin-bottom: 40px;
}

.header-content {
  text-align: center;
  margin-bottom: 32px;
}

.page-title {
  font-size: 36px;
  font-weight: 700;
  color: var(--text-primary);
  margin: 0 0 12px 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
}

.icon-history {
  font-size: 40px;
}

.page-description {
  font-size: 16px;
  color: var(--text-secondary);
  margin: 0;
}

/* 筛选器 */
.filter-section {
  background: var(--card-bg);
  border-radius: 12px;
  padding: 20px;
  border: 1px solid var(--border-color);
}

.filter-group label {
  display: block;
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: 12px;
}

.filter-buttons {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.filter-btn {
  padding: 8px 16px;
  border: 1px solid var(--border-color);
  background: var(--bg-color);
  color: var(--text-secondary);
  border-radius: 8px;
  cursor: pointer;
  font-size: 14px;
  font-weight: 500;
  transition: all 0.2s ease;
}

.filter-btn:hover {
  background: var(--card-bg);
  border-color: var(--primary-color);
}

.filter-btn.active {
  background: var(--primary-color);
  color: white;
  border-color: var(--primary-color);
}

/* 统计卡片 */
.stats-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 16px;
  margin-bottom: 32px;
}

.stat-card {
  background: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 12px;
  padding: 20px;
  display: flex;
  align-items: center;
  gap: 16px;
  transition: all 0.3s ease;
}

.stat-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
}

.stat-icon {
  font-size: 32px;
}

.stat-content {
  flex: 1;
}

.stat-value {
  font-size: 24px;
  font-weight: 700;
  color: var(--text-primary);
  margin-bottom: 4px;
}

.stat-label {
  font-size: 12px;
  color: var(--text-secondary);
}

/* 更新服务状态卡片（方案1） */
.update-service-card {
  background: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 12px;
  padding: 16px 20px;
  margin-bottom: 24px;
}
.us-row {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.us-title {
  font-size: 16px;
  font-weight: 700;
  color: var(--text-primary);
}
.us-badge {
  font-size: 12px;
  padding: 2px 10px;
  border-radius: 999px;
  font-weight: 600;
}
.us-badge.us-on {
  background: rgba(34, 197, 94, 0.15);
  color: #22c55e;
}
.us-badge.us-off {
  background: rgba(234, 179, 8, 0.15);
  color: #eab308;
}
.us-expire {
  font-size: 13px;
  color: var(--text-secondary);
}
.us-hint {
  margin-top: 8px;
  font-size: 13px;
  color: #eab308;
}
.us-actions {
  margin-top: 12px;
  display: flex;
  gap: 10px;
}
.us-btn {
  padding: 6px 16px;
  border: 1px solid var(--border-color);
  background: var(--bg-color);
  color: var(--text-secondary);
  border-radius: 8px;
  cursor: pointer;
  font-size: 13px;
  transition: all 0.2s ease;
}
.us-btn:hover { border-color: var(--primary-color); }
.us-btn.primary {
  background: var(--primary-color);
  color: #fff;
  border-color: var(--primary-color);
}
.us-btn:disabled { opacity: 0.6; cursor: not-allowed; }
.us-modal-mask {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
}
.us-modal {
  background: var(--card-bg);
  border-radius: 12px;
  padding: 24px;
  max-width: 360px;
  width: 90vw;
  text-align: center;
}
.us-modal h3 { margin: 0 0 12px; color: var(--text-primary); }
.us-modal p { font-size: 14px; color: var(--text-secondary); margin: 6px 0; }
.us-modal .us-tip { color: #eab308; font-size: 13px; }

/* 更新日志列表 */
.changelog-list {
  margin-bottom: 40px;
}

/* 空状态 */
.empty-state {
  text-align: center;
  padding: 60px 20px;
  background: var(--card-bg);
  border: 1px solid var(--border-color);
  border-radius: 12px;
}

.empty-icon {
  font-size: 64px;
  margin-bottom: 16px;
}

.empty-text {
  color: var(--text-secondary);
  font-size: 16px;
  margin: 0 0 20px 0;
}

.reset-filter-btn {
  padding: 10px 24px;
  background: var(--primary-color);
  color: white;
  border: none;
  border-radius: 8px;
  font-size: 14px;
  cursor: pointer;
  transition: all 0.2s ease;
}

.reset-filter-btn:hover {
  transform: scale(1.05);
  box-shadow: 0 4px 12px rgba(102, 126, 234, 0.3);
}

/* 订阅部分 */
.subscribe-section {
  margin-top: 40px;
}

.subscribe-card {
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  border-radius: 12px;
  padding: 32px;
  display: flex;
  align-items: center;
  gap: 20px;
  box-shadow: 0 8px 24px rgba(102, 126, 234, 0.3);
}

.subscribe-icon {
  font-size: 48px;
}

.subscribe-content {
  flex: 1;
}

.subscribe-title {
  font-size: 20px;
  font-weight: 700;
  color: white;
  margin: 0 0 8px 0;
}

.subscribe-desc {
  font-size: 14px;
  color: rgba(255, 255, 255, 0.9);
  margin: 0;
}

.subscribe-btn {
  padding: 12px 32px;
  background: white;
  color: #667eea;
  border: none;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s ease;
}

.subscribe-btn:hover {
  transform: scale(1.05);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
}

/* 过渡动画 */
.changelog-fade-enter-active,
.changelog-fade-leave-active {
  transition: all 0.3s ease;
}

.changelog-fade-enter-from {
  opacity: 0;
  transform: translateY(20px);
}

.changelog-fade-leave-to {
  opacity: 0;
  transform: translateY(-20px);
}

/* CSS 变量 */
:root {
  --bg-color: #f3f4f6;
  --card-bg: #ffffff;
  --border-color: #e5e7eb;
  --text-primary: #1f2937;
  --text-secondary: #6b7280;
  --primary-color: #667eea;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg-color: #111827;
    --card-bg: #1f2937;
    --border-color: #374151;
    --text-primary: #f9fafb;
    --text-secondary: #d1d5db;
    --primary-color: #818cf8;
  }
}

/* 响应式设计 */
@media (max-width: 768px) {
  .changelog-page {
    padding: 20px 12px;
  }

  .page-title {
    font-size: 28px;
  }

  .stats-grid {
    grid-template-columns: repeat(2, 1fr);
  }

  .subscribe-card {
    flex-direction: column;
    text-align: center;
    padding: 24px;
  }

  .filter-buttons {
    justify-content: center;
  }
}
</style>
