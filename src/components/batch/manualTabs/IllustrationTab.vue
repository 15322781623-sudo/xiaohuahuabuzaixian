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
                <n-popover trigger="click" placement="bottom" :body-style="{ width: 'min(240px, calc(100vw - 24px))', padding: '12px', boxSizing: 'border-box' }">
                  <template #trigger>
                    <n-button
                      size="small"
                      :disabled="isRunning || selectedTokens.length === 0"
                    >
                      一键图鉴升星 ▾
                    </n-button>
                  </template>
                  <div class="book-pop">
                    <div class="book-pop-title">选择升星类型</div>
                    <n-checkbox-group v-model:value="bookUpgradeTypes" class="book-pop-grid">
                      <n-checkbox value="hero">英雄升星</n-checkbox>
                      <n-checkbox value="fish">鱼灵升星</n-checkbox>
                      <n-checkbox value="skin">皮肤升星</n-checkbox>
                    </n-checkbox-group>
                    <n-button
                      type="primary"
                      size="small"
                      block
                      style="margin-top: 12px;"
                      :disabled="bookUpgradeTypes.length === 0"
                      @click="executeBookUpgrade"
                    >
                      执行
                    </n-button>
                  </div>
                </n-popover>
                <n-popover trigger="click" placement="bottom" :body-style="{ width: 'min(320px, calc(100vw - 24px))', padding: '12px', boxSizing: 'border-box' }">
                  <template #trigger>
                    <n-button
                      size="small"
                      :disabled="isRunning || selectedTokens.length === 0"
                    >
                      批量图鉴升星 ▾
                    </n-button>
                  </template>
                  <div class="book-pop">
                    <div class="book-pop-title">选择升星类型</div>
                    <n-checkbox-group v-model:value="bookBatchTypes" class="book-pop-grid">
                      <n-checkbox
                        v-for="opt in bookBatchTypeOptions"
                        :key="opt.value"
                        :value="opt.value"
                      >
                        {{ opt.label }}
                      </n-checkbox>
                    </n-checkbox-group>
                    <template v-if="bookBatchTypes.includes('hero')">
                      <div class="book-pop-title">选择阵营（仅英雄图鉴）</div>
                      <n-checkbox-group v-model:value="bookBatchClubs" class="book-pop-grid">
                        <n-checkbox
                          v-for="opt in bookClubOptions"
                          :key="opt.value"
                          :value="opt.value"
                        >
                          {{ opt.label }}
                        </n-checkbox>
                      </n-checkbox-group>
                    </template>
                    <div class="book-pop-section">
                      <n-checkbox v-model:checked="bookBatchClaimReward">
                        升星后领取图鉴奖励
                      </n-checkbox>
                    </div>
                    <n-button
                      type="primary"
                      size="small"
                      block
                      style="margin-top: 12px;"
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

<style>
/* 图鉴升星弹窗（n-popover 内容 teleport 到 body，需用全局样式；book-pop- 前缀防冲突） */
.book-pop-title {
  font-weight: 600;
  font-size: 13px;
  margin: 10px 0 6px;
}
.book-pop-title:first-child {
  margin-top: 0;
}
.book-pop-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px 4px;
}
.book-pop-tip {
  font-size: 12px;
  color: var(--text-tertiary, #999);
  line-height: 1.5;
  margin-top: 8px;
  word-break: break-all;
}
.book-pop-section {
  margin-top: 8px;
}
.book-pop-inline {
  display: flex;
  align-items: center;
  gap: 6px;
}
.book-pop-label {
  font-size: 12px;
  color: var(--text-secondary, #666);
  white-space: nowrap;
}
</style>
