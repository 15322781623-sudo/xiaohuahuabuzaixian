<template>
              <n-space>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('legion_buy_spotted_egg', '一键购买斑点蛋', legion_buy_spotted_egg)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键购买斑点蛋
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('use_spotted_egg', '使用斑点蛋', use_spotted_egg)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  使用斑点蛋
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batch_pet_merge', '宠物合成', batch_pet_merge)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  宠物合成
                </n-button>
                <n-button
                  size="small"
                  type="warning"
                  secondary
                  @click="executeManualTaskWithRecord('egg_merge_cycle', '点蛋+合成', egg_merge_cycle)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  🥚 点蛋+合成
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batch_pet_upgrade', '宠物一键升级', batch_pet_upgrade)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  宠物一键升级
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('claim_pet_book', '宠物领取图鉴奖励', claim_pet_book)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  宠物领取图鉴奖励
                </n-button>
              </n-space>
</template>

<script setup>
/**
 * 宠物（pet）—— 批量日常页「批量功能」按钮区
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
