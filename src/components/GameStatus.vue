<template>
  <div
    class="game-status-container"
    :class="{
      'full-grid': activeSection === 'fightPvp',
      'full-page-mode':
        activeSection === 'saltFieldGroup'
        || activeSection === 'peachGroup'
        || activeSection === 'campGroup'
        || activeSection === 'rankGroup',
      'club-mode': activeSection === 'club',
      'lineup-mode': activeSection === 'lineup',
    }"
  >
    <!-- 身份牌常驻（嵌入式，Tabs 上方） -->
    <IdentityCard embedded></IdentityCard>

    <!-- 下方选卡分区切换（Tabs）：日常｜俱乐部｜活动 -->
    <n-tabs
      animated
      class="section-tabs"
      size="small"
      type="line"
      v-model:value="activeSection"
    >
      <n-tab-pane name="daily" tab="日常"></n-tab-pane>
      <n-tab-pane name="club" tab="俱乐部"></n-tab-pane>
      <n-tab-pane name="lineup" tab="阵容"></n-tab-pane>
      <n-tab-pane name="activity" tab="活动"></n-tab-pane>
      <n-tab-pane v-if="ENABLE_TOOLS_TAB" name="tools" tab="工具"></n-tab-pane>
      <n-tab-pane name="saltFieldGroup" tab="盐场"></n-tab-pane>
      <n-tab-pane name="peachGroup" tab="蟠桃园"></n-tab-pane>
      <n-tab-pane name="campGroup" tab="营地战报"></n-tab-pane>
      <n-tab-pane name="rankGroup" tab="排行榜"></n-tab-pane>
      <n-tab-pane name="fightPvp" tab="切磋"></n-tab-pane>
    </n-tabs>

    <!-- 阵容（仅日常） -->
    <TeamFormation v-show="activeSection === 'daily'"></TeamFormation>

    <!-- 每日任务状态（仅日常） -->
    <DailyTaskStatus v-show="activeSection === 'daily'"></DailyTaskStatus>

    <!-- 咸将塔状态 -->
    <TowerStatus v-show="activeSection === 'daily' && isShowTowerStatus"></TowerStatus>

    <!-- 怪异塔状态 -->
    <WeirdTowerStatus v-show="activeSection === 'daily'"></WeirdTowerStatus>

    <!-- 盐罐机器人状态（提取组件） -->
    <BottleHelperCard v-show="activeSection === 'daily'"></BottleHelperCard>

    <!-- 挂机状态（提取组件） -->
    <HangUpStatusCard v-show="activeSection === 'daily'"></HangUpStatusCard>

    <!-- 无限阵容助手（迁移到"阵容"标签） -->
    <Unlimitedlineup v-show="activeSection === 'lineup'" />

    <!-- 宝箱助手（提取组件） -->
    <BoxHelperCard v-show="activeSection === 'tools'"></BoxHelperCard>

    <!-- 钓鱼助手（提取组件） -->
    <FishHelperCard v-show="activeSection === 'tools'"></FishHelperCard>

    <!-- 招募助手（提取组件） -->
    <RecruitHelperCard v-show="activeSection === 'tools'"></RecruitHelperCard>

    <!-- 升星助手（提取组件） -->
    <StarUpgradeCard v-if="activeSection === 'tools'"></StarUpgradeCard>

    <!-- 竞技场助手（提取组件） -->
    <FightHelperCard v-if="activeSection === 'tools'"></FightHelperCard>

    <!-- 梦境助手（提取组件） -->
    <DreamHelperCard v-if="activeSection === 'tools'"></DreamHelperCard>

    <!-- 武将升级助手（提取组件） -->
    <HeroUpgradeCard v-if="activeSection === 'tools'"></HeroUpgradeCard>

    <!-- 洗练助手（提取组件） -->
    <RefineHelperCard v-if="activeSection === 'tools'"></RefineHelperCard>

    <!-- 咸王宝库（提取组件） -->
    <BossTower v-if="activeSection === 'tools'"></BossTower>
    <!-- 俱乐部排位（暂时隐藏） -->
    <div
      v-if="ENABLE_LEGION_MATCH && activeSection === 'club'"
      class="status-card legion-match"
    >
      <div class="card-header">
        <img
          alt="俱乐部图标"
          class="status-icon"
          src="/icons/1733492491706152.png"
        >
        <div class="status-info">
          <h3>俱乐部排位</h3>
          <p>赛事状态</p>
        </div>
        <div class="status-badge" :class="{ active: legionMatch.isRegistered }">
          <div class="status-dot"></div>
          <span>{{ legionMatch.isRegistered ? "已报名" : "未报名" }}</span>
        </div>
      </div>
      <div class="card-content">
        <p class="description">
          每逢周三周四周五有比赛<br>
          立即报名参与精彩对决！
        </p>
        <button
          class="action-button"
          :disabled="legionMatch.isRegistered"
          @click="registerLegionMatch"
        >
          {{ legionMatch.isRegistered ? "已报名" : "立即报名" }}
        </button>
      </div>
    </div>

    <!-- 俱乐部赛车（合并自俱乐部赛车 + 疯狂赛车） -->

    <!-- 俱乐部签到（已迁移到俱乐部信息-概览，故隐藏原卡片） -->
    <div
      v-if="ENABLE_LEGION_SIGNIN_CARD && activeSection === 'club'"
      class="status-card legion-signin"
    >
      <div class="card-header">
        <img
          alt="签到图标"
          class="status-icon"
          src="/icons/1733492491706148.png"
        >
        <div class="status-info">
          <h3>俱乐部签到</h3>
          <p>每日签到状态</p>
        </div>
        <div class="status-badge" :class="{ active: legionSignin.isSignedIn }">
          <div class="status-dot"></div>
          <span>{{ legionSignin.isSignedIn ? "已签到" : "待签到" }}</span>
        </div>
      </div>
      <div class="card-content">
        <p v-if="legionSignin.clubName" class="club-name">
          当前俱乐部<br>
          <strong>{{ legionSignin.clubName }}</strong>
        </p>
        <p v-else class="description">尚未加入任何俱乐部</p>
        <div class="action-row">
          <button
            class="action-button"
            :disabled="legionSignin.isSignedIn"
            @click="signInLegion"
          >
            {{ legionSignin.isSignedIn ? "已签到" : "立即签到" }}
          </button>
        </div>
      </div>
    </div>

    <!-- 俱乐部信息与疯狂赛车（同级卡片，仅俱乐部分区） -->
    <ClubInfo v-if="activeSection === 'club'"></ClubInfo>
    <ClubCarKing v-if="activeSection === 'club'"></ClubCarKing>

    <!-- 消耗活动（占2列宽度） -->
    <ConsumeActivityCard v-show="activeSection === 'activity'" :active-section="activeSection" class="wide-card"></ConsumeActivityCard>

    <!-- 月度任务进度（提取组件） -->
    <MonthlyTasksCard v-show="activeSection === 'activity'"></MonthlyTasksCard>

    <!-- 咸鱼大冲关（提取组件） -->
    <StudyChallengeCard v-show="activeSection === 'activity'"></StudyChallengeCard>

    <!-- 换皮闯关 -->
    <SkinChallengeCard v-show="activeSection === 'activity'"></SkinChallengeCard>

    <!-- 十殿挑战组合（星级挑战 + 阎罗挑战，上下排列） -->
    <div v-show="activeSection === 'activity'" class="ten-kings-group">
      <!-- 十殿星级挑战 -->
      <MyCard class="star-challenge-entry" statusClass="energy">
        <template #icon>
          <img src="/icons/ta.png" alt="星级挑战" />
        </template>
        <template #title>
          <h3>十殿星级挑战</h3>
          <p>一键挑战、罗盘抽奖、领取星章</p>
        </template>
        <template #badge>
          <span>活动</span>
        </template>
        <template #default>
          <p class="description" style="color: #ff0033;">十殿阎罗星级挑战，请先在游戏内设置关卡预设阵容。支持一键挑战、转盘抽奖和星级奖励领取。部分功能建设中</p>
        </template>
        <template #action>
          <button class="action-button" @click="showStarChallengeModal = true">
            打开星级挑战
          </button>
        </template>
      </MyCard>

      <!-- 十殿阎罗挑战 -->
      <MyCard class="nightmare-challenge-entry" statusClass="energy">
        <template #icon>
          <img src="/icons/ta.png" alt="十殿挑战" />
        </template>
        <template #title>
          <h3>十殿阎罗挑战</h3>
          <p>作为队长组队，完成十殿阎罗1-8关挑战。十殿混沌罗盘抽奖。</p>
        </template>
        <template #badge>
          <span>活动</span>
        </template>
        <template #default>
          <p class="description" style="color: #ff0033;">十殿阎罗挑战，作为队长开组，选择最多4个队友，完成1-8关挑战。也可以提前预设组队阵容，完成一键挑战。更多功能建设中</p>
        </template>
        <template #action>
          <button class="action-button" @click="handleOpenNightmareChallenge" :disabled="isOpeningNightmare">
            {{ isOpeningNightmare ? '检查中...' : '打开十殿挑战' }}
          </button>
        </template>
      </MyCard>
    </div>

    <!-- 盐场分组（包含盐场、周战绩、月战绩） -->
    <div v-if="activeSection === 'saltFieldGroup'" class="salt-field-group">
      <div class="sub-nav">
        <n-tabs
          animated
          size="small"
          type="segment"
          v-model:value="saltFieldSubTab"
        >
          <n-tab-pane name="warrank" tab="盐场"></n-tab-pane>
          <n-tab-pane name="weekBattle" tab="本周盐场战绩"></n-tab-pane>
          <n-tab-pane name="monthBattle" tab="本月盐场战绩"></n-tab-pane>
          <n-tab-pane name="legionWarMap" tab="盐场地图"></n-tab-pane>
          <n-tab-pane name="legionWarStatistics" tab="盐场战况"></n-tab-pane>
        </n-tabs>
      </div>

      <div
        v-if="saltFieldSubTab === 'weekBattle'"
        class="warrank-full-container"
      >
        <ClubBattleRecords></ClubBattleRecords>
      </div>

      <div v-if="saltFieldSubTab === 'warrank'" class="warrank-full-container">
        <ClubWarrank></ClubWarrank>
      </div>

      <div
        v-if="saltFieldSubTab === 'monthBattle'"
        class="warrank-full-container"
      >
        <ClubMonthBattleRecords></ClubMonthBattleRecords>
      </div>

      <div
        v-if="saltFieldSubTab === 'legionWarMap'"
        class="warrank-full-container"
      >
        <LegionWarMap></LegionWarMap>
      </div>
      <div
        v-if="saltFieldSubTab === 'legionWarStatistics'"
        class="warrank-full-container"
      >
        <LegionWarStatistics></LegionWarStatistics>
      </div>
    </div>

    <!-- 蟠桃园分组 -->
    <div v-if="activeSection === 'peachGroup'" class="peach-group">
      <div class="sub-nav">
        <n-tabs
          animated
          size="small"
          type="segment"
          v-model:value="peachSubTab"
        >
          <n-tab-pane name="peach" tab="蟠桃园信息"></n-tab-pane>
          <n-tab-pane name="peachBattle" tab="蟠桃园战绩"></n-tab-pane>
        </n-tabs>
      </div>

      <div v-if="peachSubTab === 'peachBattle'" class="warrank-full-container">
        <PeachBattleRecords></PeachBattleRecords>
      </div>

      <div v-if="peachSubTab === 'peach'" class="warrank-full-container">
        <PeachInfo></PeachInfo>
      </div>
    </div>

    <!-- 营地战报分组 -->
    <div v-if="activeSection === 'campGroup'" class="camp-group">
      <div class="sub-nav">
        <n-tabs
          animated
          size="small"
          type="segment"
          v-model:value="campSubTab"
        >
          <n-tab-pane name="camp" tab="营地战报"></n-tab-pane>
          <n-tab-pane name="beacon" tab="烽火进攻统计"></n-tab-pane>
        </n-tabs>
      </div>

      <div v-if="campSubTab === 'camp'" class="warrank-full-container">
        <CampBattleReport></CampBattleReport>
      </div>

      <div v-if="campSubTab === 'beacon'" class="warrank-full-container">
        <BeaconAttackReport></BeaconAttackReport>
      </div>
    </div>

    <!-- 排行榜分组 -->
    <div v-if="activeSection === 'rankGroup'" class="rank-group">
      <div class="sub-nav">
        <n-tabs animated size="small" type="segment" v-model:value="rankSubTab">
          <n-tab-pane name="serverrank" tab="区服榜"></n-tab-pane>
          <n-tab-pane name="toprank" tab="巅峰榜"></n-tab-pane>
          <n-tab-pane name="topclubrank" tab="俱乐部榜"></n-tab-pane>
          <n-tab-pane name="goldclubrank" tab="黄金积分榜"></n-tab-pane>
          <n-tab-pane name="greatRouteRank" tab="伟大航路积分榜"></n-tab-pane>
        </n-tabs>
      </div>

      <div v-if="rankSubTab === 'serverrank'" class="warrank-full-container">
        <ServerRankList></ServerRankList>
      </div>

      <div v-if="rankSubTab === 'toprank'" class="warrank-full-container">
        <TopRankList></TopRankList>
      </div>

      <div v-if="rankSubTab === 'topclubrank'" class="warrank-full-container">
        <TopClubList></TopClubList>
      </div>

      <div v-if="rankSubTab === 'goldclubrank'" class="warrank-full-container">
        <GoldClubList></GoldClubList>
      </div>

      <div
        v-if="rankSubTab === 'greatRouteRank'"
        class="warrank-full-container"
      >
        <GreatRouteRankList></GreatRouteRankList>
      </div>
    </div>
    <!-- 切磋（提取组件） -->
    <FightPvp v-if="activeSection === 'fightPvp'"></FightPvp>

    <!-- 星级挑战 Modal -->
    <n-modal
      v-model:show="showStarChallengeModal"
      preset="card"
      title="十殿星级挑战"
      style="width: 90%; max-width: 720px"
      :bordered="true"
      :segmented="{ content: true, footer: true }"
      :closable="true"
      :mask-closable="true"
    >
      <StarChallengeCard />
    </n-modal>

    <!-- 十殿挑战 Modal -->
    <n-modal
      v-model:show="showNightmareChallengeModal"
      preset="card"
      title="十殿阎罗挑战"
      style="width: 90%; max-width: 760px"
      :bordered="true"
      :segmented="{ content: true, footer: true }"
      :closable="true"
      :mask-closable="true"
    >
      <NightmareChallengeCard />
    </n-modal>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRouter, useRoute } from "vue-router";
import { useTokenStore } from "@/stores/tokenStore";
import { useMessage } from "naive-ui";

import BottleHelperCard from "./cards/BottleHelperCard.vue";
import BoxHelperCard from "./cards/BoxHelperCard.vue";
import FishHelperCard from "./cards/FishHelperCard.vue";
import RecruitHelperCard from "./cards/RecruitHelperCard.vue";
import StarUpgradeCard from "./cards/StarUpgradeCard.vue";
import HangUpStatusCard from "./cards/HangUpStatusCard.vue";
import MonthlyTasksCard from "./cards/MonthlyTasksCard.vue";
import StudyChallengeCard from "./cards/StudyChallengeCard.vue";
import SkinChallengeCard from "./cards/SkinChallengeCard.vue";
import StarChallengeCard from "./cards/StarChallengeCard.vue";
import NightmareChallengeCard from "./cards/NightmareChallengeCard.vue";
import ClubWarrank from "./Club/ClubWarrank.vue";
import ClubMonthBattleRecords from "./Club/ClubMonthBattleRecords.vue";
import ClubBattleRecords from "./Club/ClubBattleRecords.vue";
import PeachBattleRecords from "./Club/PeachBattleRecords.vue";
import TopRankList from "./cards/TopRankListPageCard.vue";
import TopClubList from "./cards/TopClubListPageCard.vue";
import GreatRouteRankList from "./Club/GreatRouteRankListPageCard.vue";
import GoldClubList from "./cards/GoldRankListPageCard.vue";
import FightPvp from "./cards/FightPvp.vue";
import FightHelperCard from "./cards/FightHelperCard.vue";
import DreamHelperCard from "./cards/DreamHelperCard.vue";
import HeroUpgradeCard from "./cards/HeroUpgradeCard.vue";
import ConsumeActivityCard from "./cards/ConsumeActivityCard.vue";
import RefineHelperCard from "./cards/RefineHelperCard.vue";
import TowerStatus from "./Tower/TowerStatus.vue";
import WeirdTowerStatus from "./Tower/WeirdTowerStatus.vue";
import BossTower from "./Tower/BossTower.vue";
import PeachInfo from "./Club/PeachInfo.vue";
import CampBattleReport from "./Club/CampBattleReport.vue";
import BeaconAttackReport from "./Club/BeaconAttackReport.vue";
import ServerRankList from "./cards/ServerRankListPageCard.vue";
import LegionWarMap from "./Club/LegionWarMap.vue";
import LegionWarStatistics from "./Club/LegionWarStatistics.vue";
import Unlimitedlineup from "./cards/Unlimitedlineup.vue";

const tokenStore = useTokenStore();
const message = useMessage();
const router = useRouter();

const legionMatch = ref({
  isRegistered: false,
});

// 响应式数据
const showIdentity = ref(false);
const showStarChallengeModal = ref(false);
const showNightmareChallengeModal = ref(false);
const isOpeningNightmare = ref(false);
const activeSection = ref("daily");
const saltFieldSubTab = ref("warrank");
const peachSubTab = ref("peach");
const campSubTab = ref("camp");
const rankSubTab = ref("serverrank");

// 活动开放时间：仅周一到周三可参与
const isActivityOpen = computed(() => {
  const day = new Date().getDay(); // 0=周日,1=周一,...,6=周六
  return day >= 1 && day <= 3;
});

const bottleHelper = ref({
  isRunning: false,
  remainingTime: 0,
  stopTime: 0,
});

const hangUp = ref({
  isActive: false,
  remainingTime: 0,
  elapsedTime: 0,
  lastTime: 0,
  hangUpTime: 0,
  isExtending: false, // 加钟状态
  isClaiming: false, // 领取奖励状态
});

const legionSignin = ref({
  isSignedIn: false,
  clubName: "",
});

// 使用 tokenStore 中的答题状态（仍用于 badge 状态等场景，如果仅在子组件中使用也可移除）
const study = computed(() => tokenStore.gameData.studyStatus);

// 计算属性
const roleInfo = computed(() => {
  return tokenStore.gameData?.roleInfo || null;
});
const isShowTowerStatus = computed(() => {
  const tower = roleInfo.value?.role?.tower;
  const towerId = tower?.id;
  const floor = Math.floor(towerId / 10) + 1;
  if (floor > 450) {
    return false;
  }
  return true;
});

// WebSocket连接状态
const isConnected = computed(() => {
  if (!tokenStore.selectedToken)
    return false;
  const status = tokenStore.getWebSocketStatus(tokenStore.selectedToken.id);
  return status === "connected";
});

// 格式化时间 - 确保显示到秒
const formatTime = (seconds) => {
  // 确保传入值为数字，并向下取整到秒
  const totalSeconds = Math.floor(Number(seconds) || 0);

  if (totalSeconds <= 0)
    return "00:00:00";

  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;

  return `${hours.toString().padStart(2, "0")}:${minutes.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
};

// 更新数据
const updateGameStatus = () => {
  if (!roleInfo.value)
    return;

  const role = roleInfo.value.role;

  // 更新盐罐机器人状态
  if (role.bottleHelpers) {
    const now = Date.now() / 1000;
    bottleHelper.value.stopTime = role.bottleHelpers.helperStopTime;
    bottleHelper.value.isRunning = role.bottleHelpers.helperStopTime > now;
    // 确保剩余时间为整数秒
    bottleHelper.value.remainingTime = Math.max(
      0,
      Math.floor(role.bottleHelpers.helperStopTime - now),
    );
    // 控制台精简，避免频繁刷屏
  }

  // 更新挂机状态
  if (role.hangUp) {
    const now = Date.now() / 1000;
    hangUp.value.lastTime = role.hangUp.lastTime;
    hangUp.value.hangUpTime = role.hangUp.hangUpTime;

    const elapsed = now - hangUp.value.lastTime;
    if (elapsed <= hangUp.value.hangUpTime) {
      // 确保剩余时间为整数秒
      hangUp.value.remainingTime = Math.floor(
        hangUp.value.hangUpTime - elapsed,
      );
      hangUp.value.isActive = true;
    } else {
      hangUp.value.remainingTime = 0;
      hangUp.value.isActive = false;
    }
    // 确保已挂机时间为整数秒
    hangUp.value.elapsedTime = Math.floor(
      hangUp.value.hangUpTime - hangUp.value.remainingTime,
    );
    // 控制台精简
  }

  // 更新俱乐部排位状态
  if (role.statistics) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayTimestamp = today.getTime() / 1000;

    legionMatch.value.isRegistered
      = Number(role.statistics["last:legion:match:sign:up:time"])
        > todayTimestamp;
  }

  // 更新俱乐部签到状态
  if (role.statisticsTime) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayTimestamp = today.getTime() / 1000;

    legionSignin.value.isSignedIn
      = role.statisticsTime["legion:sign:in"] > todayTimestamp;
  }
};

// 定时器更新
let timer = null;
const startTimer = () => {
  if (timer)
    clearInterval(timer);
  timer = setInterval(() => {
    // 更新盐罐机器人剩余时间
    if (bottleHelper.value.isRunning && bottleHelper.value.remainingTime > 0) {
      bottleHelper.value.remainingTime = Math.max(
        0,
        bottleHelper.value.remainingTime - 1,
      );
      if (bottleHelper.value.remainingTime <= 0) {
        bottleHelper.value.isRunning = false;
      }
    }

    // 更新挂机剩余时间
    if (hangUp.value.isActive && hangUp.value.remainingTime > 0) {
      hangUp.value.remainingTime = Math.max(0, hangUp.value.remainingTime - 1);
      hangUp.value.elapsedTime = hangUp.value.elapsedTime + 1;
      if (hangUp.value.remainingTime <= 0) {
        hangUp.value.isActive = false;
      }
    }
  }, 1000);
};

// 盐罐机器人操作
const handleBottleHelper = () => {
  if (!tokenStore.selectedToken) {
    message.warning("请先选择Token");
    return;
  }

  const tokenId = tokenStore.selectedToken.id;

  // 停止后重启
  tokenStore.sendMessage(tokenId, "bottlehelper_stop");
  setTimeout(() => {
    tokenStore.sendMessage(tokenId, "bottlehelper_start");
    tokenStore.sendMessage(tokenId, "role_getroleinfo");
  }, 500);

  message.info(
    bottleHelper.value.isRunning ? "重启盐罐机器人" : "启动盐罐机器人",
  );
};

// 挂机操作 - 参考HangUpStatus逻辑优化
const extendHangUp = async () => {
  if (!tokenStore.selectedToken) {
    message.warning("请先选择Token");
    return;
  }

  const tokenId = tokenStore.selectedToken.id;

  try {
    // 降噪
    hangUp.value.isExtending = true;
    message.info("正在加钟...");

    // 按照参考代码的逻辑，发送4次分享回调请求
    const promises = [];
    for (let i = 0; i < 4; i++) {
      const promise = new Promise((resolve) => {
        setTimeout(() => {
          // 降噪
          const result = tokenStore.sendMessage(
            tokenId,
            "system_mysharecallback",
            {
              isSkipShareCard: true,
              type: 2,
            },
          );
          resolve(result);
        }, i * 300); // 增加间隔时间确保稳定性
      });
      promises.push(promise);
    }

    // 等待所有请求完成
    await Promise.all(promises);

    // 降噪

    // 延迟获取最新角色信息
    setTimeout(() => {
      // 降噪
      tokenStore.sendMessage(tokenId, "role_getroleinfo");
    }, 1500);

    // 延迟显示完成消息和重置状态
    setTimeout(() => {
      message.success("加钟操作已完成，请查看挂机剩余时间");
      hangUp.value.isExtending = false;
    }, 2500);
  } catch (error) {
    console.error("🕐 加钟操作失败:", error);
    message.error(`加钟操作失败: ${error.message || "未知错误"}`);
    hangUp.value.isExtending = false;
  }
};

const claimHangUpReward = async () => {
  if (!tokenStore.selectedToken) {
    message.warning("请先选择Token");
    return;
  }

  const tokenId = tokenStore.selectedToken.id;

  try {
    // 降噪
    hangUp.value.isClaiming = true;
    message.info("正在领取挂机奖励...");

    // 参考HangUpStatus的S函数逻辑
    // 1. 发送初始分享回调
    tokenStore.sendMessage(tokenId, "system_mysharecallback");

    // 2. 领取挂机奖励
    setTimeout(() => {
      tokenStore.sendMessage(tokenId, "system_claimhangupreward");
    }, 200);

    // 3. 发送跳过分享卡片的回调
    setTimeout(() => {
      tokenStore.sendMessage(tokenId, "system_mysharecallback", {
        isSkipShareCard: true,
        type: 2,
      });
    }, 400);

    // 4. 获取最新角色信息
    setTimeout(() => {
      tokenStore.sendMessage(tokenId, "role_getroleinfo");
    }, 600);

    // 5. 显示完成消息并重置状态
    setTimeout(() => {
      message.success("挂机奖励领取完成");
      hangUp.value.isClaiming = false;
    }, 1200);

    // 降噪
  } catch (error) {
    console.error("🎁 领取挂机奖励失败:", error);
    message.error(`领取挂机奖励失败: ${error.message || "未知错误"}`);
    hangUp.value.isClaiming = false;
  }
};

// 功能开关：暂时隐藏俱乐部排位与旧签到卡片
const ENABLE_LEGION_MATCH = false;
const ENABLE_LEGION_SIGNIN_CARD = false;
const ENABLE_TOOLS_TAB = true; // 工具分区开关

// 盐场战绩入口已移动至俱乐部信息模块

// 学习答题逻辑已移动到 StudyChallengeCard 组件

// 监听角色信息变化
watch(
  roleInfo,
  (newValue) => {
    if (newValue) {
      updateGameStatus();
    }
  },
  { deep: true, immediate: true },
);

// 监听 WebSocket 连接状态（俱乐部信息）
const hasFetchedLegionOnce = ref(false);
watch(
  () =>
    tokenStore.selectedToken
      ? tokenStore.getWebSocketStatus(tokenStore.selectedToken.id)
      : "disconnected",
  (status) => {
    if (status === "connected") {
      if (!hasFetchedLegionOnce.value && tokenStore.selectedToken) {
        hasFetchedLegionOnce.value = true;
        const tokenId = tokenStore.selectedToken.id;
        tokenStore.sendMessage(tokenId, "legion_getinfo");
      }
    }
  },
);

// 战绩加载逻辑现由俱乐部信息模块负责

// ==================== 十殿挑战智能导航 ====================
const handleOpenNightmareChallenge = async () => {
  if (!tokenStore.selectedToken) {
    message.warning("请先选择Token");
    return;
  }
  const tokenId = tokenStore.selectedToken.id;
  const status = tokenStore.getWebSocketStatus(tokenId);
  if (status !== "connected") {
    message.warning("WebSocket未连接，请先建立连接");
    return;
  }
  isOpeningNightmare.value = true;
  try {
    // Step 1: 获取 roleId
    let roleInfo = tokenStore.gameData?.roleInfo;
    if (!roleInfo?.role?.roleId) {
      try { roleInfo = await tokenStore.sendGetRoleInfo(tokenId, {}); } catch {}
    }
    const roleId = roleInfo?.role?.roleId;
    if (!roleId) {
      message.warning("无法获取角色信息，请刷新后重试");
      isOpeningNightmare.value = false;
      return;
    }
    // Step 2: 检查 nightmare_getroleinfo → roomId（重试3次×2秒）
    let roomId = null;
    const maxRetries = 3;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const nightmareRoleInfo = await tokenStore.sendMessageWithPromise(
          tokenId, "nightmare_getroleinfo",
          { roleId: Number(roleId) }, 10000
        );
        roomId = nightmareRoleInfo?.nightMareData?.roomId
          || nightmareRoleInfo?.nightmareData?.roomId
          || nightmareRoleInfo?.roomId
          || nightmareRoleInfo?.roomid
          || null;
        if (roomId) break;
        if (attempt < maxRetries) await new Promise(resolve => setTimeout(resolve, 2000));
      } catch (err) {
        if (attempt < maxRetries) await new Promise(resolve => setTimeout(resolve, 2000));
      }
    }
    if (roomId) {
      // 战斗中 → 直接进入战斗页面
      message.info("检测到战斗中，正在进入战斗页面...");
      router.push({
        name: "NightmareBattle",
        query: { captainTokenId: tokenId, roomId: String(roomId) },
      });
      isOpeningNightmare.value = false;
      return;
    }
    // Step 3: 非战斗中 → 打开组队 Modal
    showNightmareChallengeModal.value = true;
  } catch (err) {
    message.error(`检查进度失败: ${err.message || String(err)}`);
  } finally {
    isOpeningNightmare.value = false;
  }
};

// 生命周期
const route = useRoute();
onMounted(() => {
  updateGameStatus();
  startTimer();
  // 从战斗页返回时自动打开十殿挑战 Modal
  if (route.query.openNightmare === '1') {
    showNightmareChallengeModal.value = true;
  }
  // 获取俱乐部信息
  if (
    tokenStore.selectedToken
    && tokenStore.getWebSocketStatus(tokenStore.selectedToken.id) === "connected"
  ) {
    const tokenId = tokenStore.selectedToken.id;
    tokenStore.sendMessage(tokenId, "legion_getinfo");
    hasFetchedLegionOnce.value = true;
  }
});

// 监听路由变化：从战斗页返回时自动打开十殿挑战 Modal
watch(() => route.query.openNightmare, (val) => {
  if (val === '1') {
    showNightmareChallengeModal.value = true;
  }
});

// 组件卸载时清理定时器
onUnmounted(() => {
  if (timer) {
    clearInterval(timer);
  }
});
</script>

<style scoped lang="scss">
.game-status-container {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: var(--spacing-lg);
  padding: var(--spacing-lg);

  // 在大屏幕上限制最大列数以确保卡片有足够宽度
  @media (min-width: 1400px) {
    grid-template-columns: repeat(3, 1fr);
    max-width: 1400px;
    margin: 0 auto;
  }

  // 在中等屏幕上确保有足够空间
  @media (max-width: 1200px) {
    grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  }

  // 在较小屏幕上使用单列布局
  @media (max-width: 900px) {
    grid-template-columns: 1fr;
    gap: var(--spacing-md);
  }

  @media (max-width: 768px) {
    grid-template-columns: minmax(0, 1fr);
    padding: var(--spacing-sm);
    gap: var(--spacing-md);
  }
}

.full-grid {
  grid-template-columns: repeat(1, 1fr);
}

.game-status-container.full-page-mode {
  max-width: 100% !important;
  grid-template-columns: 1fr;
  padding: var(--spacing-sm);

  @media (min-width: 1400px) {
    max-width: 100% !important;
  }
}

.game-status-container.club-mode {
  @media (min-width: 1400px) {
    grid-template-columns: repeat(2, 1fr);
    max-width: 100% !important;
  }
}

.game-status-container.lineup-mode {
  grid-template-columns: 1fr !important;
  max-width: 100% !important;
}

.section-header {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px var(--spacing-sm);
}

.identity-toggle {
  padding: 6px 12px;
  border: 1px solid var(--border-light);
  border-radius: 999px;
  background: var(--bg-primary);
  color: var(--text-primary);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);
  cursor: pointer;
}

.section-tabs {
  margin: 0 var(--spacing-sm) var(--spacing-md) var(--spacing-sm);
  grid-column: 1 / -1;
  border-bottom: 1px solid var(--border-light);
  overflow: auto;
}

.ten-kings-group {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-lg);
}

.wide-card {
  grid-column: span 2;

  @media (max-width: 900px) {
    grid-column: span 1;
  }
}

.section-tabs :deep(.n-tabs-pane-wrapper) {
  display: none;
}

.warrank-full-container {
  grid-column: 1 / -1;
  width: 100%;
  height: calc(100vh - 200px);
  min-height: 600px;
  overflow: hidden;

  @media (max-width: 768px) {
    height: calc(100vh - 180px);
    min-height: 500px;
  }
}

// 营地战报：内容较多，取消内部固定高度与裁剪，内容自然撑开、整页纵向滚动，
// 避免底部"敌方"等部分在电脑端/手机端被裁掉无法查看
.camp-group .warrank-full-container {
  height: auto;
  min-height: 0;
  overflow: visible;
  overflow-x: clip;
}

.salt-field-group,
.peach-group,
.camp-group,
.rank-group {
  grid-column: 1 / -1;
  width: 100%;
  display: flex;
  flex-direction: column;
}

.sub-nav {
  padding: 8px;
  background: var(--n-color);
  display: flex;
  justify-content: center;
  overflow: hidden;

  :deep(.n-tabs) {
    width: 100%;
  }

  :deep(.n-tabs-nav) {
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;

    &::-webkit-scrollbar {
      display: none;
    }
  }

  :deep(.n-tabs-tab) {
    white-space: nowrap;
    flex-shrink: 0;
  }
}

.monthly-tasks .description.muted {
  color: var(--text-tertiary);
  margin-top: var(--spacing-sm);
}

.monthly-row {
  display: flex;
  justify-content: space-between;
  margin-bottom: var(--spacing-xs);
  font-size: var(--font-size-sm);
}

.status-dot {
  &.completed {
    background: var(--success-color);
    box-shadow: 0 0 0 2px rgba(34, 197, 94, 0.2);
  }
}

.energy-icon {
  width: 16px;
  height: 16px;
  object-fit: contain;
}

.card-content {
  .time-display {
    font-size: 1.5rem;
    /* text-2xl */
    font-weight: 700;
    /* font-bold */
    color: var(--text-primary);
    text-align: center;
    margin-bottom: var(--spacing-md);
    font-family:
      "SF Mono", "Monaco", "Inconsolata", "Roboto Mono", "Consolas", monospace;
    letter-spacing: 0.1em;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
    background: var(--bg-tertiary);
    padding: 0.75rem 1rem;
    border-radius: 0.5rem;
    border: 1px solid var(--border-light);
    box-shadow:
      0 1px 3px rgba(0, 0, 0, 0.1),
      0 1px 2px rgba(0, 0, 0, 0.06);
    transition: all 0.2s ease-in-out;

    &:hover {
      transform: translateY(-1px);
      box-shadow:
        0 4px 6px rgba(0, 0, 0, 0.1),
        0 2px 4px rgba(0, 0, 0, 0.06);
    }
  }

  .description {
    color: var(--text-secondary);
    font-size: var(--font-size-sm);
    line-height: 1.5;
    margin-bottom: var(--spacing-lg);
  }

  .club-name {
    color: var(--text-secondary);
    font-size: var(--font-size-sm);
    margin-bottom: var(--spacing-lg);

    strong {
      color: var(--text-primary);
      font-weight: var(--font-weight-medium);
    }
  }

  .tower-info {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: var(--spacing-lg);

    .label {
      color: var(--text-secondary);
      font-size: var(--font-size-sm);
    }

    .tower-level {
      font-size: var(--font-size-lg);
      font-weight: var(--font-weight-bold);
      color: var(--text-primary);
    }
  }
}

.action-row {
  display: flex;
  gap: var(--spacing-sm);

  .action-button {
    flex: 1;
  }
}

.loading-text {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-xs);
}

.loading-icon {
  width: 16px;
  height: 16px;
  animation: spin 1s linear infinite;
}

@keyframes spin {
  from {
    transform: rotate(0deg);
  }

  to {
    transform: rotate(360deg);
  }
}

// 响应式设计
@media (max-width: 768px) {
  .game-status-container {
    grid-template-columns: 1fr;
    padding: var(--spacing-sm);
    max-width: 100vw;
    overflow-x: hidden;
  }

  .status-card {
    padding: var(--spacing-md);
  }

  .card-header {
    flex-wrap: wrap;
    gap: var(--spacing-sm);

    .status-info {
      flex: 1;
      min-width: 120px;
    }

    .status-badge {
      margin-left: auto;
    }
  }

  // 顶部标签栏滚动
  .section-tabs {
    margin: 0 0 var(--spacing-sm) 0;

    :deep(.n-tabs-nav) {
      overflow-x: auto;
      -webkit-overflow-scrolling: touch;

      &::-webkit-scrollbar {
        display: none;
      }
    }

    :deep(.n-tabs-tab) {
      white-space: nowrap;
      flex-shrink: 0;
      padding: 6px 10px;
      font-size: 13px;
    }
  }

  // 子导航标签适配
  .sub-nav {
    padding: 6px;
    overflow: visible;

    :deep(.n-tabs-nav) {
      overflow-x: auto;
      -webkit-overflow-scrolling: touch;

      &::-webkit-scrollbar {
        display: none;
      }
    }

    :deep(.n-tabs-tab) {
      white-space: nowrap;
      flex-shrink: 0;
      padding: 4px 10px;
      font-size: 12px;
      min-width: auto;
    }
  }

  // 盐场组内容容器
  .warrank-full-container {
    height: calc(100vh - 240px);
    min-height: 400px;
    overflow: hidden;
    max-width: 100%;
  }

  // 盐场/蟠桃园/营地战报/排行榜组
  .salt-field-group,
  .peach-group,
  .camp-group,
  .rank-group {
    max-width: 100%;
    overflow-x: hidden;
  }
}
</style>
