/**
 * 肝王工具箱（游戏内浮动面板）
 * ---------------------------------------------------------------
 * 通过项目既有的「游戏增强」注入通道进入游戏窗口，在游戏 DOM 内渲染一个
 * 可拖拽 / 可折叠的浮动面板，集成「批量日常」页面里全部功能按钮。
 *
 * 按钮点击后向助手主程序（window.opener）发送消息：
 *   - 直接任务：{ type:'XYZW_TOOLBOX_RUN',  name, label }  按任务名分发
 *   - 弹窗动作：{ type:'XYZW_TOOLBOX_OPEN', key }          打开对应弹窗/编排
 * 助手端（BatchDailyTasks.vue）监听并调用 executeManualTaskWithRecord 真正执行，
 * 并将结果回传，面板底部状态栏显示。
 *
 * 注意：本面板只是“遥控器”，真正的批量执行发生在助手「批量日常」页面，
 * 因此使用前请保持助手「批量日常」页面处于打开状态，并在该页面勾选好要操作的账号。
 */
(function () {
  'use strict';

  // 游戏窗口可能以 window.opener（window.open 弹窗）或作为 iframe/子窗口存在
  function postToHelper(type, payload) {
    var target = (typeof window !== 'undefined' && (window.opener || window.parent));
    if (!target || target === window) return false;
    try {
      target.postMessage(Object.assign({ type: type }, payload || {}), '*');
      return true;
    } catch (e) {
      return false;
    }
  }

  // ==================== 功能按钮数据（与批量日常页面一一对应） ====================
  // kind: 'task'  -> name 为 taskFunctionMap 任务名（直接执行）
  //       'modal' -> name 为 BatchDailyTasks 内的面板动作 key（打开弹窗/编排）
  var GROUPS = [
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
        { label: '竞技场N次', name: 'arenaFight', kind: 'modal' },
        { label: '一键黑市采购', name: 'store_purchase', kind: 'task' },
        { label: '日常黑市采购', name: 'syncPurchase', kind: 'modal' },
        { label: '邮箱领取清理', name: 'batch_mail_claim_and_cleanup', kind: 'task' },
        { label: '日常精简补齐', name: 'simplifiedDaily', kind: 'modal' },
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
        { label: '暑期战令换皮', name: 'batchSummerWarOrder', kind: 'task' },
        { label: '领蟠桃园任务', name: 'batchClaimPeachTasks', kind: 'task' },
        { label: '购梦境商品', name: 'batchBuyDreamItems', kind: 'task' },
        { label: '开钻石宝箱', name: 'batchOpenDiamondBox', kind: 'task' },
        { label: '周年庆换皮', name: 'anniversary', kind: 'modal' },
        { label: '胶卷领取', name: 'film', kind: 'modal' },
        { label: '灯神挑战', name: 'genieChallenge', kind: 'modal' },
        { label: '深海挑战', name: 'deepSea', kind: 'modal' },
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
        { label: '开钻石宝箱', name: 'batchOpenDiamondBox', kind: 'task' },
        { label: '领宝箱积分', name: 'batchClaimBoxPointReward', kind: 'task' },
        { label: '购四圣碎片', name: 'legion_storebuygoods', kind: 'task' },
        { label: '黑市周免费礼包', name: 'weekly_market_free_gift', kind: 'task' },
        { label: '购5皮肤币', name: 'legionStoreBuySkinCoins', kind: 'task' },
        { label: '购5次红玉', name: 'legion_buy_red_jade', kind: 'task' },
        { label: '灯神扫荡', name: 'batchGenieSweep', kind: 'task' },
        { label: '兑换码领取', name: 'batchClaimCdkReward', kind: 'task' },
        { label: '领竞技大厅道具', name: 'batchClaimApexRewards', kind: 'task' },
        { label: '逐鹿商店购买', name: 'apex_buy', kind: 'task' },
        { label: '批量开箱', name: 'resBox', kind: 'modal' },
        { label: '批量钓鱼', name: 'resFish', kind: 'modal' },
        { label: '批量招募', name: 'resRecruit', kind: 'modal' },
        { label: '开碎片礼包', name: 'resFragment', kind: 'modal' },
        { label: '宝箱达标大奖', name: 'boxWeeklyReward', kind: 'modal' },
        { label: '黑市周购买', name: 'weeklyMarket', kind: 'modal' },
        { label: '黑市多选购买', name: 'manualBuy', kind: 'modal' },
        { label: '珍宝阁商店', name: 'collectionExchange', kind: 'modal' },
        { label: '盐晶商店', name: 'saltCrystal', kind: 'modal' },
        { label: '盐锭商店', name: 'saltIngot', kind: 'modal' },
        { label: '逐鹿商店', name: 'apexShop', kind: 'modal' },
        { label: '比赛竞猜', name: 'saltCupBet', kind: 'modal' },
      ],
    },
    {
      group: '宠物',
      items: [
        { label: '购斑点蛋', name: 'legion_buy_spotted_egg', kind: 'task' },
        { label: '使用斑点蛋', name: 'use_spotted_egg', kind: 'task' },
        { label: '宠物合成', name: 'batch_pet_merge', kind: 'task' },
        { label: '点蛋+合成', name: 'egg_merge_cycle', kind: 'task' },
        { label: '宠物升级', name: 'batch_pet_upgrade', kind: 'task' },
        { label: '领图鉴奖励', name: 'claim_pet_book', kind: 'task' },
      ],
    },
    {
      group: '图鉴',
      items: [
        { label: '英雄升星', name: 'batchHeroUpgrade', kind: 'task' },
        { label: '鱼灵升星', name: 'batchFishUpgrade', kind: 'task' },
        { label: '领图鉴奖励', name: 'batchClaimStarRewards', kind: 'task' },
        { label: '橱窗咸将激活', name: 'batchCollectionActivate', kind: 'task' },
        { label: '英雄四圣升级', name: 'heroFourSaints', kind: 'modal' },
        { label: '一键图鉴升星', name: 'bookUpgrade', kind: 'modal' },
        { label: '批量图鉴升星', name: 'batchBookUpgrade', kind: 'modal' },
      ],
    },
    {
      group: '俱乐部',
      items: [
        { label: '俱乐部签到', name: 'batchclubsign', kind: 'task' },
        { label: '营地空投挑战', name: 'batchAirdropChallenge', kind: 'task' },
        { label: '盐场刨地', name: 'batchSaltFieldDig', kind: 'task' },
        { label: '盐场布阵', name: 'batchSaltFieldLineup', kind: 'task' },
        { label: '盐场蟠桃阵容', name: 'switchSaltFieldPeachFormation', kind: 'task' },
        { label: '营地挑战', name: 'batchCampChallenge', kind: 'task' },
        { label: '报名', name: 'signup', kind: 'modal' },
        { label: '营地奖励领取', name: 'campClaim', kind: 'modal' },
        { label: '营地挑战预设', name: 'campPreset', kind: 'modal' },
      ],
    },
    {
      group: '十殿',
      items: [
        { label: '十殿阎罗挑战', name: 'batchNightmareChallenge', kind: 'task' },
        { label: '十殿抽奖', name: 'nightmare_draw_lottery', kind: 'task' },
        { label: '抽奖达标奖励', name: 'nightmare_claim_book_reward', kind: 'task' },
        { label: '星级抽奖', name: 'star_drawturntable', kind: 'task' },
        { label: '十殿星级挑战', name: 'batch_star_challenge', kind: 'task' },
        { label: '星级挑战预设', name: 'starPreset', kind: 'modal' },
        { label: '星级队伍', name: 'starTeam', kind: 'modal' },
      ],
    },
    {
      group: '功法',
      items: [
        { label: '开启残卷挂机', name: 'batchLegacyHangup', kind: 'task' },
        { label: '残卷领取', name: 'batchLegacyClaim', kind: 'task' },
        { label: '残卷批量接收', name: 'batchLegacyGiftReceive', kind: 'task' },
        { label: '残卷赠送奖励', name: 'batchLegacyClaimGiftTask', kind: 'task' },
        { label: '残卷赠送', name: 'legacyGift', kind: 'modal' },
      ],
    },
    {
      group: '月度',
      items: [
        { label: '钓鱼补齐', name: 'batchTopUpFish', kind: 'task' },
        { label: '竞技场补齐', name: 'batchTopUpArena', kind: 'task' },
        { label: '领助威币', name: 'claim_guess_coin', kind: 'task' },
        { label: '盐山竞猜领奖', name: 'batchApexGuessClaim', kind: 'task' },
        { label: '月赛助威', name: 'warGuess', kind: 'modal' },
        { label: '竞技大厅助威', name: 'apexCheer', kind: 'modal' },
        { label: '天宫助威', name: 'saltRoadCheer', kind: 'modal' },
        { label: '盐山竞猜', name: 'apexGuess', kind: 'modal' },
        { label: '助威商店购买', name: 'legionStore', kind: 'modal' },
      ],
    },
    {
      group: '消耗活动',
      items: [
        { label: '消耗活动', name: 'consume', kind: 'modal' },
        { label: '金鱼达标统计', name: 'goldFishStats', kind: 'modal' },
        { label: '领消耗道具', name: 'batchClaimConsumeRewards', kind: 'task' },
        { label: '消耗助威道具', name: 'consumeCheer', kind: 'modal' },
        { label: '使用活动道具', name: 'activityUseItem', kind: 'modal' },
        { label: '兑换购买', name: 'activityExchange', kind: 'modal' },
        { label: '玄武领奖', name: 'xuanwuClaim', kind: 'modal' },
        { label: '玄武商店', name: 'xuanwuShop', kind: 'modal' },
      ],
    },
  ];

  // ==================== 面板渲染 ====================
  if (document.getElementById('xyzw_toolbox_root')) return;

  var root = document.createElement('div');
  root.id = 'xyzw_toolbox_root';
  root.style.cssText = [
    'position:fixed', 'top:10px', 'right:10px', 'z-index:2147483647',
    'width:268px', 'max-height:90vh', 'display:flex', 'flex-direction:column',
    'background:rgba(20,22,28,0.92)', 'color:#e8e8e8', 'border:1px solid #3a3f4b',
    'border-radius:10px', 'box-shadow:0 6px 24px rgba(0,0,0,0.5)',
    'font:13px/1.4 -apple-system,Segoe UI,Roboto,Microsoft YaHei,sans-serif',
    'user-select:none', 'overflow:hidden',
  ].join(';') + ';';

  var header = document.createElement('div');
  header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;'
    + 'padding:8px 10px;cursor:move;background:rgba(40,44,54,0.95);border-bottom:1px solid #3a3f4b;';
  header.innerHTML = '<span style="font-weight:700;color:#ffd666;">🧰 肝王工具箱</span>'
    + '<span style="display:flex;gap:6px;">'
    + '<span id="xyzw_tb_toggle" style="cursor:pointer;padding:0 6px;">▾</span>'
    + '<span id="xyzw_tb_close" style="cursor:pointer;padding:0 6px;color:#ff7875;">✕</span></span>';

  var body = document.createElement('div');
  body.style.cssText = 'overflow-y:auto;padding:8px;flex:1;';

  var status = document.createElement('div');
  status.id = 'xyzw_tb_status';
  status.style.cssText = 'padding:6px 10px;font-size:12px;color:#8c9bb5;'
    + 'border-top:1px solid #3a3f4b;min-height:18px;word-break:break-all;';
  status.textContent = '点击按钮→助手执行（需打开批量日常并勾选账号）';

  // 折叠/展开
  var collapsed = false;
  function setCollapsed(v) {
    collapsed = v;
    body.style.display = v ? 'none' : 'block';
    status.style.display = v ? 'none' : 'block';
    document.getElementById('xyzw_tb_toggle').textContent = v ? '▸' : '▾';
  }

  // 构建分组（手风琴）
  GROUPS.forEach(function (g) {
    var wrap = document.createElement('div');
    wrap.style.cssText = 'margin-bottom:6px;border:1px solid #2f3542;border-radius:8px;overflow:hidden;';

    var gh = document.createElement('div');
    gh.style.cssText = 'padding:6px 8px;background:rgba(255,255,255,0.04);cursor:pointer;'
      + 'font-weight:600;color:#69c0ff;display:flex;justify-content:space-between;';
    gh.innerHTML = '<span>' + g.group + '</span><span class="xyzw_tb_garr">▾</span>';

    var gb = document.createElement('div');
    gb.style.cssText = 'padding:6px;display:grid;grid-template-columns:1fr 1fr;gap:5px;';

    g.items.forEach(function (it) {
      var btn = document.createElement('button');
      btn.textContent = it.label;
      btn.style.cssText = 'padding:6px 4px;border:1px solid #3a3f4b;border-radius:6px;'
        + 'background:#2b3a55;color:#e8e8e8;cursor:pointer;font-size:12px;';
      btn.onmouseenter = function () { btn.style.background = '#3b4f73'; };
      btn.onmouseleave = function () { btn.style.background = '#2b3a55'; };
      btn.onclick = function () {
        var ok = postToHelper(
          it.kind === 'modal' ? 'XYZW_TOOLBOX_OPEN' : 'XYZW_TOOLBOX_RUN',
          it.kind === 'modal' ? { key: it.name } : { name: it.name, label: it.label }
        );
        status.textContent = ok ? ('已发送: ' + it.label) : '未连接到助手（请打开批量日常页面）';
      };
      gb.appendChild(btn);
    });

    var groupCollapsed = false;
    gh.onclick = function () {
      groupCollapsed = !groupCollapsed;
      gb.style.display = groupCollapsed ? 'none' : 'grid';
      gh.querySelector('.xyzw_tb_garr').textContent = groupCollapsed ? '▸' : '▾';
    };

    wrap.appendChild(gh);
    wrap.appendChild(gb);
    body.appendChild(wrap);
  });

  root.appendChild(header);
  root.appendChild(body);
  root.appendChild(status);
  (document.body || document.documentElement).appendChild(root);

  document.getElementById('xyzw_tb_toggle').onclick = function () { setCollapsed(!collapsed); };
  document.getElementById('xyzw_tb_close').onclick = function () {
    if (root && root.parentNode) root.parentNode.removeChild(root);
  };

  // 接收助手回传的结果
  window.addEventListener('message', function (e) {
    var d = e && e.data;
    if (d && d.type === 'XYZW_TOOLBOX_RESULT' && d.message) {
      status.textContent = d.message;
    }
  });

  // ==================== 拖拽 ====================
  var dragging = false, offX = 0, offY = 0;
  header.onmousedown = function (ev) {
    if (ev.target.id === 'xyzw_tb_toggle' || ev.target.id === 'xyzw_tb_close') return;
    dragging = true;
    var rect = root.getBoundingClientRect();
    offX = ev.clientX - rect.left;
    offY = ev.clientY - rect.top;
    ev.preventDefault();
  };
  document.addEventListener('mousemove', function (ev) {
    if (!dragging) return;
    var x = ev.clientX - offX, y = ev.clientY - offY;
    x = Math.max(0, Math.min(x, window.innerWidth - root.offsetWidth));
    y = Math.max(0, Math.min(y, window.innerHeight - root.offsetHeight));
    root.style.left = x + 'px';
    root.style.top = y + 'px';
    root.style.right = 'auto';
  });
  document.addEventListener('mouseup', function () { dragging = false; });

  console.log('[肝王工具箱] 面板已挂载，共 ' + GROUPS.length + ' 个模块');
})();
