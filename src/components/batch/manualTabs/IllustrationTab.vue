<template>
              <n-space>
                <n-button
                  size="small"
                  @click="openHeroFourSaintsModal()"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  英雄四圣升级
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchHeroUpgrade', '一键英雄升星', batchHeroUpgrade)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键英雄升星
                </n-button>
                <n-popover trigger="click" placement="bottom">
                  <template #trigger>
                    <n-button
                      size="small"
                      :disabled="isRunning || selectedTokens.length === 0"
                    >
                      一键图鉴升星 ▾
                    </n-button>
                  </template>
                  <div style="padding: 4px; min-width: 140px;">
                    <div style="margin-bottom: 8px; font-weight: 500;">选择升星类型：</div>
                    <n-checkbox-group v-model:value="bookUpgradeTypes">
                      <n-space vertical :size="4">
                        <n-checkbox value="hero">英雄升星</n-checkbox>
                        <n-checkbox value="fish">鱼灵升星</n-checkbox>
                        <n-checkbox value="skin">皮肤升星</n-checkbox>
                      </n-space>
                    </n-checkbox-group>
                    <n-button
                      type="primary"
                      size="small"
                      block
                      style="margin-top: 8px;"
                      :disabled="bookUpgradeTypes.length === 0"
                      @click="executeBookUpgrade"
                    >
                      执行
                    </n-button>
                  </div>
                </n-popover>
                <n-popover trigger="click" placement="bottom">
                  <template #trigger>
                    <n-button
                      size="small"
                      :disabled="isRunning || selectedTokens.length === 0"
                    >
                      批量图鉴升星 ▾
                    </n-button>
                  </template>
                  <div style="padding: 4px; min-width: 160px;">
                    <div style="margin-bottom: 8px; font-weight: 500;">选择升星类型：</div>
                    <n-checkbox-group v-model:value="bookBatchTypes">
                      <n-space vertical :size="4">
                        <n-checkbox
                          v-for="opt in bookBatchTypeOptions"
                          :key="opt.value"
                          :value="opt.value"
                        >
                          {{ opt.label }}
                        </n-checkbox>
                      </n-space>
                    </n-checkbox-group>
                    <template v-if="bookBatchTypes.includes('hero')">
                      <div style="margin-top: 8px; font-weight: 500;">选择阵营（仅英雄图鉴）：</div>
                      <n-checkbox-group v-model:value="bookBatchClubs">
                        <n-space vertical :size="4">
                          <n-checkbox
                            v-for="opt in bookClubOptions"
                            :key="opt.value"
                            :value="opt.value"
                          >
                            {{ opt.label }}
                          </n-checkbox>
                        </n-space>
                      </n-checkbox-group>
                    </template>
                    <div style="margin-top: 4px; font-size: 12px; color: var(--text-tertiary);">
                      鱼灵 / 皮肤图鉴按抓包协议使用 club=0 整批升星，不需要选择阵营
                    </div>
                    <div style="margin-top: 8px;">
                      <n-checkbox v-model:checked="bookBatchClaimReward">
                        升星后领取图鉴奖励
                      </n-checkbox>
                    </div>
                    <div style="margin-top: 8px; display: flex; align-items: center; gap: 6px;">
                      <span style="font-size: 12px; color: var(--text-secondary); white-space: nowrap;">请求间隔：</span>
                      <n-input-number
                        v-model:value="bookBatchDelay"
                        :min="0"
                        :max="10000"
                        :step="100"
                        size="small"
                        style="width: 110px;"
                        placeholder="0"
                      />
                      <span style="font-size: 12px; color: var(--text-tertiary);">毫秒</span>
                    </div>
                    <div style="margin-top: 4px; font-size: 12px; color: var(--text-tertiary);">
                      0 = 跟随全局延迟设置；并发数使用批量设置的「最大并发数」
                    </div>
                    <n-button
                      type="primary"
                      size="small"
                      block
                      style="margin-top: 8px;"
                      :disabled="bookBatchTypes.length === 0 || (bookBatchTypes.includes('hero') && bookBatchClubs.length === 0)"
                      @click="executeBatchBookUpgrade"
                    >
                      执行
                    </n-button>
                  </div>
                </n-popover>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchFishUpgrade', '一键鱼灵升星', batchFishUpgrade)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键鱼灵升星
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchClaimStarRewards', '一键领取图鉴奖励', batchClaimStarRewards)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键领取图鉴奖励
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchCollectionActivate', '橱窗咸将激活', batchCollectionActivate)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  橱窗咸将激活
                </n-button>
              </n-space>
</template>

<script setup>
/**
 * 图鉴（illustration）—— 批量日常页「批量功能」按钮区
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
  bookBatchTypeOptions,
  bookClubOptions,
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
