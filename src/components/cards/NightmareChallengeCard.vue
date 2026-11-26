<template>
  <div class="nightmare-challenge-container">
    <!-- 页面标题 -->
    <div class="page-title">十殿阎罗挑战-组队</div>

    <!-- 初始化中 -->
    <div v-if="isInitializing" class="init-section">
      <n-spin size="small" />
      <span class="init-text">正在检查队伍状态...</span>
    </div>

    <!-- 主内容区（初始化完成后显示） -->
    <template v-if="!isInitializing">

    <!-- 队长信息 + 创建房间 -->
    <div class="captain-section">
      <div class="captain-info">
        <span class="label">队长：</span>
        <n-select
          :value="captainTokenId"
          :options="captainOptions"
          size="small"
          filterable
          style="width: 200px;"
          @update:value="switchCaptain"
        />
      </div>
      <div class="captain-actions">
        <div class="captain-btn-row">
          <n-button
            class="captain-main-btn"
            type="primary"
            @click="createRoom"
            :loading="isCreating"
            :disabled="!!teamId || isCreating"
          >
            {{ teamId ? '房间已创建' : '创建房间' }}
          </n-button>
          <n-button
            class="captain-main-btn"
            type="warning"
            @click="presetRef?.open()"
            style="color: #fff;"
          >
            设置和执行
          </n-button>
          <!-- 🆕 预设完成情况切换按钮（始终显示） -->
          <n-button 
            v-if="completedPresets.length > 0"
            class="captain-main-btn"
            type="info"
            @click="showCompletedPresets = !showCompletedPresets"
          >
            {{ showCompletedPresets ? '收起' : '完成记录' }} ({{ completedPresets.length }})
          </n-button>
        </div>
        <div class="captain-ctrl-row">
          <div class="captain-ctrl-item">
            <span class="ctrl-label">{{ isBackgroundMode ? '后台' : '前台' }}</span>
            <n-switch v-model:value="isBackgroundMode" size="small" />
          </div>
          <div class="captain-ctrl-item" title="预设间执行间隔">
            <span class="ctrl-label">间隔</span>
            <n-input-number
              v-model:value="presetDelaySec"
              :min="1"
              :max="300"
              :step="1"
              size="tiny"
              style="width: 70px;"
              @update:value="onPresetDelayChange"
            />
            <span class="ctrl-label">秒</span>
          </div>
          <div class="captain-ctrl-item" title="挑战失败后自动重新挑战的次数（0=不重试），定时任务的十殿预设同样生效">
            <span class="ctrl-label">失败重试</span>
            <n-input-number
              v-model:value="failRetryLimit"
              :min="0"
              :max="10"
              :step="1"
              size="tiny"
              style="width: 70px;"
              @update:value="onFailRetryLimitChange"
            />
            <span class="ctrl-label">次</span>
          </div>
          <n-tag type="success" v-if="teamId" size="small">
            TeamId: {{ teamId }}
          </n-tag>
        </div>
      </div>
    </div>

    <!-- ⏰ 定时启动 / 定时关闭（Cron，本地时间） -->
    <div class="schedule-section">
      <div class="schedule-row">
        <div class="schedule-item">
          <span class="ctrl-label">定时</span>
          <n-switch v-model:value="nightmareScheduleEnabled" size="small" />
        </div>
        <div class="schedule-item">
          <span class="ctrl-label">启动</span>
          <n-input
            v-model:value="nightmareScheduleStartCron"
            size="tiny"
            placeholder="0 21 * * *"
            style="width: 132px;"
            :status="nightmareStartCronValidation.valid ? undefined : 'error'"
          />
        </div>
        <div class="schedule-item">
          <span class="ctrl-label">关闭</span>
          <n-input
            v-model:value="nightmareScheduleCloseCron"
            size="tiny"
            placeholder="0 23 * * *"
            style="width: 132px;"
            :status="nightmareCloseCronValidation.valid ? undefined : 'error'"
          />
        </div>
        <n-button
          size="tiny"
          quaternary
          @click="onResetScheduleDefaults"
          title="恢复启动/关闭时间为默认值"
        >
          恢复默认
        </n-button>
        <n-tag size="tiny" :type="nightmareScheduleEnabled ? 'success' : 'default'">
          {{ nightmareScheduleEnabled ? `下次启动 ${nightmareNextStartText}` : "定时未开启" }}
        </n-tag>
        <n-tag v-if="nightmareScheduleState.executing" size="tiny" type="info">正在启动预设...</n-tag>
        <n-tag v-if="nightmareScheduleState.closePending" size="tiny" type="warning">
          等待预设结束后关闭
        </n-tag>
      </div>
      <div class="schedule-hint">
        格式「分 时 日 月 周」（本地时间）。到启动时间自动打开本界面，并执行「一键挑战预设」中已启用（队伍开关打开）的预设；
        到关闭时间自动关闭，若仍有预设队伍挑战中则等全部结束后再关闭。
        <template v-if="nightmareScheduleEnabled && nightmareCloseCronValidation.valid">
          预计下次关闭 {{ nightmareNextCloseText }}。
        </template>
      </div>
      <div v-if="!nightmareStartCronValidation.valid" class="schedule-error">
        启动表达式：{{ nightmareStartCronValidation.message }}
      </div>
      <div v-if="!nightmareCloseCronValidation.valid" class="schedule-error">
        关闭表达式：{{ nightmareCloseCronValidation.message }}
      </div>
    </div>

    <!-- 队伍成员列表（恢复队伍或创建房间后显示） -->
    <div class="team-members-section" v-if="teamMembers.length > 0">
      <div class="section-header">
        <span class="section-title">队伍成员（{{ teamMembers.length }}人）</span>
        <div class="header-actions">
          <n-tag size="small" :type="allPrepared ? 'success' : 'warning'">
            {{ allPrepared ? '全部已准备' : '等待准备' }}
          </n-tag>
          <n-button size="tiny" @click="refreshTeamMembers" :loading="isRefreshing">
            刷新
          </n-button>
        </div>
      </div>
      <div class="members-grid">
        <div
          v-for="(member, idx) in teamMembersWithTokens"
          :key="member.roleId || idx"
          class="member-card"
          :class="{ captain: idx === 0, prepared: member.prepared === 1 }"
        >
          <div class="member-avatar">
            <div v-if="idx !== 0" class="member-checkbox">
              <n-checkbox
                :checked="selectedMemberRoleIds.includes(String(member.roleId))"
                @update:checked="(val) => toggleMemberSelect(member.roleId, val)"
                size="small"
              />
            </div>
            <img
              v-if="member.headImg"
              :src="member.headImg"
              :alt="member.name"
              class="avatar-img"
              @error="($event.target.style.display = 'none')"
            />
            <div v-else class="avatar-placeholder">
              {{ (member.name || '?')[0] }}
            </div>
            <div class="member-prepared-badge" v-if="member.prepared === 1">✅</div>
          </div>
          <div class="member-info">
            <div class="member-name">
              {{ member.name }}
              <n-tag v-if="idx === 0" size="tiny" type="info">队长</n-tag>
              <n-tag v-if="member.matchedTokenId" size="tiny" type="success">已匹配</n-tag>
            </div>
            <div class="member-meta">
              <span class="meta-item">区服: {{ member.serverId }}</span>
              <span class="meta-item">战力: {{ formatPower(member.power) }}</span>
            </div>
            <div class="member-meta" v-if="member.legionName">
              <span class="meta-item">军团: {{ member.legionName }}</span>
            </div>
            <div class="member-status-row">
              <span class="status-label">枕头:</span>
              <span v-if="member.pillowCnt != null" :class="member.pillowCnt === 0 ? 'pillow-zero' : 'pillow-normal'">
                {{ member.pillowCnt }}
              </span>
              <span v-else class="pillow-unknown">?</span>
              <span v-if="member.pillowCnt === 0" class="pillow-warning">枕头不足</span>
              <span v-if="idx !== 0" class="status-label" style="margin-left:8px">准备:</span>
              <n-tag v-if="idx !== 0" size="tiny" :type="member.prepared === 1 ? 'success' : 'error'">
                {{ member.prepared === 1 ? '已准备' : '未准备' }}
              </n-tag>
              <n-tag v-if="member.presetSlot > 0" size="tiny" type="warning" style="margin-left:6px">
                阵容{{ member.presetSlot }}
              </n-tag>
            </div>
          </div>
          <!-- 准备/踢出/转让按钮（仅非队长成员显示） -->
          <div v-if="idx !== 0" class="member-actions">
            <n-button
              v-if="member.prepared !== 1"
              size="tiny"
              type="success"
              :loading="preparingRoleId === String(member.roleId)"
              :disabled="isPreparingMember && preparingRoleId !== String(member.roleId)"
              @click="prepareSingleMember(member)"
            >准备</n-button>
            <n-button size="tiny" type="warning" @click="transferLeader(member)" :loading="isTransferring">转让</n-button>
            <n-button size="tiny" type="error" @click="kickMember(member)" :loading="isKicking">踢出</n-button>
          </div>
        </div>
      </div>
    </div>

    <!-- 队友选择区域 -->
    <div class="teammate-section" v-if="teamId">
      <div class="section-header">
        <span class="section-title">选择队友（最多4人）</span>
        <span class="section-hint">仅显示同大区账号</span>
      </div>
      <div class="teammate-select">
        <n-select
          v-model:value="selectedTeammates"
          :options="teammateOptions"
          multiple
          placeholder="请选择队友（最多4人）"
          :max-tag-count="4"
          :maxlength="4"
          filterable
          clearable
          @update:value="handleTeammateChange"
        />
      </div>
    </div>

    <!-- 操作按钮区 -->
    <div class="action-section" v-if="teamId">
      <n-button
        v-if="false"
        type="info"
        @click="joinRoom"
        :loading="isJoining"
        :disabled="selectedTeammates.length === 0 || isJoining || isJoiningAndReady"
      >
        加入房间
      </n-button>
      <n-button
        type="primary"
        @click="joinAndReady()"
        :loading="isJoiningAndReady"
        :disabled="selectedTeammates.length === 0 || isJoining || isJoiningAndReady"
      >
        加入房间并准备
      </n-button>
      <n-button
        type="warning"
        @click="prepareSelected"
        :loading="isPreparing"
        :disabled="selectedMemberRoleIds.length === 0 || isPreparing"
      >
        准备选中队员 ({{ selectedMemberRoleIds.length }})
      </n-button>
      <n-button
        v-if="false"
        type="warning"
        @click="prepareAll"
        :loading="isPreparing"
        :disabled="teamMembers.length <= 1 || isPreparing"
        secondary
      >
        全部准备
      </n-button>
      <n-button
        type="success"
        @click="startBattle"
        :loading="isStarting"
        :disabled="isStarting"
      >
        开始战斗
      </n-button>
      <n-button
        type="info"
        @click="returnToBattleRoom"
        :loading="isReturningToRoom"
        :disabled="isReturningToRoom || !teamId"
        secondary
      >
        返回十殿房间
      </n-button>
      <n-button
        type="error"
        @click="dismissRoom"
        :loading="isDismissing"
        :disabled="isDismissing"
      >
        解散
      </n-button>
      <n-button
        v-if="false"
        type="info"
        @click="openTestBattle"
        secondary
      >
        打开测试战斗页
      </n-button>
    </div>

    <!-- 🆕 预设完成情况汇总 -->
    <div v-show="showCompletedPresets && completedPresets.length > 0" class="completed-presets-section">
      <div class="section-header">
        <div style="display: flex; align-items: center; gap: 8px;">
          <span class="section-title">📋 预设完成情况 ({{ completedPresets.length }})</span>
          <n-button 
            size="tiny" 
            @click="showCompletedPresets = false"
            type="default"
            quaternary
          >
            ▲ 收起
          </n-button>
        </div>
        <div style="display: flex; align-items: center; gap: 6px;">
          <span style="font-size: 12px; opacity: .8;">保留天数</span>
          <n-input-number
            v-model:value="completedRetentionDays"
            size="tiny"
            :min="0"
            :max="365"
            style="width: 88px;"
            title="完成记录保留天数：超过天数的记录自动清理；0 表示永不自动清理"
          />
          <span style="font-size: 12px; opacity: .6;">天</span>
          <n-button size="tiny" @click="clearCompletedPresets">清空记录</n-button>
        </div>
      </div>
      <div class="completed-stats">
        <div class="stat-item">
          <span class="stat-label">成功：</span>
          <span class="stat-value success">{{ completedPresets.filter(p => p.status === 'completed').length }}</span>
        </div>
        <div class="stat-item">
          <span class="stat-label">失败：</span>
          <span class="stat-value failed">{{ completedPresets.filter(p => p.status === 'failed').length }}</span>
        </div>
        <div class="stat-item">
          <span class="stat-label">停止：</span>
          <span class="stat-value stopped">{{ completedPresets.filter(p => p.status === 'stopped').length }}</span>
        </div>
      </div>
      <div class="completed-list">
        <div v-for="preset in completedPresets" :key="preset.id" class="completed-item">
          <div class="completed-info">
            <span class="preset-name">{{ preset.name }}</span>
            <n-tag size="small" :type="preset.status === 'completed' ? 'success' : preset.status === 'failed' ? 'error' : 'warning'">
              {{ preset.status === 'completed' ? '✅成功' : preset.status === 'failed' ? '❌失败' : '⏸️停止' }}
            </n-tag>
          </div>
          <div class="completed-meta">
            <span class="meta-time">完成时间：{{ formatTime(preset.completedAt) }}</span>
            <span v-if="preset.finalLevel" class="meta-level">最终关卡：第{{ preset.finalLevel }}关</span>
            <span v-if="preset.duration" class="meta-duration">耗时：{{ formatDuration(preset.duration) }}</span>
          </div>
        </div>
      </div>
    </div>
    
    <!-- 🆕 空状态提示 -->
    <div v-show="showCompletedPresets && completedPresets.length === 0" class="empty-presets-hint">
      <n-alert type="info" :bordered="false">
        📝 暂无预设完成记录。执行预设战斗后，完成情况将在此显示。
        <div style="display: flex; align-items: center; gap: 6px; margin-top: 8px;">
          <span>记录保留天数</span>
          <n-input-number
            v-model:value="completedRetentionDays"
            size="tiny"
            :min="0"
            :max="365"
            style="width: 88px;"
            title="完成记录保留天数：超过天数的记录自动清理；0 表示永不自动清理"
          />
          <span>天（0=不自动清理）</span>
        </div>
      </n-alert>
    </div>

    <!-- 战斗中状态页面 -->
    <div class="fighting-section" v-if="pageState === 'fighting'">
      <n-alert type="success" title="战斗中">
        十殿阎罗挑战进行中，TeamId: {{ teamId }}
      </n-alert>
      <p class="fighting-hint">更多战斗功能建设中...</p>
    </div>

    <!-- 后台战斗状态展示 -->
    <div v-if="activeBattles.length > 0" class="active-battles-section">
      <div class="section-header">
        <span class="section-title">后台战斗 ({{ activeBattles.length }})</span>
        <n-button size="tiny" type="error" @click="stopAllBattles">全部停止</n-button>
      </div>
      <div class="battles-grid">
      <div v-for="b in activeBattles" :key="b.preset.id" class="battle-status-item">
        <!-- 信息行：预设名 + 关卡 + Boss血量 -->
        <div class="battle-info-row">
          <span class="battle-preset-name">{{ b.preset.name }}</span>
          <n-tag size="small" :type="b.currentLevel > 0 ? 'success' : 'default'" :bordered="false" class="battle-level-tag">第{{ b.currentLevel || '?' }}关</n-tag>
          <span v-if="b.bossHp" class="boss-hp-tag" :class="{ 'boss-low': b.bossHp.curHp / b.bossHp.maxHp < 0.3, 'boss-mid': b.bossHp.curHp / b.bossHp.maxHp >= 0.3 && b.bossHp.curHp / b.bossHp.maxHp < 0.7 }">{{ formatHp(b.bossHp.curHp) }}/{{ formatHp(b.bossHp.maxHp) }}</span>
          <!-- ✅ 全队共享剩余恢复次数（开局1次，通关第4/6殿各+1） -->
          <n-tag v-if="b.recoverInfo" size="tiny" :type="b.recoverInfo.left > 0 ? 'info' : 'error'" :bordered="false">
            恢复 {{ b.recoverInfo.left }}/{{ b.recoverInfo.total }}
          </n-tag>
          <n-tag v-if="b.preset.waitLevel8" size="tiny" type="warning" class="battle-wait-tag">卡点</n-tag>
        </div>
        <!-- 控制行：时间 + 状态 + 操作按钮 -->
        <div class="battle-control-row">
          <span class="battle-time">{{ b.startedAtText || b.startedAt }}</span>
          <n-tag v-if="b.status === 'waiting_midnight'" size="small" type="warning">
            等待 00:01<template v-if="typeof b.remainMinutes === 'number'">（还剩 {{ b.remainMinutes }} 分钟）</template>
          </n-tag>
          <n-tag v-else-if="b.status === 'cooling'" size="small" type="info">冷却中</n-tag>
          <n-tag v-else-if="b.status === 'completed'" size="small" type="success">✅完成</n-tag>
          <n-tag v-else-if="b.status === 'failed'" size="small" type="error">❌失败</n-tag>
          <n-tag v-else-if="b.status === 'stopped'" size="small" type="warning">已停止</n-tag>
          <n-tag v-else size="small" type="info">战斗中</n-tag>
          <div class="battle-actions">
            <n-button
              v-if="b.status === 'running' || b.status === 'waiting_midnight' || b.status === 'cooling'"
              size="tiny" type="error" @click="b.battle.stop()"
            >停止</n-button>
            <n-button
              v-if="b.status === 'stopped' || b.status === 'failed'"
              size="tiny" type="warning" @click="reconnectAndContinue(b)"
            >重连继续</n-button>
            <n-button
              v-if="b.roomId || b.battle?.getRoomId?.()"
              size="tiny" type="primary" @click="enterFrontendBattle(b)"
            >进入战斗</n-button>
          </div>
        </div>
        
        <!-- 成员汇总行：点击展开/收起明细 -->
        <div
          v-if="b.members && b.members.length > 0"
          class="members-toggle-row"
          @click="toggleBattleMembers(b.preset.id)"
        >
          <span class="members-summary">
            成员 {{ b.members.length }} · 存活 {{ b.members.filter(m => !m.isAllHeroesDead).length }}<template v-if="b.attackRecords?.length"> · 已战 {{ b.attackRecords.length }}</template>
          </span>
          <span class="toggle-arrow">{{ expandedBattleMembers[b.preset.id] ? '收起 ▲' : '明细 ▼' }}</span>
        </div>
        <!-- 成员状态：grid布局 -->
        <div v-if="b.members && b.members.length > 0" v-show="expandedBattleMembers[b.preset.id]" class="members-grid">
          <div 
            v-for="(m, idx) in b.members" 
            :key="idx" 
            class="member-card"
          >
            <n-tag 
              size="small"
              :type="m.isAllHeroesDead ? 'error' : 'success'" 
              :bordered="false"
              class="member-tag"
              :class="{ 'member-fought': b.attackRecords?.includes(m.roleId) }"
            >
              {{ m.name }}{{ m.isAllHeroesDead ? '(亡)' : '' }}{{ b.attackRecords?.includes(m.roleId) ? '(已战)' : '' }}{{ m.recoverCount > 0 ? `(已恢复x${m.recoverCount})` : '' }}
            </n-tag>
            <div v-if="m.heroes && m.heroes.length > 0" class="member-heroes-row">
              <span 
                v-for="(hero, hIdx) in m.heroes" 
                :key="hIdx"
                class="hero-status-tag"
                :class="{ 'hero-alive': hero.isAlive, 'hero-dead': !hero.isAlive }"
                :title="`${hero.name}: ${hero.curHp}/${hero.curHp > 0 ? '存活' : '阵亡'}`"
              >
                {{ hero.name?.slice(0, 2) || '?' }}{{ hero.isAlive ? '' : '💀' }}
              </span>
            </div>
          </div>
        </div>
      </div>
      </div>
    </div>

    <!-- 操作日志区 -->
    <div class="log-section">
      <div class="log-header">
        <span class="log-title">操作日志</span>
        <n-button text size="tiny" @click="clearLogs">清空</n-button>
      </div>
      <div class="log-container" ref="logContainerRef" @scroll="onLogScroll">
        <div
          v-for="(log, idx) in operationLogs"
          :key="idx"
          class="log-entry"
          :class="log.type"
        >
          <span class="log-time">{{ log.time }}</span>
          <span class="log-msg">{{ log.msg }}</span>
        </div>
        <div v-if="operationLogs.length === 0" class="log-empty">
          暂无操作日志
        </div>
      </div>
    </div>
    </template>
    <!-- 一键挑战预设组件 -->
    <NightmarePreset
      ref="presetRef"
      :captain-token-id="captainTokenId"
      :member-token-ids="presetMemberTokenIds"
      @execute="onPresetExecute"
      @execute-all="onPresetExecuteAll"
    />
  </div>
</template>

<script setup>
import { ref, computed, nextTick, watch, onMounted, onBeforeUnmount } from "vue";
import { useRouter } from "vue-router";
import { useTokenStore } from "@/stores/tokenStore";
import { useMessage } from "naive-ui";
import NightmarePreset from "./NightmarePreset.vue";
import { NightmareAutoBattleService, getNightmareFailRetryLimit, isConnectionError } from "@/utils/nightmareAutoBattle";
import {
  nightmareScheduleEnabled,
  nightmareScheduleStartCron,
  nightmareScheduleCloseCron,
  nightmareStartCronValidation,
  nightmareCloseCronValidation,
  nightmareNextStartText,
  nightmareNextCloseText,
  nightmareScheduleState,
  resetNightmareScheduleSettings,
} from "@/composables/useNightmareSchedule";

// 模块级变量：跨组件 remount 持久化后台战斗实例
if (!window.__nightmareActiveBattles) {
  window.__nightmareActiveBattles = [];
}

const tokenStore = useTokenStore();
const router = useRouter();
const message = useMessage();

// 恢复定时（Cron）启动/关闭时间为默认值
const onResetScheduleDefaults = () => {
  resetNightmareScheduleSettings();
  message.success("定时设置已恢复为默认（启动/关闭时间）");
};

// ====== 后台战斗状态 ======
const activeBattles = ref([]); // { preset, battle, status, currentLevel, startedAt, bossHp }

// 🆕 预设完成情况记录
const COMPLETED_PRESETS_KEY = 'nightmare-completed-presets'; // 改 localStorage 持久化（刷新/重启不丢）
const COMPLETED_RETENTION_DAYS_KEY = 'nightmare-completed-retention-days'; // 记录保留天数
const completedPresets = ref([]); // { id, name, status, completedAt, finalLevel, duration }
const showCompletedPresets = ref(true); // 默认展开显示完成记录
const completedRetentionDays = ref(2); // 默认保留 2 天，超过则自动清理；0 = 永不自动清理

// 保存完成记录到 localStorage
const persistCompletedPresets = () => {
  try {
    localStorage.setItem(COMPLETED_PRESETS_KEY, JSON.stringify(completedPresets.value));
  } catch (e) {
    console.warn('保存预设完成记录失败:', e);
  }
};

// 按保留天数清理过期记录（completedAt 早于 N 天前的记录移除）
const cleanExpiredCompletedPresets = () => {
  const days = Number(completedRetentionDays.value);
  if (!Number.isFinite(days) || days <= 0) return; // 0 = 不自动清理
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const kept = completedPresets.value.filter((p) => {
    const t = new Date(p?.completedAt).getTime();
    return Number.isFinite(t) && t >= cutoff;
  });
  if (kept.length !== completedPresets.value.length) {
    completedPresets.value = kept;
    persistCompletedPresets();
  }
};

// 添加预设完成记录
const addCompletedPreset = (preset, status, finalLevel = 8, startTime = null) => {
  // ✅ startTime 可能为 null（解析失败/无记录）——不要把 null 当 0 或 NaN 用
  const duration = Number.isFinite(startTime) && startTime > 0
    ? Math.max(0, Math.round((Date.now() - startTime) / 1000))
    : 0;
  const completedAt = new Date().toISOString();
  completedPresets.value.unshift({
    // ✅ 记录唯一 id：模板用 :key="preset.id" 渲染完成记录，
    //    若直接用预设 id，同一预设第 2 次完成会产生重复 key，
    //    Vue 复用错节点导致状态标签/耗时串行错位。
    id: `${preset.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    presetId: preset.id,
    name: preset.name,
    status, // 'completed' | 'failed' | 'stopped'
    completedAt,
    finalLevel,
    duration,
  });
  // 限制最多显示 20 条记录
  if (completedPresets.value.length > 20) {
    completedPresets.value = completedPresets.value.slice(0, 20);
  }
  cleanExpiredCompletedPresets(); // 顺带清理过期项（页面长期开着也能清掉）
  persistCompletedPresets();
};

// 清空完成记录
const clearCompletedPresets = () => {
  completedPresets.value = [];
  try {
    localStorage.removeItem(COMPLETED_PRESETS_KEY);
  } catch (e) {
    console.warn('清空预设完成记录失败:', e);
  }
};

// 从 localStorage 加载完成记录，并在加载时清理过期项
const loadCompletedPresets = () => {
  try {
    const savedDays = localStorage.getItem(COMPLETED_RETENTION_DAYS_KEY);
    if (savedDays != null && Number.isFinite(Number(savedDays))) {
      completedRetentionDays.value = Math.max(0, Math.floor(Number(savedDays)));
    }
    const saved = localStorage.getItem(COMPLETED_PRESETS_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) completedPresets.value = parsed;
      cleanExpiredCompletedPresets();
    }
  } catch (e) {
    console.warn('加载预设完成记录失败:', e);
  }
};

// 修改保留天数：立即清理并持久化设置
watch(completedRetentionDays, (days) => {
  try {
    localStorage.setItem(COMPLETED_RETENTION_DAYS_KEY, String(days));
  } catch (e) {
    console.warn('保存完成记录保留天数失败:', e);
  }
  cleanExpiredCompletedPresets();
});

// 成员明细展开状态（默认收起，点击汇总行切换）
const expandedBattleMembers = ref({});
const toggleBattleMembers = (id) => {
  expandedBattleMembers.value[id] = !expandedBattleMembers.value[id];
};

// 格式化血量数值（225300000000 → 2253亿）
const formatHp = (hp) => {
  if (hp == null) return '?';
  const n = Number(hp);
  if (n >= 1e12) return (n / 1e12).toFixed(1) + '兆';
  if (n >= 1e8) return (n / 1e8).toFixed(1) + '亿';
  if (n >= 1e4) return (n / 1e4).toFixed(0) + '万';
  return String(Math.floor(n));
};

// 🆕 格式化时间（ISO 字符串 → HH:mm:ss）
const formatTime = (isoString) => {
  if (!isoString) return '?';
  try {
    const date = new Date(isoString);
    return date.toLocaleTimeString('zh-CN', { hour12: false });
  } catch (e) {
    return '?';
  }
};

// 🆕 格式化耗时（秒 → Xm Xs 或 Xs）
const formatDuration = (seconds) => {
  if (seconds == null || seconds < 0) return '?';
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}m ${secs}s`;
};

/**
 * ✅ 把 activeBattles 里的 startedAt 解析成毫秒时间戳。
 *
 * 背景：startedAt 有两套格式——
 *   · onPresetExecute 里存的是 `new Date().toLocaleTimeString()`（如 "21:40:45"，仅供界面显示）
 *   · 另一处存的是 `new Date().toISOString()`（可被 Date 解析）
 * 而计算耗时处却统一用 `new Date(startedAt).getTime()`：
 *   `new Date("21:40:45")` → Invalid Date → NaN → 被 `|| Date.now() - 60000` 兜底，
 *   导致「预设完成记录」的耗时永远显示成固定 60 秒。
 * 这里统一做兼容解析，无法解析时返回 null，由调用方决定兜底。
 *
 * @param {string|number|undefined} startedAt
 * @returns {number|null} 毫秒时间戳，无法解析返回 null
 */
const parseStartedAt = (startedAt) => {
  if (startedAt == null || startedAt === '') return null;
  // 已经是时间戳（number 或纯数字字符串）
  if (typeof startedAt === 'number' && Number.isFinite(startedAt)) return startedAt;
  // ISO / 可被 Date 解析的字符串
  const direct = new Date(startedAt).getTime();
  if (Number.isFinite(direct)) return direct;
  // 形如 "21:40:45" 的本地时间字符串：补上今天的日期再解析
  const m = String(startedAt).match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (m) {
    const now = new Date();
    const d = new Date(
      now.getFullYear(), now.getMonth(), now.getDate(),
      Number(m[1]), Number(m[2]), Number(m[3] || 0), 0,
    );
    const t = d.getTime();
    // 若解析出的时刻晚于当前时间，说明这条记录是「昨天」开始的，回溯一天
    return Number.isFinite(t) ? (t > Date.now() ? t - 24 * 60 * 60 * 1000 : t) : null;
  }
  return null;
};

// 已处理的残留队伍 ID 缓存，避免同一会话重复检测
const _dismissedStaleTeams = new Set();

// 恢复预设最近战斗结果到UI
const restorePresetLastResults = () => {
  // 从 localStorage 读取最近战斗结果
  try {
    const results = JSON.parse(localStorage.getItem('nightmare-battle-results') || '{}');
    // 结果会由 NightmarePreset.vue 打开时自动加载
  } catch {}
};

// 更新预设最近战斗结果并持久化到 localStorage
const updatePresetLastResult = (presetId, result) => {
  try {
    const presets = JSON.parse(localStorage.getItem('nightmare-presets') || '[]');
    const preset = presets.find(p => p.id === presetId);
    if (preset) {
      preset.lastResult = result;
      localStorage.setItem('nightmare-presets', JSON.stringify(presets));
    }
  } catch (e) {
    // 持久化失败不影响主流程
  }
};

// 从模块级变量恢复后台战斗
const restoreActiveBattles = () => {
  const persisted = window.__nightmareActiveBattles;
  if (persisted && persisted.length > 0) {
    activeBattles.value = persisted.map(item => ({
      ...item,
      // 确保状态同步到最新
      status: item.battle?.getStatus?.() || item.status,
      currentLevel: item.battle?.getCurrentLevel?.() || item.currentLevel,
      bossHp: item.battle?.getBossHp?.() || item.bossHp || null,
      teamId: item.battle?.getTeamId?.() || item.teamId || null,
      // ✅ 新增：成员信息和出战记录
      members: item.battle?.getMembers?.() || item.members || [],
      attackRecords: item.battle?.getAttackRecords?.() || item.attackRecords || [],
      recoverInfo: item.battle?.getRecoverInfo?.() || item.recoverInfo || null,
    }));
    // 重绑定回调到当前组件实例
    activeBattles.value.forEach(b => {
      if (b.battle?.rebindCallbacks) {
        b.battle.rebindCallbacks({
          onLog: (msg, type) => addLog(msg, type),
          onStatusChange: (info) => handleBattleStatusChange(b.preset, info),
          onComplete: (result) => handleBattleComplete(b.preset, result),
          onError: (err) => handleBattleError(b.preset, err),
        });
      }
    });
    // ✅ 关键：上面 map 生成了**全新对象**，而 window.__nightmareActiveBattles 仍指向旧对象。
    //    此后所有状态变更（status/currentLevel）只作用于新对象，全局列表永远停在 running，
    //    于是 getRunningPresetCount() 恒 >0 → tryCloseIfIdle 永远判定「仍有预设挑战中」
    //    → 定时关闭永不执行 → nightmareScheduleActive 残留 → 所有定时任务被阻塞。
    //    这里把新数组写回全局，保证两边引用同一批对象。
    window.__nightmareActiveBattles = activeBattles.value;
  }
};

// 保存后台战斗到模块级变量（仅保留真正活跃的战斗）
const persistActiveBattles = () => {
  const active = activeBattles.value.filter(
    b => b.status === 'running' || b.status === 'cooling' || b.status === 'waiting_midnight'
  );
  window.__nightmareActiveBattles = active;
  // 持久化 teamId 等元数据到 localStorage，供跨页面恢复
  try {
    const data = active.map(b => ({
      presetId: b.preset?.id,
      status: b.status,
      roomId: b.roomId,
      teamId: b.battle?.getTeamId?.() || b.teamId || null,
      currentLevel: b.currentLevel,
      startedAt: b.startedAt,
    }));
    localStorage.setItem('nightmare-active-battles', JSON.stringify(data));
  } catch {}
};

// ====== 跨标签页协调机制 ======
// 生成当前标签页唯一 ID（使用 sessionStorage，页面刷新后仍保持一致，标签页关闭后自动清除）
const getTabId = () => {
  if (!sessionStorage.getItem('__nightmare_tab_id')) {
    sessionStorage.setItem('__nightmare_tab_id', `tab_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  }
  return sessionStorage.getItem('__nightmare_tab_id');
};

// 检查预设是否在其他标签页运行中
const isPresetRunningInOtherTab = (presetId) => {
  try {
    const key = `nightmare-running-${presetId}`;
    const raw = localStorage.getItem(key);
    if (!raw) return false;

    const data = JSON.parse(raw);
    if (!data.tabId || !data.timestamp) {
      // 格式异常，清理并允许执行
      localStorage.removeItem(key);
      return false;
    }

    // 过期清理（3小时，与 _MAX_BATTLE_TIME 对齐）
    if (Date.now() - data.timestamp > 3 * 60 * 60 * 1000) {
      localStorage.removeItem(key);
      return false;
    }

    // 同一标签页残留（页面刷新或战斗异常中断）→ 清理并允许执行
    if (data.tabId === getTabId()) {
      localStorage.removeItem(key);
      return false;
    }

    // 不同标签页正在运行
    return true;
  } catch {
    // JSON 解析异常，清理并允许执行
    try { localStorage.removeItem(`nightmare-running-${presetId}`); } catch { /* ignore */ }
    return false;
  }
};

// 标记预设为运行中（写入 localStorage）
const markPresetRunning = (presetId) => {
  try {
    const key = `nightmare-running-${presetId}`;
    localStorage.setItem(key, JSON.stringify({
      tabId: getTabId(),
      timestamp: Date.now(),
    }));
  } catch { /* ignore */ }
};

// 清除预设的运行标记
const clearPresetRunning = (presetId) => {
  try {
    const key = `nightmare-running-${presetId}`;
    localStorage.removeItem(key);
  } catch { /* ignore */ }
};

// 清理当前标签页的所有残留预设运行标记（页面刷新后自动清理自己 tab 之前留下的标记）
const cleanupStalePresetMarkers = () => {
  const currentTabId = getTabId();
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith('nightmare-running-')) {
      try {
        const data = JSON.parse(localStorage.getItem(key));
        if (data.tabId === currentTabId) {
          localStorage.removeItem(key);
          i--; // 移除后索引回退
        }
      } catch {
        // 格式异常直接清理
        localStorage.removeItem(key);
        i--;
      }
    }
  }
};

// 监听 localStorage 变化，同步其他标签页的状态
// ✅ 返回清理函数，调用方必须保存并在卸载时执行：
//    本组件由 n-modal 承载（默认 display-directive="if"），每次开关弹窗都会重新挂载/卸载，
//    不清理会导致每开关一次就多一个永不释放的 storage 监听，
//    闭包还持有已销毁实例的 activeBattles/addLog，长会话下内存持续增长。
let _offCrossTabSync = null;
const setupCrossTabSync = () => {
  const handleStorage = (e) => {
    if (e.key?.startsWith('nightmare-running-')) {
      const presetId = e.key.replace('nightmare-running-', '');
      if (e.newValue) {
        // 其他标签页启动了预设，如果本地也在运行，提示用户
        const localBattle = activeBattles.value.find(b => b.preset.id === presetId);
        if (localBattle && localBattle.status === 'running') {
          addLog(`⚠️ 预设「${localBattle.preset.name}」在其他标签页也被启动，可能导致冲突`, 'warning');
        }
      }
    }
  };
  window.addEventListener('storage', handleStorage);
  return () => window.removeEventListener('storage', handleStorage);
};
const isBackgroundMode = ref(true); // 后台执行 / 前台观看

// 挑战失败后自动重新挑战次数（0=不重试，默认1），持久化到 localStorage，
// 定时任务的十殿预设通过 getNightmareFailRetryLimit() 读取同一配置
const failRetryLimit = ref(getNightmareFailRetryLimit());
const onFailRetryLimitChange = (val) => {
  try {
    localStorage.setItem('nightmare-fail-retry-limit', String(val ?? 1));
  } catch { /* ignore */ }
};

/**
 * 从 matchteam_getroleteaminfo 响应中查找十殿阎罗队伍（teamCfgId=1）
 * gDMTData 包含所有类型队伍（teamCfgId=1 十殿, teamCfgId=7 星级等），
 * 必须严格按 teamCfgId 过滤，避免星级队伍数据污染十殿队伍查找。
 */
const findNightmareTeamId = (roleTeamRes) => {
  if (!roleTeamRes) return null;
  // 主路径：teamInfo 直接校验 teamCfgId
  if (roleTeamRes.teamInfo?.teamCfgId === 1 && roleTeamRes.teamInfo?.teamId) {
    return roleTeamRes.teamInfo.teamId;
  }
  // gDMTData 回退：遍历过滤 teamCfgId === 1
  const gDMTData = roleTeamRes.roleMTData?.gDMTData || {};
  for (const key of Object.keys(gDMTData)) {
    const td = gDMTData[key];
    if (td?.teamCfgId === 1 && td?.teamId) return td.teamId;
  }
  // 兼容路径
  if (roleTeamRes.roleMTData?.teamInfo?.teamCfgId === 1) {
    return roleTeamRes.roleMTData.teamInfo.teamId;
  }
  return null;
};
// 预设间错开延迟(ms)，从 localStorage 读取，默认 10 秒
const staggerDelay = computed(() => {
  const val = parseInt(localStorage.getItem('nightmare-preset-delay') || '10', 10);
  return (isNaN(val) || val < 1 ? 10 : val) * 1000;
});
const presetDelaySec = ref(parseInt(localStorage.getItem('nightmare-preset-delay') || '10', 10));
const onPresetDelayChange = (val) => {
  const v = Math.max(1, Math.min(300, val || 10));
  localStorage.setItem('nightmare-preset-delay', String(v));
};
const presetRef = ref(null); // 预设组件 ref

// ====== 页面状态 ======
const pageState = ref("teamBuilding"); // 'teamBuilding' | 'fighting'
const isInitializing = ref(true); // 初始化中
const activePresetTeamSlots = ref({}); // 当前预设的阵容槽位配置（tokenId → slot 1-6）

// ====== 队长信息 ======
const captainTokenId = ref("");
const _skipFormationSwitch = ref(false); // 预设执行时跳过阵容切换

// 初始化队长账号（从 tokenStore.selectedTokenId 取初值）
const initCaptainTokenId = () => {
  const current = tokenStore.selectedTokenId || "";
  if (current && current !== captainTokenId.value) {
    captainTokenId.value = current;
    addLog(`队长账号已设为: ${current.slice(0, 8)}`);
  }
};

// 监听 tokenStore.selectedTokenId
watch(() => tokenStore.selectedTokenId, (newVal) => {
  if (!captainTokenId.value && newVal) {
    captainTokenId.value = newVal;
    addLog(`队长账号初始化: ${newVal.slice(0, 8)}`);
  }
});

const captainTokenObj = computed(() => tokenStore.gameTokens.find((t) => t.id === captainTokenId.value) || null);

const captainName = computed(() => {
  if (!captainTokenObj.value) return "未选择账号";
  const t = captainTokenObj.value;
  return `${t.name} (${t.server || "未知区服"})`;
});

// 队长下拉选项
const captainOptions = computed(() =>
  (tokenStore.gameTokens || []).map((t) => ({
    label: `${t.name} (${t.server || "?"})`,
    value: t.id,
  }))
);

// 切换队长并重新初始化
const switchCaptain = async (newTokenId) => {
  if (!newTokenId || newTokenId === captainTokenId.value) return;
  captainTokenId.value = newTokenId;
  // watch 会自动重置队伍状态，这里触发重新初始化
  isInitializing.value = true;
  addLog(`正在切换队长并检查队伍状态...`);
  try {
    const connected = await ensureCaptainConnected();
    if (!connected) {
      addLog("无法连接到新队长账号，切换失败", "error");
      isInitializing.value = false;
      return;
    }
    const roleInfo = await tokenStore.sendGetRoleInfo(captainTokenId.value, {});
    const roleId = roleInfo?.role?.roleId;
    if (roleId) {
      captainRoleId.value = String(roleId);
      const captainToken = tokenStore.gameTokens.find(t => t.id === captainTokenId.value);
      if (captainToken && !captainToken.roleId) {
        captainToken.roleId = String(roleId);
      }
      addLog(`当前角色 roleId: ${roleId}`);
      // 切换队长十殿阵容（从预设/daily-settings）
      const captainName = captainToken?.name || captainTokenId.value.slice(0, 8);
      await switchFormationFromSettings(captainTokenId.value, captainName);
    } else {
      addLog("无法获取 roleId，将开始全新组队", "warning");
    }
    // 检查已有队伍
    if (roleId) {
      const roleTeamRes = await tokenStore.sendMessageWithPromise(
        captainTokenId.value, "matchteam_getroleteaminfo",
        { roleID: roleId }, 10000
      );
      // 严格按 teamCfgId=1 提取十殿阎罗队伍，避免星级队伍(teamCfgId=7)数据污染
      let existingTeamId = findNightmareTeamId(roleTeamRes);
      if (existingTeamId) {
        addLog(`从队伍信息中找到十殿队伍 teamId: ${existingTeamId}`, 'info');
      }
      if (existingTeamId) {
        // 检查是否是已处理的残留队伍
        if (_dismissedStaleTeams.has(String(existingTeamId))) {
          addLog(`队伍 ${existingTeamId} 已标记为残留，跳过`, 'info');
          existingTeamId = null;
        }
      }
      if (existingTeamId) {
        // 检查是否有进行中的战斗房间
        let hasActiveRoom = false;
        try {
          const nightResp = await tokenStore.sendMessageWithPromise(
            captainTokenId.value, 'nightmare_getroleinfo',
            { roleId: Number(roleId) }, 10000
          );
          hasActiveRoom = !!(nightResp?.nightMareData?.roomId
            || nightResp?.nightmareData?.roomId
            || nightResp?.roomId
            || nightResp?.roomid);
        } catch { /* 没有战斗房间 */ }

        if (hasActiveRoom) {
          // 有活跃战斗房间 → 直接恢复
          teamId.value = String(existingTeamId);
          addLog(`发现已有队伍 TeamId: ${existingTeamId}（有活跃战斗），恢复中...`, 'success');
          const refreshed = await refreshTeamMembers();
          if (refreshed) {
            const roleIdNum = roleId;
            matchTeammates(teamMembers.value, roleIdNum);
          }
        } else {
          // 无活跃战斗房间 → 检查队伍是否在2小时内创建/活跃
          let isRecentTeam = false;
          try {
            const teamDetailsResp = await tokenStore.sendMessageWithPromise(
              captainTokenId.value, 'matchteam_getteaminfo',
              { teamId: existingTeamId }, 5000
            );
            const teamInfo = teamDetailsResp?.teamInfo || {};
            const fightRoleBase = teamInfo.fightRoleBase || [];

            if (fightRoleBase.length > 0) {
              // 获取所有成员中最大的 lockedTime（最近一次活跃时间）
              const now = Math.floor(Date.now() / 1000);
              const twoHoursAgo = now - 2 * 60 * 60; // 2小时前的时间戳（秒）

              let maxLockedTime = 0;
              for (const m of fightRoleBase) {
                let lt = m.lockedTime || m.lockTime || 0;
                // 兼容毫秒和秒级时间戳
                if (lt > 9999999999) lt = Math.floor(lt / 1000);
                if (lt > maxLockedTime) maxLockedTime = lt;
              }

              if (maxLockedTime === 0) {
                // 成员无 lockedTime，说明队伍刚创建未开始战斗，视为有效
                isRecentTeam = true;
                addLog(`队伍 ${existingTeamId} 为新创建队伍（成员未锁定），恢复中...`, 'success');
              } else if (maxLockedTime >= twoHoursAgo) {
                isRecentTeam = true;
                addLog(`队伍 ${existingTeamId} 最近活跃时间在2小时内（${new Date(maxLockedTime * 1000).toLocaleTimeString()}），恢复中...`, 'success');
              } else {
                addLog(`队伍 ${existingTeamId} 最近活跃时间超过2小时（${new Date(maxLockedTime * 1000).toLocaleTimeString()}），忽略`, 'info');
              }
            } else {
              addLog(`队伍 ${existingTeamId} 成员为空，忽略`, 'info');
            }
          } catch (err) {
            addLog(`获取队伍 ${existingTeamId} 详情失败: ${err.message || err}，忽略`, 'info');
          }

          if (isRecentTeam) {
            // 2小时内的队伍，恢复
            teamId.value = String(existingTeamId);
            const refreshed = await refreshTeamMembers();
            if (refreshed) {
              const roleIdNum = roleId;
              matchTeammates(teamMembers.value, roleIdNum);
            }
          } else {
            addLog('当前无进行中的十殿阎罗队伍，可以开始组队');
          }
        }
      } else {
        addLog("当前无十殿阎罗队伍，可以开始组队");
      }
    }
  } catch (err) {
    addLog(`切换队长失败: ${err.message || err}`, "error");
  } finally {
    isInitializing.value = false;
  }
};

const captainServer = computed(() => captainTokenObj.value?.server || "");

// captainRoleId — 从 gameData.roleInfo 获取
const captainRoleId = ref("");

// 按500服为一个大区划分（如 7001~7500, 10001~10500）
const getZoneRange = (server) => {
  if (!server) return "";
  const s = parseInt(String(server), 10);
  if (isNaN(s)) return "";
  const start = Math.floor((s - 1) / 500) * 500 + 1;
  const end = start + 499;
  return `${start}~${end}`;
};

const captainZone = computed(() => getZoneRange(captainServer.value));

// 将队伍成员匹配到本地 Token，设置 selectedTeammates
const matchTeammates = (fightRoleBase, roleId) => {
  const matchedTokenIds = [];
  for (const member of (fightRoleBase || [])) {
    if (String(member.roleId) === String(roleId)) continue; // 跳过自己
    const memberServerId = String(member.serverId || "");
    const matchedToken = tokenStore.gameTokens.find((t) => {
      const tokenServer = String(t.server || "");
      return t.name === member.name && tokenServer === memberServerId;
    });
    if (matchedToken) {
      matchedTokenIds.push(matchedToken.id);
      addLog(`匹配队员: ${member.name} (roleId: ${member.roleId}) → Token: ${matchedToken.id.slice(0, 8)}`);
    } else {
      addLog(`队员 ${member.name} (serverId: ${member.serverId}) 未匹配到本地账号`, "warning");
    }
  }
  selectedTeammates.value = matchedTokenIds;
};

// 从 daily-settings 读取十殿阵容并切换（任务模板应用后也会写入此位置）
const switchFormationFromSettings = async (tokenId, name) => {
  // 预设级别关闭队伍时跳过所有阵容切换
  if (_skipFormationSwitch.value) return;
  // 优先取预设的 teamSlots，其次取 daily-settings.nightmareFormation
  const presetSlot = activePresetTeamSlots.value?.[tokenId] || 0;
  let formation = presetSlot;
  if (!formation) {
    try {
      const raw = localStorage.getItem(`daily-settings:${tokenId}`);
      if (raw) {
        const settings = JSON.parse(raw);
        formation = settings.nightmareFormation || 0;
      }
    } catch { /* ignore */ }
  }
  if (!formation || formation < 1 || formation > 6) return;
  try {
    addLog(`[${name}] 切换阵容 → 阵容${formation}...`);
    await tokenStore.sendMessageWithPromise(
      tokenId, "presetteam_saveteam",
      { teamId: formation }, 10000
    );
    addLog(`[${name}] 阵容已切换为阵容${formation}`, "success");
  } catch (err) {
    const errMsg = String(err.message || err);
    if (errMsg.includes("200020")) {
      addLog(`[${name}] 当前已是阵容${formation}，无需切换`, "info");
    } else {
      addLog(`[${name}] 阵容切换失败(${errMsg})，继续使用当前阵容`, "warning");
    }
  }
};

// ====== 工具函数 ======
const formatPower = (power) => {
  if (!power && power !== 0) return "未知";
  const p = Number(power);
  if (p >= 1e9) return (p / 1e8).toFixed(1) + "亿";
  if (p >= 1e8) return (p / 1e8).toFixed(2) + "亿";
  if (p >= 1e4) return (p / 1e4).toFixed(1) + "万";
  return p.toLocaleString();
};

// 是否全部准备就绪（排除队长）
const allPrepared = computed(() => {
  if (teamMembers.value.length <= 1) return false;
  return teamMembers.value.slice(1).every((m) => m.prepared === 1);
});

// ====== 房间信息 ======
const teamId = ref("");
const isCreating = ref(false);

// ====== 队伍队员信息 ======
const teamMembers = ref([]);

// 枕头缓存（localStorage 持久化，v2 格式 { [tokenId]: { cnt, ts } }）
// 数据来源：各成员自己连接查 role_getroleinfo → role.items[5054].quantity（真实背包数量）
const PILLOW_ITEM_ID = 5054;
const pillowCache = ref({});
try {
  const raw = JSON.parse(localStorage.getItem('nightmare-pillow-cache') || '{}');
  const migrated = {};
  // 旧格式存的是服务器快照的纯数字，正是数量对不上的根源，直接丢弃
  for (const [k, v] of Object.entries(raw)) {
    if (v && typeof v === 'object' && typeof v.cnt === 'number') migrated[k] = v;
  }
  pillowCache.value = migrated;
  localStorage.setItem('nightmare-pillow-cache', JSON.stringify(migrated));
} catch { pillowCache.value = {}; }

const readPillowEntry = (tokenId) => {
  const entry = pillowCache.value[tokenId];
  return entry && typeof entry.cnt === 'number' ? entry : null;
};

const writePillowCache = (entries) => {
  const tokenIds = Object.keys(entries);
  if (tokenIds.length === 0) return;
  try {
    const existing = JSON.parse(localStorage.getItem('nightmare-pillow-cache') || '{}');
    const now = Date.now();
    for (const tokenId of tokenIds) {
      existing[tokenId] = { cnt: Number(entries[tokenId]), ts: now };
    }
    pillowCache.value = { ...existing };
    localStorage.setItem('nightmare-pillow-cache', JSON.stringify(existing));
  } catch { /* ignore */ }
};

const getPillowFromCache = (tokenId) => {
  const entry = readPillowEntry(tokenId);
  return entry ? entry.cnt : null;
};

// ✅ 缓存新鲜度：超过 TTL 视为过期（显示回退服务器快照、刷新时强制重查），
//    避免一次异常查询写成的 0 被永久固化、与真实背包数量对不上。
//    注意：开房扣减（decrementPillowCacheForTeam）仍用不过期的 getPillowFromCache，
//    只要缓存存在就照常扣减并刷新 ts，不受 TTL 影响。
const PILLOW_CACHE_TTL = 10 * 60 * 1000;
const isPillowCacheFresh = (tokenId) => {
  const entry = readPillowEntry(tokenId);
  return !!entry && Date.now() - entry.ts < PILLOW_CACHE_TTL;
};

// 后台战斗实例会直接写 localStorage（组件卸载时 ref 不在），收到通知后重新读取保持 UI 一致
const onPillowCacheExternalUpdate = () => {
  try {
    pillowCache.value = JSON.parse(localStorage.getItem('nightmare-pillow-cache') || '{}');
  } catch { /* ignore */ }
};

// 查询账号自己的背包枕头数并写入缓存，需在已连接的 WebSocket 内调用
// ✅ 增加重试：连接刚建立时背包 items 尚未同步完，role_getroleinfo 可能返回 items 缺失，
//    必须先拿到真实背包数据再返回（否则上层据此断开连接就会丢数据）。
const fetchBagPillow = async (tokenId, name) => {
  const MAX_RETRY = 3;
  for (let attempt = 1; attempt <= MAX_RETRY; attempt++) {
    try {
      const resp = await tokenStore.sendMessageWithPromise(tokenId, "role_getroleinfo", {}, 10000);
      const items = resp?.role?.items;
      // items 整个缺失（连接刚建立、数据未同步完）→ 等待后重试，不急着把「查不到」当结果
      if (!items || typeof items !== 'object') {
        if (attempt < MAX_RETRY) {
          addLog(`[${name}] 背包数据未同步完，第 ${attempt}/${MAX_RETRY} 次重试...`, "warning");
          await delay(1200);
          continue;
        }
        addLog(`[${name}] 背包数据缺失，跳过枕头缓存更新`, "warning");
        return null;
      }
      // items 存在但无 5054 → 背包确实没有枕头，写 0 是正确的
      const quantity = Number(items[PILLOW_ITEM_ID]?.quantity ?? 0);
      // ✅ 按 roleId 缓存（角色身份稳定），tokenId 仅作兜底；
      //    避免「按名字匹配的 token」与「按 roleId 匹配的 token」不是同一个本地账号，
      //    导致枕头写在一个 token 的 key 下、却从另一个 token 的 key 读取 → 显示 0 / 对不上
      const t = tokenStore.gameTokens.find((x) => x.id === tokenId);
      const rid = t?.roleId ? String(t.roleId) : null;
      const entries = {};
      if (rid) entries[rid] = quantity;
      entries[tokenId] = quantity;
      writePillowCache(entries);
      addLog(`[${name}] 背包枕头: ${quantity}`, quantity > 0 ? "info" : "warning");
      return quantity;
    } catch {
      // 枕头数仅用于展示，失败不影响主流程；超时/异常时重试一次再放弃
      if (attempt < MAX_RETRY) {
        addLog(`[${name}] 背包枕头查询异常，第 ${attempt}/${MAX_RETRY} 次重试...`, "warning");
        await delay(1200);
        continue;
      }
      return null;
    }
  }
  return null;
};

// 发送「成员准备」指令，并处理服务器状态语义
// - 成功：正常返回 true
// - 7100054：已处于准备状态，视为成功
// - 7100110：队员未准备或准备状态已失效（准备超时、中途退出过界面）→ 抛出，由调用方重新准备
// - 7100150：队员当前不在副本队伍中，或队伍已解散/成员变更 → 抛出，由调用方重新加入队伍
// - 6100090：服务器端临时故障或数据同步异常 → 抛出，由调用方重试
const prepareMember = async (tokenId, name, teamIdVal) => {
  try {
    await tokenStore.sendMessageWithPromise(
      tokenId, "matchteam_memberprepare",
      { teamId: Number(teamIdVal) }, 10000
    );
    return true;
  } catch (err) {
    const msg = err.message || String(err);
    if (msg.includes('7100054')) {
      addLog(`[${name}] 已处于准备状态（7100054）`, 'info');
      return true;
    }
    throw err;
  }
};

// 验证成员在服务器侧是否真的已准备（以队长 matchteam_getteaminfo 查到的 prepared 字段为准）
// 返回 false 表示服务器仍显示未准备——若该成员枕头为 0，很可能是枕头不足被服务器拒绝
const verifyMemberPrepared = async (tokenId) => {
  const t = tokenStore.gameTokens.find((x) => x.id === tokenId);
  const rid = t?.roleId ? String(t.roleId) : "";
  if (!rid) return true; // 无法匹配 roleId 时跳过验证，不阻塞流程
  await refreshTeamMembers();
  const m = teamMembers.value.find((mm) => String(mm.roleId) === rid);
  return m?.prepared === 1;
};

// 入房后轮询服务器登记状态：反复查询「队长视角」的队伍信息，直到该成员(roleId)确实出现在
// fightRoleBase 中再返回 true。从根上消除 7100110（入房登记未完成）——准备指令不再抢跑。
// 超时则返回 false，交由上层的 prepare 重试（含 7100110 重入房）兜底。
const waitForMemberRegistered = async (roleId, name, timeoutMs = 6000, intervalMs = 800) => {
  if (!roleId || !captainTokenId.value || !teamId.value) return false;
  // 队长可能未连接（成员循环内队长不一定在线），先确保可用
  await ensureCaptainConnected().catch(() => {});
  const start = Date.now();
  let attempt = 0;
  while (Date.now() - start < timeoutMs) {
    attempt++;
    try {
      const res = await tokenStore.sendMessageWithPromise(
        captainTokenId.value,
        "matchteam_getteaminfo",
        { teamId: Number(teamId.value) },
        8000
      );
      const base = res?.teamInfo?.fightRoleBase || [];
      if (base.some((m) => String(m.roleId) === String(roleId))) {
        addLog(`[${name}] 入房登记已确认 (轮询第${attempt}次)`, "info");
        return true;
      }
      addLog(`[${name}] 入房登记未就绪，轮询中(${attempt})...`, "warning");
    } catch (e) {
      addLog(`[${name}] 轮询入房状态异常: ${e.message || e}`, "warning");
    }
    await delay(intervalMs);
  }
  addLog(`[${name}] 入房登记轮询超时(${timeoutMs}ms)，改为直接准备并由重试兜底`, "warning");
  return false;
};

// 开房成功即每个参战成员消耗 1 个枕头：同步扣减本地背包缓存，避免显示虚高
// ✅ 按 roleId 扣减（稳定身份），并同步 tokenId 兜底键，保持两类 key 一致
const decrementPillowCacheForTeam = () => {
  const updates = {};
  for (const member of teamMembersWithTokens.value) {
    const rid = member.roleId ? String(member.roleId) : null;
    const curByRole = rid ? getPillowFromCache(rid) : null;
    const curByToken = member.matchedTokenId ? getPillowFromCache(member.matchedTokenId) : null;
    const cur = curByRole != null ? curByRole : curByToken;
    if (cur != null) {
      if (rid) updates[rid] = Math.max(0, cur - 1);
      if (member.matchedTokenId) updates[member.matchedTokenId] = Math.max(0, cur - 1);
    }
  }
  writePillowCache(updates);
};

// 规范化名称
const normalizeName = (name) => {
  if (!name) return "";
  return String(name)
    .replace(/[\u00B9\u00B2\u00B3\u2070-\u2079]/g, "")
    .replace(/[\u272A-\u272F\u2730-\u2736]/g, "")
    .replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, "")
    .toLowerCase();
};

// 将 fightRoleBase 成员与 gameTokens 匹配
const teamMembersWithTokens = computed(() => {
  return teamMembers.value.map((member) => {
    const memberRoleId = String(member.roleId || "");
    const memberServerId = String(member.serverId || "");
    const memberNormName = normalizeName(member.name);

    let matchedToken = null;
    if (memberRoleId) {
      matchedToken = tokenStore.gameTokens.find(
        (t) => t.roleId && String(t.roleId) === memberRoleId
      );
    }
    if (!matchedToken && memberNormName) {
      matchedToken = tokenStore.gameTokens.find((t) => {
        const tokenServer = String(t.server || "");
        const tokenNormName = normalizeName(t.name);
        return tokenNormName === memberNormName && tokenServer === memberServerId;
      });
    }
    if (!matchedToken && memberNormName) {
      matchedToken = tokenStore.gameTokens.find((t) => {
        const tokenNormName = normalizeName(t.name);
        return tokenNormName === memberNormName;
      });
    }

    // 优先显示背包真实数量（成员自己连接查的 role.items[5054]），其次服务器快照（仅入队时刷新，可能过期）
    // ✅ 优先按 roleId 读（角色身份稳定，避免 token 匹配错位导致枕头对不上），matchedToken.id 兜底
    let pillowCnt = null;
    let bagCnt = memberRoleId && isPillowCacheFresh(memberRoleId)
      ? getPillowFromCache(memberRoleId)
      : null;
    if (bagCnt == null && matchedToken && isPillowCacheFresh(matchedToken.id)) {
      bagCnt = getPillowFromCache(matchedToken.id);
    }
    if (bagCnt != null) {
      pillowCnt = bagCnt;
    } else if (member.extParam?.itemCnt != null) {
      pillowCnt = Number(member.extParam.itemCnt);
    }
    const presetSlot = matchedToken ? (activePresetTeamSlots.value[matchedToken.id] || 0) : 0;
    return {
      ...member,
      matchedTokenId: matchedToken?.id || null,
      matchedTokenName: matchedToken?.name || member.name,
      pillowCnt,
      presetSlot,
    };
  });
});

// ====== 队友选择 ======
const selectedTeammates = ref([]);

const presetMemberTokenIds = computed(() => {
  if (teamMembersWithTokens.value.length > 1) {
    return teamMembersWithTokens.value
      .slice(1)
      .map((m) => m.matchedTokenId)
      .filter(Boolean);
  }
  return selectedTeammates.value;
});

const handleTeammateChange = (value) => {
  if (value.length > 4) {
    message.warning("最多选择4名队友");
    selectedTeammates.value = value.slice(0, 4);
  } else {
    selectedTeammates.value = value;
  }
};

// ====== 队员选择（勾选） ======
const selectedMemberRoleIds = ref([]);

const toggleMemberSelect = (roleId, checked) => {
  const rid = String(roleId);
  if (checked) {
    if (!selectedMemberRoleIds.value.includes(rid)) {
      selectedMemberRoleIds.value.push(rid);
    }
  } else {
    const idx = selectedMemberRoleIds.value.indexOf(rid);
    if (idx !== -1) {
      selectedMemberRoleIds.value.splice(idx, 1);
    }
  }
};

const isPreparing = ref(false);

// 同大区队友列表
const teammateOptions = computed(() => {
  return tokenStore.gameTokens
    .filter((t) => {
      if (t.id === captainTokenId.value) return false;
      const tokenZone = getZoneRange(t.server || "");
      return tokenZone === captainZone.value;
    })
    .sort((a, b) => {
      const sa = parseInt(a.server || "0", 10);
      const sb = parseInt(b.server || "0", 10);
      return sa - sb;
    })
    .map((t) => ({
      label: `${t.name} (${t.server}) [${t.id.slice(0, 8)}]`,
      value: t.id,
    }));
});

// ====== 操作日志 ======
const operationLogs = ref([]);
const logContainerRef = ref(null);
// 用户上滚查看历史时暂停自动滚底；滚回底部（距底 < 30px）后恢复
const autoScrollLogs = ref(true);

const onLogScroll = () => {
  const el = logContainerRef.value;
  if (!el) return;
  const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
  autoScrollLogs.value = distanceToBottom < 30;
};

// 日志上限：长时间挑战会持续刷日志，数组无限增长会让界面越来越卡（配合 nextTick 滚动尤其明显）
const MAX_OPERATION_LOGS = 300;

const addLog = (msg, type = "info") => {
  const now = new Date();
  const time = now.toLocaleTimeString("zh-CN", { hour12: false });
  operationLogs.value.push({ time, msg, type });
  if (operationLogs.value.length > MAX_OPERATION_LOGS) {
    operationLogs.value.splice(0, operationLogs.value.length - MAX_OPERATION_LOGS);
  }
  if (!autoScrollLogs.value) return; // 用户正在上翻历史，不打断
  nextTick(() => {
    if (logContainerRef.value) {
      logContainerRef.value.scrollTop = logContainerRef.value.scrollHeight;
    }
  });
};

const clearLogs = () => {
  operationLogs.value = [];
};

// ====== 连接管理工具 ======
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const ensureCaptainConnected = async () => {
  const status = tokenStore.getWebSocketStatus(captainTokenId.value);
  if (status === "connected") return true;

  // ✅ 状态为 connecting（本标签页或跨标签页正在建连）时，先等待其完成，
  //    不要立刻再建一条连接——否则会出现「队长连接2次」（两条连接互相顶、背包数据丢、枕头查询失败）
  if (status === "connecting") {
    let retries = 0;
    while (retries < 30) {
      const s = tokenStore.getWebSocketStatus(captainTokenId.value);
      if (s === "connected") return true;
      if (s === "disconnected" || s === "error") break; // 连接失败/断开，下面重建
      await delay(1000);
      retries++;
    }
    // 30 秒内仍 connecting（多为跨标签页不可见本地状态）：保守返回失败，交由上层处理
    if (tokenStore.getWebSocketStatus(captainTokenId.value) === "connecting") {
      addLog("队长连接仍在建立中（超时），无法开始战斗", "error");
      return false;
    }
  }

  addLog("队长未连接，正在连接...");
  // 直接创建WebSocket连接，不通过selectToken（避免断开其他连接和重置gameData）
  const captainToken = tokenStore.gameTokens.find(t => t.id === captainTokenId.value);
  if (!captainToken) {
    addLog("队长 Token 未找到", "error");
    return false;
  }
  tokenStore.createWebSocketConnection(captainTokenId.value, captainToken.token, captainToken.wsUrl || null);
  let retries = 0;
  while (tokenStore.getWebSocketStatus(captainTokenId.value) !== "connected" && retries < 30) {
    await delay(1000);
    retries++;
  }
  if (tokenStore.getWebSocketStatus(captainTokenId.value) !== "connected") {
    addLog("队长连接超时", "error");
    return false;
  }
  addLog("队长连接成功", "success");
  return true;
};

// 连接队员并执行操作
const connectAndDo = async (tid, name, actionFn) => {
  const token = tokenStore.gameTokens.find((t) => t.id === tid);
  if (!token) {
    addLog(`[${name}] Token未找到`, "error");
    return false;
  }

  const savedSelectedId = tokenStore.selectedTokenId;

  let status = tokenStore.getWebSocketStatus(tid);
  if (status !== "connected") {
    addLog(`[${name}] 正在连接（不影响队长连接状态）...`);
    tokenStore.createWebSocketConnection(tid, token.token, token.wsUrl || null);
    let retries = 0;
    while (tokenStore.getWebSocketStatus(tid) !== "connected" && retries < 30) {
      await delay(1000);
      retries++;
    }
    if (tokenStore.getWebSocketStatus(tid) !== "connected") {
      addLog(`[${name}] 连接超时`, "error");
      if (tokenStore.selectedTokenId !== savedSelectedId) {
        tokenStore.selectedTokenId = savedSelectedId;
      }
      return false;
    }
    addLog(`[${name}] 连接成功`, "success");

    // 获取并保存 roleId
    if (token && !token.roleId) {
      try {
        const roleInfo = await tokenStore.sendMessageWithPromise(
          tid,
          "role_getroleinfo",
          {},
          10000
        );
        const rid = roleInfo?.role?.roleId;
        if (rid) {
          const idx = tokenStore.gameTokens.findIndex((t) => t.id === tid);
          if (idx !== -1) {
            const updated = { ...tokenStore.gameTokens[idx], roleId: String(rid) };
            tokenStore.gameTokens = tokenStore.gameTokens.map((t, i) => i === idx ? updated : t);
            addLog(`[${name}] roleId 已保存: ${rid}`, "success");
          }
        }
      } catch {
        // 静默忽略
      }
    }
  }

  try {
    await actionFn(tid);
    return true;
  } catch (err) {
    addLog(`[${name}] 操作失败: ${err.message || err}`, "error");
    return false;
  } finally {
    if (tokenStore.selectedTokenId !== savedSelectedId) {
      addLog(`[${name}] 恢复页面状态为队长`, "info");
      tokenStore.selectedTokenId = savedSelectedId;
    }
  }
};

// 断开队员连接（队长始终保持连接，永不在此断开）
const disconnectTeammate = async (tid) => {
  const token = tokenStore.gameTokens.find((t) => t.id === tid);
  const name = token ? token.name : tid.slice(0, 8);
  // ✅ 队长连接必须始终保留：开始战斗只能由队长执行，
  //    一旦被队员流程误断，预设执行最后一步会报「WebSocket未连接」
  if (String(tid) === String(captainTokenId.value)) return;
  try {
    await tokenStore.closeWebSocketConnection(tid);
    addLog(`[${name}] 已断开连接`);
  } catch {
    // 静默忽略
  }
};

// ====== 初始化：检查已有队伍 ======
onMounted(async () => {
  // 🆕 加载预设完成记录
  loadCompletedPresets();
  window.addEventListener('nightmare-pillow-cache-updated', onPillowCacheExternalUpdate);

  // 清理当前标签页的残留预设运行标记（防止页面刷新后残留标记阻止执行）
  cleanupStalePresetMarkers();

  // 从模块级变量恢复后台战斗（跨导航持久化）
  restoreActiveBattles();

  // 启动跨标签页同步监听
  _offCrossTabSync = setupCrossTabSync();

  // 优先从 sessionStorage 恢复上次后台战斗的预设队长
  const lastBattlePresetStr = sessionStorage.getItem('nightmare-last-battle-preset');
  if (lastBattlePresetStr) {
    try {
      const lastPreset = JSON.parse(lastBattlePresetStr);
      if (lastPreset.captainTokenId && tokenStore.gameTokens.some(t => t.id === lastPreset.captainTokenId)) {
        captainTokenId.value = lastPreset.captainTokenId;
        addLog(`从上次后台战斗恢复队长: ${getTokenName(lastPreset.captainTokenId)}`, 'info');
        if (lastPreset.memberTokenIds && lastPreset.memberTokenIds.length > 0) {
          selectedTeammates.value = [...lastPreset.memberTokenIds].slice(0, 4);
          addLog(`恢复队员: ${selectedTeammates.value.map(id => getTokenName(id)).join(', ')}`, 'info');
        }
        if (lastPreset.teamSlots) {
          activePresetTeamSlots.value = lastPreset.teamSlots;
        }
      }
      // 读取后清除，避免反复恢复
      sessionStorage.removeItem('nightmare-last-battle-preset');
    } catch { /* ignore */ }
  } else {
    initCaptainTokenId();
  }
  addLog("正在检查已有队伍状态...");

  try {
    const connected = await ensureCaptainConnected();
    if (!connected) {
      addLog("无法连接到队长账号，初始化失败", "error");
      isInitializing.value = false;
      checkAndExecuteNextPreset();
      return;
    }

    let roleInfo = tokenStore.gameData.roleInfo;
    if (!roleInfo || !roleInfo.role || !roleInfo.role.roleId) {
      addLog("获取角色信息 (role_getroleinfo)...");
      roleInfo = await tokenStore.sendGetRoleInfo(captainTokenId.value, {});
    }
    const roleId = roleInfo?.role?.roleId;
    if (!roleId) {
      addLog("无法获取 roleId，将开始全新组队", "warning");
      isInitializing.value = false;
      checkAndExecuteNextPreset();
      return;
    }
    captainRoleId.value = String(roleId);
    addLog(`当前角色 roleId: ${roleId}`);

    const captainToken = tokenStore.gameTokens.find((t) => t.id === captainTokenId.value);
    if (captainToken && !captainToken.roleId) {
      captainToken.roleId = String(roleId);
      addLog(`队长 roleId 已保存到本地账号`, "success");
    }

    // 切换队长十殿阵容（从预设/daily-settings）
    await switchFormationFromSettings(captainTokenId.value, captainToken?.name || captainTokenId.value.slice(0, 8));

    addLog("检查队伍状态 (matchteam_getroleteaminfo)...");
    const roleTeamRes = await tokenStore.sendMessageWithPromise(
      captainTokenId.value,
      "matchteam_getroleteaminfo",
      { roleID: roleId },
      10000
    );

    // 严格按 teamCfgId=1 提取十殿阎罗队伍，避免星级队伍(teamCfgId=7)数据污染
    let existingTeamId = findNightmareTeamId(roleTeamRes);
    if (existingTeamId) {
      addLog(`从队伍信息中找到十殿队伍 teamId: ${existingTeamId}`, 'info');
    }

    if (!existingTeamId) {
      addLog("当前无十殿阎罗队伍，可以开始组队");
      isInitializing.value = false;
      checkAndExecuteNextPreset();
      return;
    }

    // 检查是否是已处理的残留队伍
    if (_dismissedStaleTeams.has(String(existingTeamId))) {
      addLog(`队伍 ${existingTeamId} 已标记为残留，跳过检测`, 'info');
      addLog("当前无十殿阎罗队伍，可以开始组队");
      isInitializing.value = false;
      checkAndExecuteNextPreset();
      return;
    }

    addLog(`发现已有十殿队伍 TeamId: ${existingTeamId}，正在获取队伍详情...`);

    const teamInfoRes = await tokenStore.sendMessageWithPromise(
      captainTokenId.value,
      "matchteam_getteaminfo",
      { teamId: existingTeamId },
      10000
    );

    if (!teamInfoRes || !teamInfoRes.teamInfo) {
      addLog("获取队伍详情失败，将开始全新组队", "warning");
      isInitializing.value = false;
      checkAndExecuteNextPreset();
      return;
    }

    const teamInfo = teamInfoRes.teamInfo;
    const leaderId = String(teamInfo.leaderId || "");

    addLog(`队伍队长 roleId: ${leaderId}，当前角色 roleId: ${roleId}`);

    // 先检查是否有进行中的战斗房间（不管是队长还是队员）
    let existingRoomId = null;
    try {
      const nightResp = await tokenStore.sendMessageWithPromise(
        captainTokenId.value,
        'nightmare_getroleinfo',
        { roleId: Number(roleId) },
        10000
      );
      existingRoomId = nightResp?.nightMareData?.roomId
        || nightResp?.nightmareData?.roomId
        || nightResp?.roomId
        || nightResp?.roomid
        || null;
    } catch { /* 没有战斗房间 */ }

    if (existingRoomId) {
      // 有活跃战斗房间 → 检查是否队长
      if (leaderId !== String(roleId)) {
        addLog(`当前账号不是队长（队长 roleId: ${leaderId}），可通过上方下拉切换队长账号`, "warning");
        isInitializing.value = false;
        checkAndExecuteNextPreset();
        return;
      }

      // 有活跃战斗 + 是队长 → 恢复队伍到UI
      teamId.value = String(existingTeamId);
      const fightRoleBase = teamInfo.fightRoleBase || [];
      teamMembers.value = fightRoleBase;
      matchTeammates(fightRoleBase, roleId);

      const otherCount = fightRoleBase.length - 1;
      addLog(`队伍已恢复！TeamId: ${teamId.value}，${otherCount > 0 ? `已有 ${otherCount} 名队员` : "暂无队员"}`, "success");
      message.success(`已恢复队伍 TeamId: ${teamId.value}（有活跃战斗房间）`);
      isInitializing.value = false;
      // 检查是否有待执行的预设队列（从战斗页面返回）
      checkAndExecuteNextPreset();
      return;
    }

    // 无活跃战斗房间 → 检查队伍是否在2小时内创建/活跃
    let isRecentTeam = false;
    try {
      const fightRoleBase = teamInfo.fightRoleBase || [];
      if (fightRoleBase.length > 0) {
        // 获取所有成员中最大的 lockedTime（最近一次活跃时间）
        const now = Math.floor(Date.now() / 1000);
        const twoHoursAgo = now - 2 * 60 * 60; // 2小时前的时间戳（秒）

        let maxLockedTime = 0;
        for (const m of fightRoleBase) {
          let lt = m.lockedTime || m.lockTime || 0;
          // 兼容毫秒和秒级时间戳
          if (lt > 9999999999) lt = Math.floor(lt / 1000);
          if (lt > maxLockedTime) maxLockedTime = lt;
        }

        if (maxLockedTime === 0) {
          // 成员无 lockedTime，说明队伍刚创建未开始战斗，视为有效
          isRecentTeam = true;
          addLog(`队伍 ${existingTeamId} 为新创建队伍（成员未锁定），恢复中...`, 'success');
        } else if (maxLockedTime >= twoHoursAgo) {
          isRecentTeam = true;
          addLog(`队伍 ${existingTeamId} 最近活跃时间在2小时内（${new Date(maxLockedTime * 1000).toLocaleTimeString()}），恢复中...`, 'success');
        } else {
          addLog(`队伍 ${existingTeamId} 最近活跃时间超过2小时（${new Date(maxLockedTime * 1000).toLocaleTimeString()}），忽略`, 'info');
        }
      } else {
        addLog(`队伍 ${existingTeamId} 成员为空，忽略`, 'info');
      }
    } catch (err) {
      addLog(`检查队伍 ${existingTeamId} 活跃时间失败: ${err.message || err}，忽略`, 'info');
    }

    if (isRecentTeam) {
      // 2小时内的队伍，恢复
      teamId.value = String(existingTeamId);
      const fightRoleBase = teamInfo.fightRoleBase || [];
      teamMembers.value = fightRoleBase;
      matchTeammates(fightRoleBase, roleId);

      const otherCount = fightRoleBase.length - 1;
      addLog(`队伍已恢复！TeamId: ${teamId.value}，${otherCount > 0 ? `已有 ${otherCount} 名队员` : "暂无队员"}`, "success");
      message.success(`已恢复队伍 TeamId: ${teamId.value}（最近2小时内活跃）`);
      isInitializing.value = false;
      checkAndExecuteNextPreset();
      return;
    }

    addLog(`队伍 ${existingTeamId} 无活跃战斗房间且超过2小时未活跃，忽略`, 'info');
    addLog('当前无进行中的十殿阎罗队伍，跳过恢复');
    isInitializing.value = false;
    checkAndExecuteNextPreset();
  } catch (err) {
    addLog(`初始化检查失败: ${err.message || err}`, "error");
    addLog("将开始全新组队流程");
    isInitializing.value = false;
    // 初始化失败也检查队列
    checkAndExecuteNextPreset();
  }
});

// 组件卸载前持久化后台战斗实例（跨导航保留）
onBeforeUnmount(() => {
  window.removeEventListener('nightmare-pillow-cache-updated', onPillowCacheExternalUpdate);
  // ✅ 释放跨标签页 storage 监听，避免每次开关弹窗累积一个僵尸监听
  if (typeof _offCrossTabSync === 'function') {
    try { _offCrossTabSync(); } catch (e) { /* ignore */ }
    _offCrossTabSync = null;
  }
  persistActiveBattles();
});

// 检查并执行队列中的下一个预设
const checkAndExecuteNextPreset = async () => {
  try {
    const queue = JSON.parse(sessionStorage.getItem('nightmare-preset-queue') || '[]');
    if (queue.length > 0) {
      addLog(`检测到预设队列剩余 ${queue.length} 个，自动继续执行...`, 'info');
      await delay(2000);
      await executeNextPresetInQueue();
    }
  } catch { /* ignore */ }
};

// ====== 监听队长切换 ======
// ✅ 修复：程序化切换队长时跳过 watch 清空，避免多预设执行时清空正在战斗的队伍状态
let _skipCaptainWatch = false;

watch(captainTokenId, (newVal, oldVal) => {
  if (_skipCaptainWatch) return;
  if (newVal && newVal !== oldVal) {
    teamId.value = "";
    teamMembers.value = [];
    selectedTeammates.value = [];
    captainRoleId.value = "";
    pageState.value = "teamBuilding";
    addLog("队长账号已切换，队伍状态已重置");
  }
});

// ====== 队伍信息刷新 ======
const isRefreshing = ref(false);

const saveRoleIdsToTokens = (fightRoleBase) => {
  let savedCount = 0;
  for (const member of fightRoleBase) {
    const memberRoleId = String(member.roleId || "");
    if (!memberRoleId) continue;
    // 只负责补齐本地账号的 roleId，不在这里写枕头缓存：
    // extParam.itemCnt 只是入队时的服务器快照（可能是旧值），旧写法还以纯数字写入，
    // 会破坏 v2 的 { cnt, ts } 格式并把 fetchBagPillow 查到的真实背包数量覆盖掉，
    // 导致队长/成员又变回「?」或错值。快照的回退展示由 teamMembersWithTokens 直接读取 extParam.itemCnt 完成。
    const idx = tokenStore.gameTokens.findIndex(
      (t) => t.roleId && String(t.roleId) === memberRoleId
    );
    if (idx !== -1) {
      continue;
    }
    const memberServerId = String(member.serverId || "");
    const memberNormName = normalizeName(member.name);
    const nameIdx = tokenStore.gameTokens.findIndex((t) => {
      const tokenServer = String(t.server || "");
      const tokenNormName = normalizeName(t.name);
      return tokenNormName && tokenNormName === memberNormName && tokenServer === memberServerId;
    });
    if (nameIdx !== -1) {
      const token = tokenStore.gameTokens[nameIdx];
      const updated = { ...token, roleId: memberRoleId };
      tokenStore.gameTokens = tokenStore.gameTokens.map((t, i) => i === nameIdx ? updated : t);
      savedCount++;
      addLog(`自动保存 roleId: ${member.name} → ${memberRoleId}`, "success");
    }
  }
  if (savedCount > 0) {
    addLog(`共自动保存 ${savedCount} 个队员的 roleId`, "success");
  }
};

const refreshTeamMembers = async () => {
  if (!teamId.value || !captainTokenId.value) {
    message.warning('当前没有可刷新的房间，请先创建或加入房间');
    return false;
  }
  isRefreshing.value = true;
  try {
    const connected = await ensureCaptainConnected();
    if (!connected) {
      isRefreshing.value = false;
      return false;
    }
    const teamInfoRes = await tokenStore.sendMessageWithPromise(
      captainTokenId.value,
      "matchteam_getteaminfo",
      { teamId: teamId.value },
      10000
    );
    if (teamInfoRes?.teamInfo?.fightRoleBase) {
      teamMembers.value = teamInfoRes.teamInfo.fightRoleBase;
      addLog(`队伍成员已刷新，共 ${teamMembers.value.length} 人`);
      saveRoleIdsToTokens(teamInfoRes.teamInfo.fightRoleBase);
      // 枕头数据改由「加入并准备 / 准备选中 / 全部准备」流程自然获取，刷新不再主动连断每个成员
    } else {
      addLog("刷新队伍成员：无fightRoleBase数据", "warning");
      message.warning("刷新队伍成员：服务器无数据返回");
      isRefreshing.value = false;
      return false;
    }
  } catch (err) {
    addLog(`刷新队伍成员失败: ${err.message || err}`, "error");
    message.error(`刷新队伍成员失败: ${err.message || err}`);
    isRefreshing.value = false;
    return false;
  }
  isRefreshing.value = false;
  return true;
};

// ====== 核心操作 ======

// 1. 创建房间
const createRoom = async (isRetry = false) => {
  if (!captainTokenId.value) {
    message.warning("请先选择队长账号");
    return;
  }

  isCreating.value = true;
  addLog(isRetry ? "重新创建房间..." : "开始创建房间...");

  try {
    addLog("正在获取战斗阵容 (matchteam_getrandteamlist)...");
    await tokenStore.sendMessageWithPromise(
      captainTokenId.value,
      "matchteam_getrandteamlist",
      { teamCfgId: 1, param: 0, custom: {} },
      10000
    );
    addLog("获取战斗阵容成功", "success");

    addLog("正在创建组队房间 (matchteam_create)...");
    const createResp = await tokenStore.sendMessageWithPromise(
      captainTokenId.value,
      "matchteam_create",
      {
        teamCfgId: 1,
        setting: {
          name: "十殿先锋队",
          notice: "",
          secret: 1,
          apply: 0,
          applyList: [],
        },
        param: 0,
        custom: {},
        extParam: 0,
      },
      10000
    );

    if (createResp && createResp.teamInfo && createResp.teamInfo.teamId) {
      teamId.value = String(createResp.teamInfo.teamId);
      if (createResp.teamInfo.fightRoleBase && createResp.teamInfo.fightRoleBase.length > 0) {
        teamMembers.value = createResp.teamInfo.fightRoleBase;
        saveRoleIdsToTokens(createResp.teamInfo.fightRoleBase);
        // 成员枕头由后续「加入并准备 / 准备」流程自然获取；队长不走那些流程，在下方单独查询
      } else {
        addLog("创建响应中无队员信息，正在刷新...");
        await refreshTeamMembers();
      }
      // ✅ 队长不会走「加入房间 / 准备」流程（那些流程才会查背包枕头），
      //    建房后必须单独用队长自己的连接查一次 role.items[5054]，
      //    否则队长这一行的枕头永远是「?」或入队时的旧快照，开房扣减也漏掉队长。
      const captainToken = tokenStore.gameTokens.find((t) => t.id === captainTokenId.value);
      const captainName = captainToken?.name || captainTokenId.value.slice(0, 8);
      try {
        await fetchBagPillow(captainTokenId.value, captainName);
      } catch (pillowErr) {
        addLog(`队长背包枕头查询失败（不影响建房）: ${pillowErr.message || pillowErr}`, "warning");
      }
      addLog(`房间创建成功！TeamId: ${teamId.value}`, "success");
      message.success(`房间创建成功！TeamId: ${teamId.value}`);
    } else {
      addLog(`创建房间响应异常: ${JSON.stringify(createResp)}`, "error");
      message.error("创建房间失败，响应数据异常");
    }
  } catch (err) {
    const errMsg = err.message || String(err);
    // 7100020: 服务器残留队伍导致创建失败，自动解散后重试一次
    if (!isRetry && errMsg.includes('7100020')) {
      addLog('创建房间失败(7100020)，检测到服务器残留队伍，正在解散后重试...', 'warning');
      try {
        // 查询队长现有队伍
        const roleTeamRes = await tokenStore.sendMessageWithPromise(
          captainTokenId.value,
          'matchteam_getroleteaminfo',
          { roleID: Number(captainRoleId.value) },
          10000
        );
        let staleTeamId = findNightmareTeamId(roleTeamRes);
        if (staleTeamId) {
          addLog(`发现残留队伍 TeamId: ${staleTeamId}，正在解散...`, 'info');
          await tokenStore.sendMessageWithPromise(
            captainTokenId.value,
            'matchteam_dismiss',
            { teamId: Number(staleTeamId) },
            10000
          );
          addLog('残留队伍已解散，2秒后重新创建房间', 'success');
          await delay(2000);
          isCreating.value = false;
          return createRoom(true);
        } else {
          addLog('未找到残留队伍，尝试直接重试...', 'warning');
          await delay(2000);
          isCreating.value = false;
          return createRoom(true);
        }
      } catch (dismissErr) {
        addLog(`解散残留队伍失败: ${dismissErr.message || dismissErr}`, 'error');
        message.error('解散残留队伍失败，请手动解散后重试');
      }
    } else {
      addLog(`创建房间失败: ${errMsg}`, "error");
      message.error(`创建房间失败: ${errMsg}`);
    }
  } finally {
    isCreating.value = false;
  }
};

// 2. 加入房间
const isJoining = ref(false);

const joinRoom = async () => {
  if (!teamId.value) { message.warning("请先创建房间"); return; }
  if (selectedTeammates.value.length === 0) { message.warning("请先选择队友"); return; }

  isJoining.value = true;
  addLog(`开始加入房间，共 ${selectedTeammates.value.length} 名队友...`);

  try {
  for (const tid of selectedTeammates.value) {
    const token = tokenStore.gameTokens.find((t) => t.id === tid);
    const name = token ? token.name : tid.slice(0, 8);
    addLog(`[${name}] 开始加入流程...`);

    const success = await connectAndDo(tid, name, async (tokenId) => {
      addLog(`[${name}] 获取阵容 (matchteam_getrandteamlist)...`);
      await tokenStore.sendMessageWithPromise(
        tokenId, "matchteam_getrandteamlist",
        { teamCfgId: 1, param: 0, custom: {} }, 10000
      );
      addLog(`[${name}] 加入房间 (matchteam_join)...`);
      await tokenStore.sendMessageWithPromise(
        tokenId, "matchteam_join",
        { teamId: Number(teamId.value) }, 10000
      );
      await fetchBagPillow(tokenId, name);
    });

    if (success) addLog(`[${name}] 加入房间成功！`, "success");
    if (tokenStore.getWebSocketStatus(tid) === "connected") await disconnectTeammate(tid);
    await delay(500);
  }

  addLog("所有队友加入流程完成（队员已断开）", "success");
  await refreshTeamMembers();
  } finally {
    // 异常路径也必须复位，否则「加入房间」按钮会一直转圈并禁用
    isJoining.value = false;
  }
};

// 2b. 加入房间并准备
const isJoiningAndReady = ref(false);

const joinAndReady = async (explicitMembers) => {
  if (!teamId.value) { message.warning("请先创建房间"); return false; }
  // 支持外部直接传入成员列表，避免依赖 selectedTeammates 共享状态（防止 watch 竞态清空）
  const members = Array.isArray(explicitMembers) ? explicitMembers : selectedTeammates.value;
  if (members.length === 0) { message.warning("请先选择队友"); return false; }

  // ⚠️ 这三个变量必须在 try 之外声明：finally 之后的「报告最终结果」还要用 pendingMembers，
  //    若声明在 try 内会抛 ReferenceError（预设执行失败: pendingMembers is not defined）
  const MAX_RETRIES = 2;
  let pendingMembers = [...members];
  // 记录已成功加入房间的成员（join成功但prepare失败）
  const alreadyJoined = new Set();

  isJoiningAndReady.value = true;
  try {
  addLog(`开始"加入房间并准备"，共 ${members.length} 名队友...`);

  for (let attempt = 1; attempt <= MAX_RETRIES + 1; attempt++) {
    const failedThisRound = [];

    for (const tid of pendingMembers) {
      const token = tokenStore.gameTokens.find((t) => t.id === tid);
      const name = token ? token.name : tid.slice(0, 8);

      if (attempt > 1) {
        addLog(`[${name}] 第 ${attempt - 1} 次重试...`);
        await delay(2000);
      } else {
        addLog(`[${name}] 开始加入并准备流程...`);
      }

      const wasJoined = alreadyJoined.has(tid);

      const success = await connectAndDo(tid, name, async (tokenId) => {
        // 阵容切换/获取阵容列表仅首次执行，避免每次重试重复调用
        if (!wasJoined) {
          await switchFormationFromSettings(tokenId, name);
          addLog(`[${name}] 获取阵容 (matchteam_getrandteamlist)...`);
          await tokenStore.sendMessageWithPromise(
            tokenId, "matchteam_getrandteamlist",
            { teamCfgId: 1, param: 0, custom: {} }, 10000
          );
        }
        // ✅ 每次重试都重新执行 matchteam_join：准备失败/断连重连后服务器可能已将该成员
        //    移出房间或重置入房登记，若依赖 alreadyJoined 跳过 join，会一直收到 7100110
        //    （入房登记未完成）而「永久」准备失败。已在房间则返回 7100020，忽略即可。
        addLog(`[${name}] 加入房间 (matchteam_join)...`);
        try {
          await tokenStore.sendMessageWithPromise(
            tokenId, "matchteam_join",
            { teamId: Number(teamId.value) }, 10000
          );
          alreadyJoined.add(tid);
        } catch (joinErr) {
          const joinMsg = joinErr.message || String(joinErr);
          // 7100020: 已在房间中，无需重复加入
          if (joinMsg.includes('7100020')) {
            addLog(`[${name}] 已在房间中，跳过加入`, 'info');
            alreadyJoined.add(tid);
          } else {
            throw joinErr; // 其他错误继续抛出
          }
        }
        // ✅ 入房后轮询服务器登记状态，替代固定 delay(2000)：
        //    反复查队长视角队伍信息，确认该成员已出现在 fightRoleBase 再准备，从根上消除 7100110
        const memberToken = tokenStore.gameTokens.find((x) => x.id === tokenId);
        const memberRoleId = memberToken?.roleId ? String(memberToken.roleId) : null;
        if (memberRoleId) {
          addLog(`[${name}] 等待入房登记完成...`);
          await waitForMemberRegistered(memberRoleId, name);
        } else {
          addLog(`[${name}] 无法获取 roleId，回退等待2秒后准备`, "warning");
          await delay(2000);
        }
        // 准备指令重试 3 次，按错误码语义处理：
        // - 7100110 队员未准备/准备状态已失效 → 直接重发准备
        // - 7100150 队员不在副本队伍中/队伍解散 → 重新 matchteam_join 后再准备
        // - 6100090 服务器临时故障/数据同步异常 → 延迟后重试
        let prepared = false;
        for (let pAttempt = 0; pAttempt < 3 && !prepared; pAttempt++) {
          try {
            addLog(`[${name}] 准备 (matchteam_memberprepare)...`);
            prepared = await prepareMember(tokenId, name, teamId.value);
          } catch (prepareErr) {
            const pMsg = prepareErr.message || String(prepareErr);
            if (pAttempt < 2) {
              if (pMsg.includes('7100150')) {
                // 队员不在副本队伍中/队伍解散/成员变更：重新加入队伍后再准备
                addLog(`[${name}] 准备失败(${pMsg})：不在队伍中，重新入队后重试...`, 'warning');
                try {
                  await tokenStore.sendMessageWithPromise(
                    tokenId, "matchteam_join",
                    { teamId: Number(teamId.value) }, 10000
                  );
                  const memberRoleId = tokenStore.gameTokens.find((x) => x.id === tokenId)?.roleId;
                  if (memberRoleId) await waitForMemberRegistered(String(memberRoleId), name);
                } catch (reJoinErr) {
                  if (!(String(reJoinErr?.message || reJoinErr).includes('7100020'))) {
                    addLog(`[${name}] 重新入队也失败: ${reJoinErr?.message || reJoinErr}`, 'warning');
                  }
                }
              } else if (pMsg.includes('7100110')) {
                // 队员未准备/准备状态已失效：直接重发准备
                addLog(`[${name}] 准备失败(${pMsg})：准备状态已失效，重试...`, 'warning');
              } else if (pMsg.includes('6100090')) {
                // 服务器临时故障：延迟后重试
                addLog(`[${name}] 准备失败(${pMsg})：服务器临时故障，稍后重试...`, 'warning');
              } else {
                addLog(`[${name}] 准备失败(${pMsg})，2秒后重试...`, 'warning');
              }
              await delay(2000);
            } else {
              throw prepareErr;
            }
          }
        }
        // ✅ 先获取背包数据（即使下面准备验证失败也要拿到，便于排查与展示），
        //    稍等确保 role.items 同步完再查枕头
        await delay(300);
        await fetchBagPillow(tokenId, name);
        // ✅ 以服务器队伍信息验证真实准备状态：7100150 不一定是「已准备」，
        //    成员枕头不足被拒时也返回 7100150，盲目视为成功会导致开房 7100100
        let prepareVerified = await verifyMemberPrepared(tokenId);
        for (let v = 0; !prepareVerified && v < 2; v++) {
          addLog(`[${name}] 服务器显示未准备，尝试再次准备 (${v + 2}/3)...`, "warning");
          try {
            await prepareMember(tokenId, name, teamId.value);
          } catch { /* 再次验证时确认 */ }
          await delay(1500);
          prepareVerified = await verifyMemberPrepared(tokenId);
        }
        if (!prepareVerified) {
          // 按 roleId（稳定身份）读枕头，tokenId 兜底
          const tk = tokenStore.gameTokens.find((x) => x.id === tokenId);
          const rid = tk?.roleId ? String(tk.roleId) : null;
          const pillowCnt = (rid && getPillowFromCache(rid) != null)
            ? getPillowFromCache(rid)
            : getPillowFromCache(tokenId);
          const pillowHint = pillowCnt === 0 ? "（该成员枕头为0，疑似枕头不足被服务器拒绝参战）" : "";
          throw new Error(`多次准备后服务器仍显示未准备${pillowHint}`);
        }
      });

      // ✅ 准备成功即算成员成功：背包数据拿不到不影响准备状态，
      //    不再因 pillowOk=false 把成员打回重试循环反复重新 join+prepare
      if (success) {
        addLog(`[${name}] 加入并准备成功！`, "success");
        if (tokenStore.getWebSocketStatus(tid) === "connected") await disconnectTeammate(tid);
      } else {
        addLog(`[${name}] 加入并准备失败`, "error");
        failedThisRound.push(tid);
        // 失败成员断开连接，避免遗留孤儿连接（队长除外）
        if (tokenStore.getWebSocketStatus(tid) === "connected") await disconnectTeammate(tid);
      }

      await delay(500);
    }

    if (failedThisRound.length === 0) {
      pendingMembers = [];
      break;
    }
    pendingMembers = failedThisRound;
    if (attempt <= MAX_RETRIES) {
      addLog(`本轮 ${failedThisRound.length} 名成员失败，将重试...`, "warning");
    }
  }

  // ✅ 清理：重试后仍失败的成员（多为背包数据始终未拿到）断开其连接，避免遗留孤儿连接（队长永不断开）
  for (const tid of pendingMembers) {
    if (String(tid) !== String(captainTokenId.value) && tokenStore.getWebSocketStatus(tid) === "connected") {
      await disconnectTeammate(tid);
    }
  }

  // 恢复队长连接
  if (captainTokenId.value) {
    const captainStatus = tokenStore.getWebSocketStatus(captainTokenId.value);
    if (captainStatus !== "connected") {
      addLog("恢复队长连接...");
      const captainToken = tokenStore.gameTokens.find((t) => t.id === captainTokenId.value);
      if (captainToken) {
        tokenStore.createWebSocketConnection(captainTokenId.value, captainToken.token, captainToken.wsUrl || null);
        let retries = 0;
        while (tokenStore.getWebSocketStatus(captainTokenId.value) !== "connected" && retries < 20) {
          await delay(500);
          retries++;
        }
        addLog("队长连接已恢复", "success");
      }
    }
  }
  await refreshTeamMembers();
  } finally {
    // 异常路径也必须复位，否则按钮会一直 loading 并禁用
    isJoiningAndReady.value = false;
  }

  // 报告最终结果
  if (pendingMembers.length > 0) {
    const failedNames = pendingMembers.map(tid => {
      const t = tokenStore.gameTokens.find((x) => x.id === tid);
      return t ? t.name : tid.slice(0, 8);
    }).join(", ");
    addLog(`以下成员未能加入房间: ${failedNames}`, "error");
    return false;
  }

  addLog("所有队友加入并准备流程完成（队员已断开）", "success");
  return true;
};

// 踢出成员
const isKicking = ref(false);

const kickMember = async (member) => {
  if (!teamId.value) { message.warning("请先创建房间"); return; }
  if (!member || !member.roleId) { message.warning("无法识别该成员"); return; }

  isKicking.value = true;
  const name = member.name || `roleId:${member.roleId}`;
  addLog(`正在踢出成员: ${name}...`);

  try {
    await tokenStore.sendMessageWithPromise(
      captainTokenId.value,
      "matchteam_kick",
      { teamId: Number(teamId.value), kickRoleId: Number(member.roleId) },
      10000
    );
    addLog(`已踢出成员: ${name}`, "success");
    message.success(`已踢出 ${name}`);
    await refreshTeamMembers();
  } catch (err) {
    addLog(`踢出失败: ${err.message || err}`, "error");
    message.error(`踢出失败: ${err.message || err}`);
  } finally {
    isKicking.value = false;
  }
};

// 转让队长
const isTransferring = ref(false);

const transferLeader = async (member) => {
  if (!teamId.value) { message.warning("请先创建房间"); return; }
  if (!member || !member.roleId) { message.warning("无法识别该成员"); return; }

  isTransferring.value = true;
  const name = member.name || `roleId:${member.roleId}`;
  addLog(`正在转让队长给: ${name}...`);

  try {
    await tokenStore.sendMessageWithPromise(
      captainTokenId.value,
      "matchteam_setleader",
      { teamId: Number(teamId.value), leaderId: Number(member.roleId) },
      10000
    );
    addLog(`已将队长转让给: ${name}`, "success");
    message.success(`已将队长转让给 ${name}`);
    await refreshTeamMembers();
  } catch (err) {
    addLog(`转让队长失败: ${err.message || err}`, "error");
    message.error(`转让队长失败: ${err.message || err}`);
  } finally {
    isTransferring.value = false;
  }
};

// 单个成员准备（成员卡片上的「准备」按钮）
const isPreparingMember = ref(false);
const preparingRoleId = ref("");

const prepareSingleMember = async (member) => {
  if (!teamId.value) { message.warning("请先创建房间"); return; }
  if (!member || !member.roleId) { message.warning("无法识别该成员"); return; }

  const matched = teamMembersWithTokens.value.find(
    (m) => String(m.roleId) === String(member.roleId)
  );
  const tokenId = matched?.matchedTokenId;
  if (!tokenId) {
    message.warning(`[${member.name}] 未匹配到本地账号，无法准备`);
    addLog(`[${member.name}] 未匹配到本地账号，无法单独准备`, "warning");
    return;
  }

  isPreparingMember.value = true;
  preparingRoleId.value = String(member.roleId);
  const name = member.name || `roleId:${member.roleId}`;
  // 记录连接前状态：仅断开「本次新建立的」连接
  const wasConnected = tokenStore.getWebSocketStatus(tokenId) === "connected";

  try {
    addLog(`[${name}] 单独准备中...`);
    let prepareOk = false;
    const success = await connectAndDo(tokenId, name, async (tid) => {
      try {
        await prepareMember(tid, name, teamId.value);
        prepareOk = true;
      } catch (prepareErr) {
        // 准备失败也继续获取枕头数据，避免「准备失败→拿不到枕头→重试用又对不上」
        addLog(`[${name}] 准备失败但继续获取背包数据: ${prepareErr.message || prepareErr}`, "warning");
      }
      // ✅ 即使准备失败也查询枕头（仅展示/扣减用），提升排查与展示准确度
      await fetchBagPillow(tid, name);
      if (!prepareOk) throw new Error("准备失败");
    });
    if (success && prepareOk) {
      addLog(`[${name}] 准备就绪！`, "success");
      message.success(`${name} 已准备`);
    } else if (success) {
      message.warning(`${name} 枕头数据已刷新，但准备未成功，请查看日志`);
    }
  } catch (err) {
    addLog(`[${name}] 单独准备失败: ${err.message || err}`, "error");
    message.error(`${name} 准备失败: ${err.message || err}`);
  } finally {
    // 本次新连上的用完即断；原本已连接的保持
    if (!wasConnected && tokenStore.getWebSocketStatus(tokenId) === "connected") {
      await disconnectTeammate(tokenId);
    }
    isPreparingMember.value = false;
    preparingRoleId.value = "";
    await refreshTeamMembers();
  }
};

// 3. 准备选中队员
const prepareSelected = async () => {
  if (!teamId.value) { message.warning("请先创建房间"); return; }
  if (selectedMemberRoleIds.value.length === 0) { message.warning("请先选择要准备的队员"); return; }

  isPreparing.value = true;
  try {

  const selectedTokens = [];
  for (const roleId of selectedMemberRoleIds.value) {
    const member = teamMembersWithTokens.value.find(
      (m) => String(m.roleId) === String(roleId)
    );
    if (member && member.matchedTokenId) {
      selectedTokens.push({
        roleId: member.roleId,
        tokenId: member.matchedTokenId,
        name: member.name,
      });
    } else {
      addLog(`队员 ${member?.name || roleId} 未匹配到本地账号，跳过`, "warning");
    }
  }

  if (selectedTokens.length === 0) {
    addLog("没有可准备的队员（未匹配到本地账号）", "warning");
    isPreparing.value = false;
    return;
  }

  addLog(`开始准备选中队员，共 ${selectedTokens.length} 人...`);

  for (const item of selectedTokens) {
    const success = await connectAndDo(item.tokenId, item.name, async (tokenId) => {
      addLog(`[${item.name}] 发送准备 (matchteam_memberprepare)...`);
      await prepareMember(tokenId, item.name, teamId.value);
      await fetchBagPillow(tokenId, item.name);
    });
    if (success) addLog(`[${item.name}] 准备就绪！`, "success");
    if (tokenStore.getWebSocketStatus(item.tokenId) === "connected") await disconnectTeammate(item.tokenId);
    await delay(300);
  }

  addLog("准备选中队员流程完成", "success");
  await refreshTeamMembers();
  selectedMemberRoleIds.value = [];
  } finally {
    isPreparing.value = false;
  }
};

// 4. 全部准备
const prepareAll = async () => {
  if (!teamId.value) { message.warning("请先创建房间"); return; }
  isPreparing.value = true;
  try {
  addLog("全部准备：先刷新队伍信息，获取队员 roleId...");

  const refreshed = await refreshTeamMembers();
  if (!refreshed) {
    addLog("刷新队伍信息失败，无法继续", "error");
    isPreparing.value = false;
    return;
  }

  const unpreparedMembers = teamMembers.value.filter(
    (m, idx) => idx !== 0 && m.prepared !== 1
  );

  if (unpreparedMembers.length === 0) {
    addLog("所有队员已准备就绪", "success");
    isPreparing.value = false;
    return;
  }

  addLog(`开始全部准备，共 ${unpreparedMembers.length} 名未准备队员...`);

  const selectedTokens = [];
  for (const member of unpreparedMembers) {
    const matchedMember = teamMembersWithTokens.value.find(
      (m) => String(m.roleId) === String(member.roleId)
    );
    if (matchedMember && matchedMember.matchedTokenId) {
      selectedTokens.push({
        roleId: member.roleId,
        tokenId: matchedMember.matchedTokenId,
        name: member.name,
      });
    } else {
      addLog(`队员 ${member.name} (roleId: ${member.roleId}) 未匹配到本地账号，跳过`, "warning");
    }
  }

  if (selectedTokens.length === 0) {
    addLog("没有可准备的队员（未匹配到本地账号）", "warning");
    isPreparing.value = false;
    return;
  }

  for (const item of selectedTokens) {
    const success = await connectAndDo(item.tokenId, item.name, async (tokenId) => {
      addLog(`[${item.name}] 发送准备 (matchteam_memberprepare)...`);
      await prepareMember(tokenId, item.name, teamId.value);
      await fetchBagPillow(tokenId, item.name);
    });
    if (success) addLog(`[${item.name}] 准备就绪！`, "success");
    if (tokenStore.getWebSocketStatus(item.tokenId) === "connected") await disconnectTeammate(item.tokenId);
    await delay(300);
  }

  addLog("全部准备流程完成", "success");
  await refreshTeamMembers();
  } finally {
    isPreparing.value = false;
  }
};

// 5. 开始战斗
const isStarting = ref(false);

// 预设重试计数器 { presetId: count }
const presetRetryCount = {};
// 失败重试次数改由 UI 配置（failRetryLimit，默认1，0=不重试），卡片与定时任务共用

// 恢复预设组队到UI
const restorePresetTeamToUI = (preset) => {
  if (!preset) return;
  // ✅ 修复：跳过 watch 清空，避免战斗完成后恢复队伍时触发 watch 清空 teamId 等状态
  _skipCaptainWatch = true;
  if (preset.captainTokenId) {
    captainTokenId.value = preset.captainTokenId;
    addLog(`已恢复队长: ${getTokenName(preset.captainTokenId)}`, 'info');
  }
  if (preset.memberTokenIds && preset.memberTokenIds.length > 0) {
    selectedTeammates.value = [...preset.memberTokenIds].slice(0, 4);
    addLog(`已恢复队员: ${selectedTeammates.value.map(id => getTokenName(id)).join(', ')}`, 'info');
  }
  if (preset.teamSlots) {
    activePresetTeamSlots.value = preset.teamSlots;
  }
  nextTick(() => { _skipCaptainWatch = false; });
};

// ====== 后台战斗回调 ======
const handleBattleComplete = async (preset, result) => {
  const idx = activeBattles.value.findIndex(b => b.preset.id === preset.id);
  if (idx === -1) {
    // 预设不在活跃列表中（可能已被移除），仅记录日志
    addLog(`预设「${preset.name}」战斗完成 (第${result.level}关)，但已不在后台列表中`, 'info');
    delete presetRetryCount[preset.id];
    clearPresetRunning(preset.id);
    updatePresetLastResult(preset.id, {
      status: 'completed',
      maxLevel: result.level || 8,
      timestamp: new Date().toISOString(),
    });
    return;
  }
  activeBattles.value[idx].status = 'completed';
  addLog(`✅ 预设「${preset.name}」战斗完成 (第${result.level}关)`, 'success');
  // 重置重试计数
  delete presetRetryCount[preset.id];
  // 清除跨标签页运行标记
  clearPresetRunning(preset.id);
  // 回写预设战斗结果并持久化
  updatePresetLastResult(preset.id, {
    status: 'completed',
    maxLevel: result.level || 8,
    timestamp: new Date().toISOString(),
  });
  // 战斗完成 → 查询服务端确认队长当前队伍状态（仅用于日志记录）
  const completedPreset = activeBattles.value[idx]?.preset;
  if (completedPreset?.captainTokenId) {
    try {
      const captainToken = tokenStore.gameTokens.find(t => t.id === completedPreset.captainTokenId);
      const capRoleId = captainToken?.roleId;
      if (capRoleId) {
        const roleTeamRes = await tokenStore.sendMessageWithPromise(
          completedPreset.captainTokenId,
          'matchteam_getroleteaminfo',
          { roleID: Number(capRoleId) },
          8000
        );
        // 严格按 teamCfgId=1 提取十殿阎罗队伍，避免星级队伍数据污染
        let srvTeamId = findNightmareTeamId(roleTeamRes);
        if (srvTeamId) {
          addLog(`预设「${completedPreset.name}」战斗完成，服务端队伍 teamId: ${srvTeamId}`, 'success');
        }
      }
    } catch (e) {
      // 查询失败不影响清理流程
    }
  }
  // 清除本地队伍状态
  teamId.value = '';
  teamMembers.value = [];
  captainRoleId.value = '';
  // 🆕 添加完成记录
  const startTime = activeBattles.value[idx]?.startedAt ? parseStartedAt(activeBattles.value[idx].startedAt) : Date.now() - 60000;
  addCompletedPreset(preset, 'completed', result.level || 8, startTime);
  
  // 自动恢复预设组队到UI
  restorePresetTeamToUI(preset);
  // 完成后30秒自动移除
  setTimeout(() => {
    activeBattles.value = activeBattles.value.filter(b => b.preset.id !== preset.id);
  }, 30000);
};

const handleBattleError = async (preset, err) => {
  const idx = activeBattles.value.findIndex(b => b.preset.id === preset.id);
  if (idx === -1) {
    // 预设不在活跃列表中，仅记录日志
    addLog(`预设「${preset.name}」战斗失败: ${err.message || err}（已不在后台列表）`, 'error');
    clearPresetRunning(preset.id);
    return;
  }
  activeBattles.value[idx].status = 'failed';
  addLog(`❌ 预设「${preset.name}」战斗失败: ${err.message || err}`, 'error');

  // 回写预设战斗结果并持久化
  updatePresetLastResult(preset.id, {
    status: 'failed',
    reason: err?.reason || 'unknown',
    failedLevel: activeBattles.value[idx]?.battle?.getCurrentLevel?.() || 0,
    timestamp: new Date().toISOString(),
  });

  // 在清除队伍状态前查询服务端确认队长当前队伍状态
  // 第8关全员阵亡 → 自动重新执行预设
  if (err.reason === 'level8_all_dead') {
    // 查询服务端队伍状态（仅用于日志记录，level8_all_dead 时服务端已解散队伍）
    const errorPreset = activeBattles.value[idx]?.preset;
    if (errorPreset?.captainTokenId) {
      try {
        const captainToken = tokenStore.gameTokens.find(t => t.id === errorPreset.captainTokenId);
        const capRoleId = captainToken?.roleId;
        if (capRoleId) {
          const roleTeamRes = await tokenStore.sendMessageWithPromise(
            errorPreset.captainTokenId,
            'matchteam_getroleteaminfo',
            { roleID: Number(capRoleId) },
            8000
          );
          let srvTeamId = findNightmareTeamId(roleTeamRes);
          if (srvTeamId) {
            addLog(`预设「${errorPreset.name}」战斗失败，服务端残留队伍 teamId: ${srvTeamId}`, 'info');
          }
        }
      } catch (e) {
        // 查询失败不影响清理流程
      }
    }
    // 清除队伍状态（服务端已解散）
    teamId.value = '';
    teamMembers.value = [];
    captainRoleId.value = '';
    const retries = presetRetryCount[preset.id] || 0;
    if (retries < failRetryLimit.value) {
      presetRetryCount[preset.id] = retries + 1;
      addLog(`🔄 第8关全员阵亡，自动重新执行预设「${preset.name}」(第${retries + 1}/${failRetryLimit.value}次)`, 'warning');
      message.warning(`第8关全员阵亡，重新执行预设「${preset.name}」(${retries + 1}/${failRetryLimit.value})`);
      // 移除失败的后台战斗
      activeBattles.value = activeBattles.value.filter(b => b.preset.id !== preset.id);
      // 延迟3秒后重新执行（不清除运行标记，因为会重试）
      setTimeout(() => onPresetExecute(preset), 3000);
    } else {
      addLog(`❌ 预设「${preset.name}」第8关全员阵亡已达最大重试次数(${failRetryLimit.value})，停止执行`, 'error');
      message.error(`预设「${preset.name}」第8关失败已达上限`);
      delete presetRetryCount[preset.id];
      // 清除跨标签页运行标记
      clearPresetRunning(preset.id);
      // 🆕 添加失败记录（仅最终失败时记录，重试中不记录）
      const startTime = activeBattles.value[idx]?.startedAt ? parseStartedAt(activeBattles.value[idx].startedAt) : Date.now() - 60000;
      addCompletedPreset(preset, 'failed', activeBattles.value[idx]?.currentLevel || 0, startTime);
    }
  } else {
    // 其他失败：先区分「连接/网络不稳定」与「真实战斗失败」
    if (isConnectionError(err)) {
      // 被其它设备挤掉连接 / 断网：不要当作战斗失败去重开房间（否则会与另一台设备抢房间），
      // 保留条目，连接恢复后由用户手动「重连继续」（服务内部也会先尝试等待稳定连接再判失败）。
      addLog(`🔌 预设「${preset.name}」因连接问题中断（${err.message || err}），不触发重挑战，保留以便恢复后继续`, 'warning');
      if (presetRetryCount[preset.id]) delete presetRetryCount[preset.id];
      clearPresetRunning(preset.id);
      const startTime = activeBattles.value[idx]?.startedAt ? parseStartedAt(activeBattles.value[idx].startedAt) : Date.now() - 60000;
      addCompletedPreset(preset, 'failed', activeBattles.value[idx]?.currentLevel || 0, startTime);
    } else {
      // 真实战斗失败：按「失败重试次数」自动重新挑战（默认1次，0=不重试）
      const otherRetries = presetRetryCount[preset.id] || 0;
      if (otherRetries < failRetryLimit.value) {
        presetRetryCount[preset.id] = otherRetries + 1;
        addLog(`🔄 预设「${preset.name}」挑战失败，自动重新挑战 (第${otherRetries + 1}/${failRetryLimit.value}次)`, 'warning');
        message.warning(`预设「${preset.name}」挑战失败，重新挑战(${otherRetries + 1}/${failRetryLimit.value})`);
        // 移除失败的后台战斗后重新执行（不清除运行标记，因为会重试）
        activeBattles.value = activeBattles.value.filter(b => b.preset.id !== preset.id);
        setTimeout(() => onPresetExecute(preset), 5000);
      } else {
        if (presetRetryCount[preset.id]) delete presetRetryCount[preset.id];
        clearPresetRunning(preset.id);
        const startTime = activeBattles.value[idx]?.startedAt ? parseStartedAt(activeBattles.value[idx].startedAt) : Date.now() - 60000;
        addCompletedPreset(preset, 'failed', activeBattles.value[idx]?.currentLevel || 0, startTime);
      }
    }
  }
  // 重试已耗尽或连接类中断时，保留失败战斗条目，保留"重连继续"按钮
};

const handleBattleStatusChange = (preset, info) => {
  const idx = activeBattles.value.findIndex(b => b.preset.id === preset.id);
  if (idx !== -1) {
    activeBattles.value[idx].status = info.status;
    activeBattles.value[idx].currentLevel = info.currentLevel || activeBattles.value[idx].currentLevel;
    // 卡点等待：记录剩余分钟，界面显示倒计时，避免看起来像卡死
    if (info.status === 'waiting_midnight' && typeof info.remainMinutes === 'number') {
      activeBattles.value[idx].remainMinutes = info.remainMinutes;
    }
    if (info.bossHp) {
      activeBattles.value[idx].bossHp = info.bossHp;
    }
    // ✅ 同步成员信息和出战记录
    if (activeBattles.value[idx].battle) {
      activeBattles.value[idx].members = activeBattles.value[idx].battle.getMembers?.() || [];
      activeBattles.value[idx].attackRecords = activeBattles.value[idx].battle.getAttackRecords?.() || [];
      activeBattles.value[idx].recoverInfo = activeBattles.value[idx].battle.getRecoverInfo?.() || null;
    }
    // ✅ 每次状态变化都同步全局列表：getRunningPresetCount() 会取本地与全局的较大值，
    //    若全局列表滞后（例如条目已完成但全局仍是 running），定时关闭会永远等不到空闲。
    try { persistActiveBattles(); } catch (e) { /* 同步失败不影响战斗主流程 */ }
  }
  // 心跳更新：战斗运行或卡点等待期间，持续刷新跨标签页时间戳，防止其他标签页误判过期
  if (info.status === 'running' || info.status === 'waiting_midnight') {
    markPresetRunning(preset.id);
  }
};

const stopAllBattles = () => {
  activeBattles.value.forEach(b => {
    if (b.battle && (b.status === 'running' || b.status === 'cooling' || b.status === 'waiting_midnight')) {
      b.battle.stop();
      // ✅ 必须把状态改为 stopped：
      //    persistActiveBattles 只保留 running/cooling/waiting_midnight 的条目写入全局列表，
      //    若此处不改状态，停止后全局列表里仍是「运行中」，
      //    getRunningPresetCount() 会一直 > 0，导致定时关闭永远等不到空闲（关闭卡死链）。
      b.status = 'stopped';
      clearPresetRunning(b.preset.id);
      // 🆕 添加停止记录
      const startTime = b.startedAt ? parseStartedAt(b.startedAt) : Date.now() - 60000;
      addCompletedPreset(b.preset, 'stopped', b.currentLevel || 0, Number.isFinite(startTime) ? startTime : null);
    }
  });
  // ✅ 立即同步全局列表，不要等组件卸载
  persistActiveBattles();
  addLog('已停止所有后台战斗', 'warning');
};

// 重连队长并继续战斗（失败后重建队伍并执行预设）
const reconnectAndContinue = async (battleItem) => {
  const { preset, battle } = battleItem;
  addLog(`🔄 尝试重连并重新执行预设「${preset.name}」...`, 'info');

  // 1. 保存当前状态
  const savedCaptain = captainTokenId.value;
  const savedTeammates = [...selectedTeammates.value];
  const savedSelectedMembers = [...selectedMemberRoleIds.value];
  const savedTeamId = teamId.value;
  const savedCaptainRoleId = captainRoleId.value;
  
  // 2. 清除失败的队伍状态
  teamId.value = '';
  teamMembers.value = [];
  captainRoleId.value = '';
  
  // 3. 移除失败的后台战斗记录
  const battleIndex = activeBattles.value.findIndex(b => b.preset.id === preset.id);
  if (battleIndex !== -1) {
    activeBattles.value.splice(battleIndex, 1);
  }
  
  // 4. 清除跨标签页运行标记（允许重新执行）
  clearPresetRunning(preset.id);
  
  // 5. 重新执行预设（完整流程：创建房间 + 邀请队员 + 开始战斗）
  try {
    addLog(`🚀 重新执行预设「${preset.name}」...`, 'info');
    await onPresetExecute(preset);
    addLog(`✅ 预设「${preset.name}」已重新启动`, 'success');
    message.success(`预设「${preset.name}」已重新开始`);
  } catch (error) {
    addLog(`❌ 重新执行预设失败：${error.message || error}`, 'error');
    message.error(`重新执行失败：${error.message || error}`);
    
    // 恢复原始状态
    captainTokenId.value = savedCaptain;
    selectedTeammates.value = savedTeammates;
    selectedMemberRoleIds.value = savedSelectedMembers;
    teamId.value = savedTeamId;
    captainRoleId.value = savedCaptainRoleId;
  }
};

// ====== 进入前端战斗页面 ======
const enterFrontendBattle = (battleItem) => {
  const bRoomId = battleItem.roomId || battleItem.battle?.getRoomId?.();
  const bCaptain = battleItem.preset?.captainTokenId || captainTokenId.value;
  if (!bRoomId) {
    message.warning('无法获取房间 ID');
    return;
  }
  router.push({
    name: 'NightmareBattle',
    query: {
      teamId: teamId.value || '',
      captainTokenId: bCaptain,
      roomId: String(bRoomId),
    },
  });
};

// ====== 提取：openTeam + 获取 roomId（供后台模式使用） ======
const openTeamAndGetRoomId = async (isRetry = false) => {
  try {
    const openResp = await tokenStore.sendMessageWithPromise(
      captainTokenId.value,
      "matchteam_openteam",
      { teamId: Number(teamId.value) },
      10000
    );
    addLog("战斗开始成功！", "success");
    // openteam 即每个参战成员消耗 1 个枕头，本地背包缓存同步 -1
    decrementPillowCacheForTeam();
    pageState.value = "fighting";

    let roomId = openResp?.roomId || openResp?.roomid || openResp?.roomInfo?.roomId || null;
    if (roomId) {
      addLog(`从 openteam 响应直接获取 RoomId: ${roomId}`, "success");
      return roomId;
    }

    // 轮询 nightmare_getroleinfo 获取 roomId
    const maxRetries = 10;
    if (captainRoleId.value) {
      addLog("正在获取战斗 RoomId...", "info");
      for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
          const resp = await tokenStore.sendMessageWithPromise(
            captainTokenId.value,
            "nightmare_getroleinfo",
            { roleId: Number(captainRoleId.value) },
            10000
          );
          roomId = resp?.nightMareData?.roomId
            || resp?.nightmareData?.roomId
            || resp?.roomId
            || resp?.roomid
            || null;
          if (roomId) {
            addLog(`获取到 RoomId: ${roomId}`, "success");
            return roomId;
          }
          addLog(`RoomId 尚未生成，等待3秒后重试 (${attempt}/${maxRetries})...`, "warning");
          if (attempt < maxRetries) await delay(3000);
        } catch (err) {
          addLog(`获取 RoomId 失败 (${attempt}/${maxRetries}): ${err.message || String(err)}`, "warning");
          if (attempt < maxRetries) await delay(3000);
        }
      }
    }
    return roomId; // 可能为 null
  } catch (err) {
    const errMsg = err.message || String(err);
    // 开房失败错误码语义：
    // - 7100050 队员不在当前队伍中/队伍解散/成员变更 → 重新 join + prepare
    // - 7100100 有成员未准备 → 补准备
    // - 7100110 队员未准备/准备状态已失效 → 补准备
    // - 6100090 服务器临时故障/数据同步异常 → 稍后重试
    // 注意：成员枕头不足（枕头为0）时服务器同样拒绝开房，补准备无法解决
    if (!isRetry && (errMsg.includes('7100050') || errMsg.includes('7100100') || errMsg.includes('7100110') || errMsg.includes('6100090'))) {
      const noPillowNames = (teamMembers.value || []).slice(1)
        .filter((mm) => {
          if (mm.prepared === 1) return false;
          const tk = tokenStore.gameTokens.find((t) => String(t.roleId) === String(mm.roleId));
          const c = tk ? pillowCache.value?.[tk.id]?.cnt : null;
          return c === 0 || mm.pillowCnt === 0;
        })
        .map((mm) => mm.name)
        .filter(Boolean);
      const pillowWarn = noPillowNames.length ? `；⚠️ 枕头不足成员: ${noPillowNames.join(', ')}（枕头为0无法参战，补准备无效）` : "";
      addLog(`开房失败(${errMsg})：疑似有成员未准备，重新准备成员...${pillowWarn}`, 'warning');
      const members = (teamMembersWithTokens.value || []).slice(1);
      for (const m of members) {
        const tid = m?.matchedTokenId;
        if (!tid) continue;
        const mName = m?.name || tid.slice(0, 8);
        if (tokenStore.getWebSocketStatus(tid) !== 'connected') {
          const tk = tokenStore.gameTokens.find(t => t.id === tid);
          tokenStore.createWebSocketConnection(tid, tk?.token, tk?.wsUrl || null).catch(() => {});
          let r = 0;
          while (tokenStore.getWebSocketStatus(tid) !== 'connected' && r < 20) { await delay(1000); r++; }
        }
        if (tokenStore.getWebSocketStatus(tid) !== 'connected') {
          addLog(`[${mName}] 补准备时连接失败，跳过`, 'warning');
          continue;
        }
        try {
          await tokenStore.sendMessageWithPromise(tid, 'matchteam_join', { teamId: Number(teamId.value) }, 10000);
        } catch { /* 已在房间则忽略 */ }
        await delay(2000);
        let ok = false;
        for (let pa = 0; pa < 3 && !ok; pa++) {
          try {
            ok = await prepareMember(tid, mName, teamId.value);
          } catch (pe) {
            if (pa < 2) { await delay(2000); } else { addLog(`[${mName}] 补准备失败(${pe.message || pe})`, 'warning'); }
          }
        }
        if (ok) addLog(`[${mName}] 已重新准备`, 'info');
      }
      await delay(1000);
      // 补准备后刷新队伍状态：若仍有成员未准备，明确列出（若其枕头为0，服务器会拒绝开房）
      try {
        await refreshTeamMembers();
        const stillUnprepared = (teamMembers.value || []).slice(1)
          .filter((mm) => mm.prepared !== 1)
          .map((mm) => mm.name)
          .filter(Boolean);
        if (stillUnprepared.length) {
          addLog(`补准备后仍未准备: ${stillUnprepared.join(', ')}（若这些成员枕头为0，开房仍会被拒绝）`, 'warning');
        }
      } catch { /* 忽略刷新失败，直接重试开房 */ }
      try {
        return await openTeamAndGetRoomId(true);
      } catch (retryErr) {
        addLog(`开房重试仍失败: ${retryErr.message || retryErr}`, 'error');
        throw retryErr;
      }
    }
    // 7100020: 服务器返回队伍/房间状态异常。此时队员已经 join+prepare，
    // 如果解散并重建队伍，所有队员会丢失，导致后续战斗立即失败。
    // 改为先检查是否已有有效房间，有则复用；无则只重试一次 openteam。
    if (!isRetry && errMsg.includes('7100020')) {
      // 重试前先查询队长角色信息，检查是否已有有效 roomId（避免重复消耗枕头）
      try {
        const roleInfo = await tokenStore.sendMessageWithPromise(
          captainTokenId.value, 'nightmare_getroleinfo',
          { roleId: Number(captainRoleId.value) }, 8000
        );
        const existingRoomId = roleInfo?.nightMareData?.roomId
          || roleInfo?.nightmareData?.roomId
          || roleInfo?.roomId
          || roleInfo?.roomid
          || null;
        if (existingRoomId) {
          addLog(`7100020 错误但已有有效房间 ${existingRoomId}，复用现有房间，不再消耗枕头`, 'info');
          return existingRoomId;
        }
      } catch (e) {
        // 查询失败，继续原有重试逻辑
        addLog(`7100020 重试前查询房间失败: ${e.message || e}，继续重试`, 'warning');
      }
      // 无有效房间，执行原有重试
      addLog('7100020 错误且无有效房间，等待3秒后重试开启房间...', 'warning');
      await delay(3000);
      try {
        return await openTeamAndGetRoomId(true);
      } catch (retryErr) {
        addLog(`7100020重试仍失败: ${retryErr.message || retryErr}`, 'error');
        throw retryErr;
      }
    }
    throw err;
  }
};

const startBattle = async (presetId = null) => {
  if (!teamId.value || !captainTokenId.value) { message.warning("请先创建房间"); return; }

  isStarting.value = true;
  addLog("开始战斗 (matchteam_openteam)...");

  try {
    const connected = await ensureCaptainConnected();
    if (!connected) {
      addLog("无法连接队长账号", "error");
      isStarting.value = false;
      return;
    }

    const roomId = await openTeamAndGetRoomId();
    message.success("战斗开始成功！");

    if (!roomId) addLog("RoomId 获取失败（已重试），战斗页面将自行尝试获取", "warning");

    router.push({
      name: "NightmareBattle",
      query: {
        teamId: teamId.value,
        captainTokenId: captainTokenId.value,
        ...(roomId ? { roomId: String(roomId) } : {}),
        ...(presetId ? { presetId } : {}),
      },
    });
  } catch (err) {
    const errMsg = err.message || String(err);
    addLog(`开始战斗失败: ${errMsg}`, "error");
    message.warning("请确认全队准备就绪");
  } finally {
    isStarting.value = false;
  }
};

// 测试：打开战斗页面
const openTestBattle = () => {
  router.push({
    name: "NightmareBattle",
    query: {
      teamId: teamId.value || "14970667",
      captainTokenId: captainTokenId.value || "",
      test: "true",
    },
  });
};

// 6. 返回十殿房间（恢复已组队的战斗）
const isReturningToRoom = ref(false);

const returnToBattleRoom = async () => {
  if (!captainTokenId.value) { message.warning("请先选择队长账号"); return; }

  isReturningToRoom.value = true;
  addLog("正在查找十殿战斗房间...");

  try {
    const connected = await ensureCaptainConnected();
    if (!connected) {
      addLog("无法连接队长账号", "error");
      isReturningToRoom.value = false;
      return;
    }

    // 确保 captainRoleId 已获取
    if (!captainRoleId.value) {
      let roleInfo = tokenStore.gameData.roleInfo;
      if (!roleInfo || !roleInfo.role || !roleInfo.role.roleId) {
        roleInfo = await tokenStore.sendGetRoleInfo(captainTokenId.value, {});
      }
      const roleId = roleInfo?.role?.roleId;
      if (roleId) captainRoleId.value = String(roleId);
    }

    // 尝试从 nightmare_getroleinfo 获取 roomId
    let roomId = null;
    if (captainRoleId.value) {
      for (let attempt = 1; attempt <= 5; attempt++) {
        try {
          const resp = await tokenStore.sendMessageWithPromise(
            captainTokenId.value,
            "nightmare_getroleinfo",
            { roleId: Number(captainRoleId.value) },
            10000
          );
          roomId = resp?.nightMareData?.roomId
            || resp?.nightmareData?.roomId
            || resp?.roomId
            || resp?.roomid
            || null;
          if (roomId) break;
          if (attempt < 5) await delay(2000);
        } catch {
          if (attempt < 5) await delay(2000);
        }
      }
    }

    if (roomId) {
      addLog(`找到战斗房间 RoomId: ${roomId}，正在进入...`, "success");
      router.push({
        name: "NightmareBattle",
        query: {
          teamId: teamId.value,
          captainTokenId: captainTokenId.value,
          roomId: String(roomId),
        },
      });
    } else {
      addLog("未找到进行中的十殿战斗房间，可能尚未开始战斗", "warning");
      message.warning("未找到进行中的战斗房间，请先开始战斗");
    }
  } catch (err) {
    addLog(`返回十殿房间失败: ${err.message || err}`, "error");
    message.error(`返回失败: ${err.message || err}`);
  } finally {
    isReturningToRoom.value = false;
  }
};

// 7. 解散房间
const isDismissing = ref(false);

const dismissRoom = async () => {
  if (!teamId.value || !captainTokenId.value) { message.warning("没有可解散的房间"); return; }
  isDismissing.value = true;
  addLog("解散房间 (matchteam_dismiss)...");

  try {
    const connected = await ensureCaptainConnected();
    if (!connected) {
      addLog("无法连接队长账号", "error");
      isDismissing.value = false;
      return;
    }
    // ✅ 解散前先校验当前选中的是否真是队长：服务器对「非队长位」与「还在战斗中」
    //    都可能回 7100010，需先区分，避免把「选错队长」误判成「需进入房间遣散」
    let leaderRoleId = "";
    try {
      const ti = await tokenStore.sendMessageWithPromise(
        captainTokenId.value, 'matchteam_getteaminfo',
        { teamId: Number(teamId.value) }, 10000
      );
      leaderRoleId = ti?.teamInfo?.leaderId || "";
    } catch { /* 查不到队长信息则跳过校验 */ }
    let myRoleId = captainRoleId.value;
    if (!myRoleId) {
      const capToken = tokenStore.gameTokens.find(t => t.id === captainTokenId.value);
      myRoleId = capToken?.roleId || "";
    }
    if (!myRoleId) {
      try {
        const ri = await tokenStore.sendGetRoleInfo(captainTokenId.value, {});
        myRoleId = ri?.role?.roleId || "";
      } catch { /* 取不到则跳过校验 */ }
    }
    if (leaderRoleId && myRoleId && String(leaderRoleId) !== String(myRoleId)) {
      addLog(`当前选中的不是队长位（队长 roleId: ${leaderRoleId}，当前: ${myRoleId}），无法解散`, "error");
      message.error("当前选中的不是队长位，无法解散");
      isDismissing.value = false;
      return;
    }
    try {
      await tokenStore.sendMessageWithPromise(
        captainTokenId.value,
        "matchteam_dismiss",
        { teamId: Number(teamId.value) },
        10000
      );
      addLog("房间已解散", "success");
      message.success("房间已解散");
    } catch (dismissErr) {
      const dismissMsg = dismissErr.message || String(dismissErr);
      // 7100010: 队伍当前仍在战斗中，无法直接解散组队；需先遣散战斗房间再解散
      if (dismissMsg.includes('7100010')) {
        addLog("队伍仍在战斗中，尝试先进入战斗房间遣散...", "warning");
        // 查询队长当前活跃的战斗房间 roomId（兼容 nightmare_getroleinfo 多种返回结构）
        let roomId = null;
        if (captainRoleId.value) {
          try {
            const nightResp = await tokenStore.sendMessageWithPromise(
              captainTokenId.value, 'nightmare_getroleinfo',
              { roleId: Number(captainRoleId.value) }, 10000
            );
            roomId = nightResp?.nightMareData?.roomId
              || nightResp?.nightmareData?.roomId
              || nightResp?.roomId
              || nightResp?.roomid
              || null;
          } catch { /* 无活跃战斗房间 */ }
        }
        if (roomId) {
          try {
            await tokenStore.sendMessageWithPromise(
              captainTokenId.value, 'nightmare_dismiss',
              { roomId: Number(roomId) }, 10000
            );
            addLog(`战斗房间已遣散 (roomId=${roomId})`, "success");
          } catch (roomErr) {
            addLog(`遣散战斗房间失败: ${roomErr.message || roomErr}`, "warning");
          }
          await delay(1000);
          // 战斗房间遣散后再重试解散组队
          await tokenStore.sendMessageWithPromise(
            captainTokenId.value,
            "matchteam_dismiss",
            { teamId: Number(teamId.value) },
            10000
          );
          addLog("房间已解散", "success");
          message.success("房间已解散");
        } else {
          addLog("未获取到活跃战斗房间，无法进入房间遣散", "warning");
          throw dismissErr;
        }
      } else {
        throw dismissErr;
      }
    }
    teamId.value = "";
    teamMembers.value = [];
    selectedTeammates.value = [];
    pageState.value = "teamBuilding";
  } catch (err) {
    addLog(`解散失败: ${err.message || err}`, "error");
  } finally {
    isDismissing.value = false;
  }
};

// ====== 预设执行：一键挑战 ======
const onPresetExecute = async (preset) => {
  presetRef.value?.close();

  // 防止同预设重复启动（运行中 / 冷却中 / 等待卡点）
  const existing = activeBattles.value.find(
    b => b.preset.id === preset.id && ['running', 'cooling', 'waiting_midnight'].includes(b.status)
  );
  if (existing) {
    message.warning(`预设「${preset.name}」已在运行中，请勿重复启动`);
    addLog(`预设「${preset.name}」已在运行中，跳过本次执行`, 'warning');
    return false;
  }

  // 跨标签页检查已移除：isPresetRunningInOtherTab 会因 localStorage 残留导致误判，
  // 使预设无法正常执行。同标签页内的 activeBattles 防重检查已足够。
  // if (isPresetRunningInOtherTab(preset.id)) { ... }

  // 标记为运行中（跨标签页协调）
  markPresetRunning(preset.id);

  message.info(`开始执行预设「${preset.name}」...`);
  addLog(`一键挑战：使用预设「${preset.name}」`, "info");

  // 保存当前预设到 sessionStorage，以便战斗失败时可重试
  sessionStorage.setItem('nightmare-current-preset', JSON.stringify(preset));

  const savedCaptain = captainTokenId.value;
  const savedTeammates = [...selectedTeammates.value];
  const savedSelectedMembers = [...selectedMemberRoleIds.value];
  const savedTeamId = teamId.value;
  const savedCaptainRoleId = captainRoleId.value;
  let captainSwitched = false; // 预设队长是否与卡面队长不同（需断开旧队长）
  let battleStarted = false;   // 本次是否成功开战（成功则旧队长保持断开，仅留预设队长连接）

  try {
    captainTokenId.value = preset.captainTokenId || savedCaptain;
    // ✅ 若预设队长与当前已连接的队长不同，先断开「旧队长」的连接，
    //    否则旧队长连接会残留（与预设队长的新连接并存），表现为「执行预设连了两次队长」
    if (savedCaptain && savedCaptain !== captainTokenId.value) {
      captainSwitched = true;
      const oldStatus = tokenStore.getWebSocketStatus(savedCaptain);
      if (oldStatus === "connected" || oldStatus === "connecting") {
        try { await tokenStore.closeWebSocketConnection(savedCaptain); } catch { /* 忽略 */ }
        addLog(`已断开旧队长连接: ${getTokenName(savedCaptain)}`, "info");
      }
    }
    // 等待 watch(captainTokenId) 执行完毕，避免异步竞态清空 selectedTeammates
    await nextTick();
    selectedTeammates.value = [...(preset.memberTokenIds || [])].slice(0, 4);
    activePresetTeamSlots.value = preset.teamSlots || {};

    // 预设级别：关闭预设队伍时清空 teamSlots，跳过阵容切换
    if (preset.usePresetTeam === false) {
      activePresetTeamSlots.value = {};
      _skipFormationSwitch.value = true;
      addLog(`预设「${preset.name}」已关闭预设队伍，跳过阵容切换`, 'info');
    }

    // 每次预设执行都重置队伍状态，强制查询服务端最新状态
    teamId.value = '';
    captainRoleId.value = '';

    // 保存预设成员列表，直接传入 joinAndReady，避免被 watch 竞态清空
    const presetMemberIds = [...(preset.memberTokenIds || [])].slice(0, 4)
      .filter(tid => tokenStore.gameTokens.some(t => t.id === tid));

    addLog(`一键挑战：使用预设「${preset.name}」`, "info");
    addLog(`预设队长为：${getTokenName(captainTokenId.value)}`, "info");
    addLog(`预设队员（${presetMemberIds.length}人）：${presetMemberIds.map(t => getTokenName(t)).join(", ") || "无"}`, "info");

    // 1. 确保队长已连接
    addLog("预设执行：连接队长...", "info");
    const captainConnected = await ensureCaptainConnected();
    if (!captainConnected) {
      addLog("队长连接失败，无法执行预设", "error");
      message.error("队长连接超时，无法执行预设");
      captainTokenId.value = savedCaptain;
      selectedTeammates.value = savedTeammates;
      selectedMemberRoleIds.value = savedSelectedMembers;
      teamId.value = savedTeamId;
      captainRoleId.value = savedCaptainRoleId;
      _skipFormationSwitch.value = false;
      clearPresetRunning(preset.id);
      return false;
    }
    addLog("队长连接成功", "success");

    // ✅ 队长自身不走 connectAndDo（成员循环才自动查枕头），这里补查队长背包枕头数，
    //    避免队长「缺少获取枕头数据」（展示为 ? / 0，且与开房扣减对不上）
    try {
      await fetchBagPillow(captainTokenId.value, getTokenName(captainTokenId.value));
    } catch { /* 枕头仅展示用，查询失败不影响主流程 */ }

    // 2. 获取队长 roleId（如果尚未获取）
    if (!captainRoleId.value) {
      addLog("获取队长 roleId...", "info");
      try {
        const roleInfo = await tokenStore.sendGetRoleInfo(captainTokenId.value, {});
        const rid = roleInfo?.role?.roleId;
        if (rid) {
          captainRoleId.value = String(rid);
          const captainToken = tokenStore.gameTokens.find(t => t.id === captainTokenId.value);
          if (captainToken && !captainToken.roleId) {
            captainToken.roleId = String(rid);
          }
          addLog(`队长 roleId: ${rid}`, "success");
        }
      } catch (err) {
        addLog(`获取队长 roleId 失败: ${err.message || err}`, "warning");
      }
    }

    // captainRoleId 是后续所有查询的必要参数，为空则中止
    if (!captainRoleId.value) {
      addLog("无法获取队长 roleId，中止预设执行", "error");
      message.error("无法获取队长 roleId，预设中止");
      captainTokenId.value = savedCaptain;
      selectedTeammates.value = savedTeammates;
      selectedMemberRoleIds.value = savedSelectedMembers;
      teamId.value = savedTeamId;
      captainRoleId.value = savedCaptainRoleId;
      _skipFormationSwitch.value = false;
      clearPresetRunning(preset.id);
      return false;
    }

    // 3. 检查是否已有队伍/战斗房间，或创建新房间
    let hasActiveBattle = false;
    let existingRoomId = null;

    if (!teamId.value) {
      // 先查询队长是否已有队伍
      addLog('查询队长是否已有组队...', 'info');
      let existingTeamId = null;
      try {
        const roleTeamRes = await tokenStore.sendMessageWithPromise(
          captainTokenId.value,
          'matchteam_getroleteaminfo',
          { roleID: Number(captainRoleId.value) },
          10000
        );
        existingTeamId = findNightmareTeamId(roleTeamRes);
      } catch (err) {
        addLog(`查询队伍信息失败: ${err.message || err}`, 'warning');
      }

      if (existingTeamId) {
        // 检查是否是已处理的残留队伍（避免重复检测）
        if (_dismissedStaleTeams.has(String(existingTeamId))) {
          addLog(`队伍 ${existingTeamId} 已标记为残留，跳过检测`, 'info');
          existingTeamId = null;
        }
      }

      if (existingTeamId) {
        // 已有队伍 → 先检查是否有进行中的战斗房间
        if (captainRoleId.value) {
          try {
            const nightResp = await tokenStore.sendMessageWithPromise(
              captainTokenId.value,
              'nightmare_getroleinfo',
              { roleId: Number(captainRoleId.value) },
              10000
            );
            existingRoomId = nightResp?.nightMareData?.roomId
              || nightResp?.nightmareData?.roomId
              || nightResp?.roomId
              || nightResp?.roomid
              || null;
          } catch { /* 没有战斗房间 */ }
        }

        if (existingRoomId) {
          // 有进行中的战斗房间
          const alreadyRunning = activeBattles.value.find(b =>
            b.preset.captainTokenId === captainTokenId.value &&
            (b.status === 'running' || b.status === 'cooling' || b.status === 'waiting_midnight')
          );
          if (alreadyRunning) {
            addLog(`该队长已有后台战斗「${alreadyRunning.preset.name}」，跳过本次执行`, 'warning');
            captainTokenId.value = savedCaptain;
            selectedTeammates.value = savedTeammates;
            selectedMemberRoleIds.value = savedSelectedMembers;
            teamId.value = savedTeamId;
            captainRoleId.value = savedCaptainRoleId;
            _skipFormationSwitch.value = false;
            clearPresetRunning(preset.id);
            return false;
          }
          addLog(`✅ 发现进行中的战斗房间 RoomId: ${existingRoomId}，接管继续挑战`, 'success');
          teamId.value = String(existingTeamId);
          hasActiveBattle = true;
        } else {
          // 队伍存在但无战斗房间 → 过期残留
          addLog(`发现过期残留队伍 TeamId: ${existingTeamId}（无活跃战斗）`, 'warning');
          let dismissSuccess = false;

          // 获取队伍详情确认是否队长
          let isLeader = true;
          try {
            const teamInfoRes = await tokenStore.sendMessageWithPromise(
              captainTokenId.value, 'matchteam_getteaminfo',
              { teamId: existingTeamId }, 10000
            );
            const leaderId = String(teamInfoRes?.teamInfo?.leaderId || '');
            isLeader = (leaderId === String(captainRoleId.value));
          } catch { /* 无法获取队伍信息，默认尝试解散 */ }

          if (isLeader) {
            try {
              await tokenStore.sendMessageWithPromise(
                captainTokenId.value, 'matchteam_dismiss',
                { teamId: Number(existingTeamId) }, 10000
              );
              addLog('残留队伍已解散', 'success');
              dismissSuccess = true;
            } catch (dismissErr) {
              const errMsg = dismissErr.message || String(dismissErr);
              if (errMsg.includes('200020') || errMsg.includes('6100020')) {
                addLog('残留队伍已不存在，继续创建', 'info');
                dismissSuccess = true;
              } else {
                addLog(`解散残留队伍失败: ${errMsg}，中止本次执行`, 'error');
              }
            }
          } else {
            // 非队长：退出队伍
            addLog('当前不是队长，正在退出残留队伍...', 'warning');
            try {
              await tokenStore.sendMessageWithPromise(
                captainTokenId.value, 'matchteam_leave',
                { teamId: Number(existingTeamId) }, 10000
              );
              addLog('已退出残留队伍，继续创建', 'success');
              dismissSuccess = true;
            } catch (leaveErr) {
              const errMsg = leaveErr.message || String(leaveErr);
              if (errMsg.includes('200020') || errMsg.includes('6100020')) {
                addLog('残留队伍已不存在，继续创建', 'info');
                dismissSuccess = true;
              } else {
                addLog(`退出残留队伍失败: ${errMsg}，中止本次执行`, 'error');
              }
            }
          }
          // 标记为已处理的残留队伍（无论成功与否，避免重复检测）
          if (dismissSuccess) {
            _dismissedStaleTeams.add(String(existingTeamId));
          }
          // 解散失败则中止本次预设
          if (!dismissSuccess) {
            captainTokenId.value = savedCaptain;
            selectedTeammates.value = savedTeammates;
            selectedMemberRoleIds.value = savedSelectedMembers;
            teamId.value = savedTeamId;
            captainRoleId.value = savedCaptainRoleId;
            _skipFormationSwitch.value = false;
            clearPresetRunning(preset.id);
            return false;
          }
          await delay(1000);
          addLog('预设执行：创建房间...', 'info');
          await createRoom();
          addLog('等待服务器就绪...', 'info');
          await delay(3000);
        }
      } else {
        // 没有队伍，创建新房间
        addLog('预设执行：创建房间...', 'info');
        await createRoom();
        if (!teamId.value) {
          addLog('创建房间未成功，尝试解散现有队伍后重试...', 'warning');
          try {
            const roleTeamRes = await tokenStore.sendMessageWithPromise(
              captainTokenId.value,
              'matchteam_getroleteaminfo',
              { roleID: Number(captainRoleId.value) },
              10000
            );
            let oldTeamId = findNightmareTeamId(roleTeamRes);
            if (oldTeamId) {
              addLog(`发现旧队伍 TeamId: ${oldTeamId}，正在解散...`, 'info');
              await tokenStore.sendMessageWithPromise(
                captainTokenId.value,
                'matchteam_dismiss',
                { teamId: Number(oldTeamId) },
                10000
              );
              addLog('旧队伍已解散，重新创建房间...', 'info');
              await delay(1000);
              await createRoom();
            }
          } catch (dismissErr) {
            addLog(`解散旧队伍失败: ${dismissErr.message || dismissErr}`, 'error');
          }
        }
        addLog('等待服务器就绪...', 'info');
        await delay(3000);
      }
    }

    // 4. 队员连接、加入并准备（已有战斗时跳过）
    if (!hasActiveBattle) {
      if (presetMemberIds.length > 0) {
        addLog(`预设执行：队员加入并准备（${presetMemberIds.length}人）...`, 'info');
        const allJoined = await joinAndReady(presetMemberIds);
        if (!allJoined) {
          addLog('部分成员连接失败，无法开始战斗', 'error');
          message.error('部分成员连接超时，无法开始十殿挑战');
          captainTokenId.value = savedCaptain;
          selectedTeammates.value = savedTeammates;
          selectedMemberRoleIds.value = savedSelectedMembers;
          teamId.value = savedTeamId;
          captainRoleId.value = savedCaptainRoleId;
          _skipFormationSwitch.value = false;
          clearPresetRunning(preset.id);
          return false;
        }
      } else {
        addLog('预设未配置队员，将仅以队长开始战斗', 'warning');
      }
    } else {
      addLog('已有进行中的战斗，跳过队员加入步骤', 'info');
    }

    // 5. 开始战斗
    addLog('预设执行：开始战斗...', 'info');

    // ✅ 兜底：队员加入/枕头查询等环节可能误断队长连接（或队长被挤下线），
    //    开始战斗前必须先确认队长在线，否则会报「WebSocket未连接」导致整个预设失败
    if (tokenStore.getWebSocketStatus(captainTokenId.value) !== 'connected') {
      addLog('队长连接已断开，正在重新连接...', 'warning');
      const reconnected = await ensureCaptainConnected();
      if (!reconnected) {
        addLog('队长重新连接失败，无法开始战斗', 'error');
        message.error('队长连接超时，无法开始战斗');
        captainTokenId.value = savedCaptain;
        selectedTeammates.value = savedTeammates;
        selectedMemberRoleIds.value = savedSelectedMembers;
        teamId.value = savedTeamId;
        captainRoleId.value = savedCaptainRoleId;
        _skipFormationSwitch.value = false;
        clearPresetRunning(preset.id);
        return false;
      }
      addLog('队长重新连接成功', 'success');
    }

    // 已有活跃战斗或后台模式均走后台服务
    if (hasActiveBattle || isBackgroundMode.value) {
      // === 后台模式：启动后台战斗服务，立即返回 ===
      const roomId = hasActiveBattle
        ? existingRoomId
        : await openTeamAndGetRoomId();
      if (!roomId) {
        addLog('无法获取 RoomId，后台战斗启动失败', 'error');
        message.error('无法获取战斗房间 ID');
        // ✅ 修复：失败时必须恢复状态，否则 UI 状态永久丢失
        captainTokenId.value = savedCaptain;
        selectedTeammates.value = savedTeammates;
        selectedMemberRoleIds.value = savedSelectedMembers;
        teamId.value = savedTeamId;
        captainRoleId.value = savedCaptainRoleId;
        _skipFormationSwitch.value = false;
        clearPresetRunning(preset.id);
        return false;
      }

      const battle = new NightmareAutoBattleService({
        captainTokenId: captainTokenId.value,
        roomId,
        teamId: teamId.value,
        presetData: preset,
        captainRoleId: captainRoleId.value,
        tokenStore,
        // 传入活跃战斗列表引用，供 _dismissRoom 判断共享队伍是否仍在使用
        activeBattles: activeBattles.value,
        onLog: (msg, type) => addLog(msg, type),
        onStatusChange: (info) => handleBattleStatusChange(preset, info),
        onComplete: (result) => handleBattleComplete(preset, result),
        onError: (err) => handleBattleError(preset, err),
      });

      // ✅ 移除同一预设的旧条目（失败/完成等），防止重复显示
      activeBattles.value = activeBattles.value.filter(b => b.preset.id !== preset.id);

      activeBattles.value.push({
        preset,
        battle,
        roomId: battle.getRoomId(),
        status: 'running',
        currentLevel: 0,
        recoverInfo: battle.getRecoverInfo?.() || null,
        // ✅ 改用 ISO 存开始时间：模板 {{ b.startedAt }} 直接显示会带上秒级时间（可读性可接受），
        //    而计算耗时处能可靠解析。原先是 toLocaleTimeString()，返回 "21:40:45"，
        //    new Date("21:40:45") 得到 Invalid Date，耗时永远兜底成固定 60 秒。
        startedAt: new Date().toISOString(),
        // 保留一份便于阅读的展示文本，模板可优先用它
        startedAtText: new Date().toLocaleTimeString(),
      });

      battle.start(); // 异步启动，不等待
      addLog(`✅ 预设「${preset.name}」已在后台启动战斗`, 'success');

      // 保存后台战斗预设到 sessionStorage，以便重新打开时自动恢复
      sessionStorage.setItem('nightmare-last-battle-preset', JSON.stringify({
        presetId: preset.id,
        presetName: preset.name,
        captainTokenId: captainTokenId.value,
        captainRoleId: captainRoleId.value,
        memberTokenIds: preset.memberTokenIds || [],
        teamSlots: preset.teamSlots || {},
        roomId: battle.getRoomId(),
        startedAt: new Date().toISOString(),
      }));

      // 恢复状态，准备执行下一个预设
      // ✅ 修复：跳过 watch 清空，避免程序化恢复状态时触发 watch 清空队伍状态
      battleStarted = true; // 开战成功：旧队长保持断开，仅保留预设队长连接（避免「连接2次」）
      _skipCaptainWatch = true;
      captainTokenId.value = savedCaptain;
      selectedTeammates.value = savedTeammates;
      selectedMemberRoleIds.value = savedSelectedMembers;
      teamId.value = savedTeamId;
      captainRoleId.value = savedCaptainRoleId;
      _skipFormationSwitch.value = false;
      nextTick(() => { _skipCaptainWatch = false; });
    } else {
      // === 前台模式：原有逻辑，跳转战斗页面 ===
      battleStarted = true; // 前台同样已用预设队长开战，避免 finally 把旧队长重连回来
      await startBattle(preset.id);
    }
    // ✅ 返回值语义：true = 本次预设确实开起来了（后台已启动 / 前台已跳转），
    //    false = 在某个前置校验处中止（连接失败、roleId 取不到、房间创建失败等）。
    //    调用方（onPresetExecuteAll / executeEnabledPresets）据此统计真实成功数，
    //    否则「全部预设都失败」也会对外报「已开始执行 N 个预设」。
    return true;
  } catch (err) {
    addLog(`预设执行失败: ${err.message || err}`, "error");
    message.error(`预设执行失败: ${err.message || err}`);
    clearPresetRunning(preset.id);
    _skipCaptainWatch = true;
    captainTokenId.value = savedCaptain;
    selectedTeammates.value = savedTeammates;
    selectedMemberRoleIds.value = savedSelectedMembers;
    teamId.value = savedTeamId;
    captainRoleId.value = savedCaptainRoleId;
    _skipFormationSwitch.value = false;
    nextTick(() => { _skipCaptainWatch = false; });
  } finally {
    // 若切换了预设队长但本次并未成功开战（失败/异常回滚），把旧队长重新连上，
    // 避免回滚后卡面队长处于断开状态（成功开战时 battleStarted=true，此处不重连，保持仅预设队长一条连接）
    if (captainSwitched && !battleStarted && tokenStore.getWebSocketStatus(savedCaptain) !== "connected") {
      try { await ensureCaptainConnected(); } catch { /* 忽略 */ }
    }
  }
};

// ====== 预设队列执行 ======
const PRESET_QUEUE_KEY = 'nightmare-preset-queue';

/** 最近一次「一键挑战/定时启动」的真实结果：{ total, started, failed } */
let lastExecuteResult = null;

const onPresetExecuteAll = async (presets) => {
  if (!presets || presets.length === 0) return;
  // ✅ 统计真实启动结果：原实现无论成功失败都对外报「已启动 N 个」，
  //    用户只看日志会误以为调度正常，实际一个都没跑起来。
  let _startedCount = 0;
  let _failedCount = 0;
  lastExecuteResult = null;

  if (isBackgroundMode.value) {
    // === 后台模式：逐个启动，有成员冲突时等待完成 ===
    addLog(`📝 后台模式：将逐个启动 ${presets.length} 个预设`, "info");
    for (let i = 0; i < presets.length; i++) {
      const current = presets[i];
      const currentMembers = new Set([
        current.captainTokenId,
        ...(current.memberTokenIds || []).slice(0, 4),
      ].filter(Boolean));

      // 检查是否与正在运行的预设共享成员
      if (i > 0) {
        const conflicting = activeBattles.value.filter(b => {
          if (b.status !== 'running' && b.status !== 'cooling' && b.status !== 'waiting_midnight') return false;
          const otherMembers = new Set([
            b.preset.captainTokenId,
            ...(b.preset.memberTokenIds || []).slice(0, 4),
          ].filter(Boolean));
          return [...currentMembers].some(m => otherMembers.has(m));
        });

        if (conflicting.length > 0) {
          const names = conflicting.map(b => `「${b.preset.name}」`).join(', ');
          addLog(`⏳ 预设「${current.name}」与 ${names} 存在共同成员，等待其完成...`, 'warning');
          // 轮询等待冲突预设完成（最多等待30分钟）
          const maxWait = 30 * 60 * 1000;
          const startTime = Date.now();
          // ✅ 记录需要等待的预设 id（快照），避免直接持有 activeBattles 里的对象引用。
          //    原实现 `conflicting.some(b => activeBattles.value.find(...))` 用 find 取出**新对象**，
          //    再拿它去和旧引用 `b.preset.id` 比 —— 比较能拿到 id 但语义绕且极易在数组被替换后失效；
          //    这里改为按 id 集合判断，逻辑直白且不受数组重建影响。
          const waitPresetIds = new Set(conflicting.map(b => b.preset.id));
          while (Date.now() - startTime < maxWait) {
            await delay(5000);
            const stillRunning = activeBattles.value.some(ab =>
              waitPresetIds.has(ab.preset?.id) &&
              (ab.status === 'running' || ab.status === 'cooling' || ab.status === 'waiting_midnight')
            );
            if (!stillRunning) {
              addLog(`✅ 冲突预设已完成，继续执行「${current.name}」`, 'success');
              await delay(2000); // 等待服务端队伍解散生效
              break;
            }
          }
          if (Date.now() - startTime >= maxWait) {
            addLog(`⚠️ 等待超时（30分钟），强制继续执行「${current.name}」`, 'warning');
          }
        } else {
          // 无冲突，按正常间隔启动
          addLog(`等待 ${staggerDelay.value/1000}秒后启动下一个预设...`, "info");
          await delay(staggerDelay.value);
        }
      }

      addLog(`▶️ 启动预设「${current.name}」(${i+1}/${presets.length})`, "info");
      const started = await onPresetExecute(current);
      if (started) {
        _startedCount += 1;
      } else {
        _failedCount += 1;
        addLog(`❌ 预设「${current.name}」未能启动（前置校验未通过，详见上方日志）`, "error");
      }
    }
    addLog(
      `✅ 预设启动完成：成功 ${_startedCount} 个${_failedCount ? `，失败 ${_failedCount} 个` : ''}`,
      _failedCount > 0 ? "warning" : "success",
    );
    lastExecuteResult = { total: presets.length, started: _startedCount, failed: _failedCount };
  } else {
    // === 前台模式：原有串行逻辑 ===
    const queue = presets.map(p => ({ ...p }));
    // ✅ 队列首项写入入队时间戳：消费方（BatchDailyTasks 的 nextPreset 分支）
    //    据此判断队列是否已陈旧（>2 小时直接丢弃），避免异常中断后队列永久残留、
    //    每次进页面都自动重跑这批预设。
    if (queue.length > 0) queue[0].__queuedAt = Date.now();
    sessionStorage.setItem(PRESET_QUEUE_KEY, JSON.stringify(queue));
    const first = queue.shift();
    sessionStorage.setItem(PRESET_QUEUE_KEY, JSON.stringify(queue));
    addLog(`📝 预设队列已建立，共 ${presets.length} 个预设，当前执行: 「${first.name}」`, "info");
    onPresetExecute(first);
    // 前台模式由队列驱动，此处无法同步得知后续结果
    lastExecuteResult = { total: presets.length, started: 1, failed: 0, queued: true };
  }
};

// ====== 定时（Cron）调度：供批量日常页 / 游戏状态页的常驻调度器调用 ======
/** 卡片是否初始化完成（调度器等它就绪后再执行预设） */
const isReady = () => !isInitializing.value;

/** 从 localStorage 直接读预设：定时触发时「一键挑战预设」弹窗可能没打开过 */
const loadPresetsFromStorage = () => {
  try {
    const raw = localStorage.getItem("nightmare-presets");
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch (_e) {
    return [];
  }
};

/** 执行「一键挑战预设」里所有已启用（队伍开关打开）的预设 */
const executeEnabledPresets = async () => {
  // ✅ 恢复按「队伍」开关过滤：UI 上的「队伍」开关（✅队伍 / ❎队伍）
  //    是用户控制「该预设是否参与自动执行」的启用开关，
  //    定时启动与「按顺序执行全部」都必须尊重它。
  //    注：上一版曾误把它当成「仅控制是否切换阵容」而移除过滤，
  //    导致未勾选（❎队伍）的预设也会被执行 —— 此处回滚。
  const active = loadPresetsFromStorage().filter((p) => p && p.id && p.usePresetTeam !== false);
  if (active.length === 0) {
    addLog("⏰ 定时启动：一键挑战预设里没有已启用（队伍开关打开）的预设，跳过", "warning");
    return { ok: false, count: 0, message: "无已启用预设" };
  }
  addLog(`⏰ 定时启动：检测到 ${active.length} 个已启用预设，开始按顺序执行`, "info");
  await onPresetExecuteAll(active);
  // ✅ 按真实启动数返回：只有确实启动了至少一个预设才 ok
  const started = Number(lastExecuteResult?.started) || 0;
  const failed = Number(lastExecuteResult?.failed) || 0;
  if (started === 0) {
    return { ok: false, count: 0, message: `全部 ${active.length} 个预设均未能启动` };
  }
  return {
    ok: true,
    count: started,
    total: active.length,
    failed,
    message: failed > 0 ? `成功 ${started} 个，失败 ${failed} 个` : undefined,
  };
};

// 仍在挑战中的预设状态（与后台战斗一致）
const ACTIVE_BATTLE_STATUS = ["running", "cooling", "waiting_midnight"];

/** 当前仍在挑战中的预设数量（组件内为准，未挂载时回退到模块级全局列表） */
const getRunningPresetCount = () => {
  const localCount = activeBattles.value.filter((b) =>
    ACTIVE_BATTLE_STATUS.includes(b.status),
  ).length;
  // ✅ 回退逻辑要谨慎：卡片已挂载时必须以本地列表为准。
  //    全局列表 window.__nightmareActiveBattles 只在特定时机同步，一旦滞后（例如
  //    restoreActiveBattles 生成了新对象而全局仍指旧对象），取 Math.max 会让计数恒 >0，
  //    导致定时关闭永远等不到空闲。现在仅在「本地完全没有条目」时才参考全局，
  //    且全局条目必须同时满足「有 battle 实例」才算有效，避免把陈旧快照当活跃战斗。
  if (localCount > 0 || activeBattles.value.length > 0) return localCount;
  const globalList = Array.isArray(window.__nightmareActiveBattles) ? window.__nightmareActiveBattles : [];
  return globalList.filter((b) => ACTIVE_BATTLE_STATUS.includes(b?.status) && b?.battle).length;
};

defineExpose({ isReady, executeEnabledPresets, getRunningPresetCount });

// 从 sessionStorage 获取剩余队列
const getPresetQueue = () => {
  try {
    return JSON.parse(sessionStorage.getItem(PRESET_QUEUE_KEY) || '[]');
  } catch { return []; }
};

// 执行队列中的下一个预设
const executeNextPresetInQueue = async () => {
  const queue = getPresetQueue();
  if (queue.length === 0) {
    addLog('✅ 所有预设已执行完毕！', 'success');
    message.success('所有预设已执行完毕！');
    sessionStorage.removeItem(PRESET_QUEUE_KEY);
    return;
  }
  const next = queue.shift();
  sessionStorage.setItem(PRESET_QUEUE_KEY, JSON.stringify(queue));
  addLog(`▶️ 继续执行下一个预设: 「${next.name}」(剩余 ${queue.length} 个)`, 'info');
  message.info(`继续执行预设: 「${next.name}」(剩余 ${queue.length} 个)`);

  // 重置状态前先解散服务器上的现有队伍
  if (teamId.value && captainTokenId.value) {
    addLog("检测到现有队伍，正在解散...", "info");
    try {
      await tokenStore.sendMessageWithPromise(
        captainTokenId.value,
        "matchteam_dismiss",
        { teamId: Number(teamId.value) },
        10000
      );
      addLog("现有队伍已解散", "success");
    } catch (err) {
      addLog(`解散现有队伍失败: ${err.message || err}，继续执行...`, "warning");
    }
  }

  // 重置状态
  teamId.value = '';
  teamMembers.value = [];
  selectedTeammates.value = [];
  selectedMemberRoleIds.value = [];
  activePresetTeamSlots.value = {};
  captainRoleId.value = '';
  pageState.value = 'teamBuilding';

  await delay(2000); // 等待2秒确保状态重置
  await onPresetExecute(next);
};

const getTokenName = (tokenId) => {
  if (!tokenId) return "未知";
  const t = tokenStore.gameTokens.find((t) => t.id === tokenId);
  return t ? t.name : tokenId.slice(0, 8);
};
</script>

<style scoped lang="scss">
.nightmare-challenge-container {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 4px;
}

.page-title {
  font-size: 16px;
  font-weight: 700;
  color: var(--text-primary, #333);
  text-align: center;
  padding-bottom: 6px;
  border-bottom: 2px solid var(--primary-color, #1677ff);
}

.init-section {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 20px;
  .init-text {
    color: var(--text-secondary, #888);
    font-size: 13px;
  }
}

.captain-section {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 12px;
  background: var(--bg-secondary, #f5f5f5);
  border-radius: 6px;
  border: 1px solid var(--border-color, #e0e0e0);

  .captain-info {
    display: flex;
    align-items: center;
    gap: 6px;
    .label {
      font-weight: 600;
      color: var(--text-secondary, #888);
      white-space: nowrap;
      font-size: 13px;
    }
  }
  .captain-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    flex-direction: column;
  }

  .captain-btn-row {
    display: flex;
    gap: 8px;
    width: 100%;
    .captain-main-btn {
      flex: 1;
      min-width: 0;
      white-space: nowrap;
      overflow: hidden;        // 隐藏溢出内容
      text-overflow: ellipsis; // 溢出时显示省略号
    }
  }

  .captain-ctrl-row {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    width: 100%;
  }

  .captain-ctrl-item {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .ctrl-label {
    font-size: 11px;
    color: var(--text-secondary, #888);
    white-space: nowrap;
  }
}

.schedule-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 12px;
  background: var(--bg-secondary, #f5f5f5);
  border-radius: 6px;
  border: 1px dashed var(--border-color, #e0e0e0);

  .schedule-row {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .schedule-item {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .ctrl-label {
    font-size: 11px;
    color: var(--text-secondary, #888);
    white-space: nowrap;
  }

  .schedule-hint {
    font-size: 11px;
    line-height: 1.6;
    color: var(--text-tertiary, #999);
  }

  .schedule-error {
    font-size: 11px;
    color: #d03050;
  }
}

.teammate-section {
  padding: 10px 12px;
  background: var(--bg-secondary, #f5f5f5);
  border-radius: 6px;
  border: 1px solid var(--border-color, #e0e0e0);

  .section-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 6px;
    .section-title {
      font-weight: 600;
      font-size: 13px;
      color: var(--text-primary, #333);
    }
    .section-hint {
      font-size: 11px;
      color: var(--text-tertiary, #aaa);
    }
  }
  .teammate-select {
    width: 100%;
  }
}

.action-section {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: center;
}

.fighting-section {
  padding: 12px;
  background: rgba(34, 197, 94, 0.04);
  border-radius: 6px;
  border: 1px solid rgba(34, 197, 94, 0.2);
  .fighting-hint {
    margin-top: 8px;
    text-align: center;
    color: var(--text-secondary, #888);
    font-size: 12px;
  }
}

.team-members-section {
  padding: 10px 12px;
  background: var(--bg-secondary, #f5f5f5);
  border-radius: 6px;
  border: 1px solid var(--border-color, #e0e0e0);

  .section-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 8px;
    .section-title {
      font-weight: 600;
      font-size: 13px;
      color: var(--text-primary, #333);
    }
    .header-actions {
      display: flex;
      align-items: center;
      gap: 6px;
    }
  }

  .members-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
    gap: 8px;
  }

  .member-card {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    background: var(--bg-primary, #fff);
    border-radius: 6px;
    border: 1.5px solid var(--border-color, #e0e0e0);
    transition: border-color 0.2s;
    &.captain {
      border-color: var(--primary-color, #1677ff);
    }
    &.prepared {
      border-color: rgba(34, 197, 94, 0.5);
    }

    .member-avatar {
      position: relative;
      flex-shrink: 0;
      .member-checkbox {
        position: absolute;
        top: -4px;
        left: -4px;
        z-index: 2;
        background: rgba(255, 255, 255, 0.9);
        border-radius: 4px;
        padding: 2px;
      }
      .avatar-img {
        width: 36px;
        height: 36px;
        border-radius: 50%;
        object-fit: cover;
      }
      .avatar-placeholder {
        width: 36px;
        height: 36px;
        border-radius: 50%;
        background: var(--primary-color, #1677ff);
        color: #fff;
        display: flex;
        align-items: center;
        justify-content: center;
        font-weight: 700;
        font-size: 14px;
      }
      .member-prepared-badge {
        position: absolute;
        bottom: -2px;
        right: -2px;
        font-size: 11px;
        background: #fff;
        border-radius: 50%;
        width: 15px;
        height: 15px;
        display: flex;
        align-items: center;
        justify-content: center;
      }
    }

    .member-info {
      flex: 1;
      min-width: 0;
      .member-name {
        font-weight: 600;
        font-size: 13px;
        color: var(--text-primary, #333);
        display: flex;
        align-items: center;
        gap: 4px;
        margin-bottom: 2px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .member-meta {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
        .meta-item {
          font-size: 11px;
          color: var(--text-secondary, #888);
        }
      }
      .member-status-row {
        margin-top: 3px;
        font-size: 11px;
        display: flex;
        align-items: center;
        gap: 4px;
        flex-wrap: wrap;
        .status-label {
          color: var(--text-secondary, #888);
          font-size: 11px;
        }
        .pillow-normal {
          font-weight: 600;
          color: var(--text-primary, #333);
        }
        .pillow-zero {
          font-weight: 600;
          color: #d03050;
        }
        .pillow-warning {
          font-weight: 600;
          color: #d03050;
          font-size: 10px;
        }
        .pillow-unknown {
          color: var(--text-secondary, #999);
          font-style: italic;
        }
      }
    }

    .member-actions {
      display: flex;
      flex-direction: column;
      gap: 3px;
      flex-shrink: 0;
    }
  }
}

// 🆕 预设完成情况汇总样式
.completed-presets-section {
  border: 1px solid var(--border-color, #e0e0e0);
  border-radius: 8px;
  padding: 10px 12px;
  margin-bottom: 8px;
  background: linear-gradient(135deg, rgba(67, 206, 162, 0.05) 0%, rgba(105, 135, 255, 0.05) 100%);

  .section-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 10px;

    .section-title {
      font-weight: 600;
      font-size: 13px;
      color: var(--text-primary, #333);
      display: flex;
      align-items: center;
      gap: 6px;
    }

    // 🆕 收起按钮样式
    :deep(.n-button--quaternary-type) {
      font-size: 11px;
      color: var(--text-secondary, #666);
      padding: 2px 6px;
      height: 22px;
      font-weight: 500;
      
      &:hover {
        color: var(--primary-color, #18a058);
        background: rgba(24, 160, 88, 0.08);
      }
    }
  }

  .completed-stats {
    display: flex;
    gap: 12px;
    margin-bottom: 10px;
    padding: 8px 12px;
    background: var(--bg-primary, #fff);
    border-radius: 6px;
    border: 1px solid var(--border-color, #e8e8e8);

    .stat-item {
      display: flex;
      align-items: center;
      gap: 6px;

      .stat-label {
        font-size: 12px;
        color: var(--text-secondary, #666);
        font-weight: 500;
      }

      .stat-value {
        font-weight: 600;
        font-size: 13px;
        padding: 3px 10px;
        border-radius: 12px;
        min-width: 24px;
        text-align: center;

        &.success {
          color: #18a058;
          background: rgba(24, 160, 88, 0.12);
        }

        &.failed {
          color: #d03050;
          background: rgba(208, 48, 80, 0.12);
        }

        &.stopped {
          color: #f0a020;
          background: rgba(240, 160, 32, 0.12);
        }
      }
    }
  }

  .completed-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-height: 280px; // 限制最大高度，超出后显示滚动条
    overflow-y: auto;
    padding-right: 4px; // 为滚动条留出空间

    .completed-item {
      padding: 10px 12px;
      background: var(--bg-primary, #fff);
      border: 1px solid var(--border-color, #e8e8e8);
      border-radius: 6px;
      transition: all 0.2s ease;
      flex-shrink: 0; // 防止被压缩

      &:hover {
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
        border-color: var(--primary-color, #18a058);
        transform: translateX(2px);
      }

      .completed-info {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-bottom: 6px;

        .preset-name {
          font-weight: 600;
          font-size: 13px;
          color: var(--text-primary, #333);
          flex: 1;
        }
      }

      .completed-meta {
        display: flex;
        gap: 10px;
        flex-wrap: wrap;
        font-size: 11px;
        color: var(--text-secondary, #999);
        line-height: 1.4;

        .meta-time,
        .meta-level,
        .meta-duration {
          display: flex;
          align-items: center;
          
          &::before {
            content: '·';
            margin-right: 10px;
            color: var(--text-secondary, #ccc);
          }
          
          &:first-child::before {
            display: none;
          }
        }
      }
    }
  }
}

// 🆕 空状态提示样式
.empty-presets-hint {
  margin-bottom: 12px;
  
  :deep(.n-alert) {
    background: var(--bg-secondary, #f5f5f5);
    border: 1px dashed var(--border-color, #d9d9d9);
    
    .n-alert__content {
      color: var(--text-secondary, #666);
      font-size: 13px;
    }
  }
}

.active-battles-section {
  border: 1px solid var(--border-color, #e0e0e0);
  border-radius: 8px;
  padding: 10px 12px;
  margin-bottom: 8px;
  background: var(--bg-secondary, #f9f9f9);

  .section-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 8px;

    .section-title {
      font-weight: 600;
      font-size: 13px;
    }
  }

  // 战斗卡片响应式grid：宽屏多列并排，减少纵向滚动
  .battles-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
    gap: 10px;
  }

  .battle-status-item {
    background: var(--bg-primary, #fff);
    border: 1px solid var(--border-color, #e8e8e8);
    border-radius: 8px;
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;

    // 信息行：预设名 + 关卡 + Boss血量
    .battle-info-row {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }

    .battle-preset-name {
      font-weight: 600;
      font-size: 13px;
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .battle-level-tag {
      flex-shrink: 0;
    }

    .battle-wait-tag {
      flex-shrink: 0;
    }

    .boss-hp-tag {
      font-size: 11px;
      padding: 2px 6px;
      border-radius: 4px;
      background: #e8f5e9;
      color: #2e7d32;
      white-space: nowrap;
      flex-shrink: 0;
      &.boss-mid {
        background: #fff3e0;
        color: #e65100;
      }
      &.boss-low {
        background: #ffebee;
        color: #c62828;
      }
    }

    // 控制行：时间 + 状态 + 操作按钮
    .battle-control-row {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }

    .battle-time {
      font-size: 11px;
      color: var(--text-tertiary, #aaa);
      flex-shrink: 0;
    }

    .battle-actions {
      display: flex;
      gap: 4px;
      flex-shrink: 0;
      margin-left: auto;
    }

    // 成员汇总行：点击展开/收起明细
    .members-toggle-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 4px 8px;
      border-radius: 6px;
      background: var(--bg-secondary, #f5f5f5);
      cursor: pointer;
      user-select: none;
      transition: background 0.2s ease;

      &:hover {
        background: var(--border-color, #ececec);
      }

      .members-summary {
        font-size: 11px;
        color: var(--text-secondary, #666);
      }

      .toggle-arrow {
        font-size: 11px;
        color: var(--text-tertiary, #999);
        flex-shrink: 0;
      }
    }

    // 成员grid布局
    .members-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
      gap: 8px;
      padding-top: 6px;
      border-top: 1px solid var(--border-color, #f0f0f0);

      .member-card {
        display: flex;
        flex-direction: column;
        gap: 4px;
        min-width: 0;

        .member-tag {
          font-size: 11px;
          padding: 2px 6px;
          border-radius: 4px;
          transition: all 0.2s ease;
          align-self: flex-start;
          max-width: 100%;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;

          &.member-fought {
            opacity: 0.5;
            filter: grayscale(30%);
          }
        }

        .member-heroes-row {
          display: flex;
          gap: 3px;
          flex-wrap: wrap;

          .hero-status-tag {
            font-size: 10px;
            padding: 1px 4px;
            border-radius: 3px;
            background: #f0f0f0;
            color: #666;
            transition: all 0.2s ease;
            white-space: nowrap;

            &.hero-alive {
              background: #e8f5e9;
              color: #2e7d32;
            }

            &.hero-dead {
              background: #ffebee;
              color: #c62828;
              text-decoration: line-through;
              opacity: 0.7;
            }
          }
        }
      }
    }
  }

  // 手机端适配
  @media (max-width: 480px) {
    padding: 8px;

    .battles-grid {
      grid-template-columns: 1fr;
      gap: 8px;
    }

    .battle-status-item {
      padding: 8px 10px;

      .battle-info-row {
        gap: 4px;
      }

      .battle-preset-name {
        font-size: 12px;
      }

      .battle-control-row {
        gap: 4px;
      }

      .members-grid {
        grid-template-columns: repeat(2, 1fr);
        gap: 6px;
      }
    }
  }
}

.log-section {
  border: 1px solid var(--border-color, #e0e0e0);
  border-radius: 6px;
  overflow: hidden;
  .log-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 6px 10px;
    background: var(--bg-secondary, #f5f5f5);
    border-bottom: 1px solid var(--border-color, #e0e0e0);
    .log-title {
      font-weight: 600;
      font-size: 13px;
      color: var(--text-primary, #333);
    }
  }
  .log-container {
    max-height: 180px;
    overflow-y: auto;
    padding: 6px 10px;
    background: #1a1a2e;
    font-family: "SF Mono", "Monaco", "Consolas", monospace;
    font-size: 11px;
    line-height: 1.5;
    .log-entry {
      display: flex;
      gap: 6px;
      padding: 1px 0;
      .log-time {
        color: #888;
        flex-shrink: 0;
        font-size: 10px;
      }
      .log-msg {
        color: #ccc;
      }
      &.success .log-msg {
        color: #52c41a;
      }
      &.error .log-msg {
        color: #ff4d4f;
      }
      &.warning .log-msg {
        color: #faad14;
      }
    }
    .log-empty {
      color: #666;
      text-align: center;
      padding: 12px;
    }
  }
}

/* 手机端适配 */
@media (max-width: 768px) {
  .captain-section {
    flex-direction: column;
    align-items: flex-start;
    .captain-info {
      width: 100%;
      :deep(.n-select) {
        flex: 1;
      }
    }
    .captain-actions {
      width: 100%;
    }
  }
  .action-section {
    flex-direction: column;
    > button,
    > :deep(.n-button) {
      width: 100%;
    }
  }
  .team-members-section .members-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 480px) {
  .member-card {
    flex-wrap: wrap;
    .member-actions {
      flex-direction: row;
      width: 100%;
      justify-content: flex-end;
      margin-top: 4px;
    }
  }
}
</style>
