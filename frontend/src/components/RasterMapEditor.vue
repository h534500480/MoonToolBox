<!-- 功能说明：只管理离线栅格文件与画笔状态，三维主视图负责显示和坐标拾取。 -->
<script setup lang="ts">
import LogOutput from "./LogOutput.vue";
import { useProgressLog } from "../composables/useProgressLog";
import HelpHint from "./HelpHint.vue";
import { computed, ref, shallowRef, watch } from 'vue';
import {
  decodeMapYaml, decodePgm, encodeRasterPgm, encodeRasterYaml,
  valueForClass, type RasterClass, type RasterDocument, type RasterVisualState,
} from '../lib/mapping/rasterMap';
import PlatformSelect from './PlatformSelect.vue';

interface PixelChange { index: number; before: number; after: number }
const props = defineProps<{ active: boolean }>();
const emit = defineEmits<{ change: [state: RasterVisualState] }>();
const pgmInput = ref<HTMLInputElement>();
const yamlInput = ref<HTMLInputElement>();
const documentMap = shallowRef<RasterDocument | null>(null);
const sourceName = ref('');
const selectedPgmName = ref('');
const selectedYamlName = ref('');
const status = ref('');
const progressLog = useProgressLog(() => status.value);
const importing = ref(false);
const brush = ref<RasterClass>('occupied');
const radius = ref(2);
const editing = ref(false);
const history: PixelChange[][] = [];
const future: PixelChange[][] = [];
const historyVersion = ref(0);
let pixelRevision = 0;
const stroke = new Map<number, PixelChange>();
let lastCell: [number, number] | null = null;
const canUndo = computed(() => historyVersion.value >= 0 && history.length > 0);
const canRedo = computed(() => historyVersion.value >= 0 && future.length > 0);
const metadataSummary = computed(() => {
  const doc = documentMap.value;
  return doc ? `${doc.width}×${doc.height} 格 · ${doc.metadata.resolution} m/格 · 原点 ${doc.metadata.origin.join(', ')}` : '';
});

function publish(dirty?: [number, number, number, number], pixelsChanged = false) {
  if (pixelsChanged) pixelRevision++;
  historyVersion.value++;
  emit('change', { document: documentMap.value, revision: historyVersion.value,
    pixelRevision, editing: props.active && editing.value, dirty });
}
watch(() => props.active, active => { if (!active) endStroke(); publish(); });

/** 输入严格限制为一对同名文件；解析完成前不替换现有编辑副本。 */
async function importPair() {
  const pgm = pgmInput.value?.files?.[0];
  const yaml = yamlInput.value?.files?.[0];
  selectedPgmName.value = pgm?.name ?? '';
  selectedYamlName.value = yaml?.name ?? '';
  if (!pgm || !yaml) return;
  importing.value = true;
  status.value = '正在读取 PGM 与 YAML…';
  try {
    const [bytes, yamlText] = await Promise.all([pgm.arrayBuffer(), yaml.text()]);
    const raster = decodePgm(new Uint8Array(bytes));
    const metadata = decodeMapYaml(yamlText, pgm.name);
    documentMap.value = { ...raster, metadata };
    sourceName.value = pgm.name.replace(/\.pgm$/i, '');
    history.length = 0;
    future.length = 0;
    editing.value = false;
    status.value = '已加载到三维主视图；选择画笔并开启绘制。';
    publish();
  } catch (error) {
    status.value = `导入失败：${(error as Error).message}`;
  } finally {
    importing.value = false;
  }
}

function clearMap() {
  endStroke();
  documentMap.value = null;
  editing.value = false;
  sourceName.value = '';
  selectedPgmName.value = '';
  selectedYamlName.value = '';
  history.length = 0;
  future.length = 0;
  if (pgmInput.value) pgmInput.value.value = '';
  if (yamlInput.value) yamlInput.value.value = '';
  status.value = '已清除编辑副本；原始文件没有变化。';
  publish();
}

function setEditing(value: boolean) {
  if (!value) endStroke();
  editing.value = value;
  publish();
}

function paintDisk(x: number, y: number): [number, number, number, number] | null {
  const doc = documentMap.value;
  if (!doc) return null;
  const value = valueForClass(brush.value, doc.metadata);
  const r = Math.max(0, Math.min(30, Math.round(radius.value) || 1) - 1);
  let bounds: [number, number, number, number] | null = null;
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (dx * dx + dy * dy > r * r) continue;
    const px = x + dx, py = y + dy;
    if (px < 0 || py < 0 || px >= doc.width || py >= doc.height) continue;
    const index = py * doc.width + px;
    if (doc.pixels[index] === value) continue;
    const original = stroke.get(index);
    stroke.set(index, { index, before: original?.before ?? doc.pixels[index], after: value });
    doc.pixels[index] = value;
    bounds = bounds ? [Math.min(bounds[0], px), Math.min(bounds[1], py), Math.max(bounds[2], px), Math.max(bounds[3], py)] : [px, py, px, py];
  }
  return bounds;
}

/** 输入由三维主视图射线与地图平面的交点换算为图像行列。 */
function paintCell(x: number, y: number) {
  if (!props.active || !editing.value || !documentMap.value) return;
  const cell: [number, number] = [x, y];
  const start = lastCell ?? cell;
  const steps = Math.max(Math.abs(cell[0] - start[0]), Math.abs(cell[1] - start[1]), 1);
  let bounds: [number, number, number, number] | null = null;
  for (let i = 0; i <= steps; i++) {
    const patch = paintDisk(Math.round(start[0] + (cell[0] - start[0]) * i / steps),
      Math.round(start[1] + (cell[1] - start[1]) * i / steps));
    if (patch) bounds = bounds ? [Math.min(bounds[0], patch[0]), Math.min(bounds[1], patch[1]),
      Math.max(bounds[2], patch[2]), Math.max(bounds[3], patch[3])] : patch;
  }
  lastCell = cell;
  if (bounds) publish(bounds, true);
}
function endStroke() {
  lastCell = null;
  const changes = Array.from(stroke.values()).filter(item => item.before !== item.after);
  stroke.clear();
  if (!changes.length) return;
  history.push(changes);
  if (history.length > 20) history.shift();
  future.length = 0;
  publish();
  status.value = `已修改 ${changes.length.toLocaleString()} 格；请在导出前核对未知区和通行边界。`;
}
function applyChanges(changes: PixelChange[], useAfter: boolean) {
  const doc = documentMap.value;
  if (!doc) return;
  for (const change of changes) doc.pixels[change.index] = useAfter ? change.after : change.before;
  publish(undefined, true);
}
function undo() {
  endStroke();
  const changes = history.pop();
  if (!changes) return;
  future.push(changes);
  applyChanges(changes, false);
}
function redo() {
  endStroke();
  const changes = future.pop();
  if (!changes) return;
  history.push(changes);
  applyChanges(changes, true);
}
function download(name: string, content: Uint8Array | string, type: string) {
  const blob = new Blob([typeof content === 'string' ? content : new Uint8Array(content)], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportPair() {
  const doc = documentMap.value;
  if (!doc) return;
  endStroke();
  const base = sourceName.value.replace(/[^\p{L}\p{N}_-]/gu, '_') || 'edited_map';
  const pgmName = `${base}.pgm`;
  download(pgmName, encodeRasterPgm(doc), 'image/x-portable-graymap');
  download(`${base}.yaml`, encodeRasterYaml(doc, pgmName), 'text/yaml');
  status.value = '已导出 PGM/YAML；请放在同一目录并离线核对后再用于导航。';
}
defineExpose({ paintCell, endStroke });
</script>

<template>
  <div class="raster-editor">
    <div class="raster-file-list" aria-label="离线地图文件">
      <input ref="pgmInput" type="file" accept=".pgm" hidden @change="importPair" />
      <input ref="yamlInput" type="file" accept=".yaml,.yml" hidden @change="importPair" />
      <div class="raster-file-row">
        <span class="raster-file-type">PGM</span>
        <span class="raster-file-name" :class="{ placeholder: !selectedPgmName }" :title="selectedPgmName || '未选择文件'">{{ selectedPgmName || '未选择文件' }}</span>
        <button :disabled="!!documentMap || importing" @click="pgmInput?.click()">选择</button>
      </div>
      <div class="raster-file-row">
        <span class="raster-file-type">YAML</span>
        <span class="raster-file-name" :class="{ placeholder: !selectedYamlName }" :title="selectedYamlName || '未选择文件'">{{ selectedYamlName || '未选择文件' }}</span>
        <button :disabled="!!documentMap || importing" @click="yamlInput?.click()">选择</button>
      </div>
    </div>
    <template v-if="documentMap">
      <div class="raster-summary"><span>{{ metadataSummary }}</span></div>
      <details open><summary>主视图画笔<HelpHint label="主视图画笔" text="浏览相机时可旋转、平移、缩放；绘制模式下左键或单指在地图上涂绘。YAML origin 第三个值是偏航角。空闲画笔会把未知格标为可通行，仅对现场确认过的区域使用。PGM 不包含坡度、坑洞或承重信息。" /></summary>
        <label>操作模式<PlatformSelect :model-value="editing" label="栅格操作模式" :options="[
          { value: false, label: '浏览相机' }, { value: true, label: '绘制栅格' },
        ]" @update:model-value="setEditing(Boolean($event))" /></label>
        <label>标记类型<PlatformSelect v-model="brush" label="栅格标记类型" :options="[
          { value: 'occupied', label: '障碍' }, { value: 'free', label: '空闲' }, { value: 'unknown', label: '未知' },
        ]" /></label>
        <label>画笔半径（格）<input v-model.number="radius" type="number" min="1" max="30" /></label>
      </details>
      <details open><summary>版本与导出</summary>
        <div class="raster-toolbar">
          <button :disabled="!canUndo" @click="undo">撤销</button><button :disabled="!canRedo" @click="redo">重做</button>
          <button @click="exportPair">导出 PGM + YAML</button><button @click="clearMap">清除副本</button>
        </div>
      </details>
    </template>
    <LogOutput v-if="progressLog" label="栅格编辑日志" :text="progressLog" follow />
  </div>
</template>

<style scoped>
.raster-editor { display: grid; gap: 10px; }
.raster-editor p { margin: 0; line-height: 1.65; font-size: 11px; color: #77736c; }
.raster-file-list { display: grid; gap: 8px; }
.raster-file-row { display: grid; grid-template-columns: 34px minmax(0, 1fr) 50px; align-items: center; gap: 7px; }
.raster-file-type { font-size: 11px; color: #555951; font-weight: 600; }
.raster-file-name { display: block; min-width: 0; height: 30px; line-height: 28px; padding: 0 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border: 1px solid #c8c2b580; border-radius: 6px; background: #ffffff60; font-size: 11px; color: #383c38; }
.raster-file-name.placeholder { color: #9c9d99; }
.raster-file-row button { width: 50px; height: 30px; padding: 0 !important; }
.raster-toolbar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.raster-editor button { padding: 6px 8px; font-size: 11px; }
.raster-summary { padding: 10px; border-radius: 10px; background: #fff9; font-size: 11px; line-height: 1.6; color: #454944; }
.raster-editor details { padding: 9px 0; border-bottom: 1px solid #c9c3b780; }
.raster-editor summary { font-size: 12px; font-weight: 600; cursor: pointer; }
.raster-editor label { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin: 9px 0; font-size: 11px; }
.raster-editor input[type=number] { width: 155px; max-width: 100%; padding: 6px; border: 1px solid #c8c2b580; border-radius: 6px; background: #ffffff60; font-size: 11px; }
</style>
