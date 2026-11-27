/**
 * XYZW WebSocket 客户端
 * 基于 readable-xyzw-ws.js 重构，适配本项目架构
 */

import { $CacheManager } from "@/stores/cache";
import { g_utils } from "./bonProtocol.js";
import { gameLogger, wsLogger } from "./logger.js";

/**
 * 错误码映射表
 * 用于将服务器返回的错误码转换为可读的错误描述
 */
const errorCodeMap = {
  700010: "任务未达成完成条件",
  1400010: "没有购买该月卡,不能领取每日奖励",
  12000116: "已领取",
  3300060: "扫荡条件不满足",
  1300050: "请修改您的采购次数",
  13000020: "当前还未到时间无法进行挑战",
  13000030: "当前营地未报名，无法挑战，请先执行营地报名",
  13000090: "无法挑战，已完成3次击败挑战",
  13000150: "攻营令旗数量不足无法升级",
  200020: "出了点小问题，请尝试重启游戏解决～",
  200160: "模块未开启",
  7500140: "请先输入密码",
  7500100: "密码输入错误",
  7500120: "密码输入错误次数已达上限",
  200400: "操作太快，请稍后再试",
  400340: "服务器内部错误，请稍后重试",
  200760: "您当前看到的界面已发生变化，请重新登录",
  2300190: "今天已经签到过了",
  2300370: "俱乐部商品购买数量超出上限",
  400000: "已上限",
  1500020: "能量不足",
  2300070: "未加入俱乐部",
  3500020: "没有可领取的奖励",
  12000030: "发车频率过高，请稍后重试",
  12800050: "不在助威时间内",
12000050: "今日发车次数已达上限",
  12000060: "不在发车时间内",
  400190: "没有可领取的签到奖励",
  400180: "没有可领取的鱼竿",
  1000020: "今天已经领取过奖励了",
  3300050: "购买数量超出限制",
  700020: "已经领取过这个任务",
  12400000: "挂机奖励领取过于频繁",
  2300250: "俱乐部BOSS今日攻打次数已用完",
  2300280: "已报名，无法重复报名",
  400010: "物品数量不足",
  7900023: "已达到使用次数上限",
  12300040: "没有空格子了",
  12300080: "未达到解锁条件",
  200330: "无效的ID",
  1500040: "上座塔的奖励未领取",
  1500010: "已经全部通关",
  7300232: "暂无可预约的直播",
  3000280: "已领取过100金砖奖励",
  200370: "已领取完累抽奖励",
  7100020: "房间状态异常或成员已在此房间",
  7100022: "当前账号已加入其他房间",
  7100140: "限流中，等待恢复即可",
  12800030: "当前时间无法竞猜",
  12800040: "已参与竞猜，无需重复参与",
  3200010: "档位未达标无法领取",
  3200020: "已领取消耗道具",
  [-10006]: "当前未满足无法领取",
  1100010: "道具已领取",
};

// 事件节流定义表，根据实际需要调整命令和节流时间
const CmdDebounceMap = {
  role_getroleinfo: 1000,
  system_claimhangupreward: 1000,
  system_getdatabundlever: 1000,
};

/** 为日志生成安全的 body 预览，避免控制台再次解析原始对象 */
const formatBodyForLog = (body) => {
  if (!body)
    return "";

  if (body instanceof Uint8Array) {
    return `[BON:${body.length}b]`;
  }

  if (Array.isArray(body)) {
    return `[Array:${body.length}]`;
  }

  if (typeof body === "object") {
    const isNumericObject = Object.keys(body).every(
      (key) => !Number.isNaN(Number.parseInt(key)),
    );
    if (isNumericObject) {
      return `[BON:Object:${Object.keys(body).length}]`;
    }
    try {
      return JSON.stringify(body);
    } catch {
      return "[Object]";
    }
  }

  return String(body);
};

/**
 * 命令注册器：保存每个 cmd 的默认体，发送时与 params 合并
 */
export class CommandRegistry {
  constructor(encoder, enc) {
    this.encoder = encoder;
    this.enc = enc;
    this.commands = new Map();
  }

  /** 注册命令 */
  register(cmd, defaultBody = {}) {
    this.commands.set(cmd, (ack = 0, seq = 0, params = {}) => ({
      cmd,
      ack,
      seq,
      time: Date.now(),
      body: this.encoder?.bon?.encode
        ? this.encoder.bon.encode({ ...defaultBody, ...params })
        : { ...defaultBody, ...params },
    }));
    return this;
  }

  /** 特例：系统心跳的 ack 用的是 "_sys/ack" */
  registerHeartbeat() {
    this.commands.set("heart_beat", (ack, seq) => ({
      cmd: "_sys/ack",
      ack,
      seq,
      time: Date.now(),
      body: {},
    }));
    return this;
  }

  /** 生成最终可发送的二进制 */
  encodePacket(raw) {
    if (this.encoder?.encode && this.enc) {
      // 使用加密编码
      return this.encoder.encode(raw, this.enc);
    } else {
      // 降级到JSON字符串
      return JSON.stringify(raw);
    }
  }

  /** 构造报文 */
  build(cmd, ack, seq, params) {
    const fn = this.commands.get(cmd);
    if (!fn)
      throw new Error(`Unknown cmd: ${cmd}`);
    return fn(ack, seq, params);
  }
}

/** 预注册游戏命令 */
export function registerDefaultCommands(reg) {
  const registry = reg
    .registerHeartbeat()
    // 角色/系统
    .register("role_getroleinfo", {
      clientVersion: "2.10.3-f10a39eaa0c409f4-wx",
      inviteUid: 0,
      platform: "hortor",
      platformExt: "mix",
      scene: "",
    })
    .register("system_getdatabundlever", { isAudit: false })
    .register("system_buygold", { buyNum: 1 })
    .register("system_buyitem", { itemId: 0, buyNum: 1 })
    .register("system_claimhangupreward")
    .register("system_hangupupgrade", { upgradeNum: 1 })
    .register("system_signinreward")
    .register("system_mysharecallback", { isSkipShareCard: true, type: 2 })
    .register("system_custom", { key: "", value: 0 })
    .register("system_claimcdkreward") // 兑换码领取

    // 任务相关
    .register("task_claimdailypoint", { taskId: 1 })
    .register("task_claimdailyreward", { rewardId: 0 })
    .register("task_claimweekreward", { rewardId: 0 })

    // 好友/招募
    .register("friend_batch", { friendId: 0 })
    .register("hero_recruit", {
      byClub: false,
      recruitNumber: 1,
      recruitType: 3,
    })
    .register("item_openbox", { itemId: 2001, number: 10 })
    .register("item_batchclaimboxpointreward")
    .register("item_openpack")
    .register("rank_getserverrank")

    // 钻石宝箱
    .register("item_openbox", { itemId: 2005, number: 10 })

    // 竞技场
    .register("arena_startarea")
    .register("fight_startlevel") // 获取 battleVersion
    .register("arena_getareatarget", { refresh: false })
    .register("arena_getarearank")

    // 商店
    .register("store_goodslist", { storeId: 1 })
    .register("store_buy", { goodsId: 1 })
    .register("store_purchase") // 一键黑市采购（无默认参数，执行采购清单）
    .register("store_getpurchase")
    .register("store_setpurchase")
    .register("store_refresh", { storeId: 1 })
    .register("activity_buystoregoods")
    .register("activity_claimrolluppack")
    .register("activity_claimredquenchreward")
    .register("activity_claimtaskreward") // 领取消耗活动任务奖励
    // 逐鹿竞技大厅相关
    .register("apex_getroleinfo") // 获取竞技大厅角色信息 (助威币数量)
    .register("apex_getvotelist", {}) // 获取可助威的俱乐部列表
    .register("apex_vote", { teamId: "A00000000", groupId: 1, round: 1, voteCnt: 1 }) // 对指定队伍进行助威
    .register("apex_getguesslist") // 获取逐鹿盐山竞猜对阵列表
    .register("apex_guess") // 逐鹿盐山竞猜（押队伍）
    .register("apex_guessclaim") // 领取逐鹿盐山竞猜奖励
    .register("apex_buy", { shopId: 1, buyCnt: 1 }) // 逐鹿商店购买
    .register("activity_claimtaskreward")
    .register("activity_commonbuygoods", { goodsId: 26061941, num: 1 }) // 领取消耗活动免费道具
    // 玄武活动（战令）相关：
    // activity_commonbuygoods 已注册，玄武免费抽奖只是 goodsId 不同（26091941），由调用方传参，不覆盖默认体
    .register("activity_claimsignreward", { activityId: 2609195, patchDay: 0 }) // 玄武活动-领取7天奖励
    .register("activity_lottery", { times: 1 }) // 玄武赐福抽奖（重复抽取直到报错停止）
    .register("activity_warordertaskclaim", { actId: 2609191 }) // 玄武活动-领取每日/本期任务奖励
    .register("activity_warorderrewardclaim", { actId: 2609191 }) // 玄武活动-领取通行证奖励（最后一步）
    .register("activity_claimlotterycumulative", { id: 1 }) // 玄武活动-领取累抽奖励（累计抽奖次数达标奖励）
    .register("activity_claimweekactreward") // 宝箱周任务达标奖励
    .register("activity_claimweekactreward", { typ: 2, selectRewardsMap: { "0": 1 } }) // 万能红将碎片
    .register("activity_claimweekactreward", { typ: 2, selectRewardsMap: { "1": 1 } }) // 梦魇晶石
    .register("activity_claimweekactreward", { typ: 2, selectRewardsMap: { "2": 1 } }) // 精铁
    .register("activity_claimweekactreward", { typ: 2, selectRewardsMap: { "3": 1 } }) // 进阶石
    .register("activity_claimweekactreward", { typ: 2, selectRewardsMap: { "4": 1 } }) // 扳手
    .register("activity_claimweekactreward", { typ: 2, selectRewardsMap: { "5": 1 } }) // 珍珠

    .register("item_openpack") // 砸金蛋
    .register("item_openbox")
    .register("item_batchclaimboxpointreward") // 领取积分值宝箱奖励
    .register("item_consume", { itemId: 1008, quantity: 10 }) // 火把等消耗道具
    .register("activity_exchange") // 消耗活动兑换商店购买
    .register("activity_claimmilestone") // 消耗活动领取里程碑进度奖励
    // 胶卷活动（相片）：默认体为抓包值，调用方会按当天推导出的 activityId 覆盖
    .register("activity_photo", { activityId: 2610168, num: 10, pieceId: 11 }) // 放入胶卷（消耗胶卷 5290）
    .register("activity_claimphotoreward", { activityId: 2610168, pieceId: 11 }) // 出片领奖（产出满天星 5293）
    .register("autumn_useitem") // 挥鼓助威消耗
    .register("collection_exchange") // 图鉴积分珍宝阁商店购买

    // 折扣
    .register("discount_getdiscountinfo")
    .register("discount_claimreward")

    // 卡片（周卡/月卡/终身卡）
    .register("card_claimreward", { cardId: 4001 })
    .register("card_claimreward", { cardId: 4002 })
    .register("card_claimreward", { cardId: 4003 })

    // 军团
    .register("legion_getinfo")
    .register("legion_signin")
    .register("legion_getwarrank")
    .register("legionwar_getdetails")
    .register("legion_storebuygoods")
    .register("legion_storegoodslist")
    .register("legion_kickout")
    .register("legion_applylist")
    .register("legion_approveapply")
    .register("legion_refuseapply")
    .register("legion_agree")
    .register("legion_ignore")

    .register("legion_getinfobyid")
    .register("legion_getarearank")
    .register("saltroad_getsaltroadwartotalrank")
    .register("legionwar_getgoldmonthwarrank")
    .register("legionwar_getmajoreventslist")
    .register("legion_claimwarrankreward")
    .register("legion_getopponent")
    .register("legion_getbattlefield")
    .register("legion_claimpayloadtask")
    .register("legion_claimpayloadtaskprogress")
    .register("saltroad_getwartype")
    .register("saltroad_getsaltroadwargrouprank")
    // 天宫助威（盐道淘汰赛）
    .register("saltroad_getoutopponent", { phase: "" }) // 获取天宫助威对阵列表，phase 为日期代码如"260718"
    .register("saltroad_outcheer", { legionId: 0 }) // 天宫助威（使用军团 ID）
    .register("league_getbattlefield")
    .register("league_getgroupopponent")

    // 邮件
    .register("mail_getlist", { category: [0, 4, 5], lastId: 0, size: 60 })
    .register("mail_claimallattachment", { category: 0 })
    .register("mail_changestate", { mailId: 0, state: 2 })
    .register("mail_deleteallunreceivedwithcategory", { category: 0 })
    .register("mail_getmtlinfo")
    .register("mail_getmtlshortinfo")

    // 学习问答
    .register("study_startgame")
    .register("study_answer")
    .register("study_claimreward", { rewardId: 1 })

    // 战斗相关
    .register("fight_starttower")
    .register("fight_startboss")
    .register("fight_startlegionboss")
    .register("fight_startdungeon")
    .register("fight_startpvp")
    .register("fight_calcleveltime") // 推图-计算关卡战斗时间
    .register("fight_level") // 推图-执行关卡战斗

    // 怪异咸将塔
    .register("evotower_getinfo")
    .register("evotower_fight")
    .register("evotower_getlegionjoinmembers")
    .register("evotower_readyfight")
    .register("evotower_claimreward")
    .register("evotower_claimtask", { taskId: 1 })
    .register("evotower_claimlegiontask", { taskId: 4 })
    .register("evotower_claimlegionprivilege")
    .register("evotower_buyenergy", { energy: 10 }) // 购买小鱼干，每次10个
    .register("activity_battlepassrewardclaim", { battlePassId: 1003 })
    // 宠物图鉴
    .register("pet_activatebook", { petId: 101 })
    .register("pet_claimbookreward", { petId: 101 })
    .register("pet_openegg", { itemId: 37011 })
        .register("pet_merge", { fromSlotUId: { slot: 1, uId: "" }, toSlotUId: { slot: 1, uId: "" }, inheritSlot: 0 })
        .register("pet_useexpitem", { slotUId: { slot: -1, uId: "" }, isOneClick: true })
    .register("mergebox_getinfo")
    .register("mergebox_claimfreeenergy")
    .register("mergebox_openbox")
    .register("mergebox_automergeitem", { actType: 1 })
    .register("mergebox_mergeitem", { actType: 1 })
    .register("mergebox_claimcostprogress", { actType: 1 })
    .register("mergebox_claimmergeprogress", { actType: 1 })
    .register("evotower_claimtask", { taskId: 1 })

    // 瓶子机器人
    .register("bottlehelper_claim")
    .register("bottlehelper_start", { bottleType: -1 })
    .register("bottlehelper_stop", { bottleType: -1 })

    // 军团匹配和签到
    .register("legionmatch_rolesignup")
    .register("legion_signin")
    .register("legion_signup") // 盐场报名
    .register("club_signup") // 营地报名
    .register("club_attackmonster", { useItem: false }) // 营地空投挑战（攻击营地怪物）
    .register("club_taskclaim") // 营地奖励领取（confId：1=挑战次数/5-7区域1通关普通/困难/炼狱/8-10区域2通关普通/困难/炼狱/11-13区域3通关普通/困难/炼狱；2~4无此任务不请求）
    .register("club_upgradelevel") // 营地声望升级（siege.level，升级消耗营地货币 41003）
    .register("club_claimlevelreward") // 营地声望等级奖励领取（siege.levelReward 记录已领等级）
    .register("club_getinfo") // 营地信息（空投挑战状态）
    .register("club_getgrouprank") // 营地小组排名（Club_GetGroupRankResp：rankList+selfRank）
    .register("club_gettargetteam", { targetId: 0 }) // 营地挑战：查看某防守者阵容
    .register("club_attack", { useItem: false }) // 营地挑战：挑战真人对手（nodeId/targetId/challengeCnt/failCnt/teamSetParams）
    .register("club_draw") // 篝火抽奖（营地抽奖；body 空，请求一次抽一次；每日次数用尽/活动未开放时服务端报错，循环抽到报错即停）仅由「营地奖励领取」勾选「篝火抽奖」时执行
    .register("legion_buypayloaditem") // 蟠桃提交铃铛
    .register("legion_payloadsignup") // 蟠桃报名
    // 蟠桃战场（Payload bf）操作：抓包字段见 _tmp_pantao2
    // 未注册时 registry.build 会抛 Unknown cmd，报文根本发不出去；用户改用手工裸发
    // 容易出现字段/编码不规范，被服务端判「客户端数据异常」，故按抓包补齐注册
    .register("payload_enterbf") // 进场：{ bfId }
    .register("payload_setbattleteam", { battleTeam: {}, lordWeaponId: 0, petUId: "" }) // 布阵
    .register("payload_startmarch") // 行军：{ bfId, carId, path:[{x,y}] }

    // 钓鱼
    .register("artifact_lottery", { lotteryNumber: 1, newFree: true, type: 1 })
    .register("artifact_exchange")

    // 灯神相关
    .register("genie_sweep", { genieId: 1 })
    .register("genie_buysweep")
    // 灯神挑战（魏1/蜀2/吴3/群4/深海5），阵容 battleTeam 为位置->武将ID映射；
    // 深海挑战同样走 fight_startgenie 且 genieId=5（role.genie[5] 记录深海进度，深海不限阵营、最多10层，敌方为 75xx 深海怪）；
    // 挑战前游戏端会调 hero_calcpowerbyteam 计算阵容战力（已在下文"队伍相关"区注册）
    .register("fight_startgenie", { genieId: 1, battleTeam: {}, lordWeaponId: 0, petUId: "" })

    // 礼包相关
    .register("discount_claimreward", { discountId: 1 })
    .register("collection_claimfreereward")
    .register("card_claimreward", { cardId: 1 })
    .register("gacha_drawreward", { isGroup: false, num: 1 })
    .register("gacha_claimstagereward", { stageId: 1 })

    // 爬塔相关
    .register("tower_getinfo")
    .register("tower_readyfight")
    .register("tower_claimreward")

    // 换皮闯关活动相关
    .register("activity_startactegame", { actId: 2605292 })
    .register("activity_actegamestageclaim", { actId: 2605292 })

    // 换皮寻宝发射（2026-10-16 抓包：循环发送 activity_maydaylottery { times: 1 }）
    // ⚠️ 未注册时 registry.build 会抛 Unknown cmd，报文根本发不出去
    .register("activity_maydaylottery", { times: 1 })

    // 周年庆换皮活动相关（2026-10-16 抓包：activity_commonbuygoods goodsId=26101661；
    // common_claimtotalreward activityId=2610167, configId=261016701；celebrate_sign / celebrate_claimpersonal idList / celebrate_share id）
    // ⚠️ 未注册时 registry.build 会抛 Unknown cmd，报文根本发不出去（活动奖励领取会静默失败）
    .register("common_claimtotalreward") // 累计奖励领取 { activityId, configId }
    .register("celebrate_sign") // 生日祝福签到 {}
    .register("celebrate_getcelebrateinfo") // 生日祝福信息（响应 signCelebrate.personalClaimMap / fullServerClaimMap）
    .register("celebrate_claimpersonal") // 生日祝福个人奖励 { idList }
    .register("celebrate_claimfullserver") // 生日祝福全服达标奖励 { idList }
    .register("linkcard_readcard") // 生日卡/联动卡标记已读 { cardId, readNum }
    .register("celebrate_share") // 生日祝福分享 { id }

    // 队伍相关
    .register("presetteam_getinfo")
    .register("presetteam_setteam")
    .register("presetteam_saveteam", { teamId: 1 })
    .register("role_gettargetteam")
    .register("hero_exchange")
    .register("hero_gointobattle")
    .register("hero_gobackbattle")
    .register("artifact_load")
    .register("artifact_unload")
    .register("lordweapon_changedefaultweapon")
    .register("pearl_replaceskill")
    .register("pearl_exchangeskill")
    .register("pearl_unloadskill")
    // 灵贝（鱼珠）洗练：随机词条 / 装配待选 / 确认放弃
    .register("pearl_quench")
    .register("pearl_replace")
    .register("pearl_confirm")

    // 武将升级相关
    .register("hero_heroupgradelevel") // 武将升级
    .register("hero_heroupgradeorder") // 武将进阶
    .register("hero_rebirth") // 武将重新birth

    // 装备/淬炼/赐福相关
    .register("equipment_changequench") // 淬炼翻面
    .register("equipment_cancelenchant") // 取消赐福
    .register("equipment_enchant") // 应用赐福

    // 军团科技/宠物/水晶
    .register("legion_research") // 军团科技研究
    .register("legion_resetresearch") // 重置军团科技
    .register("pet_load") // 切换宠物
    .register("trump_change") // 水晶（玩具翻面）

    // 英雄四圣升级相关
    .register("hb_quench") // 蓝玉升级
    .register("hb_upgradeorder") // 红玉升级

    // 升星相关
    .register("hero_heroupgradestar")
    .register("book_upgrade")
    .register("book_upgradeartifact")
    .register("artifact_upgradestar")
    .register("book_claimpointreward")
    .register("book_batchupgrade") // 图鉴按阵营批量升星（club: 1魏/2蜀/3吴/4群雄）

    // 排名相关
    .register("rank_getroleinfo")

    // 梦魇相关
    .register("nightmare_getroleinfo")
    .register("nightmare_getroominfo")
    .register("nightmare_fight")
    .register("nightmare_leadercomplete")
    .register("nightmare_dismiss", { roomId: 0 })
    .register("nightmare_restore", { roomId: 0, roleId: 0 })
    .register("nightmare_fullrage", { roomId: 0, targetRoleId: 0 })
    .register("nightmare_clickturntable")
    .register("nightmare_claimweekreward")
    .register("nightmare_claimturnrewardtimes")
    .register("nightmare_claimbook")
    .register("nightmare_takekillaward", { monsterId: 0 })
    .register("activity_battlepassrewardclaim")
    .register("nmext_getinfo")
    .register("nmext_drawturntable", { itemId: 36997 })
    .register("nmext_claimstarreward")
    .register("nmext_startboss", { bossId: 1, battleTeam: [], lordWeaponId: 8, presetTeamType: 101, petUId: "" })
    .register("presetteam_typegetinfo", { types: [101] })
    .register("presetteam_typecalcpowerbyteam", { typ: 101, battleTeam: [], lordWeaponId: 8, petUId: "" })
    .register("presetteam_typesetteam", { typ: 101, battleTeam: [], lordWeaponId: 8 })
    .register("hero_calcpowerbyteam", { battleTeam: [], lordWeaponId: 8 })
    .register("dungeon_selecthero")
    .register("bosstower_gethelprank")
    .register("dungeon_buymerchant")
    .register("dungeon_reward")
    .register("dungeon_next")
    .register("dungeon_reset")
    // 活动/任务
    .register("activity_get")
    // 战令/通行证活动信息（暑期战令换皮：读 complete / taskClaimed / rewardClaimed 权威状态）
    .register("activity_warorderget")
    // 抽奖活动信息（累计抽奖次数、已领累抽档位 cumulativeClaimedMap）
    .register("activity_getlotteryinfo")
    .register("activity_recyclewarorderrewardclaim")
    .register("charge_claimaddup", { id: 1 })
    .register("legion_getpayloadtask")
    .register("legion_getpayloadkillrecord")
    .register("legion_getpayloadbf")
    .register("legion_getpayloadrecord")
    .register("warguess_getrank")
    .register("warguess_startguess")
    .register("warguess_getguesscoinreward")
    .register("warguess_getguessinfo")
    .register("warguess_guessclaim", { guessId: 0, legionId: 0 })

    // 珍宝阁相关
    .register("collection_claimfreereward")
    .register("collection_goodslist")
    .register("collection_getinfo")
    .register("collection_activate", { poolType: 2, id: 0, isAll: false, seriesId: 0 })
    .register("collection_claimtotal")

    // 车辆相关
    .register("car_getrolecar")
    .register("car_refresh", { carId: 0 })
    .register("car_claim", { carId: 0 })
    .register("car_send", { carId: 0, helperId: 0, text: "" })
    .register("car_getmemberhelpingcnt")
    .register("car_getmemberrank")
    .register("car_research")
    .register("car_claimpartconsumereward")

    // 功法
    .register("legacy_getinfo")
    .register("legacy_beginhangup")
    .register("legacy_claimhangup")
    // 功法残卷赠送
    .register("legacy_gift_getlist")
    .register("legacy_gift_send", { recipientId: 0, itemId: 0, quantity: 0 })
    .register("legacy_gift_received")
    // 功法赠送任务奖励领取
    .register("legacy_claimgifttask", { id: 0 })
    // 安全密码验证
    .register("role_commitpassword", { password: "", passwordType: 1 })
    // 功法残卷发送
    .register("legacy_sendgift", { itemCnt: 0, legacyUIds: [], targetId: 0 })
    // 功法残卷批量接收：legacy_getgifts 查未接收列表，legacy_claimgift 的 id 为空表示一键领取全部
    .register("legacy_getgifts", { typ: 0, p: 1 })
    .register("legacy_claimgift", { id: "" })

    // 直播预约相关
    .register("pkroom_appoint")

    // 装备淬炼相关
    .register("equipment_confirm", {
      heroId: 0,
      part: 0,
      quenchId: 0,
      quenches: {},
    })
    .register("equipment_quench", {
      heroId: 0,
      part: 0,
      quenchId: 0,
      quenches: {},
      seed: 0,
      skipOrange: false,
    })
    // 快速开孔：单次消耗约5000白玉（quenchNum 默认50），需带当前孔位 quenches 与服务端 seed
    .register("equipment_quickquench", {
      heroId: 0,
      part: 0,
      quenchId: 0,
      quenches: {},
      quenchNum: 50,
      seed: 0,
    })
    .register("equipment_updatequenchlock", {
      heroId: 0,
      part: 0,
      slot: 0,
      isLocked: false,
    })

    // 咸王宝库
    .register("matchteam_getroleteaminfo")
    .register("matchteam_getteaminfo")
    .register("matchteam_getrandteamlist")
    .register("matchteam_create")
    .register("matchteam_join")
    .register("matchteam_memberprepare")
    .register("matchteam_openteam")
    .register("matchteam_dismiss")
    .register("matchteam_leave")
    .register("matchteam_setleader")
    .register("matchteam_kick")
    .register("matchteam_lock")
    .register("matchteam_broadcast")
    .register("matchteam_channelinfo")
    .register("bosstower_getinfo")
    .register("bosstower_startboss")
    .register("bosstower_startbox")
    .register("discount_getdiscountinfo")

    // 换皮闯关相关
    .register("towers_getinfo")
    .register("towers_start")
    .register("towers_fight")

    // 竞技大厅（逐鹿盐山）
    .register("apex_taskclaim", { confId: 1 })

    // 咸鱼神杯
    .register("saltcup26_openstarpack", { packId: 5501, starId: 0, cnt: 1 })
    .register("SaltCup26_GetBetInfo")
    .register("saltcup26_placebet", { matchId: "", pick: 1 })

    // 发送游戏内消息
    .register("system_sendchatmessage");
  registry.commands.set(
    "fight_startareaarena",
    (ack = 0, seq = 0, params = {}) => {
      if (params?.targetId === undefined || params?.targetId === null) {
        throw new Error("fight_startareaarena requires targetId in params");
      }
      // battleVersion 由调用方通过 params 传入
      const payload = { ...params };
      const body = registry.encoder?.bon?.encode
        ? registry.encoder.bon.encode(payload)
        : payload;

      return {
        cmd: "fight_startareaarena",
        ack,
        seq,
        time: Date.now(),
        body,
      };
    },
  );

  registry.commands.set("fight_startpvp", (ack = 0, seq = 0, params = {}) => {
    // battleVersion 由调用方通过 params 传入
    const payload = { ...params };
    const body = registry.encoder?.bon?.encode
      ? registry.encoder.bon.encode(payload)
      : payload;

    return {
      cmd: "fight_startpvp",
      ack,
      seq,
      time: Date.now(),
      body,
    };
  });

  return registry;
}

/**
 * XYZW WebSocket 客户端
 */
export class XyzwWebSocketClient {
  constructor({ url, utils, heartbeatMs = 5000, idleTimeout = 5 * 60 * 1000 }) {
    this.url = url;
    this.utils = utils || g_utils;
    this.enc = this.utils?.getEnc ? this.utils.getEnc("auto") : undefined;
    // 僵死判定阈值：多久（ms）收不到任何入站报文才认为连接已死。
    // 之前用写死的 30s × 连续 6 次，在 5s 心跳下实际约 1 分钟就会主动断开，
    // 把「活着但空闲」的连接（后台挂机/保活/排队等待/长回合结算）误杀 → 表现为连接频繁失败重连
    this.idleTimeout = idleTimeout;

    this.socket = null;
    this.ack = 0;
    this.seq = 0;
    this.sendQueue = [];
    this.sendQueueTimer = null;
    this.heartbeatTimer = null;
    this.heartbeatInterval = heartbeatMs;
    this.sendCache = $CacheManager.getCache(this.url, { timeout: 1000 });

    this.dialogStatus = false;
    this.messageListener = null;
    this.showMsg = false;
    this.connected = false;
    this.isReconnecting = false; // 重连状态标志
    this.fatalError = false; // _sys/fatal 标记
    this.fatalReason = null; // _sys/fatal 错误原因
    this.lastHeartbeatAck = Date.now();  // 最后心跳响应时间
    this.heartbeatMissCount = 0;         // 连续心跳丢失计数

    // ✅ 握手超时看门狗：防止 TCP/TLS 握手静默丢包时状态永久停在 connecting
    //    默认 12 秒（浏览器侧 TCP+TLS 超时可达 30~130 秒，等它自己报错太久）
    this._connectTimer = null;
    this._connectTimeoutMs = Number(opts?.connectTimeoutMs) > 0 ? Number(opts.connectTimeoutMs) : 12000;

    // APK 入站诊断：启用后前 N 条入站报文会被捕获到控制台，
    // 用于在 APK 环境下定位“所有命令均超时”的根因
    this.debugInbound = false;
    this.debugInboundCount = 0;
    this.debugInboundMax = 20;

    this.promises = Object.create(null);
    this.registry = registerDefaultCommands(
      new CommandRegistry(this.utils, this.enc),
    );

    // WebSocket客户端初始化

    // 状态回调
    this.onConnect = null;
    this.onDisconnect = null;
    this.onError = null;
  }

  /** 初始化连接 */
  init() {
    wsLogger.info(`连接: ${this.url.split("?")[0]}`);

    // ✅ 握手超时看门狗（本次修复的核心）：
    //    原实现只挂 onopen/onmessage/onclose/onerror，没有任何计时器。
    //    当 TCP/TLS 握手被静默丢包（直连被墙、代理隧道上游卡住）时，
    //    浏览器可能几十秒甚至上百秒都不回调任何一个事件，
    //    于是 store 里的 status 永久停在 "connecting" ——
    //    用户看到卡片一直转圈、连接按钮 disabled、无法手动重试，只能刷新页面。
    //    这里给握手加硬超时：到点仍未 open 就主动 close 并上报错误，
    //    让状态机能继续走到 error/disconnected，从而触发刷新 Token / 重试。
    this._clearConnectTimer();
    this._connectTimer = setTimeout(() => {
      this._connectTimer = null;
      if (this.connected) return;
      const rs = this.socket ? this.socket.readyState : -1;
      if (rs === 1 /* OPEN */) return;
      wsLogger.error(`连接握手超时（${this._connectTimeoutMs}ms，readyState=${rs}），主动断开以便重试`);
      try { this.socket?.close(); } catch (_e) { /* ignore */ }
      // 主动上报：让 store 走 onError 分支把 status 置为 error
      if (this.onError) {
        this.onError(new Error(`连接握手超时（${Math.round(this._connectTimeoutMs / 1000)}秒）`));
      }
    }, this._connectTimeoutMs);

    this.socket = new WebSocket(this.url);
    // 与 WsAgent 一致：强制二进制消息以 ArrayBuffer 形式接收，
    // 避免 Android WebView 默认 blob 模式导致的异步解析差异
    this.socket.binaryType = "arraybuffer";
    // 记录该 socket 实例，便于回调里判断「事件是否属于当前 socket」
    const _sock = this.socket;

    this.socket.onopen = () => {
      if (_sock !== this.socket) return; // 旧 socket 迟到事件，忽略
      this._clearConnectTimer();
      wsLogger.info("连接成功");
      this.connected = true;
      // 启动心跳机制
      this._setupHeartbeat();
      // 启动消息队列处理
      this._processQueueLoop();
      if (this.onConnect)
        this.onConnect();
    };

    this.socket.onmessage = (evt) => {
      // APK 入站诊断：捕获前 N 条原始入站报文
      if (this.debugInbound && this.debugInboundCount < this.debugInboundMax) {
        this.debugInboundCount++;
        const dataInfo = typeof evt.data === 'string'
          ? `string(len=${evt.data.length})`
          : evt.data instanceof ArrayBuffer
            ? `ArrayBuffer(${evt.data.byteLength}B)`
            : evt.data instanceof Blob
              ? `Blob(${evt.data.size}B)`
              : `${typeof evt.data}`;
        let preview = '';
        try {
          if (evt.data instanceof ArrayBuffer) {
            preview = `[${Array.from(new Uint8Array(evt.data, 0, Math.min(evt.data.byteLength, 32))).join(',')}]`;
          } else if (typeof evt.data === 'string') {
            preview = evt.data.substring(0, 60);
          }
        } catch (_e) {}
        console.warn(
          `[APK入站诊断 #${this.debugInboundCount}/${this.debugInboundMax}]`,
          dataInfo, 'preview:', preview,
          'pendingPromises:', Object.keys(this.promises).length,
        );
      }

      try {
        let packet;
        if (typeof evt.data === "string") {
          packet = JSON.parse(evt.data);
        } else if (evt.data instanceof ArrayBuffer) {
          // 二进制数据需要自动检测并解码
          packet = this.utils?.parse
            ? this.utils.parse(evt.data, "auto")
            : evt.data;

          // 移除特定命令的控制台直出日志，统一用 wsLogger/gameLogger 控制
        } else if (evt.data instanceof Blob) {
          // 处理Blob数据
          // 收到Blob数据
          evt.data.arrayBuffer().then((buffer) => {
            try {
              packet = this.utils?.parse
                ? this.utils.parse(buffer, "auto")
                : buffer;
              // Blob解析完成

              // 处理消息体解码（ProtoMsg会自动解码）
              if (packet instanceof Object && packet.rawData !== undefined) {
                gameLogger.verbose(
                  "ProtoMsg Blob消息，使用rawData:",
                  packet.rawData,
                );
              } else if (packet.body && this.shouldDecodeBody(packet.body)) {
                try {
                  if (this.utils && this.utils.bon && this.utils.bon.decode) {
                    // 转换body数据为Uint8Array
                    const bodyBytes = this.convertToUint8Array(packet.body);
                    if (bodyBytes) {
                      const decodedBody = this.utils.bon.decode(bodyBytes);
                      gameLogger.debug(
                        "BON Blob解码成功:",
                        packet.cmd,
                        decodedBody,
                      );
                      // 不修改packet.body，而是创建一个新的属性存储解码后的数据
                      packet.decodedBody = decodedBody;
                    }
                  } else {
                    gameLogger.warn("BON解码器不可用 (Blob)");
                  }
                } catch (error) {
                  gameLogger.error(
                    "BON Blob消息体解码失败:",
                    error.message,
                    packet.cmd,
                  );
                }
              }

              // 更新 ack 为服务端最新的 seq（若存在）
              const actualPacket = packet._raw || packet;
              const incomingSeq
                = typeof actualPacket?.seq === "number"
                  ? actualPacket.seq
                  : typeof packet?.seq === "number"
                    ? packet.seq
                    : undefined;
              if (typeof incomingSeq === "number" && incomingSeq >= 0) {
                this.ack = incomingSeq;
              }

              if (this.showMsg) {
                // 收到Blob消息
              }

              // 心跳响应更新：任意服务端消息都视为连接存活信号
              this.lastHeartbeatAck = Date.now();

              // 检查系统级致命/错误消息
              if (this._handleSystemMessage(packet)) return;

              // 回调处理
              if (this.messageListener) {
                this.messageListener(packet);
              }

              // Promise 响应处理
              this._handlePromiseResponse(packet);
            } catch (error) {
              gameLogger.error("Blob解析失败:", error.message);
            }
          });
          return; // 异步处理，直接返回
        } else {
          gameLogger.warn("未知数据类型:", typeof evt.data, evt.data);
          packet = evt.data;
        }

        if (this.showMsg) {
          gameLogger.verbose("收到消息:", packet);
        }

        // 心跳响应更新：任意服务端消息都视为连接存活信号
        this.lastHeartbeatAck = Date.now();

        // 处理消息体解码（ProtoMsg会自动解码）
        if (packet instanceof Object && packet.rawData !== undefined) {
          gameLogger.verbose("ProtoMsg消息，使用rawData:", packet.rawData);
        } else {
          // 处理可能存在_raw包装的情况
          const actualPacket = packet._raw || packet;

          // 更新 ack 为服务端最新的 seq（若存在）
          const incomingSeq
            = typeof actualPacket.seq === "number"
              ? actualPacket.seq
              : typeof packet.seq === "number"
                ? packet.seq
                : undefined;
          if (typeof incomingSeq === "number" && incomingSeq >= 0) {
            this.ack = incomingSeq;
          }

          if (actualPacket.body && this.shouldDecodeBody(actualPacket.body)) {
            try {
              if (this.utils && this.utils.bon && this.utils.bon.decode) {
                // 转换body数据为Uint8Array
                const bodyBytes = this.convertToUint8Array(actualPacket.body);
                if (bodyBytes) {
                  const decodedBody = this.utils.bon.decode(bodyBytes);
                  gameLogger.debug(
                    "BON解码成功:",
                    actualPacket.cmd || packet.cmd,
                    decodedBody,
                  );
                  // 将解码后的数据存储到原始packet中
                  packet.decodedBody = decodedBody;
                  // 如果有_raw结构，也存储到_raw中
                  if (packet._raw) {
                    packet._raw.decodedBody = decodedBody;
                  }
                }
              } else {
                gameLogger.warn("BON解码器不可用");
              }
            } catch (error) {
              gameLogger.error(
                "BON消息体解码失败:",
                error.message,
                actualPacket.cmd || packet.cmd,
              );
            }
          }
        }

        // 检查系统级致命/错误消息
        if (this._handleSystemMessage(packet)) return;

        // 回调处理
        if (this.messageListener) {
          this.messageListener(packet);
        }

        // Promise 响应处理
        this._handlePromiseResponse(packet);
      } catch (error) {
        gameLogger.error("消息处理失败:", error.message);
      }
    };

    this.socket.onclose = (evt) => {
      wsLogger.info(`WebSocket 连接关闭: ${evt.code} ${evt.reason || ""}`);
      wsLogger.debug("关闭详情:", {
        code: evt.code,
        reason: evt.reason || "未提供原因",
        wasClean: evt.wasClean,
        timestamp: new Date().toISOString(),
      });
      this.connected = false;
      this._clearTimers();
      if (this.onDisconnect)
        this.onDisconnect(evt);
      if (this.sendCache) {
        $CacheManager.delCache(this.url);
      }
    };

    this.socket.onerror = (error) => {
      // 浏览器安全限制：onerror事件不会提供详细错误信息
      // 需要结合onclose事件的code来判断具体原因
      wsLogger.warn("WebSocket 错误事件触发（详情请查看关闭事件）");
      this.connected = false;
      this._clearTimers();
      if (this.onError)
        this.onError(error);
    };
  }

  /** 注册消息回调 */
  setMessageListener(fn) {
    this.messageListener = fn;
  }

  /** 控制台消息开关 */
  setShowMsg(val) {
    this.showMsg = !!val;
  }

  /** 判断是否需要解码body */
  shouldDecodeBody(body) {
    if (!body)
      return false;

    // Uint8Array或Array格式
    if (body instanceof Uint8Array || Array.isArray(body)) {
      return true;
    }

    // 对象格式的数字数组（从图片中看到的格式）
    if (typeof body === "object" && body.constructor === Object) {
      // 检查是否是数字键的对象（例如 {"0": 8, "1": 2, ...}）
      const keys = Object.keys(body);
      return keys.length > 0 && keys.every((key) => !isNaN(Number.parseInt(key)));
    }

    return false;
  }

  /** 转换body为Uint8Array */
  convertToUint8Array(body) {
    if (!body)
      return null;

    if (body instanceof Uint8Array) {
      return body;
    }

    if (Array.isArray(body)) {
      return new Uint8Array(body);
    }

    // 对象格式的数字数组转换为Uint8Array
    if (typeof body === "object" && body.constructor === Object) {
      const keys = Object.keys(body)
        .map((k) => Number.parseInt(k))
        .sort((a, b) => a - b);
      if (keys.length > 0) {
        const maxIndex = Math.max(...keys);
        const arr = new Array(maxIndex + 1).fill(0);
        for (const [key, value] of Object.entries(body)) {
          const index = Number.parseInt(key);
          if (!isNaN(index) && typeof value === "number") {
            arr[index] = value;
          }
        }
        gameLogger.debug("转换对象格式body为Uint8Array:", arr.length, "bytes");
        return new Uint8Array(arr);
      }
    }

    return null;
  }

  /** 尝试为日志解码BON体，成功返回对象 */
  decodeBodyForLog(body) {
    if (!body)
      return null;
    const decoder = this.utils?.bon?.decode;
    if (typeof decoder !== "function")
      return null;

    let bytes = null;
    if (body instanceof Uint8Array) {
      bytes = body;
    } else if (Array.isArray(body)) {
      bytes = new Uint8Array(body);
    } else if (this.shouldDecodeBody(body)) {
      bytes = this.convertToUint8Array(body);
    }

    if (!bytes)
      return null;

    try {
      return decoder(bytes);
    } catch (error) {
      gameLogger.warn("日志解析BON失败:", error.message);
      return null;
    }
  }

  /** 重连（防重复连接版本） */
  reconnect() {
    // 防止重复重连
    if (this.isReconnecting) {
      wsLogger.debug("重连已在进行中，跳过此次重连请求");
      return;
    }

    this.isReconnecting = true;
    wsLogger.info("开始WebSocket重连...");

    // 先断开现有连接
    this.disconnect();

    // 延迟重连，避免过于频繁
    setTimeout(() => {
      try {
        this.init();
      } finally {
        // 无论成功或失败都重置重连状态
        setTimeout(() => {
          this.isReconnecting = false;
        }, 2000); // 2秒后允许下次重连
      }
    }, 1000);
  }

  /** 断开连接 */
  disconnect() {
    if (this.socket) {
      this.socket.close();
      this.socket = null;
    }
    this.connected = false;
    this._clearTimers();
  }

  /** debounceSend */
  // 在 CmdDebounceMap 中的命令会被节流，
  // 避免短时间内重复发送同一命令导致服务器压力过大或逻辑错误
  // 例如 "role_getroleinfo" 这种频繁请求角色信息的命令就适合使用 debounceSend
  // 他会在第一次请求后缓存结果，在指定的 timeout 时间内如果再次请求同一命令，就直接返回缓存的结果，而不是再次发送请求
  async debounceSend(cmd, ...args) {
    if (CmdDebounceMap[cmd]) {
      gameLogger.info(`Debounce 发送命令排期: ${cmd}`);
      return this.sendCache.get(
        cmd,
        async (c) => {
          gameLogger.info(`Debounce 发送命令执行: ${c}`);
          return await this.sendWithPromise(cmd, ...args);
        },
        {
          timeout: CmdDebounceMap[cmd],
        },
      );
    } else {
      return this.sendWithPromise(cmd, ...args);
    }
  }

  /** 发送消息 */
  send(cmd, params = {}, options = {}) {
    if (!this.connected) {
      wsLogger.warn(`WebSocket 未连接，消息已入队: ${cmd}`);
      // 防止频繁重连
      if (!this.dialogStatus && !this.isReconnecting) {
        this.dialogStatus = true;
        wsLogger.info("自动触发重连...");
        this.reconnect();
        setTimeout(() => {
          this.dialogStatus = false;
        }, 2000);
      }
    }

    // 移除特定命令的控制台直出日志，统一用 wsLogger 控制

    // 统一在入队时分配 seq，避免与 Promise 版本竞争导致重复
    const assignedSeq
      = options.seq !== undefined
        ? options.seq
        : cmd === "heart_beat"
          ? 0
          : ++this.seq;

    const task = {
      cmd,
      params,
      seq: assignedSeq,
      respKey: options.respKey || cmd,
      sleep: options.sleep || 0,
      onSent: options.onSent,
    };

    this.sendQueue.push(task);
    return task;
  }

  /** Promise 版发送 */
  sendWithPromise(cmd, params = {}, timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
      if (!this.connected && !this.socket) {
        return reject(new Error("WebSocket 连接已关闭"));
      }

      // 为此请求生成唯一的seq值
      const requestSeq = ++this.seq;

      // 设置 Promise 状态，使用seq作为键
      this.promises[requestSeq] = { resolve, reject, originalCmd: cmd };

      // 超时处理
      const timer = setTimeout(() => {
        delete this.promises[requestSeq];
        reject(new Error(`请求超时: ${cmd} (${timeoutMs}ms)`));
      }, timeoutMs);

      // 发送消息，直接传递seq
      this.send(cmd, params, {
        seq: requestSeq,
        onSent: () => {
          // 消息发送成功后，不要清除超时器，让它继续等待响应
          // 只有在收到响应或超时时才清除
        },
      });
    });
  }

  /** 发送心跳 */
  sendHeartbeat() {
    wsLogger.verbose("发送心跳消息");
    this.send("heart_beat", {}, { respKey: "_sys/ack" });
  }

  /** 获取角色信息 */
  getRoleInfo(params = {}) {
    return this.sendWithPromise("role_getroleinfo", params);
  }

  /** 获取数据版本 */
  getDataBundleVersion(params = {}) {
    return this.sendWithPromise("system_getdatabundlever", params);
  }

  /** 签到 */
  signIn() {
    return this.sendWithPromise("system_signinreward");
  }

  /** 挂机收益升级 */
  hangUpUpgrade(upgradeNum = 1) {
    return this.sendWithPromise("system_hangupupgrade", { upgradeNum });
  }

  /** 领取日常任务奖励 */
  claimDailyReward(rewardId = 0) {
    return this.sendWithPromise("task_claimdailyreward", { rewardId });
  }

  /** 领取积分值宝箱奖励 */
  claimBoxPointReward() {
    return this.sendWithPromise("item_batchclaimboxpointreward", {});
  }

  /** 领取宝箱周任务达标奖励 */
  claimBoxWeeklyTargetReward() {
    return this.sendWithPromise("activity_claimweekactreward", {
      typ: 2,
      selectRewardsMap: {},
    });
  }

  /** 领取招募周免费礼 */
  claimRecruitWeeklyGift() {
    return this.sendWithPromise("activity_buystoregoods", {
      activityId: 6,
      goodsIndex: 0,
      buyNum: 1,
    });
  }

  /** 领取黑市周免费礼 */
  claimMarketWeeklyGift() {
    return this.sendWithPromise("activity_buystoregoods", {
      activityId: 5,
      goodsIndex: 0,
      buyNum: 1,
    });
  }

  /** 领取宝箱周免费礼 */
  claimBoxWeeklyGift() {
    return this.sendWithPromise("activity_buystoregoods", {
      activityId: 7,
      goodsIndex: 0,
      buyNum: 1,
    });
  }

  /** 领取宝箱周锤子奖励 */
  claimBoxWeeklyHammerReward() {
    return this.sendWithPromise("activity_claimredquenchreward", {});
  }

  /** 领取周一免费礼 */
  claimMondayGift() {
    return this.sendWithPromise("activity_claimrolluppack", {
      id: 17,
    });
  }

  /** 砸金蛋（每次10个） */
  openGoldenEgg(number = 10) {
    return this.sendWithPromise("item_openpack", {
      itemId: 6001,
      number,
      index: 0,
    });
  }

  /** 领取所有周免费礼（依次领取） */
  async claimAllWeeklyGifts() {
    const results = {
      recruit: null,
      market: null,
      box: null,
      boxHammer: null,
      monday: null,
    };

    try {
      results.recruit = await this.claimRecruitWeeklyGift();
      await new Promise((resolve) => setTimeout(resolve, 300));

      results.market = await this.claimMarketWeeklyGift();
      await new Promise((resolve) => setTimeout(resolve, 300));

      results.box = await this.claimBoxWeeklyGift();
      await new Promise((resolve) => setTimeout(resolve, 300));

      results.boxHammer = await this.claimBoxWeeklyHammerReward();
      await new Promise((resolve) => setTimeout(resolve, 300));

      results.monday = await this.claimMondayGift();
    } catch (error) {
      console.error("领取周免费礼失败:", error);
      throw error;
    }

    return results;
  }

  /** 购买青铜宝箱（兜底用） */
  claimBronzeBox() {
    return this.sendWithPromise("store_buy", {
      goodsId: 1,
    });
  }

  /** 领取周卡奖励 */
  claimWeeklyCardReward() {
    return this.sendWithPromise("card_claimreward", {
      cardId: 4001,
    });
  }

  /** 领取月卡奖励 */
  claimMonthlyCardReward() {
    return this.sendWithPromise("card_claimreward", {
      cardId: 4002,
    });
  }

  /** 领取终身卡奖励 */
  claimLifetimeCardReward() {
    return this.sendWithPromise("card_claimreward", {
      cardId: 4003,
    });
  }

  /** 领取所有卡片奖励（周卡+月卡+终身卡） */
  async claimAllCardRewards() {
    const results = {
      weekly: null,
      monthly: null,
      lifetime: null,
    };

    try {
      results.weekly = await this.claimWeeklyCardReward();
      await new Promise((resolve) => setTimeout(resolve, 300));

      results.monthly = await this.claimMonthlyCardReward();
      await new Promise((resolve) => setTimeout(resolve, 300));

      results.lifetime = await this.claimLifetimeCardReward();
    } catch (error) {
      console.error("领取卡片奖励失败:", error);
      throw error;
    }

    return results;
  }

  /** =============== 内部方法 =============== */

  /** 设置心跳 */
  _setupHeartbeat() {
    // 重置心跳计数
    this.lastHeartbeatAck = Date.now();
    this.heartbeatMissCount = 0;

    // 延迟3秒后开始发送第一个心跳，避免连接刚建立就发送
    setTimeout(() => {
      if (this.connected && this.socket?.readyState === WebSocket.OPEN) {
        wsLogger.debug("开始发送首次心跳");
        this.sendHeartbeat();
      }
    }, 3000);

    // 设置定期心跳
    this.heartbeatTimer = setInterval(() => {
      if (this.connected && this.socket?.readyState === WebSocket.OPEN) {
        // 只有当「长时间（默认 5 分钟）完全没有任何入站报文」时才判定僵死并主动断开。
        // 不再用「30 秒阈值 + 连续 6 次」：本端心跳 5 秒一次，那相当于约 1 分钟无消息就自杀，
        // 而服务端自身的 heart_beat、任务间隙、后台挂机都可能静默更久，
        // 误杀后上层只看到「连接断了」→ 触发刷新 Token / 重连，表现为账号连接频繁失败。
        const timeSinceLastAck = Date.now() - this.lastHeartbeatAck;
        if (timeSinceLastAck > this.idleTimeout) {
          wsLogger.error(
            `已 ${Math.round(timeSinceLastAck / 1000)}s 未收到任何入站报文（阈值 ${Math.round(this.idleTimeout / 1000)}s），判定连接已死，主动断开`,
          );
          this.disconnect();
          // 重连由 tokenStore onDisconnect 回调或 pushMapRunner 循环统一处理
          return;
        }
        if (timeSinceLastAck > 30000) {
          // 仅诊断，不断开
          wsLogger.debug(`心跳等待中: 已 ${Math.round(timeSinceLastAck / 1000)}s 无入站报文`);
        }

        this.sendHeartbeat();
      } else {
        // ✅ 连接异常必须主动判死，不能只打日志：
        //    socket 已 CLOSED 但 onclose 未回调时（WebView 切后台、代理隧道半死、事件丢失），
        //    原实现只 warn 一句就返回，既不 disconnect 也不通知 store，
        //    于是 wsConnections[tokenId].status 永久停在 "connected"。
        //    发送侧因 status==="connected" 仍放行 → 实际 sendWithPromise 抛「连接已关闭」，
        //    用户看到「显示已连接但所有命令都失败」，只能刷新页面。
        //    这里连续 2 次（约 10 秒）检测到异常即主动断开，让上层走重连。
        this._abnormalHeartbeatCount = (this._abnormalHeartbeatCount || 0) + 1;
        wsLogger.warn(
          `心跳检查失败: 连接状态异常（readyState=${this.socket?.readyState}，连续 ${this._abnormalHeartbeatCount} 次）`,
        );
        if (this._abnormalHeartbeatCount >= 2) {
          this._abnormalHeartbeatCount = 0;
          wsLogger.error("连续检测到连接状态异常，主动断开以便重连");
          this.disconnect();
        }
      }
    }, this.heartbeatInterval);
  }

  /** 队列处理循环 */
  _processQueueLoop() {
    if (this.sendQueueTimer)
      clearInterval(this.sendQueueTimer);

    this.sendQueueTimer = setInterval(async () => {
      if (!this.sendQueue.length)
        return;
      if (!this.connected || this.socket?.readyState !== WebSocket.OPEN)
        return;

      const task = this.sendQueue.shift();
      if (!task)
        return;

      try {
        // 直接使用任务指定的 seq（已在入队时分配）
        const raw = this.registry.build(
          task.cmd,
          this.ack,
          task.seq,
          task.params,
        );

        // 发送前日志（仅标准五段）
        if (raw && raw.cmd !== "_sys/ack") {
          const decodedBody = this.decodeBodyForLog(raw.body);
          wsLogger.info("📤 发送报文", {
            cmd: raw.cmd,
            ack: raw.ack ?? 0,
            seq: raw.seq ?? 0,
            time: raw.time,
            body: decodedBody ?? formatBodyForLog(raw.body),
          });
        }

        // 自增逻辑已在入队时统一处理，这里不再修改 this.seq

        // 编码并发送
        const bin = this.registry.encodePacket(raw);
        this.socket?.send(bin);

        if (this.showMsg || task.cmd === "heart_beat") {
          wsLogger.wsMessage("local", task.cmd, false);
          if (this.showMsg) {
            wsLogger.verbose("原始数据:", raw);
            wsLogger.verbose("编码后数据:", bin);
            wsLogger.verbose(
              "编码类型:",
              typeof bin,
              bin instanceof Uint8Array ? "Uint8Array (加密)" : "String (明文)",
            );
            if (bin instanceof Uint8Array && bin.length > 0) {
              wsLogger.verbose(
                `加密验证: 前8字节 [${Array.from(bin.slice(0, 8)).join(", ")}]`,
              );
            }
          }
        }

        // 触发发送回调
        if (task.onSent) {
          try {
            const meta = {
              respKey: task.respKey,
              cmd: task.cmd,
              seq: raw?.seq ?? task.seq,
              ack: raw?.ack ?? this.ack,
              time: raw?.time ?? Date.now(),
            };
            task.onSent(meta);
          } catch (error) {
            wsLogger.warn("发送回调执行失败:", error);
          }
        }

        // 可选延时
        if (task.sleep)
          await sleep(task.sleep);
      } catch (error) {
        wsLogger.error(`发送消息失败: ${task.cmd}`, error);
      }
    }, 50);
  }

  /** 处理 Promise 响应 */
  _handlePromiseResponse(packet) {
    const debugCmd = typeof packet?.cmd === 'string' ? packet.cmd : '';
    const isMatchTeam = debugCmd.toLowerCase().includes('matchteam');

    // 优先使用resp字段进行响应匹配（新的正确方式）
    if (packet.resp !== undefined && packet.resp !== null && this.promises[packet.resp]) {
      if (isMatchTeam) {
        console.log(`[Promise匹配] resp=${packet.resp} 精确匹配成功 cmd=${debugCmd}`);
      }
      const promiseData = this.promises[packet.resp];
      delete this.promises[packet.resp];

      // 获取响应数据，优先使用 rawData（ProtoMsg 自动解码），然后 decodedBody（手动解码），最后 body
      const responseBody
        = packet.rawData !== undefined
          ? packet.rawData
          : packet.decodedBody !== undefined
            ? packet.decodedBody
            : packet.body;

      if (packet.code === 0 || packet.code === undefined) {
        promiseData.resolve(responseBody || packet);
      } else {
        // 获取错误描述
        const errorDesc
          = errorCodeMap[packet.code] || packet.hint || "未知错误";

        promiseData.reject(
          new Error(`服务器错误: ${packet.code} - ${errorDesc}`),
        );
      }
      return;
    }

    // resp字段存在但无匹配promise时，输出调试日志
    if (isMatchTeam && packet.resp !== undefined) {
      console.log(`[Promise匹配] resp=${packet.resp} 无匹配promise，回退cmd匹配 cmd=${debugCmd}, 等待中的promises:`, Object.keys(this.promises));
    }

    // 兼容旧的基于cmd名称的匹配方式（保留为向后兼容）
    const cmd = packet.cmd;
    if (!cmd)
      return;
    const respCmdKey = typeof cmd === "string" ? cmd.toLowerCase() : cmd;

    // 命令到响应的映射 - 处理响应命令与原始命令不匹配的情况
    const responseToCommandMap = {
      // 1:1 响应映射（优先级高）
      fight_startpvpresp: "fight_startpvp",
      fight_startlevelresp: "fight_startlevel", // 推图-开始关卡响应
      fight_calcleveltimeresp: "fight_calcleveltime", // 推图-计算战斗时间响应
      fight_levelresp: "fight_level", // 推图-执行关卡战斗响应
      activity_getresp: "activity_get",
      charge_claimaddupresp: "charge_claimaddup",
      collection_goodslistresp: "collection_goodslist",
      collection_claimfreerewardresp: "collection_claimfreereward",
      collectioninforesp: "collection_getinfo",
      collection_getinforesp: "collection_getinfo",
      collection_activateresp: "collection_activate",
      collection_claimtotalresp: "collection_claimtotal",
      legion_getarearankresp: "legion_getarearank",
      legionwar_getgoldmonthwarrankresp: "legionwar_getgoldmonthwarrank",
      nightmare_getroleinforesp: "nightmare_getroleinfo",
      nightmare_getroominforesp: "nightmare_getroominfo",
      nightmare_fightresp: "nightmare_fight",
      nightmare_leadercompleteresp: "nightmare_leadercomplete",
      nightmare_dismissresp: "nightmare_dismiss",
      nightmare_restoreresp: "nightmare_restore",
      nightmare_fullrageresp: "nightmare_fullrage",
      studyresp: "study_startgame",
      role_getroleinforesp: "role_getroleinfo",
      hero_recruitresp: "hero_recruit",
      friend_batchresp: "friend_batch",
      system_claimhanguprewardresp: "system_claimhangupreward",
      system_hangupupgraderesp: "system_hangupupgrade",
      system_claimcdkrewardresp: "system_claimcdkreward",
      item_openboxresp: ["item_openbox", "item_batchclaimboxpointreward"],
      item_openpackresp: "item_openpack", // 砸金蛋响应
      item_consumeresp: "item_consume", // 火把等消耗道具响应
      bottlehelper_claimresp: "bottlehelper_claim",
      bottlehelper_startresp: "bottlehelper_start",
      bottlehelper_stopresp: "bottlehelper_stop",
      legion_signinresp: "legion_signin",
      legion_signupresp: "legion_signup", // 盐场报名响应
      legion_buypayloaditemresp: "legion_buypayloaditem", // 蟠桃提交铃铛响应
      legion_payloadsignupresp: "legion_payloadsignup", // 蟠桃报名响应
      fight_startbossresp: "fight_startboss",
      fight_startlegionbossresp: "fight_startlegionboss",
      fight_startareaarenaresp: "fight_startareaarena",
      arena_startarearesp: "arena_startarea",
      arena_getareatargetresp: "arena_getareatarget",
      arena_getarearankresp: "arena_getarearank",
      presetteam_saveteamresp: "presetteam_saveteam",
      presetteam_getinforesp: "presetteam_getinfo",
      hero_exchangeresp: "hero_exchange",
      hero_gointobattleresp: "hero_gointobattle",
      hero_gobackbattleresp: "hero_gobackbattle",
      hero_heroupgradelevelresp: "hero_heroupgradelevel",
      hero_heroupgradeorderresp: "hero_heroupgradeorder",
      hero_rebirthresp: "hero_rebirth",
      artifact_loadresp: "artifact_load",
      artifact_unloadresp: "artifact_unload",
      lordweapon_changedefaultweaponresp: "lordweapon_changedefaultweapon",
      pearl_replaceskillresp: "pearl_replaceskill",
      pearl_exchangeskillresp: "pearl_exchangeskill",
      pearl_unloadskillresp: "pearl_unloadskill",
      pearl_quenchresp: "pearl_quench",
      pearl_replaceresp: "pearl_replace",
      pearl_confirmresp: "pearl_confirm",
      equipment_changequenchresp: "equipment_changequench",
      equipment_cancelenchantresp: "equipment_cancelenchant",
      equipment_enchantresp: "equipment_enchant",
      legion_researchresp: "legion_research",
      legion_resetresearchresp: "legion_resetresearch",
      pet_loadresp: "pet_load",
      trump_changeresp: "trump_change",
      role_getroleinforesp: "role_getroleinfo",
      mail_claimallattachmentresp: "mail_claimallattachment",
      mail_getlistresp: "mail_getlist",
      mail_changestateresp: "mail_changestate",
      mail_deleteallunreceivedwithcategoryresp: "mail_deleteallunreceivedwithcategory",
      store_buyresp: "store_buy",
      store_goodslistresp: "store_goodslist",
      store_refreshresp: "store_refresh",
      store_getpurchaseresp: "store_getpurchase",
      store_setpurchaseresp: "store_setpurchase",
      store_purchaseresp: "store_purchase",
      discount_getdiscountinforesp: "discount_getdiscountinfo",
      system_getdatabundleverresp: "system_getdatabundlever",
      tower_claimrewardresp: "tower_claimreward",
      tower_readyfightresp: "tower_readyfight",
      fight_starttowerresp: "fight_starttower",
      fight_startdungeonresp: "fight_startdungeon",
      dungeon_buymerchantresp: "dungeon_buymerchant",
      dungeon_rewardresp: "dungeon_reward",
      dungeon_nextresp: "dungeon_next",
      dungeon_resetresp: "dungeon_reset",
      evotowerinforesp: "evotower_getinfo",
      evotower_fightresp: "evotower_fight",
      evotower_getlegionjoinmembersresp: "evotower_getlegionjoinmembers",
      mergeboxinforesp: "mergebox_getinfo",
      mergebox_claimfreeenergyresp: "mergebox_claimfreeenergy",
      mergebox_openboxresp: "mergebox_openbox",
      mergebox_automergeitemresp: "mergebox_automergeitem",
      mergebox_mergeitemresp: "mergebox_mergeitem",
      mergebox_claimcostprogressresp: "mergebox_claimcostprogress",
      mergebox_claimmergeprogressresp: "mergebox_claimmergeprogress",
      evotower_claimtaskresp: "evotower_claimtask",
      evotower_claimlegiontaskresp: "evotower_claimlegiontask",
      evotower_claimlegionprivilegeresp: "evotower_claimlegionprivilege",
      activity_battlepassrewardclaimresp: "activity_battlepassrewardclaim",
      pet_activatebookresp: "pet_activatebook",
      pet_claimbookrewardresp: "pet_claimbookreward",
      pet_openeggresp: "pet_openegg",
            pet_mergeresp: "pet_merge",
            pet_useexpitemresp: "pet_useexpitem",
      item_openpackresp: "item_openpack",
      equipment_quenchresp: "equipment_quench",
      rank_getserverrankresp: "rank_getserverrank",
      legion_claimpayloadtaskresp: "legion_claimpayloadtask",
      legion_claimpayloadtaskprogressresp: "legion_claimpayloadtaskprogress",
      // 蟠桃战场响应（大小写与抓包一致：Payload_XxxResp）
      payload_enterbfresp: "payload_enterbf",
      payload_setbattleteamresp: "payload_setbattleteam",
      payload_startmarchresp: "payload_startmarch",
      payload_startbattleresp: "payload_startbattle",
      saltroad_getwartyperesp: "saltroad_getwartype",
      saltroad_getsaltroadwartotalrankresp: "saltroad_getsaltroadwartotalrank",
      saltroad_getoutopponentresp: "saltroad_getoutopponent",
      saltroad_outcheerresp: "saltroad_outcheer",
      warguess_getrankresp: "warguess_getrank",
      warguess_startguessresp: "warguess_startguess",
      warguess_getguesscoinrewardresp: "warguess_getguesscoinreward",
      warguess_getguessinforesp: "warguess_getguessinfo",
      warguess_guessclaimresp: "warguess_guessclaim",
      saltcup26_getbetinforesp: "SaltCup26_GetBetInfo",
      saltcup26_placebetresp: "saltcup26_placebet",
      league_getbattlefieldresp: "league_getbattlefield",
      league_getgroupopponentresp: "league_getgroupopponent",
      // 咸王宝库
      matchteam_getroleteaminforesp: "matchteam_getroleteaminfo",
      matchteam_getteaminforesp: "matchteam_getteaminfo",
      matchteam_getrandteamlistresp: "matchteam_getrandteamlist",
      matchteam_createresp: "matchteam_create",
      matchteam_joinresp: "matchteam_join",
      matchteam_memberprepareresp: "matchteam_memberprepare",
      matchteam_openteamresp: "matchteam_openteam",
      matchteam_dismissresp: "matchteam_dismiss",
      matchteam_leaveresp: "matchteam_leave",
      matchteam_setleaderresp: "matchteam_setleader",
      matchteam_kickresp: "matchteam_kick",
      matchteam_lockresp: "matchteam_lock",
      matchteam_broadcastresp: "matchteam_broadcast",
      matchteam_channelinforesp: "matchteam_channelinfo",
      bosstower_getinforesp: "bosstower_getinfo",
      bosstower_startbossresp: "bosstower_startboss",
      bosstower_startboxresp: "bosstower_startbox",
      discount_getdiscountinforesp: "discount_getdiscountinfo",
      // 升星相关响应映射
      hero_heroupgradestarresp: "hero_heroupgradestar",
      book_upgraderesp: "book_upgrade",
      book_upgradeartifactresp: "book_upgradeartifact",
      artifact_upgradestarresp: "artifact_upgradestar",
      book_claimpointrewardresp: "book_claimpointreward",
      book_batchupgraderesp: "book_batchupgrade",
      // 军团信息
      legion_getinforesp: "legion_getinfo",
      legion_getinforresp: "legion_getinfo",
      legion_storebuygoodsresp: "legion_storebuygoods",
      legion_storegoodslistresp: "legion_storegoodslist",
      // 车辆相关响应映射
      car_getrolecarresp: "car_getrolecar",
      car_refreshresp: "car_refresh",
      car_claimresp: "car_claim",
      car_sendresp: "car_send",
      car_getmemberhelpingcntresp: "car_getmemberhelpingcnt",
      car_getmemberrankresp: "car_getmemberrank",
      car_researchresp: "car_research",
      car_claimpartconsumerewardresp: "car_claimpartconsumereward",
      role_gettargetteamresp: "role_gettargetteam",
      activity_warorderclaimresp: "activity_recyclewarorderrewardclaim",
      activity_claimtaskrewardresp: "activity_claimtaskreward",
      // Apex 竞技大厅助威相关响应
      apex_getroleinforesp: "apex_getroleinfo",
      apex_getvotelistresp: "apex_getvotelist",
      apex_voteresp: "apex_vote",
      apex_getguesslistresp: "apex_getguesslist",
      apex_guessresp: "apex_guess",
      apex_guessclaimresp: "apex_guessclaim",
      apex_buyresp: "apex_buy",
      activity_commonbuygoodsresp: "activity_commonbuygoods",
      activity_notify: "activity_commonbuygoods",
      activity_claimsignrewardresp: "activity_claimsignreward",
      activity_lotteryresp: "activity_lottery",
      activity_warordertaskclaimresp: "activity_warordertaskclaim",
      activity_warorderrewardclaimresp: "activity_warorderrewardclaim",
      activity_claimlotterycumulativeresp: "activity_claimlotterycumulative",
      autumn_useitemresp: "autumn_useitem",
      activity_exchangeresp: "activity_exchange",
      activity_photoresp: "activity_photo",
      activity_claimphotorewardresp: "activity_claimphotoreward",
      activity_claimmilestoneresp: "activity_claimmilestone",
      collection_exchangeresp: "collection_exchange",
      arena_getarearankresp: "arena_getarearank",
      bosstower_gethelprankresp: "bosstower_gethelprank",
      // 功法相关响应映射
      legacy_getinforesp: "legacy_getinfo",
      legacy_beginhangupresp: "legacy_beginhangup",
      legacy_claimhangupresp: "legacy_claimhangup",
      legacy_sendgiftresp: "legacy_sendgift",
      legacy_getgiftsresp: "legacy_getgifts",
      legacy_claimgiftresp: "legacy_claimgift",
      legacy_claimgifttaskresp: "legacy_claimgifttask",
      // 换皮闯关相关响应映射
      towers_getinforesp: "towers_getinfo",
      towers_startresp: "towers_start",
      towers_fightresp: "towers_fight",
      activity_startactegameresp: "activity_startactegame",
      activity_actegamestageclaimresp: "activity_actegamestageclaim",
      activity_maydaylotteryresp: "activity_maydaylottery",
      // 周年庆活动相关响应映射（响应优先按 resp/seq 匹配，此处为按 cmd 名称回退匹配的兼容路径）
      common_claimtotalrewardresp: "common_claimtotalreward",
      celebrate_signresp: "celebrate_sign",
      celebrate_getcelebrateinforesp: "celebrate_getcelebrateinfo",
      celebrate_claimpersonalresp: "celebrate_claimpersonal",
      celebrate_claimfullserverresp: "celebrate_claimfullserver",
      celebrate_shareresp: "celebrate_share",
      // 特殊响应映射 - 有些命令有独立响应，有些用同步响应
      task_claimdailyrewardresp: "task_claimdailyreward",
      task_claimweekrewardresp: "task_claimweekreward",

      // 十殿星级挑战相关响应映射
      nmext_getinforesp: "nmext_getinfo",
      nmext_startbossresp: "nmext_startboss",
      nmext_drawturntableresp: "nmext_drawturntable",
      nmext_claimstarrewardresp: "nmext_claimstarreward",
      presetteam_typegetinforesp: "presetteam_typegetinfo",
      presetteam_typecalcpowerbyteamresp: "presetteam_typecalcpowerbyteam",
      presetteam_typesetteamresp: "presetteam_typesetteam",
      hero_calcpowerbyteamresp: "hero_calcpowerbyteam",
      // 梦魇相关响应映射
      nightmare_claimweekrewardresp: "nightmare_claimweekreward",
      nightmare_claimturnrewardtimesresp: "nightmare_claimturnrewardtimes",
      nightmare_clickturntableresp: "nightmare_clickturntable",
      nightmare_claimbookresp: "nightmare_claimbook",

      // 同步响应映射（优先级低）
      syncresp: [
        "system_mysharecallback",
        "task_claimdailypoint",
        "role_commitpassword",
        "linkcard_readcard",
      ],
      syncrewardresp: [
        "system_buygold",
        "system_buyitem",
        "discount_claimreward",
        "card_claimreward",
        "artifact_lottery",
        "genie_sweep",
        "genie_buysweep",
        "system_signinreward",
        "dungeon_selecthero",
        "artifact_exchange",
      ],
    };

    // 获取原始命令名（支持一对一和一对多映射）
    // 使用小写进行映射匹配，兼容服务端大小写差异
    let originalCmds = responseToCommandMap[respCmdKey];
    if (!originalCmds) {
      originalCmds = [respCmdKey]; // 如果没有映射，使用响应命令本身（小写）
    } else if (typeof originalCmds === "string") {
      originalCmds = [originalCmds]; // 转换为数组
    }

    // 查找对应的 Promise - 遍历所有等待中的 Promise（向后兼容）
    if (isMatchTeam) {
      console.log(`[Promise匹配] cmd回退匹配 respCmdKey=${respCmdKey}, originalCmds=${JSON.stringify(originalCmds)}, 等待promises:`, Object.entries(this.promises).map(([k,v]) => `${k}:${v.originalCmd}`));
    }
    for (const [requestId, promiseData] of Object.entries(this.promises)) {
      // 检查 Promise 是否匹配当前响应的任一原始命令
      if (originalCmds.includes(promiseData.originalCmd)) {
        if (isMatchTeam) {
          console.log(`[Promise匹配] ✅ cmd回退匹配成功 requestId=${requestId} originalCmd=${promiseData.originalCmd}`);
        }
        delete this.promises[requestId];

        // 获取响应数据，优先使用 rawData（ProtoMsg 自动解码），然后 decodedBody（手动解码），最后 body
        const responseBody
          = packet.rawData !== undefined
            ? packet.rawData
            : packet.decodedBody !== undefined
              ? packet.decodedBody
              : packet.body;

        if (packet.code === 0 || packet.code === undefined) {
          promiseData.resolve(responseBody || packet);
        } else {
          // 获取错误描述
          const errorDesc
            = errorCodeMap[packet.code] || packet.hint || "未知错误";

          promiseData.reject(
            new Error(`服务器错误: ${packet.code} - ${errorDesc}`),
          );
        }
        break;
      }
    }
  }

  /**
   * 处理系统级消息（_sys/fatal、_sys/error）
   * @returns {boolean} 如果消息已处理（不应继续分发）返回 true
   */
  _handleSystemMessage(packet) {
    const cmd = packet?.cmd || packet?._raw?.cmd;
    if (!cmd) return false;

    if (cmd === "_sys/fatal") {
      // 服务端拒绝连接（如 Token 无效、认证失败等）
      let reason = "";
      if (packet.error) {
        reason = typeof packet.error === "string" ? packet.error : JSON.stringify(packet.error);
      } else if (packet.body) {
        try {
          const decoded = this.utils?.bon?.decode
            ? this.utils.bon.decode(this.convertToUint8Array(packet.body) || packet.body)
            : null;
          reason = decoded ? (typeof decoded === "string" ? decoded : JSON.stringify(decoded)) : "未知原因";
        } catch {
          reason = formatBodyForLog(packet.body);
        }
      }
      if (packet?._raw?.error) {
        reason = typeof packet._raw.error === "string" ? packet._raw.error : reason;
      }

      wsLogger.error(`[FATAL] 服务端拒绝连接: ${reason}`);
      this.fatalError = true;
      this.fatalReason = reason;

      // 主动关闭连接，不等服务器断开
      try {
        this.socket?.close(4001, "_sys/fatal");
      } catch (e) {
        wsLogger.warn("关闭WebSocket失败:", e?.message);
      }
      return true;
    }

    if (cmd === "_sys/error") {
      // 服务端系统错误（非致命，记录警告）
      let errMsg = "";
      if (packet.error) {
        errMsg = typeof packet.error === "string" ? packet.error : JSON.stringify(packet.error);
      } else if (packet.body) {
        try {
          const decoded = this.utils?.bon?.decode
            ? this.utils.bon.decode(this.convertToUint8Array(packet.body) || packet.body)
            : null;
          errMsg = decoded ? (typeof decoded === "string" ? decoded : JSON.stringify(decoded)) : "未知错误";
        } catch {
          errMsg = formatBodyForLog(packet.body);
        }
      }
      wsLogger.warn(`[SYS_ERROR] 服务端系统错误: ${errMsg}`);
      // _sys/error 不阻断消息流，仅记录日志
    }

    return false;
  }

  /** 清理定时器 */
  _clearTimers() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.sendQueueTimer) {
      clearInterval(this.sendQueueTimer);
      this.sendQueueTimer = null;
    }
    // ✅ 一并清掉握手超时看门狗，避免连接建立后它仍然触发误判
    this._clearConnectTimer();
  }

  /** ✅ 清理握手超时定时器（幂等） */
  _clearConnectTimer() {
    if (this._connectTimer) {
      clearTimeout(this._connectTimer);
      this._connectTimer = null;
    }
  }
}

/** 默认导出 */
export default XyzwWebSocketClient;
