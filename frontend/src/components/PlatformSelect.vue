<!-- 功能说明：平台统一外观的可键盘操作下拉选择，避免浏览器原生弹层破坏工作台视觉。 -->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import { ChevronDown } from "@lucide/vue";
const props = defineProps<{
  modelValue: string | boolean;
  options: { value: string | boolean; label: string; disabled?: boolean }[];
  disabled?: boolean;
  label: string;
}>();
const emit = defineEmits<{ "update:modelValue": [value: string | boolean] }>();
const opened = ref(false);
const root = ref<HTMLElement>();
const menu = ref<HTMLElement>();
const menuStyle = ref<Record<string, string>>({});
const selected = computed(() => props.options.find((option) => option.value === props.modelValue));
function closeOutside(event: PointerEvent) {
  if (!root.value?.contains(event.target as Node) && !menu.value?.contains(event.target as Node)) opened.value = false;
}
document.addEventListener("pointerdown", closeOutside);
onBeforeUnmount(() => document.removeEventListener("pointerdown", closeOutside));
function choose(value: string | boolean) {
  emit("update:modelValue", value);
  opened.value = false;
  root.value?.querySelector<HTMLButtonElement>(".platform-select-trigger")?.focus();
}
function toggle() {
  if (props.disabled) return;
  opened.value = !opened.value;
  if (!opened.value || !root.value) return;
  const rect = root.value.getBoundingClientRect();
  const height = props.options.length * 34 + 8;
  menuStyle.value = { left: `${rect.left}px`, top: `${rect.bottom + height > innerHeight ? rect.top - height - 4 : rect.bottom + 4}px`, minWidth: `${rect.width}px` };
}
</script>
<template>
  <div ref="root" class="platform-select">
    <button
      type="button"
      class="platform-select-trigger"
      :disabled="disabled"
      :aria-label="label"
      aria-haspopup="listbox"
      :aria-expanded="opened"
      @click="toggle"
      @keydown.esc="opened = false"
    >
      <span>{{ selected?.label || "请选择" }}</span><ChevronDown :size="13" />
    </button>
    <Teleport to="body"><Transition name="panel"><div v-if="opened" ref="menu" class="platform-select-menu" role="listbox" :aria-label="label" :style="menuStyle" @keydown.esc="opened = false">
      <button
        v-for="option in options"
        :key="String(option.value)"
        type="button"
        role="option"
        :aria-selected="modelValue === option.value"
        :disabled="option.disabled"
        @click="choose(option.value)"
      >{{ option.label }}</button>
    </div></Transition></Teleport>
  </div>
</template>
<style scoped>
.platform-select { position: relative; width: 155px; max-width: 100%; min-width: 0; }
.platform-select-trigger { width: 100%; min-height: 29px; padding: 5px 8px; display: flex; align-items: center; justify-content: space-between; gap: 5px; text-align: left; border: 1px solid #c8c2b580; border-radius: 7px; background: #ffffffa8; color: #383a38; font-size: 11px; }
.platform-select-trigger span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.platform-select-trigger:disabled { opacity: .55; }
.platform-select-menu { position: fixed; z-index: 1000; width: max-content; max-width: min(250px, 80vw); padding: 4px; border: 1px solid #cbc4b5; border-radius: 9px; background: #f4f1e9; box-shadow: 0 12px 25px #665b4829; }
.platform-select-menu button { display: block; width: 100%; padding: 8px 9px; border: 0; border-radius: 6px; text-align: left; background: transparent; color: #3e4140; white-space: nowrap; font-size: 11px; }
.platform-select-menu button:hover, .platform-select-menu button[aria-selected="true"] { background: #dde2d4; color: #445f49; }
.platform-select-menu button:disabled { opacity: .45; cursor: not-allowed; }
.platform-select-trigger:focus-visible, .platform-select-menu button:focus-visible { outline: 2px solid #6c906d; }
</style>
