<template>
  <div ref="rootRef" class="lazy-mount">
    <slot v-if="mounted" />
    <div v-else class="lazy-mount-placeholder" :style="{ minHeight: placeholderHeight }" />
  </div>
</template>

<script setup>
import { onMounted, onUnmounted, ref } from "vue";

/**
 * 可视区懒挂载容器。
 *
 * 批量日常页的账号卡片（TokenCard）体量很大：内部有大量子组件、监听器
 * 以及各自的定时器，一次性全量挂载是页面卡顿的主要原因。
 * 使用本组件包一层后，只有进入（或接近）视口的卡片才会真正挂载。
 *
 * 说明：一旦挂载就不再卸载，避免滚动时反复挂载/卸载造成状态丢失与布局抖动。
 */
const props = defineProps({
  // 提前挂载的边距，越大滚动越平滑，但首屏挂载的卡片更多
  rootMargin: { type: String, default: "800px 0px 800px 0px" },
  // 挂载前占位高度，保持滚动条与网格布局稳定
  placeholderHeight: { type: String, default: "360px" },
  // 立即挂载（例如首屏优先渲染的几张卡片）
  eager: { type: Boolean, default: false },
});

const rootRef = ref(null);
const mounted = ref(props.eager);
let observer = null;

const stopObserve = () => {
  if (observer) {
    observer.disconnect();
    observer = null;
  }
};

onMounted(() => {
  if (mounted.value) return;
  // 环境不支持 IntersectionObserver 时直接挂载，保证功能可用
  if (typeof IntersectionObserver === "undefined") {
    mounted.value = true;
    return;
  }
  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        mounted.value = true;
        stopObserve();
      }
    },
    { rootMargin: props.rootMargin },
  );
  observer.observe(rootRef.value);
});

onUnmounted(stopObserve);
</script>

<style scoped>
.lazy-mount {
  width: 100%;
}

.lazy-mount-placeholder {
  width: 100%;
  border-radius: 8px;
  background: rgba(128, 128, 128, 0.04);
}
</style>
