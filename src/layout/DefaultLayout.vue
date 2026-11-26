<template>
  <div class="default-layout">
    <!-- 顶部导航 -->
    <nav class="dashboard-nav">
      <div class="nav-container">
        <div class="nav-brand">
          <img alt="XYZW" class="brand-logo" src="/icons/gangzhongwang.png">
          <div class="brand-toggle" @click="isMobileMenuOpen = true">
            <n-icon>
              <Menu></Menu>
            </n-icon>
            <span class="brand-text">控制台</span>
          </div>
        </div>

        <div class="nav-menu">
          <router-link
            active-class="active"
            class="nav-item"
            title="首页"
            to="/admin/dashboard"
          >
            <n-icon>
              <Home></Home>
            </n-icon>
            <span>首页</span>
          </router-link>
          <router-link
            active-class="active"
            class="nav-item"
            title="游戏功能"
            to="/admin/game-features"
          >
            <n-icon>
              <Cube></Cube>
            </n-icon>
            <span>游戏功能</span>
          </router-link>
          <router-link active-class="active" class="nav-item" title="Token管理" to="/tokens">
            <n-icon>
              <PersonCircle></PersonCircle>
            </n-icon>
            <span>Token管理</span>
          </router-link>
          <router-link
            active-class="active"
            class="nav-item"
            title="批量日常"
            to="/admin/batch-daily-tasks"
          >
            <n-icon>
              <Layers></Layers>
            </n-icon>
            <span>批量日常</span>
          </router-link>
          <router-link
            active-class="active"
            class="nav-item"
            title="游戏登录"
            to="/admin/game-login"
          >
            <n-icon>
              <GameController></GameController>
            </n-icon>
            <span>游戏登录</span>
          </router-link>
          <router-link
            active-class="active"
            class="nav-item"
            title="消息测试"
            to="/admin/message-test"
          >
            <n-icon>
              <ChatbubbleEllipsesSharp></ChatbubbleEllipsesSharp>
            </n-icon>
            <span>消息测试</span>
          </router-link>
          <router-link
            active-class="active"
            class="nav-item"
            title="更新日志"
            to="/admin/changelog"
          >
            <n-icon>
              <DocumentText></DocumentText>
            </n-icon>
            <span>更新日志</span>
          </router-link>
          <router-link v-if="showLegionWarEntry" active-class="active" class="nav-item" title="实时盐场" to="/admin/legion-war">
            <n-icon>
              <LockOpen></LockOpen>
            </n-icon>
            <span>实时盐场</span>
          </router-link>
        </div>

        <div class="nav-user">
          <!-- 个人设置入口（与云端/自动跳转一致的小图标按钮） -->
          <n-button
            quaternary
            circle
            size="small"
            title="个人设置"
            :type="isProfileActive ? 'primary' : 'default'"
            @click="router.push('/admin/profile')"
          >
            <template #icon>
              <n-icon><Settings /></n-icon>
            </template>
          </n-button>
          <!-- 云端同步入口 -->
          <n-button quaternary circle size="small" title="云端配置同步" @click="showCloudSync = true">
            <template #icon>
              <n-icon><CloudOutline /></n-icon>
            </template>
          </n-button>
          <!-- 本设备激活码查看入口 -->
          <n-button quaternary circle size="small" title="我的激活码" @click="openCardKeyModal">
            <template #icon>
              <n-icon><KeyOutline /></n-icon>
            </template>
          </n-button>
          <!-- 自动跳转设置入口 -->
          <n-popover trigger="click" placement="bottom-end" :show-arrow="false">
            <template #trigger>
              <n-button quaternary circle size="small" title="自动跳转设置">
                <template #icon>
                  <n-icon><TimerOutline /></n-icon>
                </template>
              </n-button>
            </template>
            <div style="width: 240px; padding: 4px 0;">
              <div v-for="p in redirectPageStates" :key="p.key" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                <span>{{ p.label }}自动跳转</span>
                <n-switch :value="p.enabled" size="small" @update:value="(on) => toggleRedirectPage(p.key, on)" />
              </div>
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                <span>默认启动页</span>
                <n-select
                  :value="defaultStartPage"
                  :options="DEFAULT_START_PAGES.map(p => ({ label: p.label, value: p.key }))"
                  size="small"
                  style="width: 110px;"
                  @update:value="saveDefaultStartPage"
                />
              </div>
              <div style="display: flex; justify-content: space-between; align-items: center;">
                <span>倒计时（秒）</span>
                <n-input-number
                  v-model:value="autoRedirectSeconds"
                  :min="10"
                  :max="3600"
                  :step="10"
                  size="small"
                  style="width: 110px;"
                  @update:value="saveRedirectSeconds"
                />
              </div>
              <div style="margin-top: 8px; color: var(--text-tertiary, #999); font-size: 12px;">
                各页面独立控制，默认仅首页开启
              </div>
            </div>
          </n-popover>
          <!-- 主题切换按钮 -->
          <ThemeToggle></ThemeToggle>

          <n-dropdown :options="userMenuOptions" @select="handleUserAction">
            <div class="user-info">
              <n-avatar
                fallback-src="/icons/xiaoyugan.png"
                size="medium"
                :src="selectedToken?.avatar || '/icons/xiaoyugan.png'"
              ></n-avatar>
              <span class="username">{{
                selectedToken?.name || "未选择Token"
              }}</span>
              <n-icon>
                <ChevronDown></ChevronDown>
              </n-icon>
            </div>
          </n-dropdown>
        </div>
      </div>
    </nav>
    <n-drawer
      placement="left"
      style="width: 260px"
      v-model:show="isMobileMenuOpen"
    >
      <div class="drawer-menu">
        <router-link
          class="drawer-item"
          to="/admin/dashboard"
          @click="isMobileMenuOpen = false"
        >
          <n-icon>
            <Home></Home>
          </n-icon>
          <span>首页</span>
        </router-link>
        <router-link
          class="drawer-item"
          to="/admin/game-features"
          @click="isMobileMenuOpen = false"
        >
          <n-icon>
            <Cube></Cube>
          </n-icon>
          <span>游戏功能</span>
        </router-link>
        <router-link
          class="drawer-item"
          to="/tokens"
          @click="isMobileMenuOpen = false"
        >
          <n-icon>
            <PersonCircle></PersonCircle>
          </n-icon>
          <span>Token管理</span>
        </router-link>
        <router-link
          class="drawer-item"
          to="/admin/daily-tasks"
          @click="isMobileMenuOpen = false"
        >
          <n-icon>
            <Settings></Settings>
          </n-icon>
          <span>任务管理</span>
        </router-link>
        <router-link
          class="drawer-item"
          to="/admin/batch-daily-tasks"
          @click="isMobileMenuOpen = false"
        >
          <n-icon>
            <Layers></Layers>
          </n-icon>
          <span>批量日常</span>
        </router-link>
        <router-link
          class="drawer-item"
          to="/admin/game-login"
          @click="isMobileMenuOpen = false"
        >
          <n-icon>
            <GameController></GameController>
          </n-icon>
          <span>游戏登录</span>
        </router-link>
        <router-link
          class="drawer-item"
          to="/admin/message-test"
          @click="isMobileMenuOpen = false"
        >
          <n-icon>
            <ChatbubbleEllipsesSharp></ChatbubbleEllipsesSharp>
          </n-icon>
          <span>消息测试</span>
        </router-link>
        <router-link
          class="drawer-item"
          to="/admin/changelog"
          @click="isMobileMenuOpen = false"
        >
          <n-icon>
            <DocumentText></DocumentText>
          </n-icon>
          <span>更新日志</span>
        </router-link>
        <router-link v-if="showLegionWarEntry" active-class="active" class="nav-item" to="/admin/legion-war">
          <n-icon>
            <LockOpen></LockOpen>
          </n-icon>
          <span>实时盐场</span>
        </router-link>
        <router-link
          class="drawer-item"
          to="/admin/profile"
          @click="isMobileMenuOpen = false"
        >
          <n-icon>
            <Settings></Settings>
          </n-icon>
          <span>个人设置</span>
        </router-link>
      </div>
    </n-drawer>
    <div class="main">
      <!-- keep-alive 缓存大体量页面，避免每次切换整页重挂载（含 BatchDailyTasks 的账号卡片、GameLogin 的游戏 iframe） -->
      <router-view v-slot="{ Component }">
        <keep-alive :include="['BatchDailyTasks', 'GameLogin']">
          <component :is="Component" />
        </keep-alive>
      </router-view>
    </div>

    <!-- 云端配置同步弹窗 -->
    <CloudSyncModal v-model:show="showCloudSync" />

    <!-- 本设备激活码查看 + 续费兑换码弹窗 -->
    <n-modal v-model:show="showCardKeyModal" preset="card" title="我的激活码与更新服务" style="max-width: 480px;">
      <div v-if="boundCardKey" class="cardkey-row">
        <code class="cardkey-code">{{ boundCardKey }}</code>
        <n-button size="small" type="primary" @click="copyCardKey">复制</n-button>
      </div>
      <div v-else class="cardkey-empty">{{ cardKeyChecking ? '正在按设备码向服务端查询…' : (cardKeyOffline ? '服务端不可达，未显示激活码' : '本设备尚未绑定激活码') }}</div>
      <div v-if="boundCardKey" style="margin-top: 6px;">
        <n-button size="tiny" quaternary type="warning" @click="rebindCardKey">
          这不是本设备的激活码？重新激活
        </n-button>
      </div>
      <div style="margin-top: 6px;">
        <n-button size="tiny" quaternary type="info" @click="regenerateDeviceId">
          设备码仍显示旧设备？重新生成本机设备码
        </n-button>
      </div>
      <div style="margin-top: 8px; font-size: 12px; opacity: .65; word-break: break-all;">
        按设备取码 v3 · 来源：{{ cardKeySource || '未查询' }}<br />
        本机绑定设备码：{{ deviceIdFull || '—' }}
        <n-button size="tiny" quaternary @click="copyDeviceId" style="margin-left: 4px;">复制设备码</n-button>
        <n-button size="tiny" quaternary :loading="cardKeyChecking" @click="refreshCardKeyStatus">重试</n-button>
      </div>

      <!-- 更新服务有效期 -->
      <div class="us-validity" v-if="boundCardKey">
        <span class="uv-label">更新服务有效期：</span>
        <b :class="usInfo.active ? 'uv-valid' : 'uv-invalid'">
          {{ usInfo.expireAt ? formatExpireShort(usInfo.expireAt) : '—' }}
        </b>
        <n-tag size="small" :type="usInfo.active ? 'success' : 'warning'">
          {{ usInfo.active ? '有效' : '已过期' }}
        </n-tag>
        <n-button size="tiny" quaternary :loading="usLoading || cardKeyChecking" @click="refreshCardKeyStatus">刷新</n-button>
      </div>

      <!-- 续费方式：仅兑换码（购买续费码后输入即自动续期） -->
      <div class="redeem-box" v-if="boundCardKey">
        <div class="redeem-title">续费方式：兑换码（购买续费码后输入即自动续期）</div>
        <div class="redeem-row">
          <input
            class="redeem-input"
            v-model="redeemCode"
            placeholder="输入 16 位续费码"
            @keyup.enter="redeem"
          />
          <n-button type="primary" size="small" :loading="redeeming" @click="redeem">兑换</n-button>
        </div>
      </div>
    </n-modal>

    <!-- 需续费才能继续使用（与重新激活码框完全独立：激活码有效且不变，仅更新服务过期） -->
    <n-modal
      v-model:show="showRenewRequiredDialog"
      preset="card"
      :title="renewDialogTitle"
      style="max-width: 460px;"
      :closable="false"
      :mask-closable="false"
      :close-on-esc="false"
    >
      <p v-if="renewForced" style="margin: 0 0 10px; padding: 8px 10px; border-radius: 4px; background: #fff1f0; color: #d03050; font-size: 13px;">
        ⛔ 更新服务已过期，当前版本已停止使用。请先完成续费，续费成功后自动恢复。
      </p>
      <p style="margin: 0 0 8px;">
        <template v-if="renewDialogExpired">
          当前<span v-if="updateServiceRequired">新</span>版本需要有效的「更新服务」才能继续使用。
          您的激活码仍然有效且<strong>保持不变</strong>，只需续费更新服务即可继续。
        </template>
        <template v-else>
          您的「更新服务」将于 <strong>{{ renewDialogExpireText }}</strong> 到期（剩余不足 1 天）。
          激活码保持不变，建议提前续费，以免影响新版本使用。
        </template>
      </p>
      <p style="margin: 0 0 12px; font-size: 13px; opacity: .8;">
        <template v-if="renewDialogExpired">续费方式：购买续费码后，在下方输入兑换，自动续期（激活码不变）。</template>
        <template v-else>续费方式：购买续费码后，在下方输入兑换，立即延长有效期（激活码不变）。</template>
      </p>
      <div class="redeem-row">
        <input
          class="redeem-input"
          v-model="renewCode"
          placeholder="输入 16 位续费码"
          @keyup.enter="submitRenew"
        />
        <n-button type="primary" size="small" :loading="renewing" @click="submitRenew">兑换续费</n-button>
      </div>
      <template #footer>
        <div v-if="renewForced" style="font-size: 12px; color: #999; text-align: center;">
          请完成续费后继续使用（激活码保持不变）
        </div>
        <n-button v-else size="small" quaternary @click="closeRenewDialog">稍后再说</n-button>
      </template>
    </n-modal>
  </div>
</template>

<script setup>
import {
  selectedToken,
  useTokenStore,
} from "@/stores/tokenStore";
import ThemeToggle from "@/components/Common/ThemeToggle.vue";
import CloudSyncModal from "@/components/Common/CloudSyncModal.vue";
import {
  ChatbubbleEllipsesSharp,
  ChevronDown,
  Cube,
  DocumentText,
  Home,
  Layers,
  LockOpen,
  Menu,
  PersonCircle,
  Settings,
  GameController,
  TimerOutline,
  CloudOutline,
  KeyOutline,
} from "@vicons/ionicons5";

import { useRoute, useRouter } from "vue-router";
import { useDialog, useMessage } from "naive-ui";
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useAutoRedirectSettings, DEFAULT_START_PAGES } from "@/composables/useAutoRedirect";
import { isNowInLegionWarTime } from "@/utils/clubBattleUtils";
import {
  APP_VERSION_CODE,
  clearActivation,
  clearActivationForRebind,
  getDeviceId,
  getCardKeyCache,
  getUpdateServiceInfo,
  revalidateActivation,
  redeemUpdateService,
  resetDeviceId,
  saveActivation,
  saveCardKeyCache,
} from "@/utils/deviceFingerprint";

const tokenStore = useTokenStore();
const router = useRouter();
const route = useRoute();
const message = useMessage();
const dialog = useDialog();

const isMobileMenuOpen = ref(false);
const showCloudSync = ref(false);

// 本设备绑定的激活码查看：先确认本地记录确实属于本设备，再向服务端核实归属
const showCardKeyModal = ref(false);
const boundCardKey = ref('');
const cardKeyChecking = ref(false);
const cardKeyOffline = ref(false);
// 可见诊断信息：数据来源 + 本机绑定设备码（服务端就是按这个码反查激活码的）
const cardKeySource = ref('');
const deviceIdFull = ref('');
const openCardKeyModal = async () => {
  // ✅ 优先用上次成功取数写入的本机缓存即时预填（getCardKeyCache 带设备码校验，不会串设备），
  //    弹窗秒开秒显；是否回源刷新由下方 watch 按缓存新鲜度决定，打开动作本身不再清空显示。
  try {
    deviceIdFull.value = String(await getDeviceId());
  } catch { /* ignore */ }
  const cached = deviceIdFull.value ? getCardKeyCache(deviceIdFull.value) : null;
  if (cached?.cardKey) {
    const expireAt = cached.updateServiceExpireAt || null;
    boundCardKey.value = cached.cardKey;
    usInfo.value = {
      expireAt,
      active: !!(expireAt && new Date(expireAt).getTime() > Date.now()),
    };
    cardKeySource.value = `本地缓存（缓存于 ${cached.savedAt?.slice(0, 10) || '—'}）`;
  } else {
    // 无缓存才留空，交给查询流程填充
    boundCardKey.value = '';
    usInfo.value = { expireAt: null, active: false };
    cardKeySource.value = '';
  }
  showCardKeyModal.value = true;
};

/**
 * 用当前设备 ID 核实本地激活码归属。
 * ✅ 本地优先：服务端判定不属于本机、断网、超时、更新服务过期一律保留本地显示，
 *    只记录告警，不清记录、不弹激活框（避免运行一段时间后突然打断用户）。
 */
const verifyBoundCardKey = async () => {
  if (!boundCardKey.value) return false;
  cardKeyChecking.value = true;
  try {
    const deviceId = await getDeviceId();
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller
      ? setTimeout(() => { try { controller.abort(); } catch { /* ignore */ } }, 8000)
      : null;
    let resp;
    try {
      resp = await fetch(`${WORKER_BASE}/api/card/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cardKey: boundCardKey.value, deviceId, appVersionCode: APP_VERSION_CODE }),
        ...(controller ? { signal: controller.signal } : {}),
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
    const data = await resp.json();
    if (data.success) {
      // 服务端确认是本设备的卡：以服务端权威到期时间为准
      usInfo.value = { expireAt: data.updateServiceExpireAt || null, active: !!data.updateServiceActive };
      saveCardKeyCache({
        cardKey: boundCardKey.value,
        deviceId,
        updateServiceExpireAt: data.updateServiceExpireAt,
        updateServiceActive: !!data.updateServiceActive,
      });
      try {
        const raw = JSON.parse(localStorage.getItem('xyzw_activated') || 'null');
        // 只在记录本身完整时补充有效期，绝不把残缺对象写回覆盖激活凭证
        if (raw?.activated && raw.cardKey) {
          raw.updateServiceExpireAt = data.updateServiceExpireAt;
          raw.updateServiceExpired = !data.updateServiceActive;
          localStorage.setItem('xyzw_activated', JSON.stringify(raw));
        }
      } catch { /* ignore */ }
      return true;
    }
    // ✅ 明确「已被踢」信号：服务端返回 DEVICE_MISMATCH 表示卡密已绑定到其他设备/已重置，
    //    原设备必须清掉本地激活态并重新弹激活框（换设备/重置后踢出旧设备的唯一信号）。
    if (data.code === 'DEVICE_MISMATCH') {
      console.warn('[激活码] 本机激活码已在其他设备使用/已被重置，清除本地激活态并重新弹激活框');
      try { clearActivation(); } catch { /* ignore */ }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('xyzw:activation-invalid'));
      }
      return false;
    }
    const invalidKeywords = ['未激活', '设备不匹配', '卡密不存在', '已绑定其他设备'];
    if (invalidKeywords.some((kw) => data.error?.includes(kw))) {
      // ✅ 本地优先（非踢出信号）：设备码对不上时保留本地显示，不清记录、不弹激活框
      console.warn('[激活码] 服务端判定卡密与当前设备码不匹配（非踢出信号），按本地记录保留显示:', data.error);
      return true;
    }
    // UPDATE_SERVICE_REQUIRED / 其它服务端错误：保留本地显示
    return true;
  } catch (e) {
    console.warn('[激活码] 设备归属核实失败（离线保留本地记录）:', e);
    return true;
  } finally {
    cardKeyChecking.value = false;
  }
};
/**
 * 向服务端查询「当前这台设备」绑定的激活码，而不是读 localStorage 里的缓存。
 * 服务端以 card.deviceId 为准扫描卡密记录，换设备后旧码不会出现在结果里。
 */
const fetchDeviceBoundCard = async () => {
  const deviceId = await getDeviceId();
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => { try { controller.abort(); } catch { /* ignore */ } }, 8000)
    : null;
  let resp;
  try {
    resp = await fetch(`${WORKER_BASE}/api/card/by-device`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId }),
      ...(controller ? { signal: controller.signal } : {}),
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return await resp.json();
};

/**
 * 取软件里本机的绑定设备码 → 用它向服务端查询该设备码绑定的激活码 → 直接显示。
 * 显示值只来自服务端，不读 localStorage 里云同步带过来的激活码；
 * 本地 xyzw_activated 只写回供离线与首屏判定，不参与显示。
 */
/**
 * @param {{silent?: boolean}} options
 * silent=true：后台静默刷新，不清空当前显示、不显示 loading，
 * 仅在拿到确定数据（服务端绑定 / 本地记录 / 离线缓存）时覆盖显示；
 * 服务端返回「未绑定」或查询失败时保留现有显示（可能来自缓存预填）。
 */
const resolveDeviceCardKey = async (options = {}) => {
  const silent = !!options.silent;
  if (!silent) {
    cardKeyChecking.value = true;
    cardKeyOffline.value = false;
    boundCardKey.value = '';
    cardKeySource.value = '';
    usInfo.value = { expireAt: null, active: false };
  }
  try {
    deviceIdFull.value = String(await getDeviceId());
    // Cloudflare KV 最终一致：刚激活写入的绑定关系可能短暂查不到，
    // 若第一次返回未绑定，稍等再查一次，避免把刚激活的设备误判为未绑定。
    let result = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      result = await fetchDeviceBoundCard();
      if (!result?.success) throw new Error(result?.error || '服务端未返回设备绑定信息');
      if (result.bound === true && result.cardKey) break;
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 1500));
    }

    if (result.bound === false) {
      // 两次都查不到：若本地记录是刚刚激活的，信任本地，避免清掉记录并反复弹激活框
      let local = null;
      try { local = JSON.parse(localStorage.getItem('xyzw_activated') || 'null'); } catch { /* ignore */ }
      const justActivated = !!(local?.activated && local.cardKey && local.activatedAt
        && Date.now() - new Date(local.activatedAt).getTime() < 120000);
      if (justActivated) {
        boundCardKey.value = local.cardKey;
        usInfo.value = { expireAt: local.updateServiceExpireAt || null, active: !!local.updateServiceExpireAt };
        cardKeySource.value = '本地刚激活，服务端同步中';
        saveCardKeyCache({
          cardKey: local.cardKey,
          deviceId: deviceIdFull.value,
          updateServiceExpireAt: local.updateServiceExpireAt,
          updateServiceActive: !!local.updateServiceExpireAt,
        });
        return true;
      }
      // ✅ 本地已有激活记录：设备码与服务端绑定口径不一致时按本地记录显示，
      //    不清除记录、不强制弹激活框（用户仍可手动「重新激活」）
      if (local?.activated && local.cardKey) {
        const expireAt = local.updateServiceExpireAt || null;
        boundCardKey.value = local.cardKey;
        usInfo.value = {
          expireAt,
          active: !!(expireAt && new Date(expireAt).getTime() > Date.now()),
        };
        cardKeySource.value = '本地激活记录（服务端按当前设备码未查到绑定）';
        saveCardKeyCache({
          cardKey: local.cardKey,
          deviceId: deviceIdFull.value,
          updateServiceExpireAt: expireAt,
          updateServiceActive: !!(expireAt && new Date(expireAt).getTime() > Date.now()),
        });
        return true;
      }
      // ✅ 完全无本地记录时也只更新弹窗显示：绝不清除本地激活态 / 会话缓存，更不弹激活框。
      //    KV 限流、设备码与服务端绑定口径不一致都可能返回「未绑定」，后台查询无权改动激活状态；
      //    首屏 isActivated() 才是唯一的激活判定入口。
      //    静默刷新时不清空当前显示（可能来自缓存预填），避免网络抖动把已显示的码抹掉。
      if (!silent) {
        boundCardKey.value = '';
        usInfo.value = { expireAt: null, active: false };
        cardKeySource.value = '服务端按设备码：本设备未绑定';
      }
      console.warn('[激活码] 服务端按当前设备码未查到绑定，且本地无激活记录');
      return false;
    }
    if (!result.cardKey) throw new Error('服务端未返回卡密');

    const serverKey = String(result.cardKey).toUpperCase().trim();
    // 写回本地仅供离线与 isActivated 判定，显示值始终来自服务端
    await saveActivation(serverKey, result.updateServiceExpireAt);
    // ✅ 服务端取数成功后写入本机缓存，供 Worker 不可达时兜底展示
    saveCardKeyCache({
      cardKey: serverKey,
      deviceId: deviceIdFull.value,
      updateServiceExpireAt: result.updateServiceExpireAt,
      updateServiceActive: !!result.updateServiceActive,
    });
    boundCardKey.value = serverKey;
    usInfo.value = {
      expireAt: result.updateServiceExpireAt || null,
      active: !!result.updateServiceActive,
    };
    cardKeySource.value = '服务端按本机设备码返回';
    return true;
  } catch (e) {
    console.warn('[激活码] 按设备码查询失败:', e);
    if (!silent) cardKeyOffline.value = true;
    // ✅ Worker 不可达：用上次成功取数时写入的本机缓存兜底显示
    const cached = getCardKeyCache(deviceIdFull.value);
    if (cached?.cardKey) {
      const expireAt = cached.updateServiceExpireAt || null;
      usInfo.value = {
        expireAt,
        active: !!(expireAt && new Date(expireAt).getTime() > Date.now()),
      };
      boundCardKey.value = cached.cardKey;
      cardKeySource.value = `本地缓存（服务端不可达，缓存于 ${cached.savedAt?.slice(0, 10) || '—'}）`;
      return true;
    }
    if (!silent) cardKeySource.value = `服务端不可达（${e?.message || '离线'}），未显示激活码`;
    return false;
  } finally {
    if (!silent) cardKeyChecking.value = false;
  }
};

const copyDeviceId = () => {
  if (!deviceIdFull.value) return;
  navigator.clipboard.writeText(deviceIdFull.value)
    .then(() => message.success('设备码已复制'))
    .catch(() => message.error('复制失败'));
};

const copyCardKey = () => {
  if (!boundCardKey.value) return;
  navigator.clipboard.writeText(boundCardKey.value)
    .then(() => message.success('激活码已复制'))
    .catch(() => message.error('复制失败'));
};

// 换设备后云端快照串入旧激活码时，用户可一键清掉缓存并按本机身份重新激活
const rebindCardKey = () => {
  clearActivationForRebind();
  boundCardKey.value = '';
  cardKeyOffline.value = false;
  usInfo.value = { expireAt: null, active: false };
  cardKeySource.value = '已手动解除本设备绑定';
  message.info('已清除本设备的激活缓存；继续使用原激活码请先重置卡密，或使用新激活码');
  window.dispatchEvent(new CustomEvent('xyzw:activation-invalid'));
};

/** 设备码被云端配置/旧版云同步带偏时：丢弃缓存值，按本机重新生成 */
const regenerateDeviceId = async () => {
  await resetDeviceId();
  boundCardKey.value = '';
  cardKeyOffline.value = false;
  usInfo.value = { expireAt: null, active: false };
  cardKeySource.value = '已重新生成本机设备码，请重新激活';
  try {
    deviceIdFull.value = String(await getDeviceId());
  } catch {
    deviceIdFull.value = '';
  }
  message.info('已重新生成本机设备码，请用新设备码重新激活');
  window.dispatchEvent(new CustomEvent('xyzw:activation-invalid'));
};

// 重新激活成功后，弹窗若仍开着需立即显示本设备新绑定的卡密
const onActivationSuccess = async () => {
  // 重新激活完成后，按设备重新取一次服务端权威卡密
  await resolveDeviceCardKey();
};
onMounted(() => window.addEventListener('xyzw:activation-success', onActivationSuccess));
onUnmounted(() => window.removeEventListener('xyzw:activation-success', onActivationSuccess));

// ---- 更新服务有效期 + 续费支付（选月/年 → 扫码 → 确认收款后自动续费） ----
const WORKER_BASE = 'https://apk.xiaohuaxyzw.top';
const usInfo = ref({ expireAt: null, active: false });
const usLoading = ref(false);

const formatExpireShort = (iso) => {
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso || '—';
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  } catch {
    return iso || '—';
  }
};

const loadUsStatus = async () => {
  if (!boundCardKey.value) return;
  usLoading.value = true;
  try {
    const deviceId = await getDeviceId();
    const resp = await fetch(`${WORKER_BASE}/api/card/update-service/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cardKey: boundCardKey.value, deviceId }),
    });
    const data = await resp.json();
    // 服务端判定这张卡不属于本机：交给归属核实流程记录，本地优先不清记录、不弹框
    if (!data.success && /设备不匹配|已绑定其他设备|卡密不存在/.test(data.error || '')) {
      await verifyBoundCardKey();
      return;
    }
    if (data.success) {
      usInfo.value = { expireAt: data.updateServiceExpireAt, active: data.updateServiceActive };
      // 有效期刷新成功也同步更新离线兜底缓存
      saveCardKeyCache({
        cardKey: boundCardKey.value,
        deviceId,
        updateServiceExpireAt: data.updateServiceExpireAt,
        updateServiceActive: !!data.updateServiceActive,
      });
      // 同步回本地激活记录，供 isUpdateServiceActive 等判断
      try {
        const raw = JSON.parse(localStorage.getItem('xyzw_activated') || 'null');
        // 只在记录本身完整时补充有效期，绝不把残缺对象写回覆盖激活凭证
        if (raw?.activated && raw.cardKey) {
          raw.updateServiceExpireAt = data.updateServiceExpireAt;
          raw.updateServiceExpired = !data.updateServiceActive;
          localStorage.setItem('xyzw_activated', JSON.stringify(raw));
        }
      } catch { /* ignore */ }
    }
  } catch (e) {
    console.warn('[更新服务] 查询失败:', e);
  } finally {
    usLoading.value = false;
  }
};

// 续费兑换码（用户凭码自动续期，无需运营逐单确认）—— 激活码不变，仅更新服务有效期
const redeemCode = ref('');
const redeeming = ref(false);

const redeem = async () => {
  if (!boundCardKey.value) {
    message.error('本设备尚未绑定激活码');
    return;
  }
  redeeming.value = true;
  try {
    const data = await redeemUpdateService(boundCardKey.value, redeemCode.value);
    message.success(`兑换成功，已续费 ${data.plan === 'permanent' ? '永久' : (data.plan === 'year' ? '1 年' : '1 个月')}，新到期：${formatExpireShort(data.updateServiceExpireAt)}`);
    redeemCode.value = '';
    loadUsStatus();
  } catch (e) {
    message.error(e?.message || '兑换失败');
  } finally {
    redeeming.value = false;
  }
};

// ── 「需续费才能继续使用」拦截弹窗（与重新激活码框完全独立）──
// 启动 / 打开新版本时，若「本版本需要更新服务」且「更新服务已过期」→ 弹出此框提示续费。
// 激活码本身仍有效（isActivated 只看 activated + cardKey，不看有效期），故此框不影响激活码判定，激活码保持不变。
const showRenewRequiredDialog = ref(false);
const renewCode = ref('');
const renewing = ref(false);
const updateServiceRequired = ref(getUpdateServiceInfo().required);
// ✅ 已过期 → 强制续费模式：弹窗不可关闭、不自动消失，遮罩挡住整个界面，续费成功后才能继续使用
const renewForced = ref(false);

// 弹窗区分「即将到期（1 天内）」与「已过期」两种状态，避免有效期内也显示“已过期”字样
const renewDialogExpired = ref(true);
const renewDialogExpireAt = ref(null);
const renewDialogExpireText = computed(() => {
  const t = renewDialogExpireAt.value ? new Date(renewDialogExpireAt.value) : null;
  if (!t || isNaN(t.getTime())) return '—';
  const p = (n) => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}`;
});
const renewDialogTitle = computed(() => (renewDialogExpired.value
  ? '更新服务已过期 · 需续费才能继续使用'
  : '更新服务即将到期 · 建议续费'));

// 弹窗 5 分钟后自动关闭（仅作提醒，不强制拦截）
const RENEW_AUTO_CLOSE_MS = 5 * 60 * 1000;
let renewAutoCloseTimer = null;
const clearRenewTimer = () => {
  if (renewAutoCloseTimer) { clearTimeout(renewAutoCloseTimer); renewAutoCloseTimer = null; }
};
const openRenewDialog = (expireAt, options = {}) => {
  renewDialogExpireAt.value = expireAt || null;
  const t = expireAt ? new Date(expireAt).getTime() : NaN;
  renewDialogExpired.value = !(t > Date.now()); // 无有效到期时间也按已过期处理
  // 已过期（或调用方显式要求）→ 强制模式：不自动关闭，也不能「稍后再说」
  renewForced.value = options.forced === true || renewDialogExpired.value;
  showRenewRequiredDialog.value = true;
  clearRenewTimer();
  if (renewForced.value) return;
  renewAutoCloseTimer = setTimeout(() => {
    showRenewRequiredDialog.value = false;
    renewAutoCloseTimer = null;
  }, RENEW_AUTO_CLOSE_MS);
};
const closeRenewDialog = () => {
  if (renewForced.value) return; // 强制续费期间不允许关闭
  showRenewRequiredDialog.value = false;
  clearRenewTimer();
};

// 同一会话内只自动弹一次，避免布局重挂载/路由切换反复弹出
let renewPromptShownThisSession = false;

const checkRenewRequired = async () => {
  try {
    const raw = JSON.parse(localStorage.getItem('xyzw_activated') || 'null');
    // 连激活记录都没有 → 由首屏弹「重新激活码框」，这里不抢弹
    if (!raw?.activated || !raw.cardKey) return;
    // ✅ 先按本机设备码回源刷新权威到期时间：本地可能是续费前的旧值，
    //    只读本地会在「有效期内」误弹。离线/失败时自动退回本地缓存。
    try { await resolveDeviceCardKey({ silent: true }); } catch { /* 离线则用本地 */ }
    const us = getUpdateServiceInfo();
    updateServiceRequired.value = us.required;
    // 低版本（< v2.60.0）不要求更新服务：保持原有「仅激活码」判定，不做拦截
    if (!us.required) return;
    if (!us.expireAt) return;
    const ms = new Date(us.expireAt).getTime() - Date.now();
    if (isNaN(ms)) return;
    const ONE_DAY = 24 * 60 * 60 * 1000;
    if (ms > ONE_DAY) {
      // 仍在有效期内（例如刚续费成功 / 服务端已续期）→ 解除强制拦截
      if (renewForced.value) {
        renewForced.value = false;
        showRenewRequiredDialog.value = false;
        clearRenewTimer();
      }
      return;
    }
    // ✅ 距到期不足 1 天：只弹一次提醒，不拦截
    if (ms > 0) {
      if (renewPromptShownThisSession || renewForced.value) return;
      renewPromptShownThisSession = true;
      openRenewDialog(us.expireAt, { forced: false });
      return;
    }
    // ✅ 已过期：强制拦截（不受「本次会话只提醒一次」限制），续费成功前一直挡住界面
    openRenewDialog(us.expireAt, { forced: true });
  } catch { /* ignore */ }
};

// 本地到期巡检：只读 localStorage 判断，不发请求；运行中「进入最后 1 天」与「到期」都能被及时发现
const RENEW_ENFORCE_INTERVAL_MS = 30 * 1000;
const RENEW_REMIND_WINDOW_MS = 24 * 60 * 60 * 1000; // 只在最后 1 天内提醒续费
const enforceUpdateServiceLocal = () => {
  try {
    const us = getUpdateServiceInfo();
    updateServiceRequired.value = us.required;
    if (!us.required || !us.expireAt) return;
    const ms = new Date(us.expireAt).getTime() - Date.now();
    if (isNaN(ms)) return;
    // ① 已到期 → 强制续费窗口（不可关闭，续费成功才能继续使用）
    if (ms <= 0) {
      if (renewForced.value && showRenewRequiredDialog.value) return; // 已在拦截中
      openRenewDialog(us.expireAt, { forced: true });
      return;
    }
    // ② 最后 1 天内 → 弹出一次续费提醒（不拦截）；超过 1 天不提醒
    if (ms <= RENEW_REMIND_WINDOW_MS && !renewPromptShownThisSession && !renewForced.value) {
      renewPromptShownThisSession = true;
      openRenewDialog(us.expireAt, { forced: false });
    }
  } catch { /* ignore */ }
};

const submitRenew = async () => {
  const cardKey = (() => {
    try { return JSON.parse(localStorage.getItem('xyzw_activated') || 'null')?.cardKey; } catch { return null; }
  })();
  if (!cardKey) { message.error('未找到本机激活码'); return; }
  const code = (renewCode.value || '').trim().toUpperCase().replace(/[-\s]/g, '');
  if (code.length < 12) { message.error('请输入有效的续费码'); return; }
  renewing.value = true;
  try {
    const data = await redeemUpdateService(cardKey, renewCode.value);
    message.success(`兑换成功，已续费 ${data.plan === 'permanent' ? '永久' : (data.plan === 'year' ? '1 年' : '1 个月')}，可以继续使用`);
    renewCode.value = '';
    // 续费成功 → 解除强制拦截
    renewForced.value = false;
    showRenewRequiredDialog.value = false;
    clearRenewTimer();
    // 刷新激活码弹窗里的有效期显示（若已打开）
    try { await resolveDeviceCardKey({ silent: true }); } catch { /* ignore */ }
  } catch (e) {
    message.error(e?.message || '兑换失败');
  } finally {
    renewing.value = false;
  }
};

// 弹窗打开 / 点刷新都重新按设备取码（有效期由该接口一并返回）
const refreshCardKeyStatus = async () => {
  await resolveDeviceCardKey();
};
watch(showCardKeyModal, async (show) => {
  if (!show) return;
  // ✅ 重新打开弹窗一律直接读本机缓存，不联网：每天只在凌晨 3 点后台自动刷新一次（见 scheduleDailyRefreshAt3）。
  //    仅当缓存为空（首次使用 / 被手动清除）时才回源一次填充，避免空白。
  const cached = deviceIdFull.value ? getCardKeyCache(deviceIdFull.value) : null;
  if (cached?.cardKey) return;
  await resolveDeviceCardKey();
});

// 实时盐场入口：仅在军团战/盐场时间窗内显示（每 30s 刷新一次判断，窗口开启/关闭自动出现/隐藏）
const showLegionWarEntry = ref(isNowInLegionWarTime());
let legionWarTimer = null;
const refreshLegionWarEntry = () => {
  showLegionWarEntry.value = isNowInLegionWarTime();
};

// ── 每天凌晨 3 点自动回源刷新一次并缓存 ──
// 平时重新打开「我的激活码」弹窗只读本机缓存、不联网；只有 03:00 这一次会真正向服务端
// 获取最新的激活码 / 更新服务有效期并写入缓存（getCardKeyCache），即便用户没打开弹窗也会执行。
// 用定时器而非打开弹窗时判断，确保「自动刷新」发生在固定时刻，而不是依赖用户当天首次点开的时间。
let dailyRefreshTimer = null;
// 周期性「踢人」核实：换设备/重置后，即便旧设备一直在运行，也会在数分钟内被清掉本地激活态并弹框
let kickCheckTimer = null;
// 更新服务到期巡检定时器（本地判断，30 秒一次）
let renewEnforceTimer = null;
const KICK_CHECK_INTERVAL_MS = 5 * 60 * 1000;
function scheduleDailyRefreshAt3() {
  const now = new Date();
  const next = new Date(now);
  next.setHours(3, 0, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1); // 已过今天 3 点 → 排到明天 3 点
  dailyRefreshTimer = setTimeout(async () => {
    try {
      await resolveDeviceCardKey({ silent: true });
    } catch { /* ignore */ }
    // 之后每 24 小时再刷一次
    dailyRefreshTimer = setInterval(async () => {
      try {
        await resolveDeviceCardKey({ silent: true });
      } catch { /* ignore */ }
    }, 24 * 3600 * 1000);
  }, next - now);
}

onMounted(() => {
  refreshLegionWarEntry();
  legionWarTimer = setInterval(refreshLegionWarEntry, 30000);
  scheduleDailyRefreshAt3();
  // 启动即检查更新服务是否过期，过期则弹「需续费才能继续使用」（与激活码判定互不影响）
  checkRenewRequired();
  // ✅ 本地到期巡检：运行中「更新服务」到期也会在 30 秒内强制拦截，不再只是弹一次提示
  enforceUpdateServiceLocal();
  renewEnforceTimer = setInterval(enforceUpdateServiceLocal, RENEW_ENFORCE_INTERVAL_MS);
  // 激活成功但更新服务已过期（CardKeyDialog 激活放行场景）→ 立即弹续费框，不等下次启动
  window.addEventListener('xyzw:show-renew-required', checkRenewRequired);
  // ✅ 启动即核实一次本机激活码是否已被「踢」（换设备/重置后在原设备弹激活框）
  revalidateActivation().catch(() => { /* ignore */ });
  // 周期性核实：运行中换设备也能被及时踢出（仅 DEVICE_MISMATCH 信号触发，网络抖动不误踢）
  kickCheckTimer = setInterval(() => {
    revalidateActivation().catch(() => { /* ignore */ });
  }, KICK_CHECK_INTERVAL_MS);
});
onUnmounted(() => {
  if (legionWarTimer) clearInterval(legionWarTimer);
  window.removeEventListener('xyzw:show-renew-required', checkRenewRequired);
  if (kickCheckTimer) clearInterval(kickCheckTimer);
  if (renewEnforceTimer) clearInterval(renewEnforceTimer);
  clearRenewTimer();
  if (dailyRefreshTimer) {
    clearTimeout(dailyRefreshTimer);
    clearInterval(dailyRefreshTimer);
  }
});

// 个人设置页：小图标按钮的高亮态（等同原导航项的 active）
const isProfileActive = computed(() => route.path.startsWith("/admin/profile"));

// 自动跳转设置（各页面独立，默认仅首页开启，与 Token 管理页/个人设置页共用同一配置）
const { pageStates: redirectPageStates, seconds: autoRedirectSeconds, startPage: defaultStartPage, togglePage: toggleRedirectPage, saveSeconds: saveRedirectSeconds, saveStartPage: saveDefaultStartPage } = useAutoRedirectSettings();

const userMenuOptions = [
  {
    label: "清除所有Token并退出",
    key: "logout",
  },
];

// 方法
const handleUserAction = async (key) => {
  switch (key) {
    case "logout":
      dialog.warning({
        title: "确认清除所有Token",
        content: "此操作将清除所有Token数据并断开所有连接，此操作不可恢复！是否继续？",
        positiveText: "确定清除",
        negativeText: "取消",
        onPositiveClick: async () => {
          await tokenStore.clearAllTokens();
          message.success("已清除所有Token");
          router.push("/tokens");
        },
      });
      break;
  }
};
</script>

<style scoped lang="scss">
// 导航栏
.dashboard-nav {
  background: var(--bg-primary);
  border-bottom: 1px solid var(--border-light);
  padding: 0 var(--spacing-lg);
  position: sticky;
  top: 0;
  z-index: var(--z-sticky);
}

.nav-container {
  display: flex;
  align-items: center;
  height: 64px;
  max-width: 1400px;
  margin: 0 auto;
}

.nav-brand {
  display: flex;
  align-items: center;
  gap: var(--spacing-xs);
  margin-right: var(--spacing-xl);
}

.brand-logo {
  width: 40px;
  height: 40px;
  border-radius: var(--border-radius-small);
}

.brand-text {
  font-size: 20px;
  font-weight: var(--font-weight-semibold);
  color: var(--text-primary);
  white-space: nowrap;
}

.brand-toggle {
  display: none;
  align-items: center;
  gap: var(--spacing-xs);
  cursor: pointer;
  font-size: var(--font-size-lg);
}

.brand-toggle .n-icon {
  font-size: inherit;
}

.nav-menu {
  display: flex;
  gap: var(--spacing-md);
  flex: 1;
  /* 导航项增多（含个人设置）且窗口偏窄时，内部横向滚动而非把右侧用户区挤出去 */
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

.nav-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-xs);
  padding: var(--spacing-sm) var(--spacing-md);
  border-radius: var(--border-radius-medium);
  color: var(--text-secondary);
  text-decoration: none;
  transition: all var(--transition-fast);
  white-space: nowrap;
  flex-shrink: 0;

  &:hover {
    background: var(--bg-tertiary);
    color: var(--text-primary);
  }

  &.active {
    background: var(--primary-color-light);
    color: var(--nav-active-color);
  }
}

.nav-item span {
  /* ★ 头部导航文字固定字号，不再随窗口宽度缩放（空间不足时导航区横向滚动） */
  font-size: 14px;
  line-height: 1.2;
}

.nav-item .n-icon {
  font-size: 20px;
}

.nav-user {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: var(--spacing-md);
}

.user-info {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-sm);
  border-radius: var(--border-radius-medium);
  cursor: pointer;
  transition: background var(--transition-fast);

  &:hover {
    background: var(--bg-tertiary);
  }
}

.username {
  font-weight: var(--font-weight-medium);
  color: var(--text-primary);
}

/* 窗口变窄时的自适应：先收紧间距、缩小文字，再退化为纯图标（图标本身保持 20px 不缩放） */
@media (max-width: 1366px) {
  .nav-menu {
    gap: var(--spacing-sm);
  }

  .nav-item {
    gap: 4px;
    padding: var(--spacing-sm) var(--spacing-sm);
  }

  .nav-item span {
    font-size: 13px;
  }
}

@media (max-width: 1120px) {
  .nav-item span {
    display: none;
  }

  .nav-item {
    padding: var(--spacing-sm);
  }
}

@media (max-width: 768px) {
  .nav-item span {
    display: none;
  }

  .nav-menu {
    display: none;
  }

  .nav-item {
    padding: var(--spacing-sm);
    flex: 0 0 auto;
  }

  .nav-container {
    height: 56px;
  }

  .brand-logo {
    display: none;
  }

  .brand-toggle {
    display: inline-flex;
  }
}

.drawer-menu {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
  padding: var(--spacing-md);
}

.drawer-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-sm) var(--spacing-md);
  border-radius: var(--border-radius-medium);
  color: var(--text-secondary);
  text-decoration: none;
}

.drawer-item.router-link-active {
  background: var(--primary-color-light);
  color: var(--primary-color);
}

/* 禁用样式：灰化、鼠标禁止、无hover效果 */
.nav-item.disabled {
  background: #cccccc;
  color: #999999;
  cursor: not-allowed; /* 鼠标样式：禁止 */
  pointer-events: none; /* 可选：直接禁用所有鼠标事件（比阻止click更彻底） */
}

/* 本设备激活码弹窗 */
.cardkey-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.cardkey-code {
  font-family: 'Courier New', monospace;
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 1px;
  background: var(--bg-color, rgba(0, 0, 0, 0.06));
  border: 1px solid var(--border-color, #eee);
  padding: 8px 14px;
  border-radius: 8px;
  color: var(--text-primary, #333);
  word-break: break-all;
  flex: 1;
  min-width: 0;
}

.cardkey-empty {
  color: var(--text-secondary, #999);
  font-size: 14px;
  text-align: center;
  padding: 8px 0;
}

/* 更新服务有效期 */
.us-validity {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px dashed var(--border-color, #eee);
  font-size: 14px;
}
.uv-label { color: var(--text-secondary, #666); }
.uv-valid { color: #18a058; }
.uv-invalid { color: #e0a800; }

/* 续费兑换码 */
.redeem-box {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px dashed var(--border-color, #eee);
}
.redeem-title {
  font-size: 13px;
  color: var(--text-secondary, #666);
  margin-bottom: 8px;
}
.redeem-row {
  display: flex;
  gap: 8px;
}
.redeem-input {
  flex: 1;
  min-width: 0;
  padding: 6px 10px;
  border: 1px solid var(--border-color, #ddd);
  border-radius: 8px;
  background: var(--bg-color, #fff);
  color: var(--text-primary, #333);
  font-family: 'Courier New', monospace;
  font-size: 14px;
  letter-spacing: 1px;
  outline: none;
}
.redeem-input:focus { border-color: var(--primary-color, #2080f0); }
</style>
