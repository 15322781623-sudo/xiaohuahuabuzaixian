<template>
  <span
    class="info-value countdown"
    :class="{ 'near-execution': isNearExecution, disabled: !task.enabled }"
  >
    {{ displayText }}
  </span>
</template>

<script setup>
import { computed, ref, watch } from "vue";
import { calculateNextExecutionTime, formatTimeDifference } from "@/utils/batch";
import { useSharedTick } from "@/composables/useSharedTick";

/**
 * 单个定时任务的「下次执行」倒计时。
 *
 * 倒计时状态原本放在批量日常页里，每秒更新都会让整页（两万多行的模板）重渲染，
 * 现在收进本组件内部用共享心跳刷新：每秒只有这一个小组件重新渲染。
 */
const props = defineProps({
  task: {
    type: Object,
    required: true,
  },
});

const nextExecutionTime = ref(0);
const remainingTime = ref(0);

// 影响下次执行时间的关键字段，任一变化都需要重新计算
const scheduleSignature = computed(() => [
  props.task?.enabled,
  props.task?.taskType,
  props.task?.runType,
  props.task?.runTime,
  props.task?.cronExpression,
  props.task?.pushStartTime,
].join("|"));

const refresh = () => {
  const task = props.task;
  if (!task || !task.enabled) {
    nextExecutionTime.value = 0;
    remainingTime.value = 0;
    return;
  }

  const now = Date.now();
  // 已到期（或首次）时重新计算，其余时间只做减法，避免每秒解析 cron
  if (!nextExecutionTime.value || nextExecutionTime.value <= now) {
    const next = calculateNextExecutionTime(task);
    nextExecutionTime.value = next ? new Date(next).getTime() : 0;
  }

  remainingTime.value = nextExecutionTime.value
    ? Math.max(0, nextExecutionTime.value - now)
    : 0;
};

refresh();
useSharedTick(refresh);

watch(scheduleSignature, () => {
  nextExecutionTime.value = 0;
  refresh();
});

const isNearExecution = computed(
  () => remainingTime.value > 0 && remainingTime.value < 5 * 60 * 1000,
);

const displayText = computed(() => {
  if (!props.task?.enabled) return "已禁用";
  if (!nextExecutionTime.value) return "计算中...";
  return formatTimeDifference(remainingTime.value);
});
</script>
