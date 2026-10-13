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
  type FilterSpec,
} from "../lib/mapping/model";
import { encodePgm } from "../lib/mapping/grid";
import { decodeMappingPose, decodeMappingPath } from "../lib/mapping/messages";
import { encodePcd, encodeMapYaml } from "../lib/mapping/export";
import { PCDLoader } from "three/examples/jsm/loaders/PCDLoader.js";
import {
  editOfflinePcd, importOfflinePcd, liveArchiveStatus, offlinePcdDownloadUrl,
  previewOfflinePcd, removeOfflinePcd, sampleOfflinePcd, startLiveArchive,
  stopLiveArchive, type OfflineDisplayQuery, type OfflineSample,
} from "../lib/mapping/offlineClient";

/** 所有订阅从显式开始建立；退出工作模式仅隐藏图层，结束接收后才允许编辑快照。 */
export function useMapping(
  enabled: Ref<boolean>,
  values: Record<string, string>,
) {
  const config = reactive<MappingConfig>(structuredClone(defaultMappingConfig));
  const message = ref(
    "配置话题后开始接收；SuperLIO 或 rosbag 回放需在 ROS 主机启动。",
  );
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
  const display = reactive({ budget: 60000, adaptive: true, nearRadiusFactor: 1.5, nearShare: .75 });
  const archiveRealtime = ref(true);
  try {
    const saved = JSON.parse(localStorage.getItem("ros-platform.mapping-display.v1") || "null");
    if (saved && Number.isInteger(saved.budget) && saved.budget >= 1000 && saved.budget <= 300000 &&
      typeof saved.adaptive === "boolean" && Number.isFinite(saved.nearRadiusFactor) && saved.nearRadiusFactor >= .1 && saved.nearRadiusFactor <= 10 &&
      Number.isFinite(saved.nearShare) && saved.nearShare >= 0 && saved.nearShare <= 1) Object.assign(display, saved);
    archiveRealtime.value = localStorage.getItem("ros-platform.mapping-archive.v1") !== "false";
  } catch { /* 配置损坏时使用安全默认值。 */ }
  const offlineSession = ref("");
  const originalPoints = ref(0);
  const archiveWarning = ref("");
  const totalPoints = computed(() => offlineSession.value && originalPoints.value ? originalPoints.value : (snapshot.value?.points.length || 0) / 3);
  let cameraPosition: [number, number, number] = [0, 0, 0];
  let cameraDistance = 0;
  let sampleTimer: number | undefined;
  let liveDisplayTimer: number | undefined;
  let resampling = false;
  let resamplePending = false;
  let sampleRevision = 0;
  const offlineReady = ref(false);
  let importAbort: AbortController | null = null;
  let liveStatusPending = false;
  let starting = false;
  let archiveFinalizing = false;
  function displayQuery(): OfflineDisplayQuery {
    return {
      budget: Math.min(300000, Math.max(1000, Math.round(Number(display.budget) || 60000))),
      camera: cameraPosition,
      radius: display.adaptive ? Math.min(100000, Math.max(0, cameraDistance * Number(display.nearRadiusFactor))) : 0,
      nearShare: Math.min(1, Math.max(0, Number(display.nearShare) || 0)),
    };
  }
  function acceptOfflineSample(sample: OfflineSample) {
    if (sample.sessionId !== offlineSession.value) return;
    originalPoints.value = sample.totalPoints;
    const previous = snapshot.value;
    snapshot.value = {
      points: sample.points, bounds: sample.bounds, grid: previous?.grid || null, frames: previous?.frames || 0,
      unsynced: previous?.unsynced || 0, clipped: previous?.clipped || 0,
      limited: false, preview: sample.preview, undo: sample.undo, redo: sample.redo,
    };
  }
  /** 相机停止变化后才请求新样本，避免大文件扫描与拖动帧率相互争抢。 */
  function scheduleSample() {
    clearTimeout(sampleTimer);
    if (!offlineReady.value || !offlineSession.value) return;
    sampleTimer = window.setTimeout(async () => {
      if (busy.value || resampling) { resamplePending = true; return; }
      const id = offlineSession.value;
      const revision = sampleRevision;
      resampling = true;
      try {
        const sample = await sampleOfflinePcd(id, displayQuery());
        if (revision === sampleRevision && !busy.value) acceptOfflineSample(sample);
      }
      catch (error) { if (id === offlineSession.value) message.value = `视图刷新失败：${(error as Error).message}`; }
      finally {
        resampling = false;
        if (resamplePending) { resamplePending = false; scheduleSample(); }
      }
    }, 900);
  }
  function scheduleLiveDisplay() {
    clearTimeout(liveDisplayTimer);
    if (!worker || offlineReady.value) return;
    liveDisplayTimer = window.setTimeout(() => worker?.postMessage({ type: "display", display: displayQuery() }), 500);
  }
  function setCamera(position: [number, number, number], distance: number) {
    cameraPosition = position;
    cameraDistance = Number.isFinite(distance) ? distance : 0;
    scheduleSample();
    scheduleLiveDisplay();
  }
  watch(display, () => {
    localStorage.setItem("ros-platform.mapping-display.v1", JSON.stringify(display));
    scheduleSample();
    scheduleLiveDisplay();
  });
  watch(archiveRealtime, value => localStorage.setItem("ros-platform.mapping-archive.v1", String(value)));
  const visual = computed(() => ({
    snapshot: snapshot.value,
    path: path.value,
    pose: pose.value,
    poseStale: running.value && now.value - lastOdomAt.value > 3000,
    ...view,
  }));
  const inputStatus = computed(() => ({
    cloud: !lastCloudAt.value ? "等待点云" : now.value - lastCloudAt.value > 3000 ? "点云断流" : "点云接收中",
    odom: !lastOdomAt.value ? "等待里程计" : now.value - lastOdomAt.value > 3000 ? "里程计断流" : "里程计接收中",
    path: !lastPathAt.value ? "尚无轨迹更新（静止时可能不发布）" : `轨迹 ${path.value.length / 3} 点（整条替换）`,
  }));
  const status = computed(() =>
    !running.value
      ? hasSession.value
        ? offlineReady.value ? archiveWarning.value ? "归档不完整 · 可编辑" : "完整点云编辑" : "快照编辑"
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
  let unsubscribe: (() => void)[] = [];
  let sessionConfig: MappingConfig | null = null;
  let previewSpec: FilterSpec | null = null;
  let disposed = false;
  let importSerial = 0;
  let startSerial = 0;
  const history = ref<string[]>([]);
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
  }
  async function start() {
    if (starting || running.value) return;
    starting = true;
    const serial = ++startSerial;
    busy.value = true;
    try {
      validateMappingConfig(config);
      if (
        !enabled.value ||
        !values.ros_bridge_url ||
        values.ros_provider === "mock"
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
      command("reset", { config: sessionConfig });
      scheduleLiveDisplay();
      path.value = new Float32Array();
      pose.value = null;
      lastOdomAt.value = lastPathAt.value = 0;
      dropped.value = 0;
      lastCloudAt.value = 0;
      history.value = [];
      imported.value = false;
      running.value = true;
      hasSession.value = true;
      const timeout = Math.max(8000, Number(values.timeout_ms) || 8000),
        source = `${values.ros_provider || "rosbridge"}:${values.ros_bridge_url}`;
      adapter = createSharedRosLiveAdapter({
        provider: values.ros_provider || "rosbridge",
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
      const sessionAdapter = adapter;
      void adapter.connect().catch((e) => {
        if (adapter === sessionAdapter) {
          void stop().then(() => { message.value = `建图连接失败：${e.message}；${archiveWarning.value || "请检查归档点数"}`; });
        }
      });
      message.value =
        config.cloudMode === "map"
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
        const result = await stopLiveArchive(id, displayQuery());
        acceptOfflineSample(result.sample);
        if (result.status.error || !result.status.frames)
          archiveWarning.value = `实时归档不完整：${result.status.error || "未收到点云帧"}`;
        offlineReady.value = true;
        message.value = archiveWarning.value || "完整点云已封存；显示点数不限制原始编辑与导出。";
      } catch (error) {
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
    startSerial++;
    importSerial++;
    importAbort?.abort();
    sampleRevision++;
    importAbort = null;
    clearTimeout(sampleTimer);
    clearTimeout(liveDisplayTimer);
    if (offlineSession.value) void removeOfflinePcd(offlineSession.value).catch(error => {
      message.value = `临时会话清理失败：${error.message}；请重启后端并检查临时目录`;
    });
    offlineSession.value = "";
    originalPoints.value = 0;
    offlineReady.value = false;
    archiveFinalizing = false;
    archiveWarning.value = "";
    release();
    running.value = false;
    worker?.terminate();
    worker = null;
    busy.value = false;
    cloudInFlight.value = false;
    snapshot.value = null;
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
    previewSpec = spec;
    if (offlineReady.value && offlineSession.value) {
      sampleRevision++;
      if (spec.kind === "polygon") {
        message.value = "当前点云后端不支持此类平面多边形；请使用主视图圈选";
        return;
      }
      const id = offlineSession.value;
      busy.value = true;
      message.value = spec.kind === "sor" || spec.kind === "radius"
        ? "正在对完整点云建立空间索引并执行邻域滤波…"
        : "正在处理完整点云…";
      void previewOfflinePcd(id, spec, displayQuery()).then(sample => {
        acceptOfflineSample(sample);
        if (id === offlineSession.value)
          message.value = `完整点云处理预览已就绪：保留 ${sample.totalPoints.toLocaleString()} 点；确认后才会替换原始编辑阶段。`;
      })
        .catch(error => { message.value = `处理失败：${error.message}`; })
        .finally(() => { busy.value = false; if (resamplePending) scheduleSample(); });
      return;
    }
    command("preview", { spec });
  }
  function edit(type: "apply" | "discard" | "undo" | "redo") {
    if (running.value || busy.value) return;
    if (offlineReady.value && offlineSession.value) {
      sampleRevision++;
      busy.value = true;
      void editOfflinePcd(offlineSession.value, type, displayQuery()).then(acceptOfflineSample)
        .catch(error => { message.value = `编辑失败：${error.message}`; })
        .finally(() => { busy.value = false; if (resamplePending) scheduleSample(); });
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
    try {
      validateMappingConfig(config);
      const header = await file.slice(0, 16384).text();
      if (disposed || serial !== importSerial) return;
      const compressed = /^DATA\s+binary_compressed\s*$/im.test(header);
      if (file.size > 8 * 1024 ** 3) throw Error("PCD 超过 8 GB 上传上限");
      if (compressed && file.size > 100 * 1024 * 1024)
        throw Error("大文件 binary_compressed 尚不支持流式编辑，请先转为 binary PCD");
      if (!compressed) {
        importAbort = new AbortController();
        let sample: OfflineSample | null = null;
        try {
          sample = await importOfflinePcd(file, importAbort.signal);
        } catch (backendError) {
          if (disposed || serial !== importSerial) return;
          if (file.size > 100 * 1024 * 1024) throw backendError;
          message.value = `本机大点云服务不可用，使用浏览器小文件模式：${(backendError as Error).message}`;
        }
        if (sample) {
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
          message.value = `已保留原始 XYZ ${sample.totalPoints.toLocaleString()} 点；主视图显示 ${sample.points.length / 3} 点。离线 PCD 不含射线历史。`;
          scheduleSample();
          return;
        }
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
      if (points.length > 3000000) throw Error("浏览器编辑上限为 100 万点");
      sessionConfig = cloneMappingConfig(config);
      command("reset", { config: sessionConfig });
      command("import", { points });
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
  function exportFile(kind: "pcd" | "pgm" | "yaml" | "json" | "trajectory") {
    const s = snapshot.value;
    if (!s || running.value || busy.value || s.preview) {
      message.value = "结束接收并应用或取消预览后再导出";
      return;
    }
    const name =
      outputName.value.replace(/[^\p{L}\p{N}_-]/gu, "_") || "mapping";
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
            gridSource: "原始同步扫描，点云编辑不改写射线证据",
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
    clearTimeout(sampleTimer);
    clearTimeout(liveDisplayTimer);
    importAbort?.abort();
    if (offlineSession.value) void removeOfflinePcd(offlineSession.value).catch(error => console.error("建图临时会话清理失败", error));
    release();
    worker?.terminate();
  });
  return {
    config,
    message,
    snapshot,
    path,
    running,
    busy,
    dropped,
    hasSession,
    imported,
    importing,
    display,
    archiveRealtime,
    archiveWarning,
    totalPoints,
    offlineSession,
    offlineReady,
    originalPoints,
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
    exportFile,
  };
}
export type MappingController = ReturnType<typeof useMapping>;
