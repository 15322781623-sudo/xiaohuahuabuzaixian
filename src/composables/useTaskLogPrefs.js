import { ref, watch } from "vue";

/**
 * 任务执行日志面板的偏好设置
 *
 * 所有 TokenCard 实例共享同一份状态，并持久化到 localStorage：
 * - autoClearLogs: 开启后，任务结束、日志面板自动隐藏时一并清空日志，
 *   避免上一轮（上次任务 / 上次跳转游戏）的日志累积到新一轮，需要手动点「清空」
 */
const STORAGE_KEY = "token-card:auto-clear-logs";

function readInitialValue() {
  try {
    return localStorage.getItem(STORAGE_KEY) !== "0"; // 默认开启
  } catch (e) {
    return true;
  }
}

const autoClearLogs = ref(readInitialValue());

watch(autoClearLogs, (value) => {
  try {
    localStorage.setItem(STORAGE_KEY, value ? "1" : "0");
  } catch (e) {
    /* 忽略持久化失败（隐私模式 / 内嵌 WebView 等） */
  }
});

export function useTaskLogPrefs() {
  return { autoClearLogs };
}
