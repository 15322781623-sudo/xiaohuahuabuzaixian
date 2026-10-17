// 按需加载游戏引擎（cocos2d + game-defines + index），避免每次启动都同步加载这 ~3MB 重脚本，
// 从而大幅缩短首屏 / 加载界面等待时间。
//
// 背景：原先 index.html 在 <body> 末尾以 <script type="module"> 同步加载了这三个脚本
// （含 2MB 游戏包 index.js）。它们与 main.js 同为 module，浏览器会在首屏渲染前 fetch 并执行，
// 阻塞主线程，导致「加载界面（闪屏）需要等好久」。
//
// 实际上父应用只用到 index.js 暴露的 window.__require("13")（登录加密，见 hortorLogin / wxqrcode），
// 而游戏本体运行在 iframe 内（各自加载引擎）。故改为：仅在需要时加载，并在首屏后后台预载，
// 不阻塞初始渲染。用动态 import() 由 Vite 同时处理 dev / 生产构建路径，并产出独立 chunk。
let enginePromise = null;

const ENGINE_MODULES = [
  "../xyzw/cocos2d-js-min.js",
  "../xyzw/game-defines.js",
  "../xyzw/index.js",
];

/**
 * 确保游戏引擎已加载（幂等）。首次调用按顺序动态 import 三个模块，
 * 之后直接复用同一个 Promise。
 * @returns {Promise<void>}
 */
export function ensureXyzwEngine() {
  if (enginePromise) return enginePromise;
  enginePromise = (async () => {
    for (const mod of ENGINE_MODULES) {
      try {
        await import(mod);
      } catch (e) {
        console.warn(`[xyzwEngineLoader] 加载 ${mod} 失败：`, e);
        throw e;
      }
    }
  })();
  return enginePromise;
}
