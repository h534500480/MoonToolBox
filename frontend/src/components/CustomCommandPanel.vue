<!-- 功能说明：定位右侧自定义指令列表，提供搜索、执行和跟随指针的排序预览。 -->
<script setup lang="ts">
import LogOutput from "./LogOutput.vue";
import HelpHint from "./HelpHint.vue";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { GripVertical, Pencil, Plus, TerminalSquare, Trash2, Settings2, Play, Square, ChevronDown, ChevronUp } from "@lucide/vue";
import type { CustomCommand } from "../lib/customCommands";
import type { RemoteCommandJob } from "../composables/useCustomCommands";

const props = defineProps<{
  items: CustomCommand[];
  ready: boolean;
  jobs: Record<string, RemoteCommandJob>;
  now: number;
  feedback: string;
}>();
const emit = defineEmits<{
  add: []; edit: [id: string]; remove: [id: string]; execute: [id: string];
  settings: []; stop: [id: string]; input: [id: string, text: string];
  reorder: [ids: string[]];
}>();
const query = ref("");
const inputDraft = ref<Record<string, string>>({});
const collapsedTerminals = ref<Record<string, boolean>>({});
const listElement = ref<HTMLElement | null>(null);
const visibleItems = computed(() => props.items.filter(item =>
  `${item.name} ${item.description} ${item.command}`.toLowerCase().includes(query.value.trim().toLowerCase())));
const draggingId = ref<string | null>(null);
const insertIndex = ref(0);
const ghostX = ref(0);
const ghostY = ref(0);
const ghostWidth = ref(0);
let pointerOffsetX = 0;
let pointerOffsetY = 0;
let dragStartY = 0;
let activePointerId: number | null = null;
const draggedItem = computed(() => props.items.find(item => item.id === draggingId.value) || null);
const arrangedRows = computed(() => {
  const rows: ({ kind: "item"; command: CustomCommand } | { kind: "placeholder"; id: string })[] =
    visibleItems.value.filter(item => item.id !== draggingId.value).map(command => ({ kind: "item", command }));
  if (draggingId.value) rows.splice(insertIndex.value, 0, { kind: "placeholder", id: "drag-placeholder" });
  return rows;
});

/** 手柄拖拽只移动列表的视觉占位，松开时才写入持久化顺序。 */
function startDrag(event: PointerEvent, command: CustomCommand) {
  if (event.button !== 0 || visibleItems.value.length < 2) return;
  const row = (event.currentTarget as HTMLElement).closest<HTMLElement>(".custom-command-row");
  if (!row) return;
  const rect = row.getBoundingClientRect();
  draggingId.value = command.id;
  insertIndex.value = visibleItems.value.findIndex(item => item.id === command.id);
  pointerOffsetX = event.clientX - rect.left;
  pointerOffsetY = event.clientY - rect.top;
  dragStartY = event.clientY;
  ghostX.value = rect.left;
  ghostY.value = rect.top;
  ghostWidth.value = rect.width;
  activePointerId = event.pointerId;
  listElement.value?.setPointerCapture(event.pointerId);
  window.addEventListener("pointermove", moveDrag);
  window.addEventListener("pointerup", finishDrag);
  window.addEventListener("pointercancel", cancelDrag);
  event.preventDefault();
}

function moveDrag(event: PointerEvent) {
  if (!draggingId.value || event.pointerId !== activePointerId) return;
  ghostX.value = event.clientX - pointerOffsetX;
  ghostY.value = event.clientY - pointerOffsetY;
  const container = listElement.value;
  if (!container) return;
  const bounds = container.getBoundingClientRect();
  if (event.clientY < bounds.top + 28) container.scrollTop -= 10;
  if (event.clientY > bounds.bottom - 28) container.scrollTop += 10;
  const rows = [...container.querySelectorAll<HTMLElement>(".custom-command-row[data-command-id]")];
  insertIndex.value = rows.filter(row => event.clientY > row.getBoundingClientRect().top + row.offsetHeight / 2).length;
}

function releaseDrag() {
  if (activePointerId !== null && listElement.value?.hasPointerCapture(activePointerId))
    listElement.value.releasePointerCapture(activePointerId);
  window.removeEventListener("pointermove", moveDrag);
  window.removeEventListener("pointerup", finishDrag);
  window.removeEventListener("pointercancel", cancelDrag);
  draggingId.value = null;
  activePointerId = null;
}

function finishDrag(event: PointerEvent) {
  if (!draggingId.value || event.pointerId !== activePointerId) return;
  const id = draggingId.value;
  const changed = Math.abs(event.clientY - dragStartY) > 3;
  const ids = visibleItems.value.filter(item => item.id !== id).map(item => item.id);
  ids.splice(insertIndex.value, 0, id);
  releaseDrag();
  if (changed) emit("reorder", ids);
}
function cancelDrag(event: PointerEvent) {
  if (event.pointerId === activePointerId) releaseDrag();
}
function moveByKeyboard(id: string, offset: number) {
  const ids = visibleItems.value.map(item => item.id);
  const from = ids.indexOf(id);
  const to = from + offset;
  if (to < 0 || to >= ids.length) return;
  ids.splice(to, 0, ids.splice(from, 1)[0]);
  emit("reorder", ids);
}
function askRemove(command: CustomCommand) {
  if (window.confirm(`删除自定义按钮“${command.name}”？`)) emit("remove", command.id);
}
function isActive(job: RemoteCommandJob | undefined) {
  return job && ["connecting", "running", "stopping"].includes(job.status);
}
function elapsed(job: RemoteCommandJob) {
  const seconds = Math.max(0, Math.floor((props.now - job.startedAt) / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}
function submitInput(id: string) {
  const value = inputDraft.value[id] || "";
  if (!value) return;
  emit("input", id, value);
  inputDraft.value[id] = "";
}
function requestExecute(id: string) {
  collapsedTerminals.value[id] = false;
  emit("execute", id);
}
watch(() => props.jobs, jobs => {
  for (const [id, job] of Object.entries(jobs)) {
    if (!job.terminalVisible) delete inputDraft.value[id];
  }
  for (const id of Object.keys(collapsedTerminals.value)) {
    if (jobs[id]) continue;
    delete collapsedTerminals.value[id];
  }
}, { immediate: true });
onBeforeUnmount(releaseDrag);
</script>

<template>
  <aside class="glass-panel topics-drawer custom-command-panel">
    <header class="custom-command-header">
      <TerminalSquare :size="14" /><strong>自定义指令<HelpHint label="自定义指令" text="在平台设置中配置远程连接，点击新增创建指令。每条命令独立执行，关闭页面或面板会中断仍在运行的命令。" /></strong>
      <span class="glass-chip">{{ items.length }}</span>
      <button type="button" class="custom-command-settings" title="平台设置 · 远程命令连接" aria-label="平台设置 · 远程命令连接" @click="emit('settings')"><Settings2 :size="14" /></button>
      <button type="button" class="custom-command-add" @click="emit('add')"><Plus :size="14" />新增</button>
    </header>
    <input v-model="query" class="text-field topic-search" placeholder="搜索指令…" aria-label="搜索自定义指令" />
    <div ref="listElement" class="custom-command-list" role="list">
      <TransitionGroup name="custom-command-shift">
        <div v-for="row in arrangedRows" :key="row.kind === 'item' ? row.command.id : row.id"
          class="custom-command-row" :class="{ placeholder: row.kind === 'placeholder' }"
          :data-command-id="row.kind === 'item' ? row.command.id : undefined" role="listitem">
          <template v-if="row.kind === 'item'">
            <button type="button" class="custom-command-grip" title="拖动排序；方向键上下移动"
              :aria-label="`调整 ${row.command.name} 的顺序`"
              @pointerdown="startDrag($event, row.command)"
              @keydown.up.prevent="moveByKeyboard(row.command.id, -1)"
              @keydown.down.prevent="moveByKeyboard(row.command.id, 1)"><GripVertical :size="15" /></button>
            <button type="button" class="custom-command-run" :disabled="!!isActive(jobs[row.command.id])"
              :title="`在目标机执行：${row.command.command}`"
              @click="requestExecute(row.command.id)">
              <strong>{{ row.command.name }}</strong>
              <small>{{ row.command.description || row.command.command }}</small>
            </button>
            <span v-if="jobs[row.command.id]" class="custom-command-job-status" :class="jobs[row.command.id].status">
              {{ jobs[row.command.id].status === 'running' ? `执行中 ${elapsed(jobs[row.command.id])}` : jobs[row.command.id].message }}
            </span>
            <button v-if="isActive(jobs[row.command.id])" type="button" class="custom-command-stop" :aria-label="`中断 ${row.command.name}`"
              @click="emit('stop', row.command.id)"><Square :size="10" />中断</button>
            <button v-else type="button" class="custom-command-execute-icon" :aria-label="`执行 ${row.command.name}`"
              @click="requestExecute(row.command.id)"><Play :size="12" /></button>
            <div class="custom-command-actions">
              <button type="button" :aria-label="`编辑 ${row.command.name}`" title="编辑" @click="emit('edit', row.command.id)"><Pencil :size="13" /></button>
              <button type="button" :aria-label="`删除 ${row.command.name}`" title="删除" @click="askRemove(row.command)"><Trash2 :size="13" /></button>
            </div>
            <Transition name="panel"><div v-if="jobs[row.command.id]?.terminalVisible" class="custom-command-terminal">
              <div class="custom-command-terminal-head">
                <span>{{ collapsedTerminals[row.command.id] ? '终端输出已收起' : '终端输出' }}</span>
                <button type="button" class="custom-command-terminal-toggle"
                  :aria-label="`${collapsedTerminals[row.command.id] ? '展开' : '收起'} ${row.command.name} 的终端输出`"
                  :aria-expanded="!collapsedTerminals[row.command.id]"
                  :aria-controls="`command-terminal-body-${row.command.id}`"
                  @click="collapsedTerminals[row.command.id] = !collapsedTerminals[row.command.id]">
                  <ChevronDown v-if="collapsedTerminals[row.command.id]" :size="14" />
                  <ChevronUp v-else :size="14" />
                </button>
              </div>
              <Transition name="panel"><div v-show="!collapsedTerminals[row.command.id]" :id="`command-terminal-body-${row.command.id}`">
                <LogOutput :label="row.command.name + '终端输出'" :text="jobs[row.command.id].output || (isActive(jobs[row.command.id]) ? '等待远端输出…' : jobs[row.command.id].message)" follow />
                <form v-if="jobs[row.command.id].status === 'running'" @submit.prevent="submitInput(row.command.id)">
                  <span class="custom-command-prompt" aria-hidden="true">›</span>
                  <input v-model="inputDraft[row.command.id]" type="password" autocomplete="off" aria-label="向远程终端输入内容" placeholder="输入远端提示内容，回车发送" />
                  <button type="submit">发送</button>
                </form>
              </div></Transition>
            </div></Transition>
          </template>
        </div>
      </TransitionGroup>
      <p v-if="!visibleItems.length" class="custom-command-empty">{{ items.length ? '没有匹配的指令' : '暂无自定义指令' }}</p>
    </div>
    <small v-if="feedback || !ready" class="custom-command-feedback" role="status">{{ feedback || '远程命令连接未配置' }}</small>
    <Teleport to="body">
      <div v-if="draggedItem" class="custom-command-row custom-command-ghost"
        :style="{ left: `${ghostX}px`, top: `${ghostY}px`, width: `${ghostWidth}px` }" aria-hidden="true">
        <span class="custom-command-grip"><GripVertical :size="15" /></span>
        <span class="custom-command-run"><strong>{{ draggedItem.name }}</strong><small>{{ draggedItem.description || draggedItem.command }}</small></span>
      </div>
    </Teleport>
  </aside>
</template>

<style scoped>
.custom-command-panel { gap: 0; }
.custom-command-header { display: flex; align-items: center; gap: 5px; min-height: 28px; }
.custom-command-header strong { white-space: nowrap; }
.custom-command-add { margin-left: auto; display: inline-flex; align-items: center; gap: 2px; padding: 5px 7px; font-size: 10px; white-space: nowrap; }
.custom-command-settings { margin-left: auto; display: grid; place-items: center; padding: 5px; }
.custom-command-settings + .custom-command-add { margin-left: 0; }
.custom-command-list { overflow-y: auto; overflow-x: hidden; flex: 1; min-height: 0; padding: 2px; }
.custom-command-row { display: flex; align-items: center; flex-wrap: wrap; min-height: 56px; margin: 4px 0; padding: 3px 5px; border: 1px solid rgba(255,255,255,.45); border-radius: 11px; background: rgba(255,255,255,.31); }
.custom-command-row:hover { background: rgba(255,255,255,.51); }
.custom-command-row.placeholder { border: 1px dashed rgba(194,122,59,.55); background: rgba(223,162,102,.12); }
.custom-command-grip { flex: 0 0 20px; display: grid; place-items: center; border: 0; padding: 0; color: #92938d; background: transparent; cursor: grab; touch-action: none; }
.custom-command-grip:active { cursor: grabbing; }
.custom-command-run { flex: 1; min-width: 0; text-align: left; display: grid; gap: 3px; padding: 5px 3px; border: 0; background: transparent; color: #30363a; }
.custom-command-run:hover:not(:disabled) strong { color: #b66b31; }
.custom-command-run:disabled { opacity: .57; cursor: not-allowed; }
.custom-command-run strong, .custom-command-run small { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.custom-command-run strong { font-size: 11px; }
.custom-command-run small { font-size: 9px; color: #77736c; }
.custom-command-job-status { max-width: 36%; overflow: hidden; text-overflow: ellipsis; font-size: 9px; white-space: nowrap; color: #8b6a4c; }
.custom-command-job-status.done { color: #4b865f; }
.custom-command-job-status.error { color: #b2574e; }
.custom-command-stop, .custom-command-execute-icon { display: inline-flex; align-items: center; gap: 2px; padding: 4px; font-size: 9px; }
.custom-command-terminal { flex: 0 0 calc(100% - 20px); margin: 3px 0 4px 20px; min-width: 0; overflow: hidden; border-radius: 7px; background: #22252a; color: #e5e9e7; }
.custom-command-terminal-head { min-height: 24px; display: flex; align-items: center; justify-content: space-between; gap: 5px; padding: 3px 5px 3px 8px; color: #b8c0bd; font: 9px Consolas, monospace; }
.custom-command-terminal-toggle { width: 20px; height: 20px; display: grid; place-items: center; flex: 0 0 auto; padding: 0; border: 0; border-radius: 4px; background: transparent; color: #c8cfcb; }
.custom-command-terminal-toggle:hover, .custom-command-terminal-toggle:focus-visible { background: #ffffff20; color: #fff; }
.custom-command-terminal pre { background: transparent; border: 0; max-height: 135px; overflow: auto; margin: 0; padding: 8px; color: inherit; font: 10px/1.45 Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
.custom-command-terminal form { display: flex; align-items: center; gap: 5px; margin: 0 8px 7px; padding-top: 6px; border-top: 1px solid #ffffff24; }
.custom-command-prompt { color: #8bd6a1; font: 14px Consolas, monospace; }
.custom-command-terminal input { min-width: 0; flex: 1; padding: 4px 2px; border: 0; outline: none; background: transparent; color: #e5e9e7; font: 10px Consolas, monospace; }
.custom-command-terminal input::placeholder { color: #a4aca9; }
.custom-command-terminal button { padding: 3px 5px; border: 1px solid #ffffff38; border-radius: 5px; background: #ffffff14; color: #e5e9e7; font-size: 9px; }
.custom-command-actions { display: flex; gap: 2px; opacity: 0; }
.custom-command-row:hover .custom-command-actions, .custom-command-row:focus-within .custom-command-actions { opacity: 1; }
.custom-command-actions button { width: 23px; height: 23px; display: grid; place-items: center; padding: 0; }
.custom-command-empty { margin: 22px 4px; text-align: center; color: #77736c; font-size: 10px; }
.custom-command-feedback { display: block; margin-top: 8px; line-height: 1.4; color: #77736c; font-size: 9px; overflow-wrap: anywhere; }
.custom-command-ghost { position: fixed; z-index: 9999; margin: 0; pointer-events: none; box-shadow: 0 12px 26px rgba(50,45,36,.2); background: rgba(246,243,235,.95); }
.custom-command-shift-move { transition: transform 140ms ease; }
@media (hover: none) { .custom-command-actions { opacity: 1; } }
</style>
