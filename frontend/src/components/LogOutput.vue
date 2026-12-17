<!-- 有界的任务日志窗口，追加输出时仅在读者停留于末尾时跟随。 -->
<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
const props = defineProps<{ text: string; label: string; follow?: boolean }>();
const viewport = ref<HTMLElement>();
let followTail = true;
let observer: ResizeObserver | undefined;
function trackScroll() {
  const el = viewport.value;
  if (el && el.clientHeight > 0) followTail = el.scrollHeight - el.scrollTop - el.clientHeight < 4;
}
function toEnd() {
  if (viewport.value) viewport.value.scrollTop = viewport.value.scrollHeight;
}
onMounted(() => {
  if (!props.follow || !viewport.value) return;
  toEnd();
  // 位于收起分类或隐藏工作区时无法测量高度，重新显示后再定位到末尾。
  observer = new ResizeObserver(() => { if (followTail) toEnd(); });
  observer.observe(viewport.value);
});
onBeforeUnmount(() => observer?.disconnect());
watch(() => props.text, () => {
  if (!props.follow) return;
  trackScroll();
  if (followTail) void nextTick(toEnd);
});
</script>
<template>
  <pre ref="viewport" class="logs log-output" role="region" :aria-label="label" tabindex="0" @scroll="trackScroll">{{ text }}</pre>
</template>
