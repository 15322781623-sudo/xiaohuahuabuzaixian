<template>
  <div class="status-card consume-activity-card">
    <!-- 顶栏 -->
    <div class="ca-header">
      <div class="ca-header-left">
        <span class="ca-icon">🎯</span>
        <span class="ca-title">消耗活动</span>
        <n-tag :type="runningTag.type" size="tiny" :bordered="false">{{ runningTag.text }}</n-tag>
        <n-select
          v-model:value="currentTokenId"
          :options="tokenOptions"
          filterable
          clearable
          size="tiny"
          style="width: 180px; margin-left: 6px"
          placeholder="🔍 搜索并切换账号..."
          @update:value="handleTokenSwitch"
        />
      </div>
      <div class="ca-header-right">
        <span class="ca-delay">
          延迟
          <n-input-number
            v-model:value="globalDelay"
            :min="50" :max="30000" :step="50"
            size="tiny"
            style="width: 70px"
            :show-button="false"
            :formatter="(v) => v >= 1000 ? (v / 1000) + 's' : v + 'ms'"
            :parser="(v) => { const n = parseFloat(v); return isNaN(n) ? 50 : (v.includes('s') && !v.includes('ms') ? n * 1000 : n); }"
          />
        </span>
        <n-button size="tiny" @click="refreshData" :loading="isRefreshing">刷新</n-button>
      </div>
    </div>

    <!-- 活动进度 -->
    <div class="ca-progress-grid">
      <div v-for="item in progressList" :key="item.id" class="ca-progress-cell">
        <div class="cell-top">
          <span class="cell-name">{{ item.name }}</span>
          <span class="cell-nums">
            <b :class="{ done: item.isCompleted }">{{ formatNum(item.current) }}</b>
            <span class="cell-sep">/</span>
            {{ formatNum(item.nextTarget) }}
          </span>
        </div>
        <n-progress
          type="line" :height="3" :percentage="calcPercentage(item)" :show-indicator="false"
          :color="item.isCompleted ? '#52c41a' : '#1890ff'" rail-color="rgba(0,0,0,0.05)"
        />
      </div>
    </div>
    <div v-if="!hasActivityData" class="ca-empty">暂无消耗活动数据</div>

    <!-- 主体双列：资源消耗 | 自动完成 -->
    <div class="ca-main">
      <!-- 左列：资源消耗 -->
      <div class="ca-main-left">
        <div class="ca-section-title">资源消耗</div>
        <div class="ca-table">
          <!-- 宝箱 -->
          <div class="ca-table-row">
            <span class="col-type">📦 宝箱</span>
            <div class="col-stock">
              <span v-for="(cnt, id) in resourceCounts.chests" :key="id" class="stock-item">
                {{ chestNames[id] }}<b>{{ formatNum(cnt) }}</b>
              </span>
            </div>
            <div class="col-ctrl">
              <n-select v-model:value="chestType" :options="chestTypeOptions" size="tiny" style="width: 80px" />
              <n-input-number v-model:value="chestQty" :min="10" :max="99999" :step="10" size="tiny" style="width: 65px" :show-button="false" />
              <n-button size="tiny" type="primary" :disabled="isRunning" :loading="runningType==='chest'" @click="executeConsume('chest')">开箱</n-button>
            </div>
          </div>
          <!-- 钓鱼 -->
          <div class="ca-table-row">
            <span class="col-type">🎣 钓鱼</span>
            <div class="col-stock">
              <span v-for="(cnt, id) in resourceCounts.fishing" :key="id" class="stock-item">
                {{ fishingNames[id] }}<b>{{ formatNum(cnt) }}</b>
              </span>
            </div>
            <div class="col-ctrl">
              <n-select v-model:value="fishType" :options="fishTypeOptions" size="tiny" style="width: 80px" />
              <n-input-number v-model:value="fishQty" :min="10" :max="99999" :step="10" size="tiny" style="width: 65px" :show-button="false" />
              <n-button size="tiny" type="primary" :disabled="isRunning" :loading="runningType==='fishing'" @click="executeConsume('fishing')">钓鱼</n-button>
            </div>
          </div>
          <!-- 招募 -->
          <div class="ca-table-row">
            <span class="col-type">📜 招募</span>
            <div class="col-stock">
              <span class="stock-item">招募令<b>{{ formatNum(resourceCounts.recruit[1001]) }}</b></span>
            </div>
            <div class="col-ctrl">
              <n-input-number v-model:value="recruitQty" :min="10" :max="99999" :step="10" size="tiny" style="width: 65px" :show-button="false" />
              <n-button size="tiny" type="primary" :disabled="isRunning" :loading="runningType==='recruit'" @click="executeConsume('recruit')">招募</n-button>
              <n-button size="tiny" quaternary type="warning" :disabled="isRunning||autoRunning" @click="executeAutoRecruit">自动</n-button>
            </div>
          </div>
          <!-- 火把 -->
          <div class="ca-table-row">
            <span class="col-type">🔥 火把</span>
            <div class="col-stock">
              <span v-for="(cnt, id) in resourceCounts.torch" :key="id" class="stock-item">
                {{ torchNames[id] }}<b>{{ formatNum(cnt) }}</b>
              </span>
            </div>
            <div class="col-ctrl">
              <n-select v-model:value="torchType" :options="torchTypeOptions" size="tiny" style="width: 80px" />
              <n-input-number v-model:value="torchQty" :min="10" :max="99999" :step="10" size="tiny" style="width: 65px" :show-button="false" />
              <n-button size="tiny" type="primary" :disabled="isRunning" :loading="runningType==='torch'" @click="executeConsume('torch')">消耗</n-button>
            </div>
          </div>
          <!-- 金砖 -->
          <div class="ca-table-row">
            <span class="col-type">💎 金砖</span>
            <div class="col-stock">
              <span class="stock-item">金砖<b>{{ formatNum(goldBrickCount) }}</b></span>
              <span v-if="goldTierTarget > 0" class="stock-item" style="color: #1890ff;">差<b>{{ formatNum(goldTierGap) }}</b></span>
            </div>
            <div class="col-ctrl">
              <n-select v-model:value="goldTierTarget" :options="[{label:'选择档位',value:0}, ...goldTierOptions]" size="tiny" style="width: 120px" />
              <n-input-number v-model:value="goldBuyQty" :min="1" :max="99999" :step="1" size="tiny" style="width: 55px" :show-button="false" />
              <span class="gold-cost" :class="{ 'over-budget': goldBuyCost > goldBrickCount }">
                {{ formatNum(goldBuyCost) }}💎
              </span>
              <n-button size="tiny" type="primary" :disabled="isRunning || goldBuyQty <= 0" :loading="runningType==='goldBuyRod'" @click="executeGoldBuy('store_rod')">鱼竿</n-button>
            </div>
          </div>
          <!-- 活动金道具 -->
          <div class="ca-table-row">
            <span class="col-type">🟡 活动金道具</span>
            <div class="col-stock">
              <span class="stock-item">金道具<b>{{ formatNum(itemCount(goldItemId)) }}</b></span>
              <n-input-number v-model:value="goldItemId" :min="1" :max="999999" size="tiny" style="width: 80px" :show-button="false" placeholder="道具ID" />
              <n-select
                v-model:value="goldItemId"
                :options="consumeItemIdOptions"
                size="tiny"
                style="width: 96px"
                placeholder="记录"
                :disabled="consumeItemIdHistory.length === 0"
              />
            </div>
            <div class="col-ctrl">
              <n-button size="tiny" secondary :disabled="isRunning" @click="saveCurrentItemIdToHistory(goldItemId)" title="把当前道具ID保存到记录">存</n-button>
            </div>
          </div>
          <!-- 使用消耗道具 -->
          <div class="ca-table-row">
            <span class="col-type">🎁 消耗道具</span>
            <div class="col-stock">
              <span class="stock-item">道具<b>{{ formatNum(itemCount(consumeItemId)) }}</b></span>
              <n-input-number v-model:value="consumeItemId" :min="1" :max="999999" size="tiny" style="width: 80px" :show-button="false" placeholder="道具ID" />
              <n-input-number v-model:value="consumeItemQty" :min="0" :max="99999" size="tiny" style="width: 68px" :show-button="false" placeholder="0=全部" />
              <n-select
                v-model:value="consumeItemId"
                :options="consumeItemIdOptions"
                size="tiny"
                style="width: 96px"
                placeholder="记录"
                :disabled="consumeItemIdHistory.length === 0"
              />
            </div>
            <div class="col-ctrl">
              <n-button size="tiny" secondary :disabled="isRunning" @click="saveCurrentItemIdToHistory" title="把当前道具ID保存到记录">存</n-button>
              <n-button size="tiny" type="primary" :disabled="isRunning" :loading="runningType==='useActivityItem'" @click="executeUseActivityItem">使用</n-button>
            </div>
          </div>
          <!-- 领取消耗奖励 -->
          <div class="ca-table-row">
            <span class="col-type">🏅 领取奖励</span>
            <div class="col-stock">
            </div>
            <div class="col-ctrl">
              <n-button size="tiny" type="success" :disabled="isRunning" :loading="runningType==='claimFreeItem'" @click="executeClaimFreeItem">免费道具</n-button>
              <n-button size="tiny" type="warning" :disabled="isRunning" :loading="runningType==='claimTaskRewards'" @click="executeClaimTaskRewards">档位奖励</n-button>
              <n-tooltip trigger="hover">
                <template #trigger>
                  <span style="display:inline-flex;align-items:center;gap:3px;font-size:11px;color:#888;cursor:help">
                    🏅 里程碑 <n-switch v-model:value="runMilestoneMain" size="small" />
                  </span>
                </template>
                勾选后领取档位/自动完成时一并领取里程碑进度奖励（默认不执行）
              </n-tooltip>
            </div>
          </div>
          <!-- 消耗助威道具 -->
          <div class="ca-table-row">
            <span class="col-type">🥁 消耗助威道具</span>
            <div class="col-stock">
              <span class="stock-item">道具<b>{{ formatNum(itemCount(cheerItemId)) }}</b></span>
              <n-input-number v-model:value="cheerItemId" :min="1" :max="999999" size="tiny" style="width: 80px" :show-button="false" placeholder="道具ID" />
              <n-input-number v-model:value="cheerQty" :min="0" :max="99999" :step="100" size="tiny" style="width: 65px" :show-button="false" placeholder="0=全部" />
              <n-select
                v-model:value="cheerItemId"
                :options="consumeItemIdOptions"
                size="tiny"
                style="width: 96px"
                placeholder="记录"
                :disabled="consumeItemIdHistory.length === 0"
              />
            </div>
            <div class="col-ctrl">
              <n-button size="tiny" secondary :disabled="isRunning" @click="saveCurrentItemIdToHistory(cheerItemId)" title="把当前道具ID保存到记录">存</n-button>
              <n-button size="tiny" type="primary" :disabled="isRunning" :loading="runningType==='autumnUseItem'" @click="executeAutumnUseItem">助威</n-button>
            </div>
          </div>
          <!-- 兑换购买 -->
          <div class="ca-table-row">
            <span class="col-type">🏪 兑换商店</span>
            <div class="col-stock">
            </div>
            <div class="col-ctrl">
              <n-button size="tiny" type="info" :disabled="isRunning" :loading="runningType==='activityExchange'" @click="openExchangeModal">兑换购买</n-button>
            </div>
          </div>
        </div>
        <!-- 宝箱积分（紧凑内嵌） -->
        <div v-if="chestPointData" class="ca-points-inline">
          <span class="pts-label">宝箱积分</span>
          <span v-for="mode in pointModes" :key="mode.key" class="pts-chip">
            {{ mode.label }} <b>{{ formatNum(mode.data.finalPoints) }}</b>分
          </span>
          <span class="pts-next" v-if="chestPointData.nextReward.remaining > 0">
            {{ chestPointData.nextReward.label }} {{ chestPointData.nextReward.progress }}/{{ chestPointData.nextReward.value }}
          </span>
        </div>
      </div>

      <!-- 右列：扫描+自动完成 -->
      <div class="ca-main-right">
        <!-- 达标扫描（紧凑） -->
        <div class="ca-scan-compact">
          <div class="ca-scan-head">
            <span class="ca-section-title" style="margin-bottom:0">达标扫描</span>
            <n-button size="tiny" type="primary" @click="scanQualifiedMembers" :loading="isScanning" :disabled="isRunning || autoRunning">
              {{ isScanning ? '...' : '🔍 扫描' }}
            </n-button>
            <n-tag v-if="scanResults.length > 0" :type="scanQualifiedIds.length > 0 ? 'success' : 'default'" size="tiny" :bordered="false">
              {{ scanQualifiedIds.length }}/{{ scanResults.length }}
            </n-tag>
            <n-button size="tiny" type="info" @click="showMemberProgressModal = true" :loading="isQueryingMembers">
              📊 成员进度
            </n-button>
          </div>
          <!-- 达标条件输入 -->
          <div class="ca-scan-targets">
            <span class="target-item">📜<n-input-number v-model:value="scanTargets.recruit" :min="0" :max="99999" :step="100" size="tiny" style="width:72px" :show-button="false" /></span>
            <span class="target-item">📦<n-input-number v-model:value="scanTargets.chestPts" :min="0" :max="999999" :step="1000" size="tiny" style="width:80px" :show-button="false" /></span>
            <span class="target-item">🎣<n-input-number v-model:value="scanTargets.fish" :min="0" :max="9999" :step="50" size="tiny" style="width:68px" :show-button="false" /></span>
          </div>
          <div v-if="qualifiedResults.length > 0" class="ca-scan-list">
            <div v-for="r in qualifiedResults" :key="r.id" class="scan-chip ok">
              <span class="scan-chip-name">{{ r.name }}</span>
            </div>
          </div>
          <div v-else-if="scanResults.length > 0" class="ca-empty-sm">暂无达标成员</div>
        </div>

        <!-- 自动完成 -->
        <div class="ca-auto-compact">
          <div class="ca-section-title">
            自动完成
            <n-tag v-if="autoRunning" :type="autoPaused ? 'warning' : 'success'" size="tiny" :bordered="false">
              {{ autoPaused ? '已暂停' : '运行中' }}
            </n-tag>
            <span style="margin-left:auto;display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:normal;color:#888">
              🎁 使用道具 <n-switch v-model:value="autoUseActivityItem" size="small" />
              🏅 里程碑 <n-switch v-model:value="runMilestoneMain" size="small" />
            </span>
          </div>
          <!-- 多选成员 -->
          <div class="ca-member-bar">
            <n-button size="small" quaternary @click="toggleAllTokens">{{ isAllSelected ? '取消全选' : '全选' }}</n-button>
            <span class="member-count">{{ selectedTokenIds.length }}/{{ displayTokens.length }}</span>
            <span v-if="scanQualifiedIds.length > 0" class="member-excluded">-{{ scanQualifiedIds.length }}达标</span>
            <n-input
              v-model:value="memberSearch"
              size="small"
              placeholder="搜索成员..."
              clearable
              style="width: 130px; margin-left: auto"
            />
          </div>
          <div class="ca-member-list" v-if="filteredDisplayTokens.length > 0">
            <label v-for="t in filteredDisplayTokens" :key="t.id" class="member-chip" :class="{ active: selectedTokenIds.includes(t.id) }">
              <input type="checkbox" :value="t.id" v-model="selectedTokenIds" />
              <span class="chip-name">{{ t.name || t.server }}</span>
            </label>
          </div>
          <div v-else-if="memberSearch && displayTokens.length > 0" class="ca-empty-sm">无匹配成员</div>
          <div v-if="autoRunning" class="ca-auto-step">{{ autoStep }}</div>
          <div v-if="!autoRunning && autoPlan?.details?.length" class="ca-auto-plan">
            <div v-for="(d, i) in autoPlan.details" :key="i" class="plan-line">{{ d }}</div>
          </div>
          <div class="ca-auto-row">
            <span class="fish-target-label">🎣</span>
            <n-select v-model:value="fishTargetType" :options="fishTargetTypeOptions" size="tiny" style="width: 78px" />
            <n-input-number
              v-model:value="fishTarget"
              :min="0" :max="1750" :step="50"
              size="tiny"
              style="width: 75px"
              :show-button="false"
            />
            <span v-if="fishCurrent > 0" class="fish-current">{{ fishCurrent }}</span>
            <span class="fish-target-label">💎</span>
            <n-select v-model:value="autoGoldTierTarget" :options="[{label:'选择档位',value:0}, ...goldTierOptions]" size="tiny" style="width: 130px" />
            <span v-if="autoGoldTierTarget > 0 && goldBrickCurrent > 0" class="fish-current" style="color: #1890ff;">{{ formatNum(goldBrickCurrent) }}</span>
            <template v-if="!autoRunning">
              <n-button size="tiny" type="primary" @click="executeAutoComplete">🚀 一键完成</n-button>
            </template>
            <template v-else>
              <n-button size="tiny" :type="autoPaused ? 'primary' : 'warning'" @click="togglePause">
                {{ autoPaused ? '▶' : '⏸' }}
              </n-button>
              <n-button size="tiny" type="error" @click="stopAuto">⏹</n-button>
            </template>
          </div>
        </div>
      </div>
    </div>

    <!-- 执行日志 -->
    <div class="ca-section ca-section-log">
      <div class="ca-section-title">执行日志</div>
      <div class="ca-log" ref="logAreaRef" @scroll="onLogScroll">
        <div v-if="logs.length === 0" class="ca-empty-sm">暂无日志</div>
        <div v-for="(log, i) in logs" :key="i" class="ca-log-line" :class="log.type">
          <span class="log-t">{{ log.time?.slice(11, 19) }}</span>
          <span class="log-m">{{ log.message }}</span>
        </div>
      </div>
    </div>

    <!-- 兑换商店多选弹窗 -->
    <n-modal v-model:show="showExchangeModal" preset="card" title="消耗活动兑换商店" style="width: 90%; max-width: 500px">
      <div style="margin-bottom: 12px; font-size: 13px; color: #666;">
        选择要购买的商品，购买后自动领取里程碑进度奖励：
        <span v-if="exchangeShopSource === 'game'" style="color:#18a058;">（商品ID = 商店activityId + 序号，已按本期活动生成）</span>
        <span v-else style="color:#d03050;">（未识别到兑换商店ID，请先刷新活动数据）</span>
      </div>
      <n-grid :cols="2" :x-gap="8" :y-gap="6">
        <n-grid-item v-for="item in exchangeGoodsList" :key="item.goodsId || item.suffix || item.name">
          <div style="display: flex; align-items: center; gap: 6px;">
            <n-checkbox v-model:checked="item.checked" size="small">
              <span style="font-size: 12px;">{{ item.name }}<span v-if="item.goodsId" style="color:#999;font-size:11px;"> ({{ item.goodsId }})</span></span>
            </n-checkbox>
            <n-input-number
              v-if="item.maxCount > 1"
              v-model:value="item.quantity"
              :min="0" :max="item.maxCount"
              :disabled="!item.checked"
              size="tiny"
              style="width: 65px"
              placeholder="0=全部"
            />
            <n-tag v-else size="tiny" type="info" :bordered="false" style="font-size: 10px;">x1</n-tag>
          </div>
        </n-grid-item>
      </n-grid>
      <div style="margin-top: 10px; font-size: 11px; color: #999;">
        已选 {{ exchangeGoodsList.filter(i => i.checked).length }} 个商品
      </div>
      <n-checkbox v-model:checked="runMilestone" size="small" style="margin-top: 8px;">
        <span style="font-size: 12px;">启动执行里程碑逻辑（勾选后购买完成自动领取里程碑进度奖励）</span>
      </n-checkbox>
      <div style="margin-top: 14px; text-align: right; display: flex; gap: 8px; justify-content: flex-end;">
        <n-button size="small" @click="showExchangeModal = false">取消</n-button>
        <n-button size="small" type="primary" :disabled="isRunning || exchangeGoodsList.filter(i => i.checked).length === 0" @click="executeActivityExchange">开始购买</n-button>
      </div>
    </n-modal>

    <!-- 玄武商店多选购买弹窗 -->
    <n-modal v-model:show="showXuanwuShopModal" preset="card" title="凤仪活动商店兑换购买" style="width: 90%; max-width: 480px">
      <div style="margin-bottom: 12px; font-size: 13px; color: #666;">
        选择要购买的商品（商店第一层 + 宝库彩玉），限购次数内可自由设置数量：
      </div>
      <n-grid :cols="1" :y-gap="6">
        <n-grid-item v-for="item in xuanwuShopGoods" :key="item.goodsId">
          <div style="display: flex; align-items: center; gap: 8px;">
            <n-checkbox v-model:checked="item.checked" size="small">
              <span style="font-size: 12px;">{{ item.name }} <span style="color:#999;font-size:11px;">限购{{ item.maxCount }}</span></span>
            </n-checkbox>
            <n-input-number
              v-if="item.maxCount > 1"
              v-model:value="item.quantity"
              :min="1" :max="item.maxCount"
              :disabled="!item.checked"
              size="tiny"
              style="width: 70px"
            />
            <n-tag v-else size="tiny" type="info" :bordered="false" style="font-size: 10px;">x1</n-tag>
          </div>
        </n-grid-item>
      </n-grid>
      <div style="margin-top: 10px; font-size: 11px; color: #999;">
        已选 {{ xuanwuShopGoods.filter(i => i.checked).length }} 个商品
      </div>
      <div style="margin-top: 14px; text-align: right; display: flex; gap: 8px; justify-content: flex-end;">
        <n-button size="small" @click="showXuanwuShopModal = false">取消</n-button>
        <n-button size="small" type="primary" :disabled="isRunning || xuanwuShopGoods.filter(i => i.checked).length === 0" @click="executeXuanwuShopBuy">开始购买</n-button>
      </div>
    </n-modal>

    <!-- 成员进度弹窗 -->
    <n-modal
      v-model:show="showMemberProgressModal"
      preset="card"
      title="成员消耗活动进度"
      style="width: 95%; max-width: 1100px"
      :segmented="{ content: true }"
    >
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:12px;flex-wrap:wrap">
        <n-button size="small" type="primary" :loading="isQueryingMembers" @click="queryAllMembersProgress">
          {{ isQueryingMembers ? `查询中 ${queryProgress.current}/${queryProgress.total}` : '🔍 刷新查询' }}
        </n-button>
        <span v-if="memberProgressList.length > 0" style="font-size:12px;color:#888">共 {{ filteredMemberProgressList.length }} 个成员</span>
        <n-button size="small" :loading="exportingImage" @click="exportMemberImage">🖼️ 导出图片</n-button>
        <n-button size="small" :loading="exportingDoc" @click="exportMemberDocument">📄 导出文档</n-button>
        <n-input v-model:value="memberFilterKeyword" size="small" placeholder="搜索成员..." clearable style="width:160px;margin-left:auto" />
      </div>
      <div v-if="memberProgressList.length === 0 && !isQueryingMembers" style="text-align:center;padding:24px;color:#999;font-size:13px">
        点击上方「刷新查询」获取所有成员消耗活动进度
      </div>
      <n-data-table
        v-else
        :columns="memberProgressColumns"
        :data="filteredMemberProgressList"
        :bordered="true"
        :single-line="false"
        size="small"
        :max-height="480"
        :scroll-x="900"
      />
    </n-modal>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch, nextTick, h } from 'vue';
import { useMessage } from 'naive-ui';
// html2canvas 改为按需动态 import（体积大且仅在导出图片时需要）
// xlsx 改为在 exportMemberDocument 内动态 import（体积大且仅导出时需要）
import { downloadCanvasAsImage, downloadFile } from '@/utils/imageExport';
import { useTokenStore } from '@/stores/tokenStore';
import { gameTokens } from '@/stores/tokenStore';
import ConsumeActivityManager, {
  resolveConsumeActivityIds,
  resolveExchangeShop,
  resolveExchangeGoodsId,
  resolveMilestoneActivityId,
  getTaskMap,
  isMilestoneSkipError,
  isMilestoneNotReachedError,
  MILESTONE_CLAIM_MAX_TIMES,
  EXCHANGE_GOODS_FALLBACK,
} from '@/utils/consumeActivityManager';
import {
  claimXuanwuRewards,
  buyXuanwuShopGoods,
  DEFAULT_XUANWU_CLAIM_TYPES,
  XUANWU_CLAIM_TYPE_LABELS,
  XUANWU_CLAIM_TYPE_OPTIONS,
  XUANWU_SHOP_GOODS,
} from '@/utils/xuanwuActivity';
import { SINGLE_ACCOUNT_DELAY_MULTIPLIER } from '@/utils/batch/delayManager';
import { proxyEnabled, proxyDirectFirst, isProxied, switchRouteFor400340 } from '@/utils/proxyPool.js';
import { addTaskRecord, finishTaskRecord } from '@/utils/taskRecords';

/** 玄武领取步骤间隔的兜底值（卡片未配置「全局延迟」时使用） */
const XUANWU_STEP_DELAY_FALLBACK = 200;

/**
 * 玄武领取步骤间隔：跟随卡片「全局延迟」设置，不再写死 200ms；
 * 卡片天然是单账号场景，因此「⚙️ 高级配置 → 单账号加速」开启时按倍率缩短（与批量路径同一口径）
 */
const resolveXuanwuStepDelay = () => {
  const base = Number(globalDelay.value) > 0 ? Number(globalDelay.value) : XUANWU_STEP_DELAY_FALLBACK;
  let bs = {};
  try {
    bs = JSON.parse(localStorage.getItem('batchSettings') || '{}') || {};
  } catch (e) {
    bs = {};
  }
  if (bs.singleAccountSpeedUp === false) return base;
  const mult = Number(bs.singleAccountMultiplier) > 0
    ? Number(bs.singleAccountMultiplier)
    : SINGLE_ACCOUNT_DELAY_MULTIPLIER;
  return Math.max(50, Math.round(base * mult));
};

/** 档位/里程碑领取步骤间隔的上限（与批量任务「领取消耗活动道具」同一口径） */
const CLAIM_STEP_DELAY_CAP = 150;

/**
 * 档位奖励（1~100 档）与里程碑领取的步骤间隔：
 * 一次请求只领一档，属于轻量高频操作，间隔封顶 150ms；
 * 卡片「延迟」调得比 150ms 更小时跟随用户设置（调大也不会把 100 档拖成几分钟）
 */
const resolveClaimStepDelay = () => {
  const base = Number(globalDelay.value) > 0 ? Number(globalDelay.value) : CLAIM_STEP_DELAY_CAP;
  return Math.min(CLAIM_STEP_DELAY_CAP, Math.max(50, Math.round(base)));
};

// 玄武活动领取项勾选（多选，执行时只跑勾选的项）—— 实际声明与持久化见下方 localStorage 段
const xuanwuClaimOptions = XUANWU_CLAIM_TYPE_OPTIONS;

// ====== 玄武商店购买（商店第一层 + 宝库彩玉，统一走 activity_exchange）======
const showXuanwuShopModal = ref(false);
const xuanwuShopGoods = ref(XUANWU_SHOP_GOODS.map((g) => ({
  goodsId: g.goodsId,
  name: g.name,
  maxCount: g.maxCount,
  checked: false,
  quantity: g.defaultCount,
})));

const executeXuanwuShopBuy = async () => {
  if (!tokenStore.selectedToken) { message.warning('请先选择Token'); return; }
  const buyItems = xuanwuShopGoods.value
    .filter((i) => i.checked)
    .map((i) => ({ goodsId: i.goodsId, quantity: i.quantity }));
  if (buyItems.length === 0) { message.warning('请至少选择一个商品'); return; }

  const tokenId = tokenStore.selectedToken.id;
  showXuanwuShopModal.value = false;
  isRunning.value = true;
  runningType.value = 'xuanwuShopBuy';

  try {
    addLog(`🛒 开始凤仪活动商店兑换购买（${buyItems.length} 个商品）...`, 'info');
    const stepDelay = resolveXuanwuStepDelay();
    const stat = await buyXuanwuShopGoods({
      tokenStore,
      tokenId,
      delayMs: stepDelay,
      goods: buyItems,
      addLog: (msg, type) => addLog(msg, type || 'info'),
    });
    message.success(`凤仪活动商店兑换完成: 成功${stat.bought}件，跳过${stat.skipped}件，失败${stat.failed}件`);
    // 刷新数据
    await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
    await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 5000);
  } catch (err) {
    addLog(`❌ 凤仪活动商店兑换失败: ${err.message}`, 'error');
    message.error(`失败: ${err.message}`);
  } finally {
    isRunning.value = false;
    runningType.value = null;
  }
};

const props = defineProps({
  activeSection: { type: String, default: '' },
});

const tokenStore = useTokenStore();
const message = useMessage();

// 初始化管理器
const manager = new ConsumeActivityManager();
const userId = 'default';

// 状态
const isRunning = ref(false);
const runningType = ref(null);
const isRefreshing = ref(false);
const globalDelay = ref(manager.config.globalDelay);
const logs = ref([]);

// ====== 账号切换 ======
const currentTokenId = computed({
  get: () => tokenStore.selectedTokenId || null,
  set: () => {} // 由 handleTokenSwitch 处理
});
const tokenOptions = computed(() => {
  return (gameTokens.value || []).map((t) => ({
    label: t.name || t.server || t.id.slice(0, 8),
    value: t.id,
  }));
});
const handleTokenSwitch = (tokenId) => {
  if (!tokenId || tokenId === tokenStore.selectedTokenId) return;
  tokenStore.selectToken(tokenId);
};

// ====== localStorage 持久化 ======
const LS_SCAN_KEY = 'consume_scan_results';
const LS_SELECT_KEY = 'consume_selected_token_ids';       // 旧版（全局）
const LS_SELECT_MAP_KEY = 'consume_selected_token_map';   // 新版（按账号）
const loadLS = (key, fallback) => {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
};
const saveLS = (key, val) => { try { localStorage.setItem(key, JSON.stringify(val)); } catch {} };

// 全局延迟（声明在 loadLS 之前，这里补齐持久化）
const LS_GLOBAL_DELAY_KEY = 'consume_global_delay';
const savedGlobalDelay = loadLS(LS_GLOBAL_DELAY_KEY, null);
if (savedGlobalDelay !== null && Number.isFinite(Number(savedGlobalDelay))) {
  globalDelay.value = Number(savedGlobalDelay);
}
watch(globalDelay, (v) => saveLS(LS_GLOBAL_DELAY_KEY, v));

// 玄武商店勾选与购买数量（含商品ID，便于商品列表更新后仍能还原）
const LS_XUANWU_SHOP_KEY = 'consume_xuanwu_shop';
const savedXuanwu = loadLS(LS_XUANWU_SHOP_KEY, null);
if (Array.isArray(savedXuanwu)) {
  const savedMap = new Map(savedXuanwu.map((g) => [Number(g.goodsId), g]));
  xuanwuShopGoods.value = xuanwuShopGoods.value.map((g) => {
    const s = savedMap.get(Number(g.goodsId));
    return s ? { ...g, checked: !!s.checked, quantity: Number(s.quantity) || g.quantity } : g;
  });
}
watch(xuanwuShopGoods, (v) => saveLS(LS_XUANWU_SHOP_KEY, v.map((g) => ({
  goodsId: g.goodsId, checked: g.checked, quantity: g.quantity,
}))), { deep: true });

// 玄武领取项勾选
const xuanwuClaimTypes = ref([]);
{
  const saved = loadLS('consume_xuanwu_claim_types', null);
  xuanwuClaimTypes.value = Array.isArray(saved) && saved.length > 0
    ? saved
    : [...DEFAULT_XUANWU_CLAIM_TYPES];
}
watch(xuanwuClaimTypes, (v) => saveLS('consume_xuanwu_claim_types', v), { deep: true });

// 多选成员 —— 按当前账号分别存储
const selectMap = ref(loadLS(LS_SELECT_MAP_KEY, {}));  // { [accountId]: [selectedIds] }
// 迁移旧版全局数据（一次性）
if (Object.keys(selectMap.value).length === 0) {
  const legacy = loadLS(LS_SELECT_KEY, []);
  if (Array.isArray(legacy) && legacy.length > 0) {
    const curId = tokenStore.selectedTokenId || '';
    if (curId) selectMap.value[curId] = legacy;
    saveLS(LS_SELECT_MAP_KEY, selectMap.value);
  }
  try { localStorage.removeItem(LS_SELECT_KEY); } catch {}
}
const currentAccountId = computed(() => tokenStore.selectedTokenId || '');
const selectedTokenIds = computed({
  get: () => selectMap.value[currentAccountId.value] || [],
  set: (ids) => {
    selectMap.value[currentAccountId.value] = ids;
    saveLS(LS_SELECT_MAP_KEY, selectMap.value);
  }
});
// 切换账号时自动同步成员勾选（selectMap 是响应式的，computed 会自动更新）
const allTokens = computed(() => gameTokens.value || []);
// 成员搜索关键词
const memberSearch = ref('');
// 排除达标成员后的可选列表
const displayTokens = computed(() => allTokens.value.filter(t => !scanQualifiedIds.value.includes(t.id)));
// 搜索过滤后的成员列表
const filteredDisplayTokens = computed(() => {
  const kw = memberSearch.value.trim().toLowerCase();
  if (!kw) return displayTokens.value;
  return displayTokens.value.filter(t => {
    const name = (t.name || t.server || t.id).toLowerCase();
    return name.includes(kw);
  });
});
const isAllSelected = computed(() => displayTokens.value.length > 0 && selectedTokenIds.value.length === displayTokens.value.length);
const toggleAllTokens = () => {
  if (isAllSelected.value) {
    selectedTokenIds.value = [];
  } else {
    selectedTokenIds.value = displayTokens.value.map(t => t.id);
  }
};
// 初始化默认选中当前选中的Token（仅当该账号无保存数据时）
watch(() => tokenStore.selectedToken, (t) => {
  if (t && (!selectMap.value[t.id] || selectMap.value[t.id].length === 0)) {
    selectMap.value[t.id] = [t.id];
    saveLS(LS_SELECT_MAP_KEY, selectMap.value);
  }
}, { immediate: true });

// 输入项持久化：所有手动填写/选择的值都存 localStorage，退出重开保留上次输入
const persistedNum = (key, fallback) => {
  const raw = loadLS(key, null);
  if (raw === null) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
};
const watchPersist = (r, key) => watch(r, (v) => saveLS(key, v));

// 消耗类型选择
const chestType = ref(persistedNum('consume_chest_type', 2001));
watchPersist(chestType, 'consume_chest_type');
const chestQty = ref(persistedNum('consume_chest_qty', 100));
watchPersist(chestQty, 'consume_chest_qty');
const fishType = ref(persistedNum('consume_fish_type', 1));
watchPersist(fishType, 'consume_fish_type');
const fishQty = ref(persistedNum('consume_fish_qty', 100));
watchPersist(fishQty, 'consume_fish_qty');
const fishTarget = ref(persistedNum('consume_fish_target', 1250));
watchPersist(fishTarget, 'consume_fish_target'); // 钓鱼目标消耗值
const fishTargetType = ref(persistedNum('consume_fish_target_type', 1));
watchPersist(fishTargetType, 'consume_fish_target_type'); // 钓鱼目标类型：1=普通鱼竿，2=黄金鱼竿（默认普通，避免误耗黄金鱼竿）
const fishTargetTypeOptions = [
  { label: '普通鱼竿', value: 1 },
  { label: '黄金鱼竿', value: 2 },
];
const recruitQty = ref(persistedNum('consume_recruit_qty', 100));
watchPersist(recruitQty, 'consume_recruit_qty');
const torchType = ref(persistedNum('consume_torch_type', 1008));
watchPersist(torchType, 'consume_torch_type');
const torchQty = ref(persistedNum('consume_torch_qty', 100));
watchPersist(torchQty, 'consume_torch_qty');
const cheerQty = ref(persistedNum('consume_cheer_qty', 0));
watchPersist(cheerQty, 'consume_cheer_qty'); // 消耗助威道具数量，0=全部使用

// 金砖购买
const goldBuyQty = ref(persistedNum('consume_gold_buy_qty', 1));
watchPersist(goldBuyQty, 'consume_gold_buy_qty'); // 购买次数
// 商品单价（金砖）
const GOLD_PRICE = { store_rod: 600 };
// 金砖档位目标（taskId=5）
const GOLD_TIERS = [10000, 20000, 30000, 40000, 50000, 70000, 90000, 110000, 130000, 150000, 180000, 210000, 240000, 270000, 300000, 340000, 380000, 420000, 460000, 500000];
const goldTierOptions = GOLD_TIERS.map((v, i) => ({ label: `档${i + 1} (${v >= 10000 ? (Math.floor(v / 1000) / 10).toFixed(1) + '万' : v})`, value: v }));
const goldTierTarget = ref(persistedNum('consume_gold_tier_target', 0)); // 0=未选择档位（金砖行鱼竿按钮用）
const autoGoldTierTarget = ref(persistedNum('consume_auto_gold_tier_target', 0)); // 自动完成专用金砖档位
watchPersist(autoGoldTierTarget, 'consume_auto_gold_tier_target');
watchPersist(goldTierTarget, 'consume_gold_tier_target');
const autoUseActivityItem = ref(loadLS('consume_auto_use_activity_item', false)); // 一键完成是否使用消耗道具（默认关闭）
watch(autoUseActivityItem, (v) => saveLS('consume_auto_use_activity_item', v));
// 消耗活动主流程是否执行里程碑（默认不勾选；不勾选则不领取里程碑进度奖励）
const runMilestoneMain = ref(loadLS('consume_run_milestone_main', false));
watch(runMilestoneMain, (v) => saveLS('consume_run_milestone_main', !!v));
// 手动输入活动道具ID与使用数量（0=全部使用），本地持久化
const consumeItemId = ref(Number(loadLS('consume_activity_item_id', 5279)) || 5279);
watch(consumeItemId, (v) => saveLS('consume_activity_item_id', Number(v) || 5279));
const consumeItemQty = ref(Number(loadLS('consume_activity_item_qty', 0)) || 0);
watch(consumeItemQty, (v) => saveLS('consume_activity_item_qty', Number(v) || 0));
// 活动金道具ID（默认5280）、消耗助威道具ID（默认5278），均可手动输入并持久化
const goldItemId = ref(Number(loadLS('consume_gold_item_id', 5280)) || 5280);
watch(goldItemId, (v) => saveLS('consume_gold_item_id', Number(v) || 5280));
const cheerItemId = ref(Number(loadLS('consume_cheer_item_id', 5278)) || 5278);
watch(cheerItemId, (v) => saveLS('consume_cheer_item_id', Number(v) || 5278));

// 道具ID历史记录（最多保留 10 条，最新在前）
const CONSUME_ITEM_ID_HISTORY_KEY = 'consume_activity_item_id_history';
const MAX_ITEM_ID_HISTORY = 10;
const consumeItemIdHistory = ref(
  (() => {
    try {
      const raw = loadLS(CONSUME_ITEM_ID_HISTORY_KEY, []);
      const arr = Array.isArray(raw) ? raw : [];
      return arr.map(Number).filter((n) => Number.isFinite(n) && n > 0).slice(0, MAX_ITEM_ID_HISTORY);
    } catch (_) {
      return [];
    }
  })(),
);
const consumeItemIdOptions = computed(() =>
  consumeItemIdHistory.value.map((id) => ({ label: `ID ${id}`, value: id })),
);
const recordItemIdToHistory = (id) => {
  const n = Number(id) || 0;
  if (n <= 0 || consumeItemIdHistory.value.includes(n)) return;
  const next = [n, ...consumeItemIdHistory.value].slice(0, MAX_ITEM_ID_HISTORY);
  consumeItemIdHistory.value = next;
  saveLS(CONSUME_ITEM_ID_HISTORY_KEY, next);
};
const saveCurrentItemIdToHistory = (id) => {
  const cur = Number(id ?? consumeItemId.value) || 0;
  if (cur <= 0) { message.warning('请先填写有效的道具ID'); return; }
  const next = [cur, ...consumeItemIdHistory.value.filter((x) => x !== cur)].slice(0, MAX_ITEM_ID_HISTORY);
  consumeItemIdHistory.value = next;
  saveLS(CONSUME_ITEM_ID_HISTORY_KEY, next);
  message.success(`已保存道具ID ${cur} 到记录`);
};
// goldBrickCurrent / goldTierGap / calcGoldBuyQty 已移至 progressList、resourceCounts 声明之后
// 当前选中商品的预估总金砖消耗
const goldBuyCost = computed(() => {
  return goldBuyQty.value * (GOLD_PRICE.store_rod || 600);
});

// 金砖数量（从身份牌角色信息读取 roleInfo.role.diamond）
const goldBrickCount = computed(() => {
  const role = getTokenRoleData(displayTokenId.value);
  return Number(role?.diamond) || 0;
});

// 日志区域引用
const logAreaRef = ref(null);

// 名称映射
const chestNames = { 2001: '木质', 2002: '青铜', 2003: '黄金', 2004: '铂金', 2005: '钻石' };
const fishingNames = { 1011: '普通鱼竿', 1012: '黄金鱼竿' };
const torchNames = { 1008: '普通火把', 1009: '青铜火把', 1010: '咸神火把' };

// 选项（钻石宝箱 pointRatio=0，不贡献宝箱周积分，所以自动完成宝箱策略不开它，但允许手动选择开箱）
const chestTypeOptions = [
  { label: '木质宝箱', value: 2001 },
  { label: '青铜宝箱', value: 2002 },
  { label: '黄金宝箱', value: 2003 },
  { label: '铂金宝箱', value: 2004 },
  { label: '钻石宝箱', value: 2005 },
];
const fishTypeOptions = [
  { label: '普通鱼竿', value: 1 },
  { label: '黄金鱼竿', value: 2 },
];
const torchTypeOptions = [
  { label: '普通火把', value: 1008 },
  { label: '青铜火把', value: 1009 },
  { label: '咸神火把', value: 1010 },
];
const qtyOptions = [
  { label: '10', value: 10 },
  { label: '50', value: 50 },
  { label: '100', value: 100 },
  { label: '500', value: 500 },
  { label: '1000', value: 1000 },
  { label: '5000', value: 5000 },
];
const recruitQtyOptions = [
  { label: '10', value: 10 },
  { label: '50', value: 50 },
  { label: '100', value: 100 },
  { label: '200', value: 200 },
  { label: '400', value: 400 },
];

// ====== 自动完成 ======
const autoRunning = ref(false);
const autoPaused = ref(false);
const autoStopped = ref(false);
const autoStep = ref('');
const autoPlanDetails = ref([]);

// 运行状态标签
const runningTag = computed(() => {
  if (autoRunning.value) return autoPaused.value
    ? { type: 'warning', text: '已暂停' }
    : { type: 'success', text: '自动中' };
  if (isRunning.value) return { type: 'success', text: '执行中' };
  return { type: 'default', text: '空闲' };
});

// 宝箱优先级（高分优先）
const chestPriority = [
  { id: 2004, points: 50, name: '铂金宝箱' },
  { id: 2003, points: 20, name: '黄金宝箱' },
  { id: 2002, points: 10, name: '青铜宝箱' },
  { id: 2001, points: 1, name: '木质宝箱' },
];

// 获取任务最大目标值
const getMaxTarget = (taskId) => {
  const configs = manager.missionTypes[taskId];
  if (!configs || configs.length === 0) return 0;
  return configs[configs.length - 1].num;
};

// 自动执行计划
const autoPlan = computed(() => {
  if (!hasActivityData.value) return null;
  const plan = [];
  const details = [];
  const rc = resourceCounts.value;

  // 招募 (taskId=1) - 使用最大目标（招募令必须10的倍数）
  const recruitProgress = progressList.value.find(p => p.id === 1);
  if (recruitProgress && !recruitProgress.isCompleted) {
    const maxTarget = getMaxTarget(1);
    const gap = maxTarget - recruitProgress.current;
    const recruitGap = Math.ceil(gap / 10) * 10; // 向上取整到10的倍数，确保达标
    const available = rc.recruit[1001] || 0;
    const recruitAvail = Math.floor(available / 10) * 10;
    const useCount = Math.min(recruitGap, recruitAvail);
    if (useCount > 0) {
      plan.push({ type: 'recruit', qty: useCount, gap, available });
      details.push(`招募: 距满级差 ${gap}（取整${recruitGap}），可用 ${available}，执行 ${useCount}`);
    } else {
      details.push(`招募: 距满级差 ${gap}，可用 ${available}，资源不足`);
    }
  }

  // 宝箱 (taskId=2) - 使用最大目标积分
  const chestProgress = progressList.value.find(p => p.id === 2);
  if (chestProgress && !chestProgress.isCompleted) {
    const maxTarget = getMaxTarget(2);
    const pointGap = maxTarget - chestProgress.current;
    let remainingPoints = pointGap;
    const chestPlan = [];

    for (const chest of chestPriority) {
      if (remainingPoints <= 0) break;
      const available = rc.chests[chest.id] || 0;
      if (available <= 0) continue;
      const availableRound = Math.floor(available / 10) * 10;
      if (availableRound <= 0) continue;
      const needed = Math.ceil(remainingPoints / chest.points);
      // 所有宝箱统一用 floor 向下取整，确保不超额
      const useCount = Math.min(Math.floor(needed / 10) * 10, availableRound);
      if (useCount <= 0) continue;
      chestPlan.push({ typeId: chest.id, name: chest.name, qty: useCount, points: chest.points });
      remainingPoints -= useCount * chest.points;
    }
    // 兆底：剩余 <10 分时，用最小宝箱开10个补齐（不可避免的小额超出）
    if (remainingPoints > 0 && remainingPoints < 10) {
      for (let i = chestPriority.length - 1; i >= 0; i--) {
        const avail = rc.chests[chestPriority[i].id] || 0;
        if (avail >= 10) {
          chestPlan.push({ typeId: chestPriority[i].id, name: chestPriority[i].name, qty: 10, points: chestPriority[i].points });
          remainingPoints -= 10 * chestPriority[i].points;
          break;
        }
      }
    }

    if (chestPlan.length > 0) {
      const totalChests = chestPlan.reduce((s, c) => s + c.qty, 0);
      const totalPts = chestPlan.reduce((s, c) => s + c.qty * c.points, 0);
      plan.push({ type: 'chest', chests: chestPlan, pointGap, totalChests, totalPts });
      details.push(`宝箱: 距满级差 ${formatNum(pointGap)} 分（目标 ${formatNum(maxTarget)}），计划开 ${totalChests} 个 (${formatNum(totalPts)} 分)`);
    } else {
      details.push(`宝箱: 距满级差 ${formatNum(pointGap)} 分，无可用宝箱`);
    }
  }

  // 鱼竿 (taskId=3) - 基于用户设定的目标值
  const fishProgress = progressList.value.find(p => p.id === 3);
  if (fishProgress && !fishProgress.isCompleted) {
    const target = fishTarget.value;
    const current = fishProgress.current;
    const gap = Math.max(0, target - current);
    if (gap > 0) {
      plan.push({ type: 'fishing', qty: gap, target, current, fishType: fishTargetType.value });
      details.push(`钓鱼(${fishTargetType.value === 2 ? '黄金鱼竿' : '普通鱼竿'}): 目标 ${target}，已消耗 ${current}，还需 ${gap}`);
    } else {
      details.push(`钓鱼(${fishTargetType.value === 2 ? '黄金鱼竿' : '普通鱼竿'}): 已达标（已消耗 ${current} ≥ 目标 ${target}）`);
    }
  }

  // 金砖 (taskId=5) - 基于档位目标
  const effectiveGoldTarget = autoGoldTierTarget.value;
  if (effectiveGoldTarget > 0) {
    const goldProgress = progressList.value.find(p => p.id === 5);
    const current = goldProgress?.current || 0;
    const target = effectiveGoldTarget;
    const gap = Math.max(0, target - current);
    if (gap > 0) {
      const unitPrice = GOLD_PRICE.store_rod || 600;
      const rodNeeded = Math.ceil(gap / unitPrice); // 每根鱼竿=600金砖消耗
      const cost = rodNeeded * unitPrice; // 实际金砖消耗
      const balance = goldBrickCount.value;
      const canAfford = balance >= cost;
      plan.push({ type: 'goldRod', qty: rodNeeded, target, current, cost, balance, canAfford });
      const tierIdx = GOLD_TIERS.indexOf(target);
      const tierLabel = tierIdx >= 0 ? `档${tierIdx + 1}` : '';
      details.push(`金砖${tierLabel}: 目标 ${formatNum(target)}，已消耗 ${formatNum(current)}，差 ${formatNum(gap)} 金砖 ≈ ${rodNeeded} 根鱼竿 (${formatNum(cost)}💎)${canAfford ? '' : '（金砖不足，无法购买）'}`);
    } else {
      const tierIdx = GOLD_TIERS.indexOf(target);
      const tierLabel = tierIdx >= 0 ? `档${tierIdx + 1}` : '';
      details.push(`金砖${tierLabel}: 已达标（已消耗 ${formatNum(current)} ≥ ${formatNum(target)}）`);
    }
  }

  return { plan, details };
});

// ====== 400340（服务器限流）换链路 ======
// 代理池的链路切换（直连→代理 / 代理→换出口IP）只在「下次建连」生效，
// 而消耗活动界面执行命令时连接是一直保持的，标记了也不会生效 → 表现为「开了代理仍报 400340」。
// 这里在捕获 400340 后主动断开重连，让新链路立即生效，再重试一次该命令。
const is400340 = (msg) => /400340/.test(String(msg || ''));
const isTimeoutError = (msg) => /请求超时/.test(String(msg || ''));
const isItemNotEnough = (msg) => /400010|物品数量不足/.test(String(msg || ''));

const reconnectForRouteSwitch = async (tokenId, reason = '[400340] 服务器限流') => {
  if (!proxyEnabled?.value) return false; // 代理池未开启，重连也换不了链路
  const token = allTokens.value.find((t) => t.id === tokenId);
  if (!token) return false;
  addLog(`🔀 ${reason}，断开重连以切换链路（经代理 / 更换出口IP）...`, 'warning');
  try {
    tokenStore.closeWebSocketConnection(tokenId);
    await delay(1200);
    await tokenStore.createWebSocketConnection(tokenId, token.token, token.wsUrl);
    if (await waitForConnected(tokenId, 15000)) {
      addLog('✅ 已按新链路重新连接', 'success');
      return true;
    }
  } catch (e) {
    addLog(`❌ 切换链路重连失败: ${e?.message || e}`, 'error');
  }
  addLog('❌ 切换链路后仍未连上', 'error');
  return false;
};

// 代理只在「建连时」生效：开启代理池之前建立的连接仍是直连。
// 自动完成开始前发现账号未走代理，则先重连一次，让本轮消耗真正经代理执行。
const ensureProxyRoute = async (tokenId) => {
  if (!proxyEnabled?.value) return;
  if (proxyDirectFirst?.value) return; // 直连优先模式：默认直连，不做强制切换
  if (isProxied(tokenId)) return;
  const token = allTokens.value.find((t) => t.id === tokenId);
  if (!token) return;
  addLog('🌐 代理池已开启，重连以经代理执行本轮消耗...', 'info');
  try {
    tokenStore.closeWebSocketConnection(tokenId);
    await delay(1200);
    await tokenStore.createWebSocketConnection(tokenId, token.token, token.wsUrl);
    if (await waitForConnected(tokenId, 15000)) {
      addLog(isProxied(tokenId) ? '✅ 已切换为代理链路' : '⚠️ 重连后仍未走代理（检查隧道服务与可用IP）', isProxied(tokenId) ? 'success' : 'warning');
    }
  } catch (e) {
    addLog(`⚠️ 切换代理链路失败: ${e?.message || e}`, 'warning');
  }
};

// 发送命令：遇到 400340 或请求超时，先换链路重连，再重试一次
const sendConsume = async (tokenId, cmd, params = {}, timeout = 15000) => {
  try {
    return await tokenStore.sendMessageWithPromise(tokenId, cmd, params, timeout);
  } catch (e) {
    const msg = e?.message || '';
    if (!is400340(msg) && !isTimeoutError(msg)) throw e;
    // 请求超时没有内部标记，需手动通知代理池切换出口；400340 内部已标记
    if (isTimeoutError(msg)) switchRouteFor400340(tokenId);
    if (!(await reconnectForRouteSwitch(tokenId, isTimeoutError(msg) ? '请求超时' : '[400340] 服务器限流'))) throw e;
    return await tokenStore.sendMessageWithPromise(tokenId, cmd, params, timeout);
  }
};

// 批次执行工具
const executeBatch = async (tokenId, cmd, getParams, totalQty, label) => {
  const batchSize = 10;
  const batches = Math.floor(totalQty / batchSize);
  const remainder = totalQty % batchSize;
  const totalBatches = batches + (remainder > 0 ? 1 : 0);
  addLog(`${label}: 共 ${totalQty} 个，分 ${totalBatches} 批执行（每批 ${batchSize} 个）`);

  let batchIndex = 0;
  for (let i = 0; i < batches; i++) {
    if (autoStopped.value) throw new Error('用户停止');
    while (autoPaused.value) {
      if (autoStopped.value) throw new Error('用户停止');
      await delay(200);
    }
    // 每批前检查连接：批量消耗类命令最容易触发限流掉线，掉线后继续发只会全部超时
    if (!(await ensureAliveDuringAuto(tokenId, { id: tokenId, name: label }))) {
      throw new Error('连接已断开且重连失败');
    }
    batchIndex++;
    await sendConsume(tokenId, cmd, getParams(batchSize), 15000);
    addLog(`${label} 第${batchIndex}/${totalBatches}批: 开 ${batchSize} 个 (已完成 ${(i + 1) * batchSize}/${totalQty})`);
    if (globalDelay.value > 0) await delay(globalDelay.value);
    autoStep.value = `${label} (${(i + 1) * batchSize}/${totalQty})`;
  }
  if (remainder > 0) {
    if (autoStopped.value) throw new Error('用户停止');
    batchIndex++;
    await sendConsume(tokenId, cmd, getParams(remainder), 15000);
    addLog(`${label} 第${batchIndex}/${totalBatches}批: 开 ${remainder} 个 (已完成 ${totalQty}/${totalQty})`);
    autoStep.value = `${label} (${totalQty}/${totalQty})`;
  }
};

const stopAuto = () => {
  autoStopped.value = true;
  autoPaused.value = false;
  addLog('⏹ 用户停止自动执行', 'warning');
};

const togglePause = () => {
  autoPaused.value = !autoPaused.value;
  addLog(autoPaused.value ? '⏸ 暂停自动执行' : '▶ 继续自动执行');
};

// 自动招募（按活动差额）
const executeAutoRecruit = async () => {
  if (!tokenStore.selectedToken) { message.warning('请先选择Token'); return; }
  const tokenId = tokenStore.selectedToken.id;
  const recruitProgress = progressList.value.find(p => p.id === 1);
  if (!recruitProgress || recruitProgress.isCompleted) { message.info('招募任务已完成'); return; }
  const maxTarget = getMaxTarget(1);
  const gap = maxTarget - recruitProgress.current;
  const available = resourceCounts.value.recruit[1001] || 0;
  const useCount = Math.min(Math.ceil(gap / 10) * 10, Math.floor(available / 10) * 10); // 目标向上取整确保达标
  if (useCount <= 0) { message.warning(`招募令不足（需${Math.ceil(gap / 10) * 10}，有${available}）`); return; }
  isRunning.value = true;
  runningType.value = 'recruit';
  addLog(`🤖 自动招募 x${useCount}（差额${gap}）`);
  try {
    await executeBatch(tokenId, 'hero_recruit', (qty) => ({ recruitType: 1, recruitNumber: qty, byClub: false }), useCount, '招募');
    await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
    tokenStore.sendMessage(tokenId, 'activity_get');
    addLog(`✅ 自动招募完成 x${useCount}`, 'success');
    message.success(`自动招募完成 x${useCount}`);
  } catch (err) {
    addLog(`❌ 自动招募失败: ${err.message}`, 'error');
    message.error(`自动招募失败: ${err.message}`);
  } finally {
    isRunning.value = false;
    runningType.value = null;
  }
};

// 金砖购买执行
const executeGoldBuy = async (type) => {
  if (!tokenStore.selectedToken) { message.warning('请先选择Token'); return; }
  const tokenId = tokenStore.selectedToken.id;
  let qty = goldBuyQty.value;
  if (qty <= 0) { message.warning('购买次数必须大于0'); return; }

  // 购买前刷新角色数据，获取最新金砖余额
  const unitPrice = GOLD_PRICE.store_rod || 600;
  try {
    await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
  } catch (e) { /* 使用缓存数据 */ }
  if (qty <= 0) {
    message.warning('购买数量无效');
    return;
  }

  const totalCost = qty * unitPrice;
  const balance = goldBrickCount.value;

  // 购买确认（防止误触）
  const confirmed = window.confirm(`确认购买 ${qty} 次黄金鱼竿？\n预计消耗 ${totalCost} 💎（当前余额 ${balance} 💎）`);
  if (!confirmed) return;

  // 金砖不足时自动降低购买数量
  if (totalCost > balance) {
    const maxQty = Math.floor(balance / unitPrice);
    if (maxQty <= 0) {
      message.error(`金砖不足（需 ${formatNum(totalCost)}，仅有 ${formatNum(balance)}）`);
      addLog(`❌ 金砖不足: 需 ${formatNum(totalCost)} 💎，仅有 ${formatNum(balance)} 💎`, 'error');
      return;
    }
    addLog(`⚠️ 金砖不足（需${formatNum(totalCost)}，有${formatNum(balance)}），自动降至 ${maxQty} 次`, 'warning');
    qty = maxQty;
  }

  let typeName, runningKey;
  switch (type) {
    case 'store_rod':
      typeName = '黄金鱼竿';
      runningKey = 'goldBuyRod';
      break;
    default:
      return;
  }

  const estimatedCost = qty * unitPrice;
  isRunning.value = true;
  runningType.value = runningKey;
  addLog(`💎 开始购买 ${typeName} x${qty}（预计消耗 ${formatNum(estimatedCost)} 💎，余额 ${formatNum(balance)}）`);

  try {
    if (type === 'store_rod') {
      // 黄金鱼竿：system_buyitem 一次性购买
      await tokenStore.sendMessageWithPromise(tokenId, 'system_buyitem', { itemId: 1012, buyNum: qty }, 8000);
      addLog(`💎 ${typeName} x${qty} 购买成功`);
    }

    // 刷新数据
    await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
    await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 5000);
    const actualCost = qty * unitPrice;
    addLog(`✅ ${typeName} 购买完成，消耗 ${formatNum(actualCost)} 💎`, 'success');
    message.success(`${typeName} 购买完成 (x${qty})，消耗 ${formatNum(actualCost)} 💎`);
  } catch (err) {
    addLog(`❌ ${typeName} 购买异常: ${err.message}`, 'error');
    message.error(`${typeName} 购买失败: ${err.message}`);
  } finally {
    isRunning.value = false;
    runningType.value = null;
  }
};

// 计算当前宝箱开箱计划（内部工具函数）
// 规则：所有宝箱只能开10的倍数
// 策略：铂金/黄金/青铜/木质均用 floor 向下取整，避免超额；不足部分由下一轮循环补齐
const calcChestPlan = (pointGap, excludeIds = null) => {
  const rc = resourceCounts.value;
  let remaining = pointGap;
  const plan = [];
  for (const chest of chestPriority) {
    if (remaining <= 0) break;
    if (excludeIds && excludeIds.has(chest.id)) continue; // 已确认数量不足，本轮计划里排除
    // 木质宝箱仅在剩余积分 <=100 时使用（精确补齐）
    if (chest.id === 2001 && remaining > 100) continue;
    const available = rc.chests[chest.id] || 0;
    if (available <= 0) continue;
    const availableRound = Math.floor(available / 10) * 10;
    if (availableRound <= 0) continue;

    const needed = Math.ceil(remaining / chest.points);
    // 所有宝箱统一用 floor 向下取整，确保不超额
    const useCount = Math.min(Math.floor(needed / 10) * 10, availableRound);
    if (useCount <= 0) continue;
    plan.push({ typeId: chest.id, name: chest.name, qty: useCount, points: chest.points });
    remaining -= useCount * chest.points;
  }
  // 兆底：剩余 <10 分时，用最小宝箱开10个补齐（不可避免的小额超出）
  if (remaining > 0 && remaining < 10) {
    for (let i = chestPriority.length - 1; i >= 0; i--) {
      if (excludeIds && excludeIds.has(chestPriority[i].id)) continue; // 已确认数量不足，排除
      const avail = rc.chests[chestPriority[i].id] || 0;
      if (avail >= 10) {
        plan.push({ typeId: chestPriority[i].id, name: chestPriority[i].name, qty: 10, points: chestPriority[i].points });
        break;
      }
    }
  }
  return plan;
};

// 循环开箱核心逻辑：开箱 → 领取积分 → 刷新 → 重算缺口 → 继续
const executeChestLoop = async (tokenId, isAutoCtx = false) => {
  const checkStop = () => {
    if (isAutoCtx && autoStopped.value) throw new Error('用户停止');
  };

  let round = 0;
  let totalOpened = 0;
  let totalPoints = 0;
  let noProgressRounds = 0;           // 连续「一轮内没有任何一种宝箱开成功」的轮数
  const insufficientIds = new Set();   // 已确认「物品数量不足」的宝箱，后续轮次计划里排除
  const MAX_CHEST_ROUNDS = 50;         // 轮数兜底上限，避免异常情况下无限循环

  while (round < MAX_CHEST_ROUNDS) {
    checkStop();
    round++;

    // 1. 获取最新活动进度，计算缺口
    const chestProgress = progressList.value.find(p => p.id === 2);
    if (!chestProgress || chestProgress.isCompleted) {
      addLog('✅ 宝箱任务已完成', 'success');
      break;
    }
    const maxTarget = getMaxTarget(2);
    const pointGap = maxTarget - chestProgress.current;
    if (pointGap <= 0) {
      addLog(`✅ 宝箱积分已达标（${formatNum(chestProgress.current)} / ${formatNum(maxTarget)}）`, 'success');
      break;
    }

    // 2. 计算本轮开箱计划
    const plan = calcChestPlan(pointGap, insufficientIds);
    if (plan.length === 0) {
      addLog(`⚠️ 宝箱不足，还剩 ${formatNum(pointGap)} 分无法达成`, 'warning');
      break;
    }
    const roundChests = plan.reduce((s, c) => s + c.qty, 0);
    const roundPts = plan.reduce((s, c) => s + c.qty * c.points, 0);
    addLog(`📊 第${round}轮: 缺口${formatNum(pointGap)}分，计划开${roundChests}个(${formatNum(roundPts)}分)`);

    // 3. 执行开箱（每种宝箱开后立即领取积分 + 刷新重算）
    let planCompleted = false; // 标记是否已达标提前结束
    let roundSuccess = 0;      // 本轮成功开箱的种类数
    for (const chest of plan) {
      checkStop();
      try {
        const label = isAutoCtx ? `开箱 ${chest.name}` : `开${chest.name}`;
        if (isAutoCtx) autoStep.value = `第${round}轮 开${chest.name}...`;
        addLog(`📦 开 ${chest.name} x${chest.qty} (${formatNum(chest.qty * chest.points)}分)`);
        await executeBatch(tokenId, 'item_openbox', (qty) => ({ itemId: chest.typeId, number: qty }), chest.qty, label);
        totalOpened += chest.qty;
        totalPoints += chest.qty * chest.points;
        roundSuccess++;
        await delay(300);
      } catch (e) {
        if (e.message === '用户停止') throw e;
        addLog(`⚠️ 开${chest.name}失败: ${e.message}，继续下一种`, 'warning');
        if (isItemNotEnough(e.message)) {
          // 服务器说数量不足 → 背包数量与计划不符，后续轮次不再排它，避免一直重试
          insufficientIds.add(chest.typeId);
        } else if (is400340(e.message)) {
          // 被限流（executeBatch 内部已尝试换链路/更换出口IP）：退避后再继续，避免加重限流
          await delay(2000);
        }
        continue;
      }

      // 每开完一种宝箱后立即领取积分奖励
      checkStop();
      try {
        if (isAutoCtx) autoStep.value = `领取${chest.name}积分奖励...`;
        addLog(`🎁 领取${chest.name}积分奖励...`);
        await tokenStore.sendMessageWithPromise(tokenId, 'item_batchclaimboxpointreward', {}, 15000);
      } catch (e) {
        addLog(`⚠️ 领取${chest.name}积分奖励异常: ${e.message}`, 'warning');
      }
      await delay(300);

      // 领取积分后刷新数据，重新计算积分缺口
      try {
        await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
        await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 5000);
        await delay(300);
      } catch (e) {
        addLog(`⚠️ 刷新数据失败: ${e.message}`, 'warning');
      }
      const curProgress = progressList.value.find(p => p.id === 2);
      if (curProgress) {
        const newGap = getMaxTarget(2) - curProgress.current;
        addLog(`📊 宝箱积分: ${formatNum(curProgress.current)} / ${formatNum(getMaxTarget(2))}（缺口${formatNum(newGap)}）`, 'info');
        if (newGap <= 0 || curProgress.isCompleted) {
          addLog(`✅ 宝箱积分已达标，停止开箱`, 'success');
          planCompleted = true;
          break;
        }
      }
    }

    // 4. 如果本轮已达标，跳过剩余步骤直接进入下一轮检查
    if (planCompleted) {
      const finalProgress = progressList.value.find(p => p.id === 2);
      if (finalProgress) {
        addLog(`📊 宝箱积分: ${formatNum(finalProgress.current)} / ${formatNum(getMaxTarget(2))}`, 'info');
      }
      continue;
    }

    // 5. 本轮一种都没开成功 → 说明已被限流 / 背包实际没有这些宝箱，不再空转下一轮
    if (roundSuccess === 0) {
      noProgressRounds++;
      if (noProgressRounds >= 2) {
        const reason = insufficientIds.size > 0
          ? '背包中这些宝箱实际数量不足（400010）'
          : '服务器持续限流（400340）或命令一直失败';
        addLog(`🛑 连续 ${noProgressRounds} 轮开箱全部失败：${reason}，停止开箱`, 'error');
        break;
      }
      addLog(`⚠️ 第${round}轮没有任何宝箱开成功，再试一轮后仍无进展将停止`, 'warning');
    } else {
      noProgressRounds = 0;
    }
  }

  if (round >= MAX_CHEST_ROUNDS) {
    addLog(`⚠️ 开箱轮数达到上限（${MAX_CHEST_ROUNDS} 轮）仍未达标，停止开箱`, 'warning');
  }

  // 最终领取一次积分（确保最后一轮的积分奖励被领取）
  checkStop();
  try {
    addLog('🎁 最终领取宝箱积分奖励...');
    await tokenStore.sendMessageWithPromise(tokenId, 'item_batchclaimboxpointreward', {}, 15000);
  } catch (e) {
    // 静默处理：可能没有新的积分可领
  }
  await delay(300);

  return { totalOpened, totalPoints, rounds: round };
};

// 自动开箱（按活动积分差额，循环执行）
const executeAutoChest = async () => {
  if (!tokenStore.selectedToken) { message.warning('请先选择Token'); return; }
  const tokenId = tokenStore.selectedToken.id;
  const chestProgress = progressList.value.find(p => p.id === 2);
  if (!chestProgress || chestProgress.isCompleted) { message.info('宝箱任务已完成'); return; }

  isRunning.value = true;
  runningType.value = 'chest';
  addLog('🤖 开始自动开箱（循环模式）');
  try {
    const result = await executeChestLoop(tokenId, false);
    addLog(`✅ 自动开箱完成: 共${result.rounds}轮，开${result.totalOpened}个，${formatNum(result.totalPoints)}分`, 'success');
    message.success(`自动开箱完成 (${result.totalOpened}个, ${formatNum(result.totalPoints)}分)`);
  } catch (err) {
    if (err.message !== '用户停止') {
      addLog(`❌ 自动开箱失败: ${err.message}`, 'error');
      message.error(`自动开箱失败: ${err.message}`);
    }
  } finally {
    isRunning.value = false;
    runningType.value = null;
  }
};

// 单账号自动完成逻辑
/**
 * 自动完成过程中的「连接保活」：检测到掉线就重连一次
 * 连接被踢/换链路后若不重连，后续命令会全部超时，且大量无效请求会进一步触发风控
 * @returns {boolean} 连接是否可用
 */
const ensureAliveDuringAuto = async (tokenId, token) => {
  if (tokenStore.getWebSocketStatus(tokenId) === 'connected') return true;
  addLog('🔄 检测到连接已断开，正在重连...', 'warning');
  const ok = await ensureScanConnection(tokenId, token || { id: tokenId, name: tokenId });
  if (!ok) addLog('❌ 重连失败，跳过该账号后续步骤', 'error');
  else addLog('✅ 重连成功，继续执行', 'success');
  return ok;
};

/**
 * 领取消耗活动档位奖励（activity_claimtaskreward，missionId 1~100）
 * - 不再因「连续多档无可领取」提前结束：中间档已领取/未达成不代表后面没档，固定跑满 100 档
 * - 过程中每 15 档检查一次连接，掉线自动重连；重连失败则中止
 */
/** 把档位号压缩成区间串（如 1-3,7,9-12），便于在少量日志里完整展示所有档位 */
const compressIdRanges = (ids) => {
  const sorted = [...new Set((ids || []).filter((n) => Number.isFinite(n)))].sort((a, b) => a - b);
  if (sorted.length === 0) return '';
  const parts = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === prev + 1) { prev = sorted[i]; continue; }
    parts.push(start === prev ? `${start}` : `${start}-${prev}`);
    start = prev = sorted[i];
  }
  parts.push(start === prev ? `${start}` : `${start}-${prev}`);
  return parts.join(',');
};

const claimTaskRewards = async (tokenId, tokenName, actData) => {
  const { consumeActivityId } = resolveConsumeActivityIds(actData);
  if (!consumeActivityId) return { claimed: 0, skipped: 0, aborted: false };
  addLog(`🏅 开始领取档位奖励 (activityId: ${consumeActivityId})...`, 'info');
  let claimedCount = 0;
  let skipCount = 0;
  let aborted = false;
  const claimedIds = [];
  const skippedIds = [];
  const failedIds = [];
  for (let missionId = 1; missionId <= 100; missionId++) {
    if (autoStopped.value) break;
    // 每 15 档检查一次连接
    if (missionId > 1 && (missionId - 1) % 15 === 0) {
      if (!(await ensureAliveDuringAuto(tokenId, { id: tokenId, name: tokenName }))) {
        aborted = true;
        break;
      }
    }
    try {
      await tokenStore.sendMessageWithPromise(tokenId, 'activity_claimtaskreward', { activityId: consumeActivityId, missionId }, 5000);
      claimedCount++;
      claimedIds.push(missionId);
    } catch (e) {
      if (isMilestoneSkipError(e.message)) {
        // 「未达成/已领取/无可领取」属正常情况：不再提前结束，继续跑满 100 档
        skipCount++;
        skippedIds.push(missionId);
      } else if (is400340(e.message) || isTimeoutError(e.message)) {
        // 服务器限流或请求超时：换链路（经代理 / 更换出口IP）后重试这一档
        if (isTimeoutError(e.message)) switchRouteFor400340(tokenId);
        if (await reconnectForRouteSwitch(tokenId, isTimeoutError(e.message) ? '请求超时' : '[400340] 服务器限流')) {
          try {
            await tokenStore.sendMessageWithPromise(tokenId, 'activity_claimtaskreward', { activityId: consumeActivityId, missionId }, 5000);
            claimedCount++;
            claimedIds.push(missionId);
          } catch (e2) {
            if (!isMilestoneSkipError(e2.message)) {
              failedIds.push(missionId);
              addLog(`⚠️ 第${missionId}档领取失败: ${e2.message}`, 'warning');
            } else {
              skipCount++;
              skippedIds.push(missionId);
            }
          }
        } else {
          failedIds.push(missionId);
        }
      } else {
        failedIds.push(missionId);
        addLog(`⚠️ 第${missionId}档领取失败: ${e.message}`, 'warning');
      }
    }
    await delay(150);
  }
  addLog(
    `✅ 档位领取完成: 成功${claimedCount}档 [${compressIdRanges(claimedIds) || '无'}]，跳过${skipCount}档 [${compressIdRanges(skippedIds) || '无'}]，失败${failedIds.length}档 [${compressIdRanges(failedIds) || '无'}]`,
    'success',
  );
  return { claimed: claimedCount, skipped: skipCount, aborted };
};

const executeAutoCompleteForToken = async (tokenId, tokenName, idx, total) => {
  // 自动完成期间界面跟随当前执行账号，避免用户切到其它账号后看到空数据
  currentAutoTokenId.value = tokenId;
  addLog(`\n━━━ [${idx}/${total}] ${tokenName} ━━━`);

  // 本轮消耗开始前确保走代理（代理池开启且非直连优先时）
  await ensureProxyRoute(tokenId);

  // 刷新数据，确保获取最新消耗进度
  // 关键：直接把命令返回值写回 gameData（progressList/resourceCounts/hasActivityData 都基于它），
  // 避免自动完成批量循环时响应未落库或被其他账号的消息覆盖，导致读到空/上一位账号的数据
  addLog('🔄 刷新活动数据...', 'info');
  autoStep.value = `[${idx}/${total}] ${tokenName} - 刷新数据...`;

  const fetchAndApply = async () => {
    const actBody = await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 8000);
    applyActivityData(tokenId, actBody);
    const roleBody = await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
    applyRoleData(tokenId, roleBody);
    return actBody;
  };

  try {
    await fetchAndApply();
  } catch (e) {
    // 首次失败重试一次，避免因偶发超时直接跳过整个账号
    addLog(`⚠️ 刷新数据失败: ${e.message}，重试一次...`, 'warning');
    try {
      await delay(800);
      await fetchAndApply();
      addLog('🔄 重试刷新成功', 'success');
    } catch (e2) {
      addLog(`⚠️ 刷新数据仍失败: ${e2.message}，使用缓存数据`, 'warning');
    }
  }
  await delay(500);

  // 兜底：数据仍未就绪时再补一次并短等，确保 computed 已刷新
  if (!hasActivityData.value) {
    try {
      const actBody = await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 8000);
      applyActivityData(tokenId, actBody);
    } catch (_) { /* 忽略，下方按无数据处理 */ }
    await delay(500);
  }

  const planData = autoPlan.value;
  if (!planData || planData.plan.length === 0) {
    // 区分「没读到活动数据」与「已达标无需执行」，便于排查
    if (!hasActivityData.value) {
      addLog(`⚠️ ${tokenName} 未获取到消耗活动数据（活动未开启或数据刷新失败），跳过`, 'warning');
    } else {
      addLog(`ℹ️ ${tokenName} 无需自动执行，跳过`, 'info');
    }
    return;
  }

  autoPlanDetails.value = planData.details;
  planData.details.forEach(d => addLog(`  📋 ${d}`));

  for (const task of planData.plan) {
    if (autoStopped.value) break;
    // 每个任务前确保连接可用
    if (!(await ensureAliveDuringAuto(tokenId, { id: tokenId, name: tokenName }))) break;

    // --- 招募 ---
    if (task.type === 'recruit') {
      autoStep.value = `[${idx}/${total}] ${tokenName} - 执行招募...`;
      addLog(`📜 开始招募 x${task.qty}`);
      await executeBatch(
        tokenId, 'hero_recruit',
        (qty) => ({ recruitType: 1, recruitNumber: qty, byClub: false }),
        task.qty, '招募'
      );
      addLog('🔄 刷新数据...', 'info');
      autoStep.value = `[${idx}/${total}] ${tokenName} - 刷新数据...`;
      await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
      tokenStore.sendMessage(tokenId, 'activity_get');
      await delay(500);
      addLog(`✅ 招募完成 x${task.qty}`, 'success');
    }

    // --- 宝箱（循环开箱→领取→刷新→重算） ---
    if (task.type === 'chest') {
      autoStep.value = `[${idx}/${total}] ${tokenName} - 宝箱循环开箱...`;
      addLog(`📦 开始宝箱循环开箱（目标${formatNum(task.pointGap)}分）`);
      const result = await executeChestLoop(tokenId, true);
      addLog(`✅ 宝箱完成: 共${result.rounds}轮，开${result.totalOpened}个，${formatNum(result.totalPoints)}分`, 'success');
    }
  }

  // --- 金砖档位购买鱼竿（先买再钓） ---
  const effectiveGoldTarget = autoGoldTierTarget.value;
  let goldTierRodsBought = 0; // 档位购买的鱼竿数
  if (!autoStopped.value && effectiveGoldTarget > 0) {
    // 刷新活动数据，确保金砖已消耗量是最新的
    try {
      await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 5000);
      await delay(300);
    } catch (e) {
      addLog(`⚠️ 金砖刷新数据失败: ${e.message}`, 'warning');
    }
    const goldProgress = progressList.value.find(p => p.id === 5);
    const current = Number(goldProgress?.current) || 0;
    const target = effectiveGoldTarget;
    const gap = Math.max(0, target - current);
    if (gap > 0) {
      const unitPrice = GOLD_PRICE.store_rod || 600;
      // 直接用差额计算购买数量，不减已有鱼竿
      const rodNeeded = Math.ceil(gap / unitPrice);
      if (rodNeeded > 0) {
        const cost = rodNeeded * unitPrice;
        const balance = goldBrickCount.value;
        if (balance >= cost) {
          autoStep.value = `[${idx}/${total}] ${tokenName} - 购买黄金鱼竿...`;
          addLog(`💎 金砖档位差 ${formatNum(gap)}，购买 x${rodNeeded} 鱼竿（消耗 ${formatNum(cost)}💎，余额 ${formatNum(balance)}💎）`);
          try {
            await tokenStore.sendMessageWithPromise(tokenId, 'system_buyitem', { itemId: 1012, buyNum: rodNeeded }, 8000);
            goldTierRodsBought = rodNeeded;
            addLog(`✅ 黄金鱼竿 x${rodNeeded} 购买完成`, 'success');
            await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
            await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 5000);
          } catch (e) {
            addLog(`❌ 黄金鱼竿购买失败: ${e.message}`, 'error');
          }
        } else {
          addLog(`⚠️ 金砖不足（需 ${formatNum(cost)}💎，余额 ${formatNum(balance)}💎），无法购买 ${rodNeeded} 根鱼竿，跳过`, 'warning');
        }
      }
    } else {
      addLog(`💎 金砖档位已达标（已消耗 ${formatNum(current)} ≥ ${formatNum(target)}）`);
    }
  }

  // --- 钓鱼（基于目标值差额） ---
  if (!autoStopped.value) {
    const fishProgress = progressList.value.find(p => p.id === 3);
    if (fishProgress && !fishProgress.isCompleted) {
      const target = fishTarget.value;
      const current = fishProgress.current;
      let gap = Math.max(0, target - current);
      if (gap > 0) {
        // BUG 3 修复：领取金鱼竿累计奖励（每 20 钓鱼积分可领 1 次）
        autoStep.value = `[${idx}/${total}] ${tokenName} - 领取金鱼竿...`;
        try {
          const freshRole = (await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000));
          const fishPoints = freshRole?.role?.statistics?.['artifact:point'] || getTokenRoleData(tokenId)?.statistics?.['artifact:point'] || 0;
          const exchangeCount = Math.floor(fishPoints / 20);
          if (exchangeCount > 0) {
            addLog(`🎣 钓鱼累计积分 ${fishPoints}，可领取金鱼竿 x${exchangeCount}`);
            for (let k = 0; k < exchangeCount; k++) {
              try {
                await tokenStore.sendMessageWithPromise(tokenId, 'artifact_exchange', {}, 5000);
                await delay(150);
              } catch (ex) {
                if (ex.message?.includes('400180')) break;
                addLog(`⚠️ 金鱼竿领取失败 (第${k + 1}次): ${ex.message}`, 'warning');
                break;
              }
            }
            addLog('✅ 金鱼竿累计领取完成', 'success');
            // 刷新角色数据以获取最新鱼竿库存
            await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
          } else {
            // 积分不足 20，尝试单次领取（兑底）
            try {
              await tokenStore.sendMessageWithPromise(tokenId, 'artifact_exchange', {}, 5000);
              addLog('✅ 金鱼竿领取成功', 'success');
            } catch (e) {
              if (!e.message?.includes('400180')) {
                addLog(`⚠️ 金鱼竿领取失败: ${e.message}`, 'warning');
              }
            }
          }
        } catch (e) {
          addLog(`⚠️ 领取金鱼竿异常: ${e.message}，继续钓鱼`, 'warning');
        }
        await delay(500);

        const fishTypeName = fishTargetType.value === 1 ? '普通鱼竿' : '黄金鱼竿';
        autoStep.value = `[${idx}/${total}] ${tokenName} - 执行钓鱼...`;
        addLog(`🎣 开始钓鱼 (${fishTypeName}) 目标${target}，已消耗${current}，还需${gap}`);

        if (gap > 0) {
          await executeBatch(
            tokenId, 'artifact_lottery',
            (q) => ({ type: fishTargetType.value, lotteryNumber: q, newFree: true }),
            gap, '钓鱼'
          );
          addLog('🔄 刷新数据...', 'info');
          autoStep.value = `[${idx}/${total}] ${tokenName} - 刷新数据...`;
          await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
          await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 5000);
          addLog(`✅ 钓鱼完成 x${gap}`, 'success');
        } else {
          addLog(`🎣 钓鱼目标已达成`, 'info');
        }

        // 钓鱼后宝箱积分可能仍不足，用钓鱼获得的宝箱再开一轮
        const hasChestTask = planData.plan.some(t => t.type === 'chest');
        if (hasChestTask) {
          await delay(300);
          const chestProgress2 = progressList.value.find(p => p.id === 2);
          if (chestProgress2 && !chestProgress2.isCompleted) {
            autoStep.value = `[${idx}/${total}] ${tokenName} - 宝箱补开（钓鱼获得宝箱）...`;
            addLog('📦 钓鱼获得宝箱，执行第二轮开箱补充积分...', 'info');
            const result2 = await executeChestLoop(tokenId, true);
            addLog(`✅ 宝箱补开完成: 共${result2.rounds}轮，开${result2.totalOpened}个，${formatNum(result2.totalPoints)}分`, 'success');
          }
        }
      } else {
        addLog(`🎣 钓鱼已达标（已消耗${current} ≥ 目标${target}），跳过`);
      }
    }
  }

  // === 钓鱼结束后：领取档位奖励 ===
  if (autoStopped.value) { addLog('⛔ 已手动停止', 'warning'); return; }
  autoStep.value = `[${idx}/${total}] ${tokenName} - 领取档位奖励...`;
  addLog('🏅 开始领取档位奖励...', 'info');
  try {
    // 领取前确保连接可用（前面钓鱼/开箱请求量大，容易被踢）
    if (!(await ensureAliveDuringAuto(tokenId, { id: tokenId, name: tokenName }))) return;
    const actBody = await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 5000);
    applyActivityData(tokenId, actBody);
    await delay(300);
    const { freeActivityId, freeGoodsId } = resolveConsumeActivityIds(
      actBody || getTokenActivityData(tokenId),
    );
    // 档位奖励（连续多档无可领取即提前结束，并在中途检查/恢复掉线的连接）
    const taskResult = await claimTaskRewards(tokenId, tokenName, actBody || getTokenActivityData(tokenId));
    if (taskResult.aborted) {
      addLog(`⚠️ 领取奖励中断（连接不可用）`, 'warning');
      return;
    }
    // 里程碑进度奖励（activity_claimmilestone，独立 activityId）
    // 仅当勾选「启动执行里程碑逻辑」(runMilestoneMain) 时才执行，默认不执行
    if (runMilestoneMain.value) {
      await claimMilestoneRewards(tokenId, actBody || getTokenActivityData(tokenId));
    } else {
      addLog('ℹ️ 未勾选执行里程碑，跳过里程碑领取', 'info');
    }
    // 领取免费道具
    if (freeActivityId) {
      const goodsId = freeGoodsId || Number(String(freeActivityId) + '1');
      try {
        await tokenStore.sendMessageWithPromise(tokenId, 'activity_commonbuygoods', { goodsId, num: 1 }, 5000);
        addLog('✅ 免费道具领取成功', 'success');
      } catch (e) {
        if (!e.message?.includes('3200020')) {
          addLog(`ℹ️ 免费道具: ${e.message}`, 'info');
        }
      }
    }
  } catch (err) {
    addLog(`⚠️ 领取奖励失败: ${err.message}`, 'warning');
  }

  // === 领取完奖励后：消耗道具 ===
  if (autoStopped.value) { addLog('⛔ 已手动停止', 'warning'); return; }
  autoStep.value = `[${idx}/${total}] ${tokenName} - 消耗道具...`;
  addLog('🎁 开始消耗道具...', 'info');
  if (!(await ensureAliveDuringAuto(tokenId, { id: tokenId, name: tokenName }))) return;
  try {
    const roleBody = await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
    applyRoleData(tokenId, roleBody);
    await delay(300);
    const role = getTokenRoleData(tokenId);
    const useItemId = Number(consumeItemId.value) || 5279;
    // 使用消耗活动道具
    if (autoUseActivityItem.value) {
      const actItemQty = manager.getItemCount(role?.items, useItemId);
      if (actItemQty > 0) {
        addLog(`🎁 使用消耗活动道具(${useItemId}) x${actItemQty}...`, 'info');
        try {
          await tokenStore.sendMessageWithPromise(tokenId, 'item_openpack', { itemId: useItemId, number: actItemQty, index: 0 }, 15000);
          addLog(`✅ 消耗活动道具 x${actItemQty} 使用成功`, 'success');
        } catch (e) {
          if (!e.message?.includes('3200020')) {
            addLog(`⚠️ 道具使用失败: ${e.message}`, 'warning');
          }
        }
      } else {
        addLog(`ℹ️ 无消耗活动道具(${useItemId})，跳过`, 'info');
      }
    } else {
      addLog('ℹ️ 已关闭使用消耗道具，跳过', 'info');
    }

  } catch (err) {
    addLog(`⚠️ 消耗道具失败: ${err.message}`, 'warning');
  }

  // 最终刷新数据
  await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000)
    .then((body) => applyRoleData(tokenId, body))
    .catch(() => {});
  await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 5000)
    .then((body) => applyActivityData(tokenId, body))
    .catch(() => {});

  addLog(`✅ [${idx}/${total}] ${tokenName} 完成`, 'success');
};

// 自动完成主逻辑（支持多账号顺序执行）
const executeAutoComplete = async () => {
  // 安全过滤：只保留当前可见（非达标且未删除）的已选账号
  const visibleIds = new Set(displayTokens.value.map(t => t.id));
  const ids = selectedTokenIds.value.filter(id => visibleIds.has(id));
  if (ids.length === 0) { message.warning('请先选择至少一个执行成员'); return; }

  // ✅ 登记「任务完成情况」记录（多账号整体一条）
  const _autoRec = addTaskRecord({ name: '消耗活动(卡片自动完成)', totalAccounts: ids.length, isManual: true });

  // 记住原始账号，循环切换后恢复
  const originalAccountId = currentAccountId.value;
  const originalSelectedTokenId = tokenStore.selectedTokenId;

  autoRunning.value = true;
  autoStopped.value = false;
  autoPaused.value = false;

  addLog(`🤖 开始自动完成消耗活动，共 ${ids.length} 个账号`);

  let successCount = 0;
  let failCount = 0;
  const successIds = []; // 追踪执行成功的账号

  try {
    for (let i = 0; i < ids.length; i++) {
      if (autoStopped.value) break;
      const tokenId = ids[i];
      const token = allTokens.value.find(t => t.id === tokenId);
      const tokenName = token?.name || token?.server || tokenId.slice(0, 8);

      // 切换当前Token（已是当前账号时不重复切换，避免无谓的界面跳动与等待）
      if (tokenStore.selectedTokenId !== tokenId) {
        tokenStore.selectToken(tokenId);
        await delay(1500); // 等待连接建立
      }
      // 确保连接可用：未连接则建立连接并等待（否则后续 activity_get 会超时，读不到该账号数据）
      const connected = await ensureScanConnection(tokenId, token || { id: tokenId, name: tokenName });
      if (!connected) {
        addLog(`❌ [${i + 1}/${ids.length}] ${tokenName} 连接失败，跳过`, 'error');
        failCount++;
        _autoRec.failCount = failCount;
        continue;
      }

      try {
        await executeAutoCompleteForToken(tokenId, tokenName, i + 1, ids.length);
        successIds.push(tokenId);
        // 执行成功后自动取消勾选（直接操作原始账号的selectMap，避免切换干扰）
        const curSel = selectMap.value[originalAccountId] || [];
        selectMap.value[originalAccountId] = curSel.filter(id => id !== tokenId);
        saveLS(LS_SELECT_MAP_KEY, selectMap.value);
        successCount++;
        _autoRec.successCount = successCount;
        _autoRec.failCount = failCount;
      } catch (err) {
        if (err.message === '用户停止') break;
        addLog(`❌ [${i + 1}/${ids.length}] ${tokenName} 执行失败: ${err.message}`, 'error');
        failCount++;
        _autoRec.failCount = failCount;
      }

      // 多账号间隔
      if (i < ids.length - 1 && !autoStopped.value) {
        addLog('⏳ 切换下一个账号...', 'info');
        await delay(1000);
      }
    }

    if (!autoStopped.value) {
      autoStep.value = '全部完成!';
      addLog(`\n🎉 全部完成！成功 ${successCount} 个，失败 ${failCount} 个`, 'success');
      message.success(`自动消耗完成：成功${successCount}，失败${failCount}`);
      // 自动扫描已完成的账号（仅扫描执行成功的）
      if (successIds.length > 0) {
        addLog(`🔍 正在扫描 ${successIds.length} 个已完成账号...`, 'info');
        const freshResults = [];
        for (let i = 0; i < successIds.length; i++) {
          const token = allTokens.value.find(t => t.id === successIds[i]);
          if (!token) continue;
          const result = await scanSingleMember(token, i, successIds.length);
          if (result) freshResults.push(result);
        }
        // 合并到扫描结果（更新已有，追加新的）
        const existingMap = new Map(scanResults.value.map(r => [r.id, r]));
        freshResults.forEach(r => existingMap.set(r.id, r));
        scanResults.value = Array.from(existingMap.values());
        const q = freshResults.filter(r => r.qualified).length;
        addLog(`📊 已完成账号扫描: ${q}/${freshResults.length} 个达标`, 'success');
      }
    } else {
      addLog('⏹ 自动执行已停止', 'warning');
    }
  } catch (err) {
    if (err.message !== '用户停止') {
      addLog(`❌ 自动执行失败: ${err.message}`, 'error');
      message.error(`自动执行失败: ${err.message}`);
    }
  } finally {
    finishTaskRecord(_autoRec);
    autoRunning.value = false;
    autoPaused.value = false;
    currentAutoTokenId.value = null;
    // 恢复执行前的选中账号，避免执行完停留在最后一个执行的账号上（与扫描/查询流程保持一致）
    if (originalSelectedTokenId && tokenStore.selectedTokenId !== originalSelectedTokenId) {
      try {
        tokenStore.selectToken(originalSelectedTokenId);
      } catch (_) { /* 恢复失败不影响本次执行结果 */ }
    }
  }
};

// 游戏数据
// 说明：tokenStore.gameData 是所有账号共享的单一对象，任意账号的响应都会覆盖它。
// 多账号并发（成员扫描 3 路并发、自动完成批量循环）时读 gameData 极易拿到别的账号的数据，
// 因此统一改为「按 tokenId 读自己的数据（tokenGameDataMap）」，取不到才回退共享 gameData。
const selectedTokenId = computed(() => tokenStore.selectedToken?.id || null);
// 自动完成批量循环时，界面跟随「当前正在执行的账号」，避免用户切到别的账号后
// 看到空数据或别人的数据
const currentAutoTokenId = ref(null);
const displayTokenId = computed(() => currentAutoTokenId.value || selectedTokenId.value);

// 取指定账号的活动数据
// 注意：只有「当前展示的账号」才回退共享 gameData；其它账号一律只用自己的数据，
// 否则并发扫描/成员进度查询时本账号没拉到数据会读成别的账号的数据（表现为数值不对）
const getTokenActivityData = (tokenId) => {
  const per = tokenId ? tokenStore.getTokenGameData(tokenId) : null;
  if (per?.commonActivityInfo) return per.commonActivityInfo;
  if (tokenId && tokenId === displayTokenId.value) {
    return tokenStore.gameData?.commonActivityInfo || null;
  }
  return null;
};
// 取指定账号的角色数据（统一返回 role 对象）
const getTokenRoleData = (tokenId) => {
  const per = tokenId ? tokenStore.getTokenGameData(tokenId) : null;
  const raw = per?.roleInfo || tokenStore.gameData?.roleInfo || null;
  if (!raw) return null;
  return raw?.role || raw;
};
// 从任意返回体里取出活动Map
const normalizeActivityMap = (data) =>
  data?.activity?.commonActivityInfo || data?.commonActivityInfo || data || {};
// 活动条目数量（用于判断一次返回是否真的带回了活动数据）
const activityEntryCount = (data) => Object.keys(normalizeActivityMap(data) || {}).length;

// 写入指定账号的活动数据：本次没带回任何活动条目、而账号已有有效数据时保留旧数据，
// 避免活动切换/游戏侧空返回把已获取的进度冲掉（表现为「数据失效、显示不出来」）
const applyActivityData = (tokenId, body) => {
  if (!body) return false;
  const prev = tokenId ? tokenStore.getTokenGameData(tokenId)?.commonActivityInfo : null;
  if (activityEntryCount(body) === 0 && activityEntryCount(prev) > 0) return false;
  if (tokenId) tokenStore.updateTokenGameData(tokenId, { commonActivityInfo: body });
  if (tokenStore.gameData) tokenStore.gameData.commonActivityInfo = body;
  return true;
};
const applyRoleData = (tokenId, body) => {
  const roleData = body?.role || body?.data?.role || body || null;
  if (!roleData) return false;
  if (tokenId) tokenStore.updateTokenGameData(tokenId, { roleInfo: roleData });
  if (tokenStore.gameData) tokenStore.gameData.roleInfo = roleData;
  return true;
};

const roleInfo = computed(() => getTokenRoleData(displayTokenId.value));

// 显示层兜底：切换账号时多方同时拉 activity_get，后到的空/不完整响应会把刚拿到的有效数据冲掉，
// 表现为「活动数据显示一下就丢失，再刷新一次才回来」。这里记住每个账号最近一次的有效数据，
// 本次读不到有效条目时沿用最近一次的值（账号切换后 tokenId 不同，不会串到别的账号）。
let lastGoodActivity = { tokenId: null, map: null };
const commonActivityInfo = computed(() => {
  const tid = displayTokenId.value;
  const raw = normalizeActivityMap(getTokenActivityData(tid));
  if (manager.resolveConsumeEntry(raw).activity) {
    lastGoodActivity = { tokenId: tid, map: raw };
    return raw;
  }
  if (lastGoodActivity.tokenId === tid && lastGoodActivity.map) return lastGoodActivity.map;
  return raw;
});

// 活动数据（与 manager.resolveConsumeEntry 同一套识别规则：找带任务进度 task 1~5 的条目）
const hasActivityData = computed(() => !!manager.resolveConsumeEntry(commonActivityInfo.value).activity);

// 进度列表
const progressList = computed(() => {
  return manager.calculateProgressList(commonActivityInfo.value);
});

// 资源数量
const resourceCounts = computed(() => {
  const result = manager.getResourceCounts(roleInfo.value);
  return result.data || { chests: {}, fishing: {}, recruit: {}, torch: {} };
});
// 直接用角色数据读取任意道具ID的背包数量，输入框改ID后数量会立即刷新
// roleInfo 可能是 body.role 也可能是完整 body，且 items 可能有多种字段路径
const itemCount = (itemId) => {
  const role = roleInfo.value;
  const items =
    role?.role?.items ||
    role?.items ||
    role?.role?.itemList ||
    role?.itemList ||
    role?.role?.bag?.items ||
    role?.bag?.items ||
    role?.role?.inventory ||
    role?.inventory;
  return manager.getItemCount(items, itemId);
};

// 金砖当前已消耗值
const goldBrickCurrent = computed(() => {
  const goldProgress = progressList.value.find(p => p.id === 5);
  return goldProgress?.current || 0;
});
// 金砖档位差额计算
const goldTierGap = computed(() => {
  const target = goldTierTarget.value;
  if (!target) return 0;
  return Math.max(0, target - goldBrickCurrent.value);
});
// 档位或已消耗金砖变化时自动计算鱼竿购买数量
const calcGoldBuyQty = () => {
  const target = goldTierTarget.value;
  if (!target) {
    goldBuyQty.value = 1;
    return;
  }
  const current = goldBrickCurrent.value;
  const gap = Math.max(0, target - current);
  if (gap <= 0) {
    goldBuyQty.value = 0;
    return;
  }
  const unitPrice = GOLD_PRICE.store_rod || 600;
  goldBuyQty.value = Math.ceil(gap / unitPrice);
};
watch(goldTierTarget, calcGoldBuyQty);
watch(goldBrickCurrent, calcGoldBuyQty);

// 宝箱积分数据
const chestPointData = computed(() => {
  if (!roleInfo.value) return null;
  const result = manager.getChestPointData(roleInfo.value);
  return result.data || null;
});

// 钓鱼当前已消耗
const fishCurrent = computed(() => {
  const fishProgress = progressList.value.find(p => p.id === 3);
  return fishProgress ? fishProgress.current : 0;
});

// 三种积分模式展示
const pointModes = computed(() => {
  const d = chestPointData.value;
  if (!d) return [];
  return [
    { key: 'all', label: '全开', data: d.allMode },
    { key: 'noWood', label: '不开木质', data: d.noWoodMode },
    { key: 'noPlat', label: '不开铂金', data: d.noPlatMode },
  ];
});

// 工具函数
const formatNum = (n) => {
  if (n == null) return '0';
  return n >= 10000 ? (Math.floor(n / 1000) / 10).toFixed(1) + '万' : String(n);
};

const calcPercentage = (item) => {
  if (item.isCompleted) return 100;
  if (item.nextTarget > 0) return Math.min(100, (item.current / item.nextTarget) * 100);
  return 0;
};

// 添加日志
const userScrolledUp = ref(false);
const onLogScroll = () => {
  if (!logAreaRef.value) return;
  const { scrollTop, scrollHeight, clientHeight } = logAreaRef.value;
  userScrolledUp.value = scrollTop + clientHeight < scrollHeight - 20;
};
const addLog = (msg, type = 'info') => {
  const log = { time: new Date().toISOString(), message: msg, type };
  logs.value.push(log);
  if (logs.value.length > 400) logs.value = logs.value.slice(-400);
  if (userScrolledUp.value) return;
  nextTick(() => {
    if (logAreaRef.value) {
      logAreaRef.value.scrollTop = logAreaRef.value.scrollHeight;
    }
  });
};

// 刷新数据
const refreshData = async () => {
  if (!tokenStore.selectedToken) { message.warning('请先选择Token'); return; }
  const tokenId = tokenStore.selectedToken.id;

  // 未连接时先建立连接（原先直接静默 return，点了刷新没有任何反应和日志）
  const wsStatus = tokenStore.getWebSocketStatus(tokenId);
  if (wsStatus !== 'connected') {
    addLog('🔌 当前账号未连接，正在建立连接...', 'info');
    const ok = await ensureScanConnection(tokenId, tokenStore.selectedToken);
    if (!ok) {
      addLog('❌ 连接失败，无法刷新数据', 'error');
      message.error('连接失败，无法刷新数据');
      return;
    }
  }

  isRefreshing.value = true;
  try {
    // 关键：把命令返回值按 tokenId 写入该账号自己的数据（进度/库存都基于它），
    // 避免并发时共享 gameData 被其他账号消息覆盖，导致刷新后反而读到别的账号数据
    const actBody = await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 8000);
    applyActivityData(tokenId, actBody);
    const roleBody = await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
    applyRoleData(tokenId, roleBody);
    // 输出诊断信息：活动条目数量与ID、命中条目的任务键与进度值，便于判断数据是否真的拿到
    const actData = normalizeActivityMap(getTokenActivityData(tokenId));
    const keys = Object.keys(actData || {});
    const entry = manager.resolveConsumeEntry(actData);
    const taskKeys = entry.taskKeys || [];
    const taskVals = taskKeys
      .map((id) => `${id}=${(entry.activity && getTaskMap(entry.activity)[id]) ?? 0}`)
      .join(' ');
    addLog(
      `数据刷新完成（活动条目 ${keys.length} 个${keys.length ? `：${keys.slice(0, 8).join(', ')}` : ''}）`,
      'success',
    );
    if (entry.activity) {
      addLog(`🎯 命中消耗活动条目 ${entry.key}｜任务键 ${taskKeys.join(',')}｜${taskVals}`, 'info');
    } else {
      const fields = keys.length
        ? keys.slice(0, 8).map((k) => `${k}:${Object.keys(actData[k] || {}).slice(0, 6).join('/')}`).join(' | ')
        : '无';
      addLog(`⚠️ 未在任何活动条目里找到任务进度（task 1~5），条目字段: ${fields}`, 'warning');
    }
    addLog(
      `🎒 背包道具统计：金道具(${goldItemId.value})=${itemCount(goldItemId.value)}，消耗道具(${consumeItemId.value})=${itemCount(consumeItemId.value)}，助威道具(${cheerItemId.value})=${itemCount(cheerItemId.value)}`,
      'info',
    );
    if (keys.length === 0) {
      addLog('⚠️ 未获取到任何活动条目，请确认消耗活动当前是否开启', 'warning');
    }
  } catch (err) {
    addLog(`刷新失败: ${err.message}，重试一次...`, 'warning');
    try {
      await delay(800);
      const actBody2 = await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 8000);
      applyActivityData(tokenId, actBody2);
      const roleBody2 = await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
      applyRoleData(tokenId, roleBody2);
      addLog('🔄 重试刷新成功', 'success');
    } catch (e2) {
      addLog(`❌ 刷新失败: ${e2.message}`, 'error');
      message.error(`刷新失败: ${e2.message}`);
    }
  } finally {
    isRefreshing.value = false;
  }
};

// 延迟执行
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

// ====== 达标扫描（目标值可配置） ======
const LS_SCAN_TARGETS_KEY = 'consume_scan_targets';
const defaultScanTargets = { recruit: 4000, chestPts: 100000, fish: 1250 };
const scanTargets = ref(loadLS(LS_SCAN_TARGETS_KEY, defaultScanTargets));
watch(scanTargets, (v) => saveLS(LS_SCAN_TARGETS_KEY, v), { deep: true });
const isScanning = ref(false);
const scanResults = ref(loadLS(LS_SCAN_KEY, []));
watch(scanResults, (v) => saveLS(LS_SCAN_KEY, v), { deep: true });
const scanQualifiedIds = computed(() => scanResults.value.filter(r => r.qualified).map(r => r.id));
const qualifiedResults = computed(() => scanResults.value.filter(r => r.qualified));

// 扫描达标后自动从 selectedTokenIds 移除达标账号 + 已删除的账号
watch(scanQualifiedIds, (qIds) => {
  if (qIds.length > 0 || selectedTokenIds.value.length > 0) {
    const allIds = new Set(allTokens.value.map(t => t.id));
    selectedTokenIds.value = selectedTokenIds.value.filter(
      id => !qIds.includes(id) && allIds.has(id)
    );
  }
});

// 等待连接建立（最多等待指定毫秒）
const waitForConnected = async (tokenId, timeout = 10000) => {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const status = tokenStore.getWebSocketStatus(tokenId);
    if (status === 'connected') return true;
    await delay(500);
  }
  return false;
};

// 确保Token连接可用（失败自动重试）
// 建连失败很常见：连接锁未释放、上一次的半开连接、握手偶发超时、其它标签页已连接等，
// 这些多数是瞬时状态，重试一次就能连上，原先只试一次 → 表现为「老是连不上某些账号」
const ensureScanConnection = async (tokenId, tokenData, attempts = 3) => {
  const label = tokenData.name || tokenData.server || tokenId.slice(0, 8);
  for (let i = 0; i < attempts; i++) {
    if (tokenStore.getWebSocketStatus(tokenId) === 'connected') return true;
    if (i === 0) addLog(`🔌 正在连接 ${label}...`);
    else addLog(`🔄 重试连接 ${label}（第${i + 1}次）...`, 'warning');
    if (i > 0) {
      // 先清掉上一次失败残留的半开连接，否则连接锁/旧会话会让重试再次失败
      try { tokenStore.closeWebSocketConnection(tokenId); } catch (_) { /* 忽略 */ }
      await delay(1000 * i);
    }
    await tokenStore.createWebSocketConnection(tokenId, tokenData.token, tokenData.wsUrl);
    if (await waitForConnected(tokenId, 10000)) return true;
  }
  addLog(
    `❌ 连接失败: ${label}（已重试${attempts}次，当前状态 ${tokenStore.getWebSocketStatus(tokenId)}）`,
    'error',
  );
  return false;
};

// 带重试的发送：连接刚建立时第一次请求偶发超时/丢包，重试一次再判定失败
const sendWithRetry = async (tokenId, cmd, params = {}, timeout = 8000, retries = 1) => {
  let lastErr = null;
  for (let i = 0; i <= retries; i++) {
    try {
      return await tokenStore.sendMessageWithPromise(tokenId, cmd, params, timeout);
    } catch (e) {
      lastErr = e;
      if (i < retries) await delay(600);
    }
  }
  throw lastErr || new Error('请求失败');
};

// 扫描单个成员
const scanSingleMember = async (token, idx, total) => {
  const name = token.name || token.server || token.id.slice(0, 8);
  addLog(`🔍 [${idx + 1}/${total}] 扫描 ${name}...`);

  // 确保连接建立
  const connected = await ensureScanConnection(token.id, token);
  if (!connected) {
    return {
      id: token.id, name, recruit: 0, chestPts: 0, fish: 0,
      recruitOk: false, chestOk: false, fishOk: false, qualified: false
    };
  }
  await delay(500);

  try {
    // 并发扫描时共享 gameData 会被其它账号的响应覆盖，必须按账号存取自己的数据
    const actBody = await sendWithRetry(token.id, 'activity_get', {}, 10000);
    applyActivityData(token.id, actBody);
  } catch (e) {
    addLog(`⚠️ ${name} 活动数据获取失败: ${e?.message || '超时'}，改用本账号缓存`, 'warning');
  }
  try {
    const roleBody = await sendWithRetry(token.id, 'role_getroleinfo', {}, 10000);
    applyRoleData(token.id, roleBody);
  } catch (e) {
    addLog(`⚠️ ${name} 角色数据获取失败: ${e?.message || '超时'}`, 'warning');
  }
  await delay(300);

  const actData = normalizeActivityMap(getTokenActivityData(token.id));
  const entry = manager.resolveConsumeEntry(actData);
  if (!entry.activity) {
    const keys = Object.keys(actData || {});
    addLog(
      `⚠️ ${name} 未解析到消耗活动条目（条目 ${keys.length} 个${keys.length ? `: ${keys.slice(0, 8).join(',')}` : ''}）`,
      'warning',
    );
  }
  const progList = manager.calculateProgressList(actData);

  const recruitProg = progList.find(p => p.id === 1);
  const recruit = recruitProg?.current || 0;
  const recruitOk = recruit >= scanTargets.value.recruit || recruitProg?.isCompleted === true;

  const chestProg = progList.find(p => p.id === 2);
  const chestPts = chestProg?.current || 0;
  const chestOk = chestPts >= scanTargets.value.chestPts || chestProg?.isCompleted === true;

  const fishProg = progList.find(p => p.id === 3);
  const fish = fishProg?.current || 0;
  const fishOk = fish >= scanTargets.value.fish || fishProg?.isCompleted === true;

  const qualified = recruitOk && chestOk && fishOk;
  const noData = !entry.activity;
  const result = {
    id: token.id, name, recruit, chestPts, fish,
    recruitOk, chestOk, fishOk, qualified, noData
  };
  addLog(
    `${qualified ? '✅' : '❌'} ${name}: 招募${formatNum(recruit)} 宝箱${formatNum(chestPts)} 钓鱼${fish}${noData ? '（未取到数据）' : ''}`,
    qualified ? 'success' : 'warning',
  );
  return result;
};

// 并发扫描（默认3路并发）
const SCAN_CONCURRENCY = 3;
const scanQualifiedMembers = async () => {
  const tokens = allTokens.value;
  if (tokens.length === 0) { message.warning('无Token可扫描'); return; }
  const savedTokenId = tokenStore.selectedToken?.id;
  isScanning.value = true;
  scanResults.value = [];
  addLog(`🔍 开始并发扫描 ${tokens.length} 个成员（并发${SCAN_CONCURRENCY}）...`, 'info');

  // 并发池执行
  const results = new Array(tokens.length);
  let nextIdx = 0;
  const worker = async () => {
    while (nextIdx < tokens.length) {
      const idx = nextIdx++;
      results[idx] = await scanSingleMember(tokens[idx], idx, tokens.length);
    }
  };
  const workers = Array.from({ length: Math.min(SCAN_CONCURRENCY, tokens.length) }, () => worker());
  await Promise.all(workers);

  // 汇总结果
  scanResults.value = results.filter(Boolean);
  const qualifiedCount = scanResults.value.filter(r => r.qualified).length;
  const noDataCount = scanResults.value.filter(r => r.noData).length;
  addLog(`\n🏁 扫描完成: ${qualifiedCount}/${tokens.length} 个达标`, 'success');
  if (noDataCount > 0) {
    addLog(`⚠️ 其中 ${noDataCount} 个账号未取到活动数据（结果不可信，请检查连接或活动是否开启）`, 'warning');
    message.warning(`扫描完成，但 ${noDataCount} 个账号未取到数据`);
  } else {
    message.success(`扫描完成: ${qualifiedCount}/${tokens.length} 达标`);
  }

  // 恢复原选中Token
  if (savedTokenId) tokenStore.selectToken(savedTokenId);
  isScanning.value = false;
};

// 通用消耗执行
const executeConsume = async (moduleType) => {
  if (!tokenStore.selectedToken) { message.warning('请先选择Token'); return; }
  const tokenId = tokenStore.selectedToken.id;
  const _rec = addTaskRecord({ name: `消耗-${ { chest: '开箱', fishing: '钓鱼', recruit: '招募', torch: '火把' }[moduleType] || moduleType }`, totalAccounts: 1, isManual: true });

  let typeId, totalQty, cmd, getParams;
  switch (moduleType) {
    case 'chest':
      typeId = chestType.value;
      totalQty = chestQty.value;
      cmd = 'item_openbox';
      getParams = (qty) => ({ itemId: typeId, number: qty });
      break;
    case 'fishing':
      typeId = fishType.value;
      totalQty = fishQty.value;
      cmd = 'artifact_lottery';
      getParams = (qty) => ({ type: typeId, lotteryNumber: qty, newFree: true });
      break;
    case 'recruit':
      typeId = 1;
      totalQty = recruitQty.value;
      cmd = 'hero_recruit';
      getParams = (qty) => ({ recruitType: 1, recruitNumber: qty, byClub: false });
      break;
    case 'torch':
      typeId = torchType.value;
      totalQty = torchQty.value;
      cmd = 'item_consume';
      getParams = (qty) => ({ itemId: typeId, quantity: qty });
      break;
    default:
      return;
  }

  isRunning.value = true;
  runningType.value = moduleType;
  addLog(`开始执行: ${moduleType} x${totalQty}`);

  const batchSize = 10;
  const batches = Math.floor(totalQty / batchSize);
  const remainder = totalQty % batchSize;
  const totalBatches = batches + (remainder > 0 ? 1 : 0);
  addLog(`共 ${totalQty} 个，分 ${totalBatches} 批（每批 ${batchSize}，延迟 ${globalDelay.value >= 1000 ? (globalDelay.value / 1000) + 's' : globalDelay.value + 'ms'}）`);

  let batchIndex = 0;
  try {
    for (let i = 0; i < batches; i++) {
      batchIndex++;
      await tokenStore.sendMessageWithPromise(tokenId, cmd, getParams(batchSize), 15000);
      addLog(`第${batchIndex}/${totalBatches}批: ${batchSize} 个 (已完成 ${(i + 1) * batchSize}/${totalQty})`);
      if (globalDelay.value > 0) await delay(globalDelay.value);
    }
    if (remainder > 0) {
      batchIndex++;
      await tokenStore.sendMessageWithPromise(tokenId, cmd, getParams(remainder), 15000);
      addLog(`第${batchIndex}/${totalBatches}批: ${remainder} 个 (已完成 ${totalQty}/${totalQty})`);
    }

    // 宝箱：全部开完后领取一次积分，再刷新数据
    if (moduleType === 'chest') {
      addLog('🎁 领取宝箱积分奖励...');
      try {
        await tokenStore.sendMessageWithPromise(tokenId, 'item_batchclaimboxpointreward', {}, 15000);
        addLog('✅ 积分奖励领取成功', 'success');
      } catch (e) {
        addLog(`⚠️ 领取积分奖励异常: ${e.message}`, 'warning');
      }
      await delay(500);
    }

    // 刷新数据
    await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
    await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 5000);
    // 宝箱：显示当前积分进度
    if (moduleType === 'chest') {
      const chestProgress = progressList.value.find(p => p.id === 2);
      if (chestProgress) {
        addLog(`📊 宝箱积分: ${formatNum(chestProgress.current)} / ${formatNum(getMaxTarget(2))}`, 'info');
      }
    }
    addLog(`执行完成: ${moduleType} x${totalQty}`, 'success');
    message.success('消耗执行完毕');
  } catch (err) {
    _rec.failCount = 1;
    addLog(`执行失败: ${err.message}`, 'error');
    message.error(`消耗执行失败: ${err.message}`);
  } finally {
    if (_rec.failCount === 0) _rec.successCount = 1;
    finishTaskRecord(_rec);
    isRunning.value = false;
    runningType.value = null;
  }
};

// 使用消耗活动道具（道具ID/数量可在界面手动输入，默认 5279 / 0=全部）
const executeUseActivityItem = async () => {
  if (!tokenStore.selectedToken) { message.warning('请先选择Token'); return; }
  const tokenId = tokenStore.selectedToken.id;
  const _rec = addTaskRecord({ name: '消耗-使用道具', totalAccounts: 1, isManual: true });
  const ACTIVITY_ITEM_ID = Number(consumeItemId.value) || 5279;

  isRunning.value = true;
  runningType.value = 'useActivityItem';
  try {
    // 刷新道具数量（按账号写入并读取，避免并发时被别的账号响应覆盖）
    const roleBody = await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
    applyRoleData(tokenId, roleBody);
    await delay(300);
    const role = getTokenRoleData(tokenId);
    const owned = manager.getItemCount(role?.items, ACTIVITY_ITEM_ID);
    if (owned <= 0) {
      addLog(`🎁 无道具(ID:${ACTIVITY_ITEM_ID})，跳过`, 'warning');
      message.warning(`无道具(ID:${ACTIVITY_ITEM_ID})`);
      return;
    }
    const quantity = Number(consumeItemQty.value) > 0
      ? Math.min(Number(consumeItemQty.value), owned)
      : owned;
    addLog(`🎁 道具(ID:${ACTIVITY_ITEM_ID}) 拥有 x${owned}，使用 x${quantity}`, 'info');
    try {
      await tokenStore.sendMessageWithPromise(tokenId, 'item_openpack', { itemId: ACTIVITY_ITEM_ID, number: quantity, index: 0 }, 15000);
      addLog(`✅ 道具(ID:${ACTIVITY_ITEM_ID}) x${quantity} 使用成功`, 'success');
      message.success(`使用道具 x${quantity} 成功`);
      // 使用成功过的道具ID自动记入历史记录，方便下次直接选择
      recordItemIdToHistory(ACTIVITY_ITEM_ID);
    } catch (e) {
      if ((e.message || '').includes('3200020')) {
        addLog('ℹ️ 消耗活动道具已领取过', 'info');
        message.info('已领取过');
      } else {
        addLog(`❌ 道具使用失败: ${e.message}`, 'error');
        message.error(`道具使用失败: ${e.message}`);
      }
    }
    // 刷新数据
    await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
    await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 5000);
  } catch (err) {
    _rec.failCount = 1;
    addLog(`❌ 使用道具失败: ${err.message}`, 'error');
    message.error(`失败: ${err.message}`);
  } finally {
    if (_rec.failCount === 0) _rec.successCount = 1;
    finishTaskRecord(_rec);
    isRunning.value = false;
    runningType.value = null;
  }
};

// ====== 消耗助威道具 ======
const executeAutumnUseItem = async () => {
  if (!tokenStore.selectedToken) { message.warning('请先选择Token'); return; }
  const tokenId = tokenStore.selectedToken.id;
  const _rec = addTaskRecord({ name: '消耗-助威道具', totalAccounts: 1, isManual: true });
  const token = tokenStore.selectedToken;
  isRunning.value = true;
  runningType.value = 'autumnUseItem';
  try {
    // 获取背包中助威道具(ID:5278)的剩余数量
    const roleInfoRes = await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
    const role = roleInfoRes?.role || roleInfoRes?.data?.role || {};
    const CHEER_ITEM_ID = Number(cheerItemId.value) || 5278;
    const cheerItemCount = Number(role.items?.[CHEER_ITEM_ID]?.quantity || 0);
    if (cheerItemCount <= 0) {
      addLog(`⚠️ 助威道具(ID:${CHEER_ITEM_ID})不足，跳过`, 'warning');
      message.warning(`助威道具(ID:${CHEER_ITEM_ID})不足`);
      return;
    }
    // 当输入为0时使用全部数量，输入>0时使用指定数量
    const inputQty = cheerQty.value || 0;
    const useNum = inputQty > 0
      ? Math.min(inputQty, cheerItemCount, 3000)
      : Math.min(cheerItemCount, 3000);
    addLog(`🥁 使用助威道具(ID:${CHEER_ITEM_ID}) x${useNum} (背包: ${cheerItemCount})`, 'info');
    await tokenStore.sendMessageWithPromise(tokenId, 'autumn_useitem', { itemNum: useNum }, 8000);
    addLog('✅ 消耗助威道具完成', 'success');
    message.success(`消耗助威道具完成 (x${useNum})`);
    // 使用成功过的道具ID自动记入历史记录
    recordItemIdToHistory(CHEER_ITEM_ID);
    // 刷新数据
    await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
    await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 5000);
  } catch (err) {
    _rec.failCount = 1;
    addLog(`❌ 助威失败: ${err.message}`, 'error');
    message.error(`助威失败: ${err.message}`);
  } finally {
    if (_rec.failCount === 0) _rec.successCount = 1;
    finishTaskRecord(_rec);
    isRunning.value = false;
    runningType.value = null;
  }
};

// ====== 兑换购买 ======
const showExchangeModal = ref(false);
// 是否启动执行里程碑逻辑（默认不勾选；不勾选则不领取里程碑进度奖励）
const runMilestone = ref(loadLS('consume_run_milestone', false));
watch(runMilestone, (v) => saveLS('consume_run_milestone', !!v));

// 兜底商品表（仅在游戏数据里识别不到商品列表时使用；真实 goodsId 一律由 activity_get 动态解析）
const FALLBACK_EXCHANGE_GOODS = EXCHANGE_GOODS_FALLBACK.map((g) => ({
  suffix: g.index,
  name: g.name,
  maxCount: g.maxCount,
}));
// 兑换商店商品列表：优先由「从游戏数据解析出的真实 goodsId」填充
const exchangeGoodsList = ref(
  FALLBACK_EXCHANGE_GOODS.map(g => ({ ...g, goodsId: null, checked: false, quantity: 1 })),
);
// 'game' = 来自游戏数据；'fallback' = 未识别到，使用兜底拼接ID
const exchangeShopSource = ref('fallback');

// 打开兑换弹窗：先拉一次活动数据，用游戏数据里的真实商品列表填充
const openExchangeModal = async () => {
  showExchangeModal.value = true;
  const tokenId = tokenStore.selectedToken?.id;
  if (!tokenId) return;
  try {
    const actBody = await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 8000);
    applyActivityData(tokenId, actBody);
  } catch (e) {
    addLog(`⚠️ 获取活动数据失败，使用已有数据解析商品: ${e.message}`, 'warning');
  }
  const shop = resolveExchangeShop(getTokenActivityData(tokenId));
  if (shop?.goods?.length > 0) {
    exchangeGoodsList.value = shop.goods.map(g => ({
      goodsId: g.goodsId,
      suffix: null,
      index: g.index,
      name: g.name,
      maxCount: g.maxCount || 999,
      checked: false,
      quantity: 1,
    }));
    exchangeShopSource.value = 'game';
    const firstId = shop.goods[0]?.goodsId;
    const lastId = shop.goods[shop.goods.length - 1]?.goodsId;
    addLog(
      `🏪 兑换商店已就绪：activityId=${shop.activityId}（来源 ${shop.source}），商品 ${shop.goods.length} 个，goodsId ${firstId}~${lastId}`,
      'success',
    );
  } else {
    exchangeGoodsList.value = FALLBACK_EXCHANGE_GOODS.map(g => ({
      ...g,
      index: g.suffix,
      goodsId: null,
      checked: false,
      quantity: 1,
    }));
    exchangeShopSource.value = 'fallback';
    addLog(
      `⚠️ 未能从游戏数据识别兑换商品列表，暂用内置兜底ID（条目结构: ${(shop?.entryFields || []).join(' | ') || '无'}）`,
      'warning',
    );
  }
};

const executeActivityExchange = async () => {
  if (!tokenStore.selectedToken) { message.warning('请先选择Token'); return; }
  const tokenId = tokenStore.selectedToken.id;
  const _rec = addTaskRecord({ name: '消耗-兑换购买', totalAccounts: 1, isManual: true });
  showExchangeModal.value = false;
  isRunning.value = true;
  runningType.value = 'activityExchange';

  try {
    // 刷新活动数据
    addLog('🔄 获取活动数据...', 'info');
    const actBody = await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 5000);
    applyActivityData(tokenId, actBody);
    await delay(300);

    // 拉取角色数据，按「消耗活动填写的金道具ID」读取背包金道具数量（供数量输入 0 时自动使用）
    const goldId = Number(goldItemId.value) || 5280;
    let goldItemCount = 0;
    try {
      const roleBody = await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
      applyRoleData(tokenId, roleBody);
      const roleItems = roleBody?.role?.items || getTokenRoleData(tokenId)?.items || {};
      goldItemCount = manager.getItemCount(roleItems, goldId);
      addLog(`🟡 金道具（ID=${goldId}）背包数量 = ${goldItemCount}`, 'info');
    } catch (e) {
      addLog(`⚠️ 读取金道具数量失败: ${e?.message || e}`, 'warning');
    }

    // 兑换商店 activityId / goodsId 全部由本次 activity_get 的游戏数据动态解析（不写死、不按固定条目位置猜）
    const shopData = actBody || getTokenActivityData(tokenId);
    const shop = resolveExchangeShop(shopData);
    const exchangeActivityId = shop?.activityId || null;
    // 里程碑 activityId（抓包：activity_claimmilestone { activityId: 2609255 }，仅一个字段）
    const milestone = resolveMilestoneActivityId(shopData, exchangeActivityId, true);
    const milestoneActivityId = milestone?.activityId || null;

    if (!exchangeActivityId) {
      addLog('❌ 未找到兑换商店活动ID', 'error');
      message.error('未找到兑换商店，请确认活动是否开启');
      return;
    }
    const sourceText = {
      list: '游戏数据商品列表',
      record: '购买记录',
      slot: '同日期前缀…3槽位',
      position: '第3个条目位置',
    };
    addLog(
      `🏪 兑换商店 activityId=${exchangeActivityId}（来源: ${sourceText[shop?.source] || shop?.source || '未识别'}${shop?.listKey ? `，字段 ${shop.listKey}` : ''}），里程碑 activityId=${milestoneActivityId || '无'}（来源: ${MILESTONE_SOURCE_TEXT[milestone?.source] || milestone?.source || '未识别'}）`,
      'info',
    );

    const selectedItems = exchangeGoodsList.value.filter(i => i.checked);
    addLog(`🏪 开始购买 ${selectedItems.length} 个商品...`, 'info');

    // 购买选中商品（goodsId 优先取游戏数据里解析出的真实ID，取不到才按「activityId+两位序号」拼接）
    let successCount = 0;
    for (const item of selectedItems) {
      let goodsId = Number(item.goodsId) || null;
      if (!goodsId) goodsId = resolveExchangeGoodsId(shop, item.index ?? item.suffix ?? item.name);
      if (!goodsId) {
        addLog(`⚠️ ${item.name}: 未能解析出 goodsId，跳过`, 'warning');
        continue;
      }
      // 数量为 0 表示「按消耗活动金道具数量自动购买」：使用背包中金道具（goldItemId）的实际数量
      let buyQty = item.quantity > 0 ? item.quantity : goldItemCount;
      if (item.quantity === 0 && goldItemCount <= 0) {
        addLog(`⚠️ ${item.name}: 金道具(ID=${goldId})数量为 0，跳过`, 'warning');
        continue;
      }
      addLog(`🛒 购买 ${item.name}（goodsId=${goodsId}，x${buyQty}${item.quantity === 0 ? '，0=按金道具数量' : ''}）`, 'info');
      try {
        await tokenStore.sendMessageWithPromise(tokenId, 'activity_exchange', {
          activityId: exchangeActivityId, goodsId, quantity: buyQty
        }, 5000);
        successCount++;
        addLog(`✅ ${item.name} 购买成功`, 'success');
      } catch (e) {
        if (e.message?.includes('400180') || e.message?.includes('限购') || e.message?.includes('已购买')) {
          addLog(`⚠️ ${item.name}: 已达限购数量，跳过`, 'warning');
        } else {
          addLog(`❌ ${item.name} 购买失败: ${e.message}`, 'error');
        }
      }
    }

    // 领取里程碑进度奖励（请求体只有 activityId；达标多档时逐档领取）
    // 仅当勾选「启动执行里程碑逻辑」时才执行，默认不执行
    if (runMilestone.value) {
      await claimMilestoneRewards(tokenId, shopData);
    } else {
      addLog('ℹ️ 未勾选执行里程碑，跳过里程碑领取', 'info');
    }

    message.success(`兑换完成: 成功${successCount}/${selectedItems.length}`);
    // 刷新数据
    await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
    await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 5000);
  } catch (err) {
    _rec.failCount = 1;
    addLog(`❌ 兑换失败: ${err.message}`, 'error');
    message.error(`失败: ${err.message}`);
  } finally {
    if (_rec.failCount === 0) _rec.successCount = 1;
    finishTaskRecord(_rec);
    isRunning.value = false;
    runningType.value = null;
    // 重置选择
    exchangeGoodsList.value.forEach(i => { i.checked = false; i.quantity = 1; });
  }
};

// 领取免费消耗道具
const executeClaimFreeItem = async () => {
  if (!tokenStore.selectedToken) { message.warning('请先选择Token'); return; }
  const tokenId = tokenStore.selectedToken.id;
  const _rec = addTaskRecord({ name: '消耗-免费道具', totalAccounts: 1, isManual: true });

  isRunning.value = true;
  runningType.value = 'claimFreeItem';
  try {
    // 获取活动数据（按账号写入并读取，goodsId 从本次返回的游戏数据推导）
    const actBody = await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 5000);
    applyActivityData(tokenId, actBody);
    await delay(300);
    const { freeActivityId, freeGoodsId, entryKeys } = resolveConsumeActivityIds(
      actBody || getTokenActivityData(tokenId),
    );
    if (!freeActivityId || !freeGoodsId) {
      addLog(`⚠️ 未找到免费道具活动条目（活动条目: ${entryKeys.slice(0, 10).join(',') || '无'}）`, 'warning');
      message.warning('未找到免费道具活动');
      return;
    }
    addLog(`🎁 领取免费道具 (界面ID: ${freeActivityId}, goodsId: ${freeGoodsId})...`, 'info');
    try {
      await tokenStore.sendMessageWithPromise(tokenId, 'activity_commonbuygoods', { goodsId: freeGoodsId, num: 1 }, 5000);
      addLog('✅ 免费道具领取成功', 'success');
      message.success('免费道具领取成功');
    } catch (e) {
      if (e.message?.includes('700010') || e.message?.includes('1100010')) {
        addLog('ℹ️ 免费道具已领取过', 'info');
        message.info('已领取过');
      } else {
        addLog(`❌ 免费道具领取失败: ${e.message}`, 'error');
        message.error(`领取失败: ${e.message}`);
      }
    }
    // 刷新数据
    await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
  } catch (err) {
    _rec.failCount = 1;
    addLog(`❌ 领取失败: ${err.message}`, 'error');
    message.error(`失败: ${err.message}`);
  } finally {
    if (_rec.failCount === 0) _rec.successCount = 1;
    finishTaskRecord(_rec);
    isRunning.value = false;
    runningType.value = null;
  }
};

// 里程碑 activityId 来源文案
const MILESTONE_SOURCE_TEXT = {
  slot5: '同日期前缀…5槽位',
  'exchange+2': '兑换ID+2',
  field: '里程碑字段',
  position5: '第5个条目位置',
  derive: '兑换ID+2(无活动数据)',
  none: '未识别',
};

/**
 * 领取里程碑进度奖励（activity_claimmilestone）
 * 抓包依据（2026-09-25）：activity_claimmilestone { activityId: 2609255 }
 * 请求体只有 activityId 一个字段；达标多档时重复调用逐档领取，直到返回「无可领取」
 * @returns {number} 成功领取的档数
 */
const claimMilestoneRewards = async (tokenId, actData) => {
  const data = actData || getTokenActivityData(tokenId);
  const exchange = resolveExchangeShop(data);
  const milestone = resolveMilestoneActivityId(data, exchange?.activityId || null, true);
  const activityId = milestone?.activityId || null;
  if (!activityId) {
    addLog('ℹ️ 未识别到里程碑活动ID，跳过里程碑领取', 'info');
    return 0;
  }
  addLog(
    `🎯 领取里程碑进度奖励 (activityId: ${activityId}，来源: ${MILESTONE_SOURCE_TEXT[milestone?.source] || milestone?.source || '未识别'})...`,
    'info',
  );
  let claimed = 0;
  for (let i = 0; i < MILESTONE_CLAIM_MAX_TIMES; i++) {
    try {
      await tokenStore.sendMessageWithPromise(tokenId, 'activity_claimmilestone', { activityId }, 5000);
      claimed++;
      await delay(resolveClaimStepDelay());
    } catch (e) {
      const notReached = isMilestoneNotReachedError(e.message);
      if (notReached || isMilestoneSkipError(e.message)) {
        if (claimed === 0) {
          addLog(notReached ? 'ℹ️ 里程碑进度奖励: 当前奖励未达标' : 'ℹ️ 里程碑进度暂无可领取', 'info');
        }
        break;
      }
      addLog(`⚠️ 里程碑领取失败: ${e.message}`, 'warning');
      break;
    }
  }
  if (claimed > 0) addLog(`✅ 里程碑进度奖励领取成功 x${claimed}`, 'success');
  return claimed;
};

// 领取消耗档位奖励 (1-100档)
const executeClaimTaskRewards = async () => {
  if (!tokenStore.selectedToken) { message.warning('请先选择Token'); return; }
  const tokenId = tokenStore.selectedToken.id;
  const _rec = addTaskRecord({ name: '消耗-档位奖励', totalAccounts: 1, isManual: true });

  isRunning.value = true;
  runningType.value = 'claimTaskRewards';
  try {
    // 获取活动数据（按账号写入并读取，避免读到旧数据或其它账号的数据）
    const actBody = await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 5000);
    applyActivityData(tokenId, actBody);
    await delay(300);
    const { consumeActivityId, entryKeys } = resolveConsumeActivityIds(actBody || getTokenActivityData(tokenId));
    if (!consumeActivityId) {
      addLog(`⚠️ 未找到消耗活动条目（活动条目: ${entryKeys.slice(0, 10).join(',') || '无'}）`, 'warning');
      message.warning('未找到消耗活动');
      return;
    }
    // 档位奖励（跑满 100 档）
    const tokenObj = tokenStore.selectedToken;
    const taskResult = await claimTaskRewards(tokenId, tokenObj?.name || '', actBody || getTokenActivityData(tokenId));
    // 里程碑进度奖励（activity_claimmilestone，独立 activityId）
    // 仅当勾选「启动执行里程碑逻辑」(runMilestoneMain) 时才执行，默认不执行
    let milestoneClaimed = 0;
    if (runMilestoneMain.value) {
      milestoneClaimed = await claimMilestoneRewards(tokenId, actBody || getTokenActivityData(tokenId));
    } else {
      addLog('ℹ️ 未勾选执行里程碑，跳过里程碑领取', 'info');
    }
    message.success(`领取完成: 成功${taskResult.claimed}档${milestoneClaimed > 0 ? `，里程碑${milestoneClaimed}档` : ''}`);
    // 刷新数据
    await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
    await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 5000);
  } catch (err) {
    _rec.failCount = 1;
    addLog(`❌ 领取失败: ${err.message}`, 'error');
    message.error(`失败: ${err.message}`);
  } finally {
    if (_rec.failCount === 0) _rec.successCount = 1;
    finishTaskRecord(_rec);
    isRunning.value = false;
    runningType.value = null;
  }
};

// 玄武活动奖励一键领取（免费抽奖 → 7天奖励(0~6) → 赐福抽奖(每次只抽1次) → 每日任务 → 本期任务 → 通行证 → 累抽奖励 → 多次赐福抽奖(可选，抽到报错停)）
const executeXuanwuClaim = async () => {
  if (!tokenStore.selectedToken) { message.warning('请先选择Token'); return; }
  if (xuanwuClaimTypes.value.length === 0) { message.warning('请至少选择一项领取内容'); return; }
  const tokenId = tokenStore.selectedToken.id;
  const selectedLabels = xuanwuClaimTypes.value.map(t => XUANWU_CLAIM_TYPE_LABELS[t] || t).join('+');

  isRunning.value = true;
  runningType.value = 'xuanwuClaim';
  try {
    // 活动信息预刷新：失败不阻断，claimXuanwuRewards 内部会自行推导前缀（含重试与缓存兜底）
    try {
      await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 5000);
      await delay(300);
    } catch (e) {
      addLog(`⚠️ 活动信息预刷新失败（不影响领取，将由领取流程重新推导）: ${e.message}`, 'warning');
    }
    addLog(`🐢 开始领取凤仪活动奖励【${selectedLabels}】...`, 'info');
    const stepDelay = resolveXuanwuStepDelay();
    addLog(`⚙️ 凤仪领取步骤间隔：${stepDelay}ms（跟随延迟设置，单账号自动加速）`, 'info');
    const stat = await claimXuanwuRewards({
      tokenStore,
      tokenId,
      delayMs: stepDelay,
      types: [...xuanwuClaimTypes.value],
      addLog: (msg, type) => addLog(msg, type || 'info'),
    });
    if (stat.skipped) {
      // 活动信息获取失败且无前缀缓存：整轮跳过，不用错误活动ID去请求
      message.warning('无法确定凤仪活动ID（活动信息获取失败且无缓存），本次已跳过，请稍后重试');
    } else {
      message.success(`凤仪活动领取完成: 7天奖励${stat.signDays}份，抽奖${stat.lottery}次，每日${stat.daily.claimed}项，本期${stat.phase.claimed}项，通行证${stat.pass ? '已领' : '未领'}，累抽${stat.lotteryCumulative}档`);
    }
    // 刷新数据
    await tokenStore.sendMessageWithPromise(tokenId, 'role_getroleinfo', {}, 8000);
    await tokenStore.sendMessageWithPromise(tokenId, 'activity_get', {}, 5000);
  } catch (err) {
    addLog(`❌ 凤仪活动领取失败: ${err.message}`, 'error');
    message.error(`失败: ${err.message}`);
  } finally {
    isRunning.value = false;
    runningType.value = null;
  }
};

// 初始化
onMounted(() => {
  refreshData();
});

// 防抖刷新：避免扫描/执行期间重复触发
let refreshTimer = null;
const debouncedRefresh = () => {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => refreshData(), 1000);
};

// 自动完成结束/异常中断时兜底清理，避免界面一直停留在旧的执行账号上（表现为数据失效）
watch(autoRunning, (v) => {
  if (!v) currentAutoTokenId.value = null;
});

// 只按 tokenId 监听：selectedToken 是对象，selectToken() 内部会 updateToken(token,{lastUsed})
// 生成新的对象引用，按对象监听会立刻二次触发，导致「切换账号连续拉 2 次活动数据」
let lastAutoRefreshTokenId = null;
let lastAutoRefreshAt = 0;
// 切换账号时正在拉取活动数据的账号（同一账号不并发重复拉，避免空响应覆盖有效数据）
const switchRefreshingIds = new Set();
watch(() => tokenStore.selectedToken?.id, async (newId) => {
  // 扫描或执行中不自动刷新
  if (isScanning.value || isRunning.value || autoRunning.value) return;
  if (!newId) return;
  // 同一账号 3 秒内的重复触发直接忽略
  if (newId === lastAutoRefreshTokenId && Date.now() - lastAutoRefreshAt < 3000) return;
  // 该账号正在拉活动数据时不重复发起（切换账号时可能有多处同时触发，重复请求易被限流，
  // 且后到的空响应会覆盖先到的有效数据 → 数据闪一下就没了）
  if (switchRefreshingIds.has(newId)) return;
  lastAutoRefreshTokenId = newId;
  lastAutoRefreshAt = Date.now();
  switchRefreshingIds.add(newId);
  // 中途又切走则放弃本次，避免把数据写脏
  const abandonIfSwitched = () => tokenStore.selectedToken?.id !== newId;

  // 等待 WebSocket 连接建立（最多等 8 秒）
  const wsStatus = tokenStore.getWebSocketStatus(newId);
  if (wsStatus !== 'connected') {
    isRefreshing.value = true;
    addLog(`⏳ 切换账号，等待连接...`, 'info');
    const connected = await new Promise((resolve) => {
      const timer = setInterval(() => {
        const s = tokenStore.getWebSocketStatus(newId);
        if (s === 'connected') { clearInterval(timer); resolve(true); }
        else if (s === 'error' || s === 'disconnected') { clearInterval(timer); resolve(false); }
      }, 500);
      setTimeout(() => { clearInterval(timer); resolve(false); }, 8000);
    });
    if (!connected) {
      addLog(`⚠️ 连接超时，无法获取活动数据`, 'warning');
      isRefreshing.value = false;
      return;
    }
    // 等待期间又切走了，放弃本次拉取，避免写脏其它账号的展示数据
    if (abandonIfSwitched()) { isRefreshing.value = false; switchRefreshingIds.delete(newId); return; }
  }

  // 连接已就绪，获取活动数据
  try {
    // 该账号已有有效活动数据时不再重复拉取（切回账号时避免二次刷新把界面闪空）
    if (!manager.resolveConsumeEntry(normalizeActivityMap(getTokenActivityData(newId))).activity) {
      const actBody = await tokenStore.sendMessageWithPromise(newId, 'activity_get', {}, 5000);
      if (abandonIfSwitched()) { switchRefreshingIds.delete(newId); return; }
      applyActivityData(newId, actBody);
    }
    const roleBody = await tokenStore.sendMessageWithPromise(newId, 'role_getroleinfo', {}, 8000);
    if (abandonIfSwitched()) { switchRefreshingIds.delete(newId); return; }
    applyRoleData(newId, roleBody);
    const token = tokenStore.selectedToken;
    addLog(`✅ 已获取 ${token?.name || '当前账号'} 的活动数据`, 'success');
  } catch (err) {
    addLog(`刷新失败: ${err.message}`, 'error');
  } finally {
    isRefreshing.value = false;
    switchRefreshingIds.delete(newId);
  }
});

// 切换到活动模块时等待2秒再刷新
watch(() => props.activeSection, async (newVal) => {
  if (newVal === 'activity') {
    await delay(2000);
    refreshData();
  }
});

// ====== 成员进度查询 ======
const LS_MEMBER_PROGRESS_KEY = 'consume_member_progress';
const showMemberProgressModal = ref(false);
const isQueryingMembers = ref(false);
const memberProgressList = ref(loadLS(LS_MEMBER_PROGRESS_KEY, []));
const memberFilterKeyword = ref('');
const queryProgress = ref({ current: 0, total: 0 });

const formatProgressNum = (v) => {
  if (v == null || v === 0) return '0';
  if (v >= 10000) return (v / 10000).toFixed(2) + '万';
  return String(v);
};

const getProgressColor = (current, target) => {
  if (!target || target === 0) return undefined;
  const ratio = current / target;
  if (ratio >= 1) return '#52c41a';
  if (ratio >= 0.8) return '#1890ff';
  if (ratio >= 0.5) return '#722ed1';
  return undefined;
};

const memberProgressColumns = [
  {
    title: '成员', key: 'name', width: 120, fixed: 'left',
    ellipsis: { tooltip: true },
    render: (row) => h('span', {
      style: `font-weight:600${row.error ? ';color:#d03050' : ''}`,
      title: row.error ? row.errorMsg : undefined,
    }, row.error ? `${row.name} ⚠` : row.name),
  },
  {
    title: '招募进度', key: 'recruit', width: 110,
    render: (row) => {
      const color = getProgressColor(row.recruit, row.recruitTarget);
      return h('span', { style: color ? `color:${color};font-weight:600` : '' }, formatProgressNum(row.recruit));
    },
  },
  {
    title: '宝箱进度', key: 'chest', width: 110,
    render: (row) => {
      const color = getProgressColor(row.chest, row.chestTarget);
      return h('span', { style: color ? `color:${color};font-weight:600` : '' }, formatProgressNum(row.chest));
    },
  },
  {
    title: '金砖进度', key: 'gold', width: 110,
    render: (row) => {
      const color = getProgressColor(row.gold, row.goldTarget);
      return h('span', { style: color ? `color:${color};font-weight:600` : '' }, formatProgressNum(row.gold));
    },
  },
  {
    title: '鱼竿进度', key: 'fish', width: 110,
    render: (row) => {
      const color = getProgressColor(row.fish, row.fishTarget);
      return h('span', { style: color ? `color:${color};font-weight:600` : '' }, formatProgressNum(row.fish));
    },
  },
  {
    title: '盐罐进度', key: 'torch', width: 100,
    render: (row) => {
      const color = getProgressColor(row.torch, row.torchTarget);
      return h('span', { style: color ? `color:${color};font-weight:600` : '' }, String(row.torch || 0));
    },
  },
  {
    title: '消耗道具', key: 'ordinaryItem', width: 90,
    render: (row) => h('span', { style: 'color:#722ed1;font-weight:600' }, String(row.ordinaryItem || 0)),
  },
  {
    title: '活动金道具', key: 'goldItem', width: 90,
    render: (row) => h('span', { style: 'color:#fa8c16;font-weight:600' }, String(row.goldItem || 0)),
  },
];

const filteredMemberProgressList = computed(() => {
  const kw = memberFilterKeyword.value.trim().toLowerCase();
  if (!kw) return memberProgressList.value;
  return memberProgressList.value.filter(m => m.name.toLowerCase().includes(kw));
});

// ====== 导出图片 / 导出文档（复用统一导出工具，APK 环境自动走 Capacitor Filesystem + Share 分享） ======
const exportingImage = ref(false);
const exportingDoc = ref(false);

const exportDateStr = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

// 成员进度导出用的行数据（与表格列一致）
const buildExportRows = () =>
  filteredMemberProgressList.value.map((r) => [
    r.name,
    formatProgressNum(r.recruit),
    formatProgressNum(r.chest),
    formatProgressNum(r.gold),
    formatProgressNum(r.fish),
    String(r.torch || 0),
    String(r.ordinaryItem || 0),
    String(r.goldItem || 0),
  ]);

const EXPORT_HEADERS = ['成员', '招募进度', '宝箱进度', '金砖进度', '鱼竿进度', '盐罐进度', '消耗道具', '活动金道具'];

// 构造纯 HTML 表格（含全部成员），用于图片导出，避开虚拟滚动只渲染可见行的问题
const buildMemberTableHtml = () => {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let html = '<table border="1" cellspacing="0" cellpadding="6" style="border-collapse:collapse;font-size:14px;font-family:sans-serif;color:#333;">';
  html += '<thead><tr style="background:#f5f5f5;">' + EXPORT_HEADERS.map((hd) => `<th style="padding:6px 10px;">${esc(hd)}</th>`).join('') + '</tr></thead><tbody>';
  for (const cells of buildExportRows()) {
    html += '<tr>' + cells.map((c) => `<td style="padding:6px 10px;">${esc(c)}</td>`).join('') + '</tr>';
  }
  html += '</tbody></table>';
  return html;
};

// 导出图片：离屏渲染完整表格为 Canvas，再走统一导出（APK 唤起分享）
const exportMemberImage = async () => {
  if (!filteredMemberProgressList.value.length) {
    message.warning('暂无成员数据，无法导出图片');
    return;
  }
  const isInApk = !!window.Capacitor;
  exportingImage.value = true;
  message.info(isInApk ? '正在生成图片并唤起系统分享…' : '正在生成图片…');
  const container = document.createElement('div');
  container.style.cssText = 'position:absolute;left:-10000px;top:0;background:#fff;padding:16px;';
  container.innerHTML = '<div style="font-size:18px;font-weight:700;margin-bottom:12px;color:#333;">成员消耗活动进度</div>' + buildMemberTableHtml();
  document.body.appendChild(container);
  try {
    const { default: html2canvas } = await import('html2canvas');

    const canvas = await html2canvas(container, { scale: 2, backgroundColor: '#fff', logging: false });
    const ok = await downloadCanvasAsImage(canvas, `成员消耗活动进度_${exportDateStr()}.png`);
    message.success(ok ? (isInApk ? '图片已生成，请选择保存/分享' : '图片已生成并开始下载') : '图片生成失败');
  } catch (e) {
    console.error('[导出图片] 失败:', e);
    message.error('导出图片失败：' + (e?.message || e));
  } finally {
    if (container.parentNode) container.parentNode.removeChild(container);
    exportingImage.value = false;
  }
};

// 导出文档：构造 XLSX 工作簿并走统一导出（APK 唤起分享）
const exportMemberDocument = async () => {
  if (!filteredMemberProgressList.value.length) {
    message.warning('暂无成员数据，无法导出文档');
    return;
  }
  const isInApk = !!window.Capacitor;
  exportingDoc.value = true;
  message.info(isInApk ? '正在生成文档并唤起系统分享…' : '正在生成文档…');
  try {
    // 动态加载 xlsx（仅在真正导出时下载，避免拖慢首屏）
    const XLSX = await import('xlsx');
    const ws = XLSX.utils.aoa_to_sheet([EXPORT_HEADERS, ...buildExportRows()]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '成员进度');
    const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([wbout], { type: 'application/octet-stream' });
    const ok = await downloadFile(blob, `成员消耗活动进度_${exportDateStr()}.xlsx`);
    message.success(ok ? (isInApk ? '文档已生成，请选择保存/分享' : '文档已生成并开始下载') : '文档生成失败');
  } catch (e) {
    console.error('[导出文档] 失败:', e);
    message.error('导出文档失败：' + (e?.message || e));
  } finally {
    exportingDoc.value = false;
  }
};

const scanMemberProgress = async (token) => {
  const name = token.name || token.server || token.id.slice(0, 8);
  const tokenId = token.id;

  // 确保连接
  const connected = await ensureScanConnection(tokenId, token);
  if (!connected) {
    return { id: tokenId, name, error: true, recruit: 0, chest: 0, gold: 0, fish: 0, torch: 0, ordinaryItem: 0, goldItem: 0 };
  }
  await delay(300);

  // 直接使用返回值，避免从共享gameData读取导致并发数据错乱
  let actBody = null;
  let roleBody = null;
  let errMsg = null;
  try {
    actBody = await sendWithRetry(tokenId, 'activity_get', {}, 10000);
    applyActivityData(tokenId, actBody);
  } catch (e) {
    errMsg = `活动数据获取失败: ${e?.message || '超时'}`;
    addLog(`⚠️ ${name} ${errMsg}`, 'warning');
  }
  try {
    roleBody = await sendWithRetry(tokenId, 'role_getroleinfo', {}, 10000);
    applyRoleData(tokenId, roleBody);
  } catch (e) {
    addLog(`⚠️ ${name} 角色数据获取失败: ${e?.message || '超时'}`, 'warning');
  }

  const actData = normalizeActivityMap(actBody || getTokenActivityData(tokenId));
  const entry = manager.resolveConsumeEntry(actData);
  if (!entry.activity) {
    const keys = Object.keys(actData || {});
    errMsg = errMsg || `未解析到消耗活动条目（条目 ${keys.length} 个${keys.length ? `: ${keys.slice(0, 8).join(',')}` : ''}）`;
    addLog(`⚠️ ${name} ${errMsg}`, 'warning');
  }
  const progList = manager.calculateProgressList(actData);

  const recruitProg = progList.find(p => p.id === 1);
  const chestProg = progList.find(p => p.id === 2);
  const fishProg = progList.find(p => p.id === 3);
  const torchProg = progList.find(p => p.id === 4);
  const goldProg = progList.find(p => p.id === 5);

  const items = roleBody?.role?.items || getTokenRoleData(tokenId)?.items || {};
  const ordinaryItem = manager.getItemCount(items, Number(consumeItemId.value) || 5279); // 消耗活动道具（item_openpack调用）
  const goldItem = manager.getItemCount(items, Number(goldItemId.value) || 5280);         // 活动金道具

  return {
    id: tokenId, name, error: !!errMsg, errorMsg: errMsg || '',
    entryKey: entry?.key || null,
    recruit: recruitProg?.current || 0, recruitTarget: recruitProg?.nextTarget || 0,
    chest: chestProg?.current || 0, chestTarget: chestProg?.nextTarget || 0,
    gold: goldProg?.current || 0, goldTarget: goldProg?.nextTarget || 0,
    fish: fishProg?.current || 0, fishTarget: fishProg?.nextTarget || 0,
    torch: torchProg?.current || 0, torchTarget: torchProg?.nextTarget || 0,
    ordinaryItem, goldItem,
  };
};

const queryAllMembersProgress = async () => {
  const tokens = allTokens.value;
  if (tokens.length === 0) { message.warning('无Token可查询'); return; }

  isQueryingMembers.value = true;
  memberProgressList.value = [];
  saveLS(LS_MEMBER_PROGRESS_KEY, []);
  queryProgress.value = { current: 0, total: tokens.length };

  const savedTokenId = tokenStore.selectedToken?.id;
  // 记录查询开始前就已连接的账号，查完只断开「本次仅为查询而建立的」连接，
  // 保留用户原本已存在的连接（含主界面实时连接），避免误断主连接
  const connectedAtStart = new Set(
    tokens.filter((t) => tokenStore.getWebSocketStatus(t.id) === 'connected').map((t) => t.id),
  );

  // 并发池
  const results = new Array(tokens.length);
  let nextIdx = 0;
  const worker = async () => {
    while (nextIdx < tokens.length) {
      const idx = nextIdx++;
      results[idx] = await scanMemberProgress(tokens[idx]);
      queryProgress.value.current = idx + 1;
    }
  };
  const workers = Array.from(
    { length: Math.min(SCAN_CONCURRENCY, tokens.length) },
    () => worker()
  );
  await Promise.all(workers);

  // 并发阶段未拿到数据的账号串行重查一轮：3 路并发建连时握手失败较常见，
  // 串行重连不再争抢连接资源，绝大多数「连不上」的账号这一轮就能补上
  const failedIdx = results.map((r, i) => (r?.error ? i : -1)).filter((i) => i >= 0);
  if (failedIdx.length > 0) {
    addLog(`🔁 ${failedIdx.length} 个账号未取到数据，串行重查一轮...`, 'warning');
    for (const i of failedIdx) {
      if (isQueryingMembers.value === false) break;
      results[i] = await scanMemberProgress(tokens[i]);
      await delay(500);
    }
  }

  memberProgressList.value = results.filter(Boolean);
  saveLS(LS_MEMBER_PROGRESS_KEY, memberProgressList.value);
  const failCount = memberProgressList.value.filter(m => m.error).length;
  if (failCount > 0) {
    addLog(`⚠️ 成员进度查询完成，但有 ${failCount}/${memberProgressList.value.length} 个账号未拿到活动数据（表格里标红 ⚠，悬停看原因）`, 'warning');
    message.warning(`查询完成，${failCount} 个账号未拿到数据`);
  } else {
    message.success(`查询完成，共 ${memberProgressList.value.length} 个成员`);
  }

  if (savedTokenId) tokenStore.selectToken(savedTokenId);

  // 断开本次仅为查询而建立的连接，保留查询前已连接的账号（含主连接）
  for (const t of tokens) {
    if (!connectedAtStart.has(t.id)) {
      try { tokenStore.closeWebSocketConnection(t.id); } catch (_) { /* 忽略 */ }
    }
  }

  isQueryingMembers.value = false;
};
</script>

<style scoped lang="scss">
.consume-activity-card {
  background: var(--bg-secondary);
  border-radius: var(--radius-lg);
  padding: 12px 16px;
  border: 1px solid var(--border-light);
  font-size: 12px;
}

/* ---- Header ---- */
.ca-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}
.ca-header-left {
  display: flex; align-items: center; gap: 6px;
  .ca-icon { font-size: 1rem; }
  .ca-title { font-weight: 700; font-size: 13px; color: var(--text-primary); }
}
.ca-header-right {
  display: flex; align-items: center; gap: 8px;
}
.ca-delay {
  display: flex; align-items: center; gap: 4px; color: var(--text-secondary); font-size: 11px;
}

/* ---- Section Title ---- */
.ca-section-title {
  font-weight: 600; font-size: 12px; color: var(--text-primary);
  margin-bottom: 6px;
  display: flex; align-items: center; gap: 5px;
}
.ca-empty { color: var(--text-tertiary); text-align: center; padding: 10px 0; font-size: 11px; }
.ca-empty-sm { color: var(--text-tertiary); text-align: center; padding: 4px 0; font-size: 10px; }

/* ---- Progress Grid (compact) ---- */
.ca-progress-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: 6px;
  margin-bottom: 10px;
}
.ca-progress-cell {
  background: var(--bg-tertiary);
  border-radius: 5px;
  padding: 5px 8px;
}
.cell-top {
  display: flex; justify-content: space-between; align-items: baseline;
  margin-bottom: 2px;
  .cell-name { font-weight: 600; color: var(--text-primary); font-size: 11px; }
  .cell-nums { font-family: var(--font-mono); font-size: 10px; color: var(--text-secondary);
    b { color: var(--primary-color); &.done { color: #52c41a; } }
    .cell-sep { margin: 0 1px; color: var(--text-tertiary); }
  }
}

/* ---- Main 2-column layout ---- */
.ca-main {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
  margin-bottom: 10px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border-light);
}
.ca-main-left, .ca-main-right { min-width: 0; }

/* ---- Resource Table ---- */
.ca-table { width: 100%; }
.ca-table-row {
  display: grid;
  /* 两行式布局：第一行「名称 + 操作按钮」，第二行「库存标签 + 输入控件」，
     控件与库存各自独占一行，互不挤压，不会重叠或错位换行 */
  grid-template-columns: 86px 1fr;
  grid-template-areas:
    "type ctrl"
    "stock stock";
  gap: 3px 6px;
  align-items: center;
  padding: 5px 0;
  border-bottom: 1px dashed var(--border-light);
  &:last-child { border-bottom: none; }

  .col-type {
    grid-area: type;
    font-weight: 600; color: var(--text-primary); font-size: 11px;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .col-stock {
    grid-area: stock;
    display: flex; flex-wrap: wrap; gap: 3px 4px; align-items: center;
    min-width: 0;
  }
  .col-ctrl {
    grid-area: ctrl;
    display: flex; align-items: center; gap: 3px; flex-wrap: wrap; justify-content: flex-end;
    min-width: 0;
  }
}
/* 长说明文本：允许换行、不撑破布局（如玄武活动行） */
.stock-desc {
  font-size: 10px;
  color: var(--text-secondary);
  line-height: 1.5;
  min-width: 0;
  word-break: break-all;
}
.stock-item {
  font-size: 10px; color: var(--text-secondary);
  padding: 1px 5px;
  background: var(--bg-tertiary);
  border-radius: 3px;
  white-space: nowrap;
  flex-shrink: 0; /* 数量标签不被压缩，空间不足时由弹性控件收缩/换行 */
  b { margin-left: 2px; color: var(--text-primary); font-weight: 600; }
}

/* 积分内嵌 */
.ca-points-inline {
  display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
  padding-top: 8px; margin-top: 6px;
  border-top: 1px dashed var(--border-light);
  .pts-label { font-weight: 600; font-size: 11px; color: var(--text-primary); }
  .pts-chip {
    font-size: 10px; color: var(--text-secondary);
    background: var(--bg-tertiary); border-radius: 3px; padding: 1px 6px;
    b { color: var(--primary-color); font-weight: 600; }
  }
  .pts-next { font-size: 10px; color: var(--text-tertiary); margin-left: auto; }
}

/* ---- Scan compact ---- */
.ca-scan-compact {
  margin-bottom: 10px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--border-light);
}
.ca-scan-head {
  display: flex; align-items: center; gap: 6px; margin-bottom: 6px;
}
.ca-scan-targets {
  display: flex; align-items: center; gap: 6px; margin-bottom: 6px;
  .target-item {
    display: inline-flex; align-items: center; gap: 2px; font-size: 11px;
  }
}
.ca-scan-list {
  display: flex; flex-wrap: wrap; gap: 4px; max-height: 80px; overflow-y: auto;
  .scan-chip {
    display: inline-flex; align-items: center; gap: 4px;
    padding: 3px 9px; border-radius: 12px; font-size: 12px;
    border: 1px solid transparent;
    &.ok { background: rgba(82,196,26,.08); border-color: #52c41a; color: #52c41a; }
    .scan-chip-name { font-weight: 600; max-width: 100px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  }
}

/* ---- Auto complete compact ---- */
.ca-auto-compact {
  /* no extra padding */
}
.ca-member-bar {
  display: flex; align-items: center; gap: 6px; margin-bottom: 5px;
  .member-count { font-size: 12px; color: var(--primary-color); font-weight: 600; }
  .member-excluded { font-size: 11px; color: #52c41a; }
}
.ca-member-list {
  display: flex; flex-wrap: wrap; gap: 5px; margin-bottom: 8px; max-height: 90px; overflow-y: auto;
  .member-chip {
    display: inline-flex; align-items: center; gap: 3px;
    padding: 3px 10px; border-radius: 12px; cursor: pointer;
    background: var(--bg-tertiary); border: 1px solid transparent;
    font-size: 12px; color: var(--text-secondary); transition: all .15s;
    input { display: none; }
    &.active { border-color: var(--primary-color); background: rgba(var(--primary-color-rgb, 24,144,255),.08); color: var(--primary-color); font-weight: 600; }
    .chip-name { max-width: 110px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  }
}
.ca-auto-step {
  background: var(--bg-tertiary);
  border-radius: 5px;
  padding: 4px 6px;
  text-align: center;
  font-size: 11px;
  font-weight: 600;
  color: var(--primary-color);
  margin-bottom: 6px;
}
.ca-auto-plan {
  background: var(--bg-tertiary);
  border-radius: 5px;
  padding: 4px 6px;
  margin-bottom: 6px;
}
.plan-line {
  font-size: 10px; color: var(--text-secondary); padding: 1px 0;
  &::before { content: '• '; color: var(--primary-color); }
}
.ca-auto-row {
  display: flex; align-items: center; gap: 4px; flex-wrap: wrap;
  .fish-target-label { font-size: 11px; }
  .fish-current { font-size: 10px; color: var(--primary-color); font-weight: 600; }
}

/* ---- Log ---- */
.ca-section-log { border-bottom: none !important; margin-bottom: 0; }
.ca-log {
  /* 日志区高度提升：原来 90px 只能看到 5~6 行，领取/自动完成的完整输出会被截断 */
  max-height: 240px;
  overflow-y: auto;
  font-size: 10px;
  font-family: var(--font-mono);
  background: var(--bg-tertiary);
  border-radius: 5px;
  padding: 3px 6px;
}
.ca-log-line {
  display: flex; gap: 5px; padding: 1px 0;
  .log-t { color: var(--text-tertiary); min-width: 52px; flex-shrink: 0; }
  .log-m { color: var(--text-secondary); }
  &.success .log-m { color: #52c41a; }
  &.error .log-m { color: #ef4444; }
  &.warning .log-m { color: #f59e0b; }
}
.gold-cost {
  font-size: 10px;
  color: #10b981;
  white-space: nowrap;
  &.over-budget { color: #ef4444; font-weight: 600; }
  b { font-size: 11px; }
}

/* ---- Responsive: narrow screen fallback ---- */
@media (max-width: 600px) {
  .ca-main { grid-template-columns: 1fr; gap: 10px; }
  .ca-progress-grid { grid-template-columns: repeat(2, 1fr); }
}

/* ---- Mobile responsive ---- */
@media (max-width: 768px) {
  .consume-activity-card { padding: 10px 12px; }

  /* Header: wrap to multiple lines */
  .ca-header {
    flex-wrap: wrap;
    gap: 8px;
  }
  .ca-header-left {
    flex-wrap: wrap;
    width: 100%;
    :deep(.n-select) { width: 140px !important; }
    .n-select { width: 140px !important; }
  }
  .ca-header-right {
    width: 100%;
    justify-content: flex-start;
  }

  /* Progress: 2 columns on mobile */
  .ca-progress-grid {
    grid-template-columns: repeat(2, 1fr);
  }

  /* Table rows: stack vertically（名称 → 按钮 → 库存/控件 依次单列） */
  .ca-table-row {
    grid-template-columns: 1fr;
    grid-template-areas:
      "type"
      "ctrl"
      "stock";
    gap: 4px;
    padding: 6px 0;
    .col-type { font-size: 12px; }
    .col-stock { gap: 4px; }
    .col-ctrl {
      justify-content: flex-start;
      flex-wrap: wrap;
    }
  }

  /* Auto row: wrap controls */
  .ca-auto-row {
    flex-wrap: wrap;
    gap: 6px;
  }

  /* Scan targets: wrap */
  .ca-scan-targets {
    flex-wrap: wrap;
    gap: 8px;
  }

  /* Member bar: full width search */
  .ca-member-bar {
    flex-wrap: wrap;
    gap: 6px;
    .n-input { width: 100% !important; margin-left: 0 !important; }
  }

  /* Scan head: wrap */
  .ca-scan-head {
    flex-wrap: wrap;
    gap: 6px;
  }

  /* Points inline: wrap */
  .ca-points-inline {
    .pts-next { margin-left: 0; width: 100%; }
  }

  /* Section title: allow wrap */
  .ca-section-title {
    flex-wrap: wrap;
  }
}

/* ---- Extra small screens ---- */
@media (max-width: 400px) {
  .ca-progress-grid { grid-template-columns: 1fr; }
  .ca-header-left {
    .n-select { width: 120px !important; }
  }
}
</style>
