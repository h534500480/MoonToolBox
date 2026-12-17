// 将任务实际报告的阶段追加为有界日志，供面板在任务切换时重置并滚动显示。
import { computed, shallowRef, watch } from "vue";

const retainedLines = 160;

/** 同步收集连续状态，避免一次 Vue 更新中的多个阶段被合并。会话变化时独立计数。 */
export function useProgressLog(read: () => string, session?: () => unknown) {
  const lines = shallowRef<string[]>([]);
  watch([read, () => session?.()], ([line, key], previous) => {
    if (key !== previous[1]) lines.value = [];
    if (!line || line === lines.value[lines.value.length - 1]) return;
    lines.value = [...lines.value.slice(1 - retainedLines), line];
  }, { immediate: true, flush: "sync" });
  return computed(() => lines.value.join("\n"));
}
