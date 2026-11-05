<template>
  <div class="monthly-tab">
              <n-space>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchTopUpFish', '一键钓鱼补齐', batchTopUpFish)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键钓鱼补齐
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchTopUpArena', '一键竞技场补齐', batchTopUpArena)"
                  :disabled="
                    isRunning || selectedTokens.length === 0 || !isarenaActivityOpen
                  "
                >
                  一键竞技场补齐
                </n-button>
                <n-button
                  size="small"
                  @click="openWarGuessModal"
                  :disabled="isRunning || selectedTokens.length === 0 || !isWarGuessActivityOpen"
                  :title="isWarGuessActivityOpen ? '' : warGuessActivityTip"
                >
                  月赛助威
                </n-button>
                <n-button
                  size="small"
                  @click="openApexCheerModal"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  竞技大厅助威
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('claim_guess_coin', '领取助威币', claim_guess_coin)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  领取助威币
                </n-button>
                <n-button
                  size="small"
                  @click="openLegionStoreModal"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  助威商店多选购买
                </n-button>
                <n-button
                  size="small"
                  @click="openSaltRoadCheerModal"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  天宫助威
                </n-button>
                <n-button
                  size="small"
                  @click="openApexGuessModal"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  逐鹿盐山竞猜
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchApexGuessClaim', '逐鹿盐山竞猜领奖', batchApexGuessClaim)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  逐鹿盐山竞猜领奖
                </n-button>
                <n-button size="small" @click="showApexScheduler = true">
                  逐鹿盐山·定时
                </n-button>
              </n-space>

    <!-- 逐鹿盐山 · 定时：按官方赛程在开赛前自动助威 / 竞猜 / 领奖（调度常驻，关窗不影响） -->
    <n-modal
      v-model:show="showApexScheduler"
      preset="card"
      title="逐鹿盐山 · 定时"
      style="width: 94%; max-width: 880px;"
      :bordered="false"
    >
      <ApexSchedulePanel v-if="showApexScheduler" />
    </n-modal>
  </div>
</template>

<script setup>
/**
 * 月度（monthly）—— 批量日常页「批量功能」按钮区
 *
 * 模板由主页面原样搬迁而来，所有状态与动作通过 MANUAL_TASK_CTX 注入，
 * 因此模板内的表达式与主页面完全一致（未做任何改写）。
 * 组件本身不含业务逻辑，由 defineAsyncComponent 异步加载，配合 n-tab-pane 懒渲染。
 */
import { defineAsyncComponent, inject, ref } from "vue";
import { MANUAL_TASK_CTX } from "../manualTaskContext.js";

// 逐鹿盐山定时面板（按钮打开，按需加载）
const ApexSchedulePanel = defineAsyncComponent(() => import("../ApexSchedulePanel.vue"));
const showApexScheduler = ref(false);

const {
  batchAddHangUpTime,
  batchAirdropChallenge,
  batchApexGuessClaim,
  batchBuyDreamItems,
  batchCampChallenge,
  batchClaimApexRewards,
  batchClaimBoxPointReward,
  batchClaimConsumeRewards,
  batchClaimFreeEnergy,
  batchClaimPeachTasks,
  batchClaimStarRewards,
  batchCollectionActivate,
  batchFishUpgrade,
  batchGenieSweep,
  batchHangUpUpgrade,
  batchHeroUpgrade,
  batchLegacyClaim,
  batchLegacyClaimGiftTask,
  batchLegacyHangup,
  batchMergeItems,
  batchNightmareChallenge,
  batchOpenDiamondBox,
  batchSaltFieldDig,
  batchSaltFieldLineup,
  batchStudy,
  batchStudyClaimReward,
  batchTopUpArena,
  batchTopUpFish,
  batchUseItems,
  batch_mail_claim_and_cleanup,
  batch_pet_merge,
  batch_pet_upgrade,
  batch_star_challenge,
  batchclubsign,
  batchlingguanzi,
  batchmengjing,
  bookBatchClubs,
  bookBatchTypes,
  bookUpgradeTypes,
  campClaimTypes,
  charge_claimaddup_rewards,
  claimHangUpRewards,
  claim_guess_coin,
  claim_pet_book,
  claim_recruit_welfare,
  claim_weird_tower_all,
  claim_weird_tower_pass,
  climbTower,
  climbWeirdTower,
  collection_claimfreereward,
  currentSettings,
  deepSeaChallengeForm,
  egg_merge_cycle,
  executeArenaFight,
  executeBatchBookUpgrade,
  executeBookUpgrade,
  executeCampClaim,
  executeManualTaskWithRecord,
  executeSignup,
  executeXuanwuClaim,
  gacha_drawreward,
  genieChallengeForm,
  genieIdOptions,
  handleSwitchSaltFieldPeachFormation,
  isBoxWeeklyActivityOpen,
  isLegacyRestricted,
  isRunning,
  isWarGuessActivityOpen,
  warGuessActivityTip,
  isWeirdTowerActivityOpen,
  isarenaActivityOpen,
  legionStoreBuySkinCoins,
  legion_buy_red_jade,
  legion_buy_spotted_egg,
  legion_storebuygoods,
  newSkinChallenge,
  newSkinTreasure,
  nightmare_claim_book_reward,
  nightmare_draw_lottery,
  openActivityExchangeModal,
  openAnniversaryModal,
  openApexCheerModal,
  openApexGuessModal,
  openApexShopModal,
  openBatchPurchaseConfig,
  openBoxWeeklyRewardModal,
  openCampChallengePresetModal,
  openCollectionExchangeModal,
  openDeepSeaChallengeModal,
  openFilmModal,
  openGenieChallengeModal,
  openHelperModal,
  openHeroFourSaintsModal,
  openLegionStoreModal,
  openManualBuyModal,
  openSaltCrystalShopModal,
  openSaltCupBetModal,
  openSaltIngotShopModal,
  openSaltRoadCheerModal,
  openStarChallengePresetModal,
  openWarGuessModal,
  openXuanwuShopModal,
  pkroom_appoint,
  requestUseActivityItem,
  resetBottles,
  selectedTokens,
  showConsumeModal,
  showDeepSeaChallengeModal,
  showGenieChallengeModal,
  showGoldFishStatsModal,
  showLegacyGiftModal,
  showPushMapModal,
  showSimplifiedDailyModal,
  showStarTeamModal,
  signupTypes,
  simplifiedDailySelectedItems,
  skinChallenge,
  skinTreasure,
  star_drawturntable,
  startDeepSeaChallengeModal,
  startGenieChallengeModal,
  startSimplifiedDaily,
  store_purchase,
  use_spotted_egg,
  weekly_market_free_gift,
  xuanwuClaimTypes,
} = inject(MANUAL_TASK_CTX);
</script>
