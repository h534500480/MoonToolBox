<!-- 功能说明：建图工作台按接入、图层、点云编辑和导航地图分类；实时任务与冻结快照分离。 -->
<script setup lang="ts">
import { ref, reactive, computed, type UnwrapNestedRefs } from "vue";
import {
  ChevronLeft,
  ChevronRight,
  Radio,
  Layers,
  SlidersHorizontal,
  Map,
  Play,
  Square,
  RotateCcw,
} from "@lucide/vue";
import type { MappingController } from "../composables/useMapping";
import type { FilterSpec, Vec3 } from "../lib/mapping/model";
import PlatformSelect from "./PlatformSelect.vue";
import RasterMapEditor from "./RasterMapEditor.vue";
import type { RasterVisualState } from "../lib/mapping/rasterMap";
const props = defineProps<{
  active: boolean;
  controller: UnwrapNestedRefs<MappingController>;
  cropActive: boolean;
  cropVertices: number;
}>();
const emit = defineEmits<{ focus: []; crop: [active: boolean, inside: boolean]; cropFinish: []; cropUndo: []; rasterChange: [state: RasterVisualState] }>();
const rasterEditor = ref<InstanceType<typeof RasterMapEditor>>();
defineExpose({ paintRasterCell: (x: number, y: number) => rasterEditor.value?.paintCell(x, y),
  endRasterStroke: () => rasterEditor.value?.endStroke() });
const m = computed(() => props.controller);
const section = ref("source"),
  collapsed = ref(false),
  newConfirm = ref(false),
  fileInput = ref<HTMLInputElement>();
const cropInside = ref(true);
const sections = [
  { id: "source", name: "接入与任务", icon: Radio },
  { id: "layers", name: "图层显示", icon: Layers },
  { id: "edit", name: "点云处理", icon: SlidersHorizontal },
  { id: "export", name: "导航地图", icon: Map },
  { id: "raster", name: "栅格编辑", icon: Map },
];
function selectSection(id: string) {
  if (id === "raster" && props.cropActive) emit("crop", false, true);
  section.value = id;
}
const filter = reactive({
  kind: "voxel",
  leaf: 0.2,
  radius: 0.5,
  neighbors: 12,
  sigma: 1.5,
  min: [-10, -10, -1] as Vec3,
  max: [10, 10, 3] as Vec3,
  inside: true,
});
const locked = computed(() => m.value.hasSession || m.value.running);
const editable = computed(
  () => m.value.hasSession && !m.value.running && !m.value.busy,
);
const gridCounts = computed(() => {
  const cells = m.value.snapshot?.grid?.cells;
  if (!cells) return null;
  let free = 0,
    occupied = 0;
  for (const c of cells) {
    if (c === 254) free++;
    else if (c === 0) occupied++;
  }
  return { free, occupied, unknown: cells.length - free - occupied };
});
function previewFilter() {
  let spec: FilterSpec;
  if (filter.kind === "voxel") spec = { kind: "voxel", leaf: filter.leaf };
  else if (filter.kind === "radius")
    spec = {
      kind: "radius",
      radius: filter.radius,
      neighbors: filter.neighbors,
    };
  else if (filter.kind === "sor")
    spec = { kind: "sor", neighbors: filter.neighbors, sigma: filter.sigma };
  else
    spec = {
      kind: "box",
      min: [...filter.min],
      max: [...filter.max],
      inside: filter.inside,
    };
  m.value.preview(spec);
}
function preset(native = false) {
  const prefix = native ? "/lio/" : "/superlio/mapping/";
  Object.assign(m.value.config, {
    cloudTopic: prefix + "cloud_world",
    pathTopic: prefix + "path",
    odomTopic: prefix + "odom",
    frame: "world",
    cloudMode: "scan",
  });
}
async function loadFile(e: Event) {
  const input = e.target as HTMLInputElement;
  if (input.files?.[0]) await m.value.importPcd(input.files[0]);
  input.value = "";
}
</script>
<template>
  <section v-show="active" class="mapping-workspace" aria-label="建图工作台">
    <aside v-show="!collapsed" class="mapping-source-panel glass-strong">
      <header class="mapping-panel-header">
        <div>
          <small>建图工作台</small
          ><strong>{{ sections.find((s) => s.id === section)?.name }}</strong>
        </div>
        <button aria-label="收起建图面板" @click="collapsed = true">
          <ChevronLeft :size="14" />
        </button>
      </header>
      <nav class="mapping-sections" aria-label="建图功能分类">
        <button
          v-for="s in sections"
          :key="s.id"
          :class="{ active: section === s.id }"
          :aria-label="s.name"
          :title="s.name"
          @click="selectSection(s.id)"
        >
          <component :is="s.icon" :size="15" /><span>{{ s.name }}</span>
        </button>
      </nav>
      <div class="mapping-body">
        <template v-if="section === 'source'">
          <div class="mapping-summary">
            <strong>{{ m.status }}</strong
            ><span
              >{{
                m.totalPoints
                  ? m.totalPoints.toLocaleString()
                  : "0"
              }}
              点 · 当前显示 {{ (((m.snapshot?.renderPoints || m.snapshot?.points)?.length || 0) / 3).toLocaleString() }} 点 · {{ m.snapshot?.frames || 0 }} 帧</span
            >
          </div>
          <p>
            接收已运行的建图节点。录包建图时，先在 ROS 主机回放原始 LiDAR /
            IMU，平台接收相同输出话题。
          </p>
          <details open>
            <summary>数据源</summary>
            <fieldset :disabled="locked">
              <div class="row">
                <button @click="preset()">独立建图 SuperLIO</button
                ><button @click="preset(true)">原生 SuperLIO</button>
              </div>
              <label
                >点云 Topic<input v-model.trim="m.config.cloudTopic"
              /></label>
              <label
                >轨迹 Topic · Path<input v-model.trim="m.config.pathTopic"
              /></label>
              <label
                >里程计 Topic · Odometry<input
                  v-model.trim="m.config.odomTopic"
              /></label>
              <label>固定坐标系<input v-model.trim="m.config.frame" /></label>
              <label
                >点云语义<PlatformSelect v-model="m.config.cloudMode" label="点云语义" :disabled="locked" :options="[
                  { value: 'scan', label: '逐帧世界点云 · 累计' },
                  { value: 'map', label: '完整地图 · 替换' },
                ]" /></label
              >
            </fieldset>
            <p>
              独立建图使用 world；cloud_world 是单帧点云，默认自行累计，不是 global_map。PointCloud2 必须已在固定坐标系内；完整地图模式不参与射线清空。
            </p>
            <p>仅保留开始接收后的点云；中途打开无法补回此前扫描。重启建图节点后必须新建任务，不能把两轮 world 直接拼接。</p>
          </details>
          <details>
            <summary>累计与同步</summary>
            <fieldset :disabled="locked">
              <label
                >累计体素 m<input
                  v-model.number="m.config.leaf"
                  type="number"
                  min=".02"
                  step=".01"
              /></label>
              <label
                >实时预览累计上限<input
                  v-model.number="m.config.maxPoints"
                  type="number"
                  min="1000"
                  max="1000000"
              /></label>
              <label
                >时间匹配容差 s<input
                  v-model.number="m.config.syncTolerance"
                  type="number"
                  min="0"
                  max=".1"
                  step=".01"
              /></label>
              <span class="field-title">LiDAR 原点相对里程计姿态的偏移 m</span>
              <div class="triple">
                <label v-for="(axis, i) in ['X', 'Y', 'Z']" :key="axis"
                  >{{ axis
                  }}<input
                    v-model.number="m.config.sensorOffset[i]"
                    type="number"
                    step=".001"
                /></label>
              </div>
            </fieldset>
            <p>
              odom 是 IMU 参考点位姿，不依赖 child_frame_id。偏移沿用此前配置，请核对当前 LiDAR→IMU 外参；话题预设不改此值。其他算法若发布 LiDAR 位姿，应设为 0。
            </p>
          </details>
          <details>
            <summary>完整点云归档</summary>
            <label>实时原始点云独立归档<input v-model="m.archiveRealtime" type="checkbox" :disabled="locked" /></label>
            <p>开启后由本机后端独立订阅同一世界点云话题并顺序写盘；前端点数上限只影响实时预览，结束后从完整归档编辑。若归档连接中断会明确报警，不能视为无损录包。</p>
            <p v-if="m.archiveWarning" role="alert">{{ m.archiveWarning }}</p>
          </details>
          <details>
            <summary>导入离线点云</summary>
            <input
              ref="fileInput"
              type="file"
              accept=".pcd"
              hidden
              @change="loadFile"
            /><button :disabled="locked || m.busy" @click="fileInput?.click()">
              选择 PCD
            </button>
            <button v-if="m.importing || m.imported" @click="m.reset(); fileInput && (fileInput.value = '')">
              {{ m.importing ? '取消导入' : '清除离线点云' }}
            </button>
            <p>
              大文件由本机 C++ 流式处理，浏览器只收取显示样本。后端支持 ASCII、binary；binary_compressed 小文件可回退浏览器（100 MB / 100 万点）。仅保留 XYZ；后端临时文件请在用完后清除。
            </p>
          </details>
          <div class="mapping-notices">
            <template v-if="m.running">
              <span>{{ m.inputStatus.cloud }} · {{ m.inputStatus.odom }}</span>
              <span>{{ m.inputStatus.path }}</span>
            </template>
            <span v-if="m.snapshot?.limited"
              >{{ m.offlineSession ? '实时预览已达点数上限；归档仍独立接收原始点。' : '已达累计点数上限，新体素未保留；导出地图不完整。' }}</span
            ><span v-if="m.dropped"
              >浏览器预览繁忙，跳过 {{ m.dropped }} 帧{{ m.offlineSession ? '；完整归档由独立订阅处理。' : '，导出结果可能不完整。' }}</span
            ><span v-if="m.snapshot?.unsynced"
              >{{ m.snapshot.unsynced }} 帧缺少同步位姿，未清空栅格。</span
            ><span v-if="m.snapshot?.clipped"
              >{{ m.snapshot.clipped }} 条观测超出栅格边界。</span
            >
          </div>
        </template>
        <template v-if="section === 'layers'">
          <button :disabled="!m.snapshot?.points.length" @click="emit('focus')">
            全图取景
          </button>
          <details open>
            <summary>三维图层</summary>
            <label
              ><span>累计点云</span
              ><input v-model="m.view.showCloud" type="checkbox" /></label
            ><label
              ><span>运动轨迹</span
              ><input v-model="m.view.showPath" type="checkbox" /></label
            ><label
              ><span>建图位姿 · IMU 参考点</span
              ><input v-model="m.view.showPose" type="checkbox" /></label
            ><label
              ><span>射线栅格</span
              ><input v-model="m.view.showGrid" type="checkbox" /></label
            ><label
              >点大小 m<input
                v-model.number="m.view.pointSize"
                type="number"
                min=".01"
                max="1"
                step=".01" /></label
            ><label
              >点云颜色<input v-model="m.view.color" type="color"
            /></label>
          </details>
          <details open>
            <summary>大点云显示预算</summary>
            <label>最多显示点数<input v-model.number="m.display.budget" type="number" min="1000" max="300000" step="1000" /></label>
            <label>按相机距离优先显示附近区域<input v-model="m.display.adaptive" type="checkbox" /></label>
            <template v-if="m.display.adaptive">
              <label>近区半径 / 相机距离<input v-model.number="m.display.nearRadiusFactor" type="number" min=".1" max="10" step=".1" /></label>
              <label>近区点数比例<input v-model.number="m.display.nearShare" type="number" min="0" max="1" step=".05" /></label>
            </template>
            <p>相机停止移动后刷新预览；限制只作用于显示，不改变后端原始点或导出。大文件每次刷新需顺序扫描，低性能电脑建议降低显示预算。</p>
          </details>
          <p>
            灰色为未知，绿色为已观测空闲，深色为障碍。切换定位/导航后恢复原有图层。
          </p>
          <div class="mapping-summary">
            <span>轨迹点数</span><strong>{{ m.path.length / 3 }}</strong>
          </div>
        </template>
        <template v-if="section === 'edit'">
          <p>
            结束接收后编辑冻结快照。先预览，再应用；浏览器最多保留 8 步、后端大点云最多保留 3 步撤销。原始射线栅格独立保留。
          </p>
          <p v-if="m.offlineReady">当前为完整点云编辑：显示预算不影响实际滤波、裁剪和导出。SOR / 半径滤波需为完整点云建立空间索引，处理时间与内存占用可能较高。</p>
          <div class="row">
            <button
              :disabled="!editable || !m.snapshot?.undo"
              @click="m.edit('undo')"
            >
              撤销</button
            ><button
              :disabled="!editable || !m.snapshot?.redo"
              @click="m.edit('redo')"
            >
              重做
            </button>
          </div>
          <details open>
            <summary>滤波与范围裁剪</summary>
            <fieldset :disabled="!editable">
              <label
                >处理方式<PlatformSelect v-model="filter.kind" label="处理方式" :disabled="!editable" :options="[
                  { value: 'voxel', label: '体素降采样（质心）' },
                  { value: 'sor', label: 'SOR 统计离群点' },
                  { value: 'radius', label: '半径离群点' },
                  { value: 'box', label: '三维框裁剪 / 高度直通' },
                ]" /></label
              >
              <label v-if="filter.kind === 'voxel'"
                >体素尺寸 m<input
                  v-model.number="filter.leaf"
                  type="number"
                  step=".01"
                  min=".001"
              /></label>
              <label v-if="filter.kind === 'radius'"
                >邻域半径 m<input
                  v-model.number="filter.radius"
                  type="number"
                  step=".05"
                  min=".001"
              /></label>
              <label v-if="['radius', 'sor'].includes(filter.kind)"
                >邻居点数<input
                  v-model.number="filter.neighbors"
                  type="number"
                  min="1"
                  max="100"
              /></label>
              <label v-if="filter.kind === 'sor'"
                >标准差倍数<input
                  v-model.number="filter.sigma"
                  type="number"
                  step=".1"
                  min=".01"
                  max="10"
              /></label>
              <template v-if="filter.kind === 'box'"
                ><label v-for="(axis, i) in ['X', 'Y', 'Z']" :key="axis"
                  >{{ axis }} 范围 m
                  <div class="range">
                    <input
                      v-model.number="filter.min[i]"
                      type="number"
                      step=".1"
                    /><input
                      v-model.number="filter.max[i]"
                      type="number"
                      step=".1"
                    /></div></label
                ><label
                  >选区<PlatformSelect v-model="filter.inside" label="框裁剪方式" :disabled="!editable" :options="[
                    { value: true, label: '保留框内' },
                    { value: false, label: '删除框内' },
                  ]" /></label
                ></template
              >
              <button @click="previewFilter">预览处理结果</button>
            </fieldset>
          </details>
          <details>
            <summary>三维主视图裁剪</summary>
            <p>按当前视角在主视图逐点圈出区域，至少三个点。点击起点闭合，或在底部点击完成选区；预览后确认。镜头后方不会误选。</p>
            <label>裁剪方式<PlatformSelect v-model="cropInside" label="视角裁剪方式" :disabled="!editable" :options="[
              { value: true, label: '保留区域内' },
              { value: false, label: '删除区域内' },
            ]" /></label>
            <button :disabled="!editable || cropActive" @click="emit('crop', true, cropInside)">主视图圈选</button>
          </details>
        </template>
        <template v-if="section === 'export'">
          <details open>
            <summary>在线射线栅格</summary>
            <fieldset :disabled="locked">
              <label
                >生成栅格<input v-model="m.config.grid.enabled" type="checkbox"
              /></label>
              <label
                >分辨率 m<input
                  v-model.number="m.config.grid.resolution"
                  type="number"
                  min=".02"
                  step=".01"
              /></label>
              <label
                >边长（格）<input
                  v-model.number="m.config.grid.size"
                  type="number"
                  min="64"
                  max="1600"
              /></label>
              <label
                >原点 X / Y m
                <div class="range">
                  <input
                    v-model.number="m.config.grid.originX"
                    type="number"
                  /><input
                    v-model.number="m.config.grid.originY"
                    type="number"
                  /></div
              ></label>
              <label
                >障碍绝对高度 Z m
                <div class="range">
                  <input
                    v-model.number="m.config.grid.minZ"
                    type="number"
                    step=".05"
                  /><input
                    v-model.number="m.config.grid.maxZ"
                    type="number"
                    step=".05"
                  /></div
              ></label>
              <label
                >最大射线距离 m<input
                  v-model.number="m.config.grid.maxRange"
                  type="number"
                  min=".1"
                  max="100"
              /></label>
            </fieldset>
            <p>
              高度相对于固定坐标系，必须按现场地面高度调整。PGM
              是二维占据证据，不负责判定台阶、坡度或悬空可通行性。
            </p>
            <div v-if="gridCounts" class="mapping-summary">
              <span
                >空闲 {{ gridCounts.free }} · 障碍 {{ gridCounts.occupied
                }}<br />未知 {{ gridCounts.unknown }}</span
              >
            </div>
          </details>
          <details open>
            <summary>地图导出</summary>
            <label>文件名<input v-model="m.outputName" /></label>
            <div class="exports">
              <button
                v-for="f in [
                  { key: 'pcd', label: '点云 PCD' },
                  { key: 'pgm', label: '栅格 PGM' },
                  { key: 'yaml', label: '地图 YAML' },
                  { key: 'trajectory', label: '轨迹 CSV' },
                  { key: 'json', label: '任务记录 JSON' },
                ] as const"
                :key="f.key"
                :disabled="!editable || m.snapshot?.preview"
                @click="m.exportFile(f.key)"
              >
                {{ f.label }}
              </button>
            </div>
            <p>
              PGM 和同名 YAML 放在同一目录。PCD、PGM
              与定位/导航须使用一致坐标原点；地图上线前检查高度带、边界、未知区和机器人尺寸。
            </p>
          </details>
        </template>
        <RasterMapEditor ref="rasterEditor" :active="active && section === 'raster' && !collapsed"
          v-show="section === 'raster'" @change="emit('rasterChange', $event)" />
      </div>
      <footer role="status">{{ m.busy ? "正在计算…" : m.message }}</footer>
    </aside>
    <button
      v-if="collapsed"
      class="mapping-reopen glass"
      aria-label="展开建图面板"
      @click="collapsed = false"
    >
      <ChevronRight :size="15" />建图
    </button>
    <div v-if="!cropActive && !m.snapshot?.preview" class="mapping-control-bar glass-strong">
      <span>{{ m.status }}</span
      ><button v-if="!m.hasSession" :disabled="m.busy" @click="m.start">
        <Play :size="14" />开始接收</button
      ><button v-if="m.running" @click="m.stop">
        <Square :size="14" />结束接收</button
      ><button
        v-if="m.hasSession && !m.running"
        :disabled="m.busy"
        @click="newConfirm = true"
      >
        <RotateCcw :size="14" />新建任务
      </button>
    </div>
    <div v-if="cropActive || m.snapshot?.preview" class="mapping-crop-confirm glass-strong">
      <span>{{ cropActive ? `单击画区域 · ${cropVertices} 个顶点` : `预览 ${Math.floor((m.snapshot?.points.length || 0) / 3)} 点` }}</span>
      <button v-if="cropActive" :disabled="cropVertices === 0" @click="emit('cropUndo')">撤销上一点</button>
      <button v-if="cropActive" :disabled="cropVertices < 3" @click="emit('cropFinish')">完成选区</button>
      <button v-if="cropActive" @click="emit('crop', false, cropInside)">取消裁剪</button>
      <template v-else>
        <button :disabled="m.busy" @click="m.edit('apply')">确认应用</button>
        <button :disabled="m.busy" @click="m.edit('discard')">取消预览</button>
      </template>
    </div>
    <div
      v-if="newConfirm"
      class="mapping-confirm glass-strong"
      role="dialog"
      aria-label="新建建图任务"
    >
      <p>
        新建任务会清空当前浏览器中的点云、栅格和编辑历史。请先导出需要保留的结果。
      </p>
      <div class="row">
        <button @click="newConfirm = false">返回</button
        ><button
          @click="
            m.reset();
            newConfirm = false;
          "
        >
          清空并新建
        </button>
      </div>
    </div>
  </section>
</template>
<style scoped>
.mapping-workspace {
  position: absolute;
  inset: 0;
  z-index: 12;
  pointer-events: none;
}
.mapping-source-panel {
  position: absolute;
  left: 16px;
  top: 152px;
  bottom: 88px;
  width: 310px;
  display: flex;
  flex-direction: column;
  pointer-events: auto;
  padding: 12px;
  overflow: hidden !important;
}
.mapping-panel-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-bottom: 10px;
}
.mapping-panel-header div {
  display: grid;
  gap: 3px;
}
.mapping-panel-header small {
  font-size: 10px;
  color: #878178;
}
.mapping-panel-header strong {
  font-size: 13px;
}
.mapping-panel-header button {
  padding: 5px;
}
.mapping-sections {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 3px;
  border-bottom: 1px solid #c9c3b780;
  padding-bottom: 9px;
}
.mapping-sections button {
  display: grid;
  justify-items: center;
  gap: 5px;
  padding: 7px 1px;
  font-size: 9px;
  background: transparent;
  border: 0;
}
.mapping-sections button.active {
  background: #d7dace;
  color: #485a49;
}
.mapping-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding-right: 3px;
}
.mapping-body details {
  border-bottom: 1px solid #c9c3b780;
  padding: 10px 0;
}
.mapping-body summary {
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.mapping-body fieldset {
  border: 0;
  padding: 0;
  min-width: 0;
  margin: 0;
}
.mapping-body label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: 9px 0;
  font-size: 11px;
}
.mapping-body input:not([type="checkbox"]):not([type="color"]),
.mapping-body select {
  width: 155px;
  max-width: 100%;
  min-width: 0;
  padding: 6px;
  border: 1px solid #c8c2b580;
  border-radius: 6px;
  background: #ffffff60;
  font-size: 11px;
}
.mapping-body p,
footer {
  font-size: 11px;
  line-height: 1.65;
  color: #77736c;
}
.mapping-body button {
  font-size: 11px;
  padding: 6px 8px;
}
.row {
  display: flex;
  gap: 6px;
  margin: 8px 0;
}
.range {
  display: flex;
  gap: 4px;
  width: 155px;
}
.range input {
  width: 50% !important;
}
.triple {
  display: flex;
  gap: 5px;
}
.triple label {
  display: grid;
  min-width: 0;
}
.triple input {
  width: 100% !important;
}
.field-title {
  font-size: 10px;
}
.mapping-summary {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 6px;
  padding: 12px 0;
  font-size: 11px;
}
.mapping-summary strong {
  color: #5f715b;
}
.mapping-notices {
  display: grid;
  gap: 6px;
  color: #a56537;
  font-size: 11px;
  padding: 8px 0;
}
.exports {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  margin: 10px 0;
}
.preview-actions {
  position: sticky;
  bottom: 0;
  background: #e7e4d9;
  padding: 8px;
  border: 1px solid #c9c3b7;
  font-size: 11px;
}
footer {
  max-height: 80px;
  overflow: auto;
  flex-shrink: 0;
  border-top: 1px solid #c9c3b780;
  padding-top: 7px;
}
.mapping-control-bar {
  position: absolute;
  bottom: 20px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 7px 10px;
  pointer-events: auto;
  font-size: 11px;
}
.mapping-crop-confirm { position: absolute; left: 50%; bottom: 20px; transform: translateX(-50%); display: flex; align-items: center; gap: 8px; padding: 8px; pointer-events: auto; white-space: nowrap; font-size: 11px; }
.mapping-control-bar button {
  display: flex;
  align-items: center;
  gap: 6px;
  background: #7b8970;
  color: white;
  border: 0;
  font-size: 11px;
}
.mapping-reopen {
  position: absolute;
  top: 155px;
  left: 16px;
  pointer-events: auto;
  display: flex;
  gap: 5px;
  align-items: center;
}
.mapping-confirm {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  width: min(340px, 90vw);
  padding: 20px;
  pointer-events: auto;
  font-size: 13px;
  z-index: 20;
}
.mapping-body button:disabled {
  opacity: 0.45;
}
.mapping-body input:disabled {
  opacity: 0.55;
}
@media (max-width: 850px) {
  .mapping-source-panel {
    top: 140px;
    bottom: 88px;
    left: 12px;
    width: min(310px, calc(100vw - 24px));
  }
  .mapping-control-bar {
    bottom: 20px;
    left: 12px;
    transform: none;
    max-width: calc(100vw - 24px);
  }
}
@media (max-width: 700px) {
  .mapping-source-panel,
  .mapping-reopen {
    top: 170px;
  }
}
@media (max-height: 500px) {
  .mapping-panel-header {
    padding-bottom: 3px;
  }
  .mapping-panel-header small,
  .mapping-sections svg {
    display: none;
  }
  .mapping-sections {
    padding-bottom: 3px;
  }
  footer {
    max-height: 34px;
  }
}
</style>
