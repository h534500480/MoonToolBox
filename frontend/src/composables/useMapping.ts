// 功能说明：管理建图订阅和后台计算生命周期，浏览器只接收已有建图节点输出，不远程启停机器人。
import {
  computed,
  onBeforeUnmount,
  reactive,
  ref,
  shallowRef,
  watch,
  type Ref,
} from "vue";
import {
  createSharedRosLiveAdapter,
  type RosLiveAdapter,
} from "../lib/ros/liveAdapter";
import {
  defaultMappingConfig,
  cloneMappingConfig,
  migrateMappingConfig,
  type MappingPose,
  validateMappingConfig,
  type MappingConfig,
  type MappingSnapshot,
  type GridImage,
  type MappingGridStatus,
  type FilterSpec,
  type MappingClipBounds,
} from "../lib/mapping/model";
import { useProgressLog } from "./useProgressLog";
import { decodeMappingGridStatus } from "../lib/mapping/occupancyPreview";
import { encodePgm } from "../lib/mapping/grid";
import { decodeMappingPose, decodeMappingPath } from "../lib/mapping/messages";
import { encodePcd, encodeMapYaml } from "../lib/mapping/export";
import { PCDLoader } from "three/examples/jsm/loaders/PCDLoader.js";
import {
  editOfflinePcd, importOfflinePcd, liveArchiveStatus, offlinePcdDownloadUrl,
  previewOfflinePcd, removeOfflinePcd, sampleOfflinePcd, startLiveArchive,
  stopLiveArchive, type OfflineDisplayQuery, type OfflineSample,
} from "../lib/mapping/offlineClient";
import { editMappingPct, importMappingPct, mappingPctDownloadUrl, previewMappingPct,
  removeMappingPct, sampleMappingPct, PCT_CATEGORIES, type PctCategory, type PctEditSample,
} from "../lib/mapping/pctClient";

/** 所有订阅从显式开始建立；退出工作模式仅隐藏图层，结束接收后才允许编辑快照。 */
export function useMapping(
  enabled: Ref<boolean>,
  values: Record<string, string>,
  pctAccessToken: () => string = () => "",
) {
  const config = reactive<MappingConfig>(structuredClone(defaultMappingConfig));
  const message = ref("");
  const logSession = ref(0);
  const progressLog = useProgressLog(() => message.value, () => logSession.value);
  try {
    const saved = localStorage.getItem("ros-platform.mapping.v1");
    if (saved) {
      const parsed = migrateMappingConfig(JSON.parse(saved));
      validateMappingConfig(parsed);
      Object.assign(config, parsed);
      localStorage.setItem("ros-platform.mapping.v1", JSON.stringify(parsed));
    }
  } catch {
    message.value = "保存的建图配置无效，已恢复默认值。";
  }
  const snapshot = shallowRef<MappingSnapshot | null>(null),
    path = shallowRef(new Float32Array());
  const liveGrid = shallowRef<GridImage | null>(null);
  const gridStatus = shallowRef<MappingGridStatus | null>(null);
  const lastGridAt = ref(0);
  const skippedGridSnapshots = ref(0);
  const pose = shallowRef<MappingPose | null>(null);
  const lastOdomAt = ref(0);
  const lastPathAt = ref(0);
  const running = ref(false),
    busy = ref(false),
    cloudInFlight = ref(false),
    dropped = ref(0),
    connected = ref(false);
  const lastCloudAt = ref(0),
    now = ref(Date.now()),
    hasSession = ref(false),
    imported = ref(false),
    importing = ref(false),
    outputName = ref("mapping");
  const view = reactive({
    showCloud: true,
    showPath: true,
    showPose: true,
    showGrid: true,
    pointSize: 0.06,
    color: "#587f78",
  });
  const display = reactive({ budget: 300000, adaptive: true, nearRadiusFactor: 1.5, nearShare: .75 });
  const offlineDisplay = reactive({ downsample: false, voxel: 0.05 });
  const displayLoad = reactive({ shown: 0 });
  const pctSession = ref("");
  const pctImportThreshold = ref(20);
  const pctImportBodyHeight = ref(0.5);
  const pctLayerCount = ref(0);
  const pctCostThreshold = ref(20);
  const pctLayers = shallowRef<PctEditSample["layers"] | null>(null);
  const pctCosts = shallowRef<PctEditSample["costs"] | null>(null);
  const pctLayerIds = shallowRef<PctEditSample["layerIds"] | null>(null);
  const pctTotals = ref<PctEditSample["totals"] | null>(null);
  const pctVisibility = reactive<Record<PctCategory, boolean>>({ ground: true, blocked: true, traversable: true, ceiling: false });
  const pctEditCategory = ref<PctCategory>("ground");
  const archiveRealtime = ref(true);
  try {
    const saved = JSON.parse(localStorage.getItem("ros-platform.mapping-display.v1") || "null");
    if (saved && Number.isInteger(saved.budget) && saved.budget >= 1000 && saved.budget <= 5000000 &&
      typeof saved.adaptive === "boolean" && Number.isFinite(saved.nearRadiusFactor) && saved.nearRadiusFactor >= .1 && saved.nearRadiusFactor <= 10 &&
      Number.isFinite(saved.nearShare) && saved.nearShare >= 0 && saved.nearShare <= 1) Object.assign(display, saved);
    const savedOffline = JSON.parse(localStorage.getItem("ros-platform.mapping-offline-display.v1") || "null");
    if (savedOffline && typeof savedOffline.downsample === "boolean" &&
      Number.isFinite(savedOffline.voxel) && savedOffline.voxel >= .001 && savedOffline.voxel <= 100)
      Object.assign(offlineDisplay, savedOffline);
    archiveRealtime.value = localStorage.getItem("ros-platform.mapping-archive.v1") !== "false";
  } catch { /* 配置损坏时使用安全默认值。 */ }
  const offlineSession = ref("");
  const clipBounds = shallowRef<MappingClipBounds | null>(null);
  const clipOriginal = shallowRef<MappingClipBounds | null>(null);
  const clipPanelOpen = ref(false);
  function initializeClip(points: Float32Array, bounds?: MappingSnapshot["bounds"]) {
    if (clipOriginal.value || (!bounds && !points.length)) return;
    const extents = bounds ? [...bounds] : [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    if (!bounds) for (let i = 0; i < points.length; i += 3) {
      for (let axis = 0; axis < 3; axis++) {
        extents[axis] = Math.min(extents[axis], points[i + axis]);
        extents[axis + 3] = Math.max(extents[axis + 3], points[i + axis]);
      }
    }
    if (!extents.every(Number.isFinite)) return;
    const initial: MappingClipBounds = { min: [extents[0], extents[1], extents[2]], max: [extents[3], extents[4], extents[5]] };
    clipOriginal.value = initial;
    clipBounds.value = structuredClone(initial);
  }
  function setClipBounds(bounds: MappingClipBounds) {
    const original = clipOriginal.value;
    if (!original || bounds.min.length !== 3 || bounds.max.length !== 3) return;
    if (bounds.min.some((value, axis) => !Number.isFinite(value) || !Number.isFinite(bounds.max[axis]) ||
      value < original.min[axis] || bounds.max[axis] > original.max[axis] || value > bounds.max[axis])) return;
    clipBounds.value = { min: [...bounds.min] as MappingClipBounds["min"], max: [...bounds.max] as MappingClipBounds["max"] };
  }
  function resetClipBounds() {
    if (clipOriginal.value) clipBounds.value = structuredClone(clipOriginal.value);
  }
  function activeClipSelection(): MappingClipBounds | undefined {
    const current = clipBounds.value, original = clipOriginal.value;
    if (!current || !original || current.min.every((v, i) => v === original.min[i] && current.max[i] === original.max[i])) return;
    return structuredClone(current);
  }
  const originalPoints = ref(0);
  const archiveWarning = ref("");
  const totalPoints = computed(() => (offlineSession.value || pctSession.value) && originalPoints.value ? originalPoints.value : (snapshot.value?.points.length || 0) / 3);
  let cameraPosition: [number, number, number] = [0, 0, 0];
  let cameraDistance = 0;
  let liveDisplayTimer: number | undefined;
  const offlineReady = ref(false);
  let importAbort: AbortController | null = null;
  let liveStatusPending = false;
  let starting = false;
  let archiveFinalizing = false;
  function displayQuery(): OfflineDisplayQuery {
    return {
      budget: Math.min(1000000, Math.max(1000, Math.round(Number(display.budget) || 300000))),
      camera: cameraPosition,
      radius: display.adaptive ? Math.min(100000, Math.max(0, cameraDistance * Number(display.nearRadiusFactor))) : 0,
      nearShare: Math.min(1, Math.max(0, Number(display.nearShare) || 0)),
    };
  }
  /** 降采样只改变显示传输；编辑与导出仍基于后端完整阶段文件。 */
  function offlineDisplayQuery(): OfflineDisplayQuery {
    if (!offlineDisplay.downsample) return { full: true };
    const voxel = Number(offlineDisplay.voxel);
    if (!Number.isFinite(voxel) || voxel < .001 || voxel > 100)
      throw Error("显示体素尺寸须为 0.001～100 m");
    return { displayVoxel: voxel };
  }
  async function applyOfflineDisplay() {
    if ((!imported.value && !offlineReady.value) || running.value || busy.value) return;
    let query: OfflineDisplayQuery;
    try { query = offlineDisplayQuery(); }
    catch (error) { message.value = (error as Error).message; return; }
    if (pctSession.value) {
      const id = pctSession.value;
      try {
        busy.value = true;
        message.value = "正在从完整 PCT 栅格重新生成分类显示点…";
        acceptPctSample(await sampleMappingPct(id, query, pctAccessToken()));
        message.value = "PCT 显示已更新；原始五通道栅格和编辑数据未降采样。";
      } catch (error) { message.value = `PCT 显示设置失败：${(error as Error).message}`; }
      finally { busy.value = false; }
      return;
    }
    if (!offlineReady.value || !offlineSession.value) {
      command("offlineDisplay", { voxel: "displayVoxel" in query ? query.displayVoxel : null });
      message.value = "正在更新浏览器点云显示；编辑源数据不变。";
      return;
    }
    const id = offlineSession.value;
    try {
      busy.value = true;
      message.value = "正在从完整 PCD 重新生成显示点云…";
      const sample = await sampleOfflinePcd(id, query);
      if (id !== offlineSession.value) return;
      acceptOfflineSample(sample);
      message.value = `显示 ${displayLoad.shown.toLocaleString()} / 原始 ${sample.totalPoints.toLocaleString()} 点；编辑和导出仍使用完整点云。`;
    } catch (error) {
      if (id === offlineSession.value) message.value = `显示设置应用失败：${(error as Error).message}`;
    } finally { busy.value = false; }
  }
  function acceptOfflineSample(sample: OfflineSample) {
    if (sample.sessionId !== offlineSession.value) return;
    originalPoints.value = sample.totalPoints;
    const previous = snapshot.value;
    displayLoad.shown = sample.points.length / 3;
    snapshot.value = {
      points: sample.points, renderPoints: sample.points, repairPoints: sample.repairPoints, bounds: sample.bounds, grid: previous?.grid || null, frames: previous?.frames || 0,
      unsynced: previous?.unsynced || 0, clipped: previous?.clipped || 0,
      limited: false, preview: sample.preview, undo: sample.undo, redo: sample.redo,
    };
    initializeClip(sample.points, sample.bounds);
  }
  /** 四类显示点独立保留；合并数组仅供裁剪边界和旧摘要使用。 */
  function acceptPctSample(sample: PctEditSample) {
    if (sample.sessionId !== pctSession.value) return;
    pctLayers.value = sample.layers;
    pctCosts.value = sample.costs;
    pctLayerIds.value = sample.layerIds;
    pctTotals.value = sample.totals;
    pctLayerCount.value = sample.layerCount;
    pctCostThreshold.value = sample.costThreshold;
    const arrays = PCT_CATEGORIES.map(category => sample.layers[category]);
    const bounds: [number, number, number, number, number, number] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const points of arrays)
      for (let index = 0; index < points.length; index += 3)
        for (let axis = 0; axis < 3; axis++) {
          bounds[axis] = Math.min(bounds[axis], points[index + axis]);
          bounds[axis + 3] = Math.max(bounds[axis + 3], points[index + axis]);
        }
    if (!arrays.some(points => points.length)) bounds.fill(0);
    const previous = snapshot.value;
    snapshot.value = { points: new Float32Array(), bounds, grid: previous?.grid || null,
      frames: 0, unsynced: 0, clipped: 0, limited: false,
      preview: sample.preview, undo: sample.undo, redo: sample.redo };
    displayLoad.shown = arrays.reduce((count, points) => count + points.length / 3, 0);
    originalPoints.value = sample.totals.ground + sample.totals.blocked + sample.totals.ceiling;
    initializeClip(new Float32Array(), bounds);
  }
  function scheduleLiveDisplay() {
    clearTimeout(liveDisplayTimer);
    if (!worker || offlineReady.value) return;
    liveDisplayTimer = window.setTimeout(() => worker?.postMessage({ type: "display", display: displayQuery() }), 500);
  }
  function setCamera(position: [number, number, number], distance: number, _matrix: number[]) {
    cameraPosition = position;
    cameraDistance = Number.isFinite(distance) ? distance : 0;
    scheduleLiveDisplay();
  }
  watch(display, () => {
    localStorage.setItem("ros-platform.mapping-display.v1", JSON.stringify(display));
    scheduleLiveDisplay();
  });
  watch(offlineDisplay, value => localStorage.setItem("ros-platform.mapping-offline-display.v1", JSON.stringify(value)));
  watch(archiveRealtime, value => localStorage.setItem("ros-platform.mapping-archive.v1", String(value)));
  const grid = computed<GridImage | null>(() => {
    if ((sessionConfig?.gridSource || config.gridSource) === "topic") return liveGrid.value;
    const local = snapshot.value?.grid;
    return local ? { width: local.size, height: local.size, resolution: local.resolution,
      originX: local.originX, originY: local.originY, z: local.minZ - .02,
      cells: local.cells, sampled: false } : null;
  });
  const repairDraft = ref<import("../lib/mapping/model").RepairDraft | null>(null);
  const visual = computed(() => ({
    pctLayers: pctLayers.value,
    pctCosts: pctCosts.value,
    pctLayerIds: pctLayerIds.value,
    pctEditCategory: pctEditCategory.value,
    pctCostThreshold: pctCostThreshold.value,
    pctVisibility: { ...pctVisibility },
    offlineHeightGradient: !running.value && (imported.value || offlineReady.value),
    repairDraft: repairDraft.value,
    clipBounds: clipBounds.value,
    snapshot: snapshot.value,
    grid: grid.value,
    path: path.value,
    pose: pose.value,
    poseStale: running.value && now.value - lastOdomAt.value > 3000,
    ...view,
  }));
  const inputStatus = computed(() => ({
    cloud: !lastCloudAt.value ? "等待点云" : now.value - lastCloudAt.value > 3000 ? "点云断流" : "点云接收中",
    odom: !lastOdomAt.value ? "等待里程计" : now.value - lastOdomAt.value > 3000 ? "里程计断流" : "里程计接收中",
    path: !lastPathAt.value ? "尚无轨迹更新（静止时可能不发布）" : `轨迹 ${path.value.length / 3} 点（整条替换）`,
    grid: (sessionConfig?.gridSource || config.gridSource) !== "topic" ? "浏览器射线栅格" :
      !lastGridAt.value ? "等待建图端栅格" : now.value - lastGridAt.value > 5000 ? "栅格快照中断" :
        grid.value?.sampled ? "建图端栅格 · 显示已抽样" : "建图端栅格已更新",
  }));
  const status = computed(() =>
    !running.value
      ? hasSession.value
        ? pctSession.value ? "PCT 分类编辑" : offlineReady.value ? archiveWarning.value ? "归档不完整 · 可编辑" : "完整点云编辑" : "快照编辑"
        : "待接收"
      : !connected.value
        ? "连接中 / 已断线"
        : !lastCloudAt.value
          ? "等待点云"
          : now.value - lastCloudAt.value > 3000
            ? "点云断流"
            : "正在接收",
  );
  let worker: Worker | null = null,
    adapter: RosLiveAdapter | null = null;
  let gridWorker: Worker | null = null;
  let gridInFlight = false;
  let gridEpoch = 0;
  let unsubscribe: (() => void)[] = [];
  let sessionConfig: MappingConfig | null = null;
  let previewSpec: FilterSpec | null = null;
  let disposed = false;
  let importSerial = 0;
  let startSerial = 0;
  const history = ref<string[]>([]);
  /** 建图端快照只在后台线程解码，较慢设备跳过中间版本而非阻塞主视图。 */
  function ensureGridWorker() {
    if (gridWorker) return gridWorker;
    gridWorker = new Worker(new URL("../lib/mapping/occupancyPreview.worker.ts", import.meta.url), { type: "module" });
    gridWorker.onmessage = ({ data }) => {
      gridInFlight = false;
      if (data.epoch !== gridEpoch || !running.value) return;
      if (data.type === "error") { message.value = `建图端栅格快照无效：${data.message}`; return; }
      liveGrid.value = data.grid;
      lastGridAt.value = Date.now();
    };
    gridWorker.onerror = event => {
      gridInFlight = false;
      gridWorker?.terminate();
      gridWorker = null;
      message.value = `栅格预览线程失败：${event.message}`;
    };
    return gridWorker;
  }
  function ensureWorker() {
    if (worker) return worker;
    worker = new Worker(
      new URL("../lib/mapping/mapping.worker.ts", import.meta.url),
      { type: "module" },
    );
    worker.onmessage = ({ data }) => {
      if (data.type === "snapshot") {
        snapshot.value = offlineReady.value && offlineSession.value
          ? { ...snapshot.value, grid: data.snapshot.grid, frames: data.snapshot.frames,
              unsynced: data.snapshot.unsynced, clipped: data.snapshot.clipped } as MappingSnapshot
          : data.snapshot;
        if (imported.value && !offlineReady.value)
          displayLoad.shown = data.snapshot.renderPoints.length / 3;
        if (!running.value && (!offlineSession.value || offlineReady.value))
          initializeClip(data.snapshot.points, data.snapshot.bounds);
        if (!archiveFinalizing) busy.value = false;
      }
      if (data.type === "cloudReady") cloudInFlight.value = false;
      if (data.type === "error") {
        if (running.value && /^(cloud|odom):/.test(data.message)) {
          const detail = data.message;
          void stop().then(() => { message.value = `实时预览中止：${detail}；${archiveWarning.value || "请核对归档完整性"}`; });
        } else message.value = data.message;
        if (!archiveFinalizing) busy.value = false;
      }
    };
    worker.onerror = (event) => {
      const detail = event.message;
      release();
      running.value = false;
      worker?.terminate();
      worker = null;
      archiveWarning.value = `浏览器建图 Worker 失败：${detail}；射线栅格可能不完整`;
      if (offlineSession.value) void finalizeArchive();
      else busy.value = false;
      message.value = archiveWarning.value;
    };
    return worker;
  }
  function command(type: string, extra: Record<string, unknown> = {}) {
    busy.value = true;
    ensureWorker().postMessage({ type, ...extra });
  }
  function release() {
    unsubscribe.forEach((f) => f());
    unsubscribe = [];
    adapter?.disconnect();
    adapter = null;
    connected.value = false;
    gridWorker?.terminate();
    gridWorker = null;
    gridInFlight = false;
  }
  async function start() {
    if (starting || running.value) return;
    starting = true;
    const serial = ++startSerial;
    message.value = "正在准备建图接收…";
    busy.value = true;
    try {
      validateMappingConfig(config);
      const provider = values.ros_provider === "gateway" ? "rosbridge" : values.ros_provider || "rosbridge";
      if (
        !enabled.value ||
        !values.ros_bridge_url ||
        provider === "mock"
      )
        throw Error("请先在平台设置连接真实 rosbridge");
      if (hasSession.value) throw Error("当前已有快照，请先导出并新建任务");
      if (archiveRealtime.value) {
        const id = await startLiveArchive(values.ros_bridge_url, config.cloudTopic, config.frame, config.cloudMode);
        if (disposed || serial !== startSerial) {
          void removeOfflinePcd(id).catch(error => console.error("建图临时会话清理失败", error));
          return;
        }
        offlineSession.value = id;
        archiveWarning.value = "";
      } else archiveWarning.value = "实时完整归档已关闭；浏览器累计点数上限会丢弃超量点";
      sessionConfig = cloneMappingConfig(config);
      localStorage.setItem(
        "ros-platform.mapping.v1",
        JSON.stringify(sessionConfig),
      );
      command("reset", { config: {
        ...sessionConfig,
        grid: { ...sessionConfig.grid, enabled: sessionConfig.gridSource === "local" && sessionConfig.grid.enabled },
      } });
      scheduleLiveDisplay();
      path.value = new Float32Array();
      pose.value = null;
      lastOdomAt.value = lastPathAt.value = 0;
      dropped.value = 0;
      lastCloudAt.value = 0;
      liveGrid.value = null;
      gridStatus.value = null;
      lastGridAt.value = 0;
      skippedGridSnapshots.value = 0;
      gridEpoch++;
      history.value = [];
      imported.value = false;
      running.value = true;
      hasSession.value = true;
      const timeout = Math.max(8000, Number(values.timeout_ms) || 8000),
        source = `${provider}:${values.ros_bridge_url}`;
      adapter = createSharedRosLiveAdapter({
        provider,
        url: values.ros_bridge_url,
        timeoutMs: timeout,
        sharedKey: `ros-nav-test:${source}:${timeout}`,
        adapterName: "建图",
        onStatusChange: (s) => (connected.value = s.connected),
        onError: (e) => (message.value = e.message),
      });
      unsubscribe.push(
        adapter.subscribe(config.odomTopic, "nav_msgs/msg/Odometry", (m) => {
          if (!running.value) return;
          try {
            pose.value = decodeMappingPose(m, sessionConfig!.frame);
            lastOdomAt.value = Date.now();
            ensureWorker().postMessage({ type: "odom", message: m });
          } catch (error) { message.value = (error as Error).message; }
        }),
      );
      unsubscribe.push(
        adapter.subscribe(
          config.cloudTopic,
          "sensor_msgs/msg/PointCloud2",
          (m) => {
            if (!running.value) return;
            lastCloudAt.value = Date.now();
            if (cloudInFlight.value) {
              dropped.value++;
              return;
            }
            cloudInFlight.value = true;
            ensureWorker().postMessage({ type: "cloud", message: m });
          },
        ),
      );
      unsubscribe.push(
        adapter.subscribe(
          config.pathTopic,
          "nav_msgs/msg/Path",
          (m) => {
            if (!running.value) return;
            try {
              path.value = decodeMappingPath(m, sessionConfig!.frame);
              lastPathAt.value = Date.now();
            } catch (error) { message.value = (error as Error).message; }
          },
          { throttleRateMs: 500, queueLength: 1 },
        ),
      );
      if (sessionConfig.gridSource === "topic") {
        unsubscribe.push(adapter.subscribe(sessionConfig.gridStatusTopic, "std_msgs/msg/String", m => {
          if (!running.value) return;
          try {
            const next = decodeMappingGridStatus(m);
            if (next.frame_id.replace(/^\//, "") !== sessionConfig?.gridFrame.replace(/^\//, ""))
              throw Error(`建图端状态坐标系 ${next.frame_id} 与配置不一致`);
            const previous = gridStatus.value;
            if (previous && previous.session_id !== next.session_id) {
              gridEpoch++;
              liveGrid.value = null;
              void stop().then(() => { message.value = "建图端已切换会话；为避免混合两轮点云，请新建接收任务"; });
              return;
            }
            if (previous && next.reset_count !== previous.reset_count) {
              gridEpoch++;
              liveGrid.value = null;
              lastGridAt.value = 0;
            }
            gridStatus.value = next;
            if (next.width === 0 || next.height === 0) liveGrid.value = null;
            if (next.state === "failed") message.value = `建图端栅格失败：${next.error || "请查看 ROS 日志"}`;
          } catch (error) { message.value = `建图端栅格状态无效：${(error as Error).message}`; }
        }, { throttleRateMs: 500, queueLength: 1 }));
        unsubscribe.push(adapter.subscribe(sessionConfig.gridTopic, "nav_msgs/msg/OccupancyGrid", m => {
          if (!running.value) return;
          // 二维重置状态已清屏时，丢弃可能晚到的旧非空快照。
          if (gridStatus.value && gridStatus.value.width === 0 && Number(m?.info?.width) > 0) return;
          if (gridInFlight) { skippedGridSnapshots.value++; return; }
          gridInFlight = true;
          try {
            ensureGridWorker().postMessage({ message: m, frame: sessionConfig!.gridFrame,
              z: (gridStatus.value?.min_z ?? sessionConfig!.grid.minZ) - .02, epoch: gridEpoch });
          } catch (error) {
            gridInFlight = false;
            message.value = `建图端栅格无法交给预览线程：${(error as Error).message}`;
          }
        }, { throttleRateMs: 500, queueLength: 1 }));
      }
      const sessionAdapter = adapter;
      void adapter.connect().catch((e) => {
        if (adapter === sessionAdapter) {
          void stop().then(() => { message.value = `建图连接失败：${e.message}；${archiveWarning.value || "请检查归档点数"}`; });
        }
      });
      message.value = sessionConfig.gridSource === "topic"
        ? "正在接收建图端完整栅格快照；三维点云与轨迹独立显示。"
        : config.cloudMode === "map"
          ? "接收完整地图；累计地图不用于射线清空。"
          : "接收逐帧点云，同步位姿后更新射线栅格。";
    } catch (e) {
      if (offlineSession.value && !running.value && serial === startSerial) {
        void removeOfflinePcd(offlineSession.value).catch(error => console.error("建图临时会话清理失败", error));
        offlineSession.value = "";
      }
      if (serial === startSerial && !disposed) {
        message.value = (e as Error).message;
        busy.value = false;
      }
    } finally {
      starting = false;
    }
  }
  /** 归档先于预览封存，失败时保留浏览器已有快照并明确标记不完整。 */
  async function finalizeArchive() {
    if (offlineSession.value) {
      const id = offlineSession.value;
      archiveFinalizing = true;
      busy.value = true;
      message.value = "正在封存原始点云并生成预览…";
      try {
        const result = await stopLiveArchive(id, offlineDisplayQuery());
        offlineReady.value = true;
        acceptOfflineSample(result.sample);
        if (result.status.error || !result.status.frames)
          archiveWarning.value = `实时归档不完整：${result.status.error || "未收到点云帧"}`;
        message.value = archiveWarning.value || "完整点云已封存；显示点数不限制原始编辑与导出。";
      } catch (error) {
        offlineReady.value = false;
        archiveWarning.value = `完整归档未成功：${(error as Error).message}`;
        message.value = archiveWarning.value;
      } finally { archiveFinalizing = false; busy.value = false; }
    } else message.value = "已结束平台接收，ROS 节点继续运行。快照可编辑、导出。";
  }
  async function stop() {
    if (!running.value) return;
    running.value = false;
    release();
    if (worker) command("freeze");
    await finalizeArchive();
  }
  function reset() {
    message.value = "";
    logSession.value++;
    startSerial++;
    importSerial++;
    importAbort?.abort();
    importAbort = null;
    clearTimeout(liveDisplayTimer);
    if (offlineSession.value) void removeOfflinePcd(offlineSession.value).catch(error => {
      message.value = `临时会话清理失败：${error.message}；请重启后端并检查临时目录`;
    });
    offlineSession.value = "";
    if (pctSession.value) void removeMappingPct(pctSession.value, pctAccessToken()).catch(error => {
      message.value = `PCT 临时会话清理失败：${error.message}`;
    });
    pctSession.value = "";
    pctLayers.value = null;
    pctCosts.value = null;
    pctLayerIds.value = null;
    pctTotals.value = null;
    pctLayerCount.value = 0;
    pctCostThreshold.value = 20;
    originalPoints.value = 0;
    offlineReady.value = false;
    displayLoad.shown = 0;
    archiveFinalizing = false;
    archiveWarning.value = "";
    liveGrid.value = null;
    gridStatus.value = null;
    lastGridAt.value = 0;
    skippedGridSnapshots.value = 0;
    gridEpoch++;
    release();
    running.value = false;
    worker?.terminate();
    worker = null;
    busy.value = false;
    cloudInFlight.value = false;
    snapshot.value = null;
    clipBounds.value = null;
    clipOriginal.value = null;
    clipPanelOpen.value = false;
    path.value = new Float32Array();
    pose.value = null;
    lastOdomAt.value = lastPathAt.value = lastCloudAt.value = 0;
    hasSession.value = false;
    imported.value = false;
    importing.value = false;
    sessionConfig = null;
    history.value = [];
    message.value = "新任务已就绪";
  }
  function preview(spec: FilterSpec) {
    if (running.value || busy.value) return;
    if (pctSession.value) {
      if (!pctVisibility[pctEditCategory.value]) { message.value = "请先显示要处理的 PCT 类别"; return; }
      if (spec.kind === "polygon") { message.value = "请使用主视图圈选"; return; }
      let query: OfflineDisplayQuery;
      try { query = offlineDisplayQuery(); }
      catch (error) { message.value = (error as Error).message; return; }
      const id = pctSession.value;
      const selection = activeClipSelection();
      const effective = selection ? { ...spec, selection } as FilterSpec : spec;
      previewSpec = effective;
      busy.value = true;
      message.value = `正在逐层处理完整 PCT 的${pctEditCategory.value}类别…`;
      void previewMappingPct(id, pctEditCategory.value, effective, query, pctAccessToken())
        .then(sample => {
          acceptPctSample(sample);
          if (id === pctSession.value) message.value = sample.previewConflicts
            ? `PCT 预览已就绪；${sample.previewConflicts} 个结果点与其他地表类别冲突，已跳过且未覆盖原类别。请检查预览后再确认。`
            : "PCT 分类处理预览已就绪；确认后按原层回写所选类别。";
        }).catch(error => { message.value = `PCT 处理失败：${error.message}`; })
        .finally(() => { busy.value = false; });
      return;
    }
    if (spec.kind === "surfaceRepair" && (!offlineReady.value || !offlineSession.value)) {
      message.value = "地表修补需要完整点云会话，请先导入 PCD 或结束完整归档";
      return;
    }
    const selection = activeClipSelection();
    const effectiveSpec = selection ? { ...spec, selection } as FilterSpec : spec;
    previewSpec = effectiveSpec;
    if (offlineReady.value && offlineSession.value) {
      let query: OfflineDisplayQuery;
      try { query = offlineDisplayQuery(); }
      catch (error) { message.value = (error as Error).message; return; }
      if (spec.kind === "polygon") {
        message.value = "当前点云后端不支持此类平面多边形；请使用主视图圈选";
        return;
      }
      const id = offlineSession.value;
      busy.value = true;
      message.value = spec.kind === "sor" || spec.kind === "radius"
        ? "正在对完整点云建立空间索引并执行邻域滤波…"
        : "正在处理完整点云…";
      void previewOfflinePcd(id, effectiveSpec, query).then(sample => {
        acceptOfflineSample(sample);
        if (id === offlineSession.value)
          message.value = sample.repair ? `修补预览：新增 ${sample.repair.added} 点；参考 ${sample.repair.support} 点，内点比例 ${(sample.repair.inlier_ratio * 100).toFixed(1)}%，拟合误差 ${(sample.repair.rmse * 1000).toFixed(1)} mm。青色为新增点样本，确认后才合并。` : `完整点云处理预览已就绪：保留 ${sample.totalPoints.toLocaleString()} 点；确认后才会替换原始编辑阶段。`;
      })
        .catch(error => { message.value = `处理失败：${error.message}`; })
        .finally(() => { busy.value = false; });
      return;
    }
    command("preview", { spec: effectiveSpec });
  }
  function edit(type: "apply" | "discard" | "undo" | "redo") {
    if (running.value || busy.value) return;
    if (pctSession.value) {
      let query: OfflineDisplayQuery;
      try { query = offlineDisplayQuery(); }
      catch (error) { message.value = (error as Error).message; return; }
      const id = pctSession.value;
      busy.value = true;
      void editMappingPct(id, type, query, pctAccessToken()).then(sample => {
        acceptPctSample(sample);
        history.value.push(`${new Date().toISOString()} pct:${type}${type === "apply" ? " " + JSON.stringify({ category: pctEditCategory.value, spec: previewSpec }) : ""}`);
        message.value = `PCT ${type === "apply" ? "处理已应用" : type === "discard" ? "预览已取消" : type === "undo" ? "已撤销" : "已重做"}。`;
      }).catch(error => { message.value = `PCT 编辑失败：${error.message}`; })
        .finally(() => { busy.value = false; });
      return;
    }
    if (offlineReady.value && offlineSession.value) {
      let query: OfflineDisplayQuery;
      try { query = offlineDisplayQuery(); }
      catch (error) { message.value = (error as Error).message; return; }
      busy.value = true;
      void editOfflinePcd(offlineSession.value, type, query).then(acceptOfflineSample)
        .catch(error => { message.value = `编辑失败：${error.message}`; })
        .finally(() => { busy.value = false; });
    } else command(type);
    history.value.push(
      `${new Date().toISOString()} ${type}${type === "apply" ? " " + JSON.stringify(previewSpec) : ""}`,
    );
  }
  async function importPcd(file: File) {
    if (running.value || busy.value || hasSession.value) {
      message.value = "请先新建任务再导入 PCD";
      return;
    }
    busy.value = true;
    importing.value = true;
    const serial = ++importSerial;
    message.value = `正在读取点云 ${file.name}…`;
    try {
      validateMappingConfig(config);
      const header = await file.slice(0, 16384).text();
      if (disposed || serial !== importSerial) return;
      const compressed = /^DATA\s+binary_compressed\s*$/im.test(header);
      if (!compressed) {
        importAbort = new AbortController();
        const sample = await importOfflinePcd(file, importAbort.signal, offlineDisplayQuery());
        if (disposed || serial !== importSerial) {
          void removeOfflinePcd(sample.sessionId).catch(error => console.error("建图临时会话清理失败", error));
          return;
        }
        sessionConfig = cloneMappingConfig(config);
        offlineSession.value = sample.sessionId;
        offlineReady.value = true;
        acceptOfflineSample(sample);
        hasSession.value = true;
        imported.value = true;
        busy.value = false;
        message.value = `已读取原始 XYZ ${sample.totalPoints.toLocaleString()} 点，当前显示 ${displayLoad.shown.toLocaleString()} 点；编辑与导出仍使用完整 PCD。`;
        return;
      }
      const buffer = await file.arrayBuffer();
      if (disposed || serial !== importSerial) return;
      const cloud = new PCDLoader().parse(buffer);
      const position = cloud.geometry.getAttribute("position");
      if (!position || position.count === 0) {
        cloud.geometry.dispose();
        cloud.material.dispose();
        throw Error("PCD 中没有可用的 XYZ 点；请检查文件头和坐标数据");
      }
      const points = Float32Array.from(
        position.array,
      );
      cloud.geometry.dispose();
      cloud.material.dispose();
      sessionConfig = cloneMappingConfig(config);
      command("reset", { config: sessionConfig });
      const query = offlineDisplayQuery();
      command("import", { points, displayVoxel: "displayVoxel" in query ? query.displayVoxel : null });
      hasSession.value = true;
      imported.value = true;
      message.value =
        "已导入 XYZ 点云；PCD 不含逐帧射线历史，无法据此推断空闲区域。";
    } catch (e) {
      if (serial === importSerial) {
        if (offlineSession.value && !hasSession.value) {
          const id = offlineSession.value;
          offlineSession.value = "";
          offlineReady.value = false;
          originalPoints.value = 0;
          void removeOfflinePcd(id).catch(error => console.error("导入失败后的临时会话清理失败", error));
        }
        message.value = `导入失败：${(e as Error).message}`;
        busy.value = false;
      }
    } finally {
      if (serial === importSerial) importing.value = false;
      if (serial === importSerial) importAbort = null;
    }
  }
  /** pickle 整图留在后端五通道栅格，浏览器只接收分类显示样本。 */
  async function importPct(file: File) {
    if (running.value || busy.value || hasSession.value) {
      message.value = "请先新建任务再导入 PCT pickle";
      return;
    }
    busy.value = true;
    importing.value = true;
    const serial = ++importSerial;
    message.value = `正在读取 PCT 层析 ${file.name}…`;
    importAbort = new AbortController();
    try {
      const sample = await importMappingPct(file, offlineDisplayQuery(), pctAccessToken(),
        pctImportThreshold.value, pctImportBodyHeight.value, importAbort.signal);
      if (disposed || serial !== importSerial) {
        await removeMappingPct(sample.sessionId, pctAccessToken());
        return;
      }
      pctSession.value = sample.sessionId;
      offlineReady.value = true;
      hasSession.value = true;
      imported.value = true;
      acceptPctSample(sample);
      message.value = `已读取完整 PCT 五通道栅格；当前显示 ${displayLoad.shown.toLocaleString()} 点，处理和导出保留类别与层号。`;
    } catch (error) {
      if (serial === importSerial) message.value = `PCT 导入失败：${(error as Error).message}`;
    } finally {
      if (serial === importSerial) { busy.value = false; importing.value = false; importAbort = null; }
    }
  }
  function download(
    name: string,
    data: BlobPart,
    type = "application/octet-stream",
  ) {
    const url = URL.createObjectURL(new Blob([data], { type })),
      a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function exportFile(kind: "pcd" | "pickle" | "pgm" | "yaml" | "json" | "trajectory") {
    const s = snapshot.value;
    if (!s || running.value || busy.value || s.preview) {
      message.value = "结束接收并应用或取消预览后再导出";
      return;
    }
    const name =
      outputName.value.replace(/[^\p{L}\p{N}_-]/gu, "_") || "mapping";
    if (pctSession.value) {
      if (kind !== "pickle") { message.value = "PCT 结果请导出完整 pickle；其他格式不能保留类别和代价"; return; }
      void fetch(mappingPctDownloadUrl(pctSession.value, name), {
        headers: pctAccessToken() ? { "X-PCT-Access-Token": pctAccessToken() } : {},
      }).then(async response => {
        if (!response.ok) throw Error((await response.json().catch(() => ({}))).detail || `导出失败：${response.status}`);
        download(`${name}.pickle`, await response.arrayBuffer());
      }).catch(error => { message.value = `PCT 导出失败：${error.message}`; });
      return;
    }
    if (kind === "pcd") {
      if (offlineReady.value && offlineSession.value) {
        const link = document.createElement("a");
        link.href = offlinePcdDownloadUrl(offlineSession.value, name);
        link.download = `${name}.pcd`;
        link.click();
        return;
      }
      download(`${name}.pcd`, Uint8Array.from(encodePcd(s.points)).buffer);
    } else if (kind === "pgm" || kind === "yaml") {
      if (sessionConfig?.gridSource === "topic") {
        message.value = "权威 PGM/YAML 由建图端保存；请从该会话的 map.yaml 与 raster 目录获取完整文件";
        return;
      }
      if (!s.grid || !s.grid.cells.some((v) => v !== 205)) {
        message.value = "尚无有效同步射线观测，不能导出导航栅格";
        return;
      }
      if (kind === "pgm")
        download(`${name}.pgm`, Uint8Array.from(encodePgm(s.grid)).buffer);
      else download(`${name}.yaml`, encodeMapYaml(name, s.grid), "text/yaml");
    } else if (kind === "trajectory") {
      const rows = ["x,y,z"];
      for (let i = 0; i < path.value.length; i += 3)
        rows.push(Array.from(path.value.subarray(i, i + 3)).join(","));
      download(`${name}_path.csv`, rows.join("\n"), "text/csv");
    } else
      download(
        `${name}_session.json`,
        JSON.stringify(
          {
            version: 1,
            createdAt: new Date().toISOString(),
            config: sessionConfig,
            points: totalPoints.value,
            displayPoints: s.points.length / 3,
            frames: s.frames,
            unsynced: s.unsynced,
            dropped: dropped.value,
            clipped: s.clipped,
            limited: s.limited,
            history: history.value,
            gridSource: sessionConfig?.gridSource === "topic" ? "建图端权威栅格预览；浏览器不导出抽样图" :
              "原始同步扫描，点云编辑不改写射线证据",
            gridStatus: gridStatus.value,
            pointFields: "XYZ only",
          },
          null,
          2,
        ),
        "application/json",
      );
  }
  const timer = setInterval(() => {
    now.value = Date.now();
    if (running.value && offlineSession.value && !liveStatusPending) {
      liveStatusPending = true;
      const id = offlineSession.value;
      void liveArchiveStatus(id).then(status => {
        if (id !== offlineSession.value || !running.value) return;
        originalPoints.value = status.points;
        if (status.error || !status.running) {
          archiveWarning.value = `实时原始点云归档中断：${status.error || "连接已断开"}；本次数据可能不完整`;
          message.value = archiveWarning.value;
        }
      }).catch(error => { archiveWarning.value = `归档状态不可用：${error.message}`; })
        .finally(() => { liveStatusPending = false; });
    }
    if (running.value && !busy.value)
      ensureWorker().postMessage({ type: "snapshot" });
  }, 1000);
  watch(
    () => [enabled.value, values.ros_bridge_url, values.ros_provider],
    () => {
      if (running.value) stop();
    },
  );
  onBeforeUnmount(() => {
    disposed = true;
    startSerial++;
    clearInterval(timer);
    clearTimeout(liveDisplayTimer);
    importAbort?.abort();
    if (offlineSession.value) void removeOfflinePcd(offlineSession.value).catch(error => console.error("建图临时会话清理失败", error));
    if (pctSession.value) void removeMappingPct(pctSession.value, pctAccessToken()).catch(error => console.error("PCT 临时会话清理失败", error));
    release();
    worker?.terminate();
  });
  return {
    config,
    message,
    progressLog,
    snapshot,
    grid,
    gridStatus,
    skippedGridSnapshots,
    path,
    running,
    busy,
    dropped,
    hasSession,
    imported,
    importing,
    display,
    offlineDisplay,
    displayLoad,
    applyOfflineDisplay,
    archiveRealtime,
    archiveWarning,
    totalPoints,
    offlineSession,
    pctSession,
    pctImportThreshold,
    pctImportBodyHeight,
    pctLayerCount,
    pctLayers,
    pctTotals,
    pctVisibility,
    pctEditCategory,
    offlineReady,
    originalPoints,
    repairDraft,
    clipBounds,
    clipOriginal,
    clipPanelOpen,
    setClipBounds,
    resetClipBounds,
    setCamera,
    view,
    visual,
    status,
    inputStatus,
    pose,
    outputName,
    start,
    stop,
    reset,
    preview,
    edit,
    importPcd,
    importPct,
    exportFile,
  };
}
export type MappingController = ReturnType<typeof useMapping>;
