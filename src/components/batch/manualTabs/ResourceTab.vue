<template>
              <n-space>
                <n-button
                  size="small"
                  @click="openHelperModal('box')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  批量开箱
                </n-button>
                <n-button
                  size="small"
                  @click="openHelperModal('pointsBox')"
                  :disabled="isRunning || selectedTokens.length === 0 || !isBoxWeeklyActivityOpen"
                  :title="!isBoxWeeklyActivityOpen ? '仅在宝箱周开放期间可用' : ''"
                >
                  一键宝箱周开箱
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchOpenDiamondBox', '一键开钻石宝箱', batchOpenDiamondBox)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键开钻石宝箱
                </n-button>
                <n-button
                  size="small"
                  @click="openHelperModal('fragmentPack')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键开碎片礼包
                </n-button>
                <n-button
                  size="small"
                  @click="openBoxWeeklyRewardModal"
                  :disabled="isRunning || selectedTokens.length === 0 || !isBoxWeeklyActivityOpen"
                  :title="!isBoxWeeklyActivityOpen ? '仅在宝箱周开放期间可用' : ''"
                >
                  宝箱达标奖励自选大奖
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchClaimBoxPointReward', '领取宝箱积分', batchClaimBoxPointReward)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  领取宝箱积分
                </n-button>
                <n-button
                  size="small"
                  @click="openHelperModal('fish')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  批量钓鱼
                </n-button>
                <n-button
                  size="small"
                  @click="openHelperModal('recruit')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  批量招募
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('legion_storebuygoods', '一键购买四圣碎片', legion_storebuygoods)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键购买四圣碎片
                </n-button>
                <n-button
                  size="small"
                  @click="openHelperModal('weeklyMarket')"
                  :disabled="isRunning || selectedTokens.length === 0 || !isWeirdTowerActivityOpen"
                  :title="!isWeirdTowerActivityOpen ? '仅在黑市周开放期间可用' : ''"
                >
                  黑市周购买
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('weekly_market_free_gift', '黑市周免费礼包', weekly_market_free_gift)"
                  :disabled="isRunning || selectedTokens.length === 0 || !isWeirdTowerActivityOpen"
                  :title="!isWeirdTowerActivityOpen ? '仅在黑市周开放期间可用' : ''"
                >
                  黑市周免费礼包
                </n-button>
                <n-button
                  size="small"
                  @click="openManualBuyModal"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  黑市多选购买
                </n-button>
                <n-button
                  size="small"
                  @click="openCollectionExchangeModal"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  珍宝阁商店购买
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('legionStoreBuySkinCoins', '一键购买俱乐部5皮肤币', legionStoreBuySkinCoins)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键购买俱乐部5皮肤币
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('legion_buy_red_jade', '一键购买5次红玉', legion_buy_red_jade)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键购买5次红玉
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchGenieSweep', '一键灯神扫荡', batchGenieSweep)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键灯神扫荡
                </n-button>
                <n-button
                  size="small"
                  @click="openSaltCrystalShopModal"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  盐晶商店购买
                </n-button>
                <n-button
                  size="small"
                  @click="openSaltIngotShopModal"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  盐锭商店购买
                </n-button>
                <n-button
                  size="small"
                  @click="openApexShopModal"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  逐鹿商店购买
                </n-button>
                <n-button
                  size="small"
                  @click="openHelperModal('cdk')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  兑换码领取
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchClaimApexRewards', '领取竞技大厅道具', batchClaimApexRewards)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  领取竞技大厅道具
                </n-button>
                <n-button
                  size="small"
                  @click="openSaltCupBetModal"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  比赛竞猜
                </n-button>
              </n-space>
</template>

<script setup>
/**
 * 资源（resource）—— 批量日常页「批量功能」按钮区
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
