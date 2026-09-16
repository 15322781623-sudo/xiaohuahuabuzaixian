import { onUnmounted } from "vue";

/**
 * 全局共享的 1 秒心跳。
 *
 * 批量日常页会同时挂载大量账号卡片，如果每张卡片各自 setInterval(1000)，
 * 主线程每秒会被唤醒 N 次（N = 卡片数），是页面卡顿的主要原因之一。
 * 这里把所有「每秒倒计时 / 每秒刷新」的需求合并到一个定时器上：
 * - 订阅者数量为 0 时自动停止，不占用后台资源；
 * - 组件卸载时自动退订（onUnmounted）；
 * - 单个回调抛错不影响其它回调。
 *
 * 用法：只能在组件 setup（或其它能拿到组件实例的地方）中调用。
 */
const subscribers = new Set();
let timer = null;

const startTick = () => {
  if (timer) return;
  timer = setInterval(() => {
    // 复制一份再遍历，避免回调内部退订导致遍历错乱
    for (const callback of [...subscribers]) {
      try {
        callback();
      } catch (error) {
        console.warn("[useSharedTick] 订阅回调执行失败:", error);
      }
    }
  }, 1000);
};

const stopTick = () => {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
};

/**
 * 订阅共享心跳
 * @param {Function} callback 每秒执行一次的回调
 * @returns {Function} 手动退订函数（卸载时也会自动退订）
 */
export const useSharedTick = (callback) => {
  subscribers.add(callback);
  startTick();

  const unsubscribe = () => {
    subscribers.delete(callback);
    if (subscribers.size === 0) stopTick();
  };

  onUnmounted(unsubscribe);

  return unsubscribe;
};

/** 当前订阅者数量（调试用） */
export const getSharedTickSubscriberCount = () => subscribers.size;
