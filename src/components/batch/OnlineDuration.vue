<template>{{ text }}</template>

<script setup>
import { computed, onUnmounted, ref } from "vue";

const props = defineProps({
  since: { type: Number, default: 0 },
});

const now = ref(Date.now());
const timer = setInterval(() => {
  now.value = Date.now();
}, 1000);

onUnmounted(() => clearInterval(timer));

const text = computed(() => {
  const ms = Math.max(0, now.value - (Number(props.since) || 0));
  const total = Math.floor(ms / 1000);
  const hh = Math.floor(total / 3600);
  const mm = Math.floor((total % 3600) / 60);
  const ss = total % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return hh > 0 ? `${hh}:${pad(mm)}:${pad(ss)}` : `${mm}:${pad(ss)}`;
});
</script>
