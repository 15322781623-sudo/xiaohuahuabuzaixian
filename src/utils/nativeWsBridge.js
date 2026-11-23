/**
 * 原生 WebSocket 桥接（助手页通用）
 *
 * 为什么需要：
 *   WebView 的 WebSocket 握手由内核发起，`Origin` 只能是 `https://localhost`（APK）/
 *   `tauri://localhost`（EXE），`Referer` 缺失，且 `shouldInterceptRequest` 拦不到 WS，
 *   只有 UA 能被 `MainActivity` 全局覆盖。游戏服务器（尤其盐场 `xxz-xyzw-new`）会据此
 *   判定「客户端数据异常，请使用官方最新客户端」，并把该提示推给该角色的所有连接。
 *
 *   `wx.connectSocket` 早已改走原生桥（APK 的 `WsBridge` / EXE 的 `ws_connect`），
 *   但助手页里自建 WS 的功能（盐场刨地 `SaltFieldWSClient`）仍用裸 `new WebSocket()`，
 *   于是同一台设备、同一个账号，游戏内正常、批量任务被判异常。本模块让这些功能复用同一套桥。
 *
 * 协议（与 `public/game.html`、`WsBridgePlugin.java`、`src-tauri/src/lib.rs` 严格一致）：
 *   connect(url) -> { id }
 *   事件 ws-state-<id>: { t: 'open' | 'closing' | 'close' | 'error', message?, code?, reason? }
 *   事件 ws-msg-<id>:   { kind: 'text' | 'binary', data }
 *   send(id, kind, data)：binary 时 data 为字节数组的 JSON 字符串
 *   close(id)
 */

import { invoke as tauriInvoke, isTauri } from "@tauri-apps/api/core";
import { listen as tauriListen } from "@tauri-apps/api/event";
import { Capacitor } from "@capacitor/core";

const PLUGIN_NAME = "WsBridge";

let _capPlugin = null;

function getCapPlugin() {
  if (_capPlugin) return _capPlugin;
  try {
    if (!Capacitor || typeof Capacitor.isNativePlatform !== "function" || !Capacitor.isNativePlatform()) {
      return null;
    }
    const plugin = (Capacitor.Plugins && Capacitor.Plugins[PLUGIN_NAME])
      || (typeof Capacitor.registerPlugin === "function" ? Capacitor.registerPlugin(PLUGIN_NAME) : null);
    if (plugin && typeof plugin.connect === "function") _capPlugin = plugin;
  } catch {
    _capPlugin = null;
  }
  return _capPlugin;
}

/** 当前可用的原生桥类型：'capacitor' | 'tauri' | null */
export function getNativeWsKind() {
  if (getCapPlugin()) return "capacitor";
  try {
    if (typeof isTauri === "function" && isTauri()) return "tauri";
  } catch {
    // 非 Tauri 环境 isTauri 可能抛错，忽略
  }
  return null;
}

export function isNativeWsAvailable() {
  return getNativeWsKind() !== null;
}

/** binary 负载（JSON 数组 / 普通数组 / 类数组）→ Uint8Array */
function toBytes(data) {
  try {
    if (data instanceof Uint8Array) return data;
    if (Array.isArray(data)) return new Uint8Array(data);
    if (typeof data === "string") return new Uint8Array(JSON.parse(data));
    if (data && typeof data === "object" && typeof data.length === "number") {
      return new Uint8Array(Array.from(data));
    }
  } catch {
    // 解析失败按空处理
  }
  return null;
}

/** 任意二进制（ArrayBuffer / TypedArray / DataView）→ JSON 数组字符串 */
function bytesToJson(data) {
  let u8;
  if (data instanceof ArrayBuffer) {
    u8 = new Uint8Array(data);
  } else if (ArrayBuffer.isView(data)) {
    u8 = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  } else if (typeof data === "string") {
    return data;
  } else {
    return JSON.stringify([]);
  }
  return JSON.stringify(Array.from(u8));
}

/**
 * 通过原生桥建立 WebSocket 连接。
 *
 * @param {object} options
 * @param {string} options.url 目标 wss 地址
 * @param {() => void} [options.onOpen] 握手成功
 * @param {(data: ArrayBuffer|string) => void} [options.onMessage] 收到消息（二进制为 ArrayBuffer）
 * @param {(info: {code?: number, reason?: string}) => void} [options.onClose] 连接关闭
 * @param {(err: Error) => void} [options.onError] 连接错误
 * @param {(msg: string) => void} [options.onLog] 诊断日志
 * @returns {Promise<{isNative: true, opened: boolean, send: Function, close: Function}>}
 */
export async function openNativeWs({ url, origin, referer, onOpen, onMessage, onClose, onError, onLog } = {}) {
  const kind = getNativeWsKind();
  if (!kind) throw new Error("当前环境没有可用的原生 WS 桥");

  const log = (msg) => {
    if (typeof onLog === "function") onLog(msg);
  };

  const plugin = kind === "capacitor" ? getCapPlugin() : null;
  if (kind === "capacitor" && !plugin) throw new Error("WsBridge 插件不可用");

  // 事件订阅句柄（tauri 返回 unlisten 函数，capacitor 返回 { remove }）
  const subs = [];
  const cleanup = () => {
    while (subs.length) {
      const off = subs.pop();
      try {
        off();
      } catch {
        // 忽略退订异常
      }
    }
  };

  const subscribe = async (event, handler) => {
    if (kind === "tauri") {
      const un = await tauriListen(event, (e) => handler(e && e.payload));
      subs.push(un);
    } else {
      const handle = await plugin.addListener(event, (payload) => handler(payload));
      subs.push(() => {
        try {
          handle.remove();
        } catch {
          // 忽略
        }
      });
    }
  };

  // 握手结果：connect 返回只代表"已发起"，真正可用要等 ws-state open
  let settleOpen = null;
  let settleFail = null;
  const openPromise = new Promise((resolve, reject) => {
    settleOpen = resolve;
    settleFail = reject;
  });
  // 避免未 await waitOpen 时出现 unhandled rejection
  openPromise.catch(() => {});

  const handle = {
    isNative: true,
    opened: false,
    closed: false,
    kind,
    id: null,
    waitOpen(timeoutMs = 10000) {
      return Promise.race([
        openPromise,
        new Promise((_, reject) => {
          setTimeout(() => reject(new Error("等待原生 WS 握手超时")), timeoutMs);
        }),
      ]);
    },
    async send(data) {
      const isBinary = data instanceof ArrayBuffer || ArrayBuffer.isView(data);
      const payload = isBinary ? bytesToJson(data) : String(data);
      const payloadKind = isBinary ? "binary" : "text";
      if (!this.id) throw new Error("原生 WS 尚未建立");
      if (kind === "tauri") {
        await tauriInvoke("ws_send", { id: this.id, kind: payloadKind, data: payload });
      } else {
        await plugin.send({ id: this.id, kind: payloadKind, data: payload });
      }
    },
    close() {
      this.closed = true;
      this.opened = false;
      const id = this.id;
      this.id = null;
      if (!id) return;
      try {
        if (kind === "tauri") tauriInvoke("ws_close", { id }).catch(() => {});
        else plugin.close({ id }).catch(() => {});
      } catch {
        // 忽略关闭异常
      }
      cleanup();
    },
  };

  // 先 connect 拿到 id，才能订阅带 id 的事件名
  // origin / referer 仅在显式指定时下发（不传则由原生侧用默认的主服身份头），
  // 保证 game.html 里既有的 wx.connectSocket 行为完全不变。
  const connectArgs = { url };
  if (origin) connectArgs.origin = origin;
  if (referer) connectArgs.referer = referer;

  const result = kind === "tauri"
    ? await tauriInvoke("ws_connect", connectArgs)
    : await plugin.connect(connectArgs);

  const id = String((result && result.id) != null ? result.id : result);
  if (!id || id === "undefined" || id === "null") throw new Error("原生 WS 未返回连接 id");
  handle.id = id;
  log(`原生桥(${kind})已发起连接 id=${id}`);

  await subscribe(`ws-state-${id}`, (payload) => {
    const t = payload && payload.t;
    if (t === "open") {
      handle.opened = true;
      settleOpen();
      log(`原生桥(${kind})握手成功 id=${id}`);
      if (typeof onOpen === "function") onOpen();
      return;
    }
    if (t === "close") {
      handle.opened = false;
      handle.closed = true;
      handle.id = null;
      settleFail(new Error("原生 WS 连接已关闭"));
      if (typeof onClose === "function") onClose({ code: payload.code, reason: payload.reason });
      cleanup();
      return;
    }
    if (t === "error") {
      handle.opened = false;
      handle.closed = true;
      handle.id = null;
      const err = new Error(payload.message || "原生 WS 连接错误");
      settleFail(err);
      log(`原生桥(${kind})错误 id=${id}: ${err.message}`);
      if (typeof onError === "function") onError(err);
      cleanup();
    }
    // 'closing' 只是服务端开始关闭，等 'close' 再收尾
  });

  await subscribe(`ws-msg-${id}`, (payload) => {
    if (!payload) return;
    if (payload.kind === "binary") {
      const bytes = toBytes(payload.data);
      if (bytes && typeof onMessage === "function") {
        // 复制出独立 ArrayBuffer，避免复用底层 buffer 被后续消息覆盖
        onMessage(bytes.slice().buffer);
      }
      return;
    }
    if (typeof onMessage === "function") onMessage(String(payload.data == null ? "" : payload.data));
  });

  return handle;
}

export default { getNativeWsKind, isNativeWsAvailable, openNativeWs };
