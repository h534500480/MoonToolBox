<!-- 功能说明：复刻 platform 地图工具页布局，接通参数、预扫描、执行和真实输出预览。 -->
<script setup lang="ts">
import LogOutput from "../components/LogOutput.vue";
import HelpHint from "../components/HelpHint.vue";
import { computed, reactive, ref, watch, onMounted, onBeforeUnmount } from "vue";
import {
  ArrowLeft,
  Map,
  Layers,
  Play,
  RotateCcw,
  Terminal,
  FileText,
  FolderOpen,
} from "@lucide/vue";
import PlatformLauncher from "../components/PlatformLauncher.vue";
import PlatformSelect from "../components/PlatformSelect.vue";
import {
  browsePath,
  fetchPcdTilePreview,
  openLocalPath,
  buildBackendImageUrl,
  pctGenerateRequest,
  cancelPctGenerate,
} from "../api/client";
import type { PctGenerateJob } from "../api/client";
import type { ToolDefinition } from "../types";
const props = defineProps<{
  tool: ToolDefinition;
  loading: boolean;
  summary: string;
  logs: string[];
  resultData: Record<string, any>;
}>();
const emit = defineEmits<{
  run: [values: Record<string, string>];
  clearLogs: [];
}>();
const values = reactive<Record<string, string>>({}),
  feedback = ref(""),
  preview = ref("");
const map = computed(() => props.tool.key === "pcd_map");
const pctJob = ref<PctGenerateJob | null>(null);
const pctBusy = ref(false);
const pctParameterKeys = ["resolution", "slice_dh", "kernel_size", "interval_min", "interval_free",
  "slope_max", "step_max", "standable_ratio", "cost_barrier", "safe_margin", "inflation", "max_grid_cells"];
let pctTimer: ReturnType<typeof setInterval> | null = null;
const groups = computed(() =>
  map.value
    ? [
        { title: "输入输出", keys: ["input_pcd", "output_dir", "base_name"] },
        { title: "高度截取", keys: ["clip_min_z", "clip_max_z"] },
        { title: "可行走层", keys: ["walkable_min_z", "walkable_max_z"] },
        {
          title: "障碍层",
          keys: ["obstacle_min_z", "obstacle_max_z", "obstacle_inflate_radius"],
        },
        {
          title: "地图生成参数",
          keys: [
            "resolution",
            "ground_tolerance",
            "min_points_per_cell",
            "hole_fill_neighbors",
            "overlay_smooth_radius",
          ],
        },
      ]
    : [
        { title: "输入输出", keys: ["input_pcd", "output_dir"] },
        {
          title: "切片参数",
          keys: ["tile_size", "overlap", "format", "zip_output"],
        },
      ],
);
function reset() {
  for (const field of props.tool.fields) values[field.key] = field.value || "";
  feedback.value = "";
  preview.value = "";
}
watch(() => props.tool.key, reset, { immediate: true });
const field = (key: string) => props.tool.fields.find((f) => f.key === key)!;
const pathField = (key: string) => ["input_pcd", "output_dir"].includes(key);
async function browse(key: string) {
  try {
    const result = await browsePath({
      mode: key === "output_dir" ? "open_dir" : "open_file",
      title: field(key).label,
      initial_path: values[key],
    });
    if (result) values[key] = result;
  } catch (e) {
    feedback.value = `文件选择失败：${(e as Error).message}`;
  }
}
async function browseTileDirectory() {
  try {
    const result = await browsePath({ mode: "open_dir", title: "选择 PCD 切片目录", initial_path: values.input_pcd });
    if (result) values.input_pcd = result;
  } catch (e) {
    feedback.value = `目录选择失败：${(e as Error).message}`;
  }
}
/** PCT 生成独立于切片运行结果；轮询后端进程，切页返回时恢复其状态。 */
async function refreshPctJob() {
  try {
    pctJob.value = await pctGenerateRequest("GET");
  } catch (e) {
    feedback.value = `PCT 任务状态读取失败：${(e as Error).message}`;
  }
}
async function generatePct() {
  feedback.value = "";
  if (!values.input_pcd?.trim()) { feedback.value = "请选择 PCD 文件或切片目录"; return; }
  pctBusy.value = true;
  try {
    pctJob.value = await pctGenerateRequest("POST", { ...values });
  } catch (e) {
    feedback.value = `PCT 生成启动失败：${(e as Error).message}`;
  } finally {
    pctBusy.value = false;
  }
}
async function stopPct() {
  if (!pctJob.value?.id) return;
  try {
    pctJob.value = await cancelPctGenerate(pctJob.value.id);
  } catch (e) {
    feedback.value = `PCT 取消失败：${(e as Error).message}`;
  }
}
onMounted(() => {
  if (map.value) return;
  void refreshPctJob();
  pctTimer = setInterval(() => { if (pctJob.value?.status === "running") void refreshPctJob(); }, 1000);
});
onBeforeUnmount(() => { if (pctTimer) clearInterval(pctTimer); });
async function openOutput() {
  try {
    await openLocalPath(values.output_dir || "output_tiles");
  } catch (e) {
    feedback.value = `打开目录失败：${(e as Error).message}`;
  }
}
async function scan() {
  try {
    const p = await fetchPcdTilePreview(values.input_pcd, values.tile_size);
    preview.value = `点数 ${p.point_count}\nX ${p.xmin} ~ ${p.xmax}\nY ${p.ymin} ~ ${p.ymax}\nZ ${p.zmin} ~ ${p.zmax}\n预计切片 ${p.estimated_tiles}`;
  } catch (e) {
    feedback.value = `预扫描失败：${(e as Error).message}`;
  }
}
function submit() {
  feedback.value = "";
  if (!values.input_pcd?.trim()) {
    feedback.value = "请选择输入 PCD";
    return;
  }
  const displayedKeys = new Set(groups.value.flatMap(group => group.keys));
  const numeric = props.tool.fields.filter(
    (f) =>
      displayedKeys.has(f.key) &&
      !pathField(f.key) &&
      !["base_name", "format", "zip_output"].includes(f.key),
  );
  for (const f of numeric)
    if (values[f.key]?.trim() && !Number.isFinite(Number(values[f.key]))) {
      feedback.value = `${f.label}必须为有效数值`;
      return;
    }
  emit("run", { ...values });
}
</script>
<template>
  <main class="tool-page-bg">
    <div class="tool-page-grid" />
    <div class="mapping-content">
      <header class="mapping-top">
        <RouterLink to="/" class="glass icon-button" aria-label="返回测试平台"
          ><ArrowLeft :size="16" /></RouterLink
        ><PlatformLauncher compact /><span>ROBOTICS TEST PLATFORM</span>
      </header>
      <section class="glass-strong mapping-title">
        <span class="mapping-icon"
          ><component :is="map ? Map : Layers" :size="22"
        /></span>
        <div>
          <h1>{{ tool.title }}<HelpHint :label="tool.title" :text="[tool.subtitle, tool.description].filter(Boolean).join(' · ')" /></h1>
        </div>
        <button class="primary-btn" :disabled="loading" @click="submit">
          <Play :size="14" />{{ loading ? "执行中…" : tool.primary_action }}
        </button>
      </section>
      <form @submit.prevent="submit">
        <section
          v-for="group in groups"
          :key="group.title"
          class="glass-strong mapping-group"
        >
          <h2>{{ group.title }}<i /></h2>
          <div class="mapping-fields">
            <label
              v-for="key in group.keys"
              :key="key"
              class="field"
              :class="{ wide: pathField(key) }"
              ><span>{{ field(key).label }}</span>
              <div class="field-row">
                <select
                  v-if="key === 'format' || key === 'zip_output'"
                  v-model="values[key]"
                  class="text-field"
                >
                  <option
                    v-for="value in key === 'format'
                      ? ['ascii', 'binary']
                      : ['false', 'true']"
                    :key="value"
                  >
                    {{ value }}
                  </option></select
                ><input
                  v-else
                  v-model="values[key]"
                  class="text-field"
                  :type="
                    pathField(key) || key === 'base_name' ? 'text' : 'number'
                  "
                  step="any"
                  :placeholder="field(key).placeholder"
                /><button
                  v-if="pathField(key)"
                  type="button"
                  @click="browse(key)"
                >
                  选择
                </button>
              </div></label
            >
          </div>
        </section>
        <div class="mapping-actions">
          <button type="submit" class="primary-btn" :disabled="loading">
            <Play :size="14" />{{
              loading ? "执行中…" : tool.primary_action
            }}</button
          ><button type="button" :disabled="loading" @click="reset">
            <RotateCcw :size="13" />重置参数</button
          ><button v-if="!map" type="button" :disabled="loading" @click="scan">
            预扫描</button
          ><button type="button" @click="openOutput">
            <FolderOpen :size="13" />打开输出目录
          </button>
        </div>
      </form>
      <section v-if="!map" class="glass-strong mapping-group pct-generate-panel">
        <h2><Layers :size="15" />PCT 层析 pickle<HelpHint label="PCT 层析 pickle" text="使用后端内置的 PCT CPU 或 CUDA 层析算法。输入沿用上方 PCD 文件或切片目录；结果写入输出目录的 pct/tomogram.pickle，不修改机器人地图。" /><i /></h2>
        <div class="mapping-actions">
          <button type="button" :disabled="pctJob?.status === 'running'" @click="browseTileDirectory"><FolderOpen :size="13" />选择 PCD 切片目录</button>
        </div>
          <div class="pct-mode-row"><span>{{ field('backend').label }}<HelpHint label="计算模式" text="CPU 模式使用本项目编译的原生层析库；CUDA 模式另需匹配驱动的 CuPy。两种模式均需 NumPy/Open3D，在后端本机生成，不通过 ROS 下发。" /></span><PlatformSelect
            :model-value="values.backend" :disabled="pctJob?.status === 'running'" label="PCT 层析计算模式"
            :options="[{ value: 'cpu', label: 'CPU（默认）' }, { value: 'cuda', label: 'CUDA GPU' }]"
            @update:model-value="values.backend = String($event)" /></div>
        <details class="pct-advanced"><summary>层析参数配置</summary>
          <div class="mapping-fields">
            <label v-for="key in pctParameterKeys" :key="key" class="field"><span>{{ field(key).label }}</span>
              <input v-model="values[key]" class="text-field" type="number" step="any" /></label>
              <template v-if="values.backend === 'cpu'"><label v-for="key in ['cpu_threads', 'cpu_grid_memory_mb']" :key="key" class="field"><span>{{ field(key).label }}</span>
                <input v-model="values[key]" class="text-field" type="number" step="1" /></label></template>
          </div>
        </details>
        <label class="pct-overwrite"><input v-model="values.overwrite_pct" type="checkbox" true-value="true" false-value="false" />覆盖输出目录中已有的 tomogram.pickle</label>
        <div class="mapping-actions"><button class="primary-btn" type="button" :disabled="pctBusy || pctJob?.status === 'running'" @click="generatePct">
          <Play :size="14" />{{ pctBusy ? '启动中…' : '生成 PCT pickle' }}</button>
          <button v-if="pctJob?.status === 'running'" type="button" @click="stopPct">取消生成</button></div>
        <p v-if="pctJob && pctJob.status !== 'idle'" class="feedback" role="status">{{ pctJob.message }}<br />{{ pctJob.output_path }}</p>
        <progress v-if="pctBusy || pctJob?.status === 'running'" class="job-progress" aria-label="正在生成 PCT" />
        <LogOutput v-if="pctJob?.logs.length" label="PCT 生成日志" :text="pctJob.logs.join('\n')" follow />
      </section>
      <p v-if="feedback" class="feedback" role="alert">{{ feedback }}</p>
      <section v-if="preview" class="glass-strong mapping-group">
        <h2>预扫描结果</h2>
        <pre>{{ preview }}</pre>
      </section>
      <section class="glass-strong mapping-group">
        <h2>
          <Terminal :size="14" />运行输出<button
            class="small"
            @click="emit('clearLogs')"
          >
            清空日志
          </button>
        </h2>
        <p v-if="summary">{{ summary }}</p>
        <progress v-if="loading" class="job-progress" aria-label="任务执行中" />
        <LogOutput label="运行输出" :text="logs.length ? logs.join('\n') : '等待执行任务。'" follow />
        <template v-if="map && resultData.pgm_path"
          ><div class="mapping-stats">
            <span
              v-for="key in [
                'width',
                'height',
                'point_count',
                'walkable_cells',
                'obstacle_cells',
                'unknown_cells',
              ]"
              :key="key"
              >{{ key }} <b>{{ resultData[key] }}</b></span
            >
          </div>
          <img
            class="map-preview"
            :src="
              buildBackendImageUrl(
                resultData.preview_path || resultData.color_path,
              )
            "
            alt="生成的地图预览"
          />
          <p
            v-for="key in ['pgm_path', 'yaml_path', 'color_path']"
            :key="key"
            class="output-file"
          >
            <FileText :size="14" />{{ resultData[key] }}
          </p></template
        >
      </section>
    </div>
  </main>
</template>
