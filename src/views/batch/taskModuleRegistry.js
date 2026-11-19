/**
 * 任务模块注册表：任务函数名 -> 所属任务模块。
 *
 * 批量日常页把 12 个任务模块（tasksHangUp / tasksBottle / ... ）改为按需懒加载后，
 * 模块未加载时无法得知其导出了哪些任务函数，而定时任务与「整模块展开」的
 * taskFunctionMap 又必须枚举到全部函数名，因此需要这份静态清单。
 *
 * 本文件由脚本从各 createTasksXxx 的 return 对象提取生成（共 119 个函数），
 * 覆盖主页面 109 个解构引用与全部定时任务注册名，校验无缺失。
 */
export const TASK_MODULE_KEYS = {
  hangUp: ["claimHangUpRewards", "batchAddHangUpTime", "batchStudy", "batchStudyClaimReward", "batchclubsign", "batchLegionSignup", "batchClubSignup", "batchAirdropChallenge", "batchAirdropClaim", "batchPayloadSignup", "batchSignup", "batchWarGuessCheer", "batchHangUpUpgrade"],
  bottle: ["resetBottles", "batchlingguanzi"],
  tower: ["climbTower", "climbWeirdTower", "batchClaimFreeEnergy", "skinChallenge", "skinTreasure", "newSkinChallenge", "newSkinTreasure", "anniversaryActivity", "batchSummerWarOrder", "batchUseItems", "batchMergeItems"],
  film: ["filmClaim", "filmShopConfig"],
  saltField: ["batchSaltFieldDig", "batchSaltFieldLineup", "saltFieldDigForToken", "inSaltFieldWindow"],
  club: ["batchclubsign", "legion_storebuygoods", "legionStoreBuySkinCoins", "legionBuyBanDianDan", "batchLegionSignup", "batchPayloadSignup", "batchWarDeployEnter", "batchWarEnterOnly", "batchCampChallenge"],
  xuanwu: ["batchXuanwuClaim", "batchXuanwuShopBuy"],
  item: ["batchOpenBox", "batchOpenBoxByPoints", "batchOpenDiamondBox", "batchOpenFragmentPacks", "batchClaimBoxWeeklyRewards", "batchClaimBoxPointReward", "batchFish", "batchRecruit", "batchHeroUpgrade", "batchBookUpgrade", "batchBookBatchUpgrade", "batchFishUpgrade", "batchClaimStarRewards", "batchClaimPeachTasks", "batchGenieSweep", "heroFourSaintsUpgrade", "batchConsumeActivity", "batchClaimConsumeRewards", "batchAutumnUseItem", "batchClaimCdkReward", "batchUseActivityItem", "batchActivityExchange", "batchClaimApexRewards", "batchCollectionActivate", "batchPushMap"],
  dungeon: ["batchmengjing", "batchBuyDreamItems", "batchGenieChallenge", "batchDeepSeaChallenge"],
  arena: ["batcharenafight", "batchTopUpFish", "batchTopUpArena"],
  store: ["legion_storebuygoods", "legionStoreBuySkinCoins", "store_purchase", "manual_buy", "collection_exchange", "charge_claimaddup_rewards", "collection_claimfreereward", "weekly_market_free_gift", "claim_recruit_welfare", "claim_weird_tower_all", "claim_weird_tower_pass", "use_spotted_egg", "claim_pet_book", "batch_pet_merge", "egg_merge_cycle", "batch_pet_upgrade", "store_buy_selectable", "batchCollectionExchange", "gacha_drawreward", "legion_buy_red_jade", "legion_buy_spotted_egg", "salt_crystal_shop_buy", "saltCrystalShopConfig", "apex_buy", "apexShopConfig", "salt_ingot_shop_buy", "saltIngotShopConfig", "star_drawturntable", "batch_star_challenge", "nightmare_draw_lottery", "nightmare_claim_book_reward", "nightmare_take_kill_award", "pkroom_appoint", "claim_guess_coin", "legion_buy_store_items", "weeklyMarketBuy", "batch_mail_claim_and_cleanup", "batchSaltCupBet", "getSaltCupBetInfo", "batchApexGuess", "batchApexGuessClaim", "batchSaltRoadCheer"],
  legacy: ["batchLegacyClaim", "batchLegacyHangup", "batchLegacyGiftSendEnhanced", "batchLegacyGiftReceive", "batchLegacyClaimGiftTask"],
};

export const ALL_TASK_KEYS = Object.values(TASK_MODULE_KEYS).flat();
