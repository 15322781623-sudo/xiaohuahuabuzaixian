/**
 * 开发者模式 — 加载 eruda 移动端控制台，用于查看日志/网络/存储等调试数据
 *
 * 用法：
 *   import { initDeveloperMode, useDeveloperMode } from '@/composables/useDeveloperMode'
 *   const { isDevMode, toggleDevMode, devModeStatus } = useDeveloperMode()
 *
 * 启动时调用 initDeveloperMode() 自动恢复上次开关状态。
 *
 * 为什么改成内置：原先直接从 cdn.jsdelivr.net 拉 eruda，APK（WebView）在国内网络下
 * 这个域名经常不可达，脚本 onerror 后只打了一行 console.warn —— 表现就是
 * 「开关打开了，但控制台一直不出现」。现在优先加载打包进 public/vendor 的本地副本，
 * CDN 只作为兜底（EXE/网页端若本地文件缺失仍能工作）。
 */

import { ref, watch } from 'vue';

const DEV_MODE_KEY = 'developerMode';

/** 本地内置副本（vite 会把 public/ 原样拷到产物根目录，APK 里也是本地资源） */
const LOCAL_SRC = `${import.meta.env.BASE_URL || '/'}vendor/eruda.js`;

/** 本地文件缺失时的兜底，按顺序尝试 */
const CDN_SRCS = [
  'https://cdn.jsdelivr.net/npm/eruda@3.4.3',
  'https://unpkg.com/eruda@3.4.3',
];

const isDevMode = ref(localStorage.getItem(DEV_MODE_KEY) === '1');
/** idle | loading | ready | error，供设置页显示状态 */
const devModeStatus = ref('idle');

let erudaLoaded = false;
/** 进行中的加载任务，避免连续切换时重复插入 script */
let loadingTask = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error(`加载失败：${src}`));
    };
    document.head.appendChild(script);
  });
}

/** 加载 eruda 脚本并初始化（本地优先，CDN 兜底） */
const loadEruda = async () => {
  if (erudaLoaded && window.eruda) return true;
  if (window.eruda) {
    erudaLoaded = true;
    return true;
  }
  if (loadingTask) return loadingTask;

  devModeStatus.value = 'loading';

  loadingTask = (async () => {
    for (const src of [LOCAL_SRC, ...CDN_SRCS]) {
      try {
        await loadScript(src);
      } catch {
        continue;
      }
      if (!window.eruda) continue;

      try {
        window.eruda.init({
          tool: ['console', 'elements', 'network', 'resources', 'sources', 'info'],
          useShadowDom: true,
        });
        erudaLoaded = true;
        devModeStatus.value = 'ready';
        return true;
      } catch (error) {
        console.warn('[开发者模式] eruda 初始化失败', error);
      }
    }

    devModeStatus.value = 'error';
    console.warn('[开发者模式] eruda 加载失败：本地副本与 CDN 均不可用');
    return false;
  })().finally(() => {
    loadingTask = null;
  });

  return loadingTask;
};

/** 显示 eruda 面板 */
const showEruda = () => {
  if (window.eruda) window.eruda.show();
};

/** 隐藏 eruda 面板 */
const hideEruda = () => {
  if (window.eruda) window.eruda.hide();
};

/** 销毁 eruda 实例 */
const destroyEruda = () => {
  if (window.eruda) {
    window.eruda.destroy();
    erudaLoaded = false;
  }
  devModeStatus.value = 'idle';
};

// 监听开关变化，自动加载/销毁 eruda
watch(isDevMode, async (on) => {
  localStorage.setItem(DEV_MODE_KEY, on ? '1' : '0');
  if (on) {
    // init() 只挂入口按钮，必须再 show() 才会展开控制台
    if (await loadEruda()) showEruda();
  } else {
    destroyEruda();
  }
});

/** 启动时调用：恢复上次开关状态（开关是开着的话直接展开面板） */
export const initDeveloperMode = async () => {
  if (!isDevMode.value) return;
  if (await loadEruda()) showEruda();
};

/** 组合式函数 */
export const useDeveloperMode = () => {
  const toggleDevMode = () => {
    isDevMode.value = !isDevMode.value;
  };

  return {
    isDevMode,
    devModeStatus,
    toggleDevMode,
    showEruda,
    hideEruda,
  };
};
