<template>
  <MyCard class="lineup-saver" :status-class="{ active: state.isRunning }">
    <template #icon>
      <img
        alt="阵容图标"
        src="/icons/Ob7pyorzmHiJcbab2c25af264d0758b527bc1b61cc3b.png"
      >
    </template>
    <template #title>
      <h3>阵容助手</h3>
      <p>保存阵容、快速切换</p>
    </template>
    <template #badge>
      <span>{{ state.isRunning ? "运行中" : "已停止" }}</span>
    </template>
    <template #default>
      <div class="lineup-container">
        <!-- 左列：工具栏 + 速度控制 + 已保存阵容 -->
        <div class="lineup-left-col">
        <div class="toolbar">
          <n-button
            size="small"
            type="primary"
            :loading="loading"
            @click="refreshTeamInfo"
          >
            刷新数据
          </n-button>
          <n-button
            size="small"
            :disabled="editingHeroes.length === 0"
            @click="saveCurrentLineup"
          >
            保存阵容
          </n-button>
          <n-button
            size="small"
            type="success"
            :disabled="editingHeroes.length >= 5"
            @click="openAddHeroModal"
          >
            上阵英雄
          </n-button>
          <n-button
            size="small"
            type="info"
          >
            已保存阵容 ({{ savedLineups.length }})
          </n-button>
        </div>

        <!-- 速度控制 -->
        <div class="speed-control-section">
          <span class="speed-label">⚡ 速度</span>
          <div class="speed-presets">
            <button v-for="preset in speedPresets" :key="preset.value" class="speed-preset-btn"
              :class="{ active: lineupSpeedFactor === preset.value }"
              :style="{ borderColor: lineupSpeedFactor === preset.value ? preset.color : undefined,
                        color: lineupSpeedFactor === preset.value ? preset.color : undefined }"
              @click="lineupSpeedFactor = preset.value">{{ preset.label }}</button>
          </div>
          <input type="range" class="speed-slider" :value="lineupSpeedFactor"
            :min="0.1" :max="2.0" :step="0.05"
            @input="lineupSpeedFactor = parseFloat($event.target.value)" />
          <span class="speed-value">×{{ lineupSpeedFactor.toFixed(2) }} ({{ cmdDelay }}ms)</span>
        </div>

        <!-- 已保存的阵容（内嵌） -->
        <div class="saved-lineups-section">
          <h4>已保存的阵容</h4>
          <div v-if="savedLineups.length === 0" class="empty-tip">
            暂无保存的阵容，点击"保存阵容"开始使用
          </div>
          <template v-else>
          <div class="team-tabs">
            <div class="team-tabs-left">
              <div
                v-for="teamId in availableTeams"
                :key="teamId"
                class="team-tab"
                :class="{ active: selectedTeamTab === teamId }"
                @click="selectedTeamTab = teamId"
              >
                槽位{{ teamId }}
                <span class="tab-count">({{ getLineupsByTeamId(teamId).length }})</span>
              </div>
            </div>
            <div class="team-tabs-right">
              <n-button size="tiny" @click="exportLineups"> 导出 </n-button>
              <n-upload
                accept=".json"
                :custom-request="importLineups"
                :show-file-list="false"
              >
                <n-button size="tiny">导入</n-button>
              </n-upload>
            </div>
          </div>
          <!-- 阵容卡片列表 -->
          <div class="lineups-list">
            <div
              v-for="(lineup, index) in getLineupsByTeamId(selectedTeamTab)"
              :key="index"
              class="lineup-card"
            >
              <div class="lineup-title-bar" @click="toggleLineupExpand(lineup)">
                <div class="lineup-title-left">
                  <span class="expand-icon">{{ expandedLineup === lineup ? "▼" : "▶" }}</span>
                  <div class="lineup-title-text">
                    <span class="lineup-name">{{ lineup.name }}</span>
                    <div class="lineup-title-tags">
                      <span v-if="lineup.weaponId" class="lineup-weapon-tag">{{ weapon[lineup.weaponId] }}</span>
                      <span v-if="lineup.petUId" class="lineup-pet-tag">{{ getPetTagName(lineup) }}</span>
                      <span class="lineup-time">{{ formatTime(lineup.savedAt) }}</span>
                    </div>
                  </div>
                </div>
                <div class="lineup-quick-actions">
                  <n-button size="tiny" @click.stop="renameLineup(savedLineups.indexOf(lineup))">重命名</n-button>
                  <n-button size="tiny" :disabled="!lineup.legionResearch || Object.keys(lineup.legionResearch).length === 0"
                    @click.stop="showTechModal(lineup)">科技</n-button>
                  <n-button size="tiny" type="error" @click.stop="deleteLineup(savedLineups.indexOf(lineup))">删除</n-button>
                  <n-button size="tiny" type="primary" :disabled="lineup.teamId !== currentTeamId"
                    :loading="lineup.applying" @click.stop="applyLineup(lineup)">应用</n-button>
                </div>
              </div>
              <div v-if="expandedLineup === lineup" class="lineup-detail">
                <div class="lineup-heroes-grid">
                  <div v-for="(hero, hIdx) in lineup.heroes" :key="hIdx" class="saved-hero-card">
                    <div class="saved-hero-top">
                      <img v-if="getHeroAvatar(hero.heroId)" class="saved-hero-avatar" :src="getHeroAvatar(hero.heroId)">
                      <div v-else class="saved-hero-avatar-ph">{{ getHeroName(hero.heroId)?.[0] || "?" }}</div>
                      <div class="saved-hero-name-row">
                        <span class="saved-hero-name">{{ getHeroName(hero.heroId) || `武将${hero.heroId}` }}</span>
                        <span v-if="hero.level" class="saved-hero-level">Lv.{{ formatLevel(hero.level) }}</span>
                      </div>
                    </div>
                    <div v-if="hero.fishId" class="saved-hero-fish">
                      <span class="saved-fish-name">{{ getFishNameById(hero.fishId) }}</span>
                      <span v-if="hero.skillId" class="saved-fish-skill">{{ getPearlSkillNameById(hero.skillId) }}</span>
                      <div v-if="getSlotColors(hero.slotMap)" class="saved-fish-slots">
                        <span v-for="(color, idx) in getSlotColors(hero.slotMap)" :key="idx"
                          class="saved-slot-dot" :style="{ backgroundColor: color }"></span>
                      </div>
                    </div>
                    <div v-if="hero.power" class="saved-hero-stats">
                      <span class="s-stat s-stat-power">{{ formatPower(hero.power) }}</span>
                      <span v-if="hero.speed" class="s-stat s-stat-speed">{{ hero.speed }}</span>
                      <span v-if="hero.attack" class="s-stat s-stat-atk">{{ formatPower(hero.attack) }}</span>
                      <span v-if="hero.hp" class="s-stat s-stat-hp">{{ formatPower(hero.hp) }}</span>
                    </div>
                  </div>
                </div>
              </div>
            <div v-if="lineup.applying || (lineup.applyLogs && lineup.applyLogs.length > 0)" class="lineup-apply-logs">
              <div class="logs-header">
                <span class="logs-title">应用日志</span>
                <n-button v-if="!lineup.applying && lineup.applyLogs && lineup.applyLogs.length > 0" size="tiny" text type="error" @click.stop="lineup.applyLogs = []">清空</n-button>
              </div>
              <div class="logs-list" :class="{ 'logs-scrolling': lineup.applyLogs && lineup.applyLogs.length > 4 }">
                <div v-if="!lineup.applyLogs || lineup.applyLogs.length === 0" class="logs-empty">等待开始...</div>
                <div
                  v-for="(log, lIdx) in lineup.applyLogs"
                  :key="lIdx"
                  class="log-item"
                  :class="`log-type-${log.type}`"
                >
                  <span class="log-time">{{ log.time }}</span>
                  <span class="log-message">{{ log.message }}</span>
                </div>
              </div>
            </div>
          </div>
            <div v-if="getLineupsByTeamId(selectedTeamTab).length === 0" class="no-lineup-tip">
              暂无保存的阵容
            </div>
          </div>
          </template>
        </div>
        </div>

        <!-- 右列：阵容槽位 + 编辑阵容 -->
        <div class="lineup-right-col">
          <div class="quick-switch-section">
            <h4>阵容槽位</h4>
            <div class="team-selector">
              <n-button
                v-for="teamId in availableTeams"
                :key="teamId"
                size="small"
                :loading="switchingTeamId === teamId"
                :type="currentTeamId === teamId ? 'primary' : 'default'"
                @click="switchTeam(teamId)"
              >
                阵容{{ teamId }}
              </n-button>
            </div>
          </div>

          <div v-if="currentTeamInfo" class="current-team-section">
            <h4>
              编辑阵容 (阵容槽位{{ currentTeamId }})
              <span class="drag-tip">拖拽调整站位</span>
            </h4>
            <div class="heroes-grid">
              <div
                v-for="(hero, index) in editingHeroes"
                :key="`${hero.heroId}-${hero.position}`"
                class="hero-item"
                draggable="true"
                :class="{
                  'dragging': draggedHeroId === hero.heroId,
                  'drag-over': dragOverPosition === hero.position,
                }"
                @dragend="onDragEnd"
                @dragleave="onDragLeave"
                @dragover.prevent="onDragOver($event, hero)"
                @dragstart="onDragStart($event, hero)"
                @drop="onDrop($event, hero)"
              >
                <div class="hero-position">{{ hero.position + 1 }}</div>
                <div class="hero-left" @click="showHeroRefineModal(hero)">
                  <div class="hero-avatar">
                    <img
                      v-if="getHeroAvatar(hero.heroId)"
                      :alt="getHeroName(hero.heroId)"
                      :src="getHeroAvatar(hero.heroId)"
                    >
                    <div v-else class="hero-placeholder">
                      {{ getHeroName(hero.heroId)?.substring(0, 2) || "?" }}
                    </div>
                  </div>
                  <div class="hero-avatar-info">
                    <div class="hero-name-small-inline">
                      {{ getHeroName(hero.heroId) || `武将${hero.heroId}` }}
                    </div>
                    <div v-if="hero.level" class="hero-level-small-inline">
                      Lv.{{ hero.level }}
                    </div>
                  </div>
                </div>
                <div class="hero-info" @click="showHeroRefineModal(hero)">
                  <div v-if="getFishInfo(hero.artifactId)" class="hero-fish">
                    {{ getFishInfo(hero.artifactId).name }}
                    <span v-if="getPearlSkillNameByArtifactId(hero.artifactId)" class="hero-fish-skill-inline">
                      {{ getPearlSkillNameByArtifactId(hero.artifactId) }}
                    </span>
                    <span v-if="getSlotColorsByArtifactId(hero.artifactId)" class="hero-fish-slots-inline">
                      <span v-for="(color, idx) in getSlotColorsByArtifactId(hero.artifactId)" :key="idx"
                        class="slot-dot-small" :style="{ backgroundColor: color }"></span>
                    </span>
                  </div>
                  <div v-if="hero.power" class="hero-stats">
                    <div class="stat-row">
                      <span class="stat-power">战力{{ formatPower(hero.power) }}</span>
                      <span v-if="hero.speed" class="stat-speed">速度{{ hero.speed }}</span>
                    </div>
                    <div class="stat-row">
                      <span v-if="hero.attack" class="stat-attack">攻击{{ formatPower(hero.attack) }}</span>
                      <span v-if="hero.hp" class="stat-hp">血量{{ formatPower(hero.hp) }}</span>
                    </div>
                  </div>
                </div>
                <div class="hero-actions">
                  <n-button class="exchange-btn" size="tiny" type="warning" @click.stop="openExchangeModal(hero)">更换</n-button>
                  <n-button class="lossless-btn" size="tiny" type="info" @click.stop="openLosslessModal(hero)">无损</n-button>
                  <n-button class="remove-btn" size="tiny" type="error" @click.stop="removeHero(hero)">下阵</n-button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 已保存阵容已内嵌到左列 -->

      <n-modal
        preset="card"
        style="width: 700px; max-width: 90vw"
        title="俱乐部科技"
        v-model:show="techModalVisible"
        :bordered="false"
      >
        <div v-if="selectedTechData" class="tech-modal-content">
          <div
            v-for="type in [1, 2, 3, 4, 5, 6]"
            :key="type"
            class="tech-type-section"
          >
            <div class="tech-type-header">
              {{ LEGION_TECH_TYPE_NAME[type] }}
            </div>
            <div class="tech-items">
              <div
                v-for="techId in LEGION_TECH_TYPE_MAP[type]"
                :key="techId"
                class="tech-item"
              >
                <span class="tech-name">{{ LEGION_TECH_NAME[techId] }}</span>
                <span class="tech-level">
                  {{ selectedTechData[techId] || 0 }}/{{
                    LEGION_TECH_MAX_LEVEL[techId]
                  }}
                </span>
              </div>
            </div>
          </div>
        </div>
        <div v-else class="no-tech-data">暂无科技数据</div>
      </n-modal>

      <n-modal
        preset="card"
        style="width: 600px; max-width: 90vw"
        v-model:show="refineModalVisible"
        :bordered="false"
        :title="refineModalTitle"
      >
        <n-spin :show="refineModalLoading">
          <div v-if="selectedHeroEquipment" class="refine-modal-content">
            <div
              v-for="partId in [1, 2, 3, 4]"
              :key="partId"
              class="equip-refine-section"
            >
              <div class="equip-header">
                <span class="equip-name">{{ partMap[partId] }}</span>
                <span class="equip-level">
                  Lv.{{ selectedHeroEquipment[partId]?.level || 0 }}
                </span>
                <span v-if="selectedHeroEquipment[partId]" class="equip-bonus">
                  +{{ getEquipBonus(partId) }}
                  {{ partId === 1 ? "攻击" : partId === 3 ? "防御" : "血量" }}
                </span>
              </div>
              <div class="slots-container">
                <div
                  v-for="slot in getEquipSlots(partId)"
                  :key="slot.id"
                  class="slot-item"
                  :class="{
                    locked: slot.isLocked,
                    [`color-${slot.colorId}`]: slot.colorId > 0,
                  }"
                >
                  <span class="slot-label">孔{{ slot.id }}</span>
                  <div v-if="slot.attrId" class="slot-attr">
                    <span class="attr-name">{{
                      getAttrName(slot.attrId)
                    }}</span>
                    <span class="attr-value">+{{ slot.attrNum }}%</span>
                  </div>
                  <div v-else class="slot-empty">未淬炼</div>
                  <n-tag
                    v-if="slot.isLocked"
                    size="small"
                    type="warning"
                  >
                    锁定
                  </n-tag>
                </div>
              </div>
            </div>
          </div>
          <div v-else class="no-equipment">暂无装备数据</div>
        </n-spin>
      </n-modal>

      <n-modal
        preset="card"
        style="width: 700px; max-width: 90vw"
        v-model:show="exchangeModalVisible"
        :bordered="false"
        :title="exchangeMode === 'add' ? '上阵英雄' : exchangeMode === 'lossless' ? '无损换将' : '更换武将'"
      >
        <div class="exchange-modal-content">
          <div v-if="exchangeMode === 'exchange' || exchangeMode === 'lossless'" class="current-hero-info">
            <span>{{ exchangeMode === 'lossless' ? '无损换将 - 当前武将：' : '当前武将：' }}</span>
            <n-tag size="large" :type="exchangeMode === 'lossless' ? 'info' : 'primary'">
              {{
                getHeroName(exchangeHero?.heroId)
                  || `武将${exchangeHero?.heroId}`
              }}
            </n-tag>
          </div>
          <div v-else-if="exchangeMode === 'add'" class="current-hero-info">
            <span>上阵位置：</span>
            <n-tag size="large" type="success">
              位置 {{ getFirstEmptySlot() + 1 }}
            </n-tag>
          </div>
          <NInput
            clearable
            placeholder="搜索武将名称..."
            style="margin-bottom: 12px"
            v-model:value="heroSearchKeyword"
          ></NInput>
          <div class="hero-filter-section">
            <div class="filter-label">品质：</div>
            <div class="filter-tags">
              <n-tag
                v-for="q in heroQualities"
                :key="q"
                style="cursor: pointer; margin-right: 8px"
                :bordered="false"
                :type="selectedQuality === q ? 'primary' : 'default'"
                @click="selectedQuality = selectedQuality === q ? '全部' : q"
              >
                {{ q }}
              </n-tag>
            </div>
          </div>
          <div class="hero-filter-section">
            <div class="filter-label">国家：</div>
            <div class="filter-tags">
              <n-tag
                v-for="t in heroCountries"
                :key="t"
                style="cursor: pointer; margin-right: 8px"
                :bordered="false"
                :type="selectedCountry === t ? 'primary' : 'default'"
                @click="selectedCountry = selectedCountry === t ? '全部' : t"
              >
                {{ t }}
              </n-tag>
            </div>
          </div>
          <n-spin :show="exchangeLoading">
            <div class="hero-select-grid">
              <div
                v-for="hero in filteredHeroList"
                :key="hero.id"
                class="hero-select-item"
                :class="{
                  'selected': exchangeTargetHeroId === hero.id,
                  'quality-red': hero.quality === '红将',
                  'quality-orange': hero.quality === '橙将',
                  'quality-purple': hero.quality === '紫将',
                }"
                @click="selectExchangeHero(hero)"
              >
                <div class="hero-select-avatar">
                  <img v-if="hero.avatar" :alt="hero.name" :src="hero.avatar">
                  <div v-else class="hero-placeholder">
                    {{ hero.name?.substring(0, 2) || "?" }}
                  </div>
                </div>
                <div class="hero-select-name">{{ hero.name }}</div>
                <div class="hero-select-tags">
                  <n-tag
                    size="small"
                    :bordered="false"
                    :type="
                      hero.quality === '红将'
                        ? 'error'
                        : hero.quality === '橙将'
                          ? 'warning'
                          : hero.quality === '紫将'
                            ? 'info'
                            : 'default'
                    "
                  >
                    {{ hero.quality }}
                  </n-tag>
                  <n-tag size="small" type="default" :bordered="false">
                    {{ hero.type }}
                  </n-tag>
                </div>
              </div>
            </div>
          </n-spin>
        </div>
        <template #footer>
          <div style="display: flex; justify-content: flex-end; gap: 8px">
            <n-button @click="exchangeModalVisible = false">取消</n-button>
            <n-button
              type="primary"
              :disabled="!exchangeTargetHeroId"
              :loading="exchangeLoading"
              @click="confirmHeroAction"
            >
              {{ exchangeMode === "add" ? "确认上阵" : exchangeMode === "lossless" ? "确认无损换将" : "确认更换" }}
            </n-button>
          </div>
        </template>
      </n-modal>
    </template>
  </MyCard>
</template>

<script setup>
import { computed, h, onMounted, ref, watch } from "vue";
import { NInput, useDialog, useMessage } from "naive-ui";
import { useTokenStore } from "@/stores/tokenStore";
import MyCard from "../Common/MyCard.vue";
import { downloadFile } from "@/utils/imageExport";
import {
  color,
  FishMap,
  HERO_DICT,
  LEGION_TECH_MAX_LEVEL,
  LEGION_TECH_NAME,
  LEGION_TECH_RESET_TYPE_MAP,
  LEGION_TECH_TYPE_MAP,
  LEGION_TECH_TYPE_NAME,
  PearlMap,
  weapon,
  QUENCH_COLOR,
  PET_ID_MAP,
  getFishByArtifactId,
} from "@/utils/HeroList.js";

const tokenStore = useTokenStore();
const message = useMessage();
const dialog = useDialog();

const loading = ref(false);
const switchingTeamId = ref(null);
const currentTeamId = ref(1);
const availableTeams = ref([1, 2, 3, 4, 5, 6]);
const currentTeamInfo = ref(null);
const presetTeamData = ref(null);
const savedLineups = ref([]);
const allHeroesData = ref({});
const roleHeroesData = ref({});
const editingTeamHeroes = ref({});
const artifactBooks = ref({});
const pearlMap = ref({});
let lastRefreshTime = 0;
const REFRESH_DEBOUNCE = 3000;
const COMMAND_DELAY = 500;

// 速度系数
const lineupSpeedFactor = ref(1.0);
const cmdDelay = computed(() => Math.max(50, Math.round(COMMAND_DELAY * lineupSpeedFactor.value)));
const speedPresets = [
  { label: "快速", value: 0.3, color: "#4caf50" },
  { label: "默认", value: 1.0, color: "#1677ff" },
  { label: "慢速", value: 2.0, color: "#ff9800" },
];

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const formatPower = (power) => {
  if (!power)
    return "0";
  if (power >= 100000000) {
    return `${(power / 100000000).toFixed(2)}亿`;
  }
  if (power >= 10000) {
    return `${(power / 10000).toFixed(2)}万`;
  }
  return power.toString();
};

const generateLineupId = () => {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let result = "";
  for (let i = 0; i < 32; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
};

const state = ref({
  isRunning: false,
});

const refineModalVisible = ref(false);
const refineModalLoading = ref(false);
const refineModalTitle = ref("");
const selectedHeroEquipment = ref(null);

const exchangeModalVisible = ref(false);
const exchangeLoading = ref(false);
const exchangeMode = ref("exchange");
const exchangeHero = ref(null);
const exchangeTargetHeroId = ref(null);
const heroSearchKeyword = ref("");
const selectedQuality = ref("全部");
const selectedCountry = ref("全部");
const savedLineupsModalVisible = ref(false);
const selectedTeamTab = ref(1);
const expandedLineup = ref(null);
const techModalVisible = ref(false);
const selectedTechData = ref(null);

const draggedHeroId = ref(null);
const dragOverPosition = ref(null);

const STORAGE_KEY = "saved_lineups";

const syncLegionResearch = async (tokenId, targetResearch) => {
  if (!targetResearch || Object.keys(targetResearch).length === 0) {
    return { success: true, message: "无科技数据需要同步" };
  }

  const roleInfo = await tokenStore.sendMessageWithPromise(
    tokenId,
    "role_getroleinfo",
    {},
  );
  await delay(COMMAND_DELAY);
  const role = roleInfo?.role || roleInfo;
  const currentResearch = role?.legionResearch || {};

  const typesToReset = new Set();
  const typesToResetResearch = new Set();

  for (const type of [1, 2, 3, 4, 5, 6]) {
    const techIds = LEGION_TECH_RESET_TYPE_MAP[type];
    for (const techId of techIds) {
      const currentLevel = currentResearch[techId] || 0;
      const targetLevel = targetResearch[techId] || 0;
      if (
        currentLevel !== targetLevel
        && (currentLevel > 0 || targetLevel > 0)
      ) {
        typesToResetResearch.add(type);
        break;
      }
    }
    const techIds2 = LEGION_TECH_TYPE_MAP[type];
    for (const techId of techIds2) {
      const currentLevel = currentResearch[techId] || 0;
      const targetLevel = targetResearch[techId] || 0;
      if (
        currentLevel !== targetLevel
        && (currentLevel > 0 || targetLevel > 0)
      ) {
        typesToReset.add(type);
        break;
      }
    }
  }

  if (typesToResetResearch.size === 0 && typesToReset.size === 0) {
    return { success: true, message: "科技配置已匹配，无需调整" };
  }

  const errors = [];

  for (const type of typesToResetResearch) {
    try {
      await tokenStore.sendMessageWithPromise(tokenId, "legion_resetresearch", {
        advanced: false,
        type,
      });
    } catch (err) {}
    await delay(COMMAND_DELAY);
  }

  const sortedTypes = [...typesToReset].sort((a, b) => a - b);
  console.log(sortedTypes);

  for (const type of sortedTypes) {
    const techIds2 = LEGION_TECH_TYPE_MAP[type];
    for (const techId of techIds2) {
      const targetLevel = targetResearch[techId] || 0;
      if (targetLevel > 0) {
        const maxLevel = LEGION_TECH_MAX_LEVEL[techId];
        const isMax = targetLevel >= maxLevel;
        if (isMax) {
          try {
            await tokenStore.sendMessageWithPromise(
              tokenId,
              "legion_research",
              {
                isMax: true,
                researchId: techId,
              },
            );
          } catch (err) {}
          await delay(COMMAND_DELAY);
        } else {
          for (let i = 0; i < targetLevel; i++) {
            try {
              await tokenStore.sendMessageWithPromise(
                tokenId,
                "legion_research",
                {
                  isMax: false,
                  researchId: techId,
                },
              );
            } catch (err) {}
            await delay(COMMAND_DELAY);
          }
        }
      }
    }
  }

  return { success: true, message: "科技配置已同步" };
};

const partMap = {
  1: "武器",
  2: "铠甲",
  3: "头冠",
  4: "坐骑",
};

const attrMap = {
  1: "攻击",
  2: "血量",
  3: "防御",
  4: "速度",
  5: "破甲",
  6: "破甲抵抗",
  7: "精准",
  8: "格挡",
  9: "减伤",
  10: "暴击",
  11: "暴击抵抗",
  12: "爆伤",
  13: "爆伤抵抗",
  14: "技能伤害",
  15: "免控",
  16: "眩晕免疫",
  17: "冰冻免疫",
  18: "沉默免疫",
  19: "流血免疫",
  20: "中毒免疫",
  21: "灼烧免疫",
};

const heroQualities = computed(() => {
  return ["全部", "红将", "橙将", "紫将"];
});

const heroCountries = computed(() => {
  const countries = new Set(["全部"]);
  Object.values(HERO_DICT).forEach((hero) => {
    if (hero.type)
      countries.add(hero.type);
  });
  return Array.from(countries);
});

const getHeroQuality = (heroId) => {
  const prefix = Math.floor(heroId / 100);
  if (prefix === 1)
    return "红将";
  if (prefix === 2)
    return "橙将";
  if (prefix === 3)
    return "紫将";
  return "其他";
};

const getFishInfo = (artifactId) => {
  if (!artifactId || artifactId === -1)
    return null;

  for (const [fishId, book] of Object.entries(artifactBooks.value)) {
    if (book.artifactId === artifactId) {
      const fishData = FishMap[fishId];
      if (fishData) {
        return {
          fishId: Number(fishId),
          name: fishData.name,
          artifactId: book.artifactId,
          star: book.claimedStar || 0,
        };
      }
    }
  }
  return null;
};

const getFishNameByArtifactId = (artifactId) => {
  const fishInfo = getFishInfo(artifactId);
  return fishInfo ? fishInfo.name : null;
};

const getFishNameById = (fishId) => {
  if (!fishId)
    return null;
  const fishData = FishMap[fishId];
  return fishData ? fishData.name : `鱼灵${fishId}`;
};

const getPearlSkillNameById = (skillId) => {
  if (!skillId)
    return null;
  const skillData = PearlMap[skillId];
  return skillData ? skillData.name : null;
};

const getPetTagName = (lineup) => {
  if (!lineup.petUId) return null;
  // 尝试从保存的宠物数据中查找
  const petData = lineup.petData || {};
  for (const slotInfo of Object.values(petData)) {
    if (slotInfo.uId === lineup.petUId && slotInfo.petId) {
      return PET_ID_MAP[slotInfo.petId]?.name || `宠物${slotInfo.petId}`;
    }
  }
  // 兜底: 直接通过 petUId 在 PET_ID_MAP 查找
  return PET_ID_MAP[lineup.petUId]?.name || `宠物${lineup.petUId}`;
};

const getPetNameByUId = (petUId, petDataMap) => {
  if (!petUId || !petDataMap) return null;
  for (const slotInfo of Object.values(petDataMap)) {
    if (slotInfo.uId === petUId && slotInfo.petId) {
      return PET_ID_MAP[slotInfo.petId]?.name || `宠物${slotInfo.petId}`;
    }
  }
  return null;
};

const hasTrumpInLineup = (lineup) => lineup.heroes?.some(h => h.trumpId > 0) || false;

const getTrumpSummary = (lineup) => {
  if (!lineup.heroes) return "";
  return lineup.heroes
    .filter(h => h.trumpId > 0)
    .map(h => getHeroName(h.heroId) || `武将${h.heroId}`)
    .join("、");
};

const getSlotColors = (slotMap) => {
  if (!slotMap)
    return null;
  const colors = [];
  for (const slot of Object.values(slotMap)) {
    if (slot.colorId) {
      const colorData = color[slot.colorId];
      colors.push(colorData ? colorData.value : "white");
    }
  }
  return colors.length > 0 ? colors : null;
};

const getPearlDataByArtifactId = (artifactId) => {
  if (!artifactId || artifactId === -1)
    return null;
  for (const [pearlId, pearlData] of Object.entries(pearlMap.value)) {
    if (pearlData.artifactId === artifactId) {
      return pearlData;
    }
  }
  return null;
};

const getPearlSkillNameByArtifactId = (artifactId) => {
  const pearlData = getPearlDataByArtifactId(artifactId);
  if (!pearlData || !pearlData.skillId)
    return null;
  const skillData = PearlMap[pearlData.skillId];
  return skillData ? skillData.name : null;
};

const getSlotColorsByArtifactId = (artifactId) => {
  const pearlData = getPearlDataByArtifactId(artifactId);
  if (!pearlData || !pearlData.slotMap)
    return null;
  const colors = [];
  for (const slot of Object.values(pearlData.slotMap)) {
    if (slot.colorId) {
      const colorData = color[slot.colorId];
      colors.push(colorData ? colorData.value : "white");
    }
  }
  return colors.length > 0 ? colors : null;
};

// 淬炼辅助函数
const getQuenchColorName = (colorId) => QUENCH_COLOR[colorId]?.name || "?";
const getQuenchHex = (colorId) => QUENCH_COLOR[colorId]?.hex || "#888888";

const getQuenchSummary = (equip) => {
  if (!equip) return "";
  const parts = [];
  for (const q of (equip.quenches || [])) {
    if (q.colorId) {
      const name = getQuenchColorName(q.colorId);
      const attrName = attrMap[q.attrId] || `属性${q.attrId}`;
      parts.push(`${name}${attrName}`);
    }
  }
  return parts.join(" / ");
};

const calcQuenchSimilarity = (savedEquips, currentEquips) => {
  if (!savedEquips || !currentEquips) return 0;
  let score = 0;
  const savedAttrs = new Map();
  for (const eq of savedEquips) {
    for (const q of (eq.quenches || [])) {
      if (q.attrId) savedAttrs.set(q.attrId, (savedAttrs.get(q.attrId) || 0) + 1);
    }
  }
  for (const eq of currentEquips) {
    for (const q of (eq.quenches || [])) {
      if (q.attrId && savedAttrs.has(q.attrId)) {
        const c = q.colorId || 0;
        score += c >= 6 ? 100 : c >= 5 ? 30 : 5;
      }
    }
  }
  return score;
};

const findEquipHolderByQuench = (savedEquips, currentHeroes) => {
  if (!savedEquips || !currentHeroes) return null;
  let bestHero = null;
  let bestScore = 0;
  for (const hero of currentHeroes) {
    const score = calcQuenchSimilarity(savedEquips, hero.equips || []);
    if (score > bestScore) {
      bestScore = score;
      bestHero = hero;
    }
  }
  return bestHero;
};

const allHeroList = computed(() => {
  const heroes = Object.entries(roleHeroesData.value).map(([id, hero]) => {
    const heroInfo = HERO_DICT[hero.heroId] || {};
    return {
      id: Number(hero.heroId),
      name: heroInfo.name || `武将${hero.heroId}`,
      type: heroInfo.type || "未知",
      avatar: heroInfo.avatar || null,
      quality: getHeroQuality(Number(hero.heroId)),
      artifactId: hero.artifactId || null,
      attachmentUid: hero.attachmentUid || null,
      heroData: hero,
    };
  });

  const countryOrder = { 魏国: 1, 蜀国: 2, 吴国: 3, 群雄: 4 };
  const qualityOrder = { 红将: 1, 橙将: 2, 紫将: 3, 其他: 4 };

  return heroes.sort((a, b) => {
    const countryA = countryOrder[a.type] || 99;
    const countryB = countryOrder[b.type] || 99;
    if (countryA !== countryB)
      return countryA - countryB;

    const qualityA = qualityOrder[a.quality] || 99;
    const qualityB = qualityOrder[b.quality] || 99;
    if (qualityA !== qualityB)
      return qualityA - qualityB;

    return a.id - b.id;
  });
});

const filteredHeroList = computed(() => {
  let list = allHeroList.value;

  if (selectedQuality.value !== "全部") {
    list = list.filter((hero) => hero.quality === selectedQuality.value);
  }

  if (selectedCountry.value !== "全部") {
    list = list.filter((hero) => hero.type === selectedCountry.value);
  }

  if (heroSearchKeyword.value) {
    const keyword = heroSearchKeyword.value.toLowerCase();
    list = list.filter((hero) => hero.name.toLowerCase().includes(keyword));
  }

  return list;
});

const currentTeamHeroes = computed(() => {
  if (!currentTeamInfo.value)
    return [];
  const teamInfo = currentTeamInfo.value;
  return Object.entries(teamInfo)
    .map(([key, hero]) => {
      const heroData = roleHeroesData.value[String(hero?.heroId || hero?.id)];
      return {
        position: hero?.battleTeamSlot ?? Number(key),
        heroId: hero?.heroId || hero?.id,
        level: hero?.level || null,
        artifactId: hero?.artifactId || null,
        attachmentUid: hero?.attachmentUid || null,
        power: heroData?.power || null,
        attack: heroData?.attack || null,
        hp: heroData?.hp || null,
        speed: heroData?.speed || null,
      };
    })
    .filter((h) => h.heroId)
    .sort((a, b) => a.position - b.position);
});

const editingHeroes = computed(() => {
  if (Object.keys(editingTeamHeroes.value).length > 0) {
    return Object.entries(editingTeamHeroes.value)
      .sort((a, b) => Number(a[0]) - Number(b[0]))
      .map(([pos, hero]) => {
        const heroData = roleHeroesData.value[String(hero?.heroId)];
        return {
          position: Number(pos),
          heroId: hero?.heroId,
          level: hero?.level || null,
          artifactId: hero?.artifactId || null,
          attachmentUid: hero?.attachmentUid || null,
          power: heroData?.power || null,
          attack: heroData?.attack || null,
          hp: heroData?.hp || null,
          speed: heroData?.speed || null,
        };
      })
      .filter((h) => h.heroId);
  }
  return currentTeamHeroes.value;
});

const getFirstEmptySlot = () => {
  for (let i = 0; i < 5; i++) {
    const hero = editingHeroes.value.find((h) => h.position === i);
    if (!hero)
      return i;
  }
  return 0;
};

const getLineupsByTeamId = (teamId) => {
  return savedLineups.value.filter((lineup) => lineup.teamId === teamId);
};

const toggleLineupExpand = (lineup) => {
  if (expandedLineup.value === lineup) {
    expandedLineup.value = null;
  } else {
    expandedLineup.value = lineup;
  }
};

const hasEditingChanges = computed(() => {
  if (Object.keys(editingTeamHeroes.value).length === 0)
    return false;
  const current = JSON.stringify(
    currentTeamHeroes.value
      .map((h) => `${h.position}:${h.heroId}`)
      .sort()
      .join(","),
  );
  const editing = JSON.stringify(
    editingHeroes.value
      .map((h) => `${h.position}:${h.heroId}`)
      .sort()
      .join(","),
  );
  return current !== editing;
});

const getHeroName = (heroId) => {
  if (!heroId)
    return null;
  return HERO_DICT[heroId]?.name || null;
};

const getHeroAvatar = (heroId) => {
  if (!heroId)
    return null;
  return HERO_DICT[heroId]?.avatar || null;
};

const formatTime = (timestamp) => {
  if (!timestamp)
    return "";
  const date = new Date(timestamp);
  return `${date.getMonth() + 1}/${date.getDate()} ${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
};

const formatLevel = (level) => {
  if (!level)
    return "";
  return String(level);
};

const getAttrName = (attrId) => {
  return attrMap[attrId] || `属性${attrId}`;
};

const getEquipBonus = (partId) => {
  if (!selectedHeroEquipment.value || !selectedHeroEquipment.value[partId]) {
    return 0;
  }
  const equip = selectedHeroEquipment.value[partId];
  const bonusType
    = partId === 1
      ? "quenchAttackExt"
      : partId === 3
        ? "quenchDefenseExt"
        : "quenchHpExt";
  return equip[bonusType] || 0;
};

const getEquipSlots = (partId) => {
  if (!selectedHeroEquipment.value || !selectedHeroEquipment.value[partId]) {
    return [];
  }
  const quenches = selectedHeroEquipment.value[partId].quenches || {};
  const slotList = [];
  const slotKeys = Object.keys(quenches).sort((a, b) => Number(a) - Number(b));

  for (const key of slotKeys) {
    const slotId = Number(key);
    const slot = quenches[key];
    slotList.push({
      id: slotId,
      attrId: slot.attrId || null,
      attrNum: slot.attrNum || 0,
      isLocked: slot.isLocked || slot.locked || false,
      colorId: slot.colorId || 0,
    });
  }

  return slotList;
};

const showHeroRefineModal = async (hero) => {
  refineModalTitle.value = `${getHeroName(hero.heroId) || `武将${hero.heroId}`} - 装备洗练`;
  refineModalVisible.value = true;
  refineModalLoading.value = true;
  selectedHeroEquipment.value = null;

  const token = tokenStore.selectedToken;
  if (!token) {
    message.warning("请先选择Token");
    refineModalLoading.value = false;
    return;
  }

  const tokenId = token.id;
  const status = tokenStore.getWebSocketStatus(tokenId);
  if (status !== "connected") {
    message.error("WebSocket未连接，无法获取装备信息");
    refineModalLoading.value = false;
    return;
  }

  try {
    const heroData = allHeroesData.value[String(hero.heroId)];
    if (heroData?.equipment) {
      selectedHeroEquipment.value = heroData.equipment;
    } else {
      const roleInfo = await tokenStore.sendMessageWithPromise(
        tokenId,
        "role_getroleinfo",
        {},
      );
      const role = roleInfo?.role || roleInfo;
      const heroes = role?.heroes || {};
      allHeroesData.value = heroes;

      const currentHero = heroes[String(hero.heroId)];
      selectedHeroEquipment.value = currentHero?.equipment || null;
    }

    if (!selectedHeroEquipment.value) {
      message.warning("未找到该武将的装备数据");
    }
  } catch (error) {
  } finally {
    refineModalLoading.value = false;
  }
  await delay(COMMAND_DELAY);
};

const openExchangeModal = (hero) => {
  exchangeMode.value = "exchange";
  exchangeHero.value = hero;
  exchangeTargetHeroId.value = null;
  heroSearchKeyword.value = "";
  selectedQuality.value = "全部";
  selectedCountry.value = "全部";
  exchangeModalVisible.value = true;
};

const openAddHeroModal = () => {
  if (editingHeroes.value.length >= 5) {
    message.warning("阵容已满，无法上阵更多英雄");
    return;
  }
  exchangeMode.value = "add";
  exchangeHero.value = null;
  exchangeTargetHeroId.value = null;
  heroSearchKeyword.value = "";
  selectedQuality.value = "全部";
  selectedCountry.value = "全部";
  exchangeModalVisible.value = true;
};

const openLosslessModal = (hero) => {
  exchangeMode.value = "lossless";
  exchangeHero.value = hero;
  exchangeTargetHeroId.value = null;
  heroSearchKeyword.value = "";
  selectedQuality.value = "全部";
  selectedCountry.value = "全部";
  exchangeModalVisible.value = true;
};

const selectExchangeHero = (hero) => {
  exchangeTargetHeroId.value = hero.id;
};

const confirmHeroAction = async () => {
  if (!exchangeTargetHeroId.value) {
    message.warning("请选择武将");
    return;
  }

  const token = tokenStore.selectedToken;
  if (!token) {
    message.warning("请先选择Token");
    return;
  }

  const tokenId = token.id;
  const status = tokenStore.getWebSocketStatus(tokenId);
  if (status !== "connected") {
    message.error("WebSocket未连接，无法保存阵容");
    return;
  }

  if (Object.keys(editingTeamHeroes.value).length === 0) {
    currentTeamHeroes.value.forEach((h) => {
      editingTeamHeroes.value[h.position] = {
        heroId: h.heroId,
        level: h.level || null,
        artifactId: h.artifactId || null,
        attachmentUid: h.attachmentUid || null,
      };
    });
  }

  let originalArtifactId = null;
  let originalPosition = null;

  if (exchangeMode.value === "add") {
    const slot = getFirstEmptySlot();
    const targetHeroData
      = roleHeroesData.value[String(exchangeTargetHeroId.value)];
    const currentTeamHeroInfo = currentTeamInfo.value?.[slot];
    editingTeamHeroes.value[slot] = {
      heroId: exchangeTargetHeroId.value,
      level: currentTeamHeroInfo?.level || targetHeroData?.level || null,
      artifactId: targetHeroData?.artifactId || null,
      attachmentUid: targetHeroData?.attachmentUid || null,
    };
    message.success(
      `${getHeroName(exchangeTargetHeroId.value)} 已上阵到位置 ${slot + 1}`,
    );
  } else if (exchangeMode.value === "exchange" || exchangeMode.value === "lossless") {
    if (!exchangeHero.value) {
      message.warning("请选择要更换的武将");
      return;
    }
    originalArtifactId = exchangeHero.value.artifactId;
    originalPosition = exchangeHero.value.position;
    const originalAttachmentUid = exchangeHero.value.attachmentUid;
    const targetHeroData
      = roleHeroesData.value[String(exchangeTargetHeroId.value)];
    editingTeamHeroes.value[exchangeHero.value.position] = {
      heroId: exchangeTargetHeroId.value,
      level: targetHeroData?.level || null,
      artifactId: originalArtifactId,
      attachmentUid: originalAttachmentUid,
      lossless: exchangeMode.value === "lossless",
      originalHeroId: exchangeHero.value.heroId,
    };
    message.success(
      exchangeMode.value === "lossless"
        ? `已标记无损换将: ${getHeroName(exchangeHero.value.heroId)} → ${getHeroName(exchangeTargetHeroId.value)}`
        : `已将 ${getHeroName(exchangeHero.value.heroId)} 更换为 ${getHeroName(exchangeTargetHeroId.value)}`,
    );
  }

  exchangeModalVisible.value = false;

  loading.value = true;
  try {
    const fetchLatestData = async () => {
      const roleInfo = await tokenStore.sendMessageWithPromise(
        tokenId,
        "role_getroleinfo",
        {},
      );
      await delay(COMMAND_DELAY);
      const presetTeam = await tokenStore.sendMessageWithPromise(
        tokenId,
        "presetteam_getinfo",
        {},
      );
      await delay(COMMAND_DELAY);
      const heroes = roleInfo?.role?.heroes || roleInfo?.heroes || {};
      const artifactBooks = roleInfo?.role?.artifactBooks || roleInfo?.artifactBooks || {};
      const pearlMap = roleInfo?.role?.pearlMap || roleInfo?.pearlMap || {};
      roleHeroesData.value = heroes;
      artifactBooks.value = artifactBooks;
      pearlMap.value = pearlMap;
      const team
        = presetTeam?.presetTeamInfo?.presetTeamInfo?.[currentTeamId.value]
          || presetTeam?.presetTeamInfo?.presetTeamInfo?.[String(currentTeamId.value)];
      return {
        heroes,
        teamInfo: team?.teamInfo || {},
        artifactBooks,
        pearlMap,
      };
    };

    const { heroes, teamInfo, artifactBooks, pearlMap } = await fetchLatestData();
    const getTeamHeroes = (teamInfo) => {
      if (!teamInfo)
        return [];
      return Object.entries(teamInfo)
        .map(([key, hero]) => ({
          position: hero?.battleTeamSlot ?? Number(key),
          heroId: hero?.heroId || hero?.id,
        }))
        .filter((h) => h.heroId)
        .sort((a, b) => a.position - b.position);
    };
    const currentHeroes = getTeamHeroes(teamInfo);
    const currentHeroIds = new Set(currentHeroes.map((h) => h.heroId));
    const targetHeroId = exchangeTargetHeroId.value;

    const targetHeroData = roleHeroesData.value[String(targetHeroId)];
    const targetAttachmentUid = targetHeroData?.attachmentUid;
    const attachmentToHero = {};
    for (const [id, hero] of Object.entries(heroes)) {
      if (hero.attachmentUid && hero.attachmentUid !== -1) {
        attachmentToHero[hero.attachmentUid] = Number(id);
      }
    }

    if (exchangeMode.value === "exchange" && exchangeHero.value) {
      const originalHeroId = exchangeHero.value.heroId;
      const position = exchangeHero.value.position;
      const currentHeroAtPos = currentHeroes.find((h) => h.position === position);

      if (currentHeroAtPos && currentHeroAtPos.heroId === originalHeroId) {
        try {
          await tokenStore.sendMessageWithPromise(
            tokenId,
            "hero_gobackbattle",
            {
              slot: position,
            },
          );
        } catch (err) {}
        await delay(COMMAND_DELAY);
      }

      if (currentHeroIds.has(targetHeroId)) {
        try {
          await tokenStore.sendMessageWithPromise(tokenId, "hero_exchange", {
            heroId: originalHeroId,
            targetHeroId,
          });
        } catch (err) {}
        await delay(COMMAND_DELAY);
      } else {
        try {
          await tokenStore.sendMessageWithPromise(
            tokenId,
            "hero_gointobattle",
            {
              heroId: targetHeroId,
              slot: position,
            },
          );
        } catch (err) {}
        await delay(COMMAND_DELAY);
      }

      // 装备继承逻辑
      if (originalArtifactId && originalArtifactId !== -1) {
        // 检查当前装备持有者
        const artifactToHero = {};
        for (const [heroId, hero] of Object.entries(heroes)) {
          if (hero.artifactId && hero.artifactId !== -1) {
            artifactToHero[hero.artifactId] = Number(heroId);
          }
        }

        const currentHolderId = artifactToHero[originalArtifactId];

        if (currentHolderId && currentHolderId !== targetHeroId) {
          // 从原持有者卸载装备
          try {
            await tokenStore.sendMessageWithPromise(
              tokenId,
              "artifact_unload",
              {
                heroId: currentHolderId,
              },
            );
          } catch (err) {}
          await delay(COMMAND_DELAY);
        }

        // 给新英雄装备
        try {
          await tokenStore.sendMessageWithPromise(tokenId, "artifact_load", {
            heroId: targetHeroId,
            itemId: originalArtifactId,
            pearlId: 0, // 暂时设为0，后续可以从原装备获取
          });
        } catch (err) {}
        await delay(COMMAND_DELAY);
      }
    } else if (exchangeMode.value === "lossless" && exchangeHero.value) {
      // 无损换将：直接调用 hero_exchange 交换两个武将
      const originalHeroId = exchangeHero.value.heroId;
      try {
        await tokenStore.sendMessageWithPromise(tokenId, "hero_exchange", {
          heroId: originalHeroId,
          targetHeroId,
        });
      } catch (err) {}
      await delay(COMMAND_DELAY);
    } else if (exchangeMode.value === "add") {
      const slot = getFirstEmptySlot();
      if (!currentHeroIds.has(targetHeroId)) {
        try {
          await tokenStore.sendMessageWithPromise(
            tokenId,
            "hero_gointobattle",
            {
              heroId: targetHeroId,
              slot,
            },
          );
        } catch (err) {}
        await delay(COMMAND_DELAY);
      }
    }

    await refreshTeamInfo();
    editingTeamHeroes.value = {};
    message.success("阵容已保存到游戏");
  } catch (error) {
    message.error(`保存阵容失败: ${error.message}`);
  } finally {
    loading.value = false;
  }
};

const removeHero = (hero) => {
  if (Object.keys(editingTeamHeroes.value).length === 0) {
    currentTeamHeroes.value.forEach((h) => {
      editingTeamHeroes.value[h.position] = {
        heroId: h.heroId,
        level: h.level || null,
        artifactId: h.artifactId || null,
        attachmentUid: h.attachmentUid || null,
      };
    });
  }

  delete editingTeamHeroes.value[hero.position];
  message.success(`${getHeroName(hero.heroId)} 已下阵`);
};

const onDragStart = (event, hero) => {
  draggedHeroId.value = hero.heroId;
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", JSON.stringify(hero));
};

const onDragEnd = () => {
  draggedHeroId.value = null;
  dragOverPosition.value = null;
};

const onDragOver = (event, hero) => {
  if (draggedHeroId.value !== hero.heroId) {
    dragOverPosition.value = hero.position;
  }
};

const onDragLeave = () => {
  dragOverPosition.value = null;
};

const onDrop = (event, targetHero) => {
  event.preventDefault();
  dragOverPosition.value = null;

  if (!draggedHeroId.value || draggedHeroId.value === targetHero.heroId) {
    return;
  }

  const draggedHero = editingHeroes.value.find(
    (h) => h.heroId === draggedHeroId.value,
  );
  if (!draggedHero)
    return;

  if (Object.keys(editingTeamHeroes.value).length === 0) {
    currentTeamHeroes.value.forEach((h) => {
      editingTeamHeroes.value[h.position] = {
        heroId: h.heroId,
        level: h.level || null,
        artifactId: h.artifactId || null,
        attachmentUid: h.attachmentUid || null,
      };
    });
  }

  const draggedPos = draggedHero.position;
  const targetPos = targetHero.position;

  const draggedHeroData = editingTeamHeroes.value[draggedPos];
  const targetHeroData = editingTeamHeroes.value[targetPos];

  editingTeamHeroes.value[draggedPos] = targetHeroData;
  editingTeamHeroes.value[targetPos] = draggedHeroData;

  message.success(
    `已将 ${getHeroName(draggedHero.heroId)} 与 ${getHeroName(targetHero.heroId)} 交换位置`,
  );

  draggedHeroId.value = null;
};

const loadSavedLineups = () => {
  try {
    const token = tokenStore.selectedToken;
    if (!token)
      return;
    const key = `${STORAGE_KEY}_${token.id}`;
    const data = localStorage.getItem(key);
    if (data) {
      savedLineups.value = JSON.parse(data);
    } else {
      savedLineups.value = [];
    }
  } catch (e) {
    console.error("加载保存的阵容失败:", e);
    savedLineups.value = [];
  }
};

const saveLineupsToStorage = () => {
  try {
    const token = tokenStore.selectedToken;
    if (!token)
      return;
    const key = `${STORAGE_KEY}_${token.id}`;
    localStorage.setItem(key, JSON.stringify(savedLineups.value));
  } catch (e) {
    console.error("保存阵容到缓存失败:", e);
    message.error("保存阵容失败");
  }
};

const refreshTeamInfo = async () => {
  const now = Date.now();
  if (now - lastRefreshTime < REFRESH_DEBOUNCE) {
    return;
  }
  lastRefreshTime = now;

  const token = tokenStore.selectedToken;
  if (!token) {
    message.warning("请先选择Token");
    return;
  }

  const tokenId = token.id;
  const status = tokenStore.getWebSocketStatus(tokenId);
  if (status !== "connected") {
    message.error("WebSocket未连接，无法获取数据");
    return;
  }

  loading.value = true;
  try {
    let presetTeamResult = await tokenStore.sendMessageWithPromise(
      tokenId,
      "presetteam_getinfo",
      {},
    );

    const teamsFromGame
      = presetTeamResult?.presetTeamInfo?.presetTeamInfo || {};
    const gameTeamIds = Object.keys(teamsFromGame)
      .filter((k) => /^\d+$/.test(k))
      .map(Number)
      .sort((a, b) => a - b);
    const availableTeamIds = gameTeamIds.length
      ? gameTeamIds
      : [1, 2, 3, 4, 5, 6];

    let targetTeamId = presetTeamResult?.presetTeamInfo?.useTeamId || 1;
    if (!availableTeamIds.includes(targetTeamId)) {
      targetTeamId = availableTeamIds[0];
    }

    const currentIndex = availableTeamIds.indexOf(targetTeamId);
    const otherTeamId
      = availableTeamIds[currentIndex === 0 ? 1 : currentIndex - 1]
        || availableTeamIds[0];

    if (otherTeamId !== targetTeamId && availableTeamIds.length > 1) {
      await tokenStore.sendMessageWithPromise(tokenId, "presetteam_saveteam", {
        teamId: otherTeamId,
      });

      await delay(COMMAND_DELAY);

      await tokenStore.sendMessageWithPromise(tokenId, "presetteam_saveteam", {
        teamId: targetTeamId,
      });

      await delay(COMMAND_DELAY);
    }

    presetTeamResult = await tokenStore.sendMessageWithPromise(
      tokenId,
      "presetteam_getinfo",
      {},
    );
    await delay(COMMAND_DELAY);

    const roleInfo = await tokenStore.sendMessageWithPromise(
      tokenId,
      "role_getroleinfo",
      {},
    );
    await delay(COMMAND_DELAY);
    const role = roleInfo?.role || roleInfo;
    roleHeroesData.value = role?.heroes || {};
    allHeroesData.value = role?.heroes || {};
    artifactBooks.value = role?.artifactBooks || {};
    pearlMap.value = role?.pearlMap || {};

    presetTeamData.value = presetTeamResult?.presetTeamInfo;

    if (presetTeamResult) {
      tokenStore.$patch((state) => {
        state.gameData = {
          ...(state.gameData ?? {}),
          presetTeam: presetTeamResult,
        };
      });
    }

    if (presetTeamData.value) {
      const updatedTeamsFromGame = presetTeamData.value.presetTeamInfo || {};
      currentTeamId.value = presetTeamData.value.useTeamId || 1;
      availableTeams.value = availableTeamIds;

      const currentTeam
        = updatedTeamsFromGame[currentTeamId.value]
          || updatedTeamsFromGame[String(currentTeamId.value)];
      currentTeamInfo.value = currentTeam?.teamInfo || {};
      editingTeamHeroes.value = {};
    }

    message.success("数据已刷新");
  } catch (error) {
    message.error(`获取数据失败: ${error.message}`);
  } finally {
    loading.value = false;
  }
};

const saveCurrentLineup = async () => {
  if (editingHeroes.value.length === 0) {
    message.warning("当前阵容为空，无法保存");
    return;
  }

  const token = tokenStore.selectedToken;
  if (!token) {
    message.warning("请先选择Token");
    return;
  }

  const tokenId = token.id;
  const status = tokenStore.getWebSocketStatus(tokenId);
  if (status !== "connected") {
    message.error("WebSocket未连接，无法保存阵容");
    return;
  }

  loading.value = true;

  try {
    const roleInfo = await tokenStore.sendMessageWithPromise(
      tokenId,
      "role_getroleinfo",
      {},
    );
    await delay(COMMAND_DELAY);

    const role = roleInfo?.role || roleInfo;
    const legionResearch = role?.legionResearch || {};
    const currentArtifactBooks = role?.artifactBooks || {};
    const currentHeroes = role?.heroes || {};
    const pearlMap = role?.pearlMap || {};
    const enchantMap = role?.enchantMap || {};
    const petData = role?.pet || {};
    const petUId = petData?.petUId || role?.petUId || null;

    const presetTeamResult = await tokenStore.sendMessageWithPromise(
      tokenId,
      "presetteam_getinfo",
      {},
    );
    await delay(COMMAND_DELAY);

    const presetInfo
      = presetTeamResult?.presetTeamInfo?.presetTeamInfo
        || presetTeamResult?.presetTeamInfo
        || {};
    const teamData
      = presetInfo[currentTeamId.value]
        || presetInfo[String(currentTeamId.value)];
    const weaponId = teamData?.weapon?.weaponId || null;
    const teamInfo = teamData?.teamInfo || {};

    const lineupName = `阵容${currentTeamId.value} - ${new Date().toLocaleTimeString()}`;

    const fishAssignments = {};
    for (const [fishId, book] of Object.entries(currentArtifactBooks)) {
      if (book.artifactId && book.artifactId !== -1) {
        fishAssignments[book.artifactId] = Number(fishId);
      }
    }

    const heroesData = editingHeroes.value.map((hero) => {
      const heroData = currentHeroes[String(hero.heroId)];
      const artifactId = heroData?.artifactId || hero.artifactId || null;
      const teamHeroInfo = teamInfo[hero.position];
      const fishId = artifactId ? fishAssignments[artifactId] : null;
      const pearlId = teamHeroInfo?.pearlId || null;
      const pearlData = pearlMap[pearlId];
      const slotMap = pearlData?.slotMap || null;
      return {
        position: hero.position,
        heroId: hero.heroId,
        level: heroData?.level ?? teamHeroInfo?.level ?? null,
        attachmentUid: hero.attachmentUid || null,
        fishId: fishId || null,
        pearlId,
        skillId: pearlData?.skillId || null,
        slotMap,
        power: heroData?.power || null,
        attack: heroData?.attack || null,
        hp: heroData?.hp || null,
        speed: heroData?.speed || null,
      };
    });

    savedLineups.value.unshift({
      id: generateLineupId(),
      name: lineupName,
      heroes: heroesData,
      teamId: currentTeamId.value,
      savedAt: Date.now(),
      applying: false,
      legionResearch,
      weaponId,
      petUId,
      petData,
      enchantMap,
    });

    saveLineupsToStorage();
    message.success(`阵容已保存: ${lineupName}`);
  } catch (error) {
    message.error(`保存阵容失败: ${error.message}`);
  } finally {
    loading.value = false;
  }
};

const LEVEL_ORDER_THRESHOLDS = [
  { level: 100, order: 1 },
  { level: 200, order: 2 },
  { level: 300, order: 3 },
  { level: 500, order: 4 },
  { level: 700, order: 5 },
  { level: 900, order: 6 },
  { level: 1100, order: 7 },
  { level: 1300, order: 8 },
  { level: 1500, order: 9 },
  { level: 1800, order: 10 },
  { level: 2100, order: 11 },
  { level: 2400, order: 12 },
  { level: 2800, order: 13 },
  { level: 3200, order: 14 },
  { level: 3600, order: 15 },
  { level: 4000, order: 16 },
  { level: 4500, order: 17 },
  { level: 5000, order: 18 },
  { level: 5500, order: 19 },
];

const UPGRADE_OPTIONS = [50, 10, 5, 1];

const getNextOrderLevel = (currentLevel) => {
  for (const threshold of LEVEL_ORDER_THRESHOLDS) {
    if (currentLevel < threshold.level) {
      return threshold.level;
    }
  }
  return null;
};

const getOrder = (level) => {
  let order = 0;
  for (const threshold of LEVEL_ORDER_THRESHOLDS) {
    if (level >= threshold.level) {
      order = threshold.order;
    } else {
      break;
    }
  }
  return order;
};

const applyHeroLevel = async (
  tokenId,
  heroId,
  targetLevel,
  currentLevel,
  currentOrder = 0,
  slot = -1,
) => {
  if (!targetLevel || targetLevel <= 0)
    return { success: true, message: "无目标等级" };

  let actualCurrentLevel = currentLevel;
  let actualCurrentOrder = currentOrder;

  if (actualCurrentLevel > targetLevel) {
    if (slot >= 0) {
      try {
        await tokenStore.sendMessageWithPromise(tokenId, "hero_gobackbattle", {
          slot,
        });
      } catch (err) {}
      await delay(COMMAND_DELAY);
    }

    try {
      const result = await tokenStore.sendMessageWithPromise(
        tokenId,
        "hero_rebirth",
        {
          heroId,
        },
      );
      if (result?.role?.heroes?.[heroId]?.level !== undefined) {
        actualCurrentLevel = result.role.heroes[heroId].level;
      } else {
        actualCurrentLevel = 1;
      }
      if (result?.role?.heroes?.[heroId]?.order !== undefined) {
        actualCurrentOrder = result.role.heroes[heroId].order;
      } else {
        actualCurrentOrder = 0;
      }
    } catch (err) {}
    await delay(COMMAND_DELAY);

    if (slot >= 0) {
      try {
        await tokenStore.sendMessageWithPromise(tokenId, "hero_gointobattle", {
          heroId,
          slot,
        });
      } catch (err) {}
      await delay(COMMAND_DELAY);
    }
  }

  const expectedOrder = getOrder(actualCurrentLevel);
  if (actualCurrentOrder < expectedOrder) {
    try {
      const result = await tokenStore.sendMessageWithPromise(
        tokenId,
        "hero_heroupgradeorder",
        {
          heroId,
        },
      );
      if (result?.role?.heroes?.[heroId]?.order !== undefined) {
        actualCurrentOrder = result.role.heroes[heroId].order;
      } else {
        actualCurrentOrder = expectedOrder;
      }
    } catch (err) {}
    await delay(COMMAND_DELAY);
  }

  if (actualCurrentLevel >= targetLevel) {
    return { success: true, message: "等级已达标" };
  }

  while (actualCurrentLevel < targetLevel) {
    const nextOrderLevel = getNextOrderLevel(actualCurrentLevel);
    const maxAllowed = nextOrderLevel
      ? nextOrderLevel - actualCurrentLevel
      : targetLevel - actualCurrentLevel;
    const remaining = targetLevel - actualCurrentLevel;
    const stepLimit = Math.min(maxAllowed, remaining);

    let upgradeNum = 1;
    for (const num of UPGRADE_OPTIONS) {
      if (num <= stepLimit) {
        upgradeNum = num;
        break;
      }
    }

    try {
      await tokenStore.sendMessageWithPromise(
        tokenId,
        "hero_heroupgradelevel",
        {
          heroId,
          upgradeNum,
        },
      );
      actualCurrentLevel += upgradeNum;
    } catch (err) {}
    await delay(COMMAND_DELAY);

    if (nextOrderLevel && actualCurrentLevel >= nextOrderLevel) {
      try {
        const result = await tokenStore.sendMessageWithPromise(
          tokenId,
          "hero_heroupgradeorder",
          {
            heroId,
          },
        );
        if (result?.role?.heroes?.[heroId]?.order !== undefined) {
          actualCurrentOrder = result.role.heroes[heroId].order;
        } else {
          actualCurrentOrder++;
        }
      } catch (err) {}
      await delay(COMMAND_DELAY);
    }
  }

  return { success: true, message: `等级已升至 ${actualCurrentLevel}` };
};

const addApplyLog = (lineup, msg, type = "info") => {
  if (!lineup.applyLogs) lineup.applyLogs = [];
  lineup.applyLogs.unshift({
    time: new Date().toLocaleTimeString(),
    message: msg,
    type,
  });
  if (lineup.applyLogs.length > 50) lineup.applyLogs.pop();
};

const applyLineup = async (lineup) => {
  const token = tokenStore.selectedToken;
  if (!token) {
    message.warning("请先选择Token");
    return;
  }

  const tokenId = token.id;
  const status = tokenStore.getWebSocketStatus(tokenId);
  if (status !== "connected") {
    message.error("WebSocket未连接，无法应用阵容");
    return;
  }

  if (lineup.teamId !== currentTeamId.value) {
    message.warning(
      `此阵容仅适用于阵容槽位 ${lineup.teamId}，当前槽位为 ${currentTeamId.value}`,
    );
    return;
  }

  lineup.applying = true;
  state.value.isRunning = true;
  lineup.applyLogs = [];
  addApplyLog(lineup, `开始应用阵容: ${lineup.name}`, "info");

  const getTeamHeroes = (teamInfo) => {
    if (!teamInfo)
      return [];
    return Object.entries(teamInfo)
      .map(([key, hero]) => ({
        position: hero?.battleTeamSlot ?? Number(key),
        heroId: hero?.heroId || hero?.id,
        artifactId: hero?.artifactId || null,
        attachmentUid: hero?.attachmentUid || null,
      }))
      .filter((h) => h.heroId)
      .sort((a, b) => a.position - b.position);
  };

  const fetchLatestData = async (teamId = null) => {
    const roleInfo = await tokenStore.sendMessageWithPromise(
      tokenId,
      "role_getroleinfo",
      {},
    );
    await delay(COMMAND_DELAY);
    const presetTeam = await tokenStore.sendMessageWithPromise(
      tokenId,
      "presetteam_getinfo",
      {},
    );
    await delay(COMMAND_DELAY);
    const heroes = roleInfo?.role?.heroes || roleInfo?.heroes || {};
    const pearlMapData = roleInfo?.role?.pearlMap || roleInfo?.pearlMap || {};
    const artifactBooksData
      = roleInfo?.role?.artifactBooks || roleInfo?.artifactBooks || {};
    roleHeroesData.value = heroes;
    const targetTeamId = teamId || currentTeamId.value;
    const team
      = presetTeam?.presetTeamInfo?.presetTeamInfo?.[targetTeamId]
        || presetTeam?.presetTeamInfo?.presetTeamInfo?.[String(targetTeamId)];
    return {
      heroes,
      teamInfo: team?.teamInfo || {},
      pearlMap: pearlMapData,
      artifactBooks: artifactBooksData,
    };
  };

  const isIgnorableError = (err) => {
    const msg = err.message || "";
    return msg.includes("200020");
  };

  try {
    const targetHeroes = [...lineup.heroes];
    addApplyLog(lineup, `目标武将: ${targetHeroes.map(h => getHeroName(h.heroId)).join(", ") || "无"}`, "info");

    let { heroes, teamInfo } = await fetchLatestData();
    addApplyLog(lineup, "已获取当前阵容数据", "info");
    let currentHeroes = getTeamHeroes(teamInfo);

    const attachmentToHero = {};
    for (const [id, hero] of Object.entries(heroes)) {
      if (hero.attachmentUid && hero.attachmentUid !== -1) {
        attachmentToHero[hero.attachmentUid] = Number(id);
      }
    }

    const currentHeroIds = new Set(currentHeroes.map((h) => h.heroId));
    const targetHeroIds = new Set(targetHeroes.map((h) => h.heroId));

    for (const targetHero of targetHeroes) {
      if (!targetHero.attachmentUid || targetHero.attachmentUid === -1)
        continue;

      const currentHolderId = attachmentToHero[targetHero.attachmentUid];

      if (currentHolderId && currentHolderId !== targetHero.heroId) {
        addApplyLog(lineup, `处理附件武将: ${getHeroName(targetHero.heroId)} 的 attachmentUid=${targetHero.attachmentUid} 当前持有者为 ${getHeroName(currentHolderId)}`, "info");
        const holderInTeam = currentHeroIds.has(currentHolderId);
        const targetInTeam = currentHeroIds.has(targetHero.heroId);

        if (!holderInTeam && !targetInTeam) {
          const emptySlot = currentHeroes.length < 5 ? currentHeroes.length : 0;
          addApplyLog(lineup, `上阵持有者 ${getHeroName(currentHolderId)} 到槽位 ${emptySlot}`, "info");
          try {
            await tokenStore.sendMessageWithPromise(
              tokenId,
              "hero_gointobattle",
              {
                heroId: currentHolderId,
                slot: emptySlot,
              },
            );
          } catch (err) {
            continue;
          }
          await delay(COMMAND_DELAY);

          try {
            await tokenStore.sendMessageWithPromise(
              tokenId,
              "hero_gointobattle",
              {
                heroId: targetHero.heroId,
                slot: emptySlot + 1,
              },
            );
          } catch (err) {}
          await delay(COMMAND_DELAY);
        }

        try {
          addApplyLog(lineup, `执行无损换将: ${getHeroName(currentHolderId)} <-> ${getHeroName(targetHero.heroId)}`, "info");
          await tokenStore.sendMessageWithPromise(tokenId, "hero_exchange", {
            heroId: currentHolderId,
            targetHeroId: targetHero.heroId,
          });
        } catch (err) {}
        await delay(COMMAND_DELAY);
      }
    }

    addApplyLog(lineup, "附件处理完成，刷新阵容数据", "info");
    await delay(COMMAND_DELAY);
    const data1 = await fetchLatestData();
    await delay(COMMAND_DELAY);
    heroes = data1.heroes;
    for (const [id, hero] of Object.entries(heroes)) {
      if (hero.attachmentUid && hero.attachmentUid !== -1) {
        attachmentToHero[hero.attachmentUid] = Number(id);
      }
    }
    currentHeroes = getTeamHeroes(data1.teamInfo);
    currentHeroIds.clear();
    currentHeroes.forEach((h) => currentHeroIds.add(h.heroId));

    // 优先使用 hero_exchange 在同位置直接替换，保留等级/装备
    const exchangePairs = [];
    for (const targetHero of targetHeroes) {
      const currentHeroAtPos = currentHeroes.find(
        (h) => h.position === targetHero.position,
      );
      if (
        currentHeroAtPos
        && !targetHeroIds.has(currentHeroAtPos.heroId)
        && !currentHeroIds.has(targetHero.heroId)
      ) {
        exchangePairs.push({ currentHero: currentHeroAtPos, targetHero });
      }
    }

    // 记录无损换将中已成功换下的武将，后续移除步骤需跳过
    const exchangedOutHeroIds = new Set();
    // 记录无损换将中已成功换上的武将，后续上阵步骤需跳过
    const exchangedInHeroIds = new Set();

    if (exchangePairs.length > 0) {
      addApplyLog(lineup, `开始位置配对无损换将，共 ${exchangePairs.length} 对`, "info");
      for (const { currentHero, targetHero } of exchangePairs) {
        try {
          addApplyLog(lineup, `无损换将: ${getHeroName(currentHero.heroId)}(槽位 ${currentHero.position}) <-> ${getHeroName(targetHero.heroId)}(槽位 ${targetHero.position})`, "info");
          await tokenStore.sendMessageWithPromise(tokenId, "hero_exchange", {
            heroId: currentHero.heroId,
            targetHeroId: targetHero.heroId,
          });
          addApplyLog(lineup, `无损换将成功: ${getHeroName(targetHero.heroId)} 进入槽位 ${targetHero.position}`, "success");
          exchangedOutHeroIds.add(currentHero.heroId);
          exchangedInHeroIds.add(targetHero.heroId);
        } catch (err) {
          addApplyLog(lineup, `无损换将失败 ${getHeroName(currentHero.heroId)} <-> ${getHeroName(targetHero.heroId)}: ${err?.message || err}`, "error");
        }
        await delay(COMMAND_DELAY);
      }

      addApplyLog(lineup, "无损换将完成，刷新阵容数据", "info");
      await delay(COMMAND_DELAY);
      const dataExchange = await fetchLatestData();
      await delay(COMMAND_DELAY);
      currentHeroes = getTeamHeroes(dataExchange.teamInfo);
      currentHeroIds.clear();
      currentHeroes.forEach((h) => currentHeroIds.add(h.heroId));
    }

    for (const hero of [...currentHeroes]) {
      if (exchangedOutHeroIds.has(hero.heroId)) {
        // 已通过无损换将换下，无需再次移除
        continue;
      }
      if (!targetHeroIds.has(hero.heroId)) {
        addApplyLog(lineup, `移除不在目标阵容中的武将: ${getHeroName(hero.heroId)} (槽位 ${hero.position})`, "info");
        try {
          await tokenStore.sendMessageWithPromise(
            tokenId,
            "hero_gobackbattle",
            {
              slot: hero.position,
            },
          );
          addApplyLog(lineup, `已移除武将 ${getHeroName(hero.heroId)}`, "success");
        } catch (err) {
          addApplyLog(lineup, `移除武将失败 ${getHeroName(hero.heroId)}: ${err?.message || err}`, "error");
        }
        await delay(COMMAND_DELAY);
      }
    }

    await delay(COMMAND_DELAY);
    const data2 = await fetchLatestData();
    await delay(COMMAND_DELAY);
    currentHeroes = getTeamHeroes(data2.teamInfo);

    for (const targetHero of targetHeroes) {
      // 已通过无损换将换上，无需再次上阵
      if (exchangedInHeroIds.has(targetHero.heroId)) {
        continue;
      }
      const currentHero = currentHeroes.find(
        (h) => h.heroId === targetHero.heroId,
      );
      if (!currentHero) {
        addApplyLog(lineup, `上阵武将: ${getHeroName(targetHero.heroId)} -> 槽位 ${targetHero.position}`, "info");
        try {
          await tokenStore.sendMessageWithPromise(
            tokenId,
            "hero_gointobattle",
            {
              heroId: targetHero.heroId,
              slot: targetHero.position,
            },
          );
          addApplyLog(lineup, `已上阵武将 ${getHeroName(targetHero.heroId)}`, "success");
        } catch (err) {
          addApplyLog(lineup, `上阵武将失败 ${getHeroName(targetHero.heroId)}: ${err?.message || err}`, "error");
        }
        await delay(COMMAND_DELAY);
      } else if (currentHero.position !== targetHero.position) {
        addApplyLog(lineup, `调整武将位置: ${getHeroName(targetHero.heroId)} ${currentHero.position} -> ${targetHero.position}`, "info");
        try {
          await tokenStore.sendMessageWithPromise(
            tokenId,
            "hero_gobackbattle",
            {
              slot: currentHero.position,
            },
          );
          await delay(COMMAND_DELAY);
          try {
            await tokenStore.sendMessageWithPromise(
              tokenId,
              "hero_gointobattle",
              {
                heroId: targetHero.heroId,
                slot: targetHero.position,
              },
            );
            addApplyLog(lineup, `位置调整成功: ${getHeroName(targetHero.heroId)} -> 槽位 ${targetHero.position}`, "success");
          } catch (err) {
            addApplyLog(lineup, `位置调整上阵失败 ${getHeroName(targetHero.heroId)}: ${err?.message || err}`, "error");
          }
          await delay(COMMAND_DELAY);
        } catch (err) {
          addApplyLog(lineup, `位置调整下阵失败 ${getHeroName(targetHero.heroId)}: ${err?.message || err}`, "error");
        }
        await delay(COMMAND_DELAY);
      }
    }

    const hasLevelData = lineup.heroes.some((h) => h.level && h.level > 0);
    if (hasLevelData) {
      addApplyLog(lineup, "开始应用武将等级", "info");
      const levelData = await fetchLatestData();
      const currentHeroesData = levelData.heroes;

      let levelApplied = 0;
      for (const targetHero of targetHeroes) {
        if (!targetHero.level || targetHero.level <= 0)
          continue;

        const heroData = currentHeroesData[String(targetHero.heroId)];
        const currentLevel = Number(heroData?.level) || 1;
        const currentOrder = Number(heroData?.order) || 0;
        const targetLevel = Number(targetHero.level);

        if (currentLevel !== targetLevel) {
          addApplyLog(lineup, `武将等级不匹配: ${getHeroName(targetHero.heroId)} 当前 ${currentLevel} -> 目标 ${targetLevel}`, "info");
          const result = await applyHeroLevel(
            tokenId,
            targetHero.heroId,
            targetLevel,
            currentLevel,
            currentOrder,
            targetHero.position,
          );

          if (result.success) {
            levelApplied++;
          } else {
            addApplyLog(lineup, `武将等级应用失败 ${getHeroName(targetHero.heroId)}: ${result.message || "未知错误"}`, "error");
          }
        } else {
          addApplyLog(lineup, `武将等级已匹配: ${getHeroName(targetHero.heroId)} = ${targetLevel}`, "info");
        }
      }

      if (levelApplied > 0) {
        addApplyLog(lineup, `已应用 ${levelApplied} 个武将等级配置`, "success");
        message.success(`已应用 ${levelApplied} 个武将等级配置`);
      } else {
        addApplyLog(lineup, "武将等级无需调整", "info");
      }
    }

    const hasFishData = lineup.heroes.some((h) => h.pearlId || h.fishId);
    if (hasFishData) {
      addApplyLog(lineup, "开始应用鱼灵配置", "info");
      const fishData = await fetchLatestData();
      const currentHeroes = fishData.heroes;
      const pearlMap = fishData.pearlMap || {};
      const artifactBooks = fishData.artifactBooks || {};

      const artifactToHero = {};
      const artifactToPearl = {};
      for (const [heroId, hero] of Object.entries(currentHeroes)) {
        if (hero.artifactId && hero.artifactId !== -1) {
          artifactToHero[hero.artifactId] = Number(heroId);
        }
      }
      for (const [pid, pearlData] of Object.entries(pearlMap)) {
        if (pearlData?.artifactId && pearlData.artifactId !== -1) {
          artifactToPearl[pearlData.artifactId] = Number(pid);
        }
      }

      const fishToArtifact = {};
      for (const [fishId, book] of Object.entries(artifactBooks)) {
        if (book.artifactId && book.artifactId !== -1) {
          fishToArtifact[Number(fishId)] = book.artifactId;
        }
      }

      let fishAttempted = 0;
      let fishApplied = 0;
      let fishFailed = 0;
      for (const targetHero of targetHeroes) {
        if (!targetHero.fishId && !targetHero.pearlId)
          continue;

        let artifactId = null;
        let pearlId = Number(targetHero.pearlId) || 0;

        if (targetHero.fishId) {
          artifactId = fishToArtifact[targetHero.fishId];
        }

        if (!artifactId && targetHero.pearlId) {
          const pearlData = pearlMap[targetHero.pearlId];
          if (pearlData?.artifactId && pearlData.artifactId !== -1) {
            artifactId = pearlData.artifactId;
          }
        }

        if (!artifactId) {
          addApplyLog(lineup, `无法找到鱼灵映射: fishId=${targetHero.fishId}, pearlId=${targetHero.pearlId}，跳过`, "warning");
          continue;
        }

        // 如果保存的 pearlId 与 artifact 不匹配，使用当前镶嵌在 artifact 上的珍珠
        const pearlDataForSaved = pearlMap[targetHero.pearlId];
        if (!pearlDataForSaved || pearlDataForSaved.artifactId !== artifactId) {
          const mappedPearlId = artifactToPearl[artifactId];
          if (mappedPearlId) {
            pearlId = mappedPearlId;
          }
        }

        const currentHolderId = artifactToHero[artifactId];

        if (currentHolderId === targetHero.heroId) {
          addApplyLog(lineup, `鱼灵已在 ${getHeroName(targetHero.heroId)} 身上，无需装备`, "info");
          continue;
        }

        fishAttempted++;

        if (currentHolderId) {
          addApplyLog(lineup, `卸除持有者 ${getHeroName(currentHolderId)} 的鱼灵 artifactId=${artifactId}`, "info");
          try {
            await tokenStore.sendMessageWithPromise(
              tokenId,
              "artifact_unload",
              {
                heroId: currentHolderId,
              },
            );
            addApplyLog(lineup, `已从 ${getHeroName(currentHolderId)} 卸除鱼灵`, "success");
          } catch (err) {
            addApplyLog(lineup, `卸除 ${getHeroName(currentHolderId)} 鱼灵失败: ${err?.message || err}`, "error");
            fishFailed++;
            continue;
          }
          await delay(COMMAND_DELAY);
        }

        // 如果目标武将身上已有其他鱼灵，先卸除
        const targetCurrentArtifactId = currentHeroes[String(targetHero.heroId)]?.artifactId;
        if (targetCurrentArtifactId && targetCurrentArtifactId !== -1 && targetCurrentArtifactId !== artifactId) {
          addApplyLog(lineup, `目标武将 ${getHeroName(targetHero.heroId)} 已有鱼灵 artifactId=${targetCurrentArtifactId}，先卸除`, "info");
          try {
            await tokenStore.sendMessageWithPromise(tokenId, "artifact_unload", {
              heroId: targetHero.heroId,
            });
            addApplyLog(lineup, `已卸除 ${getHeroName(targetHero.heroId)} 的原有鱼灵`, "success");
          } catch (err) {
            addApplyLog(lineup, `卸除 ${getHeroName(targetHero.heroId)} 原有鱼灵失败: ${err?.message || err}`, "error");
          }
          await delay(COMMAND_DELAY);
        }

        try {
          addApplyLog(lineup, `装备鱼灵: ${getHeroName(targetHero.heroId)} <- artifactId=${artifactId}, pearlId=${pearlId}`, "info");
          await tokenStore.sendMessageWithPromise(tokenId, "artifact_load", {
            heroId: targetHero.heroId,
            itemId: artifactId,
            pearlId,
          });
          fishApplied++;
          addApplyLog(lineup, `鱼灵应用成功: ${getHeroName(targetHero.heroId)}`, "success");
        } catch (err) {
          fishFailed++;
          addApplyLog(lineup, `装备鱼灵失败 ${getHeroName(targetHero.heroId)}: ${err?.message || err}`, "error");
        }
        await delay(COMMAND_DELAY);
      }

      if (fishApplied > 0 && fishFailed === 0) {
        addApplyLog(lineup, `已应用 ${fishApplied} 个鱼灵配置`, "success");
        message.success(`已应用 ${fishApplied} 个鱼灵配置`);
      } else if (fishApplied > 0 && fishFailed > 0) {
        addApplyLog(lineup, `鱼灵配置部分成功: 成功 ${fishApplied} 个，失败 ${fishFailed} 个`, "warning");
        message.warning(`鱼灵配置部分成功: 成功 ${fishApplied} 个，失败 ${fishFailed} 个`);
      } else if (fishFailed > 0) {
        addApplyLog(lineup, `鱼灵配置应用失败 ${fishFailed} 个`, "error");
        message.error(`鱼灵配置应用失败 ${fishFailed} 个`);
      } else if (fishAttempted > 0) {
        addApplyLog(lineup, "鱼灵配置无需调整", "info");
      } else {
        addApplyLog(lineup, "没有需要处理的鱼灵配置", "info");
      }

      let skillApplied = 0;
      addApplyLog(lineup, "开始切换鱼珠技能", "info");
      const skillData = await fetchLatestData();
      const latestPearlMap = skillData.pearlMap || {};

      const processedPearlIds = new Set();
      const pearlIdsToHandle = targetHeroes
        .filter((h) => h.pearlId)
        .map((h) => h.pearlId);

      for (const pearlId of pearlIdsToHandle) {
        if (processedPearlIds.has(pearlId))
          continue;

        const targetHero = targetHeroes.find((h) => h.pearlId === pearlId);
        const currentPearlData = latestPearlMap[pearlId];
        const currentSkillId = currentPearlData?.skillId || null;
        const targetSkillId = targetHero?.skillId || null;

        if (!targetSkillId) {
          if (currentSkillId) {
            try {
              addApplyLog(lineup, `卸除鱼珠技能: pearlId=${pearlId}`, "info");
              await tokenStore.sendMessageWithPromise(
                tokenId,
                "pearl_unloadskill",
                {
                  pearlId,
                },
              );
              skillApplied++;
              processedPearlIds.add(pearlId);
              addApplyLog(lineup, `已卸除鱼珠技能 pearlId=${pearlId}`, "success");
            } catch (err) {
              addApplyLog(lineup, `卸除鱼珠技能失败 pearlId=${pearlId}: ${err?.message || err}`, "error");
            }
            await delay(COMMAND_DELAY);
          }
          continue;
        }

        if (currentSkillId === targetSkillId) {
          addApplyLog(lineup, `鱼珠技能已匹配 pearlId=${pearlId}, skillId=${targetSkillId}`, "info");
          continue;
        }

        const holderPearlId = Object.keys(latestPearlMap).find((pid) => {
          if (Number(pid) === pearlId)
            return false;
          const data = latestPearlMap[pid];
          return data?.skillId === targetSkillId;
        });

        if (holderPearlId && !processedPearlIds.has(Number(holderPearlId))) {
          try {
            addApplyLog(lineup, `交换鱼珠技能: ${pearlId} <-> ${holderPearlId}`, "info");
            await tokenStore.sendMessageWithPromise(
              tokenId,
              "pearl_exchangeskill",
              {
                pearlId1: pearlId,
                pearlId2: Number(holderPearlId),
              },
            );
            skillApplied += 2;
            processedPearlIds.add(pearlId);
            processedPearlIds.add(Number(holderPearlId));
            addApplyLog(lineup, `已交换鱼珠技能: ${pearlId} <-> ${holderPearlId}`, "success");
          } catch (err) {
            addApplyLog(lineup, `交换鱼珠技能失败 ${pearlId}: ${err?.message || err}`, "error");
          }
          await delay(COMMAND_DELAY);
        } else {
          try {
            addApplyLog(lineup, `替换鱼珠技能: pearlId=${pearlId}, skillId=${targetSkillId}`, "info");
            await tokenStore.sendMessageWithPromise(
              tokenId,
              "pearl_replaceskill",
              {
                pearlId,
                skillId: targetSkillId,
              },
            );
            skillApplied++;
            processedPearlIds.add(pearlId);
            addApplyLog(lineup, `已替换鱼珠技能 pearlId=${pearlId}`, "success");
          } catch (err) {
            addApplyLog(lineup, `替换鱼珠技能失败 pearlId=${pearlId}: ${err?.message || err}`, "error");
          }
          await delay(COMMAND_DELAY);
        }
      }

      if (skillApplied > 0) {
        addApplyLog(lineup, `已切换 ${skillApplied} 个鱼珠技能`, "success");
        message.success(`已切换 ${skillApplied} 个鱼珠技能`);
      } else {
        addApplyLog(lineup, "鱼珠技能无需调整", "info");
      }
    }

    if (
      lineup.legionResearch
      && Object.keys(lineup.legionResearch).length > 0
    ) {
      addApplyLog(lineup, "开始同步俱乐部科技", "info");
      const syncResult = await syncLegionResearch(
        tokenId,
        lineup.legionResearch,
      );
      if (syncResult.success) {
        addApplyLog(lineup, syncResult.message, "success");
        if (syncResult.message !== "科技配置已匹配，无需调整") {
          message.success(syncResult.message);
        }
      } else {
        addApplyLog(lineup, `科技同步失败: ${syncResult.message || "未知错误"}`, "error");
      }
    }

    if (lineup.weaponId !== undefined && lineup.weaponId !== null) {
      const currentPresetTeam = await tokenStore.sendMessageWithPromise(
        tokenId,
        "presetteam_getinfo",
        {},
      );
      const currentPresetInfo
        = currentPresetTeam?.presetTeamInfo?.presetTeamInfo
          || currentPresetTeam?.presetTeamInfo
          || {};
      const currentTeamData
        = currentPresetInfo[currentTeamId.value]
          || currentPresetInfo[String(currentTeamId.value)];
      const currentWeaponId = currentTeamData?.weapon?.weaponId || null;

      if (currentWeaponId !== lineup.weaponId) {
        addApplyLog(lineup, `切换玩具: ${weapon[currentWeaponId] || currentWeaponId || "无"} -> ${weapon[lineup.weaponId] || lineup.weaponId}`, "info");
        try {
          await tokenStore.sendMessageWithPromise(
            tokenId,
            "lordweapon_changedefaultweapon",
            {
              weaponId: lineup.weaponId,
            },
          );
          message.success(
            `玩具已切换为: ${weapon[lineup.weaponId] || lineup.weaponId}`,
          );
          addApplyLog(lineup, `玩具已切换为: ${weapon[lineup.weaponId] || lineup.weaponId}`, "success");
        } catch (err) {
          addApplyLog(lineup, `玩具切换失败: ${err?.message || err}`, "error");
        }
        await delay(COMMAND_DELAY);
      } else {
        addApplyLog(lineup, "玩具无需调整", "info");
      }
    }

    if (lineup.petUId) {
      // 从保存的宠物数据中查找对应的 slot
      let petSlot = null;
      const savedPetData = lineup.petData || {};
      for (const [slot, info] of Object.entries(savedPetData)) {
        if (info?.uId === lineup.petUId) {
          petSlot = Number(slot);
          break;
        }
      }
      if (petSlot == null) {
        petSlot = 1; // 默认宠物槽位
      }
      addApplyLog(lineup, `切换宠物 -> slot=${petSlot}, uId=${lineup.petUId}`, "info");

      try {
        await tokenStore.sendMessageWithPromise(tokenId, "pet_load", {
          slotUId: {
            slot: petSlot,
            uId: lineup.petUId,
          },
        });
        message.success("宠物已切换");
        addApplyLog(lineup, "宠物已切换", "success");
      } catch (err) {
        addApplyLog(lineup, `宠物切换失败: ${err?.message || err}`, "error");
      }
      await delay(COMMAND_DELAY);
    } else {
      addApplyLog(lineup, "宠物无需调整", "info");
    }

    lastRefreshTime = 0;
    await refreshTeamInfo();
    addApplyLog(lineup, `阵容 "${lineup.name}" 应用完成`, "success");
    message.success(`阵容 "${lineup.name}" 已应用`);
  } catch (error) {
    console.error("应用阵容失败:", error);
    addApplyLog(lineup, `应用阵容失败: ${error.message}`, "error");
    message.error(`应用阵容失败: ${error.message}`);
  } finally {
    lineup.applying = false;
    state.value.isRunning = false;
  }
};

const showTechModal = (lineup) => {
  selectedTechData.value = lineup.legionResearch || null;
  techModalVisible.value = true;
};

const renameLineup = (index) => {
  const currentName = savedLineups.value[index].name;
  let newName = currentName;
  dialog.create({
    title: "重命名阵容",
    content: () =>
      h(NInput, {
        defaultValue: currentName,
        onInput: (val) => {
          newName = val;
        },
        placeholder: "请输入阵容名称",
      }),
    positiveText: "确定",
    negativeText: "取消",
    onPositiveClick: () => {
      if (newName && newName.trim()) {
        savedLineups.value[index].name = newName.trim();
        saveLineupsToStorage();
        message.success("阵容名称已更新");
      }
    },
  });
};

const deleteLineup = (index) => {
  dialog.warning({
    title: "删除阵容",
    content: `确定要删除阵容 "${savedLineups.value[index].name}" 吗？`,
    positiveText: "删除",
    negativeText: "取消",
    onPositiveClick: () => {
      savedLineups.value.splice(index, 1);
      saveLineupsToStorage();
      message.success("阵容已删除");
    },
  });
};

const exportLineups = async () => {
  const token = tokenStore.selectedToken;
  if (!token) {
    message.warning("请先选择Token");
    return;
  }

  const tokenId = token.id;
  const status = tokenStore.getWebSocketStatus(tokenId);
  if (status !== "connected") {
    message.error("WebSocket未连接，无法导出");
    return;
  }

  try {
    const roleInfo = await tokenStore.sendMessageWithPromise(
      tokenId,
      "role_getroleinfo",
      {},
    );
    const role = roleInfo?.role || roleInfo;
    const roleId = role?.roleId || role?.id;

    if (!roleId) {
      message.error("无法获取角色ID");
      return;
    }

    const exportData = {
      roleId,
      exportTime: Date.now(),
      lineups: savedLineups.value,
    };

    const blob = new Blob([JSON.stringify(exportData, null, 2)], {
      type: "application/json",
    });
    // 使用通用下载函数：APK 环境走 Capacitor Filesystem + Share 分享，Web/EXE 走普通下载
    const filename = `阵容配置_${roleId}_${new Date().toLocaleDateString().replace(/\//g, "-")}.json`;
    const ok = await downloadFile(blob, filename);
    if (ok === false) {
      message.error("导出失败");
      return;
    }

    message.success(
      window.Capacitor !== undefined
        ? `已导出 ${savedLineups.value.length} 个阵容，请查看分享对话框保存`
        : `已导出 ${savedLineups.value.length} 个阵容`,
    );
  } catch (error) {
    message.error(`导出失败: ${error.message}`);
  }
};

const importLineups = async ({ file }) => {
  const token = tokenStore.selectedToken;
  if (!token) {
    message.warning("请先选择Token");
    return;
  }

  const tokenId = token.id;
  const status = tokenStore.getWebSocketStatus(tokenId);
  if (status !== "connected") {
    message.error("WebSocket未连接，无法导入");
    return;
  }

  try {
    const roleInfo = await tokenStore.sendMessageWithPromise(
      tokenId,
      "role_getroleinfo",
      {},
    );
    const role = roleInfo?.role || roleInfo;
    const currentRoleId = role?.roleId || role?.id;

    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const importData = JSON.parse(e.target.result);

        if (!importData.roleId || !importData.lineups) {
          message.error("无效的阵容文件格式");
          return;
        }

        const processImport = (lineupsToImport) => {
          const existingIds = new Set(savedLineups.value.map((l) => l.id));
          const newLineups = [];
          const duplicateLineups = [];

          for (const lineup of lineupsToImport) {
            if (lineup.id && existingIds.has(lineup.id)) {
              duplicateLineups.push(lineup);
            } else {
              newLineups.push({
                ...lineup,
                id: lineup.id || generateLineupId(),
                savedAt: Date.now(),
                applying: false,
              });
            }
          }

          if (duplicateLineups.length > 0) {
            dialog.warning({
              title: "发现重复阵容",
              content: `发现 ${duplicateLineups.length} 个已存在的阵容，是否覆盖？`,
              positiveText: "覆盖",
              negativeText: "跳过重复",
              onPositiveClick: () => {
                for (const dupLineup of duplicateLineups) {
                  const index = savedLineups.value.findIndex(
                    (l) => l.id === dupLineup.id,
                  );
                  if (index !== -1) {
                    savedLineups.value[index] = {
                      ...dupLineup,
                      savedAt: Date.now(),
                      applying: false,
                    };
                  }
                }
                savedLineups.value = [...savedLineups.value, ...newLineups];
                saveLineupsToStorage();
                message.success(
                  `已导入 ${newLineups.length + duplicateLineups.length} 个阵容`,
                );
              },
              onNegativeClick: () => {
                savedLineups.value = [...savedLineups.value, ...newLineups];
                saveLineupsToStorage();
                message.success(
                  `已导入 ${newLineups.length} 个阵容，跳过 ${duplicateLineups.length} 个重复`,
                );
              },
            });
          } else {
            savedLineups.value = [...savedLineups.value, ...newLineups];
            saveLineupsToStorage();
            message.success(`已导入 ${newLineups.length} 个阵容`);
          }
        };

        if (importData.roleId !== currentRoleId) {
          dialog.warning({
            title: "角色不匹配",
            content: `该阵容文件来自其他角色，是否继续导入？`,
            positiveText: "导入",
            negativeText: "取消",
            onPositiveClick: () => {
              processImport(importData.lineups);
            },
          });
        } else {
          processImport(importData.lineups);
        }
      } catch (parseError) {
        message.error("解析文件失败，请检查文件格式");
      }
    };
    reader.readAsText(file.file);
  } catch (error) {
    message.error(`导入失败: ${error.message}`);
  }
};

const switchTeam = async (teamId) => {
  if (teamId === currentTeamId.value)
    return;

  const token = tokenStore.selectedToken;
  if (!token) {
    message.warning("请先选择Token");
    return;
  }

  const tokenId = token.id;
  const status = tokenStore.getWebSocketStatus(tokenId);
  if (status !== "connected") {
    message.error("WebSocket未连接，无法切换阵容");
    return;
  }

  switchingTeamId.value = teamId;
  state.value.isRunning = true;

  try {
    await tokenStore.sendMessageWithPromise(tokenId, "presetteam_saveteam", {
      teamId,
    });

    await delay(500);

    currentTeamId.value = teamId;
    message.success(`已切换到阵容 ${teamId}`);

    await refreshTeamInfo();
  } catch (error) {
    message.error(`切换阵容失败: ${error.message}`);
  } finally {
    switchingTeamId.value = null;
    state.value.isRunning = false;
  }
};

watch(
  () => tokenStore.selectedToken,
  (newToken, oldToken) => {
    if (newToken && newToken.id !== oldToken?.id) {
      loadSavedLineups();
      currentTeamInfo.value = null;
      presetTeamData.value = null;
      allHeroesData.value = {};
      currentTeamId.value = 1;

      const status = tokenStore.getWebSocketStatus(newToken.id);
      if (status === "connected") {
        refreshTeamInfo();
      }
    }
  },
);

watch(
  () =>
    tokenStore.selectedToken
      ? tokenStore.getWebSocketStatus(tokenStore.selectedToken.id)
      : null,
  (newStatus, oldStatus) => {
    if (
      newStatus === "connected"
      && oldStatus !== "connected"
      && tokenStore.selectedToken
    ) {
      setTimeout(() => {
        refreshTeamInfo();
      }, 500);
    }
  },
);

onMounted(() => {
  loadSavedLineups();

  const token = tokenStore.selectedToken;
  if (token) {
    const status = tokenStore.getWebSocketStatus(token.id);
    if (status === "connected") {
      refreshTeamInfo();
    }
  }
});
</script>

<style scoped lang="scss">
.lineup-saver {
  min-height: 300px;
  overflow: visible !important;
}

.lineup-container {
  display: flex;
  flex-direction: row;
  gap: var(--spacing-md);
  max-width: 100%;
  overflow: visible;
  align-items: flex-start;
}

.lineup-left-col {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  flex: 1 1 55%;
  min-width: 0;
  overflow: visible;
}

.lineup-right-col {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  flex: 1 1 45%;
  min-width: 0;
  position: sticky;
  top: 0;
}

@media (max-width: 768px) {
  .lineup-container {
    flex-direction: column;
  }
  .lineup-right-col {
    position: static;
  }
  .lineup-heroes-grid {
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
  }
  .saved-hero-avatar,
  .saved-hero-avatar-ph {
    width: 36px;
    height: 36px;
  }
  .saved-hero-name {
    font-size: 11px;
    max-width: 52px;
  }
  .saved-hero-level {
    font-size: 8px;
  }
  .saved-fish-name {
    font-size: 10px;
  }
  .s-stat {
    font-size: 9px;
    padding: 1px 3px;
  }
  .lineup-title-bar {
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
  }
  .lineup-quick-actions {
    width: 100%;
    justify-content: flex-end;
  }
}

@media (max-width: 480px) {
  .lineup-heroes-grid {
    grid-template-columns: repeat(2, 1fr);
  }
  .saved-hero-card {
    padding: 6px;
  }
  .saved-hero-avatar,
  .saved-hero-avatar-ph {
    width: 32px;
    height: 32px;
  }
  .saved-hero-name {
    font-size: 10px;
    max-width: 48px;
  }
  .saved-hero-fish {
    padding: 2px 4px;
    gap: 3px;
  }
  .saved-fish-name {
    font-size: 9px;
  }
  .saved-fish-skill {
    font-size: 8px;
    padding: 1px 3px;
  }
  .s-stat {
    font-size: 8px;
  }
}

.speed-control-section {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-xs) 0;
  flex-wrap: wrap;
}

.speed-label {
  font-size: var(--font-size-xs);
  color: var(--text-secondary);
  white-space: nowrap;
}

.speed-presets {
  display: flex;
  gap: 4px;
}

.speed-preset-btn {
  padding: 2px 8px;
  border: 1px solid var(--border-color, #555);
  border-radius: var(--border-radius-small, 4px);
  background: transparent;
  color: var(--text-secondary);
  font-size: var(--font-size-xs);
  cursor: pointer;
  transition: all 0.15s;

  &.active {
    background: rgba(22, 119, 255, 0.1);
    font-weight: bold;
  }

  &:hover {
    opacity: 0.8;
  }
}

.speed-slider {
  flex: 1;
  min-width: 80px;
  max-width: 160px;
  height: 4px;
  accent-color: #1677ff;
  cursor: pointer;
}

.speed-value {
  font-size: var(--font-size-xs);
  color: var(--text-tertiary);
  white-space: nowrap;
  min-width: 72px;
}

.saved-lineups-section {
  background: var(--bg-tertiary);
  border-radius: var(--border-radius-medium);
  padding: var(--spacing-md);
  overflow: hidden;

  h4 {
    margin: 0 0 var(--spacing-sm) 0;
    font-size: var(--font-size-sm);
    color: var(--text-secondary);
  }
}

.lineup-pet-tag {
  display: inline-block;
  padding: 1px 6px;
  border-radius: 3px;
  font-size: var(--font-size-xs);
  background: rgba(102, 204, 0, 0.15);
  color: #66cc00;
  margin-left: 4px;
}

.lineup-title-tags {
  display: flex;
  gap: 4px;
  align-items: center;
  flex-wrap: wrap;
  margin-top: 2px;
}

.lineup-title-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.lossless-btn {
  /* info type already styled by naive-ui */
}

.toolbar {
  display: flex;
  gap: var(--spacing-sm);
  align-items: center;
  flex-wrap: wrap;
}

.current-team-section {
  background: var(--bg-tertiary);
  border-radius: var(--border-radius-medium);
  padding: var(--spacing-md);

  h4 {
    margin: 0 0 var(--spacing-sm) 0;
    font-size: var(--font-size-sm);
    color: var(--text-secondary);
    display: flex;
    align-items: center;
    gap: var(--spacing-sm);
  }

  .drag-tip {
    font-size: var(--font-size-xs);
    color: var(--text-tertiary);
    font-weight: normal;
  }
}

.heroes-grid {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
}

.hero-item {
  display: flex;
  align-items: center;
  gap: 10px;
  background: var(--bg-primary);
  border-radius: var(--border-radius-small);
  padding: 10px 12px;
  width: 100%;
  transition: all 0.2s;
  cursor: grab;
  border: 2px solid transparent;
  overflow: visible;
  box-sizing: border-box;
  flex-wrap: wrap;

  &:hover {
    background: var(--primary-color-light);
    transform: translateY(-2px);
    box-shadow: 0 4px 8px rgba(0, 0, 0, 0.1);
  }

  &.dragging {
    opacity: 0.5;
    cursor: grabbing;
  }

  &.drag-over {
    border-color: var(--primary-color);
    background: var(--primary-color-light);
  }
}

.hero-actions {
  display: inline-flex;
  flex-direction: row;
  gap: 6px;
  margin-left: auto;
  flex-shrink: 0;
  justify-content: center;
}

.hero-position {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--primary-color);
  color: white;
  font-size: 10px;
  font-weight: bold;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.hero-avatar {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  overflow: hidden;
  background: var(--bg-tertiary);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
}

.hero-placeholder {
  font-size: 8px;
  color: var(--text-secondary);
}

.hero-left {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  cursor: pointer;
}

.hero-avatar-info {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  width: 100%;
}

.hero-name-small-inline {
  font-size: 10px;
  color: var(--text-primary);
  max-width: 60px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
  background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  background-clip: text;
}

.hero-level-small-inline {
  font-size: 9px;
  color: white;
  font-weight: 600;
  white-space: nowrap;
  background: linear-gradient(135deg, #f093fb 0%, #f5576c 100%);
  padding: 1px 5px;
  border-radius: 6px;
  box-shadow: 0 1px 3px rgba(240, 147, 251, 0.3);
}

.hero-info {
  display: flex;
  flex-direction: column;
  gap: 4px;
  cursor: pointer;
  flex: 1;
  min-width: 0;
  overflow: hidden;
}

.hero-header {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-bottom: 4px;
}

.hero-name {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  color: var(--text-primary);
}

.hero-level {
  font-size: var(--font-size-xs);
  color: var(--text-accent);
  font-weight: 500;
}

.hero-fish {
  font-size: 11px;
  color: var(--primary-color);
  background: linear-gradient(
    135deg,
    rgba(114, 46, 209, 0.15) 0%,
    rgba(114, 46, 209, 0.08) 100%
  );
  border: 1px solid rgba(114, 46, 209, 0.2);
  padding: 3px 6px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  align-self: flex-start;
  margin-bottom: 2px;
  font-weight: 500;
  max-width: 100%;
}

.hero-stats {
  font-size: 11px;
  color: var(--text-secondary);
  display: flex;
  flex-direction: column;
  gap: 4px;

  .stat-row {
    display: flex;
    gap: 6px;
    align-items: center;
    flex-wrap: wrap;
  }

  span {
    padding: 2px 6px;
    border-radius: 4px;
    font-weight: 500;
    white-space: nowrap;
    text-align: center;
  }

  .stat-power {
    background: linear-gradient(135deg, #ff6b6b 0%, #ee5a5a 100%);
    color: white;
    font-size: 11px;
  }

  .stat-attack {
    background: linear-gradient(135deg, #ffa940 0%, #fa8c16 100%);
    color: white;
    font-size: 11px;
  }

  .stat-hp {
    background: linear-gradient(135deg, #52c41a 0%, #389e0d 100%);
    color: white;
    font-size: 11px;
  }

  .stat-speed {
    background: linear-gradient(135deg, #1890ff 0%, #096dd9 100%);
    color: white;
    font-size: 11px;
  }
}

.hero-fish-skill-inline {
  background: linear-gradient(135deg, #52c41a 0%, #389e0d 100%);
  color: white;
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 500;
}

.hero-fish-slots-inline {
  display: inline-flex;
  gap: 3px;
  margin-left: 4px;
  padding-left: 6px;
  border-left: 1px solid rgba(114, 46, 209, 0.2);
}

.slot-dot-small {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  display: inline-block;
  box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.3);
}

.hero-artifact {
  font-size: var(--font-size-xs);
}

.exchange-btn {
  flex-shrink: 0;
}

.remove-btn {
  flex-shrink: 0;
}

.saved-lineups-section {
  h4 {
    margin: 0 0 var(--spacing-sm) 0;
    font-size: var(--font-size-sm);
    color: var(--text-secondary);
  }
}

.empty-tip {
  color: var(--text-tertiary);
  font-size: var(--font-size-sm);
  text-align: center;
  padding: var(--spacing-lg);
  background: var(--bg-tertiary);
  border-radius: var(--border-radius-medium);
}

.saved-lineups-list {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
}

.saved-lineup-item {
  background: var(--bg-tertiary);
  border-radius: var(--border-radius-medium);
  padding: var(--spacing-sm);
}

.lineup-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: var(--spacing-xs);
}

.lineup-name {
  font-weight: var(--font-weight-medium);
  color: var(--text-primary);
}

.lineup-time {
  font-size: var(--font-size-xs);
  color: var(--text-tertiary);
}

.lineup-heroes {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-xs);
  margin-bottom: var(--spacing-sm);
}

/* ===== 保存阵容英雄卡片 ===== */
.lineup-heroes-grid {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 8px;
}

.saved-hero-card {
  display: flex;
  flex-direction: column;
  background: var(--bg-secondary);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  padding: 8px;
  transition: transform 0.15s, box-shadow 0.15s;
}

.saved-hero-card:hover {
  transform: translateY(-1px);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
}

.saved-hero-top {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
}

.saved-hero-avatar {
  width: 44px;
  height: 44px;
  border-radius: 6px;
  object-fit: cover;
  border: 2px solid var(--border-color);
  flex-shrink: 0;
}

.saved-hero-avatar-ph {
  width: 44px;
  height: 44px;
  border-radius: 6px;
  background: var(--bg-tertiary);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
  font-weight: 600;
  color: var(--text-secondary);
  border: 2px solid var(--border-color);
  flex-shrink: 0;
}

.saved-hero-name-row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 100%;
}

.saved-hero-name {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
  max-width: 64px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.saved-hero-level {
  font-size: 9px;
  font-weight: 600;
  color: #fff;
  background: linear-gradient(135deg, #f093fb 0%, #f5576c 100%);
  padding: 1px 5px;
  border-radius: 8px;
  flex-shrink: 0;
}

.saved-hero-fish {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  padding: 3px 6px;
  background: rgba(114, 46, 209, 0.08);
  border: 1px solid rgba(114, 46, 209, 0.15);
  border-radius: 5px;
  margin-bottom: 6px;
  min-height: 24px;
}

.saved-fish-name {
  font-size: 11px;
  color: #7c3aed;
  font-weight: 500;
}

.saved-fish-skill {
  font-size: 10px;
  color: #fff;
  background: linear-gradient(135deg, #52c41a 0%, #389e0d 100%);
  padding: 1px 5px;
  border-radius: 3px;
  font-weight: 500;
}

.saved-fish-slots {
  display: flex;
  gap: 3px;
  margin-left: auto;
}

.saved-slot-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.3);
}

.saved-hero-stats {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 3px;
}

.s-stat {
  font-size: 10px;
  font-weight: 500;
  padding: 2px 4px;
  border-radius: 3px;
  text-align: center;
  color: #fff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.s-stat-power {
  background: linear-gradient(135deg, #ff6b6b 0%, #ee5a5a 100%);
}

.s-stat-speed {
  background: linear-gradient(135deg, #1890ff 0%, #096dd9 100%);
}

.s-stat-atk {
  background: linear-gradient(135deg, #ffa940 0%, #fa8c16 100%);
}

.s-stat-hp {
  background: linear-gradient(135deg, #52c41a 0%, #389e0d 100%);
}

.lineup-actions {
  display: flex;
  gap: var(--spacing-xs);
}

.quick-switch-section {
  h4 {
    margin: 0 0 var(--spacing-sm) 0;
    font-size: var(--font-size-sm);
    color: var(--text-secondary);
  }
}

.team-selector {
  display: flex;
  gap: var(--spacing-xs);
  flex-wrap: wrap;
}

.refine-modal-content {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: var(--spacing-md);
}

.equip-refine-section {
  background: var(--bg-tertiary);
  border-radius: var(--border-radius-medium);
  padding: var(--spacing-sm);
}

.equip-header {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  margin-bottom: var(--spacing-sm);
  padding-bottom: var(--spacing-xs);
  border-bottom: 1px solid var(--border-light);
}

.equip-name {
  font-weight: var(--font-weight-medium);
  color: var(--text-primary);
}

.equip-level {
  font-size: var(--font-size-xs);
  color: var(--text-secondary);
}

.equip-bonus {
  font-size: var(--font-size-xs);
  color: var(--primary-color);
  margin-left: auto;
}

.slots-container {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
}

.slot-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-xs) var(--spacing-sm);
  background: var(--bg-primary);
  border-radius: var(--border-radius-small);
  border-left: 3px solid var(--border-light);

  &.locked {
    border-left-color: var(--primary-color);
    background: var(--primary-color-light);
  }

  &.color-1 {
    border-left-color: #ffffff;
    background: rgba(255, 255, 255, 0.1);
  }

  &.color-2 {
    border-left-color: #4caf50;
    background: rgba(76, 175, 80, 0.1);
  }

  &.color-3 {
    border-left-color: #2196f3;
    background: rgba(33, 150, 243, 0.1);
  }

  &.color-4 {
    border-left-color: #9c27b0;
    background: rgba(156, 39, 176, 0.1);
  }

  &.color-5 {
    border-left-color: #ff9800;
    background: rgba(255, 152, 0, 0.1);
  }

  &.color-6 {
    border-left-color: #f44336;
    background: rgba(244, 67, 54, 0.1);
  }
}

.slot-label {
  font-size: var(--font-size-xs);
  color: var(--text-secondary);
  min-width: 30px;
}

.slot-attr {
  flex: 1;
  display: flex;
  justify-content: space-between;
  font-size: var(--font-size-sm);
}

.attr-name {
  color: var(--text-primary);
}

.attr-value {
  color: var(--primary-color);
  font-weight: var(--font-weight-medium);
}

.slot-empty {
  flex: 1;
  color: var(--text-tertiary);
  font-size: var(--font-size-xs);
}

.no-equipment {
  text-align: center;
  color: var(--text-secondary);
  padding: var(--spacing-lg);
}

.exchange-modal-content {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
}

.current-hero-info {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  padding: var(--spacing-sm);
  background: var(--bg-tertiary);
  border-radius: var(--border-radius-medium);
}

.hero-filter-section {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  margin-bottom: var(--spacing-sm);

  .filter-label {
    font-size: var(--font-size-sm);
    color: var(--text-secondary);
    flex-shrink: 0;
  }

  .filter-tags {
    display: flex;
    flex-wrap: wrap;
    gap: var(--spacing-xs);
  }
}

.hero-select-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(100px, 1fr));
  gap: var(--spacing-sm);
  max-height: 400px;
  overflow-y: auto;
  padding: var(--spacing-xs);
}

.hero-select-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-xs);
  padding: var(--spacing-sm);
  background: var(--bg-tertiary);
  border-radius: var(--border-radius-medium);
  cursor: pointer;
  transition: all 0.2s;
  border: 2px solid transparent;

  &:hover {
    background: var(--bg-secondary);
    transform: translateY(-2px);
  }

  &.selected {
    border-color: var(--primary-color);
    background: var(--primary-color-light);
  }

  &.quality-red {
    border-color: rgba(245, 34, 45, 0.3);

    &:hover {
      border-color: rgba(245, 34, 45, 0.6);
      background: rgba(245, 34, 45, 0.1);
    }

    &.selected {
      border-color: #f5222d;
      background: rgba(245, 34, 45, 0.15);
    }
  }

  &.quality-orange {
    border-color: rgba(250, 173, 20, 0.3);

    &:hover {
      border-color: rgba(250, 173, 20, 0.6);
      background: rgba(250, 173, 20, 0.1);
    }

    &.selected {
      border-color: #faad14;
      background: rgba(250, 173, 20, 0.15);
    }
  }

  &.quality-purple {
    border-color: rgba(114, 46, 209, 0.3);

    &:hover {
      border-color: rgba(114, 46, 209, 0.6);
      background: rgba(114, 46, 209, 0.1);
    }

    &.selected {
      border-color: #722ed1;
      background: rgba(114, 46, 209, 0.15);
    }
  }
}

.hero-select-avatar {
  width: 48px;
  height: 48px;
  border-radius: 50%;
  overflow: hidden;
  background: var(--bg-primary);
  display: flex;
  align-items: center;
  justify-content: center;

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
}

.hero-select-name {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  color: var(--text-primary);
  text-align: center;
}

.hero-select-tags {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
  justify-content: center;
}

.hero-artifact-id {
  font-size: var(--font-size-xs);
  color: var(--text-tertiary);
  margin-top: 2px;
}

.saved-lineups-modal-content {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
}

.team-tabs {
  display: flex;
  gap: var(--spacing-xs);
  border-bottom: 1px solid var(--border-color);
  padding-bottom: var(--spacing-sm);
  justify-content: space-between;
  align-items: center;
}

.team-tabs-left {
  display: flex;
  gap: var(--spacing-xs);
}

.team-tabs-right {
  display: flex;
  gap: var(--spacing-xs);
}

.team-tab {
  padding: var(--spacing-xs) var(--spacing-sm);
  border-radius: var(--border-radius-medium);
  cursor: pointer;
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
  transition: all 0.2s;

  &:hover {
    background: var(--bg-tertiary);
    color: var(--text-primary);
  }

  &.active {
    background: var(--primary-color);
    color: white;
  }
}

.tab-count {
  font-size: var(--font-size-xs);
  opacity: 0.8;
}

.lineups-list {
  max-height: 50vh;
  overflow-y: auto;
}

.lineup-card {
  background: var(--bg-tertiary);
  border-radius: var(--border-radius-medium);
  margin-bottom: var(--spacing-sm);
  overflow: hidden;
}

.lineup-title-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: var(--spacing-sm);
  cursor: pointer;
  transition: background 0.2s;

  &:hover {
    background: var(--bg-secondary);
  }
}

.lineup-title-left {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
}

.expand-icon {
  font-size: var(--font-size-xs);
  color: var(--text-tertiary);
  width: 12px;
}

.lineup-name {
  font-weight: var(--font-weight-medium);
  color: var(--text-primary);
}

.lineup-time {
  font-size: var(--font-size-xs);
  color: var(--text-tertiary);
}

.lineup-weapon-tag {
  font-size: var(--font-size-xs);
  color: var(--primary-color);
  background: rgba(var(--primary-color-rgb, 0, 122, 255), 0.1);
  padding: 1px 6px;
  border-radius: var(--border-radius-small);
  margin-left: var(--spacing-xs);
}

.lineup-quick-actions {
  display: flex;
  gap: var(--spacing-xs);
}

.lineup-detail {
  padding: var(--spacing-sm);
  padding-top: 0;
  border-top: 1px solid var(--border-color);
}

.lineup-heroes-detail {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-xs);
  margin-bottom: var(--spacing-sm);
}

.lineup-hero-item {
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
  background: var(--bg-secondary);
  padding: 2px 8px;
  border-radius: var(--border-radius-small);
}

.hero-pos {
  color: var(--text-tertiary);
}

.hero-name {
  color: var(--text-primary);
}

.hero-artifact {
  color: var(--primary-color);
  font-size: var(--font-size-xs);
}

.hero-fish-tag {
  color: var(--success-color);
  font-size: var(--font-size-xs);
  background: rgba(var(--success-color-rgb, 0, 128, 0), 0.1);
  padding: 1px 4px;
  border-radius: var(--border-radius-small);
  margin-left: 4px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.hero-fish-skill {
  color: var(--primary-color);
  font-weight: normal;
}

.hero-fish-slots {
  display: inline-flex;
  gap: 2px;
  margin-left: 4px;
}

.slot-dot {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  display: inline-block;
  box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.3);
}

.tech-modal-content {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
}

.tech-type-section {
  border: 1px solid var(--border-color);
  border-radius: var(--border-radius);
  overflow: hidden;
}

.tech-type-header {
  background: var(--bg-secondary);
  padding: var(--spacing-xs) var(--spacing-sm);
  font-weight: bold;
  color: var(--primary-color);
}

.tech-items {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 1px;
  background: var(--border-color);
}

.tech-item {
  display: flex;
  justify-content: space-between;
  padding: var(--spacing-xs) var(--spacing-sm);
  background: var(--bg-primary);
  font-size: var(--font-size-sm);
}

.tech-name {
  color: var(--text-secondary);
}

.tech-level {
  color: var(--text-primary);
  font-weight: 500;
}

.no-tech-data {
  text-align: center;
  color: var(--text-tertiary);
  padding: var(--spacing-lg);
}

.lineup-actions {
  display: flex;
  gap: var(--spacing-xs);
}

.no-lineup-tip {
  color: var(--text-tertiary);
  font-size: var(--font-size-sm);
  text-align: center;
  padding: var(--spacing-lg);
}

.lineup-apply-logs {
  margin-top: var(--spacing-sm);
  padding: var(--spacing-sm);
  background: var(--bg-secondary);
  border: 1px solid var(--border-color);
  border-radius: var(--border-radius);
}

.logs-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: var(--spacing-xs);
}

.logs-title {
  font-size: var(--font-size-sm);
  font-weight: 600;
  color: var(--text-primary);
}

.logs-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: none;
  overflow-y: visible;
}

.logs-scrolling {
  max-height: 160px;
  overflow-y: auto;
}

.logs-empty {
  font-size: var(--font-size-xs);
  color: var(--text-tertiary);
  text-align: center;
  padding: var(--spacing-xs) 0;
}

.log-item {
  display: flex;
  align-items: flex-start;
  gap: var(--spacing-xs);
  font-size: var(--font-size-xs);
  padding: 3px 6px;
  border-radius: var(--border-radius-small);
  background: var(--bg-primary);
  word-break: break-all;
}

.log-time {
  flex-shrink: 0;
  color: var(--text-tertiary);
  font-family: monospace;
  min-width: 60px;
}

.log-message {
  flex: 1;
  color: var(--text-primary);
  line-height: 1.4;
}

.log-type-success .log-message {
  color: var(--success-color);
}

.log-type-error .log-message {
  color: var(--error-color);
}

.log-type-warning .log-message {
  color: var(--warning-color);
}
</style>
