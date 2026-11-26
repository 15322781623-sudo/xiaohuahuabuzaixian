<template>
  <span class="countdown-text">{{ text }}</span>
</template>

<script setup>
import { computed, onUnmounted, ref } from 'vue';

/**
 * 秒级倒计时 / 正计时显示（从 TokenCard 抽离）
 *
 * 【为什么需要它】
 * TokenCard 原先在模板里直接引用 `saltJar.remainingTime` / `hangUp.elapsedTime`，
 * 而这些字段每秒都被全局心跳改写一次。由于它们被 TokenCard 的 render 函数引用，
 * **每张卡片每秒都会完整重渲染一次**（单卡实测 0.225ms）。批量日常页同时挂载几十张卡：
 *   20 张 → WebView2 约 11.2ms/秒（67% 帧预算）
 *   30 张 → 约 16.9ms/秒（101%）
 *   60 张 → 约 34ms/秒
 * 在无 GPU 的云电脑上（实测 WebView2 空闲占用 79.8% CPU），这是最主要的卡顿来源。
 *
 * 【做法】
 * 父组件不再每秒写响应式秒数，只提供「基准时间戳」（startAt / deadline），
 * 本组件自己按 (now - 基准) 推算显示值。每秒的重绘被限制在这个极小的叶子节点，
 * 不会波及整张卡片（27 ref / 23 computed / 15 watch 的子树）。
 *
 * 【两种模式】
 *   mode="down"：倒计时。给 deadline（秒级 Unix 时间戳），显示 max(0, deadline - now)
 *   mode="up"  ：正计时。给 startAt（秒级 Unix 时间戳），显示 min(max, now - startAt)
 *
 * 说明：本组件只负责显示，不持有业务状态；到点后的状态切换仍由父组件心跳处理。
 */
const props = defineProps({
  mode: { type: String, default: 'down' },
  /** 倒计时用：截止时刻（秒级时间戳）。<=0 表示无倒计时 */
  deadline: { type: Number, default: 0 },
  /** 正计时用：起始时刻（秒级时间戳） */
  startAt: { type: Number, default: 0 },
  /** 是否启用计时（false 时按 fallbackValue 静态显示） */
  running: { type: Boolean, default: false },
  /** 正计时上限（秒），0 表示不限制 */
  max: { type: Number, default: 0 },
  /** 非运行状态下的静态显示值（秒） */
  fallbackValue: { type: Number, default: 0 },
});

const now = ref(Date.now());
let timer = null;

const stop = () => {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
};

const start = () => {
  stop();
  // 仅在本组件确实需要走秒时才开自己的定时器；
  // 用 1 秒间隔但实际显示精度也是秒，开销极小（只改一个 ref）。
  timer = setInterval(() => {
    now.value = Date.now();
  }, 1000);
};

// 始终运行（running 为 false 时不会读 now，computed 会走 fallback 分支，
// 但仍需保证从 false→true 时 now 是新鲜的）
start();
onUnmounted(stop);

const seconds = computed(() => {
  if (!props.running) {
    return Math.max(0, Math.floor(Number(props.fallbackValue) || 0));
  }
  const nowSec = Math.floor(now.value / 1000);
  if (props.mode === 'up') {
    const base = Math.floor(Number(props.startAt) || 0);
    if (!base) return Math.max(0, Math.floor(Number(props.fallbackValue) || 0));
    const up = Math.max(0, nowSec - base);
    const cap = Number(props.max) || 0;
    return cap > 0 ? Math.min(up, cap) : up;
  }
  const dl = Math.floor(Number(props.deadline) || 0);
  if (!dl) return Math.max(0, Math.floor(Number(props.fallbackValue) || 0));
  return Math.max(0, dl - nowSec);
});

const text = computed(() => {
  const total = seconds.value;
  if (total <= 0) return '00:00:00';
  const h = Math.floor(total / 3600).toString().padStart(2, '0');
  const m = Math.floor((total % 3600) / 60).toString().padStart(2, '0');
  const s = (total % 60).toString().padStart(2, '0');
  return `${h}:${m}:${s}`;
});
</script>

<style scoped>
.countdown-text {
  font-variant-numeric: tabular-nums;
}
</style>
