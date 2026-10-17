<template>
              <n-space>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchclubsign', '一键俱乐部签到', batchclubsign)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键俱乐部签到
                </n-button>
                <n-popover trigger="click" placement="bottom">
                  <template #trigger>
                    <n-button
                      size="small"
                      :disabled="isRunning || selectedTokens.length === 0"
                    >
                      报名 ▾
                    </n-button>
                  </template>
                  <div style="padding: 4px; min-width: 160px;">
                    <div style="margin-bottom: 8px; font-weight: 500;">选择报名类型：</div>
                    <n-checkbox-group v-model:value="signupTypes">
                      <n-space vertical :size="4">
                        <n-checkbox
                          v-for="opt in signupTypeOptions"
                          :key="opt.value"
                          :value="opt.value"
                        >
                          {{ opt.label }}
                        </n-checkbox>
                      </n-space>
                    </n-checkbox-group>
                    <div style="margin-top: 6px; font-size: 12px; color: var(--text-tertiary);">
                      三项均为独立报名动作，互不影响
                    </div>
                    <n-button
                      type="primary"
                      size="small"
                      block
                      style="margin-top: 8px;"
                      :disabled="signupTypes.length === 0"
                      @click="executeSignup"
                    >
                      执行
                    </n-button>
                  </div>
                </n-popover>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchAirdropChallenge', '营地空投挑战', batchAirdropChallenge)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  营地空投挑战
                </n-button>
                <n-popover trigger="click" placement="bottom">
                  <template #trigger>
                    <n-button
                      size="small"
                      :disabled="isRunning || selectedTokens.length === 0"
                    >
                      营地奖励领取 ▾
                    </n-button>
                  </template>
                  <div style="padding: 4px; min-width: 160px;">
                    <div style="margin-bottom: 8px; font-weight: 500;">选择领取类型：</div>
                    <n-checkbox-group v-model:value="campClaimTypes">
                      <n-space vertical :size="4">
                        <n-checkbox
                          v-for="opt in campClaimOptions"
                          :key="opt.value"
                          :value="opt.value"
                        >
                          {{ opt.label }}
                        </n-checkbox>
                      </n-space>
                    </n-checkbox-group>
                    <div style="margin-top: 6px; font-size: 12px; color: var(--text-tertiary);">
                      篝火抽奖会消耗抽奖次数，默认不勾选
                    </div>
                    <n-button
                      type="primary"
                      size="small"
                      block
                      style="margin-top: 8px;"
                      :disabled="campClaimTypes.length === 0"
                      @click="executeCampClaim"
                    >
                      执行
                    </n-button>
                  </div>
                </n-popover>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchSaltFieldDig', '盐场刨地', () => batchSaltFieldDig({ skipWindowCheck: true }))"
                  :disabled="isRunning || selectedTokens.length === 0"
                  title="手动执行跳过活动时间窗校验（轮转/并发/延迟设置照常生效）；正式活动周六 20:00-21:00 内执行效果一致"
                >
                  盐场刨地
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchSaltFieldLineup', '盐场布阵', () => batchSaltFieldLineup({ skipWindowCheck: true }))"
                  :disabled="isRunning || selectedTokens.length === 0"
                  title="提前进场布阵：每批N个账号并发布阵，一批完成关闭连接后切下一批（手动执行不受20:00-21:00时间窗限制）"
                >
                  盐场布阵
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('switchSaltFieldPeachFormation', '盐场蟠桃阵容', handleSwitchSaltFieldPeachFormation)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  盐场蟠桃阵容
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchCampChallenge', '营地挑战', batchCampChallenge)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  营地挑战
                </n-button>
                <n-button
                  size="small"
                  @click="openCampChallengePresetModal"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  营地挑战预设
                </n-button>
              </n-space>
</template>

<script setup>
/**
 * 俱乐部（club）—— 批量日常页「批量功能」按钮区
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
  signupTypeOptions,
  campClaimOptions,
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
