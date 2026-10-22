// 按需加载游戏引擎（cocos2d + game-defines + index），避免每次启动都同步加载这 ~3MB 重脚本，
// 从而大幅缩短首屏 / 加载界面等待时间。
//
// 背景：原先 index.html 在 <body> 末尾以 <script type="module"> 同步加载了这三个脚本
// （含 2MB 游戏包 index.js）。它们与 main.js 同为 module，浏览器会在首屏渲染前 fetch 并执行，
// 阻塞主线程，导致「加载界面（闪屏）需要等好久」。
//
// 实际上父应用只用到 index.js 暴露的 window.__require("13")（登录加密，见 hortorLogin / wxqrcode），
// 而游戏本体运行在 iframe 内（各自加载引擎）。故改为：仅在需要时加载，并在首屏后后台预载，
// 不阻塞初始渲染。
//
// ★ 实现注意（生产 EXE TDZ 修复 + dev 兼容）：
//   这三个脚本必须从 public 静态目录按原始字节加载，绝不能进入 Rollup 打包；
//   也不能用 import() 加载 public 资源（Vite 在 dev 转换阶段直接拒绝：public 文件只能经 HTML 标签引用）。
//   此前用相对路径 import("../xyzw/index.js") 指向 src/xyzw，1.7MB 压缩引擎被 scope-hoisting 合并、
//   变量重命名后声明顺序被打乱，懒加载执行时抛「Cannot access 'r' before initialization」——
//   微信扫码 / 手机号 / 应用宝登录换 bin（__require("13")）全部失败，且仅打包后的 EXE 出现。
//   现改为动态注入经典 <script> 标签按 URL 顺序加载 public/xyzw/*.js，不经任何打包/转换；
//   public/xyzw 下的 cocos2d-js-min.js 原先是损坏/旧版构建（加载即自身 TDZ，cc 未建立 → index.js 报 ccclass），
//   已替换为游戏正常运行的引擎版本（cocos2d-js-min.a5841.js）。dev / EXE / APK 通用。
let enginePromise = null;

const ENGINE_SCRIPTS = [
  "/xyzw/cocos2d-js-min.js",
  "/xyzw/game-defines.js",
  "/xyzw/index.js",
];

/**
 * 按顺序注入引擎脚本（经典 <script>，async=false 保证按插入顺序阻塞执行）。
 * 同 URL 已成功加载过则直接复用，避免重复执行大型引擎（cocos2d -> game-defines -> index）。
 * @param {string} src
 * @returns {Promise<void>}
 */
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[data-engine-src="${src}"]`);
    if (existing) {
      if (existing.getAttribute("data-loaded") === "1") {
        resolve(); // 已成功加载，复用
        return;
      }
      existing.remove(); // 旧的失败残留（如之前损坏引擎），移除后重新加载
    }
    const s = document.createElement("script");
    s.src = src;
    s.async = false; // 经典脚本：按插入顺序阻塞执行（cocos2d -> game-defines -> index）
    s.setAttribute("data-engine-src", src);
    s.onload = () => {
      s.setAttribute("data-loaded", "1");
      resolve();
    };
    s.onerror = () => reject(new Error("加载失败: " + src));
    document.head.appendChild(s);
  });
}

/**
 * 确保游戏引擎已加载（幂等）。首次调用按顺序动态加载三个脚本，
 * 之后直接复用同一个 Promise。
 * @returns {Promise<void>}
 */
export function ensureXyzwEngine() {
  // 引擎已在 index.html 通过静态 module 标签加载（见 index.html），优先复用；
  // 运行时动态注入会触发 cocos 的 browserify 循环依赖 TDZ，仅在静态加载失效时兜底。
  if (typeof window !== "undefined" && typeof window.__require === "function") {
    return Promise.resolve();
  }
  if (enginePromise) return enginePromise;
  enginePromise = (async () => {
    for (const src of ENGINE_SCRIPTS) {
      try {
        await loadScript(src);
      } catch (e) {
        // 失败时清空缓存，允许下次（重试扫码等）重新加载
        enginePromise = null;
        console.warn(`[xyzwEngineLoader] 加载 ${src} 失败：`, e);
        throw e;
      }
    }
  })();
  return enginePromise;
}
