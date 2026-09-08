/**
 * 自动蟠桃（蟠桃园自动上船助手）
 * - 由「批量日常 → 日常 → 自动蟠桃」按钮或游戏增强「自动蟠桃」开关注入到游戏窗口(game.html)执行
 * - 依赖游戏客户端内的 LEGION_PAYLOAD 模块(window.__require + ModuleManager)
 * - 能力：自动进场/布阵(主阵容)/登上蟠桃船/护车攻击/使用车辆道具/拾取/复活后重新进场
 * - 暴露 window.__LP_SMART__，支持 localStorage '__peach_auto_run__' = '1' 时自动启动
 */
(function () {
  'use strict';

  // ── 防重复注入（同版本直接跳过，新版先清理旧实例再覆盖） ──
  var VERSION = '1.0.0';
  if (window.__LP_SMART__) {
    if (window.__LP_SMART_VERSION__ === VERSION) return;
    try { window.__LP_SMART__.stopTimer(); } catch (e) {}
  }
  window.__LP_SMART_VERSION__ = VERSION;
  var AUTO_RUN_KEY = '__peach_auto_run__';

  var CFG = {
    tickMs: 800,
    enterCooldownMs: 10000,
    battleCooldownMs: 2200,
    moveCooldownMs: 3200,
    pickCooldownMs: 2600,
    useItemCooldownMs: 5000,
    deployCooldownMs: 5000,
    deployEnterDelayMs: 1200,
    reviveReadyGraceMs: 90000,
    attackRange: 1,
    maxRetries: 3,
    debug: true,
    verboseLog: false,
    strategy: {
      autoEnter: '自动进场',
      autoGetOnCar: '自动上车',
      autoAttack: '自动攻击',
      autoPickItem: '自动拾取',
      autoUseCarItem: '使用车辆道具',
      protectCar: '护车',
      autoOpenDeploy: '自动布阵',
      useMainTeam: '使用主阵容',
      carDistance: '车辆距离',
      priorityTarget: '目标优先级',
    },
  };

  var state = {
    running: false,
    lastEnter: 0,
    lastBattle: 0,
    lastMove: 0,
    lastPick: 0,
    lastUseItem: 0,
    lastDeployOpen: 0,
    currentCar: null,
    battleCount: 0,
    moveCount: 0,
    pickCount: 0,
    useItemCount: 0,
    deployCount: 0,
    deployPending: false,
    deployReady: false,
    deployBattlefieldId: '',
    lastSeenBattlefieldId: '',
    lastDeploySignature: '',
    deathCount: 0,
    wasDead: false,
    lastReviveSeconds: 0,
    lastDeathAt: 0,
    reviveDeadlineAt: 0,
    reviveReadyAt: 0,
    deployAfterRevivePending: false,
    lastForcedDeployAt: 0,
    errorCount: 0,
    lastError: '',
    enterPending: false,
    enterRetryCount: 0,
    lastSnapshot: null,
    taskLog: [],
  };

  var ui = {
    root: null,
    status: null,
    log: null,
    minimized: false,
    drag: null,
    moved: false,
    suppressClick: false,
  };

  var REQ_CANDIDATES = {
    ModuleManager: ['ModuleManager', '../modules/ModuleManager', './ModuleManager'],
    Configs: ['Configs', '../../../launcher/config/Configs', '../../../../launcher/config/Configs'],
    Types: ['types-legion-payload', './types-legion-payload', '../../modules/legionPayload/types-legion-payload'],
    LPSignal: ['LPSignal', './LPSignal', '../../modules/legionPayload/LPSignal'],
    DateUtil: ['DateUtil', '../core/utils/DateUtil', '../../core/utils/DateUtil'],
    ServerData: ['ServerData', '../orange/data/ServerData', '../../orange/data/ServerData'],
  };

  function reqOne(names) {
    if (!window.__require) return null;
    for (var i = 0; i < names.length; i++) {
      try {
        var mod = window.__require(names[i]);
        if (mod) return mod;
      } catch (_) {
        // try next
      }
    }
    return null;
  }

  function req(name) {
    return reqOne(REQ_CANDIDATES[name] || [name]);
  }

  function getServerTime() {
    var DateUtil = req('DateUtil');
    var value = DateUtil && (DateUtil.default ? DateUtil.default.serverTime : DateUtil.serverTime);
    return typeof value === 'number' ? value : Date.now();
  }

  function getModules() {
    var ModuleManager = req('ModuleManager');
    var Configs = req('Configs');
    var Types = req('Types');
    if (!ModuleManager || !Configs) return null;
    return { ModuleManager: ModuleManager, Configs: Configs, Types: Types || {} };
  }

  function getLP() {
    var mods = getModules();
    if (!mods || !mods.Configs || !mods.Configs.ModuleType) return null;
    try {
      return mods.ModuleManager.GET_MODULE(mods.Configs.ModuleType.LEGION_PAYLOAD);
    } catch (_) {
      return null;
    }
  }

  function log() {
    if (CFG.debug) console.log.apply(console, ['[自动蟠桃]'].concat(Array.prototype.slice.call(arguments)));
  }

  function logError() {
    state.errorCount++;
    var parts = Array.prototype.slice.call(arguments);
    state.lastError = parts.map(function (x) { return String((x && x.message) || x); }).join(' ');
    console.error.apply(console, ['[自动蟠桃错误]'].concat(parts));
    addTask('error', state.lastError);
  }

  function addTask(type, message, data) {
    state.taskLog.unshift({ at: new Date().toLocaleTimeString(), type: type, message: message, data: data });
    if (state.taskLog.length > 100) state.taskLog.length = 100;
    renderUI();
  }

  function shouldRun(last, cooldown, now) {
    return now - last >= cooldown;
  }

  function forEachMapLike(value, fn) {
    if (!value) return;
    if (typeof value.forEach === 'function') {
      value.forEach(fn);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(fn);
      return;
    }
    if (typeof value === 'object') {
      Object.keys(value).forEach(function (key) { fn(value[key], key); });
    }
  }

  function pointOf(obj) {
    var p = obj && (obj.position || obj.pos || (obj.serverData && obj.serverData.position)) || obj;
    if (!p) return null;
    var x = Number(p.x);
    var y = Number(p.y);
    return Number.isFinite(x) && Number.isFinite(y) ? { x: x, y: y } : null;
  }

  function getId(obj) {
    if (!obj) return null;
    var keys = Array.prototype.slice.call(arguments, 1);
    for (var i = 0; i < keys.length; i++) {
      var value = obj[keys[i]] != null ? obj[keys[i]] : (obj.serverData && obj.serverData[keys[i]]);
      if (value !== undefined && value !== null && value !== '') return value;
    }
    return null;
  }

  function distance(a, b) {
    var pa = pointOf(a);
    var pb = pointOf(b);
    if (!pa || !pb) return Infinity;
    return Math.abs(pa.x - pb.x) + Math.abs(pa.y - pb.y);
  }

  function samePoint(a, b) {
    var pa = pointOf(a);
    var pb = pointOf(b);
    return !!pa && !!pb && pa.x === pb.x && pa.y === pb.y;
  }

  function getReviveSeconds(role, now) {
    if (now === undefined) now = getServerTime();
    var rawSeconds = role && (role.reviveTime != null ? role.reviveTime : (role.reviveSeconds != null ? role.reviveSeconds : (role.remainReviveTime != null ? role.remainReviveTime : (role.serverData && role.serverData.reviveTime))));
    var seconds = Number(rawSeconds);
    if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds);

    var rawAt = role && (role.reviveAt != null ? role.reviveAt : (role.reviveTimeAt != null ? role.reviveTimeAt : (role.serverData && role.serverData.reviveAt)));
    var reviveAt = Number(rawAt);
    if (!Number.isFinite(reviveAt) || reviveAt <= 0) return 0;
    var nowSeconds = now > 1e12 ? now / 1000 : now;
    var reviveSeconds = reviveAt > 1e12 ? reviveAt / 1000 : reviveAt;
    return Math.max(0, Math.ceil(reviveSeconds - nowSeconds));
  }

  function getTrackedReviveSeconds(now) {
    if (now === undefined) now = getServerTime();
    if (!state.reviveDeadlineAt) return state.lastReviveSeconds || 0;
    return Math.max(0, Math.ceil((state.reviveDeadlineAt - now) / 1000));
  }

  function markReviveReady(now) {
    if (now === undefined) now = getServerTime();
    state.wasDead = false;
    state.lastReviveSeconds = 0;
    state.reviveDeadlineAt = 0;
    state.reviveReadyAt = now;
  }

  function isReviveReadyGrace(now) {
    if (now === undefined) now = getServerTime();
    return !!state.reviveReadyAt && now - state.reviveReadyAt <= CFG.reviveReadyGraceMs;
  }

  function clearReviveReady() {
    state.reviveReadyAt = 0;
  }

  function getBattlefield(lp) {
    if (!lp) lp = getLP();
    return lp && lp.lPWarData && lp.lPWarData.battlefield ? lp.lPWarData.battlefield : null;
  }

  function getSelf(bf) {
    if (!bf) bf = getBattlefield();
    return bf ? bf.self : null;
  }

  function isEnemy(self, role) {
    if (!self || !role) return false;
    var selfId = getId(self, 'roleId', 'id');
    var roleId = getId(role, 'roleId', 'id');
    if (selfId && roleId && selfId === roleId) return false;
    if (role.isDead || role.dead) return false;
    if (role.legionId !== undefined && self.legionId !== undefined && role.legionId === self.legionId) return false;
    if (role.campId !== undefined && self.campId !== undefined && role.campId === self.campId) return false;
    return !!pointOf(role);
  }

  function isRoleOnCar(role, car) {
    var roleId = getId(role, 'roleId', 'id');
    if (!roleId || !car) return false;
    if (role.isOnCar) return true;
    if (car.memberMap && typeof car.memberMap.has === 'function' && car.memberMap.has(roleId)) return true;
    var queues = [car.friendQueue, car.enemyQueue, car.battleQueue, car.members, car.memberList];
    for (var i = 0; i < queues.length; i++) {
      var list = queues[i];
      if (Array.isArray(list) && list.some(function (item) { return getId(item, 'roleId', 'id') === roleId; })) return true;
    }
    return false;
  }

  function getCars(bf) {
    var cars = [];
    forEachMapLike(bf && bf.carData, function (car) {
      if (car && !car.isEndMarch) cars.push(car);
    });
    return cars;
  }

  function getRoles(bf) {
    var roles = [];
    var source = bf && (bf.roles || bf.roleData || bf.playerData);
    forEachMapLike(source, function (role) {
      if (role) roles.push(role);
    });
    return roles;
  }

  function getItems(bf) {
    var items = [];
    var source = bf && (bf.itemData || bf.items || bf.dropItemData);
    forEachMapLike(source, function (item) {
      if (item && pointOf(item)) items.push(item);
    });
    return items;
  }

  function pickBestCar(bf, self) {
    var cars = getCars(bf);
    if (!cars.length || !pointOf(self)) return null;
    var onCar = null;
    for (var i = 0; i < cars.length; i++) {
      if (isRoleOnCar(self, cars[i])) { onCar = cars[i]; break; }
    }
    if (onCar) return onCar;
    var best = null;
    var bestDist = Infinity;
    for (var j = 0; j < cars.length; j++) {
      var d = distance(self, cars[j]);
      if (Number.isFinite(d) && d < bestDist) { bestDist = d; best = cars[j]; }
    }
    return best;
  }

  function pickBestEnemy(bf, self, car) {
    var enemies = getRoles(bf)
      .filter(function (role) { return isEnemy(self, role); })
      .map(function (role) {
        return { role: role, dist: distance(self, role), carDist: car ? distance(role, car) : Infinity, onCar: car ? isRoleOnCar(role, car) : !!role.isOnCar };
      })
      .filter(function (x) { return x.dist <= CFG.attackRange; });
    if (!enemies.length) return null;
    if (CFG.strategy.priorityTarget === 'onCar') {
      var hit = null;
      for (var i = 0; i < enemies.length; i++) {
        if (enemies[i].onCar) { hit = enemies[i].role; break; }
      }
      if (hit) return hit;
    }
    if (CFG.strategy.priorityTarget === 'nearCar' && car) {
      var near = enemies
        .filter(function (x) { return x.carDist <= CFG.strategy.carDistance; })
        .sort(function (a, b) { return (a.carDist - b.carDist) || (a.dist - b.dist); });
      if (near.length) return near[0].role;
    }
    enemies.sort(function (a, b) { return a.dist - b.dist; });
    return enemies[0].role;
  }

  function pickBestItem(bf, self) {
    var items = getItems(bf)
      .map(function (item) { return { item: item, dist: distance(self, item) }; })
      .filter(function (x) { return Number.isFinite(x.dist); })
      .sort(function (a, b) { return a.dist - b.dist; });
    return items.length ? items[0].item : null;
  }

  function makePoint(x, y) {
    return { x: Number(x), y: Number(y) };
  }

  function buildPath(lp, target) {
    var bf = getBattlefield(lp);
    var self = getSelf(bf);
    var selfPos = pointOf(self);
    var targetPos = pointOf(target);
    if (!selfPos || !targetPos) return null;
    if (samePoint(selfPos, targetPos)) return [];
    var sourceMap = (lp && lp.lPWarData && lp.lPWarData.sourceMap) || lp.sourceMap || (bf && bf.sourceMap);
    try {
      if (sourceMap && sourceMap.map && sourceMap.map.refreshMarchData) {
        sourceMap.map.refreshMarchData(selfPos.x, selfPos.y);
      }
      if (sourceMap && typeof sourceMap.marchArr === 'function') {
        var arr = sourceMap.marchArr(targetPos.x, targetPos.y) || [];
        var path = arr.slice().reverse().map(pointOf).filter(Boolean);
        if (path.length) {
          var last = path[path.length - 1];
          if (last.x !== targetPos.x || last.y !== targetPos.y) path.push(targetPos);
          return path.map(function (p) { return makePoint(p.x, p.y); });
        }
      }
    } catch (error) {
      if (CFG.verboseLog) console.log('[自动蟠桃] 寻路失败', error);
    }
    return [makePoint(targetPos.x, targetPos.y)];
  }

  function sendMoveTo(lp, target, carId) {
    var path = buildPath(lp, target);
    if (!path) return false;
    if (!path.length) return true;
    if (carId && typeof lp.sendGetCar === 'function') {
      lp.sendGetCar(carId, path);
    } else if (typeof lp.sendMarch === 'function') {
      lp.sendMarch(path);
    } else {
      return false;
    }
    state.moveCount++;
    addTask('ok', '移动到 ' + pointText(target) + '，路径 ' + path.length + ' 步');
    return true;
  }

  function safeCall(name, fn) {
    try {
      var result = fn();
      addTask('ok', name + ' 已发送');
      return result;
    } catch (error) {
      logError(name + ' 失败', error);
      return null;
    }
  }

  function getRoleData() {
    var ServerData = req('ServerData');
    return ServerData ? ServerData.ROLE : null;
  }

  function getHeroIdFromTeamEntry(entry) {
    if (!entry) return 0;
    var heroId = Number(entry.heroId != null ? entry.heroId : (entry.id != null ? entry.id : entry));
    return Number.isFinite(heroId) && heroId > 0 ? heroId : 0;
  }

  function buildMainTeamDeployPayload() {
    var role = getRoleData();
    var battleTeam = new Map();
    forEachMapLike(role && role.battleTeam, function (entry, slot) {
      var heroId = getHeroIdFromTeamEntry(entry);
      var slotId = Number(slot);
      if (heroId && Number.isFinite(slotId)) battleTeam.set(slotId, heroId);
    });
    return {
      battleTeam: battleTeam,
      lordWeaponId: Number((role && role.lordWeaponId) || 0) || 0,
      petUId: (role && role.petData && role.petData.petUId) || (role && role.petUId) || '',
    };
  }

  function deploySignature(payload) {
    if (!payload || !payload.battleTeam || !payload.battleTeam.size) return '';
    var team = [];
    payload.battleTeam.forEach(function (heroId, slot) { team.push(slot + ':' + heroId); });
    team.sort();
    return team.join('|') + '|w:' + (payload.lordWeaponId || 0) + '|p:' + (payload.petUId || '');
  }

  function deployMainTeam(lp, force) {
    if (!lp) {
      addTask('error', '未找到 LEGION_PAYLOAD 模块');
      return false;
    }
    if (!lp.sendSetBattleTeam && !(lp.deployData && lp.deployData.sendSetBattleTeam)) {
      addTask('error', '未找到蟠桃园保存布阵接口');
      return false;
    }
    var payload = buildMainTeamDeployPayload();
    if (!payload.battleTeam.size) {
      addTask('error', 'main team is empty, cannot deploy');
      return false;
    }
    var bf = getBattlefield(lp);
    var battlefieldId = (bf && bf.id) || '';
    var signature = deploySignature(payload);
    if (!force && state.deployReady && state.deployBattlefieldId === battlefieldId && state.lastDeploySignature === signature) return true;
    if (state.deployPending) return true;

    state.deployPending = true;
    state.deployReady = false;
    state.deployBattlefieldId = battlefieldId;
    state.lastDeploySignature = signature;

    var send = function () {
      if (lp.deployData && lp.deployData.dealDeploy) {
        return Promise.resolve(lp.deployData.dealDeploy(payload.battleTeam, payload.lordWeaponId, payload.petUId))
          .then(function () {
            return lp.sendSetBattleTeam ? lp.sendSetBattleTeam(payload.battleTeam, payload.lordWeaponId, payload.petUId) : lp.deployData.sendSetBattleTeam();
          });
      }
      return lp.sendSetBattleTeam(payload.battleTeam, payload.lordWeaponId, payload.petUId);
    };

    try {
      var result = send();
      Promise.resolve(result)
        .then(function () {
          state.deployCount++;
          state.deployReady = true;
          state.deployBattlefieldId = battlefieldId;
          addTask('ok', '布阵已提交：' + payload.battleTeam.size + ' 个武将');
          updateSnapshot();
        })
        .catch(function (error) {
          state.deployReady = false;
          state.lastDeploySignature = '';
          logError('布阵失败', error);
        })
        .finally(function () {
          state.deployPending = false;
        });
      return true;
    } catch (error) {
      state.deployPending = false;
      state.deployReady = false;
      state.lastDeploySignature = '';
      logError('布阵失败', error);
      return false;
    }
  }

  function resetDeployState() {
    state.deployReady = false;
    state.deployBattlefieldId = '';
    state.lastDeploySignature = '';
  }

  function forceDeployOnce(lp, reason, now, enterAfter, ignoreCooldown) {
    if (!CFG.strategy.autoOpenDeploy) return false;
    if (state.deployPending) return true;
    if (!ignoreCooldown && !shouldRun(state.lastForcedDeployAt, CFG.deployCooldownMs, now)) return false;
    resetDeployState();
    state.lastDeployOpen = now;
    state.lastForcedDeployAt = now;
    addTask('info', reason);
    var ok = deployMainTeam(lp, true);
    if (ok && enterAfter) {
      setTimeout(function () {
        var nextLp = getLP();
        if (state.running && nextLp) tryEnterBattle(nextLp, true);
      }, CFG.deployEnterDelayMs);
    }
    return ok;
  }

  function tryEnterBattle(lp, force) {
    var now = getServerTime();
    if (!force && !CFG.strategy.autoEnter) return false;
    if (!force && !shouldRun(state.lastEnter, CFG.enterCooldownMs, now)) return false;
    if (!lp || !lp.startBattle) return false;
    state.lastEnter = now;
    state.enterPending = true;
    state.enterRetryCount++;
    if (state.enterRetryCount > CFG.maxRetries) {
      state.enterPending = false;
      state.enterRetryCount = 0;
      addTask('error', '进场重试次数过多，已停止自动进场');
      return false;
    }
    safeCall('进入战场', function () { return lp.startBattle(force); });
    return true;
  }

  function ensureDeployReady(lp, self, now) {
    if (!self || self.isDead) return false;
    if (!CFG.strategy.autoOpenDeploy) return true;
    var bf = getBattlefield(lp);
    var battlefieldId = (bf && bf.id) || '';
    if (state.deployReady && state.deployBattlefieldId === battlefieldId) return true;
    if (state.deployPending) return false;
    if (!shouldRun(state.lastDeployOpen, CFG.deployCooldownMs, now)) return false;
    state.lastDeployOpen = now;
    if (CFG.strategy.useMainTeam && deployMainTeam(lp, false)) return false;
    if (lp && lp.sendStart) safeCall('open deploy', function () { return lp.sendStart(); });
    return false;
  }

  function tick() {
    if (!state.running) return;
    try {
      var lp = getLP();
      if (!lp) return;
      var bf = getBattlefield(lp);
      var now = getServerTime();

      if (!bf || !bf.self) {
        if (state.deployAfterRevivePending || state.wasDead) {
          var reviveLeft = getTrackedReviveSeconds(now);
          if (reviveLeft <= 0) {
            markReviveReady(now);
            if (forceDeployOnce(lp, '复活倒计时结束，自动布阵并进场', now, true, true)) {
              state.deployAfterRevivePending = false;
            }
          }
        }
        tryEnterBattle(lp, false);
        updateSnapshot();
        return;
      }

      if (state.enterPending) {
        state.enterPending = false;
        state.enterRetryCount = 0;
        resetDeployState();
        addTask('ok', '已进入战场');
      }

      var self = bf.self;
      var currentBattlefieldId = (bf && bf.id) || 'unknown';
      if (state.lastSeenBattlefieldId !== currentBattlefieldId) {
        state.lastSeenBattlefieldId = currentBattlefieldId;
        forceDeployOnce(lp, '进入战场，自动布阵一次', now, false, true);
      }

      if (state.deployBattlefieldId && bf && state.deployBattlefieldId !== bf.id) {
        resetDeployState();
      }

      if ((self.isDead || self.dead) && isReviveReadyGrace(now)) {
        state.lastReviveSeconds = 0;
        state.reviveDeadlineAt = 0;
        if (forceDeployOnce(lp, '复活已就绪，自动布阵并进场', now, true, false)) {
          state.deployAfterRevivePending = false;
        }
        updateSnapshot();
        return;
      }

      if (self.isDead || self.dead) {
        var reviveSeconds = getReviveSeconds(self, now);
        if (!state.wasDead) {
          state.deathCount++;
          state.lastDeathAt = now;
          state.wasDead = true;
          state.lastReviveSeconds = reviveSeconds;
          state.reviveDeadlineAt = now + Math.max(1, reviveSeconds || 0) * 1000;
          state.deployAfterRevivePending = true;
          addTask('info', '战斗失败，等待复活：' + (state.lastReviveSeconds || '-') + '秒');
        } else {
          state.lastReviveSeconds = getTrackedReviveSeconds(now);
        }
        if (state.deployAfterRevivePending && getTrackedReviveSeconds(now) <= 0) {
          markReviveReady(now);
          if (forceDeployOnce(lp, '复活倒计时结束，自动布阵并进场', now, true, true)) {
            state.deployAfterRevivePending = false;
          }
        }
        updateSnapshot();
        return;
      }

      clearReviveReady();
      if (state.wasDead) {
        state.wasDead = false;
        state.lastReviveSeconds = 0;
        state.reviveDeadlineAt = 0;
        addTask('ok', '已复活，继续执行');
        if (state.deployAfterRevivePending) {
          state.deployAfterRevivePending = false;
          forceDeployOnce(lp, '复活完成，自动布阵并进场', now, true, true);
        } else {
          state.deployAfterRevivePending = false;
        }
      }

      ensureDeployReady(lp, self, now);
      state.currentCar = pickBestCar(bf, self);

      if (CFG.strategy.autoPickItem && shouldRun(state.lastPick, CFG.pickCooldownMs, now)) {
        var item = pickBestItem(bf, self);
        if (item && distance(self, item) <= 1 && lp.sendPickItem) {
          state.lastPick = now;
          state.pickCount++;
          safeCall('拾取道具', function () { return lp.sendPickItem(); });
        }
      }

      if (CFG.strategy.autoUseCarItem && state.currentCar && shouldRun(state.lastUseItem, CFG.useItemCooldownMs, now)) {
        var carId = getId(state.currentCar, 'carId', 'id');
        if (carId && lp.sendUse) {
          state.lastUseItem = now;
          state.useItemCount++;
          safeCall('使用车辆道具 ' + carId, function () { return lp.sendUse(carId); });
        }
      }

      if (CFG.strategy.autoGetOnCar && state.currentCar && !isRoleOnCar(self, state.currentCar)) {
        var targetCarId = getId(state.currentCar, 'carId', 'id');
        if (targetCarId && shouldRun(state.lastMove, CFG.moveCooldownMs, now)) {
          state.lastMove = now;
          sendMoveTo(lp, state.currentCar, targetCarId);
        }
      }

      if (CFG.strategy.autoAttack && shouldRun(state.lastBattle, CFG.battleCooldownMs, now)) {
        var enemy = pickBestEnemy(bf, self, state.currentCar);
        var enemyId = getId(enemy, 'roleId', 'id');
        if (enemyId && lp.sendBattle) {
          state.lastBattle = now;
          state.battleCount++;
          safeCall('攻击 ' + enemyId, function () { return lp.sendBattle(enemyId); });
        }
      }

      updateSnapshot();
    } catch (error) {
      logError('主循环异常', error);
      if (state.errorCount > CFG.maxRetries) {
        state.running = false;
        syncAutoRunFlag();
        addTask('error', '错误次数过多，已自动暂停');
      }
    }
  }

  function updateSnapshot() {
    state.lastSnapshot = getDetailedStatus();
    renderUI();
  }

  function pointText(value) {
    var p = pointOf(value);
    return p ? p.x + ',' + p.y : '-';
  }

  function getDetailedStatus() {
    var lp = getLP();
    var bf = getBattlefield(lp);
    var mods = getModules();
    if (!lp) return { ready: false, status: '未找到 LEGION_PAYLOAD 模块' };
    if (!bf || !bf.self) {
      return {
        ready: true,
        status: '未进入战场',
        stage: lp.lpMatchDay ? lp.lpMatchDay.stage : undefined,
        isBattleDay: !!lp.isBattleDay,
        isSignUp: !!(lp.lpMatchDay && lp.lpMatchDay.isSignUp),
        hasRed: lp.hasRed ? !!lp.hasRed() : false,
      };
    }
    var self = bf.self;
    var reviveSeconds = isReviveReadyGrace() ? 0 : (state.wasDead ? getTrackedReviveSeconds() : getReviveSeconds(self));
    var car = state.currentCar || pickBestCar(bf, self);
    var roles = getRoles(bf);
    var enemies = roles.filter(function (role) { return isEnemy(self, role); });
    var nearbyEnemies = enemies.filter(function (role) { return distance(self, role) <= CFG.attackRange; });
    var cars = getCars(bf);
    var items = getItems(bf);
    return {
      ready: true,
      status: '战场中',
      bfId: bf.id,
      selfId: getId(self, 'roleId', 'id'),
      selfState: self.state,
      selfPos: pointOf(self),
      isDead: !!(self.isDead || self.dead),
      reviveSeconds: reviveSeconds,
      isOnCar: !!(car && isRoleOnCar(self, car)),
      stage: lp.lpMatchDay ? lp.lpMatchDay.stage : undefined,
      stageName: stageName(lp.lpMatchDay && lp.lpMatchDay.stage, mods && mods.Types),
      carCount: cars.length,
      currentCarId: getId(car, 'carId', 'id'),
      currentCarPos: pointOf(car),
      enemyCount: enemies.length,
      nearbyEnemyCount: nearbyEnemies.length,
      itemCount: items.length,
      nearestItemPos: pointOf(pickBestItem(bf, self)),
    };
  }

  function stageName(value, Types) {
    var LPStage = Types && Types.LPStage;
    if (!LPStage || value === undefined || value === null) return value == null ? '-' : String(value);
    return LPStage[value] || String(value);
  }

  // ── 同步自动运行标记（start/stop 与 localStorage 双向，供批量页按钮/多窗口联动） ──
  function syncAutoRunFlag() {
    try {
      if (state.running) localStorage.setItem(AUTO_RUN_KEY, '1');
      else localStorage.removeItem(AUTO_RUN_KEY);
    } catch (e) {}
  }

  // ── UI（迷你状态面板） ──
  function cssText() {
    return [
      '#lp-smart-panel{position:fixed;right:16px;bottom:16px;z-index:2147483647;width:min(360px,calc(100vw - 24px));max-height:min(600px,calc(100vh - 24px));color:#edf2f7;background:rgba(18,22,28,.95);border:1px solid rgba(255,255,255,.14);border-radius:8px;box-shadow:0 16px 44px rgba(0,0,0,.36);font:12px/1.4 system-ui,-apple-system,Segoe UI,sans-serif;overflow:hidden;touch-action:none;}',
      '#lp-smart-panel.lp-min{width:58px;height:58px;max-height:58px;border-radius:50%;background:rgba(28,22,30,.92);border-color:rgba(255,174,201,.72);}',
      '#lp-smart-panel *{box-sizing:border-box;}',
      '#lp-smart-panel .lp-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;border-bottom:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.05);cursor:pointer;user-select:none;}',
      '#lp-smart-panel.lp-min .lp-head{width:58px;height:58px;padding:0;justify-content:center;}',
      '#lp-smart-panel .lp-title{font-weight:700;font-size:13px;}',
      '#lp-smart-panel button,#lp-smart-panel select{height:26px;border:1px solid rgba(255,255,255,.16);border-radius:6px;color:#eef3f8;background:rgba(255,255,255,.08);padding:0 8px;font:inherit;cursor:pointer;}',
      '#lp-smart-panel button:hover,#lp-smart-panel select:hover{background:rgba(255,255,255,.14);}',
      '#lp-smart-panel button[data-active="true"]{color:#101418;background:#7ed6a5;border-color:#7ed6a5;}',
      '#lp-smart-panel .lp-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}',
      '#lp-smart-panel .lp-body{display:grid;gap:8px;padding:8px;}',
      '#lp-smart-panel.lp-min .lp-body{display:none;}',
      '#lp-smart-panel .lp-card{border:1px solid rgba(255,255,255,.1);border-radius:6px;padding:6px 8px;background:rgba(255,255,255,.045);}',
      '#lp-smart-panel .lp-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px 8px;}',
      '#lp-smart-panel .lp-stat{min-width:0;color:#aeb8c5;}',
      '#lp-smart-panel .lp-stat b{display:block;color:#fff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '#lp-smart-panel .lp-log{max-height:140px;overflow:auto;display:grid;gap:4px;color:#d7dee8;}',
      '#lp-smart-panel .lp-log-item{display:grid;grid-template-columns:64px 1fr;gap:6px;}',
      '#lp-smart-panel .lp-log-item[data-type="error"]{color:#ffaaa3;}',
      '#lp-smart-panel .lp-log-item[data-type="ok"]{color:#9fe6ba;}',
      '@media (max-width:520px){#lp-smart-panel{left:8px;right:8px;bottom:8px;width:auto;max-height:55vh;}#lp-smart-panel.lp-min{left:auto;right:10px;bottom:10px;width:58px;height:58px;}}',
    ].join('\n');
  }

  var UI_POS_KEY = 'lp-smart-panel-pos-v1';

  function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

  function loadPanelPos() {
    try {
      var raw = localStorage.getItem(UI_POS_KEY);
      if (!raw) return null;
      var data = JSON.parse(raw);
      var x = Number(data.x);
      var y = Number(data.y);
      return Number.isFinite(x) && Number.isFinite(y) ? { x: x, y: y } : null;
    } catch (_) { return null; }
  }

  function savePanelPos(pos) {
    try { localStorage.setItem(UI_POS_KEY, JSON.stringify(pos)); } catch (_) {}
  }

  function applyPanelPos(root, pos) {
    if (!root || !pos) return;
    var width = root.offsetWidth || 58;
    var height = root.offsetHeight || 58;
    var x = clamp(Number(pos.x) || 0, 0, Math.max(0, window.innerWidth - width));
    var y = clamp(Number(pos.y) || 0, 0, Math.max(0, window.innerHeight - height));
    root.style.left = x + 'px';
    root.style.top = y + 'px';
    root.style.right = 'auto';
    root.style.bottom = 'auto';
  }

  function initPanelDrag(root) {
    root.addEventListener('pointerdown', function (event) {
      var head = event.target.closest ? event.target.closest('.lp-head') : null;
      if (!head) return;
      if (!root.classList.contains('lp-min') && event.target.closest && event.target.closest('button,select')) return;
      var rect = root.getBoundingClientRect();
      ui.drag = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top, startedMinimized: root.classList.contains('lp-min') };
      ui.moved = false;
      if (root.setPointerCapture) root.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    root.addEventListener('pointermove', function (event) {
      if (!ui.drag || event.pointerId !== ui.drag.pointerId) return;
      var dx = Math.abs(event.clientX - ui.drag.startX);
      var dy = Math.abs(event.clientY - ui.drag.startY);
      if (dx + dy > 4) ui.moved = true;
      if (!ui.moved) return;
      var width = root.offsetWidth || 58;
      var height = root.offsetHeight || 58;
      var x = clamp(event.clientX - ui.drag.offsetX, 0, Math.max(0, window.innerWidth - width));
      var y = clamp(event.clientY - ui.drag.offsetY, 0, Math.max(0, window.innerHeight - height));
      root.style.left = x + 'px';
      root.style.top = y + 'px';
      root.style.right = 'auto';
      root.style.bottom = 'auto';
      event.preventDefault();
    });
    var finish = function (event) {
      if (!ui.drag || event.pointerId !== ui.drag.pointerId) return;
      if (root.releasePointerCapture) root.releasePointerCapture(event.pointerId);
      if (ui.moved) {
        var rect = root.getBoundingClientRect();
        savePanelPos({ x: rect.left, y: rect.top });
      } else if (ui.drag.startedMinimized) {
        ui.suppressClick = true;
        toggleMinimized();
      }
      ui.drag = null;
      setTimeout(function () { ui.moved = false; ui.suppressClick = false; }, 0);
    };
    root.addEventListener('pointerup', finish);
    root.addEventListener('pointercancel', finish);
  }

  function toggleMinimized() {
    if (!ui.root) return;
    ui.minimized = !ui.minimized;
    ui.root.classList.toggle('lp-min', ui.minimized);
    var rect = ui.root.getBoundingClientRect();
    applyPanelPos(ui.root, { x: rect.left, y: rect.top });
    var nextRect = ui.root.getBoundingClientRect();
    savePanelPos({ x: nextRect.left, y: nextRect.top });
    var btn = ui.root.querySelector('[data-action="min"]');
    if (btn) btn.title = ui.minimized ? '展开助手' : '收起助手';
  }

  function initUI() {
    if (ui.root || !document.body) return;
    var style = document.createElement('style');
    style.id = 'lp-smart-style';
    style.textContent = cssText();
    document.head.appendChild(style);

    var root = document.createElement('div');
    root.id = 'lp-smart-panel';
    root.innerHTML =
      '<div class="lp-head"><div class="lp-title">🍑 自动蟠桃</div>' +
      '<div class="lp-row">' +
      '<button type="button" data-action="toggleRun"></button>' +
      '<button type="button" data-action="min" title="收起为圆形图标">-</button></div></div>' +
      '<div class="lp-body">' +
      '<div class="lp-card lp-stats" data-role="status"></div>' +
      '<div class="lp-card">' +
      '<div class="lp-row">' +
      '<button type="button" data-action="autoEnter">进场</button>' +
      '<button type="button" data-action="autoCar">上车</button>' +
      '<button type="button" data-action="autoAttack">攻击</button>' +
      '<button type="button" data-action="autoPick">拾取</button>' +
      '<button type="button" data-action="autoUse">道具</button>' +
      '<button type="button" data-action="autoDeploy">布阵</button>' +
      '</div>' +
      '<div class="lp-row" style="margin-top:6px">' +
      '<button type="button" data-action="enterNow">手动进场</button>' +
      '<button type="button" data-action="moveCar">去最近船</button>' +
      '<button type="button" data-action="attackNow">攻击</button>' +
      '<button type="button" data-action="clearLog">清空</button>' +
      '</div></div>' +
      '<div class="lp-card"><div class="lp-log" data-role="log"></div></div>' +
      '</div>';

    root.addEventListener('click', onPanelClick);
    document.body.appendChild(root);
    initPanelDrag(root);
    applyPanelPos(root, loadPanelPos());
    ui.root = root;
    ui.status = root.querySelector('[data-role="status"]');
    ui.log = root.querySelector('[data-role="log"]');
    renderUI();
  }

  function onPanelClick(event) {
    if (ui.suppressClick) { event.preventDefault(); event.stopPropagation(); return; }
    if (ui.moved) return;
    var button = event.target.closest ? event.target.closest('button') : null;
    if (!button) return;
    var action = button.dataset.action;
    var api = window.__LP_SMART__;
    if (action === 'toggleRun') { state.running ? api.stop() : api.start(); }
    else if (action === 'min') { toggleMinimized(); }
    else if (action === 'autoEnter') api.setStrategy('autoEnter', !CFG.strategy.autoEnter);
    else if (action === 'autoCar') api.setStrategy('autoGetOnCar', !CFG.strategy.autoGetOnCar);
    else if (action === 'autoAttack') api.setStrategy('autoAttack', !CFG.strategy.autoAttack);
    else if (action === 'autoPick') api.setStrategy('autoPickItem', !CFG.strategy.autoPickItem);
    else if (action === 'autoUse') api.setStrategy('autoUseCarItem', !CFG.strategy.autoUseCarItem);
    else if (action === 'autoDeploy') api.setStrategy('autoOpenDeploy', !CFG.strategy.autoOpenDeploy);
    else if (action === 'enterNow') api.enterNow();
    else if (action === 'moveCar') api.moveToCar();
    else if (action === 'attackNow') api.attackNearest();
    else if (action === 'clearLog') { state.taskLog.length = 0; renderUI(); }
  }

  function renderUI() {
    if (!ui.root) return;
    var detail = state.lastSnapshot || getDetailedStatus();
    setButton('toggleRun', state.running, state.running ? '暂停' : '启动');
    setButton('autoEnter', !!CFG.strategy.autoEnter);
    setButton('autoCar', !!CFG.strategy.autoGetOnCar);
    setButton('autoAttack', !!CFG.strategy.autoAttack);
    setButton('autoPick', !!CFG.strategy.autoPickItem);
    setButton('autoUse', !!CFG.strategy.autoUseCarItem);
    setButton('autoDeploy', !!CFG.strategy.autoOpenDeploy);

    var fields = [
      ['状态', detail.status || '-'],
      ['车辆', detail.currentCarId || '-'],
      ['自身', detail.selfPos ? pointText(detail.selfPos) : '-'],
      ['复活', detail.isDead ? ((detail.reviveSeconds != null ? detail.reviveSeconds : state.lastReviveSeconds) || '-') + '秒' : '-'],
      ['车上', detail.isOnCar ? '是' : '否'],
      ['移动/攻击', state.moveCount + '/' + state.battleCount],
      ['错误', state.errorCount],
    ];
    ui.status.replaceChildren.apply(ui.status, fields.map(function (pair) {
      var item = document.createElement('div');
      item.className = 'lp-stat';
      var b = document.createElement('b');
      b.textContent = String(pair[1]);
      item.appendChild(document.createTextNode(pair[0]));
      item.appendChild(b);
      return item;
    }));

    var items = state.taskLog.slice(0, 40).map(function (entry) {
      var row = document.createElement('div');
      row.className = 'lp-log-item';
      row.dataset.type = entry.type;
      var time = document.createElement('span');
      time.className = 'lp-log-time';
      time.textContent = entry.at;
      var msg = document.createElement('span');
      msg.textContent = entry.message;
      row.appendChild(time);
      row.appendChild(msg);
      return row;
    });
    ui.log.replaceChildren.apply(ui.log, items);
  }

  function setButton(action, active, text) {
    var btn = ui.root && ui.root.querySelector('[data-action="' + action + '"]');
    if (!btn) return;
    btn.dataset.active = String(active);
    if (text) btn.textContent = text;
  }

  function setStrategy(key, value) {
    if (!Object.prototype.hasOwnProperty.call(CFG.strategy, key)) return false;
    CFG.strategy[key] = value;
    addTask('info', key + ' = ' + String(value));
    renderUI();
    return true;
  }

  var timer = setInterval(tick, CFG.tickMs);
  var uiTimer = setInterval(updateSnapshot, 1000);

  window.__LP_SMART__ = {
    start: function () {
      state.running = true;
      state.errorCount = 0;
      addTask('info', '已启动');
      syncAutoRunFlag();
      renderUI();
    },
    stop: function () {
      state.running = false;
      addTask('info', '已暂停');
      syncAutoRunFlag();
      renderUI();
    },
    stopTimer: function () {
      clearInterval(timer);
      clearInterval(uiTimer);
      state.running = false;
      syncAutoRunFlag();
      if (ui.root) { try { ui.root.remove(); } catch (e) {} ui.root = null; }
      var st = document.getElementById('lp-smart-style');
      if (st) { try { st.remove(); } catch (e) {} }
    },
    setStrategy: setStrategy,
    setConfig: function (key, value) {
      if (!Object.prototype.hasOwnProperty.call(CFG, key) || key === 'strategy') return false;
      CFG[key] = value;
      addTask('info', key + ' = ' + String(value));
      renderUI();
      return true;
    },
    enterNow: function () {
      var lp = getLP();
      if (!lp) { addTask('error', '未找到 LEGION_PAYLOAD 模块'); return; }
      return tryEnterBattle(lp, true);
    },
    deployNow: function () {
      var lp = getLP();
      return deployMainTeam(lp, true);
    },
    moveToCar: function () {
      var lp = getLP();
      var bf = getBattlefield(lp);
      var self = getSelf(bf);
      var car = pickBestCar(bf, self);
      var carId = getId(car, 'carId', 'id');
      if (!lp || !bf || !self || !carId) { addTask('error', '没有可用车辆或未进入战场'); return; }
      state.currentCar = car;
      return sendMoveTo(lp, car, carId);
    },
    attackNearest: function () {
      var lp = getLP();
      var bf = getBattlefield(lp);
      var self = getSelf(bf);
      var car = state.currentCar || pickBestCar(bf, self);
      var enemy = pickBestEnemy(bf, self, car);
      var enemyId = getId(enemy, 'roleId', 'id');
      if (!lp || !lp.sendBattle || !enemyId) { addTask('error', 'no enemy in attack range'); return; }
      state.battleCount++;
      return safeCall('攻击 ' + enemyId, function () { return lp.sendBattle(enemyId); });
    },
    pickItem: function () {
      var lp = getLP();
      if (!lp || !lp.sendPickItem) { addTask('error', '未找到 sendPickItem'); return; }
      state.pickCount++;
      return safeCall('拾取道具', function () { return lp.sendPickItem(); });
    },
    useCarItem: function (carId) {
      var lp = getLP();
      var bf = getBattlefield(lp);
      var self = getSelf(bf);
      var car = null;
      if (carId) {
        var cars = getCars(bf);
        for (var i = 0; i < cars.length; i++) {
          if (String(getId(cars[i], 'carId', 'id')) === String(carId)) { car = cars[i]; break; }
        }
      }
      if (!car) car = state.currentCar || pickBestCar(bf, self);
      var id = getId(car, 'carId', 'id');
      if (!lp || !lp.sendUse || !id) { addTask('error', '没有可用车辆道具目标'); return; }
      state.useItemCount++;
      return safeCall('使用车辆道具 ' + id, function () { return lp.sendUse(id); });
    },
    diagnose: function () {
      var lp = getLP();
      var detail = getDetailedStatus();
      if (console.table) console.table(detail);
      log('LP module:', lp);
      addTask('info', 'diagnose done: ' + (detail.status || '-'));
      return detail;
    },
    getStats: function () {
      return {
        running: state.running,
        battleCount: state.battleCount,
        moveCount: state.moveCount,
        pickCount: state.pickCount,
        useItemCount: state.useItemCount,
        deployCount: state.deployCount,
        deployPending: state.deployPending,
        deployReady: state.deployReady,
        deployBattlefieldId: state.deployBattlefieldId,
        lastSeenBattlefieldId: state.lastSeenBattlefieldId,
        deathCount: state.deathCount,
        wasDead: state.wasDead,
        lastReviveSeconds: state.lastReviveSeconds,
        lastDeathAt: state.lastDeathAt,
        deployAfterRevivePending: state.deployAfterRevivePending,
        lastForcedDeployAt: state.lastForcedDeployAt,
        errorCount: state.errorCount,
        lastError: state.lastError,
        enterRetryCount: state.enterRetryCount,
        enterPending: state.enterPending,
        currentCarId: getId(state.currentCar, 'carId', 'id'),
        strategy: Object.assign({}, CFG.strategy),
      };
    },
    getDetailedStatus: getDetailedStatus,
    getStatus: function () { return Object.assign({}, state); },
    getConfig: function () { return Object.assign({}, CFG, { strategy: Object.assign({}, CFG.strategy) }); },
    resetStats: function () {
      state.battleCount = 0;
      state.moveCount = 0;
      state.pickCount = 0;
      state.useItemCount = 0;
      state.deathCount = 0;
      state.wasDead = false;
      state.lastReviveSeconds = 0;
      state.lastDeathAt = 0;
      state.reviveDeadlineAt = 0;
      state.reviveReadyAt = 0;
      state.deployAfterRevivePending = false;
      state.lastSeenBattlefieldId = '';
      state.lastForcedDeployAt = 0;
      state.errorCount = 0;
      state.lastError = '';
      state.enterRetryCount = 0;
      state.enterPending = false;
      addTask('info', 'stats reset');
      renderUI();
    },
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initUI, { once: true });
  } else {
    initUI();
  }

  addTask('info', '助手已加载，接口：window.__LP_SMART__');

  // ── 自动启动：localStorage 标记为 1（批量页「自动蟠桃」开启后，新开窗口自动生效） ──
  setTimeout(function () {
    try {
      if (localStorage.getItem(AUTO_RUN_KEY) === '1' && window.__LP_SMART__) {
        window.__LP_SMART__.start();
      }
    } catch (e) {}
  }, 300);
})();
