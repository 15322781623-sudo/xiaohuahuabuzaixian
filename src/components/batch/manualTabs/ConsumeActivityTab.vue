<template>
              <!-- ★ wrap：手机窄屏时按钮自动换行，避免一排按钮横向溢出 -->
              <n-space wrap>
                <n-button
                  size="small"
                  @click="showConsumeModal = true"
                  :disabled="isRunning"
                  type="warning"
                >
                  消耗活动
                </n-button>
                <n-button
                  size="small"
                  @click="showGoldFishStatsModal = true"
                  :disabled="isRunning"
                  type="success"
                  ghost
                >
                  🐟 金鱼达标账号统计
                </n-button>
                <n-button
                  size="small"
                  @click="openPearlQuenchModal"
                  :disabled="isRunning"
                  type="info"
                  ghost
                >
                  🐚 灵贝自动洗练
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchClaimConsumeRewards', '领取消耗活动道具', batchClaimConsumeRewards)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  领取消耗活动道具
                </n-button>
                <n-button
                  size="small"
                  @click="openHelperModal('cheer')"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  消耗助威道具
                </n-button>
                <n-button
                  size="small"
                  @click="requestUseActivityItem"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  使用消耗活动道具
                </n-button>
                <n-button
                  size="small"
                  @click="openActivityExchangeModal"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  消耗活动兑换购买
                </n-button>
                <n-popover trigger="click" placement="bottom">
                  <template #trigger>
                    <n-button
                      size="small"
                      :disabled="isRunning || selectedTokens.length === 0"
                    >
                      凤仪活动奖励领取 ▾
                    </n-button>
                  </template>
                  <div style="padding: 4px; min-width: 240px; max-width: calc(100vw - 24px); box-sizing: border-box;">
                    <div style="margin-bottom: 8px; font-weight: 500;">选择领取项：</div>
                    <n-checkbox-group v-model:value="xuanwuClaimTypes">
                      <n-space vertical :size="4">
                        <n-checkbox
                          v-for="opt in xuanwuClaimOptions"
                          :key="opt.value"
                          :value="opt.value"
                        >
                          {{ opt.label }}
                        </n-checkbox>
                      </n-space>
                    </n-checkbox-group>
                    <n-divider style="margin: 8px 0;" />
                    <!-- ★ 窄屏（手机）自适应：两个输入框基础宽度 120px，
                         容器放不下时「并发数」自动换到下一行，避免加减按钮挤压重叠 -->
                    <div style="display: flex; flex-wrap: wrap; gap: 8px;">
                      <div style="display: flex; flex-direction: column; gap: 4px; flex: 1 1 120px; min-width: 120px;">
                        <label style="font-size: 12px; color: var(--text-secondary);" title="步骤间隔(ms)；0=跟随「延迟设置 → 标准操作」分组">步骤间隔(ms)</label>
                        <n-input-number v-model:value="xuanwuDelayInput" :min="0" :max="10000" :step="100" size="small" placeholder="0=跟随分组" style="width: 100%;" />
                      </div>
                      <div style="display: flex; flex-direction: column; gap: 4px; flex: 1 1 120px; min-width: 120px;">
                        <label style="font-size: 12px; color: var(--text-secondary);" title="并发账号数；0=跟随全局「最大并发数」">并发数</label>
                        <n-input-number v-model:value="xuanwuConcurrencyInput" :min="0" :max="50" :step="1" size="small" placeholder="0=跟随全局" style="width: 100%;" />
                      </div>
                    </div>
                    <div style="margin-top: 6px; font-size: 12px; color: var(--text-tertiary);">
                      累抽奖励在通行证后领取；多次赐福抽奖默认不勾选
                    </div>
                    <n-button
                      type="primary"
                      size="small"
                      block
                      style="margin-top: 8px;"
                      :disabled="xuanwuClaimTypes.length === 0"
                      @click="executeXuanwuClaim"
                    >
                      执行
                    </n-button>
                  </div>
                </n-popover>
                <n-button
                  size="small"
                  @click="openXuanwuShopModal"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  凤仪活动商店兑换购买
                </n-button>
              </n-space>
</template>

<script setup>
/**
 * 消耗活动（consumeActivity）—— 批量日常页「批量功能」按钮区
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
  xuanwuClaimOptions,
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
  openPearlQuenchModal,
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
  xuanwuDelayInput,
  xuanwuConcurrencyInput,
} = inject(MANUAL_TASK_CTX);
</script>
