<template>
  <span class="next-task-countdown">{{ displayText }}</span>
</template>

<script setup>
import { computed, ref, watch } from "vue";
import { calculateNextExecutionTime, formatTimeDifference } from "@/utils/batch";
import { useSharedTick } from "@/composables/useSharedTick";

/**
 * 页头「⏰ 即将执行」：显示最近要执行的定时任务与剩余时间。
 *
 * 与 BatchTaskCountdown 同理，把每秒刷新收进组件内部，
 * 避免每秒触发批量日常页整页重渲染。
 */
const props = defineProps({
  tasks: {
    type: Array,
    default: () => [],
  },
});

const displayText = ref("暂无任务");
// taskId -> 下次执行时间戳，避免每秒重算 cron
const nextTimeCache = new Map();

const update = () => {
  const now = Date.now();
  let nearestTask = null;
  let nearestRemaining = Infinity;
  const aliveTaskIds = new Set();

  for (const task of props.tasks || []) {
    if (!task || !task.enabled) continue;
    aliveTaskIds.add(task.id);

    let nextTime = nextTimeCache.get(task.id);
    if (!nextTime || nextTime <= now) {
      const next = calculateNextExecutionTime(task);
      nextTime = next ? new Date(next).getTime() : 0;
      nextTimeCache.set(task.id, nextTime);
    }

    if (nextTime && nextTime - now < nearestRemaining) {
      nearestRemaining = nextTime - now;
      nearestTask = task;
    }
  }

  // 清理已删除任务的缓存，避免长时间运行后缓存不断膨胀
  for (const id of nextTimeCache.keys()) {
    if (!aliveTaskIds.has(id)) nextTimeCache.delete(id);
  }

  displayText.value = nearestTask
    ? `${nearestTask.name} (${formatTimeDifference(nearestRemaining)})`
    : "暂无任务";
};

// 任务列表或调度配置变化时重新计算
const tasksSignature = computed(() =>
  (props.tasks || [])
    .map((task) => [
      task?.id,
      task?.enabled,
      task?.taskType,
      task?.runType,
      task?.runTime,
      task?.cronExpression,
      task?.pushStartTime,
    ].join(":"))
    .join("|"),
);

watch(tasksSignature, () => {
  nextTimeCache.clear();
  update();
});

update();
useSharedTick(update);
</script>
