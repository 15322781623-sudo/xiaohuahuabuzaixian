<template>
              <n-space>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('claimHangUpRewards', '领取挂机', claimHangUpRewards)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  领取挂机
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchAddHangUpTime', '一键加钟', batchAddHangUpTime)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键加钟
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchHangUpUpgrade', '挂机升级', () => batchHangUpUpgrade())"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  挂机升级
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('resetBottles', '重置罐子', resetBottles)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  重置罐子
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchlingguanzi', '一键领取罐子', batchlingguanzi)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键领取罐子
                </n-button>

                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchStudy', '一键答题', batchStudy)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键答题
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchStudyClaimReward', '答题奖励领取', batchStudyClaimReward)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  答题奖励领取
                </n-button>
                <n-button-group size="small">
                  <n-button
                    @click="executeArenaFight"
                    :disabled="
                      isRunning || selectedTokens.length === 0 || !isarenaActivityOpen
                    "
                  >
                    一键竞技场战斗{{ currentSettings.arenaFightCount }}次
                  </n-button>
                  <n-dropdown 
                    :options="arenaFightCountOptions" 
                    trigger="click"
                    @select="handleArenaFightCountSelect"
                  >
                    <n-button 
                      :disabled="isRunning || selectedTokens.length === 0 || !isarenaActivityOpen"
                      style="padding: 0 8px;"
                    >
                      <template #icon>
                        <n-icon><ChevronDown /></n-icon>
                      </template>
                    </n-button>
                  </n-dropdown>
                </n-button-group>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('store_purchase', '一键黑市采购', store_purchase)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键黑市采购
                </n-button>
                <n-button
                  size="small"
                  @click="openBatchPurchaseConfig"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  同步采购清单
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batch_mail_claim_and_cleanup', '邮箱领取与清理', batch_mail_claim_and_cleanup)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  邮箱领取与清理
                </n-button>
                <n-button
                  size="small"
                  @click="showSimplifiedDailyModal = true"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  日常精简补齐
                </n-button>
                <n-button
                  size="small"
                  :type="isAnyPushRunning ? 'error' : 'warning'"
                  @click="showPushMapModal = true"
                >
                  {{ isAnyPushRunning ? '停止推图' : '批量推图' }}
                </n-button>

              </n-space>

              <!-- 日常精简补齐 - 任务项勾选弹窗 -->
              <n-modal
                v-model:show="showSimplifiedDailyModal"
                preset="card"
                title="日常精简补齐"
                style="width: 92%; max-width: 480px"
              >
                <n-alert type="info" size="small" style="margin-bottom: 12px;">
                  不判断活跃度，直接对选中账号执行勾选的精简补齐任务项
                </n-alert>
                <n-checkbox-group v-model:value="simplifiedDailySelectedItems">
                  <n-space vertical>
                    <n-checkbox
                      v-for="item in SIMPLIFIED_TASK_ITEMS"
                      :key="item.key"
                      :value="item.key"
                    >
                      {{ item.label }}
                    </n-checkbox>
                  </n-space>
                </n-checkbox-group>
                <template #footer>
                  <n-space justify="end">
                    <n-button size="small" @click="showSimplifiedDailyModal = false">取消</n-button>
                    <n-button
                      size="small"
                      type="primary"
                      @click="startSimplifiedDaily"
                      :disabled="isRunning || simplifiedDailySelectedItems.length === 0"
                    >
                      执行
                    </n-button>
                  </n-space>
                </template>
              </n-modal>

</template>

<script setup>
/**
 * 日常（daily）—— 批量日常页「批量功能」按钮区
 *
 * 模板由主页面原样搬迁而来，所有状态与动作通过 MANUAL_TASK_CTX 注入，
 * 因此模板内的表达式与主页面完全一致（未做任何改写）。
 * 组件本身不含业务逻辑，由 defineAsyncComponent 异步加载，配合 n-tab-pane 懒渲染。
 */
import { inject } from "vue";
import { SIMPLIFIED_TASK_ITEMS } from "@/utils/dailyTaskRunner";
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
  arenaFightCountOptions,
  handleArenaFightCountSelect,
  handleSwitchSaltFieldPeachFormation,
  isAnyPushRunning,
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
