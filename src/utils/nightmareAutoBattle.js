/**
 * 十殿阎罗后台自动战斗服务
 * 从 NightmareBattle.vue 提取的无头战斗循环，支持后台执行 + 凌晨卡点第8关
 */
import { getMonsterName, getHeroName } from './nightmareBattleMock';

// 各关卡参考满血量
const BOSS_MAX_HP = {
  1: { boss: 225300000000, minion: 75120000000 },
  2: { boss: 247900000000, minion: 82640000000 },
  3: { boss: 272700000000, minion: 0 },
  4: { boss: 299900000000, minion: 0 },
  5: { boss: 329900000000, minion: 300500000000 },
  6: { boss: 300, minion: 0 },
  7: { boss: 751200000000, minion: 0 },
  8: { boss: 788800000000, minion: 0 },
};

const BOSS_NAME = {
  1: '秦广王', 2: '楚江王', 3: '宋帝王', 4: '五官王',
  5: '阎罗王', 6: '卞城王', 7: '泰山王', 8: '都市王',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 读取「十殿挑战失败后自动重新挑战次数」（0=不重试，默认1，最大10）
 * 挑战卡片 UI 与定时任务共用同一个 localStorage 配置，
 * 保证「卡片里设置的次数」对定时任务的十殿预设同样生效。
 */
export const getNightmareFailRetryLimit = () => {
  try {
    const v = parseInt(localStorage.getItem('nightmare-fail-retry-limit'), 10);
    return Number.isFinite(v) && v >= 0 ? Math.min(v, 10) : 1;
  } catch {
    return 1;
  }
};

/**
 * 判断错误是否为「连接/网络不稳定」类（被其它设备挤掉队长连接、断网、重连失败等），
 * 应识别断线、等待稳定后继续，而【不应】当作真实战斗失败去「失败重试/重开房间」。
 * 与真实战斗失败（全员阵亡 level8_all_dead、无可用成员、预设配置错误等）区分开，
 * 避免跨设备抢占连接时被误判为重挑战，进而与另一台设备抢房间。
 */
export const isConnectionError = (err) => {
  if (!err) return false;
  const reason = err.reason;
  if (reason) {
    // 这些 reason 都属连接/网络/超时类，不是战斗结果，不触发重挑战
    if (['reconnect_failed', 'room_invalid', 'room_info_failed', 'timeout'].includes(reason)) {
      return true;
    }
  }
  const msg = String(err.message || err || '').toLowerCase();
  // ✅ 补上「超时 / timeout」：tokenStore.sendMessageWithPromise 超时抛出的是
  //    「请求超时: ${cmd} (${timeoutMs}ms)」，原先不在正则内，会被当作真实战斗失败
  //    → 触发自动重挑战 → 抢房间、反复消耗次数。超时属连接类，应保留状态等待恢复。
  return /连接|重连|断开|disconnect|websocket|网络|挤|异地|被踢|kick|token失效|连接已关闭|closed|login|登录|超时|timeout|timed\s*out/.test(msg);
};

export class NightmareAutoBattleService {
  /**
   * @param {Object} opts
   * @param {string} opts.captainTokenId - 队长 tokenId
   * @param {string|number} opts.roomId - 战斗房间 ID
   * @param {string|number} opts.teamId - 组队 teamId（用于 matchteam_dismiss）
   * @param {Object} opts.presetData - 预设数据 { name, levelConfig, waitLevel8, ... }
   * @param {string} opts.captainRoleId - 队长 roleId
   * @param {Object} opts.tokenStore - Pinia tokenStore
   * @param {Array} [opts.activeBattles] - 活跃战斗列表引用（用于解散队伍时检查共享）
   * @param {Function} opts.onLog - 日志回调 (msg, type)
   * @param {Function} opts.onStatusChange - 状态变更回调 ({ status, currentLevel, ... })
   * @param {Function} opts.onComplete - 完成回调 ({ level, presetName })
   * @param {Function} opts.onError - 错误回调 (error)
   */
  constructor(opts) {
    this._captainTokenId = opts.captainTokenId;
    this._roomId = opts.roomId;
    this._teamId = opts.teamId;
    this._presetData = opts.presetData || {};
    this._captainRoleId = opts.captainRoleId;
    this._tokenStore = opts.tokenStore;
    this._activeBattles = opts.activeBattles || null;
    this._onLog = opts.onLog || (() => {});
    this._onStatusChange = opts.onStatusChange || (() => {});
    this._onComplete = opts.onComplete || (() => {});
    this._onError = opts.onError || (() => {});

    this._stopped = false;
    this._status = 'idle';
    this._currentLevel = 0;
    this._monsters = [];
    this._members = [];
    this._attackRecords = {}; // { [level]: [roleId1, roleId2] }
    this._isCompleted = false;
    this._startTime = Date.now();
    this._MAX_BATTLE_TIME = 2 * 60 * 60 * 1000; // 2 小时超时（不含等待）
    this._waitStartTime = null;
    this._level8FirstEntry = false; // 卡点第 8 关标记
    this._level8ClearedByServer = false; // 服务器返回的通关信号（第8关打完 curMonsterCfgId 归 0）
    this._level8FailedByServer = false;  // 第8关已结算但未通关（BOSS 未击杀 / 全员阵亡），需结束挑战而不是误报通关
    this._afterMidnightWait = false; // 刚从卡点等待醒来（此时房间可能已被服务器结算）
    this._fightFailCount = 0;        // 当前关卡连续出战失败次数（防「已通关却无限重复出战」）
    this._cleanupDone = false;       // 清理标记，防止重复遣散
    this._preMidnightReconnectDone = false; // 23:59 重连标记，防止分钟内重复执行
    this._reopenRetryCount = 0;      // 第 8 关房间重建重试次数（已重建次数）
    // ✅ 第 8 关重建重试上限与「失败重试次数」配置项 nightmare-fail-retry-limit 一致（默认 1 次）
    this._reopenRetryLimit = getNightmareFailRetryLimit();
    this._recoverUsed = 0;           // 本轮已使用的恢复次数（全队共享：开局 1 次，通关第 4/6殿各 +1）
    this._recoverCounts = {};        // { roleId: 恢复次数 } 用于 UI 展示恢复效果
    this._levelFailedAttempts = {};  // { [level]: count } 记录每关失败次数（第 1-7 关允许重试 1 次）
    this._noAttackerAttempts = {};   // { [level]: count } 记录「无人出战」重试次数，超过上限即结束，避免无限空转
    this._restoreRecoverState();     // ✅ 页面刷新/重连后按 roomId 恢复已用次数，避免 UI 显示归零

    // 解析预设队伍成员 roleId 列表（用于队长变更检测）
    this._presetMemberRoleIds = [];
    const memberTokenIds = (this._presetData?.memberTokenIds || []);
    this._presetMemberTokenIds = memberTokenIds.slice(); // 用于枕头缓存扣减
    for (const tid of memberTokenIds) {
      const token = this._tokenStore.gameTokens.find(t => t.id === tid);
      if (token?.roleId) {
        this._presetMemberRoleIds.push(String(token.roleId));
      }
    }
    // 队长也视为预设成员
    if (this._captainRoleId && !this._presetMemberRoleIds.includes(String(this._captainRoleId))) {
      this._presetMemberRoleIds.push(String(this._captainRoleId));
    }
  }

  getStatus() { return this._status; }
  getCurrentLevel() { return this._currentLevel; }
  getRoomId() { return this._roomId; }
  getTeamId() { return this._teamId; }
  getBossHp() {
    const boss = this._monsters.find(m => m.isBoss);
    if (!boss || !boss.maxHp) return null;
    return { curHp: boss.curHp, maxHp: boss.maxHp, name: boss.name };
  }
  
  // ✅ 获取成员信息（用于 UI 显示）
  getMembers() {
    return this._members.map(m => ({
      name: m.name,
      roleId: m.roleId,
      isAllHeroesDead: m.isAllHeroesDead,
      isCaptain: m.isCaptain,
      heroes: m.heroes || [], // ✅ 新增：武将列表，用于显示恢复状态
      recoverCount: this._recoverCounts[String(m.roleId)] || 0, // ✅ 本轮已恢复次数（效果显示）
    }));
  }

  // ✅ 全队共享恢复次数：开局1次，通关第4殿（伍官王）+1，通关第6殿（卞城王）+1
  getRecoverInfo() {
    let total = 1;
    if (this._currentLevel > 4) total += 1;
    if (this._currentLevel > 6) total += 1;
    return { used: this._recoverUsed, total, left: Math.max(0, total - this._recoverUsed) };
  }

  // ✅ 恢复次数持久化（按 roomId）：页面刷新/重连接管同一房间后不丢失已用次数
  _persistRecoverState() {
    try {
      localStorage.setItem(`nightmare-recover-${this._roomId}`, JSON.stringify({
        used: this._recoverUsed,
        counts: this._recoverCounts,
        timestamp: Date.now(),
      }));
    } catch { /* ignore */ }
  }

  _restoreRecoverState() {
    try {
      const raw = localStorage.getItem(`nightmare-recover-${this._roomId}`);
      if (!raw) return;
      const data = JSON.parse(raw);
      // 超过24小时视为过期（含卡点等到周一的最长场景）
      if (!data.timestamp || Date.now() - data.timestamp > 24 * 60 * 60 * 1000) {
        localStorage.removeItem(`nightmare-recover-${this._roomId}`);
        return;
      }
      this._recoverUsed = data.used || 0;
      this._recoverCounts = data.counts || {};
    } catch { /* ignore */ }
  }

  _clearRecoverState() {
    try { localStorage.removeItem(`nightmare-recover-${this._roomId}`); } catch { /* ignore */ }
  }
  
  // ✅ 获取当前关卡的出战记录
  getAttackRecords() {
    return this._attackRecords[this._currentLevel] || [];
  }

  /** 重绑定回调（组件 remount 后调用） */
  rebindCallbacks(callbacks) {
    if (callbacks.onLog) this._onLog = callbacks.onLog;
    if (callbacks.onStatusChange) this._onStatusChange = callbacks.onStatusChange;
    if (callbacks.onComplete) this._onComplete = callbacks.onComplete;
    if (callbacks.onError) this._onError = callbacks.onError;
  }

  stop() {
    this._stopped = true;
    // ✅ 递增循环令牌：让正在运行的 _battleLoop 立刻判定自己已过期。
    //    stop() 只是翻转标志，循环可能正卡在 await sleep(15000) / 结算轮询里，
    //    醒来后若只看 this._stopped 而期间又调用了 resume()（会把 _stopped 置回 false），
    //    旧循环就会「复活」并与 resume() 新起的循环并行，造成同成员双出战、双 leadercomplete。
    this._loopToken = (this._loopToken || 0) + 1;
    this._status = 'stopped';
    this._onLog('后台战斗已手动停止', 'warning');
    this._onStatusChange({ status: 'stopped', presetName: this._presetData?.name });
  }

  /** 重连队长并继续战斗循环 */
  async resume() {
    if (this._status !== 'stopped' && this._status !== 'failed') {
      this._onLog('当前状态无需继续', 'info');
      return;
    }
    this._stopped = false;
    this._status = 'running';
    // 仅在周日且第8关时才重置卡点标记，避免周一resume后误触发等待
    const now = new Date();
    if (now.getDay() === 0 && this._currentLevel === 8) {
      this._level8FirstEntry = false;
    }
    this._startTime = Date.now();    // 重置超时计时
    this._cleanupDone = false;       // 重置清理标记
    // ✅ 递增循环令牌：本次 resume 会启动一个新的 _battleLoop，
    //    任何残留的旧循环在新令牌下都会自行退出，避免双循环并行。
    this._loopToken = (this._loopToken || 0) + 1;
    this._onLog(`继续战斗：${this._presetData?.name || '未知预设'} Room: ${this._roomId}`, 'info');
    this._onStatusChange({ status: 'running', currentLevel: this._currentLevel, presetName: this._presetData?.name });

    try {
      // 重新获取房间信息
      const ok = await this._fetchRoomInfo();
      if (!ok) {
        this._onLog('获取房间信息失败，无法继续', 'error');
        this._status = 'failed';
        this._onStatusChange({ status: 'failed', presetName: this._presetData?.name, reason: 'room_info_failed' });
        return;
      }
      if (this._stopped) return;
      await sleep(2000);
      if (this._stopped) return;

      // ✅ 修复：重连继续前也检查成员状态，自动恢复全部阵亡的成员
      if (this._members.length > 0 && this._isAllMembersDead()) {
        this._onLog('重连后检测到全员阵亡，自动恢复中...', 'warning');
        for (const member of this._members) {
          // ✅ 校验剩余恢复次数，用尽即停止，避免虚增计数
          if (this.getRecoverInfo().left <= 0) {
            this._onLog('恢复次数已用尽，停止批量恢复', 'warning');
            break;
          }
          try {
            await this._tokenStore.sendMessageWithPromise(
              this._captainTokenId, 'nightmare_restore',
              { roomId: Number(this._roomId), roleId: Number(member.roleId) }, 10000
            );
            this._recoverUsed++;
            this._recoverCounts[String(member.roleId)] = (this._recoverCounts[String(member.roleId)] || 0) + 1;
            this._persistRecoverState();
            this._onLog(`已恢复 ${member.name}`, 'success');
          } catch (e) {
            const em = e.message || String(e);
            // ✅ 6100090 = 当前成员无需恢复，跳过不报错
            if (em.includes('6100090')) {
              this._onLog(`${member.name} 当前无需恢复（6100090），跳过`, 'info');
            } else {
              this._onLog(`恢复 ${member.name} 失败: ${em}`, 'warning');
            }
          }
        }
        await sleep(1000);
        await this._fetchRoomInfo();
      }

      // 继续战斗循环
      await this._battleLoop();
    } catch (err) {
      if (!this._stopped) {
        this._status = 'failed';
        this._onLog(`继续战斗异常：${err.message || err}`, 'error');
        this._onError(err);
        this._onStatusChange({ status: 'failed', presetName: this._presetData?.name, error: err.message });
      }
    } finally {
      // ✅ 修复：同 start()，不能事先置 _cleanupDone 再调 _dismissRoom
      if (!this._stopped) {
        await this._dismissRoom(this._activeBattles);
      }
    }
  }

  async start() {
    // ✅ 重入保护：双击 / 重复调用会启动两条 _battleLoop，同成员双出战、双 leadercomplete，
    //    状态还会在 completed/failed 之间互踩。
    if (this._status === 'running') {
      this._onLog('后台战斗已在运行中，忽略重复启动', 'warning');
      return;
    }
    this._status = 'running';
    // ✅ 递增循环令牌：本次 start 对应的循环由此令牌标识
    const _myToken = this._loopToken = (this._loopToken || 0) + 1;
    this._onLog(`后台战斗启动：${this._presetData?.name || '未知预设'} Room: ${this._roomId}`, 'info');
    this._onStatusChange({ status: 'running', currentLevel: 0, presetName: this._presetData?.name });

    try {
      // 首次获取房间信息
      await this._fetchRoomInfo();
      if (this._stopped) return;

      // ✅ 修复：战斗开始前检查成员状态，自动恢复全部阵亡的成员
      // 解决接管已有房间时成员武将死亡未恢复导致“无出战成员”的问题
      if (this._members.length > 0 && this._isAllMembersDead()) {
        this._onLog('战斗开始前检测到全员阵亡，自动恢复中...', 'warning');
        for (const member of this._members) {
          // ✅ 校验剩余恢复次数，用尽即停止，避免虚增计数
          if (this.getRecoverInfo().left <= 0) {
            this._onLog('恢复次数已用尽，停止批量恢复', 'warning');
            break;
          }
          try {
            await this._tokenStore.sendMessageWithPromise(
              this._captainTokenId, 'nightmare_restore',
              { roomId: Number(this._roomId), roleId: Number(member.roleId) }, 10000
            );
            this._recoverUsed++;
            this._recoverCounts[String(member.roleId)] = (this._recoverCounts[String(member.roleId)] || 0) + 1;
            this._persistRecoverState();
            this._onLog(`已恢复 ${member.name}`, 'success');
          } catch (e) {
            const em = e.message || String(e);
            // ✅ 6100090 = 当前成员无需恢复，跳过不报错
            if (em.includes('6100090')) {
              this._onLog(`${member.name} 当前无需恢复（6100090），跳过`, 'info');
            } else {
              this._onLog(`恢复 ${member.name} 失败: ${em}`, 'warning');
            }
          }
        }
        await sleep(1000);
        await this._fetchRoomInfo();
      }

      // 等待3秒后首轮自动出战
      await sleep(3000);
      if (this._stopped) return;

      // 主战斗循环
      await this._battleLoop();
    } catch (err) {
      if (!this._stopped) {
        this._status = 'failed';
        this._onLog(`后台战斗异常：${err.message || err}`, 'error');
        this._onError(err);
        this._onStatusChange({ status: 'failed', presetName: this._presetData?.name, error: err.message });
      }
    } finally {
      // 统一清理：确保战斗结束后一定解散队伍（_dismissRoom 内部已处理重复调用和错误码）
      // ✅ 修复：不能在这里先把 _cleanupDone 置 true 再调用 _dismissRoom——
      //    _dismissRoom 首行就是 `if (this._cleanupDone) return;`，
      //    事先置位会让它直接返回，房间不退、队伍不解散、队长 WS 不断开。
      //    现在只做「是否还需要清理」的判断，置位交给 _dismissRoom 自己完成。
      if (!this._stopped) {
        await this._dismissRoom(this._activeBattles);
      }
    }
  }

  // ====== 主战斗循环 ======
  async _battleLoop() {
    // ✅ 记录本循环的令牌：stop()/start()/resume() 都会递增它。
    //    循环可能在 await sleep(15s) 或结算轮询中停留很久，醒来时若令牌已变，
    //    说明已经有一个更新的循环在跑（或被显式停止），本循环必须立刻退出，
    //    否则会出现同成员双出战、双 leadercomplete、状态互踩。
    const _myToken = this._loopToken;
    while (!this._stopped && !this._isCompleted) {
      if (this._loopToken !== _myToken) {
        this._onLog('检测到已启动新的战斗循环，当前循环退出', 'info');
        return;
      }
      // 超时保护
      if (Date.now() - this._startTime > this._MAX_BATTLE_TIME && this._status !== 'waiting_midnight') {
        this._onLog('后台战斗超时（2小时），自动停止并解散房间', 'warning');
        this._status = 'failed';
        await this._dismissRoom(this._activeBattles);
        this._onStatusChange({ status: 'failed', presetName: this._presetData?.name, reason: 'timeout' });
        // ✅ 修复：超时后必须触发 onError，否则 handleBattleError 不执行，UI 条目永远不清除
        this._onError({ message: '后台战斗超时（2小时）', reason: 'timeout' });
        break;
      }

      // ✅ 第 8 关已结算但未通关（BOSS 未击杀 / 全员阵亡）→ 立即结束本次挑战，
      //    既不重复出战，也不能当成功上报（否则会在「未击杀 BOSS」时误触发通关流程）。
      if (this._level8FailedByServer) {
        this._onLog('❌ 十殿阎罗挑战未通关：第8关 BOSS 未被击杀，本次挑战结束', 'error');
        this._status = 'failed';
        this._onStatusChange({ status: 'failed', presetName: this._presetData?.name, reason: 'level8_failed' });
        this._onError({ message: '第8关挑战失败：BOSS 未被击杀', reason: 'level8_failed' });
        return; // finally 中统一解散房间
      }

      // ✅ 必须先判定通关，再判定是否卡点等待：
      //    第 8 关打完后服务器会把 curMonsterCfgId 置 0（房间结算态），若先走卡点判断，
      //    周日场景下会被误判成「第8关待卡点」而白等几小时，且这期间状态一直显示「等待中」。
      if (this._checkCompletion()) {
        this._isCompleted = true;
        this._onLog(`🎉 十殿阎罗挑战通关！`, 'success');
        await this._dismissRoom(this._activeBattles);
        this._status = 'completed';
        this._onComplete({ level: 8, presetName: this._presetData?.name });
        this._onStatusChange({ status: 'completed', presetName: this._presetData?.name });
        return;
      }

      // 战斗前检查是否需要卡点等待（重新进入/续战时，若已在第8关且周日，先等待）
      if (this._shouldWaitForMidnight()) {
        await this._waitForMidnight();
        if (this._stopped) return;
        // 等待结束后确保队长连接（长时间等待可能导致断连）
        const reconnected = await this._waitForStableConnection();
        if (!reconnected) {
          this._onLog('队长重连失败，无法继续第8关', 'error');
          this._status = 'failed';
          this._onStatusChange({ status: 'failed', presetName: this._presetData?.name, reason: 'reconnect_failed' });
          this._onError({ message: '凌晨卡点等待后队长重连失败', reason: 'reconnect_failed' });
          return;
        }
        await this._fetchRoomInfo();
        continue;
      }

      // 自动选择出战成员
      const result = this._getAutoAttacker();
      if (!result) {
        // ✅ 详细诊断：为什么返回 null
        const totalMembers = this._members.length;
        const deadMembers = this._members.filter(m => m.isAllHeroesDead).length;
        const aliveMembers = totalMembers - deadMembers;
        const foughtCount = this._attackRecords[this._currentLevel]?.length || 0;
              
        this._onLog(`️ 无可用出战成员诊断：总成员${totalMembers}人，阵亡${deadMembers}人，存活${aliveMembers}人，已出战${foughtCount}人`, 'warning');
              
        // 第 1-7 关无可用出战成员：允许重试，但每次重试都必须让出主线程并重新拉取房间状态，
        // 否则会形成「无任何 await 的同步忙循环」，把界面彻底卡死（此前计数到 2 后 delete 再 continue 就是这种死循环）
        if (this._currentLevel > 0 && this._currentLevel < 8) {
          // ✅ 检查是否真的有成员出战过
          if (foughtCount === 0 && aliveMembers > 0) {
            // 没有任何成员出战过，但还有活人 → 可能是预设配置问题或匹配问题
            this._onLog(`第${this._currentLevel}关无成员出战但有${aliveMembers}个存活成员，检查预设配置...`, 'error');
              
            // 检查预设出战顺序
            const priority = this._presetData?.levelConfig?.[this._currentLevel]?.priority || [];
            if (priority.length === 0) {
              this._onLog(`第${this._currentLevel}关预设出战顺序为空，请检查配置！`, 'error');
            } else {
              this._onLog(`第${this._currentLevel}关预设顺序${priority.length}人，但都未匹配到成员`, 'error');
            }

            // 重试上限：连续 3 次仍无人出战说明预设/成员匹配有问题，结束挑战而不是一直空转到 2 小时超时
            this._noAttackerAttempts[this._currentLevel] = (this._noAttackerAttempts[this._currentLevel] || 0) + 1;
            if (this._noAttackerAttempts[this._currentLevel] > 3) {
              this._onLog(`❌ 第${this._currentLevel}关连续多次无成员出战，结束挑战并解散房间（请检查预设出战顺序与成员是否匹配）`, 'error');
              await this._dismissRoom(this._activeBattles);
              this._status = 'failed';
              this._onStatusChange({ status: 'failed', presetName: this._presetData?.name, reason: 'no_attacker' });
              this._onError({ message: `第${this._currentLevel}关无成员出战，请检查预设配置`, reason: 'no_attacker' });
              return;
            }

            // 等待 10 秒后重试，不要立即解散
            this._onLog(`等待 10 秒后重新检查（第${this._noAttackerAttempts[this._currentLevel]}次）...`, 'warning');
            await sleep(10000);
            if (this._stopped) return;
            await this._fetchRoomInfo();
            continue;
          }
                
          // ✅ 有成员出战但失败了：每关最多重试 2 次，重试前重新拉取房间状态（关卡由服务器推进，本地无法跳关）
          const failedAttempts = this._levelFailedAttempts[this._currentLevel] || 0;
          if (failedAttempts < 2) {
            this._levelFailedAttempts[this._currentLevel] = failedAttempts + 1;
            // ✅ 关键：重试前必须清掉本关的「阵亡跳过」与「已出战」标记。
            //    _parseRoomInfo 只在关卡号变化时才重置这两个集合，而这里重试时关卡号不变，
            //    于是重试前后输入完全相同 → _getAutoAttacker() 必然返回同样的 null，
            //    白等 20 秒后仍以 no_available_member 失败（原实现即如此）。
            //    服务端在该场景下通常已重置本轮出战状态，本地需同步放开限制重新挑选。
            this._deadSkip = new Set();
            this._alreadyFoughtCount = this._alreadyFoughtCount || {};
            this._alreadyFoughtCount[this._currentLevel] = 0;
            this._attackRecords = this._attackRecords || {};
            this._attackRecords[this._currentLevel] = [];
            this._onLog(`第${this._currentLevel}关挑战失败（第${this._levelFailedAttempts[this._currentLevel]}次），已重置本关出战/阵亡标记，等待后重新检查房间状态...`, 'warning');
            await sleep(10000);
            if (this._stopped) return;
            await this._fetchRoomInfo();
            continue;
          }

          // ✅ 已达上限：结束挑战。此前是「delete 计数 + 直接 continue」，计数清零后再次命中同一分支，
          //    形成无 await 的同步死循环，界面会完全无响应（表现为十殿挑战卡死）
          this._onLog(`❌ 第${this._currentLevel}关已重试 2 次仍无可用出战成员，结束挑战并解散房间`, 'error');
          await this._dismissRoom(this._activeBattles);
          this._status = 'failed';
          this._onStatusChange({ status: 'failed', presetName: this._presetData?.name, reason: 'no_available_member' });
          this._onError({ message: `第${this._currentLevel}关无可出战成员，挑战结束`, reason: 'no_available_member' });
          return;
        }
        // 第8关：区分"全员阵亡"和"全员已出战但BOSS存活"
        if (this._currentLevel === 8) {
          if (this._isAllMembersDead()) {
            // 全员阵亡 → 失败
            this._onLog('❌ 第8关全员阵亡，直接结束并解散房间', 'error');
            await this._dismissRoom(this._activeBattles);
            this._status = 'failed';
            this._onStatusChange({ status: 'failed', presetName: this._presetData?.name, reason: 'level8_all_dead' });
            this._onError({ message: '第8关全员阵亡', reason: 'level8_all_dead' });
            return;
          }
          if (this._reopenRetryCount >= this._reopenRetryLimit) {
            this._onLog(`第 8 关已重试 ${this._reopenRetryCount} 次仍未击杀 BOSS（上限 ${this._reopenRetryLimit} 次），结束挑战`, 'error');
            this._status = 'failed';
            this._onStatusChange({ status: 'failed', presetName: this._presetData?.name, reason: 'retry_limit_reached' });
            this._onError({ message: '第 8 关重试次数已达上限', reason: 'retry_limit_reached' });
            return;
          }
          // 全员已出战但BOSS未击杀（部分存活但无可用成员）→ 清空记录重试
          this._onLog('第8关全员已出战但BOSS未击杀，遣散战斗房间重建重试...', 'warning');
          try {
            await this._tokenStore.sendMessageWithPromise(
              this._captainTokenId, 'nightmare_dismiss',
              { roomId: Number(this._roomId) }, 10000
            );
            this._onLog('战斗房间已遣散（队伍保留）', 'success');
          } catch (err) {
            this._onLog(`遣散战斗房间失败: ${err.message || err}`, 'warning');
          }
          this._attackRecords[8] = [];
          this._members.forEach(m => { m.isAllHeroesDead = false; });
          this._recoverAttempts?.clear(); // 重建房间后允许重新尝试恢复
          await sleep(3000);
          if (this._stopped) return;
          const newRoomId8 = await this._reopenRoom();
          if (!newRoomId8) {
            this._onLog('重建房间失败，无法继续重试', 'error');
            this._status = 'failed';
            this._onStatusChange({ status: 'failed', presetName: this._presetData?.name, reason: 'reopen_failed' });
            this._onError({ message: '重建房间失败', reason: 'reopen_failed' });
            return;
          }
          this._roomId = newRoomId8;
          // ✅ 修复：重建房间 = 重新开始战斗，恢复次数应重置为 0（新房间重新拥有开局 1 次恢复，
          //    通关第 4/6 殿再各 +1），而非「续存」旧房间已用次数，否则 UI 恢复次数不跟着重置重新计算。
          this._recoverUsed = 0;
          this._recoverCounts = {};
          this._clearRecoverState();     // 清除旧 roomId 的持久化记录
          this._persistRecoverState();   // 按新 roomId 写入初始（0 次）恢复状态
          this._reopenRetryCount++;
          this._onLog(`重建房间成功，新 RoomId: ${newRoomId8}`, 'success');
          await sleep(3000);
          if (this._stopped) return;
          await this._fetchRoomInfo();
          continue;
        }

        // currentLevel 为 0 或 > 8（异常情况）
        // ✅ 使用前面已声明的变量进行诊断
        this._onLog(`️ 异常情况无可用出战成员：currentLevel=${this._currentLevel}，总成员${totalMembers}人，阵亡${deadMembers}人，存活${aliveMembers}人，已出战${foughtCount}人`, 'warning');
        
        if (foughtCount === 0 && aliveMembers > 0) {
          // 没有任何成员出战过，但还有活人 → 可能是配置问题
          // 同样需要重试上限，否则会 10 秒一轮无限空转到 2 小时超时
          const attemptKey = `lv${this._currentLevel}`;
          this._noAttackerAttempts[attemptKey] = (this._noAttackerAttempts[attemptKey] || 0) + 1;
          if (this._noAttackerAttempts[attemptKey] > 3) {
            this._onLog(`❌ 关卡状态异常（currentLevel=${this._currentLevel}）且连续多次无成员出战，结束挑战并解散房间`, 'error');
            await this._dismissRoom(this._activeBattles);
            this._status = 'failed';
            this._onStatusChange({ status: 'failed', presetName: this._presetData?.name, reason: 'abnormal_level' });
            this._onError({ message: `关卡状态异常（currentLevel=${this._currentLevel}），无成员出战`, reason: 'abnormal_level' });
            return;
          }
          this._onLog(`存活${aliveMembers}人但未出战，等待 10 秒后重试（第${this._noAttackerAttempts[attemptKey]}次）...`, 'warning');
          await sleep(10000);
          if (this._stopped) return;
          await this._fetchRoomInfo();
          continue;
        }
        
        this._onLog('无可用出战成员，结束战斗并解散队伍', 'warning');
        await this._dismissRoom(this._activeBattles);
        // ✅ 修复：这里绝不能上报 completed。
        //    进入本分支有两种情况：
        //      ① 有人已出战过（foughtCount>0）但已无可用成员 → 属于战斗受挫，应判失败；
        //      ② 首帧 roomInfo 为空/异常导致 _currentLevel=0、成员表为空 → 属于数据异常。
        //    原实现一律置 completed 并 onComplete，调用方会把全员记为 success 且不重试，
        //    整周挑战被静默吞掉（实测 reason=no_available_members 时 status 仍为 completed）。
        this._status = 'failed';
        this._onStatusChange({ status: 'failed', presetName: this._presetData?.name, reason: 'no_available_member' });
        this._onError({
          message: `无可用出战成员（关卡 ${this._currentLevel || '未知'}）`,
          reason: 'no_available_member',
        });
        return;
      }
      const { member: attacker, entry: attackerEntry, forceRecover } = result;

      // 检查恢复（forceRecover：自动恢复兜底选中的阵亡成员，无需预设配置也要恢复）
      if (forceRecover || this._shouldAutoRecover(attacker, attackerEntry)) {
        this._onLog(`自动恢复 ${attacker.name}`, 'info');
        const recoverOk = await this._memberRecover(attacker);
        await sleep(1000);
        // 恢复后 _members 已刷新为新对象，同步最新阵亡状态到当前引用，避免旧标记拦截出战
        const refreshed = this._members.find(m => String(m.roleId) === String(attacker.roleId));
        if (refreshed) attacker.isAllHeroesDead = refreshed.isAllHeroesDead;
        // ✅ 修复：恢复指令已成功但房间信息仍显示阵亡（数据延迟）时放行出战，由服务器最终校验
        if (recoverOk && attacker.isAllHeroesDead) {
          this._onLog(`${attacker.name} 恢复指令已成功但房间信息仍显示阵亡，尝试直接出战`, 'warning');
          attacker.isAllHeroesDead = false;
        }
      }

      // 检查满怒
      if (this._shouldAutoFullRage(attacker, attackerEntry)) {
        this._onLog(`自动满怒 ${attacker.name}`, 'info');
        await this._memberFullRage(attacker);
        await sleep(1000);
      }

      // 出战
      const fightOk = await this._fight(attacker);
      if (fightOk === 'already_fought') {
        // 6100070 / 7100020：成员已在出战状态，说明本关/本轮在服务器侧实际已出战（可能已完成）。
        // 卡点（凌晨整点服务器结算延迟）时，roomInfo 会短暂返回陈旧状态：成员仍显示「未出战/阵亡」、
        // 怪物 curHp 仍满血、甚至 curMonsterCfgId=0（_parseRoomInfo 会保留旧状态不刷新），
        // 导致 _checkCompletion 永远不成立 → 本循环反复挑这些「旧状态未出战」成员出战、又收到
        // already_fought、再挑……无限空转（表现：重复出战一直报错、实际已挑战结束）。
        // 此时应以服务端信号为准：该成员已被服务器确认出战过。
        await sleep(1000);
        if (this._stopped) return;
        // 刷新服务器房间状态，据此尝试判定是否已通关
        const roomOk = await this._fetchRoomInfo();
        if (roomOk && this._checkCompletion()) {
          this._isCompleted = true;
          this._onLog('🎉 十殿阎罗挑战已通关（服务器判定），遣散房间释放成员', 'success');
          await this._dismissRoom(this._activeBattles);
          this._status = 'completed';
          this._onComplete({ level: 8, presetName: this._presetData?.name });
          this._onStatusChange({ status: 'completed', presetName: this._presetData?.name });
          return;
        }
        // ✅ 修复：以「本关应出战成员」的稳定 roleId 集合为准（解析 priority 后过滤出确实在房间里的成员，
        //    避免卡点时 parsedMembers 抖动导致 _members 内容变化、用 length 比对失效）。
        //    若所有应出战成员都已被服务器确认出战（本地 foughtList 全覆盖），说明本关实际已结束。
        const levelPriority = this._presetData?.levelConfig?.[this._currentLevel]?.priority || [];
        const refRoleIds = new Set();
        for (const entry of levelPriority) {
          const rid = this._resolveRoleId(entry);
          if (rid && this._members.some(m => String(m.roleId) === rid)) refRoleIds.add(rid);
        }
        const refList = refRoleIds.size > 0 ? [...refRoleIds] : this._members.map(m => String(m.roleId));
        const foughtList = this._attackRecords[this._currentLevel] || [];
        const allFought = refList.length > 0 && refList.every(rid => foughtList.includes(rid));
        // 连续 already_fought 累计保护：抖动导致 refList 比对始终差一个时也强制收尾，避免无限空转
        this._alreadyFoughtCount = this._alreadyFoughtCount || {};
        this._alreadyFoughtCount[this._currentLevel] = (this._alreadyFoughtCount[this._currentLevel] || 0) + 1;
        const afThreshold = Math.max(6, refList.length * 3);

        if (allFought || this._alreadyFoughtCount[this._currentLevel] >= afThreshold) {
          if (!allFought) {
            this._onLog(`⚠️ 已连续 ${this._alreadyFoughtCount[this._currentLevel]} 次收到「已出战」但仍未判定通关，可能房间状态陈旧抖动，转入等待服务器结算`, 'warning');
          }
          // 给服务器结算留出时间：轮询刷新，最多等待约 60s
          let settled = false;
          for (let i = 0; i < 12; i++) {
            await sleep(5000);
            if (this._stopped) return;
            const ok = await this._fetchRoomInfo();
            if (ok && this._checkCompletion()) { settled = true; break; }
          }
          if (settled) {
            this._onLog('🎉 十殿阎罗挑战已通关（服务器结算后判定），遣散房间', 'success');
          } else {
            // 超时仍未刷新到通关状态，但所有应出战成员均已出战（服务器已确认完成），
            // 保守判定本关完成并收尾，避免无限空转（下次进入会重新校验，不会误伤）
            this._onLog('⚠️ 所有应出战成员均已出战，但服务器房间状态未刷新到通关，保守判定本关已完成并收尾', 'warning');
          }
          this._isCompleted = true;
          await this._dismissRoom(this._activeBattles);
          this._status = 'completed';
          this._onComplete({ level: this._currentLevel, presetName: this._presetData?.name });
          this._onStatusChange({ status: 'completed', presetName: this._presetData?.name });
          return;
        }
        // 兜底：当前关卡所有成员都已标记出战（服务器确认全部已打），视为本关已完成
        if (this._members.length > 0 && foughtList.length >= this._members.length) {
          this._isCompleted = true;
          this._onLog('🎉 当前关卡成员均已出战（服务器确认已完成），判定通关并遣散房间', 'success');
          await this._dismissRoom(this._activeBattles);
          this._status = 'completed';
          this._onComplete({ level: this._currentLevel, presetName: this._presetData?.name });
          this._onStatusChange({ status: 'completed', presetName: this._presetData?.name });
          return;
        }
        continue;
      }
      if (fightOk === 'member_dead') {
        // 该成员阵亡无法出战（6100030）：已加入 deadSkip，直接挑下一个成员
        await sleep(300);
        if (this._stopped) return;
        continue;
      }
      if (!fightOk) {
        // ✅ 限流（7100140）走独立退避，不计入连续出战失败次数：
        //    限流是服务端主动节流，不是"房间结束/关卡不存在"这类致命失败。
        //    原实现把它和普通失败一起 ++_fightFailCount，连续 6 次限流就整局判 failed 并解散房间。
        if (this._rateLimited) {
          this._rateLimited = false;
          this._rateLimitCount = (this._rateLimitCount || 0) + 1;
          const waitMs = Math.min(60 * 1000 * this._rateLimitCount, 5 * 60 * 1000);
          this._onLog(`出战被限流，退避 ${Math.round(waitMs / 1000)} 秒后重试（第 ${this._rateLimitCount} 次）`, 'warning');
          await sleep(waitMs);
          if (this._stopped) return;
          continue;
        }
        // ✅ 出战失败：不再强制标记为已出战，避免误判
        this._onLog(`${attacker.name} 出战失败，等待 5 秒后重试`, 'error');
        await sleep(5000);
        // 先验证房间是否仍然有效
        const roomOk = await this._fetchRoomInfo();
        if (!roomOk) {
          this._onLog('房间已失效或不存在，无法继续战斗', 'error');
          this._status = 'failed';
          this._onStatusChange({ status: 'failed', presetName: this._presetData?.name, reason: 'room_invalid' });
          this._onError({ message: '出战失败后房间已失效', reason: 'room_invalid' });
          return;
        }

        // ✅ 连续出战失败保护：房间已结束 / 关卡已不存在等情况，服务端返回的并不是 6100070 / 7100020，
        //    原先会「5 秒一轮无限重复出战」，日志刷满「出战失败」而实际挑战早已结束。
        //    这里按关卡累计失败次数，超限后以刷新到的房间状态为准收尾（通关就正常完成，否则明确失败）。
        this._fightFailCount = (this._fightFailCount || 0) + 1;
        const FIGHT_FAIL_LIMIT = 6;
        if (this._fightFailCount >= FIGHT_FAIL_LIMIT) {
          if (this._checkCompletion()) {
            this._isCompleted = true;
            this._onLog('🎉 连续出战失败后刷新房间，服务器已判定通关，收尾', 'success');
            await this._dismissRoom(this._activeBattles);
            this._status = 'completed';
            this._onComplete({ level: this._currentLevel, presetName: this._presetData?.name });
            this._onStatusChange({ status: 'completed', presetName: this._presetData?.name });
            return;
          }
          this._onLog(`❌ 第${this._currentLevel}关连续 ${FIGHT_FAIL_LIMIT} 次出战失败，停止挑战并解散房间（避免无限重复出战）`, 'error');
          await this._dismissRoom(this._activeBattles);
          this._status = 'failed';
          this._onStatusChange({ status: 'failed', presetName: this._presetData?.name, reason: 'fight_failed_limit' });
          this._onError({ message: `第${this._currentLevel}关连续出战失败`, reason: 'fight_failed_limit' });
          return;
        }

        // 检查连接状态，必要时重连
        const connOk = await this._waitForStableConnection();
        if (!connOk) {
          this._onLog('队长重连失败，无法继续战斗', 'error');
          this._status = 'failed';
          this._onStatusChange({ status: 'failed', presetName: this._presetData?.name, reason: 'reconnect_failed' });
          this._onError({ message: '出战失败后重连失败', reason: 'reconnect_failed' });
          return;
        }
        continue;
      }

      // 出战成功：清空连续失败计数（服务器已接受本次出战）
      this._fightFailCount = 0;

      // 1 秒战斗倒计时
      this._onLog(`⏱ 战斗进行中 1 秒...`, 'info');
      await sleep(1000);
      if (this._stopped) return;

      // leadercomplete 结算
      const completeOk = await this._leaderComplete();
      if (!completeOk) {
        this._onLog('leadercomplete 失败，等待5秒后重试', 'error');
        await sleep(5000);
        // 先验证房间是否仍然有效
        const roomOk = await this._fetchRoomInfo();
        if (!roomOk) {
          this._onLog('房间已失效或不存在（可能已被服务器回收），无法继续战斗', 'error');
          this._status = 'failed';
          this._onStatusChange({ status: 'failed', presetName: this._presetData?.name, reason: 'room_invalid' });
          this._onError({ message: 'leadercomplete失败后房间已失效', reason: 'room_invalid' });
          return;
        }
        // 房间有效，检查连接状态
        const connOk = await this._waitForStableConnection();
        if (!connOk) {
          this._onLog('队长重连失败，无法继续战斗', 'error');
          this._status = 'failed';
          this._onStatusChange({ status: 'failed', presetName: this._presetData?.name, reason: 'reconnect_failed' });
          this._onError({ message: 'leadercomplete失败后重连失败', reason: 'reconnect_failed' });
          return;
        }
        continue;
      }

      // 刷新房间信息
      await this._fetchRoomInfo();
      if (this._stopped) return;

      // 检查通关
      const completed = this._checkCompletion();
      if (completed) {
        this._isCompleted = true;
        this._onLog(`🎉 十殿阎罗挑战通关！`, 'success');
        await this._dismissRoom(this._activeBattles);
        this._status = 'completed';
        this._onComplete({ level: 8, presetName: this._presetData?.name });
        this._onStatusChange({ status: 'completed', presetName: this._presetData?.name });
        return;
      }

      // 检查第8关全员阵亡 → 直接结束并解散
      if (this._currentLevel === 8 && this._isAllMembersDead()) {
        this._onLog('❌ 第8关全员阵亡，直接结束并解散房间', 'error');
        await this._dismissRoom(this._activeBattles);
        this._status = 'failed';
        this._onStatusChange({ status: 'failed', presetName: this._presetData?.name, reason: 'level8_all_dead' });
        this._onError({ message: '第8关全员阵亡', reason: 'level8_all_dead' });
        return;
      }

      // 检查是否需要卡点等待（第7关刚打完，周日，waitLevel8开启）
      if (this._shouldWaitForMidnight()) {
        await this._waitForMidnight();
        if (this._stopped) return;
        // 等待结束后确保队长连接（长时间等待可能导致断连）
        const reconnected = await this._waitForStableConnection();
        if (!reconnected) {
          this._onLog('队长重连失败，无法继续第8关', 'error');
          this._status = 'failed';
          this._onStatusChange({ status: 'failed', presetName: this._presetData?.name, reason: 'reconnect_failed' });
          this._onError({ message: '凌晨卡点等待后队长重连失败', reason: 'reconnect_failed' });
          return;
        }
        // 等待结束后刷新房间信息
        await this._fetchRoomInfo();
        continue;
      }

      // 15秒冷却
      this._status = 'cooling';
      this._onStatusChange({ status: 'cooling', currentLevel: this._currentLevel });
      this._onLog(`⏱ 冷却 15秒...`, 'info');
      await sleep(15000);
      if (this._stopped) return;

      this._status = 'running';
    }

    // ✅ 兜底收尾：_parseRoomInfo 解析到通关信号时会直接把 _isCompleted 置 true，
    //    此时循环可能在「出战失败 / 冷却」等分支中途退出，_status 还停在 running/fighting，
    //    界面就会一直显示「战斗中」。这里补齐完成回调（解散房间仍由 start()/resume() 的 finally 负责）。
    if (!this._stopped && this._isCompleted && this._status !== 'completed') {
      this._onLog('🎉 十殿阎罗挑战已结束（房间已结算），收尾', 'success');
      this._status = 'completed';
      this._onComplete({ level: this._currentLevel, presetName: this._presetData?.name });
      this._onStatusChange({ status: 'completed', presetName: this._presetData?.name });
    }
  }

  // ====== 确保队长连接 ======
  async _ensureCaptainConnection() {
    const status = this._tokenStore.getWebSocketStatus(this._captainTokenId);
    if (status === 'connected') return true;

    this._onLog(`队长连接已断开（状态: ${status}），正在重新连接...`, 'warning');
    const captainToken = this._tokenStore.gameTokens.find(t => t.id === this._captainTokenId);
    if (!captainToken) {
      this._onLog('队长 Token 未找到，无法重连', 'error');
      return false;
    }

    // ✅ await 等待建连流程启动完成（抢连接锁 → 关闭旧连接 → 状态置为 connecting），
    // 避免旧连接状态短暂仍是 connected 时，下方轮询第一圈就「假成功」退出
    let created = null;
    try {
      created = await this._tokenStore.createWebSocketConnection(
        this._captainTokenId, captainToken.token, captainToken.wsUrl || null
      );
    } catch (err) {
      this._onLog(`发起重连异常: ${err?.message || err}`, 'warning');
    }
    if (!created && this._tokenStore.getWebSocketStatus(this._captainTokenId) !== 'connected') {
      this._onLog('建连未立即启动（连接锁被占用或其它标签页已连接），继续等待状态变化...', 'warning');
    }

    // 等待连接就绪（最多30秒）
    let retries = 0;
    while (this._tokenStore.getWebSocketStatus(this._captainTokenId) !== 'connected' && retries < 30) {
      await sleep(1000);
      retries++;
      if (this._stopped) return false;
    }

    if (this._tokenStore.getWebSocketStatus(this._captainTokenId) !== 'connected') {
      this._onLog('队长重连超时（30秒），无法继续战斗', 'error');
      return false;
    }

    this._onLog('队长重连成功', 'success');
    // 重连后等待2秒让连接稳定
    await sleep(2000);
    return true;
  }

  /**
   * 等待队长连接恢复稳定（应对「被其它设备定时任务挤掉连接 / 网络抖动」）。
   * 不立即判定为失败：周期性尝试重连，给被挤方释放连接的缓冲时间；
   * 一旦连上即返回 true，战斗循环会以【同一房间】continue 续战，
   * 不会解散房间、也不会被上层「失败重试」误判为重开。
   * 仅在多次重试仍连不上时才返回 false（由调用方按 reconnect_failed 处理）。
   */
  async _waitForStableConnection(maxAttempts = 4, intervalMs = 15000) {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (this._stopped) return false;
      const ok = await this._ensureCaptainConnection();
      if (ok) return true;
      this._onLog(
        `队长连接未恢复（${attempt}/${maxAttempts}），等待${intervalMs / 1000}秒后重试（其它设备占用队长时可自动待其释放）...`,
        'warning'
      );
      await sleep(intervalMs);
      if (this._stopped) return false;
    }
    return false;
  }

  // ====== 强制断开重连队长（等待期间专用） ======
  async _forceReconnectCaptain() {
    const MAX_RETRIES = 3;
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        // 1. 主动断开旧连接（createWebSocketConnection 内部会先关闭现有连接）
        const captainToken = this._tokenStore.gameTokens.find(t => t.id === this._captainTokenId);
        if (!captainToken) {
          this._onLog('队长 Token 未找到，无法重连', 'error');
          return false;
        }

        this._onLog(`🔄 强制重连队长 (第${attempt}/${MAX_RETRIES}次)...`, 'info');

        // 2. 创建新连接（await：抢连接锁 → 关闭旧连接 → 状态置为 connecting 后再轮询，
        //    避免旧连接状态短暂仍是 connected 时立刻「假成功」）
        let created = null;
        try {
          created = await this._tokenStore.createWebSocketConnection(
            this._captainTokenId, captainToken.token, captainToken.wsUrl || null
          );
        } catch (err) {
          this._onLog(`发起重连异常: ${err?.message || err}`, 'warning');
        }
        if (!created && this._tokenStore.getWebSocketStatus(this._captainTokenId) !== 'connected') {
          this._onLog('建连未立即启动（连接锁被占用或其它标签页已连接）...', 'warning');
          if (attempt < MAX_RETRIES) {
            await sleep(5000);
            if (this._stopped) return false;
            continue;
          }
        }

        // 3. 轮询等待连接就绪（最多30秒）
        let retries = 0;
        while (this._tokenStore.getWebSocketStatus(this._captainTokenId) !== 'connected' && retries < 30) {
          await sleep(1000);
          retries++;
          if (this._stopped) return false;
        }

        if (this._tokenStore.getWebSocketStatus(this._captainTokenId) === 'connected') {
          this._onLog(`✅ 队长强制重连成功 (第${attempt}次)`, 'success');
          await sleep(2000); // 稳定连接
          return true;
        }

        this._onLog(`❌ 队长重连超时 (第${attempt}/${MAX_RETRIES}次)`, 'warning');
      } catch (err) {
        this._onLog(`❌ 队长重连异常 (第${attempt}次): ${err.message || err}`, 'error');
      }

      // 重试前等待5秒
      if (attempt < MAX_RETRIES) {
        await sleep(5000);
        if (this._stopped) return false;
      }
    }

    this._onLog('❌ 队长强制重连全部失败（3次），连接不可用', 'error');
    return false;
  }

  // ====== 获取房间信息（自愈：连接类失败自动重连队长后再取） ======
  async _fetchRoomInfo(retryDepth = 0) {
    const MAX_CONN_RETRY = 3;
    try {
      const resp = await this._tokenStore.sendMessageWithPromise(
        this._captainTokenId, 'nightmare_getroominfo',
        { roomId: this._roomId }, 10000
      );
      const roomInfo = resp?.roomInfo || resp?.body?.roomInfo || resp;
      const captainRoleId = resp?.captainRoleId || this._captainRoleId || '';

      // 队长变更检测（不更新 this._captainRoleId，保持原始预设队长用于后续纠正）
      const serverCaptainRoleId = String(captainRoleId || '');
      if (serverCaptainRoleId && serverCaptainRoleId !== String(this._captainRoleId)) {
        this._onLog(`⚠️ 服务端队长变更: 预设=${this._captainRoleId} → 服务端=${serverCaptainRoleId}`, 'warning');
        // 检查新队长是否在预设成员列表中
        if (this._presetMemberRoleIds.length > 0 && !this._presetMemberRoleIds.includes(serverCaptainRoleId)) {
          this._onLog(`🚨 严重异常: 服务端队长 ${serverCaptainRoleId} 不在预设成员列表中！预设成员: [${this._presetMemberRoleIds.join(', ')}]`, 'error');
        }
      }

      this._parseRoomInfo(roomInfo, serverCaptainRoleId || this._captainRoleId);
      return true;
    } catch (err) {
      const msg = String(err?.message || err || '');
      // 连接类失败（未连接/客户端丢失/发送失败/超时）：重连队长后重试，而不是直接放弃
      const isConnError =
        msg.includes('WebSocket未连接') ||
        msg.includes('客户端不存在') ||
        msg.includes('发送失败') ||
        msg.includes('超时');
      if (isConnError && retryDepth < MAX_CONN_RETRY && !this._stopped) {
        this._onLog(`获取房间信息失败（${msg}），重连队长后重试 (${retryDepth + 1}/${MAX_CONN_RETRY})...`, 'warning');
        await sleep(1000);
        const status = this._tokenStore.getWebSocketStatus(this._captainTokenId);
        if (status !== 'connected') {
          // 状态确实断了：走常规重连，失败再强制重建
          const ensured = await this._ensureCaptainConnection();
          if (!ensured && !(await this._forceReconnectCaptain())) {
            this._onLog('获取房间信息失败：重连队长失败', 'error');
            return false;
          }
        } else {
          // 状态显示已连接但请求仍失败（连接被顶/僵死）：强制重建连接
          if (!(await this._forceReconnectCaptain())) {
            this._onLog('获取房间信息失败：重连队长失败', 'error');
            return false;
          }
        }
        return this._fetchRoomInfo(retryDepth + 1);
      }
      this._onLog(`获取房间信息失败: ${msg || err}`, 'error');
      return false;
    }
  }

  // ====== 解析房间信息 ======
  _parseRoomInfo(roomInfo, serverCaptainRoleId) {
    if (!roomInfo) return;

    const prevLevel = this._currentLevel;
    // ✅ 归一为 Number：服务端可能把 curMonsterCfgId 下发为字符串 "8"，
    //    那样 `nextLevel === 8` 与 `nextLevel < 8` 同时为 false，
    //    最终落入「关卡状态异常」分支，且 _shouldWaitForMidnight 的 `!== 8` 恒真，
    //    导致第 8 关「卡点等待」静默失效。统一 Number(...) || 0 消除类型差异。
    const nextLevel = Number(roomInfo.curMonsterCfgId) || 0;
    // ✅ 通关信号：第 8 关打完（BOSS 被击杀）后，服务器会把 curMonsterCfgId 置 0，房间进入结算态。
    //    此前这里一律「保留当前关卡状态」直接返回 → _currentLevel 永远是 8、怪物仍按满血解析，
    //    _checkCompletion 永远不成立，主循环于是反复挑人出战、反复收到「已出战 / 房间已结束」报错，
    //    表现就是「明明已经通关，却一直卡在第 8 关重复出战」。
    //    判定口径与前台页面一致：第 8 关本轮确实出战过（_attackRecords[8] 非空）才算通关；
    //    周日刚推进到第 8 关、还没出过战（配置卡点）时不吃这个信号，继续等待。
    if (nextLevel === 0 && prevLevel === 8 && ((this._attackRecords[8]?.length || 0) > 0 || this._afterMidnightWait)) {
      // ✅ 关键修复：curMonsterCfgId 归 0 只代表「第 8 关这一轮已结算」，不代表通关。
      //    全员阵亡 / BOSS 没打死 / 战斗超时被服务端结算，同样会把 curMonsterCfgId 置 0；
      //    旧逻辑只看「第 8 关出战过」，于是「全员出战但 BOSS 未击杀」会被误判成通关。
      //    这里改为结合最后一战胜负（lastBattleData.result.isWin）或第 8 关怪物血量确认 BOSS 已击杀。
      const lastBattleResult = roomInfo?.lastBattleData?.result || roomInfo?.lastBattleResult || null;
      const lastWin = lastBattleResult?.isWin === true;
      const lastLose = lastBattleResult?.isWin === false;

      // 结算响应若仍带第 8 关怪物数据，按血量兜底确认
      const lv8Info = (roomInfo.monsterTeamInfo || {})['8'];
      let lv8AllDead = false;
      let lv8HasData = false;
      if (lv8Info) {
        const lv8Team = lv8Info?.monsterTeam?.team || {};
        const lv8Cur = lv8Info?.curMonsterData || {};
        const lv8Ids = Object.values(lv8Team).filter(Boolean).map((m) => String(m.id));
        if (lv8Ids.length > 0) {
          lv8HasData = true;
          lv8AllDead = lv8Ids.every((id) => {
            const cd = lv8Cur[id] || {};
            return cd.curHp != null && Number(cd.curHp) <= 0;
          });
        }
      }

      // 结算响应里若仍能看到第 8 关 BOSS 血量 > 0，一律不算通关
      //（此时 isWin 可能是上一场的历史结果，不能作为依据）
      const bossStillAlive = lv8HasData && !lv8AllDead;
      const confirmedCleared = !bossStillAlive && (lastWin || lv8AllDead);
      const confirmedFailed = bossStillAlive || lastLose;

      if (!confirmedCleared && confirmedFailed) {
        this._level8ClearedByServer = false;
        this._level8FailedByServer = true;
        this._afterMidnightWait = false;
        this._onLog(
          bossStillAlive
            ? '⚠️ 第8关已结算，但 BOSS 仍有血量（未被击杀），判定为未通关'
            : '⚠️ 第8关已结算，但最后一战未获胜（全员阵亡 / 战斗失败），判定为未通关',
          'warning',
        );
        return;
      }

      this._level8ClearedByServer = true;
      this._isCompleted = true;
      this._afterMidnightWait = false;
      this._onLog('🎉 服务器已返回通关信号（第8关已结算，curMonsterCfgId=0），判定挑战完成', 'success');
      return;
    }
    // ✅ 修复：战斗中途收到缺少关卡数据的异常响应（如空响应回退），保留当前关卡状态，
    // 避免 _currentLevel 被重置为 0 导致错误出战或误判完成
    if (nextLevel === 0 && prevLevel > 0) {
      this._onLog('房间信息缺少关卡数据，保留当前关卡状态', 'warning');
      return;
    }
    this._currentLevel = nextLevel;

    // 关卡推进时重置重建重试计数
    if (this._currentLevel !== prevLevel && this._currentLevel > 0) {
      this._reopenRetryCount = 0;
      // ✅ 连续出战失败次数必须按关卡清零：该计数原本只在「出战成功」时清，
      //    于是第 3 关累计 3 次后推进到第 4 关仍为 3，第 4 关再失败 3 次就整局终止，
      //    与「每关允许连续 6 次」的设计意图不符。
      this._fightFailCount = 0;
      this._rateLimitCount = 0;
      // ✅ 重置每关状态：陈旧「阵亡/已出战」标记与 already_fought 计数都只针对当前关卡，推进后需清零
      this._deadSkip = new Set();
      this._alreadyFoughtCount = this._alreadyFoughtCount || {};
      this._alreadyFoughtCount[this._currentLevel] = 0;

      // ✅ 关键修复：关卡推进时清理上一关的出战记录
      if (prevLevel > 0 && this._attackRecords[prevLevel]) {
        this._onLog(`清理第${prevLevel}关出战记录: ${this._attackRecords[prevLevel].join(', ')}`, 'info');
        // 注意：不清理 _attackRecords[prevLevel]，因为可能需要查看历史记录
        // 但确保当前关卡的记录是干净的
      }
      
      // ✅ 确保当前关卡的出战记录是干净的
      if (!this._attackRecords[this._currentLevel]) {
        this._attackRecords[this._currentLevel] = [];
        this._onLog(`初始化第${this._currentLevel}关出战记录为空`, 'info');
      }
      
      if (prevLevel > 0) {
        this._onLog(`关卡推进: 第${prevLevel}关 → 第${this._currentLevel}关，重置重试计数`, 'info');
      }
    }

    // 解析怪物
    const monsterTeamInfo = roomInfo.monsterTeamInfo || {};
    const curLevel = String(this._currentLevel);
    const levelMonsterInfo = monsterTeamInfo[curLevel];
    const monsterTeam = levelMonsterInfo?.monsterTeam?.team || {};
    const curMonsterData = levelMonsterInfo?.curMonsterData || {};

    if (Object.keys(monsterTeam).length > 0) {
      const refData = BOSS_MAX_HP[Number(curLevel)] || { boss: 0, minion: 0 };
      const parsedMonsters = [];
      for (const [slotKey, data] of Object.entries(monsterTeam)) {
        if (!data) continue;
        const isBoss = String(data.id).length <= 6;
        const monsterId = String(data.id);
        const cd = curMonsterData[monsterId] || {};
        const refMaxHp = isBoss ? refData.boss : refData.minion;
        const maxHp = refMaxHp > 0 ? refMaxHp : (data.hp || 0);
        const curHp = cd.curHp != null ? cd.curHp : maxHp;
        parsedMonsters.push({
          id: data.id, name: getMonsterName(data.id),
          maxHp, curHp: Number(curHp), isBoss,
        });
      }
      this._monsters = parsedMonsters;
    } else {
      this._monsters = [];
    }

    // 解析成员
    const fightRoleBase = roomInfo.fightRoleBase || {};
    const playerTeamInfo = roomInfo.playerTeamInfo || {};
    const parsedMembers = [];
    const frbEntries = Array.isArray(fightRoleBase)
      ? fightRoleBase.map((m) => [String(m.roleId), m])
      : Object.entries(fightRoleBase);

    for (const [roleId, roleData] of frbEntries) {
      if (!roleData) continue;
      const team = roleData.battleData?.team || {};
      const curHeroData = playerTeamInfo[roleId]?.curHeroData || {};

      const heroes = [];
      for (let i = 0; i < 5; i++) {
        const heroData = team[String(i)];
        if (heroData && heroData.id) {
          const heroIdStr = String(heroData.id);
          const curData = curHeroData[heroIdStr] || curHeroData[heroData.id] || {};
          const fullHp = heroData.hp || 0;
          const curHpVal = curData.curHp != null ? curData.curHp : fullHp;
          heroes.push({
            id: heroData.id, name: getHeroName(heroData.id),
            curHp: Number(curHpVal), isAlive: Number(curHpVal) > 0,
          });
        }
      }

      const isAllHeroesDead = heroes.length > 0 && heroes.every(h => !h.isAlive);
      parsedMembers.push({
        roleId: String(roleId),
        name: roleData.name || String(roleId),
        heroes, isAllHeroesDead,
        isCaptain: String(roleId) === String(serverCaptainRoleId),
      });
    }

    // 仅在服务器返回了有效成员数据时更新（避免临时空响应导致陈旧成员被清除）
    if (parsedMembers.length > 0) {
      this._members = parsedMembers;
    } else if (this._members.length > 0) {
      this._onLog('房间信息中无成员数据，保留上次成员列表', 'warning');
    }

    // ✅ 修复：在成员解析完成后再上报状态，确保 UI 获取到最新的成员和武将恢复数据
    const bossHp = this.getBossHp();
    this._onStatusChange({ status: this._status, currentLevel: this._currentLevel, bossHp });
  }

  // ====== 选人出战（对应 getAutoAttacker） ======
  _getAutoAttacker() {
    const priority = this._presetData?.levelConfig?.[this._currentLevel]?.priority || [];
    const foughtList = this._attackRecords[this._currentLevel] || [];
    
    // 调试日志：显示预设出战顺序和当前成员
    const memberNames = this._members.map(m => `${m.name}${m.isAllHeroesDead ? '(亡)' : ''}`).join(', ');
    this._onLog(`第${this._currentLevel}关 预设顺序${priority.length}人，已出战${foughtList.length}人，成员[${memberNames}]`, 'info');
      
    // ✅ 详细调试：显示每个成员的状态
    this._members.forEach(m => {
      const isFought = foughtList.includes(String(m.roleId));
      this._onLog(`  成员：${m.name} (roleId: ${m.roleId}) - 阵亡:${m.isAllHeroesDead ? '是' : '否'}, 已出战:${isFought ? '是' : '否'}`, 'info');
    });
    
    for (const entry of priority) {
      let roleId = this._resolveRoleId(entry);
      let member = this._members.find(m => String(m.roleId) === roleId);
      if (!member) {
        const nameResolved = this._resolveRoleIdByName(entry);
        if (nameResolved) {
          roleId = nameResolved;
          member = this._members.find(m => String(m.roleId) === roleId);
        }
      }
      if (!member) {
        this._onLog(`成员 ${entry.slice(0, 8)} 未匹配到（roleId: ${roleId}）`, 'warning');
        continue;
      }
      if (foughtList.includes(roleId)) {
        this._onLog(`${member.name} 已出战过，跳过`, 'info');
        continue;
      }
      if (member.isAllHeroesDead) {
        // ✅ 修复：阵亡但本关配置了恢复的成员不能跳过，选中后主循环会先恢复再出战（每关每人只尝试一次，防恢复失败死循环）
        const recoverKey = `${this._currentLevel}:${roleId}`;
        this._deadSkip = this._deadSkip || new Set();
        if (this._shouldAutoRecover(member, entry) && !this._deadSkip.has(recoverKey)) {
          this._recoverAttempts = this._recoverAttempts || new Set();
          this._recoverAttempts.add(recoverKey);
          this._onLog(`${member.name} 全部阵亡，但本关配置了恢复，选中并先恢复`, 'info');
          return { member, entry };
        }
        // ✅ 卡点时服务器可能返回陈旧的「阵亡」标记（实际已出战完成 → 出战会收到 already_fought）：
        //    允许该成员在本关尝试一次出战，由服务端裁决；若真阵亡则 _fight 失败并记入 deadSkip 不再尝试，避免误判卡死
        if (!this._deadSkip.has(recoverKey)) {
          this._deadSkip.add(recoverKey);
          this._onLog(`${member.name} 显示阵亡但状态可能陈旧，尝试出战由服务器裁决`, 'info');
          return { member, entry };
        }
        this._onLog(`${member.name} 全部阵亡，跳过`, 'warning');
        continue;
      }
      this._onLog(`选中出战：${member.name} (roleId: ${roleId})`, 'success');
      return { member, entry };
    }
    
    // 兆底：找任何未出战的活人
    for (const member of this._members) {
      if (foughtList.includes(String(member.roleId))) continue;
      if (member.isAllHeroesDead) {
        // ✅ 修复：阵亡但本关配置了恢复的成员，兆底路径同样先恢复再出战
        const recoverKey = `${this._currentLevel}:${String(member.roleId)}`;
        this._deadSkip = this._deadSkip || new Set();
        if (this._shouldAutoRecover(member, null) && !this._deadSkip.has(recoverKey)) {
          this._recoverAttempts = this._recoverAttempts || new Set();
          this._recoverAttempts.add(recoverKey);
          this._onLog(`${member.name} 全部阵亡，但本关配置了恢复，选中并先恢复（兆底）`, 'info');
          return { member, entry: null };
        }
        // ✅ 同上：陈旧「阵亡」状态允许尝试一次出战，由服务端裁决
        if (!this._deadSkip.has(recoverKey)) {
          this._deadSkip.add(recoverKey);
          this._onLog(`${member.name} 显示阵亡但状态可能陈旧，尝试出战由服务器裁决（兆底）`, 'info');
          return { member, entry: null };
        }
        continue;
      }
      this._onLog(`使用兆底出战：${member.name}`, 'info');
      return { member, entry: null };
    }

    // ✅ 自动恢复兜底：本关所有存活成员都已出战但未通关时，无需预设配置，
    // 自动恢复此前关卡阵亡且本关未出战的成员继续挑战（每关每人只尝试一次，防死循环）
    for (const member of this._members) {
      if (foughtList.includes(String(member.roleId))) continue;
      if (!member.isAllHeroesDead) continue;
      const recoverKey = `${this._currentLevel}:${String(member.roleId)}`;
      if ((this._recoverAttempts = this._recoverAttempts || new Set()).has(recoverKey)) continue;
      this._recoverAttempts.add(recoverKey);
      this._onLog(`自动恢复兜底：${member.name} 此前阵亡且本关未出战，恢复后继续挑战`, 'info');
      return { member, entry: null, forceRecover: true };
    }

    // ✅ 详细日志：为什么返回 null
    const deadMembers = this._members.filter(m => m.isAllHeroesDead).map(m => m.name).join(', ');
    const foughtMembers = this._members.filter(m => foughtList.includes(String(m.roleId))).map(m => m.name).join(', ');
    this._onLog(`️ 无可用出战成员：阵亡[${deadMembers || '无'}]，已出战[${foughtMembers || '无'}]`, 'warning');
        
    return null;
  }

  _resolveRoleId(entry) {
    const token = this._tokenStore.gameTokens.find(t => t.id === entry);
    if (token?.roleId) return String(token.roleId);
    return String(entry);
  }

  _resolveRoleIdByName(entry) {
    const token = this._tokenStore.gameTokens.find(t => t.id === entry);
    if (!token?.name) return null;
    const member = this._members.find(m => m.name === token.name);
    return member ? String(member.roleId) : null;
  }

  _getConfigValue(configMap, member, priorityEntry) {
    if (!configMap) return false;
    if (priorityEntry && configMap[priorityEntry]) return true;
    if (member.roleId && configMap[String(member.roleId)]) return true;
    // ✅ 修复：配置以 tokenId 为键，成员通过兆底路径选中（priorityEntry 为空）时反查 tokenId
    const token = this._tokenStore.gameTokens.find(
      t => (t.roleId && String(t.roleId) === String(member.roleId)) || t.name === member.name
    );
    if (token && configMap[token.id]) return true;
    return false;
  }

  _shouldAutoRecover(member, priorityEntry) {
    const configMap = this._presetData?.levelConfig?.[this._currentLevel]?.recovery;
    return this._getConfigValue(configMap, member, priorityEntry);
  }

  _shouldAutoFullRage(member, priorityEntry) {
    const configMap = this._presetData?.levelConfig?.[this._currentLevel]?.fullRage;
    return this._getConfigValue(configMap, member, priorityEntry);
  }

  // ====== 出战 ======
  async   _fight(member) {
    this._status = 'fighting';
    this._onLog(`${member.name} 出战！（第${this._currentLevel}关 ${BOSS_NAME[this._currentLevel] || ''}）`, 'info');
    try {
      await this._tokenStore.sendMessageWithPromise(
        this._captainTokenId, 'nightmare_fight',
        { roomId: this._roomId, roleId: Number(member.roleId) }, 10000
      );
      // 记录已出战
      if (!this._attackRecords[this._currentLevel]) this._attackRecords[this._currentLevel] = [];
      this._attackRecords[this._currentLevel].push(String(member.roleId));
      return true;
    } catch (err) {
      const errMsg = err.message || String(err);
      // 6100030: 当前成员已阵亡，无法出战 → 记入 deadSkip 并直接换下一个成员
      //（不算「出战失败」，不进入 5 秒重试与连续失败计数）
      if (errMsg.includes('6100030')) {
        this._onLog(`${member.name} 当前成员阵亡无法出战，执行下一个成员`, 'warning');
        this._deadSkip = this._deadSkip || new Set();
        this._deadSkip.add(`${this._currentLevel}:${String(member.roleId)}`);
        return 'member_dead';
      }
      // 6100070: 成员已出战，标记为已出战并跳过，自动切换下一个成员
      if (errMsg.includes('6100070')) {
        this._onLog(`${member.name} 已出战过（6100070），标记并跳过`, 'warning');
        if (!this._attackRecords[this._currentLevel]) this._attackRecords[this._currentLevel] = [];
        if (!this._attackRecords[this._currentLevel].includes(String(member.roleId))) {
          this._attackRecords[this._currentLevel].push(String(member.roleId));
        }
        return 'already_fought';
      }
      // 7100020: 成员已在此房间/房间状态异常，视为已出战
      if (errMsg.includes('7100020')) {
        this._onLog(`${member.name} 已在此房间（7100020），标记并跳过`, 'warning');
        if (!this._attackRecords[this._currentLevel]) this._attackRecords[this._currentLevel] = [];
        if (!this._attackRecords[this._currentLevel].includes(String(member.roleId))) {
          this._attackRecords[this._currentLevel].push(String(member.roleId));
        }
        return 'already_fought';
      }
      // 7100040: 当前队长位置不对，无法出战（需调整队长站位/阵容后重试）
      if (errMsg.includes('7100040')) {
        this._onLog(`当前队长位置不对，无法出战（${member.name}）`, 'error');
        return false;
      }
      // 7100140: 限流中，等待恢复
      if (errMsg.includes('7100140')) {
        this._onLog(`${member.name} 出战失败，限流中，等待恢复即可`, 'warning');
        // ✅ 标记为「限流」而非普通失败：限流是服务端主动节流，不是战斗受挫，
        //    若计入 _fightFailCount 会在连续 6 次限流后直接整局判定 failed（实测如此），
        //    而正确行为应是退避等待后继续。
        this._rateLimited = true;
        return false;
      }
      this._onLog(`出战失败: ${errMsg}`, 'error');
      // ✅ 显示阵亡的成员出战失败（真阵亡而非陈旧状态）：记入 deadSkip，避免 _getAutoAttacker 反复选中浪费次数
      if (member.isAllHeroesDead) {
        this._deadSkip = this._deadSkip || new Set();
        this._deadSkip.add(`${this._currentLevel}:${String(member.roleId)}`);
      }
      return false;
    }
  }

  // ====== leadercomplete 结算 ======
  async _leaderComplete() {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await this._tokenStore.sendMessageWithPromise(
          this._captainTokenId, 'nightmare_leadercomplete',
          { roomId: this._roomId }, 10000
        );
        return true;
      } catch (err) {
        if (attempt < 3) await sleep(2000);
      }
    }
    return false;
  }

  // ====== 恢复 ======
  async _memberRecover(member) {
    // ✅ 恢复前校验全队共享剩余次数，避免超出服务器上限仍盲目下发恢复指令，
    //    导致次数虚增、与服务器实际剩余对不上、UI「剩余恢复次数」显示错误
    const info = this.getRecoverInfo();
    if (info.left <= 0) {
      this._onLog(`恢复次数已用尽（${info.used}/${info.total}），跳过恢复 ${member.name}`, 'warning');
      return false;
    }
    try {
      await this._tokenStore.sendMessageWithPromise(
        this._captainTokenId, 'nightmare_restore',
        { roomId: Number(this._roomId), roleId: Number(member.roleId) }, 10000
      );
      // ✅ 恢复成功：记录共享次数消耗和成员恢复效果
      this._recoverUsed++;
      this._recoverCounts[String(member.roleId)] = (this._recoverCounts[String(member.roleId)] || 0) + 1;
      this._persistRecoverState();
      const info = this.getRecoverInfo();
      this._onLog(`${member.name} 恢复指令成功（剩余恢复次数 ${info.left}/${info.total}）`, 'success');
      // ✅ 修复：先等服务器应用恢复结果再拉取房间信息，避免拿到陈旧的阵亡状态
      await sleep(1500);
      await this._fetchRoomInfo();
      // 若仍显示阵亡，可能是房间数据延迟，再重试拉取一次
      const check = this._members.find(m => String(m.roleId) === String(member.roleId));
      if (check?.isAllHeroesDead) {
        await sleep(2000);
        await this._fetchRoomInfo();
      }
      return true;
    } catch (err) {
      const errMsg = err.message || String(err);
      // ✅ 6100090 = 服务器端临时故障或数据同步异常（实际为「当前成员无需恢复」：
      //    成员已复活 / 本就不需要恢复，服务器拒绝多余的恢复指令）。
      //    视为「无需恢复」直接放行，不报错、不扣恢复次数。
      if (errMsg.includes('6100090')) {
        this._onLog(`${member.name} 当前无需恢复（6100090），跳过`, 'info');
        return true;
      }
      this._onLog(`恢复指令失败: ${errMsg}`, 'warning');
      return false;
    }
  }

  // ====== 满怒 ======
  async _memberFullRage(member) {
    try {
      await this._tokenStore.sendMessageWithPromise(
        this._captainTokenId, 'nightmare_fullrage',
        { roomId: this._roomId, targetRoleId: Number(member.roleId) }, 10000
      );
      await this._fetchRoomInfo();
    } catch (err) {
      this._onLog(`满怒指令失败: ${err.message || err}`, 'warning');
    }
  }

  // ====== 检查通关 ======
  _checkCompletion() {
    // ① 服务器已明确返回通关信号（第8关打完 curMonsterCfgId 归 0）
    if (this._level8ClearedByServer) return true;
    // ② 服务器把关卡推进到 9 及以后（不存在第 9 关，说明十殿已清）
    if (this._currentLevel > 8) return true;
    // ③ 第 8 关怪物血量全部归零
    const allMonstersDead = this._monsters.length > 0 && this._monsters.every(m => m.curHp <= 0);
    return this._currentLevel === 8 && allMonstersDead;
  }

  // ====== 检查全员阵亡 ======
  _isAllMembersDead() {
    return this._members.length > 0 && this._members.every(m => m.isAllHeroesDead);
  }

  // ====== 枕头缓存扣减 ======
  // 开房成功即全员各消耗 1 个枕头：直接写 localStorage（v2 格式 { cnt, ts }）并通知 UI 重新读取。
  // 卡片组件监听 nightmare-pillow-cache-updated 事件同步 ref；组件卸载期间重新挂载时也会从 localStorage 重读。
  _decrementPillowCache() {
    try {
      const raw = JSON.parse(localStorage.getItem('nightmare-pillow-cache') || '{}');
      // ✅ 按 roleId 扣减（角色身份稳定，与卡片组件缓存 key 一致），tokenId 兜底键一并同步
      const roleIds = [...(this._presetMemberRoleIds || []), this._captainRoleId].filter(Boolean).map(String);
      const tokenIds = [...(this._presetMemberTokenIds || []), this._captainTokenId].filter(Boolean);
      let changed = false;
      const dec = (k) => {
        const entry = raw[k];
        if (entry && typeof entry.cnt === 'number' && entry.cnt > 0) {
          entry.cnt -= 1;
          entry.ts = Date.now();
          changed = true;
        }
      };
      roleIds.forEach(dec);
      tokenIds.forEach(dec);
      if (changed) {
        localStorage.setItem('nightmare-pillow-cache', JSON.stringify(raw));
        window.dispatchEvent(new CustomEvent('nightmare-pillow-cache-updated'));
      }
    } catch { /* ignore */ }
  }

  // ====== 重新开启战斗房间（保留队伍） ======
  async _reopenRoom() {
    try {
      const openResp = await this._tokenStore.sendMessageWithPromise(
        this._captainTokenId, 'matchteam_openteam',
        { teamId: Number(this._teamId) }, 10000
      );
      let roomId = openResp?.roomId || openResp?.roomid || openResp?.roomInfo?.roomId || null;
      // ✅ matchteam_openteam 仅返回 teamId（不含战斗 battle roomId），需回退查询 nightmare_getroleinfo
      //    （与 BatchDailyTasks 正常开房流程一致：matchteam_openteam 拿不到 roomId 时改从 nightmare_getroleinfo 取）
      if (!roomId) {
        this._onLog(`重建房间：matchteam_openteam 未返回 roomId，改从 nightmare_getroleinfo 获取...`, 'info');
        for (let attempt = 1; attempt <= 10; attempt++) {
          if (this._stopped) return null;
          try {
            const resp = await this._tokenStore.sendMessageWithPromise(
              this._captainTokenId, 'nightmare_getroleinfo',
              this._captainRoleId ? { roleId: Number(this._captainRoleId) } : {}, 10000
            );
            roomId = resp?.nightMareData?.roomId || resp?.nightmareData?.roomId || resp?.roomId || resp?.roomid || null;
            if (roomId) break;
          } catch { /* 忽略单次失败，继续轮询 */ }
          await sleep(3000);
        }
      }
      if (roomId) {
        this._decrementPillowCache(); // 重建房间即全员再消耗 1 个枕头
        return Number(roomId);
      }
      this._onLog(`重建房间失败：无法获取 roomId（openteam 响应：${JSON.stringify(openResp || null)}）`, 'warning');

      this._onLog('新 RoomId 尚未生成，结束挑战', 'error');
      return null;
    } catch (err) {
      const errMsg = err.message || String(err);
      // 7100020: 服务器残留队伍或房间状态异常
      if (errMsg.includes('7100020')) {
        this._onLog('开启房间失败(7100020)，尝试刷新房间状态...', 'warning');
        try {
          const roomOk = await this._fetchRoomInfo();
          if (roomOk && this._roomId) {
            this._onLog(`刷新后房间仍有效 RoomId: ${this._roomId}，跳过重建`, 'success');
            return Number(this._roomId);
          }
        } catch (e) {
          /* ignore */
        }
        // 不再解散当前队伍并创建空队伍：重建后队员会全部丢失，导致
        // “无可用出战成员”立即再次失败。让外层重试机制重新走完整流程。
        this._onLog('刷新后无有效房间，不再重建空队伍，结束本次挑战', 'error');
        return null;
      }
      this._onLog(`重新开启房间失败: ${errMsg}`, 'error');
      return null;
    }
  }

  // ====== 遣散房间 + 解散队伍 ======
  async _dismissRoom(activeBattles = null) {
    // 防止重复遣散（_battleLoop 内部和 finally 都可能调用）
    if (this._cleanupDone) return;
    this._cleanupDone = true;
    this._clearRecoverState(); // 房间遣散后恢复次数记录不再有效，清理持久化数据
    try {
      await this._tokenStore.sendMessageWithPromise(
        this._captainTokenId, 'nightmare_dismiss',
        { roomId: Number(this._roomId) }, 10000
      );
      this._onLog('战斗房间已遣散', 'success');
    } catch (err) {
      const errMsg = err.message || String(err);
      // 6100020: 房间已不存在或无法解散
      // 6100010: 房间状态异常/已被服务器清理（通关后常见）
      if (errMsg.includes('6100020') || errMsg.includes('6100010')) {
        this._onLog('战斗房间已不存在或已清理，跳过遣散', 'info');
      } else {
        this._onLog(`遣散房间失败: ${errMsg}`, 'warning');
      }
    }
    // 遣散房间后解散组队（matchteam）
    if (this._teamId) {
      // 检查是否有其他活跃战斗共享同一队伍
      // ✅ 修复：activeBattles 数组元素是包装对象 { preset, battle, status, ... }
      // 需要通过 b.battle 访问 NightmareAutoBattleService 实例
      let teamShared = false;
      if (activeBattles && Array.isArray(activeBattles)) {
        // ✅ 修复：teamId 可能存在 string/number 混用，统一转字符串比较，避免共享队伍误解散
        teamShared = activeBattles.some(b =>
          b && b.battle !== this &&
          String(b.battle?._teamId ?? b.battle?.getTeamId?.() ?? '') === String(this._teamId) &&
          (b.status === 'running' || b.status === 'cooling' || b.status === 'waiting_midnight')
        );
      }
      if (teamShared) {
        this._onLog(`队伍 ${this._teamId} 被其他战斗共享，跳过解散`, 'info');
      } else {
        try {
          await this._tokenStore.sendMessageWithPromise(
            this._captainTokenId, 'matchteam_dismiss',
            { teamId: Number(this._teamId) }, 10000
          );
          this._onLog('组队已解散', 'success');
        } catch (err) {
          this._onLog(`解散组队失败: ${err.message || err}`, 'warning');
        }
      }
    }

    // ★ 战斗结束后断开队长 WebSocket 连接：否则队长账号会一直保持在线。
    //   说明：_dismissRoom 是唯一清理入口——start()/resume() 的 finally 受 _cleanupDone 保护、
    //   在 _battleLoop 内（通关/超时/失败）已先调用过本函数后就不再断连；且手动 stop() 时
    //   不进此分支（保留连接供 resume）。所以必须把断连放在这里，才能覆盖所有「真正结束」的路径。
    try {
      const closeAsync = this._tokenStore?.closeWebSocketConnectionAsync;
      if (typeof closeAsync === 'function') {
        await closeAsync(this._captainTokenId);
      } else if (typeof this._tokenStore?.closeWebSocketConnection === 'function') {
        this._tokenStore.closeWebSocketConnection(this._captainTokenId);
      }
      this._onLog('队长连接已断开', 'info');
    } catch (e) {
      this._onLog(`断开队长连接失败: ${e?.message || e}`, 'warning');
    }
  }

  // ====== 是否已到卡点时间（周一 00:01） ======
  _isMidnightReached(now = new Date()) {
    return now.getDay() === 1 && (now.getHours() > 0 || now.getMinutes() >= 1);
  }

  // ====== 轻量探活：能取到房间信息即说明连接可用（不更新状态、不触发重连） ======
  async _probeCaptainAlive(timeoutMs = 6000) {
    try {
      await this._tokenStore.sendMessageWithPromise(
        this._captainTokenId, 'nightmare_getroominfo',
        { roomId: this._roomId }, timeoutMs
      );
      return true;
    } catch {
      return false;
    }
  }

  // ====== 卡点判断：是否需要等待到周一00:01 ======
  _shouldWaitForMidnight() {
    if (!this._presetData?.waitLevel8) return false;
    // 第7关刚打完（currentLevel即将变为8），且当前是周日
    if (this._currentLevel === 7) return false; // 还在第7关内，未通关
    if (this._currentLevel !== 8) return false; // 非第8关
    const now = new Date();
    if (now.getDay() !== 0) return false; // 非周日
    // 第一次到达第8关时触发等待
    if (!this._level8FirstEntry) {
      this._level8FirstEntry = true;
      return true;
    }
    return false; // 已经触发过等待（或等待已结束），不再重复触发
  }

  // ====== 等待到周一00:00 ======
  async _waitForMidnight() {
    this._status = 'waiting_midnight';
    this._waitStartTime = Date.now();
    this._lastRemainPushed = null; // 倒计时推送去重（每次重新等待时重置）
    this._onStatusChange({ status: 'waiting_midnight', currentLevel: this._currentLevel });
    this._onLog(`第7关完成，等待周一00:01后继续挑战第8关...`, 'info');

    // 卡点等待可能长达十几小时：日志与心跳必须节流，
    // 否则每 30 秒一条日志 + 一次请求，几千轮下来会把界面拖到无响应（表现为卡死）
    const HEARTBEAT_INTERVAL = 5 * 60 * 1000; // 心跳间隔：5 分钟
    let lastLoggedRemain = -1;
    let lastHeartbeatAt = 0;
    let heartbeatFailStreak = 0;

    while (!this._stopped) {
      const now = new Date();
      const day = now.getDay(); // 0=周日, 1=周一
      const hours = now.getHours();
      const minutes = now.getMinutes();

      // 只保留：周一 00:01 自动开始第8关
      if (this._isMidnightReached(now)) break;

      // 非周日（周二~周六）且非周一00:01：不等待，直接继续
      if (day !== 0 && day !== 1) break;

      // 计算距周一00:01剩余时间（秒位应为 0，勿写成 5）
      const target = day === 0
        ? new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 1, 0)
        : new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 1, 0);
      const msToTarget = target - now;
      const remainMinutes = Math.max(0, Math.ceil(msToTarget / 60000));

      // ✅ 倒计时显示与日志节流解耦：分钟数一变就推送状态，日志仍按 ≥10 分钟节流。
      //    此前两者共用同一个计数器，界面上的剩余时间最多滞后 10 分钟，
      //    看起来就是「卡点时间显示不准 / 个别队伍慢了几分钟」。
      if (remainMinutes !== this._lastRemainPushed) {
        this._lastRemainPushed = remainMinutes;
        this._onStatusChange({ status: 'waiting_midnight', currentLevel: this._currentLevel, remainMinutes });
      }
      if (lastLoggedRemain < 0 || Math.abs(lastLoggedRemain - remainMinutes) >= 10) {
        lastLoggedRemain = remainMinutes;
        this._onLog(`⏳ 距周一00:01还剩 ${remainMinutes} 分钟`, 'info');
      }

      // 临近卡点（60 秒内）不再发起任何重连：重连要等连接锁（最长 30s × 5 轮），
      // 一旦跨过 00:01 才返回，就会把第 8 关的开始推迟几分钟——多个预设共用同一账号时最明显。
      const nearTarget = msToTarget > 0 && msToTarget <= 60000;

      // 23:59 预检（仅一次）：连接可用时不再「无条件断开重连」，
      // 避免同一账号的多个预设在这一分钟里互相踢连接、反复排队重建，
      // 导致个别队伍拖到 00:0X 才开始（表现为「卡点慢几分钟」）。
      if (hours === 23 && minutes >= 59 && !this._preMidnightReconnectDone && msToTarget > 90000) {
        this._preMidnightReconnectDone = true;
        const alive = await this._probeCaptainAlive();
        if (alive) {
          this._onLog('✅ 23:59 连接检查正常，无需重连，等待00:01执行', 'success');
        } else {
          this._onLog('⏰ 23:59 连接异常，重连队长...', 'warning');
          const reconnected = await this._forceReconnectCaptain();
          if (reconnected) {
            const roomOk = await this._fetchRoomInfo();
            if (roomOk) {
              this._onLog('✅ 23:59 重连完成，房间信息已刷新，等待00:01执行', 'success');
            } else {
              this._onLog('⚠️ 23:59 重连完成，但房间信息获取失败（战斗循环会继续重试）', 'warning');
            }
          }
        }
      }

      // 心跳保活：每 5 分钟一次（静默模式，失败不中断等待）
      if (Date.now() - lastHeartbeatAt >= HEARTBEAT_INTERVAL) {
        lastHeartbeatAt = Date.now();
        try {
          await this._tokenStore.sendMessageWithPromise(
            this._captainTokenId, 'nightmare_getroominfo',
            { roomId: this._roomId }, 10000
          );
          heartbeatFailStreak = 0;
        } catch {
          // 心跳失败不中断等待，但连续失败说明可能已断连，尝试重连一次
          heartbeatFailStreak += 1;
          if (heartbeatFailStreak >= 3 && !nearTarget) {
            heartbeatFailStreak = 0;
            this._onLog('卡点等待心跳连续失败，尝试重连队长...', 'warning');
            const ok = await this._forceReconnectCaptain();
            if (ok) {
              const roomOk = await this._fetchRoomInfo();
              if (roomOk) {
                this._onLog('✅ 重连后房间信息已刷新，继续等待执行', 'success');
              } else {
                this._onLog('⚠️ 重连后房间信息仍获取失败（下次心跳连续失败时将再次重连重试）', 'warning');
              }
            }
          }
        }
      }

      // ✅ 上面的探活/重连/心跳都可能耗时数十秒，回到循环顶部前先判一次，
      //    避免已经过了 00:01 还要多等一整轮（最多再多 5 秒）
      if (this._isMidnightReached()) break;

      // 每 5 秒检查一次（保持秒级粒度，点「停止」能及时响应）
      for (let i = 0; i < 5 && !this._stopped; i++) {
        await sleep(1000);
      }
    }

    if (!this._stopped) {
      this._onLog(`已到周一00:01，开始第8关挑战！`, 'success');
      this._status = 'running';
      this._waitStartTime = null;
      // ✅ 标记「刚从卡点等待醒来」：若此时房间已被服务器结算（curMonsterCfgId=0），
      //    说明本周的挑战已经结束，不能再按「保留第8关状态」去重复出战
      this._afterMidnightWait = true;
      // ✅ 修复：重置超时计时器，避免等待时间计入2小时超时导致第8关立即超时
      this._startTime = Date.now();
    }
  }
}
