// 旧版 WebView 兼容性 Polyfill (必须最先加载)
import "@/utils/polyfills";

import "@arco-design/web-vue/dist/arco.css";
import "virtual:uno.css";
import "./assets/styles/global.scss";

import { createApp } from "vue";
import { createPinia } from "pinia";
import naive from "naive-ui";
import router from "./router";
import App from "./App.vue";
import { initCloudSync } from "@/utils/cloudSync";
import { initDeveloperMode } from "@/composables/useDeveloperMode";
import { startSubscriptionAutoUpdate, startProxyHealthCheck } from "@/utils/proxyPool";
// import { i18n } from './locales';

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

// 挂载应用（尽早挂载，让 index.html 的启动屏尽快被真实 UI 替代）
app.mount("#app");

// ─── 以下为后台初始化，均不阻塞首屏（放在 mount 之后执行）───

// 云端配置同步：已登录且开启自动同步时启动后台检测
initCloudSync();

// 开发者模式：启动时恢复上次开关状态
initDeveloperMode();

// 代理订阅自动更新：按配置间隔拉取订阅地址并保留有效 IP
startSubscriptionAutoUpdate();

// 代理池定时巡检：后台定期测活全部 IP，自动剔除连续失效的 IP
startProxyHealthCheck();
