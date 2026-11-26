// 旧版 WebView 兼容性 Polyfill (必须最先加载)
import "@/utils/polyfills";

// ✅ arco 样式改为组件级按需引入（由 unplugin-vue-components 的 ArcoResolver 自动注入），
//    不再全量引入 457KB 的 arco.css。原先的全局变量/基础样式如需保留可单独引入：
// import "@arco-design/web-vue/dist/arco.css";
import "virtual:uno.css";
import "./assets/styles/global.scss";
import "./assets/styles/token-import-modal.css";

import { createApp } from "vue";
import { createPinia } from "pinia";
import naive from "naive-ui";
import router from "./router";
import App from "./App.vue";
import { initCloudSync } from "@/utils/cloudSync";
import { initDeveloperMode } from "@/composables/useDeveloperMode";
import { startSubscriptionAutoUpdate, startProxyHealthCheck } from "@/utils/proxyPool";
// import { i18n } from './locales';

// 与全应用一致，直接静态导入官方 invoke / listen。
// 注：动态 import('@tauri-apps/api/core') 在本项目混淆包里拿到的命名导出形态异常
// （invoke 不在命名导出上），故此处必须用静态 import，与 TokenCard.vue/Profile.vue 等保持一致。
// Tauri v2 中 invoke 在 @tauri-apps/api/core，listen 在 @tauri-apps/api/event。
import { invoke as tauriInvoke, isTauri } from "@tauri-apps/api/core";
import { listen as tauriListen } from "@tauri-apps/api/event";
import { Capacitor } from "@capacitor/core";

// tauri-plugin-http 的已知噪音：请求结束（Rust 侧已释放 rid）之后，插件挂的 abort / body
// 释放回调仍会再 invoke 一次 fetch_cancel / fetch_cancel_body，于是抛出
// "The resource id <n> is invalid."。插件里这些调用是 void 掉的，业务侧无从 catch，
// 只能在这里按精确文案吞掉；其余未处理的 Promise 拒绝照常输出。
if (typeof window !== "undefined") {
  window.addEventListener("unhandledrejection", (event) => {
    const reason = event?.reason;
    const message = typeof reason === "string" ? reason : String(reason?.message || "");
    if (/^The resource id \d+ is invalid\.$/.test(message)) {
      event.preventDefault();
    }
  });
}

// 创建应用实例
const app = createApp(App);

// 使用插件
app.use(createPinia());
app.use(router);
app.use(naive);
// app.use(i18n)

// 全局主题应用：从 localStorage 读取并设置 data-theme 属性
const applyTheme = () => {
  const saved = localStorage.getItem("theme") || "auto";
  if (saved === "dark") {
    document.documentElement.setAttribute("data-theme", "dark");
  } else if (saved === "light") {
    document.documentElement.removeAttribute("data-theme");
  } else {
    const prefersDark
      = window.matchMedia
        && window.matchMedia("(prefers-color-scheme: dark)").matches;
    if (prefersDark)
      document.documentElement.setAttribute("data-theme", "dark");
    else document.documentElement.removeAttribute("data-theme");

    // 跟随系统变更
    if (window.matchMedia) {
      window
        .matchMedia("(prefers-color-scheme: dark)")
        .addEventListener("change", (e) => {
          const t = localStorage.getItem("theme") || "auto";
          if (t === "auto") {
            if (e.matches)
              document.documentElement.setAttribute("data-theme", "dark");
            else document.documentElement.removeAttribute("data-theme");
          }
        });
    }
  }
};

applyTheme();

// 云端配置同步：已登录且开启自动同步时启动后台检测
initCloudSync();

// 开发者模式：启动时恢复上次开关状态
initDeveloperMode();

// 代理订阅自动更新：按配置间隔拉取订阅地址并保留有效 IP
startSubscriptionAutoUpdate();

// 代理池定时巡检：后台定期测活全部 IP，自动剔除连续失效的 IP
startProxyHealthCheck();

// 游戏窗口（iframe/独立窗口）的 WebSocket 中继基址：原生打包环境（EXE iframe / APK）
// 没有同源 /ws-yuanxing 路由，game.html 据此改连 Cloudflare Worker。
// 与 src/utils/batch/tasksSaltField.js 的 VITE_SALT_WS_RELAY 同源配置。
window.__XYZW_WS_RELAY__ = import.meta.env.VITE_SALT_WS_RELAY || "";

// ==================== 同源 iframe 的 WebSocket 桥接代理 ====================
// 批量登录网格里的 game.html 以 iframe 运行，部分环境取不到 __TAURI_INTERNALS__
// （internals 只注入 WebView 主框架），WS 只能走原生连接，而上游 al.yuanxing.icu
// 会校验 Origin/Referer/UA，原生 WS 带的是 tauri.localhost/capacitor://localhost 被判 403 拒绝。
// 这里由主窗口（持有 Tauri / Capacitor 能力）代子窗口建立桥接，经 postMessage 双向转发，
// 使 iframe 内的 WS 也带上正确的 Origin/Referer/UA：
//   - EXE (Tauri)：invoke('ws_connect') 走 Rust 桥接（src-tauri/src/lib.rs）
//   - APK (Capacitor)：走原生 WsBridge 插件（okhttp，android/.../WsBridgePlugin.java）
// 两套后端对外暴露完全一致的命令/事件/负载形状，故本代理逻辑统一。
(function installWsBridgeProxy() {
  const IS_TAURI = (typeof isTauri === "function") ? isTauri() : false;
  const IS_CAP = (typeof Capacitor !== "undefined") && Capacitor.isNativePlatform && Capacitor.isNativePlatform();

  // 统一桥接抽象：connect/send/close/listen
  let _bridge = null;
  function getBridge() {
    if (_bridge) return _bridge;
    if (IS_TAURI && typeof tauriInvoke === "function" && typeof tauriListen === "function") {
      _bridge = {
        connect: (url) => tauriInvoke("ws_connect", { url }).then((r) => (typeof r === "string" ? { id: r } : r)),
        send: (id, kind, data) => tauriInvoke("ws_send", { id, kind, data }),
        close: (id) => tauriInvoke("ws_close", { id }),
        // Tauri 将 emit 负载包在 { payload } 里
        listen: (event, cb) => tauriListen(event, (e) => cb(e && e.payload)),
      };
    } else if (IS_CAP) {
      const WsBridge = Capacitor.registerPlugin("WsBridge");
      _bridge = {
        connect: (url) => WsBridge.connect({ url }),
        send: (id, kind, data) => WsBridge.send({ id, kind, data }),
        close: (id) => WsBridge.close({ id }),
        // Capacitor notifyListeners 直接把负载作为回调参数
        listen: (event, cb) => WsBridge.addListener(event, (data) => cb(data)),
      };
    }
    return _bridge;
  }

  window.addEventListener("message", async (ev) => {
    const d = ev && ev.data;
    if (!d || d.__xyzWs !== 1) return;
    const source = ev.source;
    // CJSafe: 同源/跨源子窗口都要能收到回执，统一用 '*'
    const reply = (payload) => {
      try { source.postMessage({ __xyzWs: 1, reqId: d.reqId, ...payload }, "*"); } catch (_) { /* 子窗口已销毁 */ }
    };
    const push = (payload) => {
      try { source.postMessage({ __xyzWs: 1, ...payload }, "*"); } catch (_) { /* 同上 */ }
    };

    const bridge = getBridge();
    if (!bridge) {
      console.warn("[WsBridgeProxy] 当前环境既非 Tauri 也非 Capacitor，无可用 WS 桥接能力",
        "| isTauri =", IS_TAURI, "| isCapacitor =", IS_CAP);
      return reply({ ok: false, error: "主窗口无 WS 桥接能力" });
    }

    try {
      if (d.op === "connect") {
        const res = await bridge.connect(d.args && d.args.url);
        const id = (res && res.id) ? res.id : res;
        await bridge.listen("ws-state-" + id, (payload) => push({ conn: id, type: "state", payload }));
        await bridge.listen("ws-msg-" + id, (payload) => push({ conn: id, type: "msg", payload }));
        console.warn("[WsBridgeProxy] 已为子窗口建立桥接:", d.args && d.args.url, "->", id, IS_CAP ? "(Capacitor)" : "(Tauri)");
        reply({ ok: true, result: id });
      } else if (d.op === "send") {
        await bridge.send(d.args && d.args.id, d.args && d.args.kind, d.args && d.args.data);
        reply({ ok: true });
      } else if (d.op === "close") {
        await bridge.close(d.args && d.args.id);
        reply({ ok: true });
      } else {
        reply({ ok: false, error: "未知操作: " + d.op });
      }
    } catch (e) {
      console.warn("[WsBridgeProxy] 调用 WS 桥接失败:", String((e && e.message) || e), "| url =", d.args && d.args.url);
      reply({ ok: false, error: String((e && e.message) || e) });
    }
  });
})();

// 挂载应用：等待初始路由（含懒加载组件）就绪后再挂载。
// 若直接挂载，闪屏会随 #app 一起被清掉，而路由懒加载组件尚在加载，
// 会出现 1~2 秒「紫色空白页」间隙；等 router.isReady() 后挂载即可无缝衔接闪屏。
Promise.race([
  router.isReady().catch(() => {}),
  new Promise((resolve) => setTimeout(resolve, 10000)), // 兜底：路由异常时最多等 10s 强制挂载
]).then(() => {
  app.mount("#app");
  // 首屏渲染就绪，淡出并移除启动闪屏
  requestAnimationFrame(() => {
    const splash = document.getElementById("splash");
    if (splash) {
      splash.classList.add("splash-hide");
      setTimeout(() => splash.remove(), 350);
    }
  });

  // 后台预载游戏引擎（cocos2d/game-defines/index，约 3MB）：不阻塞首屏，
  // 后续进入登录/游戏时 window.__require 已就绪。详见 src/utils/xyzwEngineLoader.js
  import("@/utils/xyzwEngineLoader")
    .then((m) => m.ensureXyzwEngine())
    .catch((e) => console.warn("[main] 游戏引擎后台预载失败：", e));
});
