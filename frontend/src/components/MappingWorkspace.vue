<!-- 功能说明：建图工作台按接入、图层、点云编辑和导航地图分类；实时任务与冻结快照分离。 -->
<script setup lang="ts">
import LogOutput from "./LogOutput.vue";
import HelpHint from "./HelpHint.vue";
import { ref, reactive, computed, watch, type UnwrapNestedRefs } from "vue";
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
import SurfaceRepairPanel from "./SurfaceRepairPanel.vue";
import type { RasterVisualState } from "../lib/mapping/rasterMap";
const props = defineProps<{
  active: boolean;
  controller: UnwrapNestedRefs<MappingController>;
  cropActive: boolean;
  cropPointMode: boolean;
  cropReferenceMode: boolean;
  cropVertices: number;
}>();
const emit = defineEmits<{ focus: []; crop: [active: boolean, inside: boolean, pointMode?: boolean, referenceMode?: boolean]; cropFinish: []; cropUndo: []; rasterChange: [state: RasterVisualState] }>();
const rasterEditor = ref<InstanceType<typeof RasterMapEditor>>();
const surfaceRepair = ref<InstanceType<typeof SurfaceRepairPanel>>();
function acceptCrop(spec: FilterSpec) {
  if (!surfaceRepair.value?.acceptSelection(spec)) props.controller.preview(spec);
}
function acceptCloudSelection(points: number[][]) { surfaceRepair.value?.acceptCloudSelection(points); }
function reportPointMiss() { surfaceRepair.value?.reportPointMiss(); }
function moveRepairVertex(target: "boundary" | "exclusion", region: number, index: number, position: [number, number, number]) {
  surfaceRepair.value?.moveVertex(target, region, index, position);
}
function cancelSurfaceSelection() { surfaceRepair.value?.cancelSelection(); }
defineExpose({ acceptCrop, acceptCloudSelection, reportPointMiss, moveRepairVertex, paintRasterCell: (x: number, y: number) => rasterEditor.value?.paintCell(x, y),
  endRasterStroke: () => rasterEditor.value?.endStroke() });
const m = computed(() => props.controller);
const section = ref("source"),
  collapsed = ref(false),
  newConfirm = ref(false),
  fileInput = ref<HTMLInputElement>();
const pctFileInput = ref<HTMLInputElement>();
const cropInside = ref(true);
const sections = [
  { id: "source", name: "接入与任务", icon: Radio, help: "接收已运行的建图节点。录包建图时，先在 ROS 主机回放原始 LiDAR / IMU，平台接收相同输出话题。配置话题后开始接收；SuperLIO 或 rosbag 回放需在 ROS 主机启动。" },
  { id: "layers", name: "图层显示", icon: Layers },
  { id: "edit", name: "点云处理", icon: SlidersHorizontal, help: "结束接收后编辑冻结快照，先预览再应用。浏览器最多保留 8 步、后端大点云最多保留 3 步撤销。右侧坐标裁剪按 X/Y/Z 隐藏点云；隐藏点不参与处理或圈选，应用后保留原始点，重置裁剪即可重新显示。原始二维射线栅格独立保留。" },
  { id: "export", name: "导航地图", icon: Map },
  { id: "raster", name: "栅格编辑", icon: Map, help: "选择同一张地图的 PGM 与 YAML，在三维主视图涂绘离线副本。编辑不覆盖原地图，也不发布 /map。" },
];
const activeSection = computed(() => sections.find(item => item.id === section.value)!);
function selectSection(id: string) {
  if (id !== section.value && props.cropActive) { cancelSurfaceSelection(); emit("crop", false, true); }
  section.value = id;
  m.value.clipPanelOpen = id === "edit" && !collapsed.value && props.active;
}
watch(() => props.active, active => { m.value.clipPanelOpen = active && section.value === "edit" && !collapsed.value; });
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
  const cells = m.value.grid?.cells;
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
    gridSource: native ? "local" : "topic",
    gridTopic: "/superlio/mapping/occupancy_grid",
    gridStatusTopic: "/superlio/mapping/grid_status",
    gridFrame: "map",
  });
}
async function loadFile(e: Event) {
  const input = e.target as HTMLInputElement;
  if (input.files?.[0]) await m.value.importPcd(input.files[0]);
  input.value = "";
}
async function loadPctFile(e: Event) {
  const input = e.target as HTMLInputElement;
  if (input.files?.[0]) await m.value.importPct(input.files[0]);
  input.value = "";
}
</script>
<template>
  <Transition name="panel"><section v-show="active" class="mapping-workspace" aria-label="建图工作台">
    <Transition name="panel"><aside v-show="!collapsed" class="mapping-source-panel glass-strong">
      <header class="mapping-panel-header">
        <div>
          <small>建图工作台</small
          ><strong>{{ activeSection.name }}<HelpHint v-if="activeSection.help" :key="activeSection.id" :label="activeSection.name" :text="activeSection.help" /></strong>
        </div>
        <button aria-label="收起建图面板" @click="collapsed = true; m.clipPanelOpen = false">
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
              点 · 当前显示 {{ (m.pctSession ? m.displayLoad.shown : ((m.snapshot?.renderPoints || m.snapshot?.points)?.length || 0) / 3).toLocaleString() }} 点 · {{ m.snapshot?.frames || 0 }} 帧</span
            >
          </div>
          <details open>
            <summary>数据源<HelpHint label="数据源" text="三维 cloud_world 仍是 world 下的单帧点云，前端累计预览；独立 SuperLIO 的二维地图改由建图端发布 map 下的完整快照。其他算法可切回浏览器射线累计。中途打开可恢复建图端完整二维栅格，但三维点云只累计开始接收后的扫描。重启建图节点后必须新建任务，不能把两轮 world 直接拼接。" /></summary>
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
              <label>二维栅格来源<PlatformSelect v-model="m.config.gridSource" label="二维栅格来源" :disabled="locked" :options="[
                { value: 'topic', label: '建图端权威地图 · 完整快照' },
                { value: 'local', label: '浏览器射线累计 · 兼容其他算法' },
              ]" /></label>
              <template v-if="m.config.gridSource === 'topic'">
                <label>栅格 Topic · OccupancyGrid<input v-model.trim="m.config.gridTopic" /></label>
                <label>栅格状态 Topic · String<input v-model.trim="m.config.gridStatusTopic" /></label>
                <label>栅格坐标系<input v-model.trim="m.config.gridFrame" /></label>
              </template>
            </fieldset>
          </details>
          <details>
            <summary>累计与同步<HelpHint label="累计与同步" text="odom 是 IMU 参考点位姿，不依赖 child_frame_id。偏移沿用此前配置，请核对当前 LiDAR→IMU 外参；话题预设不改此值。其他算法若发布 LiDAR 位姿，应设为 0。" /></summary>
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
          </details>
          <details>
            <summary>完整点云归档<HelpHint label="完整点云归档" text="开启后由本机后端独立订阅同一世界点云话题并顺序写盘；前端点数上限只影响实时预览，结束后从完整归档编辑。若归档连接中断会明确报警，不能视为无损录包。" /></summary>
            <label>实时原始点云独立归档<input v-model="m.archiveRealtime" type="checkbox" :disabled="locked" /></label>
            <p v-if="m.archiveWarning" role="alert">{{ m.archiveWarning }}</p>
          </details>
          <details>
            <summary>导入离线点云 / PCT 层析<HelpHint label="导入离线点云 / PCT 层析" text="PCD 由本机 C++ 解析；PCT pickle 受限反序列化并完整保留五通道栅格，图层显示降采样仅影响预览。资源不足会报错，临时会话请及时清除。移动相机不会重新加载数据。" /></summary>
            <input
              ref="fileInput"
              type="file"
              accept=".pcd"
              hidden
              @change="loadFile"
            /><button :disabled="locked || m.busy" @click="fileInput?.click()">
              选择 PCD
            </button>
            <input ref="pctFileInput" type="file" accept=".pickle,.pkl" hidden @change="loadPctFile" />
            <div class="triple" v-if="!m.hasSession">
              <label>代价阈值<input v-model.number="m.pctImportThreshold" type="number" min="0.001" step="1" /></label>
              <label>机体高度 m<input v-model.number="m.pctImportBodyHeight" type="number" min="0.001" step="0.05" /></label>
            </div>
            <button :disabled="locked || m.busy" @click="pctFileInput?.click()">选择 PCT pickle</button>
            <button v-if="m.importing || m.imported" @click="m.reset(); fileInput && (fileInput.value = '')">
              {{ m.importing ? '取消导入' : '清除离线地图' }}
            </button>
            <div v-if="m.imported || m.offlineReady" class="mapping-display-loading">
              <span>当前显示 {{ m.displayLoad.shown.toLocaleString() }} / 原始 {{ m.totalPoints.toLocaleString() }} 点</span>
            </div>
          </details>
          <div class="mapping-notices">
            <template v-if="m.running">
              <span>{{ m.inputStatus.cloud }} · {{ m.inputStatus.odom }}</span>
              <span>{{ m.inputStatus.path }}</span>
              <span>{{ m.inputStatus.grid }}</span>
            </template>
            <span v-if="m.gridStatus">会话 {{ m.gridStatus.session_id }} · 栅格版本 {{ m.gridStatus.map_version }} · 建图端已接收 {{ m.gridStatus.accepted_scans }} 帧<span v-if="m.gridStatus.reset_count"> · 二维重置 {{ m.gridStatus.reset_count }} 次</span></span>
            <span v-if="m.skippedGridSnapshots">主视图繁忙，跳过 {{ m.skippedGridSnapshots }} 次中间快照；下一次仍接收完整地图。</span>
            <span v-if="m.gridStatus?.error" role="alert">建图端：{{ m.gridStatus.error }}</span>
            <span v-if="m.snapshot?.limited"
              >{{ m.offlineSession ? '实时预览已达点数上限；归档仍独立接收原始点。' : '已达累计点数上限，新体素未保留；导出地图不完整。' }}</span
            ><span v-if="m.dropped"
              >浏览器预览繁忙，跳过 {{ m.dropped }} 帧{{ m.offlineSession ? '；完整归档由独立订阅处理。' : '，导出结果可能不完整。' }}</span
            ><span v-if="m.config.gridSource === 'local' && m.snapshot?.unsynced"
              >{{ m.snapshot.unsynced }} 帧缺少同步位姿，未清空栅格。</span
            ><span v-if="m.config.gridSource === 'local' && m.snapshot?.clipped"
              >{{ m.snapshot.clipped }} 条观测超出栅格边界。</span
            >
          </div>
        </template>
        <template v-if="section === 'layers'">
          <button :disabled="!m.snapshot?.points.length && !m.snapshot?.bounds" @click="emit('focus')">
            全图取景
          </button>
          <details open>
            <summary>三维图层<HelpHint label="三维图层" text="灰色为未知，绿色为已观测空闲，深色为障碍。大栅格只对主视图抽样，建图端保存的 PGM 保持原分辨率。切换定位/导航后恢复原有图层。" /></summary>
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
              ><span>{{ m.config.gridSource === 'topic' ? '建图端二维栅格' : '浏览器射线栅格' }}</span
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
            <summary>离线点云显示<HelpHint label="离线点云显示" text="每个体素保留一个真实原始点，仅用于主视图显示与拾取；滤波、裁剪、地表修补和导出始终处理后端完整点云。关闭后显示全部有效点，不设置最大点数。" /></summary>
            <label><span>仅显示降采样</span><input v-model="m.offlineDisplay.downsample" type="checkbox" /></label>
            <label v-if="m.offlineDisplay.downsample">显示体素尺寸 m<input v-model.number="m.offlineDisplay.voxel" type="number" min="0.001" max="100" step="0.01" /></label>
            <button v-if="m.imported || m.offlineReady" :disabled="m.busy || m.running" @click="m.applyOfflineDisplay">应用显示设置</button>
          </details>
          <details v-if="m.pctSession" open>
            <summary>PCT 分类显示</summary>
            <label v-for="category in ([
              { key: 'ground', name: '普通地表' }, { key: 'blocked', name: '高代价区' },
              { key: 'traversable', name: '可通行机体' }, { key: 'ceiling', name: '顶面' },
            ] as const)" :key="category.key">
              <span>{{ category.name }} · {{ m.pctTotals?.[category.key]?.toLocaleString() || 0 }} 点</span>
              <input v-model="m.pctVisibility[category.key]" type="checkbox" />
            </label>
          </details>
          <div class="mapping-summary">
            <span>轨迹点数</span><strong>{{ m.path.length / 3 }}</strong>
          </div>
        </template>
        <template v-if="section === 'edit'">
          <details v-if="m.pctSession" open>
            <summary>PCT 处理对象<HelpHint label="PCT 处理对象" text="每次按层分别处理选定类别的完整栅格，不混合不同层；其余类别保持原值。新增点落格后继承选定类别的代价语义，超出地图或撞入其他类别会拒绝预览。可通行机体由地表推导，删除该类点会将对应地表格标为不可通行。" /></summary>
            <label>类别<PlatformSelect v-model="m.pctEditCategory" label="PCT 处理类别" :disabled="m.snapshot?.preview || m.busy"
              :options="[
                { value: 'ground', label: '普通地表' }, { value: 'blocked', label: '高代价区' },
                { value: 'traversable', label: '可通行机体' }, { value: 'ceiling', label: '顶面' },
              ]" /></label>
          </details>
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
            <summary>滤波与范围裁剪<HelpHint label="滤波与范围裁剪" text="完整点云编辑基于原始数据，显示降采样不影响滤波、裁剪和导出。SOR / 半径滤波需为完整点云建立空间索引，可能耗时并占用较多内存。" /></summary>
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
            <summary>三维主视图裁剪<HelpHint label="三维主视图裁剪" text="按当前视角在主视图逐点圈出区域，至少三个点。点击起点闭合，或在底部点击完成选区；预览后确认。镜头后方不会误选。" /></summary>
            <label>裁剪方式<PlatformSelect v-model="cropInside" label="视角裁剪方式" :disabled="!editable" :options="[
              { value: true, label: '保留区域内' },
              { value: false, label: '删除区域内' },
            ]" /></label>
            <button :disabled="!editable || cropActive" @click="cancelSurfaceSelection(); emit('crop', true, cropInside)">主视图圈选</button>
          </details>
        </template>
        <SurfaceRepairPanel v-show="section === 'edit'" ref="surfaceRepair" :controller="controller" :crop-active="cropActive"
          @select="target => emit('crop', true, true, true, target === 'reference')" />
        <template v-if="section === 'export'">
          <details open>
            <summary>{{ m.config.gridSource === 'topic' ? '建图端权威栅格' : '浏览器射线栅格' }}<HelpHint label="二维栅格" :text="m.config.gridSource === 'local' ? '高度相对于固定坐标系，必须按现场地面高度调整。PGM 是二维占据证据，不负责判定台阶、坡度或悬空可通行性。' : '按建图端 OccupancyGrid 自带的宽高、分辨率和原点替换预览；此处不再配置固定 80×80 m 浏览器地图。正常停图后的权威 PGM/YAML 位于建图端会话目录。'" /></summary>
            <fieldset v-if="m.config.gridSource === 'local'" :disabled="locked">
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
            <p v-if="m.gridStatus">{{ m.gridStatus.state }} · {{ m.gridStatus.width }}×{{ m.gridStatus.height }} 格 · 已接收 {{ m.gridStatus.accepted_scans }} 帧</p>
            <div v-if="gridCounts" class="mapping-summary">
              <span
                >{{ m.grid?.sampled ? '显示抽样 · ' : '' }}空闲 {{ gridCounts.free }} · 障碍 {{ gridCounts.occupied
                }}<br />未知 {{ gridCounts.unknown }}</span
              >
            </div>
          </details>
          <details open>
            <summary>地图导出<HelpHint label="地图导出" :text="(m.config.gridSource === 'topic' ? '建图端地图请从会话 map.yaml 与 raster 目录取完整版本；主视图可能抽样，不可导出为权威 PGM。' : 'PGM 和同名 YAML 放在同一目录。') + 'PCD、PGM 与定位/导航须使用一致坐标原点；地图上线前检查高度带、边界、未知区和机器人尺寸。'" /></summary>
            <label>文件名<input v-model="m.outputName" /></label>
            <div class="exports">
              <button
                v-for="f in [
                  { key: 'pcd', label: '点云 PCD' },
                  { key: 'pickle', label: '完整 PCT pickle' },
                  { key: 'pgm', label: '栅格 PGM' },
                  { key: 'yaml', label: '地图 YAML' },
                  { key: 'trajectory', label: '轨迹 CSV' },
                  { key: 'json', label: '任务记录 JSON' },
                ] as const"
                :key="f.key"
                :disabled="!editable || m.snapshot?.preview || (m.pctSession ? f.key !== 'pickle' : f.key === 'pickle') || (m.config.gridSource === 'topic' && (f.key === 'pgm' || f.key === 'yaml'))"
                @click="m.exportFile(f.key)"
              >
                {{ f.label }}
              </button>
            </div>
          </details>
        </template>
        <RasterMapEditor ref="rasterEditor" :active="active && section === 'raster' && !collapsed"
          v-show="section === 'raster'" @change="emit('rasterChange', $event)" />
      </div>
      <footer v-if="m.progressLog || m.busy" class="mapping-progress">
        <strong>建图日志</strong>
        <progress v-if="m.busy" class="job-progress" aria-label="正在计算" />
        <LogOutput v-if="m.progressLog" label="建图日志" :text="m.progressLog" follow />
      </footer>
    </aside></Transition>
    <Transition name="panel"><button
      v-if="collapsed"
      class="mapping-reopen glass"
      aria-label="展开建图面板"
      @click="collapsed = false; m.clipPanelOpen = active && section === 'edit'"
    >
      <ChevronRight :size="15" />建图
    </button></Transition>
    <Transition name="panel" mode="out-in"><div v-if="!cropActive && !m.snapshot?.preview" class="mapping-control-bar glass-strong">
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
    <div v-else class="mapping-crop-confirm glass-strong">
      <span>{{ cropActive ? `${cropReferenceMode ? '点击实测点作为参考' : cropPointMode ? '点击可见点云选边界' : '单击画区域'} · ${cropVertices} 个点` : `预览 ${m.pctSession ? m.displayLoad.shown : Math.floor((m.snapshot?.points.length || 0) / 3)} 点` }}</span>
      <button v-if="cropActive" :disabled="cropVertices === 0" @click="emit('cropUndo')">撤销上一点</button>
      <button v-if="cropActive" :disabled="cropVertices < (cropReferenceMode ? 1 : 3)" @click="emit('cropFinish')">{{ cropReferenceMode ? '完成选点' : '完成选区' }}</button>
      <button v-if="cropActive" @click="cancelSurfaceSelection(); emit('crop', false, cropInside)">取消选区</button>
      <template v-else>
        <button :disabled="m.busy" @click="m.edit('apply')">确认应用</button>
        <button :disabled="m.busy" @click="m.edit('discard')">取消预览</button>
      </template>
    </div></Transition>
    <Transition name="panel"><div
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
    </div></Transition>
  </section></Transition>
</template>
<style scoped>
.mapping-workspace {
  position: absolute;
  inset: 0;
  z-index: 12;
  pointer-events: none;
}
.mapping-source-panel,
.mapping-reopen {
  position: absolute;
  left: var(--workspace-edge);
  top: var(--workspace-panel-top);
}
.mapping-source-panel {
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
/* 参数行保留相同的控件列，长标签可在左列换行。 */
.mapping-body :where(:not(.triple)) > label:has(> :is(input:not([type="checkbox"], [type="color"]), select, .range, .platform-select)) {
  display: grid;
  grid-template-columns: minmax(0, 1fr) min(56%, 155px);
  overflow-wrap: anywhere;
}
.mapping-body .platform-select,
.mapping-body .range { width: 100%; }
.mapping-body input:not([type="checkbox"]):not([type="color"]),
.mapping-body select {
  width: 100%;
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
.range,
.triple {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: 5px;
}
.triple label {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: end;
  justify-content: stretch;
  min-width: 0;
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
.mapping-notices:not(:empty) {
  max-height: min(10rem, 30vh);
  overflow: auto;
  overscroll-behavior: contain;
  padding: 8px;
  border: 1px solid #c9c3b780;
  border-radius: 8px;
  display: grid;
  gap: 6px;
  color: #a56537;
  font-size: 11px;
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
.mapping-display-loading {
  display: grid;
  gap: 5px;
  padding: 8px;
  border: 1px solid #c9c3b780;
  border-radius: 10px;
  background: #ffffff50;
  color: #696e66;
  font-size: 11px;
}
.mapping-display-loading button { justify-self: start; }
.mapping-progress .log-output { max-height: clamp(3rem, 12vh, 7rem); margin: 3px 0 0; padding: 5px 8px; }
.mapping-progress {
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
    bottom: 88px;
    width: min(310px, calc(100vw - 24px));
  }
  .mapping-control-bar {
    bottom: 20px;
    left: 12px;
    transform: none;
    max-width: calc(100vw - 24px);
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
  .mapping-progress .log-output { max-height: 3em; }
  .mapping-progress { padding-top: 2px; }
}
</style>
