<template>
              <n-space>
                <n-button
                  size="small"
                  type="warning"
                  @click="executeManualTaskWithRecord('batchNightmareChallenge', '十殿阎罗挑战', batchNightmareChallenge)"
                  :disabled="isRunning"
                >
                  十殿阎罗挑战
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('nightmare_draw_lottery', '十殿抽奖', nightmare_draw_lottery)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  十殿抽奖
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('nightmare_claim_book_reward', '十殿抽奖达标奖励', nightmare_claim_book_reward)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  十殿抽奖达标奖励
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('nightmare_take_kill_award', '十殿通关奖励领取', nightmare_take_kill_award)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  十殿通关奖励领取
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('star_drawturntable', '星级抽奖', star_drawturntable)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  星级抽奖
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batch_star_challenge', '十殿星级挑战', batch_star_challenge)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  十殿星级挑战
                </n-button>
                <n-button
                  size="small"
                  @click="openStarChallengePresetModal"
                  :disabled="isRunning || selectedTokens.length === 0"
                  title="批量设置选中账号的「星级挑战每关强制挑战次数」（0=不启用强制，默认 3）"
                >
                  星级挑战预设
                </n-button>
                <n-button
                  size="small"
                  type="info"
                  :disabled="isRunning"
                  @click="showStarTeamModal = true"
                >
                  星级队伍
                </n-button>
              </n-space>
</template>

<script setup>
/**
 * 十殿（nightmare）—— 批量日常页「批量功能」按钮区
 *
 * 模板由主页面原样搬迁而来，所有状态与动作通过 MANUAL_TASK_CTX 注入，
 * 因此模板内的表达式与主页面完全一致（未做任何改写）。
 * 组件本身不含业务逻辑，由 defineAsyncComponent 异步加载，配合 n-tab-pane 懒渲染。
 */
import { inject } from "vue";
import { MANUAL_TASK_CTX } from "../manualTaskContext.js";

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
  isWeirdTowerActivityOpen,
  isarenaActivityOpen,
  legionStoreBuySkinCoins,
  legion_buy_red_jade,
  legion_buy_spotted_egg,
  legion_storebuygoods,
  newSkinChallenge,
  newSkinTreasure,
  nightmare_claim_book_reward,
  nightmare_take_kill_award,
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
