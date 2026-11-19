<template>
              <n-space>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('climbTower', '一键爬塔', climbTower)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键爬塔
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchmengjing', '一键梦境', batchmengjing)"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !ismengjingActivityOpen
                  "
                >
                  一键梦境
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('skinChallenge', '一键换皮闯关', skinChallenge)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键换皮闯关
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('skinTreasure', '一键换皮寻宝', skinTreasure)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键换皮寻宝
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('newSkinChallenge', '新区一键换皮闯关', newSkinChallenge)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  新区一键换皮闯关
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('newSkinTreasure', '新区一键换皮寻宝', newSkinTreasure)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  新区一键换皮寻宝
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchSummerWarOrder', '暑期战令换皮', batchSummerWarOrder)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  暑期战令换皮
                </n-button>
                <n-button
                  size="small"
                  @click="openAnniversaryModal"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  周年庆换皮活动 ▾
                </n-button>
                <n-button
                  size="small"
                  @click="openFilmModal"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  胶卷领取
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchClaimPeachTasks', '一键领取蟠桃园任务', batchClaimPeachTasks)"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  一键领取蟠桃园任务
                </n-button>
                <n-button
                  size="small"
                  @click="executeManualTaskWithRecord('batchBuyDreamItems', '一键购买梦境商品', batchBuyDreamItems)"
                  :disabled="
                    isRunning ||
                    selectedTokens.length === 0 ||
                    !ismengjingActivityOpen
                  "
                >
                  一键购买梦境商品
                </n-button>
                <n-button
                  size="small"
                  @click="openGenieChallengeModal"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  灯神挑战
                </n-button>
                <n-button
                  size="small"
                  @click="openDeepSeaChallengeModal"
                  :disabled="isRunning || selectedTokens.length === 0"
                >
                  深海挑战
                </n-button>
              </n-space>

              <n-modal
                v-model:show="showGenieChallengeModal"
                preset="card"
                title="🧞 灯神挑战"
                style="width: 420px;"
                :mask-closable="false"
              >
                <div style="padding: 4px 2px;">
                  <div style="font-size: 12px; line-height: 1.6; color: #e6a23c; background: rgba(230,162,60,0.12); border: 1px solid rgba(230,162,60,0.35); border-radius: 4px; padding: 8px 10px; margin-bottom: 14px;">
                    请先在游戏内设置好灯神阵容，并在灯神挑战界面进行预设阵容调整后挑战一次。后续通过账号设置中的"灯神预设阵容"选择阵容，再勾选对应势力进行挑战。
                  </div>
                  <div style="margin-bottom: 14px;">
                    <div style="font-size: 14px; font-weight: 600; margin-bottom: 8px;">选择挑战势力</div>
                    <n-checkbox-group v-model:value="genieChallengeForm.genieIds">
                      <n-space>
                        <n-checkbox v-for="g in genieIdOptions" :key="g.value" :value="g.value" size="large">{{ g.label }}</n-checkbox>
                      </n-space>
                    </n-checkbox-group>
                    <n-alert v-if="genieChallengeForm.genieIds.length === 0" type="warning" size="small" style="margin-top: 8px;">
                      请至少勾选一个势力
                    </n-alert>
                  </div>
                  <div style="margin-bottom: 8px;">
                    <div style="font-size: 14px; font-weight: 600; margin-bottom: 8px;">每日挑战总次数上限</div>
                    <n-input-number v-model:value="genieChallengeForm.dailyLimit" :min="1" :max="99" style="width: 100%;" />
                  </div>
                  <div style="font-size: 12px; color: var(--text-secondary); margin-top: 10px;">
                    灯神玩法要求上阵 5 名该国武将。使用账号设置中的"灯神预设阵容"，所有势力共用该队（若与该国阵营不符服务器会拒绝）。从当前进度层开始逐层挑战，直到失败/通关/今日次数用尽（默认每日 10 次，魏蜀吴群共享）。
                  </div>
                  <div style="margin-top: 16px; display: flex; justify-content: flex-end; gap: 8px;">
                    <n-button size="small" @click="showGenieChallengeModal = false">取消</n-button>
                    <n-button
                      size="small"
                      type="primary"
                      :disabled="isRunning || selectedTokens.length === 0 || genieChallengeForm.genieIds.length === 0"
                      @click="startGenieChallengeModal"
                    >
                      开始挑战
                    </n-button>
                  </div>
                </div>
              </n-modal>

              <n-modal
                v-model:show="showDeepSeaChallengeModal"
                preset="card"
                title="🌊 深海挑战"
                style="width: 420px;"
                :mask-closable="false"
              >
                <div style="padding: 4px 2px;">
                  <div style="font-size: 12px; line-height: 1.6; color: #409eff; background: rgba(64,158,255,0.1); border: 1px solid rgba(64,158,255,0.35); border-radius: 4px; padding: 8px 10px; margin-bottom: 14px;">
                    深海灯神不限阵营，任意阵容均可挑战。请先在游戏内设置好深海阵容，后续通过账号设置中的"灯神预设阵容"选择该预设槽，将按此阵容逐层挑战深海（最高 10 层）。
                  </div>
                  <div style="margin-bottom: 8px;">
                    <div style="font-size: 14px; font-weight: 600; margin-bottom: 8px;">每周挑战次数上限（默认 10 次，每周一刷新）</div>
                    <n-input-number v-model:value="deepSeaChallengeForm.weeklyLimit" :min="1" :max="99" style="width: 100%;" />
                  </div>
                  <div style="font-size: 12px; color: var(--text-secondary); margin-top: 10px;">
                    使用账号设置中单独配置的"深海预设阵容"（阵容 1-6，与灯神预设阵容相互独立）挑战深海灯神（genieId=5）。从当前进度层开始逐层挑战，直到通关第 10 层 / 本周 10 次挑战次数用尽。
                  </div>
                  <div style="margin-top: 16px; display: flex; justify-content: flex-end; gap: 8px;">
                    <n-button size="small" @click="showDeepSeaChallengeModal = false">取消</n-button>
                    <n-button
                      size="small"
                      type="primary"
                      :disabled="isRunning || selectedTokens.length === 0"
                      @click="startDeepSeaChallengeModal"
                    >
                      开始挑战
                    </n-button>
                  </div>
                </div>
              </n-modal>
</template>

<script setup>
/**
 * 副本（dungeon）—— 批量日常页「批量功能」按钮区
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
  batchSummerWarOrder,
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
  ismengjingActivityOpen,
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
