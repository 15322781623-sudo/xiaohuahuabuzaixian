/**
 * 盐场刨地 - 纯前端定时任务（兼容批量日常页面）
 * 使用方式：在定时任务中勾选"盐场刨地"，每周六 20:00 自动执行
 */

import { getModuleDelayCompat } from "@/utils/batch/delayManager";
import { g_utils } from "@/utils/bonProtocol.js";
import { getNativeWsKind, isNativeWsAvailable, openNativeWs } from "@/utils/nativeWsBridge.js";
// 盐场静态地图（官方 Tiled 地图的 324 个合法格子，id 形如 "20_16"）
import { roadPointList } from "@/utils/legionWar.js";

/**
 * 角色状态判断（参考自动盐场.js）
 */
function isIdle(role) {
  return !!role && (role.state === 'idle' || role.svrState === 'idle');
}

function isMarching(role) {
  return !!role && (role.state === 'march' || role.serverData?.state === 'march');
}

function isFighting(role) {
  return !!role && (role.state === 'combat' || Number(role.battleId) > 0);
}

function isDead(role) {
  return !!role && (role.state === 'die' || role.state === 'resurrect' || role.isDead === true);
}

function canAct(role) {
  return !!role && isIdle(role) && !isDead(role) && !isMarching(role) && !isFighting(role);
}

/**
 * 读取角色剩余复活倒计时（秒）。死亡后角色停在 die 状态直到倒计时结束才自动复活，
 * 盐场死亡复活常见 30~60s。必须按真实倒计时等待，不能只等固定 30s 就放弃。
 * 对齐自动盐场.js getReviveLeftSeconds：优先取 reviveTime / endDieTime，
 * 回退到 serverData._serverData.reviveTime（秒或毫秒时间戳）。
 */
function getReviveLeftSeconds(role) {
  if (!role) return 0;
  const nowMs = Date.now();
  const direct = Number(role.reviveTime ?? role.serverData?.reviveTimeLeft ?? role._serverData?.reviveTimeLeft ?? 0);
  if (Number.isFinite(direct) && direct > 0 && direct < 86400) return Math.ceil(direct);
  const endMs = Number(role.endDieTime || 0);
  if (Number.isFinite(endMs) && endMs > nowMs) return Math.ceil((endMs - nowMs) / 1000);
  const reviveTime = Number(role.serverData?.reviveTime ?? role._serverData?.reviveTime ?? 0);
  if (Number.isFinite(reviveTime) && reviveTime > 0) {
    const end = reviveTime > 1e10 ? reviveTime : reviveTime * 1000;
    if (end > nowMs) return Math.ceil((end - nowMs) / 1000);
  }
  return 0;
}

/**
 * 官方 LWPlayerStateType：
 *   watching(观战/未布阵进场) / idle / march / combat / die / teaming / resurrect / over / observing
 * "已布阵进场" = 角色已出现在战场 roles 里且状态不再是 watching。
 */
function roleState(role) {
  return role?.state ?? role?.svrState ?? null;
}

function isWatching(role) {
  return roleState(role) === 'watching';
}

function isDeployed(role) {
  return roleState(role) !== null && !isWatching(role);
}

/**
 * 3000560 = ErrorDeploy（官方 LWNetworkError.ErrorDeploy）：
 * "布阵/进场"状态冲突 —— 已经布阵进场、或当前阶段不允许重复布阵。
 * 它属于**状态提示**而非致命错误：识别出来应跳过该步继续，而不是中断整个刨地任务。
 */
function isDeployError(e) {
  if (!e) return false;
  const code = e.code ?? e.errorCode;
  if (String(code) === '3000560') return true;
  return /(^|\D)3000560(\D|$)/.test(String(e.message || ''));
}

/**
 * 创建盐场专用 WebSocket 客户端
 * ✅ 功能点 2,3,4,5,6: 心跳、超时、BON 编码、响应匹配、发送队列
 */
class SaltFieldWSClient {
  constructor(token, sid, battlefieldId) {
    this.sid = sid; // 服务器ID：URL 中 sid2 参数（不是 battlefieldId）
    this.battlefieldId = battlefieldId;
    this.token = token;
    this.utils = g_utils;
    this.enc = this.utils?.getEnc ? this.utils.getEnc('auto') : null;
    
    // ✅ 功能 6: 发送队列（50ms 批量发送）
    this.sendQueue = [];
    this.sendQueueTimer = null;
    
    // ✅ 功能 2: 心跳机制
    this.heartbeatTimer = null;
    this.heartbeatInterval = 5000; // 每 5 秒
    
    this.socket = null;
    // 原生桥句柄（APK 的 WsBridge / EXE 的 ws_connect）：非空时收发都走它
    this.transport = null;
    this.ack = 0;
    this.seq = 0;
    this.connected = false;
    
    // ✅ 功能 3,5: Promise + resp 字段匹配
    this.promises = Object.create(null);
    
    // 消息监听回调
    this.messageListener = null;
    this.onDisconnect = null;
    this.onError = null;

    // ✅ 断线自动重连状态（批量轮转常跑 1 小时，专用战场 WS 会被服务端踢闲置/网络抖动断开）
    this.manualClose = false;   // 主动 disconnect() 时置 true，避免误重连
    this.reconnecting = false;  // 重连进行中标记（防止循环顶部重复触发）
    this.maxReconnect = 6;      // 单次刨地允许的最大连续重连次数
  }

  init() {
    const directUrl = `wss://xxz-xyzw-new.hortorgames.com/agent`
      + `?p=${encodeURIComponent(this.token)}`
      + `&e=x&sid2=${this.sid}&lang=chinese&sid2=${this.sid}`;

    const SALT_WS_RELAY = (import.meta && import.meta.env && import.meta.env.VITE_SALT_WS_RELAY) || '';
    // ★ 撤掉请求伪装开关（仅用于排查/对照实验，默认关闭）：
    //   开启后盐场 WS 不使用微信 UA 伪装，网页版表现为直连、不再经 Worker 中继注入 UA。
    const SALT_NO_SPOOF = !!(import.meta && import.meta.env && import.meta.env.VITE_SALT_NO_SPOOF);
    const isNativeApp = !!(
      typeof window !== 'undefined' &&
      (window.__TAURI_INTERNALS__ || window.__TAURI__ ||
        (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()))
    );

    // 候选地址（按优先级）：
    //   1) 原生桥（APK: WsBridge / EXE: ws_connect）—— OkHttp / tokio-tungstenite 发起握手，
    //      自带微信 UA + Origin + Referer。WebView 的 WebSocket 改不了 Origin（只能是
    //      https://localhost / tauri://localhost），盐场服务器据此判「客户端数据异常」，
    //      并给该角色的所有连接推「请使用官方最新客户端」。
    //   2) 网页版：Worker 中继（由服务端注入微信头）
    //   3) 浏览器直连（兜底，含原生桥失败后的回退）
    const nativeKind = isNativeWsAvailable() ? getNativeWsKind() : null;
    const candidates = [];
    if (nativeKind) {
      candidates.push({ url: directUrl, tag: `原生桥(${nativeKind})`, native: true });
    }
    if (!SALT_NO_SPOOF && SALT_WS_RELAY && !isNativeApp) {
      const relayBase = SALT_WS_RELAY.replace(/^https:/, 'wss:').replace(/\/$/, '');
      candidates.push({ url: directUrl.replace('wss://xxz-xyzw-new.hortorgames.com', relayBase + '/ws-salt'), tag: 'Worker 中继' });
    }
    candidates.push({ url: directUrl, tag: '直连', native: false });

    return new Promise((resolve, reject) => {
      const tryOne = (candidate) => {
        if (candidate.native) return this._openNative(candidate.url, candidate.tag);
        return new Promise((res, rej) => {
          const { url, tag } = candidate;
          // 重连/回退时先剥掉旧 socket 的事件与句柄，避免旧 onclose 在重连成功后
          // 又把 connected 翻回 false（导致下一轮循环误判断线反复重连）
          this._teardownExisting();
          this.manualClose = false;
          this.connected = false;
          this.seq = 0;
          this.ack = 0;
          console.log('[盐场] 尝试连接(' + tag + '):', url.split('?')[0], '| UA 由 WebView 全局设置透传');
          this.socket = new WebSocket(url);
          // ★ 关键：必须按 ArrayBuffer 接收二进制消息，否则默认 binaryType='blob'
          //   服务器回包会变成 Blob，导致解析不到 packet（Cannot read '_raw'）
          this.socket.binaryType = 'arraybuffer';
          let connected = false;

          this.socket.onopen = () => {
            connected = true;
            this.connected = true;
            this._setupHeartbeat();
            this._processQueueLoop();
            console.log('[SaltField] 连接成功(' + tag + ')');
            if (this.onConnect) this.onConnect();
            res(this);
          };

          this.socket.onerror = (err) => {
            console.error('[SaltField] 连接错误(' + tag + '):', err, '| url=', url.split('?')[0], 'readyState=', this.socket && this.socket.readyState);
            if (!connected) rej(new Error('盐场 WS 连接失败(' + tag + ')'));
            if (this.onError) this.onError(err);
          };

          this.socket.onclose = (evt) => {
            console.log('[SaltField] 连接关闭:', evt.code, evt.reason);
            this.connected = false;
            this._clearTimers();
            if (this.onDisconnect) this.onDisconnect(evt);
          };

          this.socket.onmessage = (event) => {
            this._handleMessage(event);
          };

          // 10 秒超时保护
          setTimeout(() => {
            if (!connected) {
              try { this.disconnect(); } catch (e) { /* 忽略 */ }
              rej(new Error('盐场 WS 连接超时(' + tag + ')'));
            }
          }, 10000);
        });
      };

      (async () => {
        let lastErr = null;
        for (let i = 0; i < candidates.length; i++) {
          try {
            const r = await tryOne(candidates[i]);
            resolve(r);
            return;
          } catch (e) {
            lastErr = e;
            console.warn('[SaltField] 候选连接失败(' + candidates[i].tag + '):', e.message);
          }
        }
        // 全部失败：给出明确告警，区分「中继被阻断」与「直连缺 UA」
        const usedRelay = candidates.length > 1;
        const msg = usedRelay
          ? '盐场 WS 连接失败：Worker 中继(' + SALT_WS_RELAY + ') 不可达（*.workers.dev 在国内常被阻断），已回退直连仍失败。'
            + '建议改用 EXE/APK 原生环境（直连 + 微信 UA，无需中继），或确认你的 Worker 可访问'
          : (isNativeApp
            ? '盐场 WS 直连失败：请检查网络是否可访问 wss://xxz-xyzw-new.hortorgames.com'
            : '盐场 WS 直连失败（网页版直连缺少微信 UA，会触发「客户端数据异常」；请配置可用的 VITE_SALT_WS_RELAY 中继，或改用 EXE 原生环境）');
        console.error('[SaltField]', msg);
        reject(new Error(msg));
      })();
    });
  }

  /** 清掉旧连接（浏览器 WebSocket 与原生桥都处理），供重连/切换候选使用 */
  _teardownExisting() {
    if (this.socket) {
      try {
        this.socket.onopen = null;
        this.socket.onerror = null;
        this.socket.onclose = null;
        this.socket.onmessage = null;
        this.socket.close();
      } catch (e) { /* 忽略关闭异常 */ }
      this.socket = null;
    }
    if (this.transport) {
      try { this.transport.close(); } catch (e) { /* 忽略关闭异常 */ }
      this.transport = null;
    }
  }

  /** 是否还有可用的发送通道 */
  _isOpen() {
    if (this.transport) return !this.transport.closed;
    return !!this.socket && this.socket.readyState === WebSocket.OPEN;
  }

  /** 统一发送：原生桥（binary → 字节数组 JSON）或浏览器 WebSocket */
  _sendRaw(bin) {
    if (this.transport) {
      this.transport.send(bin).catch((e) => {
        console.error('[SaltField] 原生桥发送失败:', e && e.message);
      });
      return;
    }
    if (this.socket) this.socket.send(bin);
  }

  /**
   * 走原生桥建立连接（APK 的 WsBridge / EXE 的 ws_connect）：
   * 握手由 OkHttp / tokio-tungstenite 发起，自带微信 UA + Origin + Referer。
   * 这是「客户端数据异常，请使用官方最新客户端」的根治点——WebView 的 WS 无法改 Origin。
   */
  async _openNative(url, tag) {
    this._teardownExisting();
    this.manualClose = false;
    this.connected = false;
    this.seq = 0;
    this.ack = 0;
    console.log('[盐场] 尝试连接(' + tag + '):', url.split('?')[0], '| 原生桥握手（带微信 Origin/Referer/UA）');

    // 盐场是独立域名（xxz-xyzw-new），Origin/Referer 必须与之同源；
    // 否则服务端按「非官方客户端」判定并给该角色推「客户端数据异常」。
    let origin = '';
    let referer = '';
    try {
      const parsed = new URL(url);
      origin = `https://${parsed.host}`;
      referer = `https://${parsed.host}/`;
    } catch (e) {
      // URL 解析失败时不指定，由原生侧回落默认身份头
    }

    const transport = await openNativeWs({
      url,
      origin,
      referer,
      onMessage: (data) => this._handleMessage({ data }),
      onClose: (info) => {
        console.log('[SaltField] 原生桥连接关闭:', info && info.code, info && info.reason);
        this.connected = false;
        this.transport = null;
        this._clearTimers();
        if (this.onDisconnect) this.onDisconnect({ code: info && info.code, reason: info && info.reason });
      },
      onError: (err) => {
        console.error('[SaltField] 原生桥错误(' + tag + '):', err && err.message);
        if (this.onError) this.onError(err);
      },
      onLog: (m) => console.log('[SaltField]', m),
    });

    this.transport = transport;
    // connect 返回只代表"已发起连接"，必须等 ws-state:open 才算真的能用；
    // 握手失败时立刻摘掉句柄，避免它的 close 事件干扰后续候选/重连判断
    try {
      await transport.waitOpen(10000);
    } catch (e) {
      this.transport = null;
      try { transport.close(); } catch (closeErr) { /* 忽略 */ }
      throw e;
    }

    this.connected = true;
    this._setupHeartbeat();
    this._processQueueLoop();
    console.log('[SaltField] 连接成功(' + tag + ')');
    if (this.onConnect) this.onConnect();
    return this;
  }

  _handleMessage(event) {
    try {
      let packet;
      if (typeof event.data === 'string') {
        packet = JSON.parse(event.data);
      } else if (event.data instanceof ArrayBuffer) {
        packet = this._parseBinary(event.data);
      } else if (typeof Blob !== 'undefined' && event.data instanceof Blob) {
        // Blob 兜底（设置 binaryType='arraybuffer' 后一般不会走到，防御旧/异常环境）
        event.data.arrayBuffer().then((buffer) => {
          try {
            this._processPacket(this._parseBinary(buffer));
          } catch (e2) {
            console.error('[SaltField] 消息处理失败:', e2.message);
          }
        }).catch((err) => {
          console.error('[SaltField] Blob 读取失败:', err?.message);
        });
        return;
      } else {
        console.warn('[SaltField] 未知消息类型:', typeof event.data);
        return;
      }
      this._processPacket(packet);
    } catch (e) {
      console.error('[SaltField] 消息处理失败:', e.message);
    }
  }

  /** 二进制消息解密解析（盐场=军团战协议，需按 ProtoMsgLegion 解析） */
  _parseBinary(buffer) {
    if (!this.utils) return new TextDecoder().decode(buffer);
    if (this.utils.parseLegion) return this.utils.parseLegion(buffer, 'auto');
    if (this.utils.parse) return this.utils.parse(buffer, 'auto', true);
    return new TextDecoder().decode(buffer);
  }

  /** 统一处理解析后的消息包 */
  _processPacket(packet) {
    if (!packet) return; // 防御：解析不出内容时直接忽略

    const actualPacket = packet._raw || packet;
    const incomingSeq = typeof actualPacket?.seq === 'number' ? actualPacket.seq : undefined;
    if (typeof incomingSeq === 'number' && incomingSeq >= 0) this.ack = incomingSeq;

    // BON 解码
    if (actualPacket.body && this._shouldDecodeBody(actualPacket.body)) {
      try {
        if (this.utils?.bon?.decode) {
          const bodyBytes = this._convertToUint8Array(actualPacket.body);
          if (bodyBytes) {
            const decodedBody = this.utils.bon.decode(bodyBytes);
            packet.decodedBody = decodedBody;
            if (packet._raw) packet._raw.decodedBody = decodedBody;
          }
        }
      } catch (e) {}
    }

    // 消息监听
    if (this.messageListener) this.messageListener(packet);

    // ✅ 功能 3,5: Promise 响应匹配优先使用 resp 字段
    if (packet.resp !== undefined && this.promises[packet.resp]) {
      const promiseData = this.promises[packet.resp];
      delete this.promises[packet.resp];
      const responseBody = packet.rawData !== undefined ? packet.rawData
        : packet.decodedBody !== undefined ? packet.decodedBody
        : packet.body;
      if (packet.code === 0 || packet.code === undefined) {
        promiseData.resolve(responseBody || packet);
      } else {
        // 带上 code / 原始响应：调用方据此识别业务状态码
        // （如 3000560 ErrorDeploy = 已布阵进场），并在"状态提示"类错误里继续复用响应数据
        const err = new Error(`服务器错误：${packet.code}`);
        err.code = packet.code;
        err.cmd = packet.cmd;
        err.response = responseBody || packet;
        promiseData.reject(err);
      }
    } else {
      // 兼容旧的 cmd 名称映射
      this._handleLegacyResponse(packet);
    }
  }

  _handleLegacyResponse(packet) {
    const cmd = packet?.cmd;
    if (!cmd) return;
    const respCmdKey = typeof cmd === 'string' ? cmd.toLowerCase() : cmd;

    // ✅ 功能 5: 命令响应映射表
    const responseToCommandMap = {
      'war_enterbattlefieldresp': 'war_enterbattlefield',
      'war_getbattlefieldinforesp': 'war_getbattlefieldinfo',
      'war_teamsetbattleteamresp': 'war_teamsetbattleteam',
      'war_setbattleteamresp': 'war_setbattleteam',
      'war_startmarchresp': 'war_startmarch',
      'war_speedupresp': 'war_speedup',
      'war_startattackbuildingresp': 'war_startattackbuilding',
      'war_startbattleresp': 'war_startbattle',
    };

    const originalCmds = responseToCommandMap[respCmdKey];
    if (!originalCmds) return;

    for (const [requestId, promiseData] of Object.entries(this.promises)) {
      if (promiseData.originalCmd === originalCmds) {
        delete this.promises[requestId];
        const responseBody = packet.rawData !== undefined ? packet.rawData
          : packet.decodedBody !== undefined ? packet.decodedBody
          : packet.body;
        if (packet.code === 0 || packet.code === undefined) {
          promiseData.resolve(responseBody || packet);
        } else {
          const err = new Error(`服务器错误：${packet.code}`);
          err.code = packet.code;
          err.cmd = packet.cmd;
          err.response = responseBody || packet;
          promiseData.reject(err);
        }
        break;
      }
    }
  }

  _shouldDecodeBody(body) {
    if (!body) return false;
    if (body instanceof Uint8Array || Array.isArray(body)) return true;
    if (typeof body === 'object' && body.constructor === Object) {
      const keys = Object.keys(body);
      return keys.length > 0 && keys.every(key => !isNaN(parseInt(key)));
    }
    return false;
  }

  _convertToUint8Array(body) {
    if (!body) return null;
    if (body instanceof Uint8Array) return body;
    if (Array.isArray(body)) return new Uint8Array(body);
    if (typeof body === 'object' && body.constructor === Object) {
      const keys = Object.keys(body).map(k => parseInt(k)).sort((a, b) => a - b);
      if (keys.length > 0) {
        const maxIndex = Math.max(...keys);
        const arr = new Array(maxIndex + 1).fill(0);
        for (const [key, value] of Object.entries(body)) {
          const index = parseInt(key);
          if (!isNaN(index) && typeof value === 'number') arr[index] = value;
        }
        return new Uint8Array(arr);
      }
    }
    return null;
  }

  async sendWithPromise(cmd, params = {}, timeoutMs = 8000) {
    // ✅ 功能 3: 超时保护
    return new Promise((resolve, reject) => {
      if (!this.connected || !this._isOpen()) {
        return reject(new Error('盐场 WS 连接已关闭'));
      }
      
      const requestSeq = ++this.seq;
      this.promises[requestSeq] = { resolve, reject, originalCmd: cmd };

      const timer = setTimeout(() => {
        delete this.promises[requestSeq];
        reject(new Error(`请求超时：${cmd} (${timeoutMs}ms)`));
      }, timeoutMs);

      this.send(cmd, params, { seq: requestSeq, onSent: () => {
        // 发送成功后不清除定时器，等待响应或超时
      }});
    });
  }

  send(cmd, params = {}, options = {}) {
    const assignedSeq = options.seq !== undefined ? options.seq : (++this.seq);
    const task = {
      cmd,
      params,
      seq: assignedSeq,
      hint: this.battlefieldId,
      sleep: options.sleep || 0,
      onSent: options.onSent
    };
    this.sendQueue.push(task);
  }

  // ✅ 功能 6: 50ms 定时批量发送
  _processQueueLoop() {
    if (this.sendQueueTimer) clearInterval(this.sendQueueTimer);
    this.sendQueueTimer = setInterval(() => {
      if (!this.sendQueue.length || !this.connected || !this._isOpen()) return;
      
      const task = this.sendQueue.shift();
      if (!task) return;

      try {
        // ★ 盐场协议与主服不同：每条命令 body 需先 BON 编码为字节数组，
        //   再整体 utils.encode(raw) 加密封包（对齐 server/lib/legionWar 与
        //   xyzwLegionWarWebSocket 的实现，否则服务端解析不出命令体，
        //   war_enterbattlefield 等会无响应/超时）。
        //   注意：心跳 war_ping 除外，走 _sendHeartbeat()，body 为普通对象。
        const bodyParams = { ...task.params, battlefieldId: this.battlefieldId };
        const bodyEncoded = this.utils?.bon?.encode
          ? this.utils.bon.encode(bodyParams)
          : bodyParams;
        const raw = {
          cmd: task.cmd,
          ack: this.ack,
          seq: task.seq,
          hint: task.hint,
          time: Date.now(),
          body: bodyEncoded
        };

        // ✅ 功能 4: BON 编码发送
        let bin;
        if (this.utils?.encode && this.enc) {
          bin = this.utils.encode(raw, this.enc);
        } else {
          bin = JSON.stringify(raw);
        }

        this._sendRaw(bin);
      } catch (error) {
        console.error(`[SaltField] 发送失败：${task.cmd}`, error.message);
      }
    }, 50);
  }

  // ✅ 功能 2: 心跳机制（盐场协议：cmd=war_ping, seq=0, body={ battlefieldId }）
  _sendHeartbeat() {
    if (!this.connected || !this._isOpen()) return;
    const raw = {
      cmd: 'war_ping',
      ack: this.ack,
      seq: 0,
      hint: this.battlefieldId,
      time: Date.now(),
      body: { battlefieldId: this.battlefieldId }
    };
    try {
      const bin = this.utils?.encode && this.enc
        ? this.utils.encode(raw, this.enc)
        : JSON.stringify(raw);
      this._sendRaw(bin);
    } catch (e) {
      console.error('[SaltField] 心跳发送失败:', e.message);
    }
  }

  _setupHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    // 延迟 3 秒后首发
    this.heartbeatDelayTimer = setTimeout(() => this._sendHeartbeat(), 3000);
    // 每 5 秒一次
    this.heartbeatTimer = setInterval(() => this._sendHeartbeat(), this.heartbeatInterval);
  }

  _clearTimers() {
    if (this.heartbeatDelayTimer) { clearTimeout(this.heartbeatDelayTimer); this.heartbeatDelayTimer = null; }
    if (this.heartbeatTimer) { clearInterval(this.heartbeatTimer); this.heartbeatTimer = null; }
    if (this.sendQueueTimer) { clearInterval(this.sendQueueTimer); this.sendQueueTimer = null; }
  }

  disconnect() {
    this.manualClose = true;
    this._teardownExisting();
    this.connected = false;
    this._clearTimers();
  }

  /**
   * ✅ 断线重连：复用同一 token/sid/battlefieldId 重建专用战场 WS。
   *    账号仍留在战场内（掉的是控制连接，不是游戏内出战场），重连后拉全量即可继续刨地，
   *    无需重新进场/布阵。manualClose 时返回 false（不重连）。
   * @returns {Promise<boolean>} 重连并建连成功返回 true
   */
  async reconnect() {
    if (this.manualClose) return false;
    if (this.reconnecting) return false;
    this.reconnecting = true;
    try {
      await this.init();
      return this.connected;
    } catch (e) {
      return false;
    } finally {
      this.reconnecting = false;
    }
  }
}

/**
 * 从响应/推送里取字段，兼容多层结构。
 * 盐场响应经 BON 解码后，业务数据可能位于 packet 顶层（rawData/decodedBody），
 * 或继续嵌套在 rawData/decodedBody/body/data 内，统一用本函数提取。
 */
function pickField(obj, name) {
  if (!obj || typeof obj !== 'object') return undefined;
  if (obj[name] !== undefined) return obj[name];
  for (const k of ['rawData', '_rawData', 'decodedBody', 'body', 'data']) {
    const child = obj[k];
    if (child && typeof child === 'object' && child[name] !== undefined) return child[name];
  }
  return undefined;
}

/**
 * 归一化服务端下发集合：可能是普通对象、数组或 Map。
 * （官方客户端 _getBattlefieldBuildingData 同样兼容 Map 与对象两种形态，
 *   若直接用 Object.assign 合并 Map，会一个键都拿不到 → 地图永远为空）
 */
function toEntryList(data) {
  if (!data) return [];
  if (data instanceof Map) return [...data.entries()];
  if (Array.isArray(data)) {
    return data.map((v, i) => {
      if (!v || typeof v !== 'object') return [String(i), v];
      if (typeof v.id === 'string' && v.id.includes('_')) return [v.id, v];
      if (Number.isFinite(Number(v.x)) && Number.isFinite(Number(v.y))) return [`${v.x}_${v.y}`, v];
      return [String(v.id ?? i), v];
    });
  }
  if (typeof data === 'object') return Object.entries(data);
  return [];
}

/**
 * 战场快照合并
 */
function mergeBattlefield(snapshot, bf) {
  if (!bf || typeof bf !== 'object') return;
  for (const [k, v] of toEntryList(bf.buildingData)) {
    if (v === null) { delete snapshot.buildingData[k]; }
    else if (v && typeof v === 'object') { snapshot.buildingData[k] = v; }
  }
  for (const [k, v] of toEntryList(bf.roles)) {
    const key = (v && (v.roleCodeId ?? v.codeId) != null) ? String(v.roleCodeId ?? v.codeId) : String(k);
    if (v === null) { delete snapshot.roles[key]; }
    else if (v && typeof v === 'object') { snapshot.roles[key] = { ...(snapshot.roles[key] || {}), ...v }; }
  }
  for (const [k, v] of toEntryList(bf.marches)) {
    if (v === null) { delete snapshot.marches[k]; }
    else if (v && typeof v === 'object') { snapshot.marches[k] = v; }
  }
}

/**
 * ★ 通知型推送（war_endmarchnotify / war_statechangenotify / war_*notify）的数据结构与
 *   命令响应（war_*resp.battlefield）**不同**（对齐官方 _onEndMarchResp / _onStateChange）：
 *     载荷 = { bf: { roles, legions, carMap }, tileDataMap: { tileData: Map<"x_y", {memberMap, marches}> },
 *              marchRoleId, lastPosition }
 *   旧实现只认 `battlefield`，于是这些推送里的角色状态/位置/行军表全部被丢弃 →
 *   角色在快照里永远停在 state=march，表现为"行军到不了目标、无法刨地"。
 */
function mergeRolesUpdate(snapshot, bfUpdate) {
  if (!bfUpdate || typeof bfUpdate !== 'object') return;
  const roles = bfUpdate.roles ?? bfUpdate;
  for (const [k, v] of toEntryList(roles)) {
    if (!v || typeof v !== 'object') continue;
    if (Array.isArray(v)) continue;
    const key = String(v.roleCodeId ?? v.codeId ?? v.id ?? k);
    snapshot.roles[key] = { ...(snapshot.roles[key] || {}), ...v };
  }
}

/** 合并 tileDataMap（通知推送用）：里面的 marches 是该格正在进行的行军 */
function mergeTileDataMap(snapshot, tileDataMap) {
  if (!tileDataMap || typeof tileDataMap !== 'object') return;
  const tiles = tileDataMap.tileData ?? tileDataMap;
  for (const [key, tile] of toEntryList(tiles)) {
    if (!tile || typeof tile !== 'object') continue;
    for (const [mid, mv] of toEntryList(tile.marches)) {
      if (!mv || typeof mv !== 'object') continue;
      snapshot.marches[String(mv.id ?? mid)] = mv;
    }
    // 建筑状态变化（归属/血量）：war_endattackbuildingnotify（占领结束）只带 tileDataMap，
    //   官方客户端也是靠 updateTileData 在这里刷新建筑归属的 → 必须合并，
    //   否则"刚被我方占领"识别不出来，脚本会对着自己已经占下的建筑反复发攻击。
    const b = tile.building ?? tile.buildingData;
    if (b && typeof b === 'object') {
      snapshot.buildingData[key] = { ...(snapshot.buildingData[key] || {}), ...b };
    } else if (tile.belongsLegionId !== undefined || tile.belongsLegion !== undefined
      || tile.hP !== undefined || tile.type !== undefined) {
      snapshot.buildingData[key] = { ...(snapshot.buildingData[key] || {}), ...tile };
    }
  }
}

/**
 * ★ 行军结束：marchRoleId 是行军角色，lastPosition 是最终落点字符串 "x_y"。
 *   官方同源处理：记录落点 → 合并 bf/tileDataMap → 角色 state 变回 idle。
 *   这里把落点写进快照并清掉该角色的行军记录，让上层循环立刻看到"已到达"。
 */
function applyMarchEnd(snapshot, roleCodeId, lastPosition) {
  const key = String(roleCodeId);
  const cur = snapshot.roles[key] || {};
  let pos = cur.position;
  if (typeof lastPosition === 'string' && lastPosition.includes('_')) {
    const [x, y] = lastPosition.split('_').map(Number);
    if (Number.isFinite(x) && Number.isFinite(y)) pos = { x, y };
  }
  const st = cur.state ?? cur.svrState;
  const next = { ...cur, position: pos };
  // 只在"仍在行军"或状态缺失时补 idle，避免覆盖 bf 里更权威的 die/combat
  if (!st || st === 'march') { next.state = 'idle'; next.svrState = 'idle'; }
  snapshot.roles[key] = next;
  for (const [mid, mv] of Object.entries(snapshot.marches)) {
    if (mv && String(mv.codeId) === key) delete snapshot.marches[mid];
  }
}

/**
 * 六边形坐标邻居计算
 */
function hexNeighbors(x, y) {
  const evenDirs = [{q:-1,r:0},{q:-1,r:-1},{q:0,r:1},{q:0,r:-1},{q:1,r:0},{q:1,r:-1}];
  const oddDirs  = [{q:-1,r:0},{q:-1,r:1},{q:0,r:1},{q:0,r:-1},{q:1,r:0},{q:1,r:1}];
  const dirs = (x % 2 === 0) ? evenDirs : oddDirs;
  return dirs.map(d => ({ x: x + d.q, y: y + d.r }));
}

/**
 * ===== 盐场寻路：静态地图 + 实时数据 =====
 *
 * 官方盐场地图是固定的 324 个合法格子（roadPointList，id 形如 "20_16"，x 1-39 / y 3-31）。
 *
 * ⚠ 历史坑（已修正）：
 *   1) 格子"是否存在"只看实时 buildingData 会误判 —— 开局它可能整张为空，
 *      于是 6 个相邻格全判为不存在，循环永远卡住。现在以静态地图为准、实时数据作补充。
 *   2) 更关键的是**把道路格当成行军目标**（例如角色站在大本营 39_16，唯一邻居是道路 38_16），
 *      服务端 war_startmarch 只接受建筑格，向道路格派兵一律回 200020(ParamError)，
 *      行军实际没有开始/无法结束，于是表现为"行军超时 → 重试 → 200020 → 原地等待"。
 *      现在只从建筑格（type 1..6）里选目标，并且**不要求相邻**：
 *      官方 startMarch 的目标是任意可达建筑，路径由服务端 A* 穿过道路自动计算。
 */

// 官方 BuildingType: 0=None 1=青铜矿 2=白银矿 3=黄金矿 4=大本营 5=堡垒 6=盐田(核心)
const TILE_TYPE_ROAD = 9; // 静态地图里的纯道路点：可通行，但服务端 buildingData 里没有它
const BUILDING_TYPE_SALT_PAN = 6;
/**
 * ★ 关键结论（反编译 game_bundle_decrypted.js 验证）
 *   静态地图 324 格里只有 99 格是建筑（type 1..6），其余 225 格是纯道路(type 9)；
 *   服务端 buildingData 也只下发这 99 个建筑（日志里"实时格 99"即此）。
 *   官方 AI 选目标 LWAiMarchState._CTFMarchTarget：
 *     遍历 battlefield.buildings（= buildingData）→ 只挑建筑，且
 *     !isHome && legionId !== 我方 && canMoveHero()
 *   Building.canMoveHero() 要求：目标没有玩家/战斗(inBuilding)、没有行军(inMarchList)、
 *   自己 state===idle、非保护期的家、非已结束建筑、未被锁、navPath 可达。
 *   → 向道路格（如 38_16）派兵是非法参数，服务端回 200020(ParamError)；
 *   → 行军目标必须是"建筑点"，但**不要求相邻**（navPath 会穿过道路自动寻路，
 *     官方 startMarch 的目标是任意可达建筑）。
 */
const BUILDING_TYPES = new Set([1, 2, 3, 4, 5, 6]);
const HOME_TYPES = new Set([4, 5]); // 大本营 / 堡垒：官方 AI 不作为行军目标
const SALT_MAP_KEYS = new Set(roadPointList.map((p) => p.id));
const SALT_MAP_TYPE = new Map(roadPointList.map((p) => [p.id, Number(p.type)]));

function tileKey(x, y) {
  return `${x}_${y}`;
}

/** 取角色所属军团 id（字段名在不同协议里不统一） */
function roleLegionId(role) {
  for (const k of ['legionId', 'legionID', 'belongLegionId', 'belongsLegionId', 'guildId']) {
    const v = Number(role?.[k]);
    if (Number.isFinite(v) && v > 0) return v;
  }
  return null;
}

/**
 * ★ 归一化角色坐标：兼容 {x,y} / [x,y] / "x_y" / {x:"1",y:"2"} 多种下发形态。
 *   原实现一律按 myRole.position.x 取，服务端只要换成字符串/数组形态就会全部判空，
 *   表现为"认不出自己在哪、也认不出自己已经站在建筑上"。
 */
function rolePos(role) {
  const p = role?.position ?? role?.pos ?? role?.tile ?? role?.currentPosition;
  if (p == null) return null;
  let x; let y;
  if (Array.isArray(p)) {
    [x, y] = p;
  } else if (typeof p === 'string') {
    const parts = p.split(/[_,:]/);
    if (parts.length >= 2) { [x, y] = parts; }
  } else if (typeof p === 'object') {
    x = p.x ?? p.X ?? p.posX;
    y = p.y ?? p.Y ?? p.posY;
  }
  x = Number(x);
  y = Number(y);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

/**
 * 找出"和我站在同一格上的敌方角色"
 * 官方 LWAiAttackState：所在的建筑上若有**其它军团**的角色 → sendStartBattle(targetCodeId) 先打人。
 * 只在能确认对方军团且与我方不同时才返回，避免误打同盟/自己人。
 */
function findFoeOnTile(key, snapshot, myCodeId, myLegionId) {
  for (const [codeId, role] of Object.entries(snapshot.roles || {})) {
    if (String(codeId) === String(myCodeId)) continue;
    if (isDead(role)) continue;
    if (isFighting(role)) continue;   // 已在战斗中的敌人无法再被发起战斗（服务端回 3000070 战斗状态不满足）
    const pos = rolePos(role);
    if (!pos || tileKey(pos.x, pos.y) !== key) continue;
    const lg = roleLegionId(role);
    if (lg == null) continue;                                // 军团未知：不主动开战
    if (myLegionId != null && lg === myLegionId) continue;    // 自己人
    return { codeId, role, legionId: lg };
  }
  return null;
}

/** 网络层/业务错误码 → 人话提示（官方 LWNetworkError / GlobalErrorCode） */
function errCodeHint(err) {
  const code = Number(err?.code);
  const table = {
    200020: '参数错误(200020)：目标格/参数服务端不接受',
    3000070: '战斗状态不满足(3000070)',
    3000420: '状态提示(3000420)',
    3000510: '队伍状态不满足(3000510)',
    3000560: '布阵状态未就绪(3000560)：需重新布阵',
  };
  return table[code] ? ` ${table[code]}` : '';
}

/** 汇总一个格子的"是否存在 / 是否有建筑 / 归属"（静态地图 ∪ 实时 buildingData） */
function resolveTile(key, snapshot) {
  const real = snapshot.buildingData[key] || null;
  const type = Number(real?.type ?? SALT_MAP_TYPE.get(key) ?? TILE_TYPE_ROAD);
  // 归属字段名在不同下发形态里不统一（belongsLegionId / belongLegionId / legionId），且可能是字符串
  const ownerRaw = real?.belongsLegionId ?? real?.belongLegionId ?? real?.legionId;
  const ownerNum = Number(ownerRaw);
  return {
    key,
    exists: SALT_MAP_KEYS.has(key) || !!real,
    type,
    hasBuilding: Number.isFinite(type) && BUILDING_TYPES.has(type),
    isHome: HOME_TYPES.has(type),
    belongsLegionId: Number.isFinite(ownerNum) ? ownerNum : -1,
    real,
  };
}

/** 我方据点：不可攻击，也不该走上去 */
function isOwnBuilding(tile, myLegionId) {
  return myLegionId != null && tile.hasBuilding && tile.belongsLegionId === myLegionId;
}

/** 该格是否已被我方其它角色占位（走过去只会白跑） */
function isOccupiedByOwnRole(key, snapshot, myLegionId, myCodeId) {
  if (myLegionId == null) return false;
  for (const [codeId, role] of Object.entries(snapshot.roles)) {
    if (codeId === myCodeId || !role?.position) continue;
    if (tileKey(role.position.x, role.position.y) !== key) continue;
    if (roleLegionId(role) === myLegionId) return true;
  }
  return false;
}

/**
 * 该格是否可作为行军目标（对齐官方 Building.canMoveHero 的可选子集）
 * ★ 道路/空地（静态地图 type=9）不是建筑，服务端不接受 → 200020
 */
function isMarchTargetTile(tile, snapshot, opts) {
  if (!tile.exists) return false;
  if (!tile.hasBuilding) return false;   // 必须是真实建筑
  if (tile.isHome) return false;         // 大本营/堡垒：官方 AI 不作为目标
  if (isOwnBuilding(tile, opts.myLegionId)) return false;
  if (isOccupiedByOwnRole(tile.key, snapshot, opts.myLegionId, opts.myCodeId)) return false;
  if (opts.myKey && tile.key === opts.myKey) return false; // 目的地就是脚下这格 → 无需行军（应就地刨地）
  if (opts.blocked?.has(tile.key)) return false;
  return true;
}

/**
 * 该格当前是否被"别人"占着（角色站位 / 别人正行军过去）。
 * 官方 canMoveHero 要求目标 inBuilding(有攻守/战斗) 与 inMarchList 都为空；
 * 这里把"有人站/有人正赶来"视为 busy，排序时降权但仍可作为战斗目标。
 */
function isTileBusy(key, snapshot, opts) {
  if (opts.allowBusyKey === key) return false; // 锁敌目标：明知有人也要去
  for (const [codeId, role] of Object.entries(snapshot.roles || {})) {
    if (codeId === opts.myCodeId || !role?.position) continue;
    if (tileKey(role.position.x, role.position.y) === key) return true;
  }
  for (const march of Object.values(snapshot.marches || {})) {
    if (!march || !march.to) continue;
    if (String(march.codeId) === String(opts.myCodeId)) continue; // 自己那条不算
    if (tileKey(march.to.x, march.to.y) === key) return true;
  }
  return false;
}

/**
 * 该格是否可"途经" —— 与 HexGraph.findShortestPath 完全一致：
 *   只有道路格(type=9) 或 我方据点 可以穿过；敌方/中立建筑会阻断通路。
 *   官方 canMoveHero 里的 navPath().length > 0 就是按这条规则算出来的。
 */
function isPassableTile(tile, myLegionId) {
  if (tile.type === TILE_TYPE_ROAD) return true;
  return isOwnBuilding(tile, myLegionId);
}

/**
 * 从当前位置出发，收集"合法行军目标 + 步数"。
 *
 * 旧版"无可占相邻格"卡死的根因：
 *   1. 只能向**建筑格**派兵（向道路格派兵 → 服务端 200020 ParamError）；
 *   2. 目标**不要求相邻**，服务端 startMarch 会自己 A* 穿过道路寻路，
 *      所以正确做法是沿"可途经区（道路 ∪ 我方据点）"扩展，
 *      把与它相邻的建筑格作为候选目标（= 官方 navPath 可达）。
 *   3. 步数用于排序，与 navPath 长度同量纲。
 */
function collectMarchTargets(startKey, snapshot, opts) {
  const visited = new Set([startKey]); // 已遍历过的"可途经格"
  const candidates = new Map();        // 目标格 key -> { tile, dist }
  let frontier = [startKey];

  for (let depth = 0; depth < 40 && frontier.length > 0; depth++) {
    const next = [];
    for (const cur of frontier) {
      const [cx, cy] = String(cur).split('_').map(Number);
      if (!Number.isFinite(cx) || !Number.isFinite(cy)) continue;
      for (const n of hexNeighbors(cx, cy)) {
        const key = tileKey(n.x, n.y);
        const tile = resolveTile(key, snapshot);
        if (!tile.exists) continue;

        // 建筑格：可以作为目标，但不能穿过（除非它是我方据点）
        if (tile.hasBuilding) {
          if (!candidates.has(key)) candidates.set(key, { tile, dist: depth + 1 });
          if (!isPassableTile(tile, opts.myLegionId)) continue;
        }
        if (visited.has(key)) continue;
        visited.add(key);
        next.push(key);
      }
    }
    frontier = next;
  }
  return candidates;
}

/** 目标优先级权重（越小越优先） */
function tileRank(tile, targetPriority) {
  if (targetPriority === 'saltPanFirst') {
    if (tile.type === BUILDING_TYPE_SALT_PAN) return 0; // 盐田(核心)
    if (tile.type === 3) return 1; // 黄金矿
    if (tile.type === 2) return 2; // 白银矿
    if (tile.type === 1) return 3; // 青铜矿
    return 4;
  }
  if (targetPriority === 'enemyFirst') {
    return tile.busy ? 0 : 1; // 有敌人站着的建筑优先
  }
  return 0; // nearest：只看距离
}

/**
 * 选本轮刨地目标：从"可达的建筑格"里挑（type 1..6，排除大本营/我方/我方占位/拉黑），
 * 按 优先级 → 距离 排序，第一个即最优。
 */
function planDigTargets(snapshot, pos, opts) {
  const startKey = tileKey(pos.x, pos.y);
  const reachable = collectMarchTargets(startKey, snapshot, opts);

  const cands = [];
  for (const { tile, dist } of reachable.values()) {
    if (!isMarchTargetTile(tile, snapshot, opts)) continue;
    const [x, y] = tile.key.split('_').map(Number);
    cands.push({ ...tile, x, y, dist, busy: isTileBusy(tile.key, snapshot, opts) });
  }

  const busyPenalty = opts.targetPriority === 'enemyFirst' ? 0 : 0.5;
  cands.sort((a, b) => {
    const ra = tileRank(a, opts.targetPriority) + (a.busy ? busyPenalty : 0);
    const rb = tileRank(b, opts.targetPriority) + (b.busy ? busyPenalty : 0);
    if (ra !== rb) return ra - rb;
    return a.dist - b.dist;
  });
  return cands;
}

/** 从快照的行军表里找"我"那条行军记录（war_startmarchresp 的 battlefield.marches） */
function findMyMarch(snapshot, myCodeId, target) {
  let fallback = null;
  for (const [marchId, march] of Object.entries(snapshot.marches || {})) {
    if (!march || !march.to) continue;
    if (String(march.codeId) !== String(myCodeId)) continue;
    const rec = { ...march, marchId, endTime: Number(march.endTime) || 0 };
    if (target && Number(march.to.x) === Number(target.x) && Number(march.to.y) === Number(target.y)) return rec;
    if (!fallback) fallback = rec;
  }
  return fallback;
}

/**
 * 检查是否在盐场活动时间窗内
 */
export function inSaltFieldWindow() {
  const now = new Date();
  const day = now.getDay(); // 6 = 周六
  const mins = now.getHours() * 60 + now.getMinutes();
  return day === 6 && mins >= 20 * 60 && mins < 21 * 60; // 20:00-21:00
}

/**
 * 把 "21:00" / "21:00:00" / "21点" 解析为「今天该时刻」的时间戳
 * 非法输入回退到 21:00（盐场活动默认结束时间）
 */
function resolveSaltFieldEndTime(raw) {
  const m = String(raw ?? '').trim().match(/^(\d{1,2})\s*[:：点]\s*(\d{1,2})?/);
  let hh = 21;
  let mm = 0;
  if (m) {
    hh = Math.min(23, Math.max(0, Number(m[1])));
    mm = Math.min(59, Math.max(0, Number(m[2] || 0)));
  }
  const d = new Date();
  d.setHours(hh, mm, 0, 0);
  return d.getTime();
}

/** 时间戳 → "HH:MM"（日志展示用） */
function fmtClock(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 毫秒 → "X分Y秒" / "Y秒"（日志展示用） */
function fmtRemain(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s >= 60 ? `${Math.floor(s / 60)}分${String(s % 60).padStart(2, '0')}秒` : `${s}秒`;
}

/**
 * 创建盐场刨地任务
 * @param {object} deps - 依赖注入
 */
export function createTasksSaltField(deps) {
  const {
    tokenStore,
    addLog,
    tokenStatus,
    selectedTokens,
    isRunning,
    shouldStop,
    batchSettings,
    safeDelay,
    getModuleDelay,
    ensureConnection,
    releaseConnectionSlot,
  } = deps;

  // 连接槽位释放：盐场任务此前只申请不释放，多账号 / 轮转模式下会把连接池占满导致后续账号连不上
  const _releaseSlot = typeof releaseConnectionSlot === 'function' ? releaseConnectionSlot : null;

  // 使用集中式延迟管理器
  const _getModuleDelay = (moduleName) => {
    if (getModuleDelay) return getModuleDelay(moduleName);
    return getModuleDelayCompat(moduleName, batchSettings);
  };

  /**
   * ✅ 功能点 1: 带连接检查的命令调用
   */
  const callWithRetry = async (tokenId, command, params, options = {}) => {
    const {
      timeout = batchSettings.defaultCommandTimeout || 5000,
      retries = batchSettings.defaultRetryCount !== undefined ? batchSettings.defaultRetryCount : 2,
      // 3000560(ErrorDeploy)：布阵/进场状态类拒绝，重试无意义（需先识别已布阵进场）
      noRetryErrors = ["400000", "200020", "3000560", "3100080", "3100030"],
    } = options;

    // ✅ 先确保账号已连接（复用统一连接管理，自动处理连接池/重连/并发限制）
    const client = tokenStore.getWebSocketClient(tokenId);
    if (!client || !client.connected) {
      addLog({ time: new Date().toLocaleTimeString(), message: `${tokenStore.gameTokens.find(t => t.id === tokenId)?.name || tokenId} 未连接，正在建立...`, type: "warning" });
      if (typeof ensureConnection === 'function') {
        // 盐场时间窗短(20:00-21:00)，重试1次即可，避免30s+退避耗尽时间窗
        // skipSlot=true：槽位已在 saltFieldDigForToken 入口占过，这里重连不再二次占位
        // （盐场页面传入的 ensureConnection 只接 2 个参数，第三参会被忽略）
        await ensureConnection(tokenId, 1, true);
      } else {
        await tokenStore.createWebSocketConnection(tokenId);
      }
      await safeDelay(2000);
    }

    let lastError;
    for (let i = 0; i <= retries; i++) {
      if (shouldStop.value) throw new Error("用户取消操作");
      try {
        const result = await tokenStore.sendMessageWithPromise(tokenId, command, params, timeout);
        return result;
      } catch (err) {
        lastError = err;
        const errorMessage = err.message || "";
        // 明确不可重试的错误直接抛出，其余按 retries 次数重试
        if (noRetryErrors.some(code => errorMessage.includes(code))) throw err;
        if (i >= retries) throw err;
        await safeDelay(1000); // 简单退避后重试
      }
    }
    throw lastError;
  };

  /**
   * 盐场刨地 - 单账号执行
   */
  const saltFieldDigForToken = async (tokenId, token, opts = {}) => {
    // 支持页面手动开始：独立停止控制(stopRef) + 跳过活动窗口限制(skipWindowCheck)
    const stopFlag = opts.stopRef || shouldStop;
    const skipWindowCheck = opts.skipWindowCheck === true;
    const name = token.name || tokenId.slice(0, 8);
    addLog({ time: new Date().toLocaleTimeString(), message: `=== ⛏️ 盐场刨地：${name} ===`, type: "info" });

    let wsClient = null;
    try {
      // ✅ 每个账号进入任务先占一个连接槽位；后续 callWithRetry 里的重连统一用
      //    skipSlot=true 复用这个槽位。原先只在 callWithRetry 里按需 ensureConnection，
      //    每断线重连一次就多占一个槽，而收尾只按账号归还一次 → 连接池被逐步吃满。
      if (typeof ensureConnection === 'function') {
        await ensureConnection(tokenId, 1);
      }

      // 阶段1: 获取盐场入口
      addLog({ time: new Date().toLocaleTimeString(), message: `${name} 获取盐场入口...`, type: "info" });
      let sid, battlefieldId;
      for (let attempt = 1; attempt <= 4; attempt++) {
        try {
          const resp = await callWithRetry(tokenId, "legion_getbattlefield", {}, {
            retries: 0,
            noRetryErrors: [],
          });
          if (resp && resp.info) {
            sid = resp.info.sid;
            battlefieldId = resp.info.battlefieldId;
            addLog({ time: new Date().toLocaleTimeString(), message: `${name} ✅ 战场ID: ${battlefieldId}, 服务器: ${sid}`, type: "success" });
            break;
          }
        } catch(e) {
          if (attempt >= 4) throw new Error(`获取战场失败(第${attempt}次): ${e.message}`);
          addLog({ time: new Date().toLocaleTimeString(), message: `${name} ⚠ 第${attempt}次尝试失败: ${e.message}`, type: "warning" });
          await safeDelay(2500);
        }
      }

      if (!sid || !battlefieldId) throw new Error('无法获取盐场入口');

      // 阶段 3: 连接盐场 WS（★ 带重试：活动 20:00 刚开时服务端高峰抖动会导致握手偶发
      //   超时/失败，init() 一旦 reject 直接判 failed 会把偶发抖动放大成整批失败；
      //   此处最多重试 2 次（间隔 2s），吸收偶发连接失败）
      addLog({ time: new Date().toLocaleTimeString(), message: `${name} 连接盐场服务器...`, type: "info" });
      let lastInitErr = null;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          wsClient = new SaltFieldWSClient(token.token, sid, battlefieldId);
          await wsClient.init();
          lastInitErr = null;
          break;
        } catch (e) {
          lastInitErr = e;
          try { if (wsClient) wsClient.disconnect(); } catch (e2) { /* 忽略关闭异常 */ }
          if (attempt >= 3) break;
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${name} ⚠ 第${attempt}次连接盐场失败: ${e.message}，2s后重试`,
            type: "warning",
          });
          await safeDelay(2000);
        }
      }
      if (lastInitErr) throw new Error(`连接盐场服务器失败(已重试3次): ${lastInitErr.message}`);
      // ★ 不能直接解构方法调用：ESM 严格模式下 this 丢失会抛
      //   "Cannot read properties of undefined (reading 'connected')"
      const sendWithPromise = (...args) => wsClient.sendWithPromise(...args);

      const snapshot = { roles: {}, buildingData: {}, marches: {} };
      let myCodeId = null;

      // 行军结束/状态变化通知（官方 _onEndMarchResp / _onStateChange 同源）
      let lastEndMarchId = null;
      wsClient.messageListener = (packet) => {
        // 1) 命令响应里的完整 battlefield
        const bf = pickField(packet, 'battlefield');
        if (bf) mergeBattlefield(snapshot, bf);
        // 2) 通知推送：bf(roles) + tileDataMap(marches)，字段名与响应不同，必须单独解析
        const bfUpdate = pickField(packet, 'bf');
        if (bfUpdate) mergeRolesUpdate(snapshot, bfUpdate);
        const tileDataMap = pickField(packet, 'tileDataMap');
        if (tileDataMap) mergeTileDataMap(snapshot, tileDataMap);
        // 3) 行军结束通知：marchRoleId=行军角色，lastPosition=落点；据此把状态改回 idle
        const marchRoleId = pickField(packet, 'marchRoleId');
        if (marchRoleId != null) {
          applyMarchEnd(snapshot, marchRoleId, pickField(packet, 'lastPosition'));
        }
        const marchId = pickField(packet, 'marchId');
        if (marchId != null) lastEndMarchId = String(marchId);
      };

      /**
       * 已布阵进场时（3000560 ErrorDeploy）服务端响应可能不带 roleCodeId：
       * 主动拉全量战场，再从 battlefield.roles 中反查"我"。
       * 匹配优先级：主服 roleId 命中 > 名字(+军团)一致 > 我方军团内唯一已布阵角色。
       */
      const resolveMyCodeId = async (attempts = 20) => {
        const mainRole = tokenStore?.gameData?.roleInfo?.role || {};
        const myName = mainRole.name ? String(mainRole.name) : '';
        const mainRoleId = mainRole.roleId != null ? String(mainRole.roleId) : '';
        const mainLegionId = mainRole.legionID ?? mainRole.legionId ?? null;
        const sameLegion = (r) => mainLegionId == null
          || String(r?.legionID ?? r?.legionId) === String(mainLegionId);

        for (let i = 0; i < attempts && !stopFlag.value; i++) {
          wsClient.send('war_getbattlefieldinfo', {});
          await safeDelay(500);
          const roles = snapshot.roles || {};
          if (mainRoleId && roles[mainRoleId]) return mainRoleId;
          if (myName) {
            const hit = Object.entries(roles).find(([, r]) => r && String(r.name) === myName && sameLegion(r));
            if (hit) return hit[0];
          }
          // 兜底：我方军团内唯一一个"已布阵进场"的角色（watching=尚未布阵进场，排除）
          const deployed = Object.entries(roles).filter(([, r]) => isDeployed(r) && sameLegion(r));
          if (deployed.length === 1) return deployed[0][0];
        }
        return '';
      };

      // 阶段 4: 进场（连接建立后稍等，确保服务端就绪，参照 server 端 SaltFieldRunner 等 5s）
      await safeDelay(5000);

      // ★ 先主动识别"是否已经布阵进场"：角色已出现在战场 roles 且状态非 watching
      //   （watching = 观战/尚未布阵进场）时，重复 war_enterbattlefield 会被服务端回
      //   3000560(ErrorDeploy)。识别到就直接复用当前战场状态，跳过重复进场。
      //   历史表现：`❌ 刨地失败: 服务器错误：3000560`
      addLog({ time: new Date().toLocaleTimeString(), message: `${name} 检测战场状态...`, type: "info" });
      const preCodeId = await resolveMyCodeId(6); // 最多约 3s 探测，避免拖长进入流程
      const preRole = preCodeId ? snapshot.roles[preCodeId] : null;

      if (preCodeId) {
        // 能反查到"我"就说明已经在战场内（watching=已进场未布阵），无需再次进场
        myCodeId = preCodeId;
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${name} ℹ 识别到已在战场（codeId=${myCodeId}，state=${roleState(preRole)}`
            + `${isWatching(preRole) ? '，尚未布阵' : '，已布阵进场'}），跳过重复进场`,
          type: "info",
        });
      } else {
        addLog({ time: new Date().toLocaleTimeString(), message: `${name} 进入战场...`, type: "info" });
        let enterResult = null;
        try {
          enterResult = await sendWithPromise("war_enterbattlefield", { useGzip: true }, 10000);
        } catch (e) {
          // 3000560(ErrorDeploy) 是"已经布阵进场/状态已就绪"的信号而非失败，
          // 必须识别出来继续执行，否则整个刨地任务会被中断
          if (!isDeployError(e)) throw e;
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${name} ℹ 识别到"已布阵进场"（3000560 ErrorDeploy），跳过重复进场，复用当前战场状态`,
            type: "info",
          });
          enterResult = e.response || null;
        }
        // 响应经 BON 解码后 battlefield/roleCodeId 可能位于顶层，或 rawData/decodedBody/body 内
        const enterBf = pickField(enterResult, 'battlefield');
        if (enterBf) mergeBattlefield(snapshot, enterBf);
        myCodeId = String(pickField(enterResult, 'roleCodeId') ?? '');
      }

      if (!myCodeId) {
        // 已布阵进场时响应可能不带 roleCodeId → 拉全量战场反查自己
        myCodeId = await resolveMyCodeId();
      }
      if (!myCodeId) {
        throw new Error('进场失败：未获取到 roleCodeId（3000560 ErrorDeploy 且无法从战场反查自己）');
      }
      const enterSelf = snapshot.roles[myCodeId];
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `${name} ✅ 进场成功, codeId: ${myCodeId}`
          + `（状态 ${isWatching(enterSelf) ? 'watching/待布阵' : roleState(enterSelf) ?? '未知'}）`,
        type: "success",
      });

      // 主动拉取一次战场全量：buildingData 全量地图由 war_getbattlefieldinfo 下发，
      // 刨地目标选择依赖它判断"相邻格真实存在"（服务器推送的只是变化部分）
      wsClient.send('war_getbattlefieldinfo', {});

      // ✅ 布阵：默认跟随账号当前出战阵容；若账号配置了"盐场蟠桃阵容"(1-6)则使用指定预设队
      // 盐场布阵协议参数为 battleTeam（槽位→武将 heroId），需先从主服读取预设队武将明细再布阵（对齐服务端实现）
      addLog({ time: new Date().toLocaleTimeString(), message: `${name} 布阵准备：读取账号阵容...`, type: "info" });
      let targetFormation = 0; // 0 = 跟随当前出战阵容
      try {
        const settingsRaw = localStorage.getItem(`daily-settings:${tokenId}`);
        if (settingsRaw) {
          const settings = JSON.parse(settingsRaw);
          const v = Number(settings.saltFieldPeachFormation);
          if (v >= 1 && v <= 6) targetFormation = v;
        }
      } catch(e) {}

      // 从主服读取账号预设队数据（presetteam_getinfo 返回服务器实时数据：useTeamId=当前出战阵容编号）
      let battleTeam = null;     // 布阵武将 {槽位: heroId}
      let formationDesc = '';   // 布阵来源描述
      let useTeamId = null;
      let presetTeamMap = null;
      try {
        const ptResp = await callWithRetry(tokenId, "presetteam_getinfo", {}, {
          retries: 1,
          noRetryErrors: [],
          timeout: 8000,
        });
        const pinfo = pickField(ptResp, 'presetTeamInfo') || {};
        useTeamId = Number(pinfo.useTeamId) || 1;
        const inner = pinfo.presetTeamInfo;
        presetTeamMap = (inner && typeof inner === 'object' && !Array.isArray(inner))
          ? inner
          : (typeof pinfo === 'object' && !Array.isArray(pinfo) ? pinfo : null);
      } catch (e) {
        addLog({ time: new Date().toLocaleTimeString(), message: `${name} ⚠ 读取主服预设阵容失败：${e.message}`, type: "warning" });
      }

      // 目标队：配置了 1-6 用指定队，否则跟随账号当前出战阵容（useTeamId）
      const selectedTeamId = targetFormation >= 1 ? targetFormation : useTeamId;
      const teamData = presetTeamMap ? (presetTeamMap[String(selectedTeamId)] || null) : null;
      if (teamData && teamData.teamInfo && typeof teamData.teamInfo === 'object') {
        const bt = {};
        for (const [slot, hero] of Object.entries(teamData.teamInfo)) {
          if (hero && hero.heroId != null) bt[slot] = hero.heroId;
        }
        if (Object.keys(bt).length > 0) {
          battleTeam = bt;
          formationDesc = targetFormation >= 1
            ? `盐场配置预设阵容${targetFormation}`
            : `当前出战阵容#${useTeamId}（跟随当前）`;
        }
      }

      if (!battleTeam) {
        // 预设读取失败 / 目标队为空 → 回退吕布单将（服务端 SaltFieldRunner 同款），保证能出城刨地
        battleTeam = { '0': 107 };
        const reason = presetTeamMap
          ? (targetFormation >= 1 ? `预设阵容${targetFormation}无有效武将` : `当前阵容#${useTeamId}无有效武将`)
          : '预设阵容读取失败';
        formationDesc = formationDesc || `${reason}，自动回退吕布单将`;
      }

      // ★ 已布阵进场识别（官方 LWPlayerStateType）：state 非 watching 说明该角色已在战场内完成布阵，
      //   此时再发布阵命令会被服务端回 3000560 ErrorDeploy → 直接跳过，避免把"状态提示"当成失败
      const deployedRole = snapshot.roles[myCodeId];
      const alreadyDeployed = isDeployed(deployedRole);

      // 布阵命令容错封装：3000560(ErrorDeploy) 一律视为"已布阵/当前无需重复布阵"
      const sendDeploy = async (cmd, label) => {
        try {
          const resp = await sendWithPromise(cmd, { battleTeam }, 8000);
          return pickField(resp, 'battlefield');
        } catch (e) {
          if (!isDeployError(e)) throw e;
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${name} ℹ ${label} 返回 3000560(ErrorDeploy)：已布阵进场/当前无需重复布阵，跳过`,
            type: "info",
          });
          return null;
        }
      };

      // 行军被拒 3000560（布阵状态失效）时重新布阵
      const redeployTeam = async () => {
        if (!battleTeam || Object.keys(battleTeam).length === 0) return false;
        await sendDeploy('war_teamsetbattleteam', '重新布阵(设置阵容)');
        await safeDelay(800);
        const bf = await sendDeploy('war_setbattleteam', '重新布阵');
        if (bf) mergeBattlefield(snapshot, bf);
        await safeDelay(1000);
        return true;
      };

      if (alreadyDeployed) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${name} ℹ 已布阵进场（state=${roleState(deployedRole)}），跳过重复布阵`,
          type: "info",
        });
      } else {
        addLog({ time: new Date().toLocaleTimeString(), message: `${name} 🛡 布阵：${formationDesc}（${Object.values(battleTeam).length}人）`, type: "info" });
        await sendDeploy('war_teamsetbattleteam', '设置阵容');
        await safeDelay(800);
        const setBf = await sendDeploy('war_setbattleteam', '布阵');
        if (setBf) mergeBattlefield(snapshot, setBf);
        addLog({ time: new Date().toLocaleTimeString(), message: `${name} ✅ 布阵完成`, type: "success" });
      }

      // 等待角色就绪（含状态检测）
      for (let i = 0; i < 20; i++) {
        await safeDelay(500);
        const myRole = snapshot.roles[myCodeId];
        if (myRole && canAct(myRole)) break;
        if (stopFlag.value) break;
      }

      // ★ 仅布阵模式（「盐场布阵」任务）：进场 + 布阵完成即结束，不进入刨地循环
      //   （行军/开战/刨地建筑由「盐场刨地」负责，布阵任务只做到"已进场并布阵完成"）
      if (opts.lineupOnly === true) {
        const finalRole = snapshot.roles[myCodeId];
        try { wsClient.disconnect(); } catch (e) { /* 忽略断开异常 */ }
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${name} ✅ 盐场布阵完成（进场 + 布阵，state=${roleState(finalRole) ?? '未知'}），结束`,
          type: "success",
        });
        return true;
      }
      
      // ✅ 阶段 5: 刨地循环（锁敌机制 + 目标优先级 + 死亡检测）
      addLog({ time: new Date().toLocaleTimeString(), message: `${name} 🔄 开始刨地循环...`, type: "info" });
      let digCount = 0;
      let noTargetCount = 0; // 连续无可选目标计数，超阈值重新拉取全量地图
      let notIdleCount = 0;  // 连续非 idle 计数（行军中/战斗中），用于降噪日志
      let deployRetryCount = 0; // 3000560(布阵状态未就绪)触发的重新布阵次数，防无限重试
      let lastBusySpeedUpAt = 0; // 忙碌分支上次加速时间（官方 sendSpeedUp 有 2s 频控）
      let lastBusyRefreshAt = 0; // 忙碌分支上次拉全量时间（防通知丢失导致状态永久过期）
      let lastTileActionAt = 0;  // 站桩刨地/开战的发送节流（官方 _readySendMsg 默认 1s 频控）
      let digTileKey = null;     // 当前正在刨的建筑格
      let digTileAttempts = 0;   // 当前建筑已刨地次数
      const digFailCount = new Map(); // 建筑格 -> 连续刨地失败次数
      // ★ 现在是"每次攻击建筑"计一次（官方整场都会对所在建筑持续攻击），不是"每个目标算一次"
      const maxDigs = 2000;
      
      // 读取用户配置的目标优先级和锁敌 ID
      let targetPriority = 'saltPanFirst'; // saltPanFirst / nearest / enemyFirst
      let lockedRoleId = null; // 锁定的敌人 roleCodeId
      try {
        const settingsRaw = localStorage.getItem(`daily-settings:${tokenId}`);
        if (settingsRaw) {
          const settings = JSON.parse(settingsRaw);
          if (['saltPanFirst', 'nearest', 'enemyFirst'].includes(settings.saltFieldTargetPriority)) {
            targetPriority = settings.saltFieldTargetPriority;
          }
          if (settings.saltFieldLockedRoleId) {
            lockedRoleId = settings.saltFieldLockedRoleId;
          }
        }
      } catch(e) {}

      // 我方军团：优先取盐场同步下来的角色数据，取不到再回退主服角色信息
      const myLegionId = roleLegionId(snapshot.roles[myCodeId])
        ?? roleLegionId(tokenStore?.gameData?.roleInfo?.role);
      const planOpts = { myLegionId, myCodeId, targetPriority, blocked: null, allowBusyKey: null, myKey: null };

      // 行军失败的格子临时拉黑，避免在同一格上反复空转
      const blockedUntil = new Map();
      planOpts.blocked = {
        has: (key) => {
          const t = blockedUntil.get(key);
          if (!t) return false;
          if (Date.now() > t) { blockedUntil.delete(key); return false; }
          return true;
        },
      };

      // 地图自检：区分"实时地图没进来"与"坐标对不上"两类问题
      const liveKeys = Object.keys(snapshot.buildingData);
      const firstPos = snapshot.roles[myCodeId]?.position;
      const staticBuildings = [...SALT_MAP_KEYS].filter((k) => resolveTile(k, snapshot).hasBuilding).length;
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `${name} 🗺 地图自检：静态地图 ${SALT_MAP_KEYS.size} 格（其中建筑 ${staticBuildings} 格，道路 ${SALT_MAP_KEYS.size - staticBuildings} 格）`
          + `，实时 buildingData ${liveKeys.length} 格`
          + `，角色位置 ${firstPos ? `(${firstPos.x},${firstPos.y})` : '未知'}，我方军团 ${myLegionId ?? '未知'}`
          + '（行军目标只取建筑格，道路格不作为目标）',
        type: "info",
      });
      
      while (!stopFlag.value && (skipWindowCheck || inSaltFieldWindow()) && digCount < maxDigs) {
        // ★ 专用战场 WS 断线自动重连：批量轮转常跑 1 小时，服务端会踢闲置/网络抖动会断，
        //   原实现无重连导致整批账号"连接异常"失败。账号仍留在战场内（掉的是控制连接），
        //   重连后拉全量战场即可继续刨地，无需重新进场/布阵。
        if (wsClient && !wsClient.connected && !wsClient.reconnecting && !wsClient.manualClose) {
          addLog({ time: new Date().toLocaleTimeString(), message: `${name} ⚠ 战场连接已断开，尝试自动重连...`, type: "warning" });
          let reconnected = false;
          for (let ra = 1; ra <= wsClient.maxReconnect && !stopFlag.value; ra++) {
            await safeDelay(1000);
            try { if (await wsClient.reconnect()) { reconnected = true; break; } } catch (e) {}
            if (ra < wsClient.maxReconnect) {
              addLog({ time: new Date().toLocaleTimeString(), message: `${name} 第${ra}次重连失败，1s 后重试`, type: "warning" });
            }
          }
          if (!reconnected) {
            addLog({ time: new Date().toLocaleTimeString(), message: `${name} ❌ 重连失败，终止刨地`, type: "error" });
            return false;
          }
          // 重连成功后拉一次全量战场刷新快照（角色仍在战场内，myCodeId 不变）
          try { wsClient.send('war_getbattlefieldinfo', {}); } catch (e) {}
          await safeDelay(1000);
          addLog({ time: new Date().toLocaleTimeString(), message: `${name} ✅ 战场连接已恢复，继续刨地`, type: "success" });
        }

        const myRole = snapshot.roles[myCodeId];
              
        // ✅ 检查角色是否死亡（按真实复活倒计时等待，参考自动盐场.js resurrect()）
        if (myRole && isDead(myRole)) {
          const left0 = getReviveLeftSeconds(myRole);
          addLog({ time: new Date().toLocaleTimeString(), message: `${name} ⚠ 检测到角色死亡，等待复活（预计 ${left0 > 0 ? left0 + 's' : '未知'}）...`, type: "warning" });
          // 死亡后角色停在 die 状态直到复活倒计时结束才自动复活（盐场常见 30~60s）。
          // 原实现只等固定的 30s 且等待期间从不刷新战场，倒计时一长就误判"无法复活"终止任务。
          // 改为：主动轮询战场全量 + 按真实倒计时等待，最多等 120s（单次盐场复活上限）。
          let revived = false;
          let lastLoggedLeft = -1;
          for (let i = 0; i < 240 && !stopFlag.value; i++) { // 240 * 500ms = 120s
            if (i % 4 === 0) { // 每 2s 主动拉一次全量战场，刷新死亡/复活状态与倒计时
              try { wsClient.send('war_getbattlefieldinfo', {}); } catch (e) {}
            }
            await safeDelay(500);
            const updatedRole = snapshot.roles[myCodeId];
            if (updatedRole && canAct(updatedRole)) { revived = true; break; }
            const left = updatedRole ? getReviveLeftSeconds(updatedRole) : 0;
            if (left > 0 && left !== lastLoggedLeft && i % 4 === 0) {
              lastLoggedLeft = left;
              addLog({ time: new Date().toLocaleTimeString(), message: `${name} ⏳ 复活倒计时 ${left}s`, type: "info" });
            }
          }
          const revivedRole = snapshot.roles[myCodeId];
          if (!revived || !revivedRole || !canAct(revivedRole)) {
            addLog({ time: new Date().toLocaleTimeString(), message: `${name} ❌ 角色无法复活（倒计时未归零或已超时），终止任务`, type: "error" });
            return false;
          }
          // ★ 复活后服务端会重置布阵状态（参考自动盐场.js tick()：wasDead → deployOnce('复活后', force)）。
          //   若不重新布阵，后续 war_startattackbuilding / war_startmarch 会一直返回 3000560(ErrorDeploy)，
          //   表现为"复活后卡在刨地/行军、目标被反复拉黑"。这里在复活后立刻恢复布阵。
          addLog({ time: new Date().toLocaleTimeString(), message: `${name} ✅ 已复活，重新布阵以恢复刨地`, type: "success" });
          try { await redeployTeam(); } catch (e) { /* 布阵为空等情况忽略 */ }
        }
              
        // ★ 坐标归一化（{x,y} / [x,y] / "x_y"）：识别不了自己位置时也识别不了"已站在建筑上"
        const myPos = rolePos(myRole);
        if (!myRole || !myPos) {
          await safeDelay(1500);
          continue;
        }
        const myTileKey = tileKey(myPos.x, myPos.y);
        planOpts.myKey = myTileKey;
      
        // ★ 自己正在行军/战斗时不能再发行军（官方 canMoveHero 要求 self.state===idle，
        //   否则服务端回 200020 ParamError）——先等它结束，并持续加速。
        if (isMarching(myRole) || isFighting(myRole)) {
          const myMarch = findMyMarch(snapshot, myCodeId);
          // marchId 优先取行军表，其次取角色自带字段（官方 UI 用 battlefield.self.marchId 加速）
          const speedMarchId = myMarch?.marchId ?? myRole.marchId ?? myRole.marchID;
          // 让上一段行军尽快结束（官方 sendSpeedUp 要求 state==='march'，服务端侧 2s 频控）
          if (isMarching(myRole) && speedMarchId != null && Date.now() - lastBusySpeedUpAt >= 2000) {
            lastBusySpeedUpAt = Date.now();
            try { wsClient.send('war_speedup', { battlefieldId, marchId: speedMarchId }); } catch (e) {}
          }
          // ★ 每 3s 主动拉一次全量：war_endmarchnotify 一旦丢失/结构变化，
          //   快照就会永远停在 state=march，表现为"一直行军中、无法刨地"
          if (Date.now() - lastBusyRefreshAt >= 3000) {
            lastBusyRefreshAt = Date.now();
            wsClient.send('war_getbattlefieldinfo', {});
          }
          notIdleCount++;
          if (notIdleCount % 10 === 1) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${name} ⏳ 角色忙碌（state=${myRole?.state ?? myRole?.svrState ?? '未知'}${speedMarchId != null ? `，行军中 marchId=${speedMarchId}` : ''}），等待就绪...`,
              type: "info",
            });
          }
          // 看门狗：长时间非空闲时给出明确提示，方便定位"行军不结算"这类问题
          if (notIdleCount === 61 || notIdleCount === 181) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${name} ⚠ 角色已忙碌 ${notIdleCount} 秒仍未就绪（state=${myRole?.state ?? myRole?.svrState ?? '未知'}）`
                + `${speedMarchId != null ? '' : '，且行军记录已消失'}，已持续加速并刷新战场`,
              type: "warning",
            });
          }
          await safeDelay(1000);
          continue;
        }
        notIdleCount = 0;

        // ★★★ 关键补充：识别"我已经站在建筑上了"（官方 LWPlayerRole.curBuilding = buildings.get("x_y")）
        //   官方 AI LWAiAttackState._onUpdate 站在建筑上时的完整分支：
        //     1) curBuilding.canAttackBuilding → sendStartAttackBuilding(id)    ← 就地刨地
        //     2) 否则同格有外军团角色 → sendStartBattle(targetCodeId)             ← 打人
        //     3) 否则 → _CTFMarchTarget() 换目标（没目标才 sendSuicide）
        //   而 canAttackBuilding（官方）= self.state===idle && 自己在 attackList
        //                              && surplusHp>0 && 该建筑只有我方一个军团 && 无进行中的战斗
        //   原实现只在"行军到位"那一刻发一次 attack，发完立刻又去选新目标 →
        //   人贴在建筑上却永远刨不动地（建筑要被持续攻击才会易主）。
        const standKey = myTileKey;
        const standTile = resolveTile(standKey, snapshot);
        if (standTile.hasBuilding && !standTile.isHome
            && !isOwnBuilding(standTile, myLegionId) && !planOpts.blocked.has(standKey)) {
          const nowTs = Date.now();
          // ① 同格有敌方角色 → 先开战（官方 sendStartBattle({battlefieldId, targetCodeId})）
          const foe = findFoeOnTile(standKey, snapshot, myCodeId, myLegionId);
          // 开战前确认自己处于可行动(idle)状态：否则服务端回 3000070 战斗状态不满足。
          // （marching/fighting/dead 已在前面被拦截，这里挡掉 teaming/watching 等非常规态）
          if (foe && canAct(myRole)) {
            digTileKey = null;
            digTileAttempts = 0;
            if (nowTs - lastTileActionAt >= 2500) {   // 对齐参考 attackCooldownMs，避免高频重发被服务端节流
              lastTileActionAt = nowTs;
              try {
                await sendWithPromise('war_startbattle', {
                  battlefieldId,
                  targetCodeId: Number(foe.codeId) || foe.codeId,
                }, 8000);
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${name} ⚔ [${myPos.x},${myPos.y}] 同格敌人 ${foe.codeId}（军团${foe.legionId}），发起战斗`,
                  type: "info",
                });
              } catch (e) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${name} ⚠ 发起战斗失败 [${myPos.x},${myPos.y}]：${e.message}${errCodeHint(e)}`,
                  type: "warning",
                });
              }
            }
            await safeDelay(800);
            continue;
          }
          // ② 无敌人 → 就地刨地（同一建筑重复发送是正常的：官方每个 tick 都发，服务端 1s 频控）
          const standTypeDesc = { 1: '青铜矿', 2: '白银矿', 3: '黄金矿', 6: '盐田' }[standTile.type]
            || `type=${standTile.type}`;
          if (digTileKey !== standKey) {
            digTileKey = standKey;
            digTileAttempts = 0;
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${name} ⛏ 已在建筑上 [${myPos.x},${myPos.y}] ${standTypeDesc}（归属=${standTile.belongsLegionId}），开始刨地`,
              type: "info",
            });
          }
          if (nowTs - lastTileActionAt >= 1200) {
            lastTileActionAt = nowTs;
            digTileAttempts++;
            // ★ 刨地期间每 3s 拉一次全量：占领成功后 belongsLegionId 会变成本方，
            //   靠它及时跳出"就地刨地"分支去下一个目标（否则会对着自己建筑空发攻击）
            if (nowTs - lastBusyRefreshAt >= 3000) {
              lastBusyRefreshAt = nowTs;
              wsClient.send('war_getbattlefieldinfo', {});
            }
            try {
              await sendWithPromise('war_startattackbuilding', {
                battlefieldId,
                buildingId: standKey,
              }, 8000);
              digFailCount.delete(standKey);
              digCount++;
              // 每 10 次输出一条进度，避免日志刷屏
              if (digTileAttempts === 1 || digTileAttempts % 10 === 0) {
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${name} ⛏ 刨地中 [${myPos.x},${myPos.y}] 第${digTileAttempts}次`
                    + `（归属=${standTile.belongsLegionId}，累计${digCount}/${maxDigs}）`,
                  type: "success",
                });
              }
            } catch (e) {
              // ★ 3000560(ErrorDeploy)：布阵/进场状态被重置（最常见是阵亡复活），
              //   不是建筑本身的问题 —— 重新布阵后重试，不要拉黑目标，否则会"复活后一直卡死"
              if (isDeployError(e) && deployRetryCount < 3) {
                deployRetryCount++;
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${name} ⚠ 刨地被拒(3000560 ErrorDeploy)：识别为"布阵状态被重置"，重新布阵后重试（第${deployRetryCount}次）`,
                  type: "warning",
                });
                try { await redeployTeam(); } catch (e2) { /* 忽略布阵异常 */ }
                digFailCount.delete(standKey);
                digTileKey = null;
                digTileAttempts = 0;
                await safeDelay(1200);
                continue;
              }
              const fails = (digFailCount.get(standKey) || 0) + 1;
              digFailCount.set(standKey, fails);
              addLog({
                time: new Date().toLocaleTimeString(),
                message: `${name} ⚠ 刨地失败 [${myPos.x},${myPos.y}] 第${fails}次：${e.message}${errCodeHint(e)}`,
                type: "warning",
              });
              // 站在建筑上却连续被拒（不在攻击列表/该建筑不可攻击）→ 换目标，别死磕同一格
              if (fails >= 4) {
                digFailCount.delete(standKey);
                blockedUntil.set(standKey, Date.now() + 60000);
                digTileKey = null;
                digTileAttempts = 0;
                addLog({
                  time: new Date().toLocaleTimeString(),
                  message: `${name} ⛔ [${myPos.x},${myPos.y}] 连续刨地失败，判定该建筑暂不可刨，跳过 60s 换目标`,
                  type: "warning",
                });
              }
            }
          }
          await safeDelay(500);
          continue;
        }

        // 离开建筑（例如刚被我方占领 / 走到路上 / 被拉黑）→ 收尾并复位刨地状态
        if (digTileKey) {
          if (digTileKey === standKey && isOwnBuilding(standTile, myLegionId)) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${name} ✅ [${myPos.x},${myPos.y}] 已归我方（刨地 ${digTileAttempts} 次），寻找下一个目标`,
              type: "success",
            });
          }
          digTileKey = null;
          digTileAttempts = 0;
        }

        // ✅ 目标选择（锁敌优先 → 真实建筑点；道路格不是合法行军目标）
        let target = null;
        let planTargetKey = null;
        let planCandCount = 0;
        let planDist = 0;
        let planBusy = false;

        // 1. 锁敌：敌人站在"可打的建筑"上时直接打过去
        if (lockedRoleId) {
          const lockedRole = snapshot.roles[lockedRoleId];
          if (lockedRole && lockedRole.position) {
            const lx = Number(lockedRole.position.x);
            const ly = Number(lockedRole.position.y);
            const lkey = tileKey(lx, ly);
            const ltile = resolveTile(lkey, snapshot);
            if (ltile.hasBuilding && !ltile.isHome && !isOwnBuilding(ltile, myLegionId) && !planOpts.blocked.has(lkey)) {
              target = { x: lx, y: ly };
              planTargetKey = lkey;
              planBusy = true;
              addLog({ time: new Date().toLocaleTimeString(), message: `${name} 🔒 锁敌：[${lx},${ly}]`, type: "info" });
            }
          }
        }

        // 2. 从"真实建筑"里选最优目标（对齐官方 _CTFMarchTarget：
        //    必须是建筑、非我方、非大本营；道路/空地派兵会被服务端以 200020 拒绝）
        if (!target) {
          planOpts.allowBusyKey = null;
          const cands = planDigTargets(snapshot, myPos, planOpts);
          planCandCount = cands.length;
          if (cands.length > 0) {
            const pick = cands[0];
            target = { x: pick.x, y: pick.y };
            planTargetKey = pick.key;
            planDist = pick.dist;
            planBusy = pick.busy;
          }
        }
              
        if (!target) {
          noTargetCount++;
          if (noTargetCount % 3 === 1) {
            // 全量地图可能未就绪，重新拉取一次
            wsClient.send('war_getbattlefieldinfo', {});
          }
          // 诊断信息：为什么没有目标（历史 bug 就是把道路格当成了目标，导致 200020）
          const nbList = hexNeighbors(myPos.x, myPos.y);
          const existCnt = nbList.filter(n => resolveTile(tileKey(n.x, n.y), snapshot).exists).length;
          const roadCnt = nbList.filter(n => {
            const t = resolveTile(tileKey(n.x, n.y), snapshot);
            return t.exists && !t.hasBuilding;
          }).length;
          const reachableAll = [...collectMarchTargets(tileKey(myPos.x, myPos.y), snapshot, planOpts).values()];
          const buildingCnt = reachableAll.filter(({ tile }) => tile.hasBuilding).length;
          const ownCnt = reachableAll.filter(({ tile }) => isOwnBuilding(tile, myLegionId)).length;
          const blackCnt = reachableAll.filter(({ tile }) => planOpts.blocked.has(tile.key)).length;
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${name} ⚠ 无可达建筑目标，原地等待（pos=(${myPos.x},${myPos.y}) 相邻存在 ${existCnt}/6，其中道路 ${roadCnt} 格不可派兵；`
              + `可达建筑 ${buildingCnt}：我方据点 ${ownCnt}、临时拉黑 ${blackCnt}，实时建筑 ${Object.keys(snapshot.buildingData).length}）`,
            type: "warning",
          });
          await safeDelay(1500);
          continue;
        }
      
        digCount++;
        const targetTile = resolveTile(planTargetKey, snapshot);
        const typeDesc = { 1: '青铜矿', 2: '白银矿', 3: '黄金矿', 4: '大本营', 5: '堡垒', 6: '盐田' }[targetTile.type]
          || `type=${targetTile.type}`;
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${name} 🎯 目标：[${target.x},${target.y}] ${typeDesc} 归属=${targetTile.belongsLegionId}`
            + `${planBusy ? '（有敌人，抢攻）' : '（空建筑）'} 距离${planDist} 可选${planCandCount} (${digCount}/${maxDigs})`,
          type: "info",
        });
      
        // ✅ 行军：官方 startMarch({battlefieldId, target})，目标必须是建筑格
        let marchId = null;
        try {
          const marchResp = await sendWithPromise("war_startmarch", { battlefieldId, target }, 8000);
          const bf = pickField(marchResp, 'battlefield');
          if (bf) mergeBattlefield(snapshot, bf);
          const tdm = pickField(marchResp, 'tileDataMap');
          if (tdm) mergeTileDataMap(snapshot, tdm);
          const mine = findMyMarch(snapshot, myCodeId, target);
          if (mine) marchId = mine.marchId;
          // 兜底：响应或角色字段直接带 marchId 时也记下来（用于加速与结束判定）
          if (marchId == null) {
            const mid = pickField(marchResp, 'marchId') ?? snapshot.roles[myCodeId]?.marchId;
            if (mid != null) marchId = String(mid);
          }
        } catch (e) {
          // ★ 3000560(ErrorDeploy)：布阵/进场状态不满足（布阵未生效、状态被重置等），
          //   不是目标格本身的问题 —— 不拉黑目标，改为重新布阵后重试
          if (isDeployError(e) && deployRetryCount < 3) {
            deployRetryCount++;
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${name} ⚠ 行军被拒(3000560 ErrorDeploy)：识别为"布阵状态未就绪"，重新布阵后重试（第${deployRetryCount}次）`,
              type: "warning",
            });
            await redeployTeam();
            await safeDelay(1500);
            continue;
          }
          blockedUntil.set(planTargetKey, Date.now() + 30000);
          addLog({ time: new Date().toLocaleTimeString(), message: `${name} ❌ 行军失败：[${target.x},${target.y}] ${e.message}（该格暂时跳过）`, type: "warning" });
          await safeDelay(1500);
          continue;
        }
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${name} 🏃 行军 -> [${target.x},${target.y}]${marchId != null ? ` (marchId=${marchId})` : ''}`,
          type: "info",
        });
      
        // ✅ 到达判定：坐标一致且已非行军/战斗
        //    ★ 三处关键修正（对齐官方 LWAiMarchState / WarService.sendSpeedUp）：
        //      1) 官方加速有 **2 秒频控**（_readySendMsg(SpeedUp, 2000)），原来每 0.5~1s 发是无效的；
        //      2) 行军时长由服务端 endMarchTime 决定，必须持续加速才快，同时给足等待时间；
        //      3) 每 3s 主动拉一次全量战场，避免 war_endmarchnotify 丢失后快照永远停在 march。
        let arrived = false;
        let lastSpeedUpAt = 0;
        let lastRefreshAt = 0;
        for (let i = 0; i < 180 && !stopFlag.value; i++) { // 最多约 90s，不加速时行军可能确实要走很久
          const m = snapshot.roles[myCodeId];
          const mPosN = rolePos(m);
          const atTarget = !!mPosN && mPosN.x === Number(target.x) && mPosN.y === Number(target.y);
          // 到位判定：已站到目标格且不再行军（在建筑上开打时 state=combat 也算已到位）
          if (atTarget && !isMarching(m)) {
            arrived = true;
            break;
          }
          // 加速行军：2s 一次（服务端频控），marchId 优先用本段行军的，其次用角色自带字段
          const speedMarchId = marchId ?? m?.marchId ?? m?.marchID;
          if (isMarching(m) && speedMarchId != null && Date.now() - lastSpeedUpAt >= 2000) {
            lastSpeedUpAt = Date.now();
            try { wsClient.send('war_speedup', { battlefieldId, marchId: speedMarchId }); } catch (e) {}
          }
          // 周期刷新：通知丢失/结构不符时，靠全量把位置和状态纠正回来
          if (Date.now() - lastRefreshAt >= 3000) {
            lastRefreshAt = Date.now();
            wsClient.send('war_getbattlefieldinfo', {});
          }
          // 每 10s 输出一次行军进度，避免长时间无日志
          if (i > 0 && i % 20 === 0) {
            addLog({
              time: new Date().toLocaleTimeString(),
              message: `${name} ⏳ 行军中 -> [${target.x},${target.y}]`
                + `（state=${m?.state ?? m?.svrState ?? '未知'}`
                + `${mPosN ? `，当前 (${mPosN.x},${mPosN.y})` : ''}，已 ${i / 2}s）`,
              type: "info",
            });
          }
          // 收到该行军的结束通知 → 服务端已结算，落点已由通知写进快照
          if (marchId != null && lastEndMarchId === String(marchId)) {
            lastEndMarchId = null;
            await safeDelay(500);
            const m2Pos = rolePos(snapshot.roles[myCodeId]);
            if (m2Pos && m2Pos.x === Number(target.x) && m2Pos.y === Number(target.y)) {
              arrived = true;
            }
            break;
          }
          await safeDelay(500);
        }
      
        if (!arrived) {
          const mNow = snapshot.roles[myCodeId];
          const stillMarching = isMarching(mNow);
          const nowPos = rolePos(mNow);
          const nowTile = nowPos ? resolveTile(tileKey(nowPos.x, nowPos.y), snapshot) : null;
          // 行军结束后已经停在某个"可刨的建筑"上 → 下一轮会就地刨地，不必拉黑
          const onDiggable = !!(nowTile && nowTile.hasBuilding && !nowTile.isHome
            && !isOwnBuilding(nowTile, myLegionId));
          // 行军已结算却没落到目标格，且脚下也不是可刨建筑 → 该建筑大概率不可达/被锁，
          // 临时拉黑换别的目标，否则每轮都会重新选中同一格
          if (!stillMarching && planTargetKey && !onDiggable) {
            blockedUntil.set(planTargetKey, Date.now() + 60000);
          }
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `${name} ⚠ 行军未到位 -> [${target.x},${target.y}]`
              + `（state=${mNow?.state ?? mNow?.svrState ?? '未知'}`
              + `${nowPos ? `，当前 (${nowPos.x},${nowPos.y})` : ''}）`
              + `${stillMarching ? '，继续等待该次行军结算'
                : onDiggable ? `，已就地停在建筑 (${nowPos.x},${nowPos.y})，转入就地刨地`
                : '，判定该目标暂不可达，跳过 60s'}`,
            type: "warning",
          });
          continue;
        }
      
        if (stopFlag.value) break;
      
        // ✅ 到位后不再"发一次 attack 就撤"：交给下一轮的「站在建筑上 → 就地刨地」分支持续刨地
        //    （官方 LWAiAttackState 每个 tick 都会对所在建筑 sendStartAttackBuilding）
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `${name} 📍 已到达 [${target.x},${target.y}]，转入持续刨地`,
          type: "success",
        });
        await safeDelay(600);
        if (stopFlag.value) break;
        continue;
      }

      wsClient.disconnect();
      addLog({ time: new Date().toLocaleTimeString(), message: `${name} ⏹ 刨地结束 (${digCount}次)`, type: "info" });
      return true;

    } catch (e) {
      if (wsClient) wsClient.disconnect();
      addLog({ time: new Date().toLocaleTimeString(), message: `${name} ❌ 刨地失败: ${e.message}`, type: "error" });
      return false;
    }
  };

  /**
   * 盐场批量通用「并发 + 延迟」工作池（盐场刨地 / 盐场布阵共用）
   * ✅ 并发：同时处理的账号数不超过 concurrency，避免一次性建几十条 WS 触发同 IP 风控；
   * ✅ 延迟：同一批内相邻账号启动间隔 launchGap，错开连接建立时间；
   * ✅ 可中断：stopRef.value = true（全局停止 / 批次到点）时立即收尾；
   * ✅ deferUnstarted：收尾时本批还没轮到的账号保持 waiting 交下一轮，不计失败。
   * @param {string[]} ids 本次要处理的账号
   * @param {object} poolOpts
   *   - concurrency: 并发上限
   *   - launchGap: 同批相邻账号启动间隔(ms)
   *   - stopRef: 停止标记 {value:boolean}
   *   - deferUnstarted: 未启动账号是否保持 waiting
   *   - taskOpts: 透传给 saltFieldDigForToken 的额外参数（如 {lineupOnly:true} = 只做进场布阵）
   *   - label: 日志前缀文案（默认「盐场刨地」）
   * @returns {Promise<{success:number,failed:number,stopped:number,executed:string[]}>}
   */
  const runSaltFieldPool = async (ids, poolOpts = {}) => {
    const poolStop = poolOpts.stopRef || shouldStop;
    const label = poolOpts.label || "盐场刨地";
    const taskOpts = poolOpts.taskOpts || {};
    const queue = [...ids];
    const executed = []; // 真正启动过的账号（用于平衡连接槽位）
    let okCount = 0;
    let failCount = 0;
    let stopCount = 0;

    // 单账号执行：状态只使用批量页识别的 waiting/running/completed/failed
    const runOne = async (tokenId) => {
      if (poolStop.value) {
        stopCount++;
        tokenStatus.value[tokenId] = poolOpts.deferUnstarted ? "waiting" : "failed";
        return;
      }
      const token = tokenStore.gameTokens.find((t) => t.id === tokenId);
      if (!token) {
        failCount++;
        tokenStatus.value[tokenId] = "failed";
        addLog({ time: new Date().toLocaleTimeString(), message: `⚠️ ${label}：未找到账号 ${tokenId} 的 Token`, type: "warning" });
        return;
      }
      tokenStatus.value[tokenId] = "running";
      executed.push(tokenId);
      const ok = await saltFieldDigForToken(tokenId, token, { stopRef: poolStop, skipWindowCheck: true, ...taskOpts });
      // ok=true 也包含「批次到点正常收尾」：内部循环 break 后会断开 WS 并返回 true
      if (ok) {
        okCount++;
        tokenStatus.value[tokenId] = "completed";
      } else if (poolStop.value) {
        stopCount++;
        tokenStatus.value[tokenId] = poolOpts.deferUnstarted ? "waiting" : "failed";
      } else {
        failCount++;
        tokenStatus.value[tokenId] = "failed";
      }
    };

    // 并发工作池：每个 worker 循环领号，启动前留 launchGap 错开
    const worker = async (workerIndex) => {
      let first = true;
      while (queue.length > 0 && !poolStop.value) {
        const tokenId = queue.shift();
        if (first && workerIndex > 0 && poolOpts.launchGap > 0) await safeDelay(poolOpts.launchGap * workerIndex);
        first = false;
        await runOne(tokenId);
        if (queue.length > 0 && poolOpts.launchGap > 0 && !poolStop.value) await safeDelay(poolOpts.launchGap);
      }
    };

    const workerCount = Math.max(1, Math.min(Number(poolOpts.concurrency) || 1, ids.length));
    await Promise.all(Array.from({ length: workerCount }, (_, i) => worker(i)));

    // 未跑完的账号统一标记，避免批量页一直显示 waiting
    if (queue.length > 0) {
      stopCount += queue.length;
      queue.forEach((id) => { tokenStatus.value[id] = poolOpts.deferUnstarted ? "waiting" : "failed"; });
      queue.length = 0;
    }
    return { success: okCount, failed: failCount, stopped: stopCount, executed };
  };

  /**
   * 批量盐场刨地（批量执行）
   * ✅ 勾选账号按「并发上限」排队推进（saltFieldConcurrency / batchSettings.maxActive）：
   *    既能多账号同时刨地，又不会一次性建立几十条 WS 连接触发同 IP 风控；
   *    单个账号失败/被停不影响整批。
   * ✅ 轮转模式（设置「盐场刨地轮转」开关）：每批 N 个账号刨 X 分钟 → 关闭本批 → 下一批，
   *    全部账号轮完后自动从第一批重新开始，直到结束时间（默认 21:00）关闭所有账号。
   * @param {object} [opts]
   *   - tokenIds: 指定账号列表（默认使用勾选的 selectedTokens）
   *   - maxActive: 本次并发上限（默认 saltFieldConcurrency，其次 batchSettings.maxActive，兜底 5）
   *   - launchGapMs: 账号启动间隔（默认 saltFieldLaunchGapMs，兜底 1500ms）
   *   - batchGapMs: 批次之间的间隔（默认 saltFieldBatchGapMs，兜底 3000ms）
   *   - rotate: 是否启用轮转模式（默认跟随设置 saltFieldRotateEnabled）
   *   - batchMinutes: 每批刨地分钟数（默认 saltFieldRotateMinutes，兜底 3 分钟）
   *   - loop: 全部账号跑完一轮后是否从头再来（默认 saltFieldRotateLoop）
   *   - endTime: 轮转结束时间 "HH:MM"（默认 saltFieldRotateEndTime，兜底 21:00）
   *   - skipWindowCheck: 手动执行时跳过活动时间窗校验
   *   - stopRef: 自定义停止标记（默认使用全局 shouldStop）
   * @returns {Promise<{total:number,success:number,failed:number,stopped:number,concurrency:number}>}
   */
  const batchSaltFieldDig = async (opts = {}) => {
    const tokenIds = (Array.isArray(opts.tokenIds) && opts.tokenIds.length)
      ? [...opts.tokenIds]
      : [...(selectedTokens?.value || [])];

    if (tokenIds.length === 0) {
      addLog({ time: new Date().toLocaleTimeString(), message: "⚠️ 盐场刨地：未选择任何账号，请先在账号列表中勾选要执行的账号", type: "warning" });
      return { total: 0, success: 0, failed: 0, stopped: 0, concurrency: 0 };
    }

    const skipWindowCheck = opts.skipWindowCheck === true;
    if (!skipWindowCheck && !inSaltFieldWindow()) {
      addLog({ time: new Date().toLocaleTimeString(), message: "⚠️ 当前不在盐场活动时间窗内（每周六 20:00-21:00），已跳过批量执行", type: "warning" });
      return { total: tokenIds.length, success: 0, failed: 0, stopped: 0, concurrency: 0 };
    }

    const tokenNameOf = (id) => tokenStore.gameTokens.find((t) => t.id === id)?.name || String(id).slice(0, 8);

    // 并发上限：本次入参 > 盐场专用设置 > 全局批量设置，兜底 5
    const concurrency = Math.max(1, Math.min(
      Number(opts.maxActive || batchSettings?.saltFieldConcurrency || batchSettings?.maxActive) || 5,
      tokenIds.length,
    ));
    // 账号启动间隔（延迟控制，错开同 IP 同时连接）
    const launchGap = Math.max(0, Number(opts.launchGapMs ?? batchSettings?.saltFieldLaunchGapMs ?? 1500));
    // 批次间隔（轮转模式下每批之间的等待）
    const batchGap = Math.max(0, Number(opts.batchGapMs ?? batchSettings?.saltFieldBatchGapMs ?? 3000));
    const stopFlag = opts.stopRef || shouldStop;

    // ★ 轮转模式参数
    const rotate = opts.rotate ?? batchSettings?.saltFieldRotateEnabled === true;
    const rotateMinutes = Math.min(60, Math.max(1, Number(opts.batchMinutes ?? batchSettings?.saltFieldRotateMinutes) || 3));
    const rotateLoop = opts.loop ?? batchSettings?.saltFieldRotateLoop !== false;
    const endAt = resolveSaltFieldEndTime(opts.endTime ?? batchSettings?.saltFieldRotateEndTime);

    if (stopFlag === shouldStop) shouldStop.value = false;
    isRunning.value = true;

    let success = 0;
    let failed = 0;
    let stopped = 0;

    // 本次任务中真正跑过的账号（只有它们申请过连接槽位，收尾时按此释放，避免多还）
    const executedAll = new Set();

    /** 关闭账号连接并释放连接槽位（"关闭所有账号"语义；槽位不还会占满连接池） */
    const closeTokens = (ids) => {
      for (const id of ids) {
        try { tokenStore.closeWebSocketConnection(id); } catch (e) { /* 忽略关闭异常 */ }
        if (executedAll.has(id)) {
          try { if (_releaseSlot) _releaseSlot(); } catch (e) { /* 忽略槽位释放异常 */ }
        }
      }
    };

    /** 单批次并发工作池（复用通用池 runSaltFieldPool）：记录本批真正跑过的账号用于归还连接槽位 */
    const runDigPool = async (ids, poolOpts) => {
      const r = await runSaltFieldPool(ids, { ...poolOpts, label: "盐场刨地" });
      r.executed.forEach((id) => executedAll.add(id));
      return r;
    };

    tokenIds.forEach((id) => { tokenStatus.value[id] = "waiting"; });

    addLog({
      time: new Date().toLocaleTimeString(),
      message: `🚀 盐场刨地批量执行：共 ${tokenIds.length} 个账号，并发上限 ${concurrency}`
        + `，账号启动间隔 ${launchGap}ms`
        + (rotate ? `，轮转模式：每批 ${rotateMinutes} 分钟（批次间隔 ${batchGap}ms），到 ${fmtClock(endAt)} 关闭所有账号` : "")
        + `${skipWindowCheck && !inSaltFieldWindow() ? "（手动执行，跳过时间窗校验）" : ""}`,
      type: "info",
    });

    /** 一次性跑完所有账号（未开启轮转时的原有行为） */
    const runOnceMode = async () => {
      const r = await runDigPool(tokenIds, { concurrency, launchGap, stopRef: stopFlag });
      success = r.success;
      failed = r.failed;
      stopped = r.stopped;
      // 收尾：关闭所有账号连接并归还连接槽位
      closeTokens(tokenIds);
    };

    /**
     * ★ 轮转模式：每批 concurrency 个账号刨 rotateMinutes 分钟 → 关闭本批 → 下一批；
     *   全部账号轮完一轮后从第一批重新开始（rotateLoop），直到结束时间关闭所有账号。
     */
    const runRotateMode = async () => {
      if (Date.now() >= endAt) {
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `⚠️ 盐场刨地轮转：当前已过结束时间 ${fmtClock(endAt)}，本次不执行`,
          type: "warning",
        });
        stopped = tokenIds.length;
        return;
      }

      addLog({
        time: new Date().toLocaleTimeString(),
        message: `🔄 盐场刨地「轮转模式」：每批 ${concurrency} 个账号刨 ${rotateMinutes} 分钟，`
          + `${rotateLoop ? "全部账号轮完自动从第一批重新开始" : "只跑一轮"}，`
          + `剩余 ${fmtRemain(endAt - Date.now())}，到 ${fmtClock(endAt)} 关闭所有账号`,
        type: "info",
      });

      let cursor = 0;  // 批次轮转游标（循环指向 tokenIds）
      let round = 0;   // 轮次
      let batchNo = 0; // 批次序号（全局累计）

      while (!stopFlag.value && Date.now() < endAt) {
        round++;
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `🔁 第 ${round} 轮开始（剩余 ${fmtRemain(endAt - Date.now())}）`,
          type: "info",
        });

        let roundSuccess = 0;
        while (!stopFlag.value && Date.now() < endAt) {
          // 取一批账号（不跨轮拼接：轮尾不足一批时本批数量减少）
          const batchIds = [];
          while (batchIds.length < concurrency && batchIds.length < tokenIds.length) {
            batchIds.push(tokenIds[cursor % tokenIds.length]);
            cursor++;
            if (cursor % tokenIds.length === 0) break;
          }
          if (batchIds.length === 0) break;

          batchNo++;
          const remainMs = endAt - Date.now();
          const batchMs = Math.max(1000, Math.min(rotateMinutes * 60000, remainMs));
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `⛏ 第${round}轮 第${batchNo}批（${batchIds.length}个）：${batchIds.map(tokenNameOf).join("、")}`
              + `，本批刨 ${fmtRemain(batchMs)}（${fmtClock(Date.now() + batchMs)} 收尾）`,
            type: "info",
          });

          batchIds.forEach((id) => { tokenStatus.value[id] = "waiting"; });
          // 批次到点停止标记（saltFieldDigForToken 只读取 .value）+ 组合全局停止
          const batchStop = { value: false };
          const batchTimer = setTimeout(() => { batchStop.value = true; }, batchMs);
          const combinedStop = { get value() { return stopFlag.value || batchStop.value; } };

          let r;
          try {
            r = await runDigPool(batchIds, {
              concurrency,
              launchGap,
              stopRef: combinedStop,
              deferUnstarted: true, // 轮转模式下本批没轮到的账号留到下一轮，不算失败
            });
          } finally {
            clearTimeout(batchTimer);
            batchStop.value = true;
          }

          success += r.success;
          failed += r.failed;
          stopped += r.stopped;
          roundSuccess += r.success;

          // 本批收尾：关闭本批账号连接（下一批重新建连，避免连接与槽位堆积）
          closeTokens(batchIds);
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `⏸ 第${round}轮 第${batchNo}批结束：成功 ${r.success} / 失败 ${r.failed}，已关闭本批 ${batchIds.length} 个账号连接`,
            type: "info",
          });

          if (cursor % tokenIds.length === 0) break; // 本轮所有账号已轮完
          if (stopFlag.value || Date.now() >= endAt) break;
          if (batchGap > 0) await safeDelay(batchGap); // 批次间隔：错开重连
        }

        addLog({
          time: new Date().toLocaleTimeString(),
          message: `✅ 第 ${round} 轮完成：本轮成功 ${roundSuccess} 个账号次（累计成功 ${success}，失败 ${failed}）`,
          type: "success",
        });

        if (!rotateLoop) {
          addLog({ time: new Date().toLocaleTimeString(), message: "⏹ 轮转设置为「只跑一轮」，结束", type: "info" });
          break;
        }
        if (stopFlag.value || Date.now() >= endAt) break;
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `🔁 全部 ${tokenIds.length} 个账号已完成第 ${round} 轮刨地，重新从第 1 批开始（剩余 ${fmtRemain(endAt - Date.now())}）`,
          type: "info",
        });
      }

      // 到点 / 手动停止：关闭所有账号
      addLog({
        time: new Date().toLocaleTimeString(),
        message: `🏁 盐场刨地轮转结束（${stopFlag.value ? "手动停止" : `到达结束时间 ${fmtClock(endAt)}`}）：`
          + `共 ${round} 轮 / ${batchNo} 批，累计成功 ${success}、失败 ${failed}，正在关闭全部 ${tokenIds.length} 个账号连接`,
        type: "info",
      });
      closeTokens(tokenIds);

      // 结束时仍未轮到（waiting/running）的账号不算失败：标记完成，避免污染统计和触发无意义重试
      const pending = tokenIds.filter((id) => {
        const s = tokenStatus.value[id];
        return s === "waiting" || s === "running" || s === undefined;
      });
      if (pending.length > 0) {
        pending.forEach((id) => { tokenStatus.value[id] = "completed"; });
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `⏭ ${pending.length} 个账号本轮未轮到：${pending.map(tokenNameOf).join("、")}`,
          type: "info",
        });
      }
    };

    try {
      if (rotate) {
        await runRotateMode();
      } else {
        await runOnceMode();
      }
    } finally {
      isRunning.value = false;
    }

    addLog({
      time: new Date().toLocaleTimeString(),
      message: `🏁 盐场刨地批量执行结束：成功 ${success} / 失败 ${failed}`
        + `${stopped ? ` / 未完成 ${stopped}` : ""}（共 ${tokenIds.length}）`,
      type: "info",
    });

    return { total: tokenIds.length, success, failed, stopped, concurrency };
  };

  /**
   * 批量盐场布阵（进场 + 布阵，只做到"布阵完成"，不进入刨地循环）
   * ✅ 并发 + 延迟控制：每批同时处理 concurrency 个账号，同批账号按 launchGap 错开启动；
   * ✅ 分批推进：一批账号全部布阵完成 → 关闭本批账号连接 → 间隔 batchGap → 下一批，
   *    直到勾选的账号全部布阵完成（不做轮转/循环，布阵是"一次性"动作）。
   * ✅ 时间窗限制：布阵只在盐场活动时间（每周六 20:00-21:00）内才生效——手动点击与定时任务一律校验、
   *    不提供跳过入口；批量推进中切下一批时若已走出时间窗，停止并把剩余账号计为未完成。
   * 并发/延迟沿用「盐场」设置：saltFieldConcurrency / saltFieldLaunchGapMs / saltFieldBatchGapMs。
   * @param {object} [opts]
   *   - tokenIds: 指定账号列表（默认使用勾选的 selectedTokens）
   *   - maxActive: 本次并发上限（默认 saltFieldConcurrency，其次 batchSettings.maxActive，兜底 5）
   *   - launchGapMs: 同批账号启动间隔（默认 saltFieldLaunchGapMs，兜底 1500ms）
   *   - batchGapMs: 批次之间的间隔（默认 saltFieldBatchGapMs，兜底 3000ms）
   *   - stopRef: 自定义停止标记（默认使用全局 shouldStop）
   * @returns {Promise<{total:number,success:number,failed:number,stopped:number,concurrency:number,batches:number}>}
   */
  const batchSaltFieldLineup = async (opts = {}) => {
    const tokenIds = (Array.isArray(opts.tokenIds) && opts.tokenIds.length)
      ? [...opts.tokenIds]
      : [...(selectedTokens?.value || [])];

    if (tokenIds.length === 0) {
      addLog({ time: new Date().toLocaleTimeString(), message: "⚠️ 盐场布阵：未选择任何账号，请先在账号列表中勾选要执行的账号", type: "warning" });
      return { total: 0, success: 0, failed: 0, stopped: 0, concurrency: 0, batches: 0 };
    }

    // 布阵只在盐场活动时间（每周六 20:00-21:00）内才生效：手动与定时一律校验，不提供跳过入口
    if (!inSaltFieldWindow()) {
      addLog({
        time: new Date().toLocaleTimeString(),
        message: "⚠️ 盐场布阵：当前不在盐场活动时间窗内（每周六 20:00-21:00），布阵只在该时段生效，已跳过执行",
        type: "warning",
      });
      return { total: tokenIds.length, success: 0, failed: 0, stopped: 0, concurrency: 0, batches: 0 };
    }

    const tokenNameOf = (id) => tokenStore.gameTokens.find((t) => t.id === id)?.name || String(id).slice(0, 8);

    // 并发上限：本次入参 > 盐场专用设置 > 全局批量设置，兜底 5
    const concurrency = Math.max(1, Math.min(
      Number(opts.maxActive || batchSettings?.saltFieldConcurrency || batchSettings?.maxActive) || 5,
      tokenIds.length,
    ));
    // 同批账号启动间隔（延迟控制，错开同 IP 同时建连）
    const launchGap = Math.max(0, Number(opts.launchGapMs ?? batchSettings?.saltFieldLaunchGapMs ?? 1500));
    // 批次间隔（一批布阵完成 → 切下一批的等待）
    const batchGap = Math.max(0, Number(opts.batchGapMs ?? batchSettings?.saltFieldBatchGapMs ?? 3000));
    const stopFlag = opts.stopRef || shouldStop;

    if (stopFlag === shouldStop) shouldStop.value = false;
    isRunning.value = true;

    let success = 0;
    let failed = 0;
    let stopped = 0;
    let batches = 0;

    // 真正跑过的账号（只有它们申请过连接槽位，收尾时按此释放，避免多还）
    const executedAll = new Set();

    /** 关闭账号连接并释放连接槽位（布阵完成后立刻关掉本批连接，避免连接/槽位堆积） */
    const closeTokens = (ids) => {
      for (const id of ids) {
        try { tokenStore.closeWebSocketConnection(id); } catch (e) { /* 忽略关闭异常 */ }
        if (executedAll.has(id)) {
          try { if (_releaseSlot) _releaseSlot(); } catch (e) { /* 忽略槽位释放异常 */ }
        }
      }
    };

    tokenIds.forEach((id) => { tokenStatus.value[id] = "waiting"; });

    // 按并发切批：一批布阵完成后才切下一批
    const batchList = [];
    for (let i = 0; i < tokenIds.length; i += concurrency) {
      batchList.push(tokenIds.slice(i, i + concurrency));
    }

    addLog({
      time: new Date().toLocaleTimeString(),
      message: `🚀 盐场布阵批量执行：共 ${tokenIds.length} 个账号，每批 ${concurrency} 个（共 ${batchList.length} 批），`
        + `账号启动间隔 ${launchGap}ms，批次间隔 ${batchGap}ms（仅盐场活动时间 20:00-21:00 内执行）`,
      type: "info",
    });

    try {
      for (let i = 0; i < batchList.length; i++) {
        const batchIds = batchList[i];

        if (stopFlag.value) {
          stopped += batchIds.length;
          batchIds.forEach((id) => { tokenStatus.value[id] = "failed"; });
          continue;
        }

        // 时间窗守卫：布阵只在活动时间内生效，已走出时间窗时不再开新批（剩余账号计为未完成）
        if (batches > 0 && !inSaltFieldWindow()) {
          const rest = batchList.slice(i).flat();
          stopped += rest.length;
          rest.forEach((id) => { tokenStatus.value[id] = "failed"; });
          addLog({
            time: new Date().toLocaleTimeString(),
            message: `⚠️ 盐场布阵：已超出活动时间窗（每周六 20:00-21:00），停止后续批次`
              + `，剩余 ${rest.length} 个账号未布阵（${rest.map(tokenNameOf).join("、")}）`,
            type: "warning",
          });
          break;
        }

        batches++;
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `🛡 第 ${batches}/${batchList.length} 批布阵（${batchIds.length}个）：${batchIds.map(tokenNameOf).join("、")}`,
          type: "info",
        });

        // 全局停止标记（布阵本身不做时长轮转，一批跑完即切下一批）
        const batchStop = { get value() { return stopFlag.value; } };
        const r = await runSaltFieldPool(batchIds, {
          concurrency,
          launchGap,
          stopRef: batchStop,
          deferUnstarted: false,
          taskOpts: { lineupOnly: true }, // ★ 只做「进场 + 布阵」，不进入刨地循环
          label: "盐场布阵",
        });
        r.executed.forEach((id) => executedAll.add(id));

        success += r.success;
        failed += r.failed;
        stopped += r.stopped;

        // 本批收尾：关闭本批账号连接（下一批重新建连，避免连接与槽位堆积）
        closeTokens(batchIds);
        addLog({
          time: new Date().toLocaleTimeString(),
          message: `✅ 第 ${batches}/${batchList.length} 批布阵完成：成功 ${r.success} / 失败 ${r.failed}，`
            + `已关闭本批 ${batchIds.length} 个账号连接`
            + `${i < batchList.length - 1 && !stopFlag.value ? `，${batchGap}ms 后切换下一批` : ""}`,
          type: "success",
        });

        if (stopFlag.value) break;
        if (i < batchList.length - 1 && batchGap > 0) await safeDelay(batchGap);
      }
    } finally {
      isRunning.value = false;
    }

    // 收尾：确保所有账号连接关闭、槽位归还
    closeTokens(tokenIds);

    addLog({
      time: new Date().toLocaleTimeString(),
      message: `🏁 盐场布阵批量执行结束：成功 ${success} / 失败 ${failed}`
        + `${stopped ? ` / 未完成 ${stopped}` : ""}（共 ${tokenIds.length}，已处理 ${batches} 批）`,
      type: "info",
    });

    return { total: tokenIds.length, success, failed, stopped, concurrency, batches };
  };

  return { batchSaltFieldDig, batchSaltFieldLineup, saltFieldDigForToken, inSaltFieldWindow };
}