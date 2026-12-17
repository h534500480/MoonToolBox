<!-- 功能说明：从主视图当前可见点云拾取真实三维参考点及边界，提交可撤销的地表修补。 -->
<script setup lang="ts">
import HelpHint from "./HelpHint.vue";
import { computed, reactive, ref, watch, onUnmounted, type UnwrapNestedRefs } from "vue";
import type { MappingController } from "../composables/useMapping";
import type { FilterSpec, SurfaceRepairSpec } from "../lib/mapping/model";
import PlatformSelect from "./PlatformSelect.vue";
const props = defineProps<{ controller: UnwrapNestedRefs<MappingController>; cropActive: boolean }>();
const emit = defineEmits<{ select: [target: "reference" | "boundary" | "exclusion"] }>();
const method = ref<"fit" | "quad">("fit");
const options = reactive({ spacing: .03, tolerance: .025, radius: .3 });
const reference = ref<SurfaceRepairSpec["reference"]>();
const corners = ref<number[][]>([]);
const exclusions = ref<number[][][]>([]);
const drawing = ref<"reference" | "boundary" | "exclusion" | null>(null);
const error = ref("");
const stale = ref(false);
const planFile = ref<HTMLInputElement>();
watch(() => [corners.value, exclusions.value, method.value], () => {
  props.controller.repairDraft = { corners: corners.value.map(p => [...p]),
    exclusions: exclusions.value.map(p => p.map(v => [...v])),
    height: corners.value.length ? corners.value.reduce((sum, p) => sum + p[2], 0) / corners.value.length : 0,
    method: method.value };
}, { deep: true });
onUnmounted(() => { props.controller.repairDraft = null; });
const ready = computed(() => props.controller.offlineReady && !props.controller.running && !props.controller.busy);
const controlsLocked = computed(() => !ready.value || props.cropActive);
const signature = computed(() => props.controller.pctSession
  ? `${props.controller.pctSession}:${props.controller.pctEditCategory}`
  : props.controller.offlineSession);
watch(signature, () => { reference.value = undefined; corners.value = []; exclusions.value = []; drawing.value = null; stale.value = false; });
watch(() => props.controller.snapshot, (next, previous) => {
  if (previous && next && !next.preview && (next.undo !== previous.undo || next.redo !== previous.redo)) {
    reference.value = undefined;
    stale.value = true;
  }
});
function start(target: NonNullable<typeof drawing.value>) {
  error.value = "";
  drawing.value = target;
  emit("select", target);
}
/** 修补选区只接受可见点云的实测 XYZ，不再从屏幕射线投影虚构高度。 */
function acceptCloudSelection(points: number[][]) {
  if (!drawing.value) return;
  const target = drawing.value;
  drawing.value = null;
  try {
    if (points.length < (target === "reference" ? 1 : 3) || points.length > 64 || points.some(p => p.length !== 3 || p.some(v => !Number.isFinite(v))))
      throw Error(target === "reference" ? "请在当前可见点云上至少选择一个有效参考点" : "请在当前可见点云上选择至少三个有效边界点");
    if (target === "reference") {
      if (points.length > 16) throw Error("参考点最多 16 个，请沿目标地表分散选点");
      reference.value = { samples: points.map(p => [...p]) };
      stale.value = false;
      return;
    }
    if (target === "exclusion") {
      if (exclusions.value.length >= 16) throw Error("排除区最多 16 个");
      exclusions.value.push(points.map(p => p.slice(0, 2)));
    } else {
      if (method.value === "quad" && points.length !== 4) throw Error("四角补全请按周向恰好选择四个实测点");
      corners.value = points.map(p => [...p]);
    }
  } catch (e) { error.value = (e as Error).message; }
}
function acceptSelection(_spec: FilterSpec): boolean {
  if (!drawing.value) return false;
  drawing.value = null;
  error.value = "修补选区需要点击可见点云，请重新选点";
  return true;
}
function reportPointMiss() { error.value = "该位置没有可见点云，请点击点云上的实测点；可调整视角或放大后重试"; }
/** 坐标轴操作只修改修补草稿，正式 PCD 须经预览与确认才会改变。 */
function moveVertex(target: "boundary" | "exclusion", region: number, index: number, position: [number, number, number]) {
  if (!ready.value || props.cropActive || position.some(value => !Number.isFinite(value) || Math.abs(value) > 1e6)) return;
  if (target === "boundary") {
    const vertex = corners.value[index];
    if (!vertex) return;
    vertex[0] = position[0];
    vertex[1] = position[1];
    if (method.value === "quad") vertex[2] = position[2];
  } else {
    const vertex = exclusions.value[region]?.[index];
    if (!vertex) return;
    vertex[0] = position[0];
    vertex[1] = position[1];
  }
  error.value = "";
}
/** 请求后端预览；不在浏览器抽样点上拟合，不自动生成其他导航地图。 */
function preview() {
  error.value = "";
  if (corners.value.length < 3) { error.value = "请先圈定补全边界"; return; }
  if (method.value === "fit" && (!reference.value || stale.value)) { error.value = "请重新圈选当前点云中的参考地表"; return; }
  props.controller.preview({ kind: "surfaceRepair", method: method.value,
    boundary: corners.value.map(p => p.slice(0, 2)), corners: corners.value.map(p => [...p]),
    reference: reference.value, exclusions: exclusions.value, spacing: options.spacing,
    tolerance: options.tolerance, referenceRadius: options.radius });
}
/** 导出几何方案供后续同坐标系地图重复使用，不包含点云数据。 */
function savePlan() {
  const data = { version: 1, frame: props.controller.config.frame, method: method.value,
    options: { ...options }, reference: reference.value, corners: corners.value, exclusions: exclusions.value };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = document.createElement("a"); a.href = url; a.download = "surface-repair.json"; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
/** 旧方案兼容读取几何，但参考点必须在当前点云重新拾取，避免跨地图误修补。 */
async function loadPlan(event: Event) {
  const input = event.target as HTMLInputElement;
  try {
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 262144) throw Error("方案文件超过 256 KB");
    const data = JSON.parse(await file.text());
    const vertices = (value: unknown, dimensions: number, max: number) => Array.isArray(value) && value.length <= max && value.every(p =>
      Array.isArray(p) && p.length === dimensions && p.every(v => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 1e6));
    if (data.version !== 1 || !["fit", "quad"].includes(data.method) || data.frame !== props.controller.config.frame)
      throw Error("方案版本、方式或坐标系不匹配");
    if (!vertices(data.corners, 3, 64) || data.corners.length < 3 ||
      !Array.isArray(data.exclusions) || data.exclusions.length > 16 || !data.exclusions.every((p: unknown) => vertices(p, 2, 64)))
      throw Error("方案边界或排除区无效");
    if (!data.options || !["spacing", "tolerance"].every(k => typeof data.options[k] === "number" && Number.isFinite(data.options[k])))
      throw Error("方案参数无效");
    options.spacing = data.options.spacing;
    options.tolerance = data.options.tolerance;
    options.radius = Number.isFinite(data.options.radius) ? data.options.radius : .3;
    corners.value = data.corners; exclusions.value = data.exclusions; method.value = data.method;
    reference.value = undefined; stale.value = true;
    error.value = "方案已加载，拟合模式请重新圈选参考地表。";
  } catch (e) { error.value = (e as Error).message; }
  finally { input.value = ""; }
}
defineExpose({ acceptSelection, acceptCloudSelection, reportPointMiss, moveVertex, cancelSelection: () => { drawing.value = null; } });
</script>

<template>
  <details open class="surface-repair">
    <summary>地表修补<HelpHint label="地表修补" text="参考点决定“按哪一层地面拟合高度”，边界决定“补到哪里”。墙边、缺口和多层地图中，边界点不一定都属于目标地表，因此分开选。选完后点击顶点显示坐标轴，再调整范围、预览并确认应用。请先导入 PCD/PCT 或结束完整点云归档。浏览器抽样快照不用于地表拟合。预览确认与撤销使用建图底栏；完成后在“导航地图”导出 PCD。青色最多显示 1 万个新增点样本。" /></summary>
    <fieldset>
      <label>修补方式<PlatformSelect :disabled="controlsLocked" v-model="method" label="地表修补方式" :options="[
        { value: 'fit', label: '实测平面拟合延展' }, { value: 'quad', label: '四角曲面补全' },
      ]" /></label>
      <template v-if="method === 'fit'">
        <label>参考点邻域半径（m）<input :disabled="controlsLocked" v-model.number="options.radius" type="number" min=".05" max="2" step=".05" /></label>
        <label>拟合容差（m）<input :disabled="controlsLocked" v-model.number="options.tolerance" type="number" min=".001" max=".1" step=".001" /></label>
        <div class="repair-help-row"><button :disabled="controlsLocked" @click="start('reference')">{{ reference && !stale ? '重新选取参考地表点' : '选取参考地表点' }}</button><HelpHint label="参考地表点" text="直接点击 1～16 个实测点；单点可拟合局部地表，坡面或较大范围建议分散多选。后端从各点三维邻域读取完整点云，至少需要 20 个邻域点、60% 平面内点；不要混选墙体或不同楼层。" /></div>
      </template>
      <div class="repair-help-row"><button :disabled="controlsLocked" @click="start('boundary')">{{ corners.length ? '重新选取补全边界' : '选取补全边界' }}</button><HelpHint label="补全边界" text="左键逐个点击可见点云，沿周向选取边界；点击起点或底部“完成选区”。选完后点击主视图青色边界顶点或红色排除区顶点，选中后拖动坐标轴：X/Y 调整平面位置，四角补全还可沿 Z 调整高度。多层场景先用坐标裁剪隐藏其他层。" /></div>
      <div v-for="(corner, i) in corners" :key="i" class="repair-corner">
        <span>顶点 {{ i + 1 }}</span>
        <label v-for="(axis, k) in ['X', 'Y', 'Z']" :key="axis">{{ axis }}
          <input v-model.number="corner[k]" type="number" step=".01" :disabled="controlsLocked || method === 'fit' && k === 2" />
        </label>
      </div>
      <button :disabled="controlsLocked || !corners.length" @click="start('exclusion')">选取排除区（墙体／空隙）</button>
      <div v-for="(_, i) in exclusions" :key="i">排除区 {{ i + 1 }} <button :disabled="controlsLocked" @click="exclusions.splice(i, 1)">删除</button></div>
      <div><span><label for="repair-spacing">补点间距（m）</label><HelpHint label="补点间距" text="默认 3 cm，单次最多 20 万补点。边界及排除区须为凸多边形；不会补立面、删除墙体或填满楼梯下方。" /></span><input :disabled="controlsLocked" id="repair-spacing" v-model.number="options.spacing" type="number" min=".01" max=".5" step=".01" /></div>
      <button :disabled="controlsLocked" @click="preview">预览修补（青色补点）</button>
      <button :disabled="controlsLocked || !corners.length" @click="savePlan">导出修补方案 JSON</button>
      <input :disabled="controlsLocked" ref="planFile" type="file" accept=".json" hidden @change="loadPlan" />
      <button :disabled="controlsLocked" @click="planFile?.click()">加载修补方案 JSON</button>
    </fieldset>
    <p v-if="drawing && cropActive">正在点选{{ drawing === 'reference' ? '参考地表' : drawing === 'boundary' ? '补全边界' : '排除区' }}</p>
    <p v-if="error" role="alert">{{ error }}</p>
  </details>
</template>

<style scoped>
.repair-help-row, .surface-repair span:has(> .help-hint) { display: flex; align-items: center; gap: 4px; }
.surface-repair p { font-size: 11px; line-height: 1.65; color: #77736c; }
.surface-repair fieldset { display: grid; gap: 8px; min-width: 0; border: 0; padding: 0; margin: 0; }
.surface-repair label { display: grid; gap: 4px; min-width: 0; font-size: 11px; }
.surface-repair input:not([type="file"]) { width: 100%; min-width: 0; box-sizing: border-box; padding: 6px; border: 1px solid #c8c2b580; border-radius: 6px; background: #ffffff60; font-size: 11px; }
.surface-repair button { font-size: 11px; padding: 6px 8px; }
.repair-corner { display: grid; grid-template-columns: 34px repeat(3, minmax(0, 1fr)); gap: 5px; align-items: center; }
</style>
