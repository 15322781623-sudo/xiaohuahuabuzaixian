// ==UserScript==
// @name         肝王工具箱（单账号·游戏内独立版）
// @namespace    http://tampermonkey.net/
// @version      1.0.0
// @description  单账号版肝王工具箱：在游戏窗口内点击直接操作【当前登录账号】，不依赖助手主程序。
//               对应集成版 batch_toolbox（遥控器 postMessage 模式）已废弃，本脚本独立运行。
// @author       肝王之王
// @copyright    版权为肝王之王所有。未经允许不可盈利
// @match        *://*/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

/**
 * 与集成版（batch_toolbox.js）的区别：
 *  - 集成版：面板在游戏 DOM，按钮点击 postMessage 给助手主程序（window.opener），真正执行在 BatchDailyTasks.vue。
 *            因游戏窗口非 window.open 弹窗，window.opener 为 null → 点击触发失效。
 *  - 本独立版：直接在【当前游戏账号】的 WebSocket 上发游戏协议命令（cmd），
 *            无需助手、无需多账号批量（单账号语义：每个按钮只操作当前账号）。
 *
 * 任务实现策略：
 *  - 多数"领取/报名/签到/单次操作"类任务，命令名即协议 cmd（如 collection_claimfreereward、store_purchase…），直接发。
 *  - 少数复合/循环任务（挂机领取+加钟、挂机升级、答题、营地空投…）在 EXEC 里写了简化单账号版。
 *  - 编排类（kind:'modal'，如竞技场N次/批量开箱…）单账号脚本无对应面板，点击会提示在游戏内完成。
 *
 * 命令 cmd 来源：src/utils/batch/tasksHangUp.js 等模块里的 callWithRetry(tokenId, "cmd", body)。
 */
(function () {
  'use strict';

  // 防重复注入
  var W = (typeof unsafeWindow !== 'undefined' && unsafeWindow) ? unsafeWindow : window;
  if (W.__xyzwTbStandaloneLoaded) {
    console.log('[肝王工具箱·单账号] 已加载，跳过重复注入');
    return;
  }
  W.__xyzwTbStandaloneLoaded = true;

  // ==================== 通用：找游戏窗口 & WebSocket ====================
  function candidateWindows() {
    var list = [];
    try { list.push(W); } catch (e) {}
    try { if (W.parent && W.parent !== W) list.push(W.parent); } catch (e) {}
    try { if (W.top && W.top !== W) list.push(W.top); } catch (e) {}
    try { if (W.opener && W.opener !== W) list.push(W.opener); } catch (e) {}
    return list;
  }

  function getGameWindow() {
    var wins = candidateWindows();
    for (var i = 0; i < wins.length; i++) {
      try { if (wins[i] && typeof wins[i].__require === 'function') return wins[i]; } catch (e) {}
    }
    for (var j = 0; j < wins.length; j++) {
      try {
        var w = wins[j];
        if (w && ((w.ws && (typeof w.ws.sendAsync === 'function' || typeof w.ws.send === 'function')) ||
          (w.h5websocket && w.h5websocket.ws))) return w;
      } catch (e) {}
    }
    return W;
  }

  function findGameWebSocket() {
    var w = getGameWindow();
    var direct = [
      w && w.ws,
      w && w.h5websocket && w.h5websocket.ws,
      w && w.h5websocket,
      w && w.gameWs, w && w.WebSocketClient, w && w._ws, w && w.gameSocket, w && w.wsClient, w && w.socket,
      W && W.ws
    ];
    for (var i = 0; i < direct.length; i++) {
      var ws = direct[i];
      if (ws && (typeof ws.sendAsync === 'function' || typeof ws.send === 'function')) return ws;
    }
    // 扫描对象属性
    for (var t = 0; t < 2; t++) {
      var target = t === 0 ? w : W;
      if (!target) continue;
      try {
        var keys = Object.keys(target);
        for (var k = 0; k < keys.length && k < 400; k++) {
          var val = null;
          try { val = target[keys[k]]; } catch (e) { continue; }
          if (val && typeof val === 'object' && typeof val.sendAsync === 'function') return val;
        }
      } catch (e) {}
    }
    return null;
  }

  function extractData(res) {
    if (!res || typeof res !== 'object') return res;
    try { if (res.rawData !== undefined && res.rawData !== null) return res.rawData; } catch (e) {}
    try { if (typeof res.getData === 'function') { var d = res.getData(); if (d) return d; } } catch (e) {}
    try { if (res.body !== undefined && res.body !== null) return res.body; } catch (e) {}
    return res;
  }

  // 发游戏命令（优先 service，回退 ws.sendAsync）
  function safeRequire(name) {
    var w = getGameWindow();
    try { if (w && typeof w.__require === 'function') return w.__require(name); } catch (e) {}
    try { if (typeof W.__require === 'function') return W.__require(name); } catch (e) {}
    return null;
  }

  // SERVICE_MAP：部分命令可走游戏内部 service（更稳）
  var SERVICE_MAP = {
    collection_claimfreereward: [['CollectionService', 'claimFreeReward'], ['CollectionService', 'claimfreereward']],
    gacha_drawreward: [['GachaService', 'drawReward'], ['GachaService', 'drawreward']],
    legion_signin: [['LegionService', 'signin'], ['LegionService', 'signIn']],
  };

  function tryService(cmd, params) {
    var cands = SERVICE_MAP[cmd];
    if (!cands) return null;
    var di = null;
    try { di = safeRequire('data-index'); } catch (e) {}
    if (!di) return null;
    for (var i = 0; i < cands.length; i++) {
      try {
        var mod = di[cands[i][0]];
        if (mod && typeof mod[cands[i][1]] === 'function') {
          return Promise.resolve(mod[cands[i][1]](params || {}));
        }
      } catch (e) {}
    }
    return null;
  }

  /**
   * 发送一条游戏命令到当前账号的连接。
   * @returns {Promise<{ok:boolean, data:any, msg:string}>}
   */
  async function sendGameCommand(cmd, params) {
    var byService = tryService(cmd, params);
    if (byService) {
      try {
        var sres = await byService;
        return { ok: true, data: extractData(sres), msg: 'service ' + cmd + ' 成功' };
      } catch (e) { /* 回退 ws */ }
    }
    var ws = findGameWebSocket();
    if (!ws) {
      return { ok: false, data: null, msg: '未找到游戏WebSocket，请确认脚本运行在已登录的游戏页面' };
    }
    var requestData = { ack: 0, cmd: cmd, params: params || {}, seq: Date.now(), time: Date.now() };
    try {
      if (typeof ws.sendAsync === 'function') {
        var res = await ws.sendAsync(requestData);
        return { ok: true, data: extractData(res), msg: cmd + ' 成功' };
      }
      // 兜底 send
      ws.send(JSON.stringify(requestData));
      return { ok: true, data: null, msg: cmd + ' 已发送(无响应解析)' };
    } catch (e) {
      return { ok: false, data: null, msg: cmd + ' 失败: ' + (e && e.message ? e.message : e) };
    }
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function status(text) {
    var el = document.getElementById('xyzw_tbs_status');
    if (el) el.textContent = text;
    console.log('[肝王工具箱·单账号] ' + text);
  }

  // ==================== 任务定义（复制自 batch_toolbox.js 的分组） ====================
  // 注：所有 kind:'modal' 的编排类任务（竞技场N次/同步采购/日常精简补齐/周年庆换皮/胶卷/灯神挑战/
  //     深海挑战/批量开箱·钓鱼·招募·碎片/宝箱达标/黑市周购买·多选/珍宝阁·盐晶·盐锭·逐鹿商店/比赛竞猜/
  //     逐鹿竞猜·领奖/盐路助威/盐场竞猜 等）在单账号脚本里无对应面板、无法执行，已从面板移除。
  var TASK_GROUPS = [
    {
      group: '日常',
      items: [
        { label: '领取挂机', name: 'claimHangUpRewards', kind: 'task' },
        { label: '一键加钟', name: 'batchAddHangUpTime', kind: 'task' },
        { label: '挂机升级', name: 'batchHangUpUpgrade', kind: 'task' },
        { label: '重置罐子', name: 'resetBottles', kind: 'task' },
        { label: '一键领罐子', name: 'batchlingguanzi', kind: 'task' },
        { label: '一键答题', name: 'batchStudy', kind: 'task' },
        { label: '答题领奖', name: 'batchStudyClaimReward', kind: 'task' },
        { label: '一键黑市采购', name: 'store_purchase', kind: 'task' },
        { label: '邮箱领取清理', name: 'batch_mail_claim_and_cleanup', kind: 'task' },
      ],
    },
    {
      group: '福利',
      items: [
        { label: '积分好礼领取', name: 'charge_claimaddup_rewards', kind: 'task' },
        { label: '一键领珍宝阁', name: 'collection_claimfreereward', kind: 'task' },
        { label: '免费扭蛋', name: 'gacha_drawreward', kind: 'task' },
        { label: '免费礼包领取', name: 'claim_recruit_welfare', kind: 'task' },
        { label: '预约直播', name: 'pkroom_appoint', kind: 'task' },
      ],
    },
    {
      group: '副本',
      items: [
        { label: '一键爬塔', name: 'climbTower', kind: 'task' },
        { label: '一键梦境', name: 'batchmengjing', kind: 'task' },
        { label: '换皮闯关', name: 'skinChallenge', kind: 'task' },
        { label: '换皮寻宝', name: 'skinTreasure', kind: 'task' },
        { label: '新区换皮闯关', name: 'newSkinChallenge', kind: 'task' },
        { label: '新区换皮寻宝', name: 'newSkinTreasure', kind: 'task' },
        { label: '领蟠桃园任务', name: 'batchClaimPeachTasks', kind: 'task' },
        { label: '购梦境商品', name: 'batchBuyDreamItems', kind: 'task' },
        { label: '开钻石宝箱', name: 'batchOpenDiamondBox', kind: 'task' },
      ],
    },
    {
      group: '怪异塔',
      items: [
        { label: '爬怪异塔', name: 'climbWeirdTower', kind: 'task' },
        { label: '用怪异塔道具', name: 'batchUseItems', kind: 'task' },
        { label: '怪异塔合成', name: 'batchMergeItems', kind: 'task' },
        { label: '领免费道具', name: 'batchClaimFreeEnergy', kind: 'task' },
        { label: '宝箱目标特权', name: 'claim_weird_tower_all', kind: 'task' },
        { label: '领通行证', name: 'claim_weird_tower_pass', kind: 'task' },
      ],
    },
    {
      group: '资源',
      items: [
        { label: '宝箱周开箱', name: 'batchOpenBoxByPoints', kind: 'task' },
        { label: '领宝箱积分', name: 'batchClaimBoxPointReward', kind: 'task' },
        { label: '购四圣碎片', name: 'legion_storebuygoods', kind: 'task' },
        { label: '黑市周免费礼包', name: 'weekly_market_free_gift', kind: 'task' },
        { label: '购5皮肤币', name: 'legionStoreBuySkinCoins', kind: 'task' },
        { label: '购5次红玉', name: 'legion_buy_red_jade', kind: 'task' },
        { label: '灯神扫荡', name: 'batchGenieSweep', kind: 'task' },
        { label: '兑换码领取', name: 'batchClaimCdkReward', kind: 'task' },
        { label: '领竞技大厅道具', name: 'batchClaimApexRewards', kind: 'task' },
        { label: '逐鹿商店购买', name: 'apex_buy', kind: 'task' },
      ],
    },
    {
      group: '宠物',
      items: [
        { label: '一键领宠物图鉴', name: 'claim_pet_book', kind: 'task' },
        { label: '宠物合成', name: 'batch_pet_merge', kind: 'task' },
        { label: '宠物升级', name: 'batch_pet_upgrade', kind: 'task' },
        { label: '用斑点蛋', name: 'use_spotted_egg', kind: 'task' },
        { label: '购斑点蛋', name: 'legion_buy_spotted_egg', kind: 'task' },
        { label: '蛋周期合成', name: 'egg_merge_cycle', kind: 'task' },
      ],
    },
    {
      group: '图鉴',
      items: [
        { label: '图鉴升星批量', name: 'batch_star_challenge', kind: 'task' },
        { label: '图鉴转盘', name: 'star_drawturntable', kind: 'task' },
      ],
    },
    {
      group: '俱乐部',
      items: [
        { label: '俱乐部签到', name: 'batchclubsign', kind: 'task' },
        { label: '盐场报名', name: 'batchLegionSignup', kind: 'task' },
        { label: '营地报名', name: 'batchClubSignup', kind: 'task' },
        { label: '蟠桃报名', name: 'batchPayloadSignup', kind: 'task' },
        { label: '营地空投挑战', name: 'batchAirdropChallenge', kind: 'task' },
        { label: '营地奖励领取', name: 'batchAirdropClaim', kind: 'task' },
        { label: '月赛助威', name: 'batchWarGuessCheer', kind: 'task' },
      ],
    },
    {
      group: '十殿',
      items: [
        { label: '十殿抽卡', name: 'nightmare_draw_lottery', kind: 'task' },
        { label: '十殿领书', name: 'nightmare_claim_book_reward', kind: 'task' },
      ],
    },
    {
      group: '消耗活动',
      items: [
        { label: '竞猜币领取', name: 'claim_guess_coin', kind: 'task' },
      ],
    },
  ];

  // ==================== 任务执行（单账号版） ====================
  // 通用单命令发送（多数任务名即 cmd；部分命令名不同于任务名，单独处理）
  async function generic(cmd, params) {
    var r = await sendGameCommand(cmd, params);
    return r;
  }

  // 复合 / 循环类任务的简化单账号实现
  var EXEC = {
    // —— 日常：领取挂机 + 加钟 ——
    claimHangUpRewards: async function () {
      var r1 = await sendGameCommand('system_claimhangupreward', {});
      var r2 = await sendGameCommand('system_mysharecallback', {});
      return { ok: r1.ok && r2.ok, msg: '领取挂机: ' + (r1.msg) + ' | ' + (r2.msg) };
    },
    batchAddHangUpTime: async function () {
      // 加钟 4 次
      var ok = true, last = '';
      for (var i = 0; i < 4; i++) {
        var r = await sendGameCommand('system_mysharecallback', { isSkipShareCard: true, type: 2 });
        last = r.msg;
        if (!r.ok) { ok = false; break; }
        await sleep(800);
      }
      return { ok: ok, msg: '加钟x4: ' + last };
    },
    batchHangUpUpgrade: async function () {
      var cnt = 0, last = '';
      for (var i = 0; i < 200; i++) {
        var r = await sendGameCommand('system_hangupupgrade', { upgradeNum: 1 });
        if (!r.ok) { last = r.msg; break; }
        cnt++;
        last = '已升级' + cnt + '次';
        await sleep(300);
      }
      return { ok: true, msg: '挂机升级停止(共' + cnt + '次): ' + last };
    },
    batchStudy: async function () {
      var r = await sendGameCommand('study_startgame', {});
      return { ok: r.ok, msg: '答题已开始(单账号版不轮询，请在游戏内查看结果): ' + r.msg };
    },
    batchStudyClaimReward: async function () {
      var ok = true, cnt = 0;
      for (var id = 1; id <= 10; id++) {
        var r = await sendGameCommand('study_claimreward', { rewardId: id });
        if (r.ok) cnt++;
        else if (!/已领取|未达标|400340|200750/.test(r.msg)) ok = false;
        await sleep(200);
      }
      return { ok: ok, msg: '答题奖励领取 ' + cnt + '/10 档' };
    },
    resetBottles: async function () {
      // 罐子重置：命令名未知，尝试 bottlehelper_reset / bottle_reset
      var r = await sendGameCommand('bottlehelper_reset', {});
      if (!r.ok && /未知命令|command|cmd/i.test(r.msg)) r = await sendGameCommand('bottle_reset', {});
      return r;
    },
    batchlingguanzi: async function () {
      return await sendGameCommand('bottlehelper_claim', {});
    },
    // —— 俱乐部 / 报名 ——
    batchclubsign: async function () { return await sendGameCommand('legion_signin', {}); },
    batchLegionSignup: async function () { return await sendGameCommand('legion_signup', {}); },
    batchClubSignup: async function () { return await sendGameCommand('club_signup', {}); },
    batchPayloadSignup: async function () {
      var r1 = await sendGameCommand('legion_buypayloaditem', { num: 60 });
      var r2 = await sendGameCommand('legion_payloadsignup', {});
      return { ok: r1.ok || r2.ok, msg: '蟠桃报名: ' + r1.msg + ' | ' + r2.msg };
    },
    // —— 营地空投挑战（单账号简化：挑战3次） ——
    batchAirdropChallenge: async function () {
      var role = await sendGameCommand('role_getroleinfo', {});
      var r2 = await sendGameCommand('presetteam_getinfo', {});
      var team = (r2.data && (r2.data.presetTeamInfo || r2.data)) || {};
      var battleTeam = {}, lordWeaponId = 0, petUId = '';
      try {
        var first = Object.values(team).find(function (t) { return t && t.teamInfo; }) || {};
        var ti = first.teamInfo || {};
        Object.keys(ti).forEach(function (slot) { if (ti[slot] && ti[slot].heroId != null) battleTeam[slot] = ti[slot].heroId; });
        lordWeaponId = first.weapon ? first.weapon.weaponId : 0;
      } catch (e) {}
      var ok = true, cnt = 0;
      for (var i = 0; i < 3; i++) {
        var r = await sendGameCommand('club_attackmonster', { useItem: false, teamSetParams: { lordWeaponId: lordWeaponId, petUId: petUId, battleTeam: battleTeam } });
        if (r.ok) cnt++; else { ok = false; break; }
        await sleep(800);
      }
      return { ok: ok, msg: '营地空投挑战 ' + cnt + '/3 次' };
    },
    batchAirdropClaim: async function () {
      var r = await sendGameCommand('club_getinfo', {});
      var ok = true, cnt = 0;
      for (var id = 1; id <= 13; id++) {
        if (id === 2 || id === 3 || id === 4) continue; // 2~4 无对应任务
        var rr = await sendGameCommand('club_taskclaim', { confId: id });
        if (rr.ok) cnt++;
        await sleep(200);
      }
      var up = await sendGameCommand('club_upgradelevel', {});
      var cl = await sendGameCommand('club_claimlevelreward', {});
      return { ok: ok, msg: '营地奖励领取 ' + cnt + ' 档 | 声望: ' + up.msg + ' / ' + cl.msg };
    },
    batchWarGuessCheer: async function () {
      await sendGameCommand('warguess_getguesscoinreward', {});
      var rank = await sendGameCommand('warguess_getrank', { bfId: '' });
      var r = await sendGameCommand('warguess_startguess', { guessCoin: 20, legionId: 0 });
      return { ok: r.ok, msg: '助威: ' + r.msg };
    },
    // —— 福利 / 资源（命令名即任务名，直接发） ——
    charge_claimaddup_rewards: function () { return generic('charge_claimaddup_rewards', {}); },
    collection_claimfreereward: function () { return generic('collection_claimfreereward', {}); },
    gacha_drawreward: function () { return generic('gacha_drawreward', {}); },
    claim_recruit_welfare: function () { return generic('claim_recruit_welfare', {}); },
    pkroom_appoint: function () { return generic('pkroom_appoint', {}); },
    store_purchase: function () { return generic('store_purchase', {}); },
    legion_storebuygoods: function () { return generic('legion_storebuygoods', {}); },
    legionStoreBuySkinCoins: function () { return generic('legionStoreBuySkinCoins', {}); },
    legion_buy_red_jade: function () { return generic('legion_buy_red_jade', {}); },
    batchGenieSweep: function () { return generic('genie_sweep', { genieId: 1 }); },
    weekly_market_free_gift: function () { return generic('weekly_market_free_gift', {}); },
    batchClaimBoxPointReward: function () { return generic('batchClaimBoxPointReward', {}); },
    batchOpenBoxByPoints: function () { return generic('batchOpenBoxByPoints', {}); },
    batchOpenDiamondBox: function () { return generic('batchOpenDiamondBox', {}); },
    batchClaimCdkReward: function () { return generic('batchClaimCdkReward', {}); },
    batchClaimApexRewards: function () { return generic('batchClaimApexRewards', {}); },
    apex_buy: function () { return generic('apex_buy', {}); },
    claim_pet_book: function () { return generic('claim_pet_book', {}); },
    batch_pet_merge: function () { return generic('batch_pet_merge', {}); },
    batch_pet_upgrade: function () { return generic('batch_pet_upgrade', {}); },
    use_spotted_egg: function () { return generic('use_spotted_egg', {}); },
    legion_buy_spotted_egg: function () { return generic('legion_buy_spotted_egg', {}); },
    egg_merge_cycle: function () { return generic('egg_merge_cycle', {}); },
    batch_star_challenge: function () { return generic('batch_star_challenge', {}); },
    star_drawturntable: function () { return generic('star_drawturntable', {}); },
    nightmare_draw_lottery: function () { return generic('nightmare_draw_lottery', {}); },
    nightmare_claim_book_reward: function () { return generic('nightmare_claim_book_reward', {}); },
    claim_guess_coin: function () { return generic('claim_guess_coin', {}); },
    // 爬塔 / 梦境 / 换皮 / 蟠桃 / 怪异塔等：命令名即任务名，直接发（单账号循环由游戏侧处理）
    climbTower: function () { return generic('climbTower', {}); },
    batchmengjing: function () { return generic('batchmengjing', {}); },
    skinChallenge: function () { return generic('skinChallenge', {}); },
    skinTreasure: function () { return generic('skinTreasure', {}); },
    newSkinChallenge: function () { return generic('newSkinChallenge', {}); },
    newSkinTreasure: function () { return generic('newSkinTreasure', {}); },
    batchClaimPeachTasks: function () { return generic('batchClaimPeachTasks', {}); },
    batchBuyDreamItems: function () { return generic('batchBuyDreamItems', {}); },
    climbWeirdTower: function () { return generic('climbWeirdTower', {}); },
    batchUseItems: function () { return generic('batchUseItems', {}); },
    batchMergeItems: function () { return generic('batchMergeItems', {}); },
    batchClaimFreeEnergy: function () { return generic('batchClaimFreeEnergy', {}); },
    claim_weird_tower_all: function () { return generic('claim_weird_tower_all', {}); },
    claim_weird_tower_pass: function () { return generic('claim_weird_tower_pass', {}); },
    // modal 类（编排/弹窗）：单账号脚本无对应面板，提示在游戏内完成
  };

  async function runTask(name) {
    var fn = EXEC[name];
    if (typeof fn === 'function') {
      try {
        var res = await fn();
        return { ok: res && res.ok !== false, msg: (res && res.msg) ? res.msg : '完成' };
      } catch (e) {
        return { ok: false, msg: '执行异常: ' + (e && e.message ? e.message : e) };
      }
    }
    // 默认：直接以任务名当命令发送
    try {
      var r = await sendGameCommand(name, {});
      if (r.ok) return { ok: true, msg: r.msg };
      return { ok: false, msg: r.msg };
    } catch (e) {
      return { ok: false, msg: '未适配任务(请在游戏内手动操作): ' + name };
    }
  }

  // ==================== 浮动面板 UI（复用集成版样式） ====================
  function buildPanel() {
    if (document.getElementById('xyzw_tbs_root')) return;

    var root = document.createElement('div');
    root.id = 'xyzw_tbs_root';
    root.style.cssText = 'position:fixed;top:120px;right:12px;width:240px;z-index:2147483646;'
      + 'background:rgba(20,24,33,0.96);border:1px solid #3a3f4b;border-radius:10px;'
      + 'box-shadow:0 6px 24px rgba(0,0,0,0.5);font-family:-apple-system,Segoe UI,Roboto,sans-serif;'
      + 'color:#e8e8e8;font-size:12px;user-select:none;';

    var header = document.createElement('div');
    header.id = 'xyzw_tbs_header';
    header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;'
      + 'padding:8px 10px;background:linear-gradient(90deg,#2b3a55,#3b4f73);border-radius:10px 10px 0 0;'
      + 'cursor:move;font-weight:700;color:#69c0ff;';
    header.innerHTML = '<span>🛠 肝王工具箱·单账号</span>'
      + '<span><span id="xyzw_tbs_toggle" style="cursor:pointer;margin-right:8px;">▾</span>'
      + '<span id="xyzw_tbs_close" style="cursor:pointer;">✕</span></span>';

    var body = document.createElement('div');
    body.id = 'xyzw_tbs_body';
    body.style.cssText = 'max-height:60vh;overflow-y:auto;padding:8px;';

    var status = document.createElement('div');
    status.id = 'xyzw_tbs_status';
    status.style.cssText = 'padding:6px 10px;font-size:11px;color:#8c9bb5;'
      + 'border-top:1px solid #3a3f4b;min-height:16px;word-break:break-all;';
    status.textContent = '点击按钮→直接操作当前账号（无需助手）';

    var collapsed = false;
    function setCollapsed(v) {
      collapsed = v;
      body.style.display = v ? 'none' : 'block';
      status.style.display = v ? 'none' : 'block';
      var t = document.getElementById('xyzw_tbs_toggle');
      if (t) t.textContent = v ? '▸' : '▾';
    }

    TASK_GROUPS.forEach(function (g) {
      var wrap = document.createElement('div');
      wrap.style.cssText = 'margin-bottom:6px;border:1px solid #2f3542;border-radius:8px;overflow:hidden;';
      var gh = document.createElement('div');
      gh.style.cssText = 'padding:6px 8px;background:rgba(255,255,255,0.04);cursor:pointer;'
        + 'font-weight:600;color:#69c0ff;display:flex;justify-content:space-between;';
      gh.innerHTML = '<span>' + g.group + '</span><span class="xyzw_tbs_garr">▾</span>';
      var gb = document.createElement('div');
      gb.style.cssText = 'padding:6px;display:grid;grid-template-columns:1fr 1fr;gap:5px;';
      g.items.forEach(function (it) {
        var btn = document.createElement('button');
        btn.textContent = it.label;
        btn.style.cssText = 'padding:6px 4px;border:1px solid #3a3f4b;border-radius:6px;'
          + 'background:#2b3a55;color:#e8e8e8;cursor:pointer;font-size:12px;';
        btn.onmouseenter = function () { btn.style.background = '#3b4f73'; };
        btn.onmouseleave = function () { btn.style.background = '#2b3a55'; };
        btn.onclick = async function () {
          if (it.kind === 'modal') {
            status.textContent = '『' + it.label + '』是编排类操作，单账号脚本暂不支持，请在游戏内完成';
            return;
          }
          btn.disabled = true;
          status.textContent = '执行中: ' + it.label + ' ...';
          var res = await runTask(it.name);
          status.textContent = (res.ok ? '✅ ' : '⚠️ ') + it.label + ': ' + res.msg;
          btn.disabled = false;
        };
        gb.appendChild(btn);
      });
      var groupCollapsed = false;
      gh.onclick = function () {
        groupCollapsed = !groupCollapsed;
        gb.style.display = groupCollapsed ? 'none' : 'grid';
        gh.querySelector('.xyzw_tbs_garr').textContent = groupCollapsed ? '▸' : '▾';
      };
      wrap.appendChild(gh);
      wrap.appendChild(gb);
      body.appendChild(wrap);
    });

    root.appendChild(header);
    root.appendChild(body);
    root.appendChild(status);
    (document.body || document.documentElement).appendChild(root);

    document.getElementById('xyzw_tbs_toggle').onclick = function () { setCollapsed(!collapsed); };
    document.getElementById('xyzw_tbs_close').onclick = function () {
      if (root && root.parentNode) root.parentNode.removeChild(root);
    };

    // 拖拽
    var dragging = false, offX = 0, offY = 0;
    header.onmousedown = function (ev) {
      if (ev.target.id === 'xyzw_tbs_toggle' || ev.target.id === 'xyzw_tbs_close') return;
      dragging = true;
      var rect = root.getBoundingClientRect();
      offX = ev.clientX - rect.left;
      offY = ev.clientY - rect.top;
      ev.preventDefault();
    };
    document.addEventListener('mousemove', function (ev) {
      if (!dragging) return;
      var x = Math.max(0, Math.min(ev.clientX - offX, window.innerWidth - root.offsetWidth));
      var y = Math.max(0, Math.min(ev.clientY - offY, window.innerHeight - root.offsetHeight));
      root.style.left = x + 'px';
      root.style.top = y + 'px';
      root.style.right = 'auto';
    });
    document.addEventListener('mouseup', function () { dragging = false; });

    console.log('[肝王工具箱·单账号] 面板已挂载，共 ' + TASK_GROUPS.length + ' 个模块');
  }

  // 等待游戏连接就绪后挂载
  function waitAndBuild() {
    var tries = 0;
    var timer = setInterval(function () {
      tries++;
      if (findGameWebSocket() || tries > 30) {
        clearInterval(timer);
        buildPanel();
      }
    }, 1000);
  }

  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    setTimeout(waitAndBuild, 500);
  } else {
    window.addEventListener('DOMContentLoaded', function () { setTimeout(waitAndBuild, 500); });
  }
})();
