<!-- 标题旁的操作说明，支持鼠标、键盘和触屏，并避开面板滚动裁切。 -->
<script setup lang="ts">
import { nextTick, ref, useId, watch } from "vue";
import { CircleHelp } from "@lucide/vue";

defineProps<{ text: string; label: string }>();
const id = useId();
const trigger = ref<HTMLButtonElement>();
const bubble = ref<HTMLElement>();
const open = ref(false);
const left = ref(0);
const top = ref(0);
let closeTimer: ReturnType<typeof setTimeout> | undefined;

function show() {
  clearTimeout(closeTimer);
  open.value = true;
}
function deferClose() {
  clearTimeout(closeTimer);
  closeTimer = setTimeout(() => {
    if (!trigger.value?.matches(":focus-visible, :hover") && !bubble.value?.matches(":hover")) open.value = false;
  }, 140);
}
/** 提示挂在页面根层，按触发按钮和气泡的实际尺寸选择上下方并限制左右边界。 */
function position() {
  if (!trigger.value || !bubble.value) return;
  const anchor = trigger.value.getBoundingClientRect();
  const bounds = bubble.value.getBoundingClientRect();
  left.value = Math.max(8, Math.min(anchor.left, document.documentElement.clientWidth - bounds.width - 8));
  top.value = anchor.bottom + 6 + bounds.height <= window.innerHeight - 8
    ? anchor.bottom + 6 : Math.max(8, anchor.top - bounds.height - 6);
}
watch(open, (visible, _, cleanup) => {
  if (!visible) return;
  void nextTick(position);
  function outside(event: PointerEvent) {
    const target = event.target as Node;
    if (!trigger.value?.contains(target) && !bubble.value?.contains(target)) open.value = false;
  }
  function escape(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    open.value = false;
  }
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) open.value = false;
  });
  if (trigger.value) observer.observe(trigger.value);
  document.addEventListener("pointerdown", outside, true);
  window.addEventListener("keydown", escape, true);
  document.addEventListener("scroll", position, true);
  window.addEventListener("resize", position);
  cleanup(() => {
    clearTimeout(closeTimer);
    document.removeEventListener("pointerdown", outside, true);
    window.removeEventListener("keydown", escape, true);
    observer.disconnect();
    document.removeEventListener("scroll", position, true);
    window.removeEventListener("resize", position);
  });
});
</script>
<template>
  <button ref="trigger" type="button" class="help-hint" :aria-label="label + '说明'"
    :aria-describedby="open ? id : undefined" @focus="show" @blur="deferClose"
    @pointerenter="$event.pointerType !== 'touch' && show()" @pointerleave="deferClose"
    @click.stop.prevent="show"><CircleHelp :size="15" aria-hidden="true" /></button>
  <Teleport to="body">
    <Transition name="panel">
      <span v-if="open" :id="id" ref="bubble" class="help-bubble" role="tooltip"
        :style="{ left: left + 'px', top: top + 'px' }" @pointerenter="show" @pointerleave="deferClose">{{ text }}</span>
    </Transition>
  </Teleport>
</template>
<style scoped>
button.help-hint {
  display: inline-grid; place-items: center; vertical-align: middle;
  width: 24px; height: 24px; min-height: 24px; padding: 0; margin-inline-start: 3px;
  border: 0; border-radius: 50%; background: transparent; color: #656c62; cursor: help;
}
button.help-hint:hover, button.help-hint:focus-visible { color: #334731; background: #80937722; }
.help-bubble {
  position: fixed; z-index: 2100; width: max-content; max-width: min(32ch, calc(100vw - 16px));
  max-height: calc(100dvh - 16px); overflow: auto; padding: 9px 12px; border-radius: 9px;
  background: #343a34; color: #fffdf6; box-shadow: 0 4px 16px #282b282e;
  font-size: 12px; line-height: 1.6; font-weight: 400; text-align: start; overflow-wrap: anywhere;
}
</style>
