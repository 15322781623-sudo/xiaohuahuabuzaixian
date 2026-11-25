<template>
  <div class="card-manager-page">
    <div class="page-header">
      <h1> 卡密管理</h1>
      <p class="page-desc">生成和管理软件激活卡密</p>
    </div>

    <!-- 管理员密码验证 -->
    <div v-if="!adminVerified" class="admin-login-card">
      <h3>管理员验证</h3>
      <div class="password-input-row">
        <n-input
          v-model:value="adminPassword"
          type="password"
          show-password-on="click"
          placeholder="请输入管理员密码"
          size="large"
          @keyup.enter="verifyAdmin"
          :loading="verifying"
        />
        <n-button type="primary" size="large" @click="verifyAdmin" :loading="verifying">
          验证
        </n-button>
      </div>
      <p v-if="adminError" class="admin-error">{{ adminError }}</p>
    </div>

    <!-- 管理面板 -->
    <div v-else class="admin-panel">
      <!-- 操作区 -->
      <div class="action-card">
        <h3>生成卡密</h3>
        <div class="generate-row">
          <n-input-number
            v-model:value="generateCount"
            :min="1"
            :max="100"
            placeholder="数量"
            size="large"
            style="width: 160px;"
          />
          <n-button type="primary" size="large" @click="generateCards" :loading="generating">
            生成
          </n-button>
        </div>

        <!-- 生成结果 -->
        <div v-if="generatedKeys.length > 0" class="generated-keys">
          <div class="keys-header">
            <span>已生成 {{ generatedKeys.length }} 个卡密</span>
            <n-button text type="primary" size="small" @click="copyAllKeys">
              📋 复制全部
            </n-button>
          </div>
          <div class="keys-list">
            <div v-for="key in generatedKeys" :key="key" class="key-item" @click="copyKey(key)">
              <code>{{ key }}</code>
              <n-button text size="tiny" type="primary">复制</n-button>
            </div>
          </div>
        </div>
      </div>

      <!-- 支付订单确认（运营核对收款后一键续费） -->
      <div class="orders-card">
        <div class="orders-header">
          <h3>支付订单确认</h3>
          <n-button size="small" :loading="ordersLoading" @click="loadOrders">刷新订单</n-button>
        </div>
        <div v-if="orders.length === 0" class="orders-empty">暂无订单</div>
        <div v-else class="orders-list">
          <div v-for="o in orders" :key="o.orderId" class="order-item">
            <span class="order-id">{{ o.orderId }}</span>
            <span class="order-key">{{ o.cardKey }}</span>
            <span class="order-plan">{{ o.plan === 'year' ? '年付' : '月付' }}</span>
            <span class="order-amount">¥{{ o.amount }}</span>
            <span class="order-time">{{ formatDate(o.createdAt) }}</span>
            <span class="order-status" :class="o.status === 'paid' ? 'paid' : 'pending'">
              {{ o.status === 'paid' ? '已支付' : '待确认' }}
            </span>
            <n-button
              v-if="o.status === 'pending'"
              size="tiny"
              type="success"
              :loading="confirmingOrderId === o.orderId"
              @click="confirmOrder(o.orderId)"
            >
              确认收款
            </n-button>
            <n-popconfirm @positive-click="deleteOrder(o.orderId)">
              <template #trigger>
                <n-button size="tiny" quaternary type="error" :loading="deletingOrderId === o.orderId">
                  删除
                </n-button>
              </template>
              确定删除订单 {{ o.orderId }} 吗？仅删除订单记录，不影响已续费的卡密。
            </n-popconfirm>
          </div>
        </div>
      </div>

      <!-- 续费兑换码管理（方案A：运营批量生成，用户凭码自动续期） -->
      <div class="orders-card redeem-card">
        <div class="orders-header">
          <h3>续费兑换码</h3>
          <div class="orders-header-actions">
            <n-button size="small" :loading="redeemLoading" @click="loadRedeemCodes">刷新</n-button>
            <n-button size="small" @click="copyCodesByPlan('month')">复制月付码</n-button>
            <n-button size="small" @click="copyCodesByPlan('year')">复制年付码</n-button>
            <n-button size="small" @click="copyCodesByPlan('permanent')">复制永久码</n-button>
            <n-popconfirm @positive-click="invalidateAllCodes">
              <template #trigger>
                <n-button size="small" type="error" quaternary :loading="invalidatingAll">全部作废</n-button>
              </template>
              确定作废当前列表中全部 {{ redeemStats.unused }} 个未使用兑换码吗？作废后保留记录但立即失效。
            </n-popconfirm>
          </div>
        </div>
        <div class="redeem-generate">
          <n-button size="small" :type="codeGenPlan === 'month' ? 'primary' : 'default'" @click="codeGenPlan = 'month'">月付 ¥2</n-button>
          <n-button size="small" :type="codeGenPlan === 'year' ? 'primary' : 'default'" @click="codeGenPlan = 'year'">年付 ¥20</n-button>
          <n-button size="small" :type="codeGenPlan === 'permanent' ? 'primary' : 'default'" @click="codeGenPlan = 'permanent'">永久卡</n-button>
          <n-input-number v-model:value="codeGenCount" :min="1" :max="100" size="small" style="width: 110px" />
          <span class="order-time">一次最多 100 个</span>
          <n-button type="primary" size="small" :loading="generatingCodes" @click="generateRedeemCodes">
            生成兑换码
          </n-button>
        </div>
        <div class="redeem-search-row">
          <n-input v-model:value="redeemSearchText" placeholder="搜索兑换码 / 档位 / 状态 / 使用卡密" size="small" clearable />
          <!-- 使用 / 作废情况统计（按当前筛选结果） -->
          <div class="redeem-stats">
            <span class="rs-item">共 <b>{{ filteredRedeemCodes.length }}</b></span>
            <span class="rs-item rs-unused">未使用 <b>{{ redeemStats.unused }}</b></span>
            <span class="rs-item rs-used">已使用 <b>{{ redeemStats.used }}</b></span>
            <span class="rs-item rs-invalid">已作废 <b>{{ redeemStats.invalidated }}</b></span>
          </div>
        </div>
        <!-- 本批生成结果（与卡密生成区一致的复制全部） -->
        <div v-if="lastGeneratedCodes.length > 0" class="generated-keys">
          <div class="keys-header">
            <span>已生成 {{ lastGeneratedCodes.length }} 个兑换码</span>
            <n-button text type="primary" size="small" @click="copyAllRedeemCodes">
              📋 复制全部
            </n-button>
          </div>
          <div class="keys-list">
            <div v-for="code in lastGeneratedCodes" :key="code" class="key-item" @click="copyText(code)">
              <code>{{ code }}</code>
              <n-button text size="tiny" type="primary">复制</n-button>
            </div>
          </div>
        </div>
        <div v-if="filteredRedeemCodes.length === 0" class="orders-empty">
          {{ redeemSearchText ? '无匹配的兑换码' : '暂无兑换码' }}
        </div>
        <div v-else class="rc-table-wrap">
          <div class="rc-table">
            <div class="rc-header">
              <span class="rc-index">#</span>
              <span class="rc-code sortable" :class="{ 'sort-active': redeemSortField === 'code' }" @click="toggleRedeemSort('code')">
                兑换码 <span class="sort-icon">{{ redeemSortField === 'code' ? (redeemSortAsc ? '↑' : '↓') : '↕' }}</span>
              </span>
              <span class="rc-plan sortable" :class="{ 'sort-active': redeemSortField === 'plan' }" @click="toggleRedeemSort('plan')">
                档位 <span class="sort-icon">{{ redeemSortField === 'plan' ? (redeemSortAsc ? '↑' : '↓') : '↕' }}</span>
              </span>
              <span class="rc-status sortable" :class="{ 'sort-active': redeemSortField === 'status' }" @click="toggleRedeemSort('status')">
                状态 <span class="sort-icon">{{ redeemSortField === 'status' ? (redeemSortAsc ? '↑' : '↓') : '↕' }}</span>
              </span>
              <span class="rc-usedby sortable" :class="{ 'sort-active': redeemSortField === 'usedBy' }" @click="toggleRedeemSort('usedBy')">
                使用卡密 <span class="sort-icon">{{ redeemSortField === 'usedBy' ? (redeemSortAsc ? '↑' : '↓') : '↕' }}</span>
              </span>
              <span class="rc-time sortable" :class="{ 'sort-active': redeemSortField === 'usedAt' }" @click="toggleRedeemSort('usedAt')">
                使用 / 作废时间 <span class="sort-icon">{{ redeemSortField === 'usedAt' ? (redeemSortAsc ? '↑' : '↓') : '↕' }}</span>
              </span>
              <span class="rc-time sortable" :class="{ 'sort-active': redeemSortField === 'createdAt' }" @click="toggleRedeemSort('createdAt')">
                创建时间 <span class="sort-icon">{{ redeemSortField === 'createdAt' ? (redeemSortAsc ? '↑' : '↓') : '↕' }}</span>
              </span>
              <span class="rc-action">操作</span>
            </div>
            <div v-for="(c, index) in pagedRedeemCodes" :key="c.code" class="rc-row">
              <span class="rc-index text-muted">{{ (redeemPage - 1) * redeemPageSize + index + 1 }}</span>
              <span class="rc-code"><code class="card-key-code">{{ c.code }}</code></span>
              <span class="rc-plan">{{ planLabel(c.plan) }}</span>
              <span class="rc-status" :class="redeemStatusClass(c)">
                {{ redeemStatusText(c) }}
              </span>
              <span class="rc-usedby">{{ c.usedBy || '-' }}</span>
              <span class="rc-time rc-time-used">{{ formatDate(c.usedAt || c.invalidatedAt) }}</span>
              <span class="rc-time">{{ formatDate(c.createdAt) }}</span>
              <span class="rc-action">
                <n-button size="tiny" @click="copyText(c.code)">复制</n-button>
                <n-popconfirm v-if="!c.used && !c.invalidated" @positive-click="deleteRedeemCode(c.code)">
                  <template #trigger>
                    <n-button size="tiny" quaternary type="error" :loading="deletingCode === c.code">作废</n-button>
                  </template>
                  确定作废兑换码 {{ c.code }} 吗？作废后该码立即失效，记录会保留。
                </n-popconfirm>
                <span v-else class="rc-done">{{ c.invalidated ? '已作废' : '已核销' }}</span>
              </span>
            </div>
          </div>
          <div class="pagination-bar" v-if="filteredRedeemCodes.length > 0">
            <n-pagination
              :page="redeemPage"
              :page-size="redeemPageSize"
              :item-count="filteredRedeemCodes.length"
              :page-sizes="[10, 20, 50, 100]"
              show-size-picker
              @update:page="onRedeemPageChange"
              @update:page-size="onRedeemPageSizeChange"
            />
            <span class="page-info">共 {{ filteredRedeemCodes.length }} 个 · 第 {{ redeemPage }} / {{ Math.max(1, Math.ceil(filteredRedeemCodes.length / redeemPageSize)) }} 页</span>
          </div>
        </div>
      </div>

      <!-- 卡密列表 -->
      <div class="cards-list-card">
        <div class="list-header">
          <h3>卡密列表 <span v-if="syncingList" class="sync-hint">同步历史卡数据中…</span></h3>
          <div class="list-header-actions">
            <n-input
              v-model:value="searchText"
              placeholder="搜索卡密 / 状态 / 完整设备码"
              size="small"
              clearable
              style="width: 240px;"
            />
            <n-button size="small" @click="loadCards" :loading="loading">
              🔄 刷新
            </n-button>
            <n-button size="small" type="info" :loading="backfilling" @click="backfillFreeMonth">
              一键固化历史卡有效期
            </n-button>
          </div>
        </div>

        <div v-if="filteredCards.length === 0 && !loading" class="empty-state">
          {{ searchText ? '没有匹配的卡密' : '暂无卡密，请先生成' }}
        </div>

        <div v-else class="cards-table-wrap">
          <div class="cards-table">
          <div class="table-header">
            <span class="col-index">#</span>
            <span class="col-key">卡密</span>
            <span class="col-status sortable" :class="{ 'sort-active': sortField === 'status' }" @click="toggleSort('status')">
              状态 <span class="sort-icon">{{ sortField === 'status' ? (sortAsc ? '↑' : '↓') : '↕' }}</span>
            </span>
            <span class="col-time sortable" :class="{ 'sort-active': sortField === 'createdAt' }" @click="toggleSort('createdAt')">
              创建时间 <span class="sort-icon">{{ sortField === 'createdAt' ? (sortAsc ? '↑' : '↓') : '' }}</span>
            </span>
            <span class="col-expire sortable" :class="{ 'sort-active': sortField === 'updateServiceExpireAt' }" @click="toggleSort('updateServiceExpireAt')">
              更新服务到期 <span class="sort-icon">{{ sortField === 'updateServiceExpireAt' ? (sortAsc ? '↑' : '↓') : '↕' }}</span>
            </span>
            <span class="col-device">绑定设备码（完整）</span>
            <span class="col-action">操作</span>
          </div>
          <div v-for="(card, index) in pagedCards" :key="card.cardKey" class="table-row">
            <span class="col-index text-muted">{{ (currentPage - 1) * pageSize + index + 1 }}</span>
            <span class="col-key">
              <code class="card-key-code">{{ card.cardKey }}</code>
            </span>
            <span class="col-status">
              <n-tag :type="card.status === 'activated' ? 'success' : 'warning'" size="small">
                {{ card.status === 'activated' ? '已激活' : '未使用' }}
              </n-tag>
            </span>
            <span class="col-time">
              {{ formatDate(card.createdAt) }}
            </span>
            <span class="col-expire">
              <span v-if="card.updateServiceExpireAt" :class="new Date(card.updateServiceExpireAt).getTime() > Date.now() ? 'expire-active' : 'expire-expired'">
                {{ formatDate(card.updateServiceExpireAt) }}
              </span>
              <span v-else class="text-muted">—</span>
            </span>
            <span class="col-device">
              <span v-if="card.deviceId" class="device-id-full">
                <code class="device-id-code" :title="'点击按此设备码筛选'" @click="filterByDevice(card.deviceId)">{{ card.deviceId }}</code>
                <n-button size="tiny" quaternary type="primary" @click="copyText(card.deviceId)">复制</n-button>
              </span>
              <span v-else class="text-muted">-</span>
            </span>
            <span class="col-action">
              <n-button size="tiny" type="primary" @click="openRenew(card.cardKey)" :loading="renewing">
                续费
              </n-button>
              <n-button size="tiny" type="info" @click="openResetExpire(card.cardKey)" :loading="resettingExpire === card.cardKey">
                重置有效期
              </n-button>
              <n-button size="tiny" type="warning" @click="resetCard(card.cardKey)" :loading="actionLoading === card.cardKey">
                重置
              </n-button>
              <n-button size="tiny" type="error" @click="deleteCard(card.cardKey)" :loading="actionLoading === card.cardKey">
                删除
              </n-button>
            </span>
          </div>
          </div>
          <div class="pagination-bar" v-if="filteredCards.length > pageSize">
            <n-pagination
              :page="currentPage"
              :page-size="pageSize"
              :item-count="filteredCards.length"
              :page-sizes="[10, 20, 50, 100]"
              show-size-picker
              @update:page="onPageChange"
              @update:page-size="onPageSizeChange"
            />
            <span class="page-info">共 {{ filteredCards.length }} 条 · 第 {{ currentPage }} / {{ Math.max(1, Math.ceil(filteredCards.length / pageSize)) }} 页</span>
          </div>
        </div>
      </div>

      <!-- 续费弹窗 -->
      <div class="renew-modal-mask" v-if="showRenewModal" @click.self="showRenewModal = false">
        <div class="renew-modal">
          <h3>续费更新服务</h3>
          <p class="renew-target">卡密：<code>{{ renewTarget }}</code></p>
          <p class="renew-price">价格：<b>¥2 / 月</b> 或 <b>¥20 / 年</b>（年付优惠）；永久卡有效期到 <b>2999-12-01</b></p>
          <div class="renew-actions">
            <n-button type="primary" :loading="renewing" @click="confirmRenew('month')">续费 1 个月 (¥2)</n-button>
            <n-button type="primary" :loading="renewing" @click="confirmRenew('year')">续费 1 年 (¥20)</n-button>
            <n-button type="primary" :loading="renewing" @click="confirmRenew('permanent')">续费永久</n-button>
            <n-button @click="showRenewModal = false">取消</n-button>
          </div>
        </div>
      </div>

      <!-- 重置有效期弹窗 -->
      <div class="renew-modal-mask" v-if="showResetModal" @click.self="showResetModal = false">
        <div class="renew-modal">
          <h3>重置更新服务有效期</h3>
          <p class="renew-target">卡密：<code>{{ resetTarget }}</code></p>
          <p class="renew-price">将「更新服务到期」设为：<b>今天 + 指定时长</b>（直接覆盖，可改短 / 可延长）</p>
          <div class="reset-expire-body">
            <div class="reset-presets">
              <n-button size="small" :type="resetDays === 30 ? 'primary' : 'default'" @click="resetDays = 30">1 个月 (30 天)</n-button>
              <n-button size="small" :type="resetDays === 365 ? 'primary' : 'default'" @click="resetDays = 365">1 年 (365 天)</n-button>
            </div>
            <div class="reset-custom">
              <span>自定义天数：</span>
              <n-input-number v-model:value="resetDays" :min="1" :max="3650" size="small" style="width: 150px" />
            </div>
          </div>
          <div class="renew-actions">
            <n-button type="primary" :loading="resettingExpire !== ''" @click="confirmResetExpire">确定重置</n-button>
            <n-button @click="showResetModal = false">取消</n-button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { useLocalStorage } from '@vueuse/core';
import { NInput, NButton, NInputNumber, NTag, NPagination, useMessage } from 'naive-ui';

const WORKER_BASE = 'https://apk.xiaohuaxyzw.top';
const message = useMessage();

// 管理员验证
const adminPassword = ref('');
const adminVerified = ref(false);
const adminError = ref('');
const verifying = ref(false);

// 生成卡密
const generateCount = ref(1);
const generating = ref(false);
const generatedKeys = ref([]);

// 卡密列表：本地持久化缓存，进入页面直接用缓存，避免每次重复请求全量数据
const cards = useLocalStorage('xyzw_card_manager_cards_v1', []);
const cardsCacheAt = useLocalStorage('xyzw_card_manager_cards_at_v1', '');
const loading = ref(false);
const actionLoading = ref('');

// 搜索
const searchText = ref('');

// 排序
const sortField = ref(''); // 'status' | 'createdAt' | ''
const sortAsc = ref(true);

const toggleSort = (field) => {
  if (sortField.value === field) {
    sortAsc.value = !sortAsc.value;
  } else {
    sortField.value = field;
    sortAsc.value = true;
  }
};

const filteredCards = computed(() => {
  const keyword = searchText.value.trim().toLowerCase();
  let result = keyword
    ? cards.value.filter(card =>
        card.cardKey.toLowerCase().includes(keyword)
        || (card.status === 'activated' ? '已激活' : '未使用').includes(keyword)
        || (card.deviceId || '').toLowerCase().includes(keyword)
      )
    : [...cards.value];

  // 排序
  if (sortField.value) {
    result.sort((a, b) => {
      let cmp = 0;
      if (sortField.value === 'status') {
        // 已激活排前面
        const aVal = a.status === 'activated' ? 0 : 1;
        const bVal = b.status === 'activated' ? 0 : 1;
        cmp = aVal - bVal;
      } else if (sortField.value === 'createdAt') {
        cmp = (a.createdAt || '').localeCompare(b.createdAt || '');
      } else if (sortField.value === 'updateServiceExpireAt') {
        cmp = (a.updateServiceExpireAt || '').localeCompare(b.updateServiceExpireAt || '');
      }
      return sortAsc.value ? cmp : -cmp;
    });
  }

  return result;
});

// 分页
const currentPage = ref(1);
const pageSize = ref(20);
const pagedCards = computed(() => {
  const start = (currentPage.value - 1) * pageSize.value;
  return filteredCards.value.slice(start, start + pageSize.value);
});
// 搜索或排序变化时回到第一页
watch([searchText, sortField], () => { currentPage.value = 1; });
const onPageChange = (page) => { currentPage.value = page; };
const onPageSizeChange = (size) => { pageSize.value = size; currentPage.value = 1; };

/**
 * 验证管理员密码
 * ✅ 优化：使用轻量级 /api/card/admin-check 接口，只验证密码不加载列表
 */
const verifyAdmin = async () => {
  if (!adminPassword.value) {
    adminError.value = '请输入管理员密码';
    return;
  }
  verifying.value = true;
  adminError.value = '';

  try {
    // 先验证密码（快速响应）
    const checkResp = await fetch(`${WORKER_BASE}/api/card/admin-check`, {
      method: 'POST',
      headers: { 'X-Admin-Password': adminPassword.value },
    });
    const checkData = await checkResp.json();

    if (!checkData.success) {
      adminError.value = checkData.error || '密码错误';
      return;
    }

    adminVerified.value = true;

    // 优先使用本地缓存：进入页面不再重复拉取全量卡密/订单/兑换码
    if (cards.value.length > 0) {
      message.success('验证成功（已加载本地缓存，点「刷新」可获取最新数据）');
    } else {
      message.success('验证成功');
      loadCards();
    }
  } catch (e) {
    adminError.value = `网络错误：${e.message}`;
  } finally {
    verifying.value = false;
  }
};

/**
 * 批量生成卡密
 */
const generateCards = async () => {
  generating.value = true;
  try {
    const resp = await fetch(`${WORKER_BASE}/api/card/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Password': adminPassword.value,
      },
      body: JSON.stringify({ count: generateCount.value }),
    });
    const data = await resp.json();

    if (data.success) {
      generatedKeys.value = data.keys;
      message.success(`成功生成 ${data.count} 个卡密`);
      // 刷新列表
      await loadCards();
    } else {
      message.error(data.error || '生成失败');
    }
  } catch (e) {
    message.error(`网络错误：${e.message}`);
  } finally {
    generating.value = false;
  }
};

/**
 * 加载卡密列表
 * 旧版卡密没有 KV metadata：服务端每轮最多回填 400 张并返回 metaPending，
 * 这里循环拉取直到全部补齐，避免只显示一部分卡密、搜索也搜不到。
 */
const syncingList = ref(false);
const loadCards = async () => {
  loading.value = true;
  syncingList.value = false;
  let pending = 0;
  let offset = 0;
  let rounds = 0;
  // 旧卡按 offset 分页返回，这里按 cardKey 合并多轮结果
  const merged = new Map();
  try {
    do {
      const resp = await fetch(`${WORKER_BASE}/api/card/list?offset=${offset}`, {
        headers: { 'X-Admin-Password': adminPassword.value },
      });
      const data = await resp.json();

      if (!data.success) {
        message.error(data.error || '加载失败');
        return;
      }
      for (const card of data.cards || []) merged.set(card.cardKey, card);
      cards.value = [...merged.values()];
      cardsCacheAt.value = new Date().toISOString();
      pending = data.metaPending || 0;
      offset = data.nextOffset || 0;
      rounds++;
      syncingList.value = pending > 0;
    } while (pending > 0 && rounds < 40);

    if (pending > 0) {
      message.warning(`还有 ${pending} 张历史卡待同步，请稍后点击刷新继续`);
    }

    // 删除/刷新后当前页可能越界，回退到第一页避免空页
    if (currentPage.value > Math.max(1, Math.ceil(cards.value.length / pageSize.value))) {
      currentPage.value = 1;
    }
    loadOrders();
  } catch (e) {
    message.error(`网络错误：${e.message}`);
  } finally {
    loading.value = false;
    syncingList.value = false;
  }
};

// 一键固化历史卡有效期：分批调用回填端点（补「今天+30」免费月），直到全部处理完
const backfilling = ref(false);
const backfillFreeMonth = async () => {
  backfilling.value = true;
  let cursor = null;
  let totalFixed = 0;
  let totalScanned = 0;
  let batches = 0;
  try {
    while (true) {
      const resp = await fetch(`${WORKER_BASE}/api/card/admin/backfill-free-month`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Password': adminPassword.value,
        },
        body: JSON.stringify({ cursor, limit: 300 }),
      });
      const data = await resp.json();
      if (!data.success) {
        message.error(data.error || '回填失败');
        break;
      }
      totalFixed += data.fixed || 0;
      totalScanned += data.scanned || 0;
      batches++;
      cursor = data.nextCursor;
      if (data.complete || !cursor) break;
      if (batches > 200) break; // 安全上限，避免异常死循环
    }
    message.success(`回填完成：扫描 ${totalScanned} 张，修复 ${totalFixed} 张`);
    await loadCards();
  } catch (e) {
    message.error(`网络错误：${e.message}`);
  } finally {
    backfilling.value = false;
  }
};

/**
 * 重置卡密
 */
const resetCard = async (cardKey) => {
  actionLoading.value = cardKey;
  try {
    const resp = await fetch(`${WORKER_BASE}/api/card/delete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Password': adminPassword.value,
      },
      body: JSON.stringify({ targetCardKey: cardKey, action: 'reset' }),
    });
    const data = await resp.json();

    if (data.success) {
      message.success('卡密已重置');
      await loadCards();
    } else {
      message.error(data.error || '重置失败');
    }
  } catch (e) {
    message.error(`网络错误：${e.message}`);
  } finally {
    actionLoading.value = '';
  }
};

/**
 * 删除卡密
 */
const deleteCard = async (cardKey) => {
  if (!confirm(`确定要删除卡密 ${cardKey} 吗？`)) return;

  actionLoading.value = cardKey;
  try {
    const resp = await fetch(`${WORKER_BASE}/api/card/delete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Password': adminPassword.value,
      },
      body: JSON.stringify({ targetCardKey: cardKey, action: 'delete' }),
    });
    const data = await resp.json();

    if (data.success) {
      message.success('卡密已删除');
      // 本地移除即可，无需重新拉取全量列表
      cards.value = cards.value.filter(c => c.cardKey !== cardKey);
    } else {
      message.error(data.error || '删除失败');
    }
  } catch (e) {
    message.error(`网络错误：${e.message}`);
  } finally {
    actionLoading.value = '';
  }
};

// 续费更新服务（运营授权模式：管理员为指定卡密延长更新服务）
const showRenewModal = ref(false);
const renewTarget = ref('');
const renewing = ref(false);

const openRenew = (cardKey) => {
  renewTarget.value = cardKey;
  showRenewModal.value = true;
};

const confirmRenew = (plan) => {
  renewCard(renewTarget.value, plan);
};

const renewCard = async (cardKey, plan) => {
  renewing.value = true;
  try {
    const resp = await fetch(`${WORKER_BASE}/api/card/update-service/grant`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Password': adminPassword.value,
      },
      body: JSON.stringify({ targetCardKey: cardKey, plan }),
    });
    const data = await resp.json();
    if (data.success) {
      message.success(`续费成功，更新服务到期：${formatDate(data.updateServiceExpireAt)}`);
      showRenewModal.value = false;
      patchCardExpire(renewTarget.value, data.updateServiceExpireAt);
      // 续费属于数据变更：本地先更新界面，再后台拉取最新列表
      loadCards();
    } else {
      message.error(data.error || '续费失败');
    }
  } catch (e) {
    message.error(`网络错误：${e.message}`);
  } finally {
    renewing.value = false;
  }
};

// 仅更新指定卡密在列表中的到期时间，避免整表重新拉取
const patchCardExpire = (cardKey, updateServiceExpireAt) => {
  const idx = cards.value.findIndex(c => c.cardKey === cardKey);
  if (idx !== -1) {
    cards.value[idx] = { ...cards.value[idx], updateServiceExpireAt };
  }
};

// 重置有效期（管理员：以今天为基准设置指定时长，直接覆盖原到期时间，可改短）
const showResetModal = ref(false);
const resetTarget = ref('');
const resetDays = ref(30);
const resettingExpire = ref('');

const openResetExpire = (cardKey) => {
  resetTarget.value = cardKey;
  resetDays.value = 30;
  showResetModal.value = true;
};

const confirmResetExpire = async () => {
  const days = Number(resetDays.value);
  if (!(days > 0)) {
    message.warning('请输入有效的天数');
    return;
  }
  resettingExpire.value = resetTarget.value;
  try {
    const resp = await fetch(`${WORKER_BASE}/api/card/update-service/set-expire`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Password': adminPassword.value,
      },
      body: JSON.stringify({ targetCardKey: resetTarget.value, days }),
    });
    const data = await resp.json();
    if (data.success) {
      message.success(`已重置，更新服务到期：${formatDate(data.updateServiceExpireAt)}`);
      showResetModal.value = false;
      patchCardExpire(resetTarget.value, data.updateServiceExpireAt);
      // 重置属于数据变更：本地先更新界面，再后台拉取最新列表
      loadCards();
    } else {
      message.error(data.error || '重置失败');
    }
  } catch (e) {
    message.error(`网络错误：${e.message}`);
  } finally {
    resettingExpire.value = '';
  }
};

// 支付订单确认（运营核对收款 → 一键确认自动续费）
const orders = useLocalStorage('xyzw_card_manager_orders_v1', []);
const ordersLoading = ref(false);
const confirmingOrderId = ref('');

const loadOrders = async () => {
  ordersLoading.value = true;
  try {
    const resp = await fetch(`${WORKER_BASE}/api/card/update-service/orders/list`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Password': adminPassword.value,
      },
      body: JSON.stringify({}),
    });
    const data = await resp.json();
    if (data.success) {
      orders.value = data.orders || [];
      loadRedeemCodes();
    } else {
      message.error(data.error || '加载订单失败');
    }
  } catch (e) {
    message.error(`网络错误：${e.message}`);
  } finally {
    ordersLoading.value = false;
  }
};

const confirmOrder = async (orderId) => {
  confirmingOrderId.value = orderId;
  try {
    const resp = await fetch(`${WORKER_BASE}/api/card/update-service/order/confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Password': adminPassword.value,
      },
      body: JSON.stringify({ orderId }),
    });
    const data = await resp.json();
    if (data.success) {
      message.success(`订单已确认，${data.cardKey} 续费成功，新到期：${formatDate(data.updateServiceExpireAt)}`);
      await loadOrders();
      await loadCards();
    } else {
      message.error(data.error || '确认失败');
    }
  } catch (e) {
    message.error(`网络错误：${e.message}`);
  } finally {
    confirmingOrderId.value = '';
  }
};

// 删除订单（仅删除订单记录，不影响已续费的卡密）
const deletingOrderId = ref('');

const deleteOrder = async (orderId) => {
  deletingOrderId.value = orderId;
  try {
    const resp = await fetch(`${WORKER_BASE}/api/card/update-service/order/delete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Password': adminPassword.value,
      },
      body: JSON.stringify({ orderId }),
    });
    const data = await resp.json();
    if (data.success) {
      message.success('订单已删除');
      await loadOrders();
    } else {
      message.error(data.error || '删除失败');
    }
  } catch (e) {
    message.error(`网络错误：${e.message}`);
  } finally {
    deletingOrderId.value = '';
  }
};

// 续费兑换码管理（方案A：运营发码 → 用户凭码自动续期）
const redeemCodes = useLocalStorage('xyzw_card_manager_redeem_codes_v1', []);
const redeemLoading = ref(false);
const generatingCodes = ref(false);
const deletingCode = ref('');
const codeGenPlan = ref('month');
// 档位文案：permanent = 永久卡（兑换后「更新服务到期」固定到 2999-12-01）
const planLabel = (plan) => plan === 'permanent' ? '永久卡' : plan === 'year' ? '年付 ¥20' : '月付 ¥2';
const planShortLabel = (plan) => plan === 'permanent' ? '永久' : plan === 'year' ? '年付' : '月付';
const codeGenCount = ref(1);
const lastGeneratedCodes = ref([]); // 本批生成的兑换码，供「复制全部」

// 兑换码列表搜索 + 排序 + 分页（与卡密列表一致）
const redeemSearchText = ref('');
// 兑换码排序
const redeemSortField = ref(''); // code|plan|status|usedBy|usedAt|createdAt
const redeemSortAsc = ref(true);
const toggleRedeemSort = (field) => {
  if (redeemSortField.value === field) {
    redeemSortAsc.value = !redeemSortAsc.value;
  } else {
    redeemSortField.value = field;
    redeemSortAsc.value = true;
  }
};
// 状态排序权重：未使用(0) < 已使用(1) < 已作废(2)
const redeemStatusOrder = (c) => (c?.invalidated ? 2 : c?.used ? 1 : 0);

const filteredRedeemCodes = computed(() => {
  const q = (redeemSearchText.value || '').trim().toLowerCase();
  let list = redeemCodes.value;
  if (q) {
    list = list.filter((c) => {
      const plan = planLabel(c.plan);
      const status = redeemStatusText(c);
      return [c.code, plan, status, c.usedBy, c.createdAt, c.usedAt, c.invalidatedAt]
        .filter(Boolean)
        .some(v => String(v).toLowerCase().includes(q));
    });
  }
  const result = list.slice();
  if (redeemSortField.value) {
    const cmpMap = {
      code: (a, b) => (a.code || '').localeCompare(b.code || ''),
      plan: (a, b) => (a.plan || '').localeCompare(b.plan || ''),
      status: (a, b) => redeemStatusOrder(a) - redeemStatusOrder(b),
      usedBy: (a, b) => (a.usedBy || '').localeCompare(b.usedBy || ''),
      usedAt: (a, b) => (a.usedAt || a.invalidatedAt || '').localeCompare(b.usedAt || b.invalidatedAt || ''),
      createdAt: (a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''),
    }[redeemSortField.value];
    if (cmpMap) {
      result.sort(redeemSortAsc.value ? cmpMap : (a, b) => -cmpMap(a, b));
    }
  }
  return result;
});

// 兑换码状态文案 / 样式：作废 > 已使用 > 未使用
const redeemStatusText = (c) => {
  if (c?.invalidated) return '已作废';
  if (c?.used) return '已使用';
  return '未使用';
};
const redeemStatusClass = (c) => {
  if (c?.invalidated) return 'rc-invalid';
  if (c?.used) return 'expire-active';
  return 'expire-expired';
};

// 使用 / 作废情况统计（按当前筛选结果）
const redeemStats = computed(() => {
  const list = filteredRedeemCodes.value;
  return {
    total: list.length,
    unused: list.filter((c) => !c.used && !c.invalidated).length,
    used: list.filter((c) => c.used && !c.invalidated).length,
    invalidated: list.filter((c) => c.invalidated).length,
  };
});

const redeemPage = ref(1);
const redeemPageSize = ref(20);
const pagedRedeemCodes = computed(() => {
  const start = (redeemPage.value - 1) * redeemPageSize.value;
  return filteredRedeemCodes.value.slice(start, start + redeemPageSize.value);
});
watch([redeemSearchText, redeemSortField], () => { redeemPage.value = 1; });
const onRedeemPageChange = (page) => { redeemPage.value = page; };
const onRedeemPageSizeChange = (size) => { redeemPageSize.value = size; redeemPage.value = 1; };

const copyAllRedeemCodes = () => {
  const text = lastGeneratedCodes.value.join('\n');
  navigator.clipboard.writeText(text)
    .then(() => message.success('已复制全部'))
    .catch(() => message.error('复制失败'));
};

// 按档位复制「未使用」的兑换码（只复制兑换码本身，一行一个）
const copyCodesByPlan = (plan) => {
  const label = planShortLabel(plan);
  const list = filteredRedeemCodes.value.filter((c) => c.plan === plan && !c.used && !c.invalidated);
  if (!list.length) {
    message.warning(`当前列表没有可用的${label}兑换码`);
    return;
  }
  const text = list.map(c => c.code).join('\n');
  navigator.clipboard.writeText(text)
    .then(() => message.success(`已复制 ${list.length} 个${label}兑换码`))
    .catch(() => message.error('复制失败'));
};

// 全部作废（分批调用批量接口，规避 Cloudflare 单次请求子请求上限）
const invalidatingAll = ref(false);
const invalidateAllCodes = async () => {
  // 只作废未使用的码：已使用/已作废的保留记录，不重复处理
  const codes = filteredRedeemCodes.value
    .filter(c => !c.used && !c.invalidated)
    .map(c => c.code);
  if (!codes.length) {
    message.warning('暂无兑换码');
    return;
  }
  invalidatingAll.value = true;
  let done = 0;
  try {
    for (let i = 0; i < codes.length; i += 25) {
      const batch = codes.slice(i, i + 25);
      const resp = await fetch(`${WORKER_BASE}/api/card/update-service/redeem-codes/delete-batch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Password': adminPassword.value,
        },
        body: JSON.stringify({ codes: batch }),
      });
      const data = await resp.json();
      if (!data.success) throw new Error(data.error || '作废失败');
      done += batch.length;
    }
    lastGeneratedCodes.value = [];
    message.success(`已作废 ${done} 个兑换码`);
    await loadRedeemCodes();
  } catch (e) {
    message.error(`作废中断：${e.message}`);
    await loadRedeemCodes();
  } finally {
    invalidatingAll.value = false;
  }
};

const loadRedeemCodes = async () => {
  redeemLoading.value = true;
  try {
    const resp = await fetch(`${WORKER_BASE}/api/card/update-service/redeem-codes/list`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Password': adminPassword.value,
      },
      body: JSON.stringify({}),
    });
    const data = await resp.json();
    if (data.success) {
      redeemCodes.value = data.codes || [];
      // 作废/生成后当前页可能越界，回退到有效页
      const maxPage = Math.max(1, Math.ceil(filteredRedeemCodes.value.length / redeemPageSize.value));
      if (redeemPage.value > maxPage) redeemPage.value = maxPage;
    } else {
      message.error(data.error || '加载兑换码失败');
    }
  } catch (e) {
    message.error(`网络错误：${e.message}`);
  } finally {
    redeemLoading.value = false;
  }
};

const generateRedeemCodes = async () => {
  // 后端单次最多 50 个（Cloudflare 子请求限制），前端每批 25 个串行调用，合计最多 100 个
  const total = Math.min(Math.max(Number(codeGenCount.value) || 1, 1), 100);
  const BATCH = 25;
  generatingCodes.value = true;
  const allCodes = [];
  try {
    for (let offset = 0; offset < total; offset += BATCH) {
      const batch = Math.min(BATCH, total - offset);
      const resp = await fetch(`${WORKER_BASE}/api/card/update-service/redeem-codes/generate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Password': adminPassword.value,
        },
        body: JSON.stringify({ plan: codeGenPlan.value, count: batch }),
      });
      const data = await resp.json();
      if (!data.success) throw new Error(data.error || '生成失败');
      allCodes.push(...data.codes);
    }
    lastGeneratedCodes.value = allCodes;
    message.success(`已生成 ${allCodes.length} 个${planShortLabel(codeGenPlan.value)}兑换码（90 天内有效）`);
    await loadRedeemCodes();
  } catch (e) {
    if (allCodes.length) {
      lastGeneratedCodes.value = allCodes;
      message.warning(`已生成 ${allCodes.length} 个后中断：${e.message}`);
    } else {
      message.error(`生成失败：${e.message}`);
    }
    await loadRedeemCodes();
  } finally {
    generatingCodes.value = false;
  }
};

const deleteRedeemCode = async (code) => {
  deletingCode.value = code;
  try {
    const resp = await fetch(`${WORKER_BASE}/api/card/update-service/redeem-codes/delete`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Password': adminPassword.value,
      },
      body: JSON.stringify({ code }),
    });
    const data = await resp.json();
    if (data.success) {
      message.success('兑换码已作废');
      await loadRedeemCodes();
    } else {
      message.error(data.error || '作废失败');
    }
  } catch (e) {
    message.error(`网络错误：${e.message}`);
  } finally {
    deletingCode.value = '';
  }
};

/** 点击完整设备码：按该设备码筛选，便于查看同一设备绑定的所有卡密 */
const filterByDevice = (deviceId) => {
  if (!deviceId) return;
  searchText.value = deviceId;
  currentPage.value = 1;
  message.info('已按该设备码筛选');
};

const copyText = (text) => {
  navigator.clipboard.writeText(text)
    .then(() => message.success('已复制'))
    .catch(() => message.error('复制失败'));
};

/**
 * 复制单个卡密
 */
const copyKey = (key) => {
  navigator.clipboard.writeText(key).then(() => {
    message.success('已复制');
  }).catch(() => {
    message.error('复制失败');
  });
};

/**
 * 复制全部卡密
 */
const copyAllKeys = () => {
  const text = generatedKeys.value.join('\n');
  navigator.clipboard.writeText(text).then(() => {
    message.success('已复制全部');
  }).catch(() => {
    message.error('复制失败');
  });
};

/**
 * 格式化日期
 */
const formatDate = (dateStr) => {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

</script>

<style scoped>
.card-manager-page {
  max-width: 1400px;
  width: 100%;
  margin: 0 auto;
  padding: 24px 32px 40px;
  box-sizing: border-box;
}

.page-header {
  margin-bottom: 24px;
}

.page-header h1 {
  font-size: 24px;
  margin: 0 0 4px;
}

.page-desc {
  color: #999;
  font-size: 14px;
  margin: 0;
}

/* 管理员登录卡片 */
.admin-login-card {
  background: #fff;
  border-radius: 12px;
  padding: 24px;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.08);
}

.admin-login-card h3 {
  margin: 0 0 16px;
  font-size: 16px;
}

.password-input-row {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
}

.password-input-row .n-input {
  flex: 1;
  min-width: 160px;
}

.admin-error {
  color: #ff4d4f;
  font-size: 13px;
  margin-top: 8px;
}

/* 管理面板 */
.admin-panel {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.action-card,
.cards-list-card,
.orders-card {
  background: #fff;
  border-radius: 12px;
  padding: 20px;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.08);
}

.action-card h3,
.list-header h3 {
  margin: 0 0 12px;
  font-size: 16px;
}

.generate-row {
  display: flex;
  gap: 12px;
  align-items: center;
  flex-wrap: wrap;
}

/* 生成结果 */
.generated-keys {
  margin-top: 16px;
  background: #f6f8fa;
  border-radius: 8px;
  padding: 12px;
}

.keys-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
  font-size: 13px;
  color: #666;
  gap: 8px;
  flex-wrap: wrap;
}

.keys-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.key-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 6px 10px;
  background: #fff;
  border-radius: 6px;
  cursor: pointer;
  transition: background 0.2s;
  gap: 8px;
  word-break: break-all;
}

.key-item:hover {
  background: #e8f4fd;
}

.key-item code {
  font-family: 'Courier New', monospace;
  font-size: 14px;
  font-weight: 500;
  color: #333;
  letter-spacing: 1px;
}

/* 卡密列表 */
.list-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
  gap: 12px;
  flex-wrap: wrap;
}

.list-header h3 {
  flex-shrink: 0;
}

.sync-hint {
  margin-left: 8px;
  font-size: 12px;
  font-weight: normal;
  color: #f0a020;
}

.list-header-actions {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
  flex: 1;
  justify-content: flex-end;
}

.list-header-actions .n-input {
  flex: 1;
  max-width: 260px;
  min-width: 140px;
}

.empty-state {
  text-align: center;
  padding: 32px;
  color: #999;
  font-size: 14px;
}

/* 滚动容器：长列表固定高度纵向滚动，窄屏横向滚动 */
.cards-table-wrap {
  max-height: 62vh;
  overflow: auto;
  border: 1px solid #f0f0f0;
  border-radius: 8px;
  padding: 0 12px;
}

.cards-table {
  font-size: 13px;
  min-width: 940px;
}

.table-header {
  display: flex;
  padding: 10px 0;
  border-bottom: 2px solid #f0f0f0;
  font-weight: 600;
  color: #666;
  position: sticky;
  top: 0;
  background: #fff;
  z-index: 2;
}

/* 可排序列 */
.sortable {
  cursor: pointer;
  user-select: none;
  transition: color 0.2s;
}

.sortable:hover {
  color: var(--primary-color, #2080f0);
}

.sort-active {
  color: var(--primary-color, #2080f0);
}

.sort-icon {
  font-size: 12px;
  margin-left: 2px;
  opacity: 0.6;
}

.table-row {
  display: flex;
  padding: 10px 0;
  border-bottom: 1px solid #f5f5f5;
  align-items: center;
}

.table-row:last-child {
  border-bottom: none;
}

.table-row {
  transition: background 0.15s;
}

.table-row:hover {
  background: rgba(32, 128, 240, 0.045);
}

html.dark .table-row:hover,
html[data-theme="dark"] .table-row:hover {
  background: rgba(255, 255, 255, 0.05);
}

.col-index {
  flex: 0 0 36px;
  width: 36px;
  text-align: center;
  font-size: 12px;
  color: #999;
}

.col-key {
  flex: 1.8;
  min-width: 0;
}

.col-status {
  flex: 0.7;
}

.col-time {
  flex: 1;
  font-size: 12px;
  color: #999;
  white-space: nowrap;
}

.col-device {
  flex: 1.7;
  font-size: 11px;
  min-width: 180px;
  padding-right: 6px;
}

.col-action {
  flex: 1.35;
  display: grid;
  grid-template-columns: repeat(2, minmax(64px, 1fr));
  gap: 4px 6px;
  align-items: center;
  justify-items: stretch;
}

.col-action .n-button {
  width: 100%;
  white-space: nowrap;
}

.card-key-code {
  font-family: 'Courier New', monospace;
  font-size: 13px;
  background: #f5f5f5;
  padding: 2px 6px;
  border-radius: 4px;
  letter-spacing: 0.5px;
  word-break: break-all;
}

.device-id-full {
  display: flex;
  align-items: flex-start;
  gap: 4px;
  min-width: 0;
}

.device-id-code {
  flex: 1;
  min-width: 0;
  font-family: 'Courier New', monospace;
  font-size: 11px;
  line-height: 1.35;
  color: #444;
  word-break: break-all;
  white-space: normal;
  user-select: all;
  cursor: pointer;
}

.device-id-code:hover {
  color: #2080f0;
  text-decoration: underline;
}

.device-id-full .n-button {
  flex-shrink: 0;
}

html.dark .device-id-code,
html[data-theme="dark"] .device-id-code {
  color: #ccc;
}

html.dark .device-id-code:hover,
html[data-theme="dark"] .device-id-code:hover {
  color: #70c0e8;
}

.text-muted {
  color: #ccc;
}

.col-expire {
  flex: 1.1;
  font-size: 12px;
  white-space: nowrap;
}

.expire-active {
  color: #18a058;
}

.expire-expired {
  color: #e0a800;
}

/* 续费弹窗 */
.renew-modal-mask {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
}

.renew-modal {
  background: #fff;
  border-radius: 12px;
  padding: 24px;
  width: 380px;
  max-width: 90vw;
}

html.dark .renew-modal,
html[data-theme="dark"] .renew-modal {
  background: #1f1f1f;
}

.renew-modal h3 {
  margin: 0 0 12px;
}

.renew-target {
  font-size: 13px;
  color: #666;
  margin: 4px 0;
  word-break: break-all;
}

.renew-target code {
  background: #f5f5f5;
  padding: 2px 6px;
  border-radius: 4px;
}

html.dark .renew-target code,
html[data-theme="dark"] .renew-target code {
  background: rgba(255, 255, 255, 0.1);
}

.renew-price {
  font-size: 13px;
  color: #666;
  margin: 8px 0 16px;
}

.renew-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

/* 重置有效期弹窗内容 */
.reset-expire-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin: 8px 0 16px;
}

.reset-presets {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.reset-custom {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: #666;
  flex-wrap: wrap;
}

/* 深色主题 */
html.dark .admin-login-card,
html.dark .action-card,
html.dark .cards-list-card,
html.dark .orders-card,
html[data-theme="dark"] .admin-login-card,
html[data-theme="dark"] .action-card,
html[data-theme="dark"] .cards-list-card,
html[data-theme="dark"] .orders-card {
  background: rgba(255, 255, 255, 0.08);
}

/* 支付订单确认 */
.orders-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
}

.orders-header h3 {
  margin: 0;
}

.redeem-generate {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.redeem-search-row {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.redeem-search-row .n-input {
  flex: 1;
  max-width: 340px;
  min-width: 180px;
}

/* 兑换码使用 / 作废统计 */
.redeem-stats {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  font-size: 13px;
  color: #666;
}
.redeem-stats .rs-item b { font-size: 14px; }
.redeem-stats .rs-unused b { color: #e0a800; }
.redeem-stats .rs-used b { color: #18a058; }
.redeem-stats .rs-invalid b { color: #d03050; }

.orders-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.order-index {
  color: #999;
  font-size: 12px;
  width: 24px;
  flex-shrink: 0;
  text-align: right;
}

/* 兑换码列表表格（与卡密列表一致的规整布局） */
.rc-table-wrap {
  max-height: 62vh;
  overflow: auto;
  border: 1px solid #f0f0f0;
  border-radius: 8px;
  padding: 0 12px;
}

.rc-table {
  min-width: 1000px;
  font-size: 13px;
}

.rc-header {
  display: flex;
  padding: 10px 0;
  border-bottom: 2px solid #f0f0f0;
  font-weight: 600;
  color: #666;
  position: sticky;
  top: 0;
  background: #fff;
  z-index: 2;
}

.rc-row {
  display: flex;
  align-items: center;
  padding: 10px 0;
  border-bottom: 1px solid #f5f5f5;
}

.rc-index { flex: 0.4; }
.rc-code { flex: 1.7; min-width: 0; }
.rc-plan { flex: 0.9; }
.rc-status { flex: 0.8; font-weight: 600; }
.rc-usedby { flex: 1.3; min-width: 0; word-break: break-all; }
.rc-time { flex: 1.2; color: #999; font-size: 12px; white-space: nowrap; }
.rc-status.rc-invalid { color: #d03050; }
.rc-done { font-size: 12px; color: #999; }
.rc-action {
  flex: 1.2;
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 6px;
}

html.dark .rc-header,
html[data-theme="dark"] .rc-header {
  background: #1f1f1f;
  border-bottom-color: rgba(255, 255, 255, 0.1);
}

html.dark .rc-row,
html[data-theme="dark"] .rc-row {
  border-bottom-color: rgba(255, 255, 255, 0.05);
}

@media (max-width: 768px) {
  .rc-table-wrap { max-height: none; border: none; padding: 0; }
  .rc-table { min-width: 0; }
  .rc-header { display: none; }
  .rc-row {
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
    padding: 10px 0;
    border-bottom: 2px solid #f0f0f0;
  }
  .rc-row > span {
    flex: none;
    width: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .rc-row > span::before {
    font-weight: 600;
    color: #666;
    width: 60px;
    flex-shrink: 0;
  }
  .rc-index::before { content: "序号"; }
  .rc-code::before { content: "兑换码"; }
  .rc-plan::before { content: "档位"; }
  .rc-status::before { content: "状态"; }
  .rc-usedby::before { content: "使用卡密"; }
  .rc-time::before { content: "创建时间"; }
  .rc-time-used::before { content: "使用/作废时间"; }
  .rc-action::before { content: "操作"; }
  .rc-action { justify-content: flex-start; }
}

.orders-empty {
  text-align: center;
  color: #999;
  font-size: 14px;
  padding: 16px;
}

.orders-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.order-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  background: #fafafa;
  border-radius: 8px;
  font-size: 13px;
  flex-wrap: wrap;
}

.order-id { font-family: monospace; color: #666; }
.order-key { font-family: 'Courier New', monospace; font-weight: 600; }
.order-plan { color: #2080f0; }
.order-amount { font-weight: 700; color: #d03050; }
.order-time { color: #999; font-size: 12px; }
.order-status.paid { color: #18a058; font-weight: 600; }
.order-status.pending { color: #e0a800; font-weight: 600; }

html.dark .order-item,
html[data-theme="dark"] .order-item {
  background: rgba(255, 255, 255, 0.06);
}

html.dark .generated-keys,
html[data-theme="dark"] .generated-keys {
  background: rgba(255, 255, 255, 0.05);
}

html.dark .key-item,
html[data-theme="dark"] .key-item {
  background: rgba(255, 255, 255, 0.05);
}

html.dark .key-item:hover,
html[data-theme="dark"] .key-item:hover {
  background: rgba(255, 255, 255, 0.1);
}

html.dark .card-key-code,
html[data-theme="dark"] .card-key-code {
  background: rgba(255, 255, 255, 0.1);
}

html.dark .table-header,
html[data-theme="dark"] .table-header {
  border-bottom-color: rgba(255, 255, 255, 0.1);
  background: #1f1f1f;
}

/* 分页栏 */
.pagination-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 16px;
  flex-wrap: wrap;
  gap: 8px;
}

.page-info {
  font-size: 13px;
  color: #999;
}

html.dark .table-row,
html[data-theme="dark"] .table-row {
  border-bottom-color: rgba(255, 255, 255, 0.05);
}

/* 移动端响应式适配 */
@media (max-width: 768px) {
  .card-manager-page {
    padding: 12px;
  }

  .admin-login-card,
  .action-card,
  .cards-list-card {
    padding: 16px;
    border-radius: 10px;
  }

  .page-header h1 {
    font-size: 20px;
  }

  .password-input-row,
  .generate-row {
    flex-direction: column;
    align-items: stretch;
  }

  .password-input-row .n-input,
  .generate-row .n-input-number,
  .generate-row .n-button {
    width: 100% !important;
  }

  .list-header {
    flex-direction: column;
    align-items: flex-start;
  }

  .list-header-actions {
    width: 100%;
    justify-content: flex-start;
  }

  .list-header-actions .n-input {
    max-width: none;
    width: 100%;
    flex: 1;
  }

  /* 表格改为卡片式布局 */
  .table-header {
    display: none;
  }

  .cards-table-wrap {
    max-height: none;
    border: none;
    padding: 0;
  }

  .cards-table {
    min-width: 0;
  }

  .pagination-bar {
    flex-direction: column;
    align-items: stretch;
  }

  .table-row {
    flex-direction: column;
    align-items: stretch;
    padding: 12px;
    margin-bottom: 8px;
    background: #fafafa;
    border-radius: 8px;
    border-bottom: none;
    gap: 8px;
  }

  .table-row:last-child {
    margin-bottom: 0;
  }

  .col-index,
  .col-key,
  .col-status,
  .col-time,
  .col-device,
  .col-action {
    flex: none;
    width: 100%;
    text-align: left;
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .col-index::before {
    content: "#";
    font-weight: 600;
    color: #666;
    width: 60px;
    flex-shrink: 0;
  }

  .col-key::before {
    content: "卡密";
    font-weight: 600;
    color: #666;
    width: 60px;
    flex-shrink: 0;
  }

  .col-status::before {
    content: "状态";
    font-weight: 600;
    color: #666;
    width: 60px;
    flex-shrink: 0;
  }

  .col-time::before {
    content: "创建时间";
    font-weight: 600;
    color: #666;
    width: 60px;
    flex-shrink: 0;
  }

  .col-device::before {
    content: "绑定设备码";
    font-weight: 600;
    color: #666;
    width: 60px;
    flex-shrink: 0;
  }

  .col-expire::before {
    content: "更新服务到期";
    font-weight: 600;
    color: #666;
    width: 60px;
    flex-shrink: 0;
  }

  .col-action {
    justify-content: flex-end;
    margin-top: 4px;
    padding-top: 8px;
    border-top: 1px solid #eee;
  }

  .col-action .n-button {
    width: auto;
    flex: 1;
  }

  .col-action::before {
    content: none;
  }

  .card-key-code {
    flex: 1;
  }

  .col-device {
    min-width: 0;
  }

  .device-id-full {
    flex: 1;
    min-width: 0;
  }

  .device-id-code {
    flex: 1;
  }

  html.dark .table-row,
  html[data-theme="dark"] .table-row {
    background: rgba(255, 255, 255, 0.04);
  }

  html.dark .col-action,
  html[data-theme="dark"] .col-action {
    border-top-color: rgba(255, 255, 255, 0.1);
  }
}
</style>
