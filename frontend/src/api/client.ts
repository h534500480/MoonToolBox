// 功能说明：平台四模块与公共 ROS、文件服务的类型化客户端。
import type {
  BrowseDialogPayload,
  ToolDefinition,
  ToolRunResponse,
  RosDataSourceConfig,
  RosInspectionResponse,
  RosRuntimeParamsResponse,
  NavRecordingFileListResponse,
  NavRecordingSavePayload,
  RosTopicListResponse,
} from "../types";
import { loadRemoteSecrets } from "../lib/localSecrets";

const API_BASE = "/api";

export function buildBackendImageUrl(path: string, cacheKey = ""): string {
  const query = new URLSearchParams({ path });
  if (cacheKey) {
    query.set("t", cacheKey);
  }
  return `${API_BASE}/files/image?${query.toString()}`;
}

export async function fetchTools(): Promise<ToolDefinition[]> {
  const response = await fetch(`${API_BASE}/tools`);
  if (!response.ok) {
    throw new Error("Failed to load tools");
  }
  return response.json();
}

export async function runTool(
  toolKey: string,
  values: Record<string, string>,
): Promise<ToolRunResponse> {
  const response = await fetch(`${API_BASE}/tools/${toolKey}/run`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ values }),
  });
  if (!response.ok) {
    let detail = "Failed to run tool";
    try {
      const data = await response.json();
      detail = data.detail ?? detail;
    } catch {
      // Keep fallback message.
    }
    throw new Error(detail);
  }
  return response.json();
}

export interface PctGenerateJob {
  id: string;
  status: "idle" | "running" | "success" | "error" | "canceled";
  message: string;
  logs: string[];
  output_path: string;
}

async function pctGenerateHeaders(): Promise<Record<string, string>> {
  const local = ["localhost", "127.0.0.1"].includes(window.location.hostname);
  if (local) return { "Content-Type": "application/json" };
  if (window.location.protocol !== "https:") throw new Error("局域网 PCT 生成须通过 HTTPS 页面访问");
  const token = (await loadRemoteSecrets())?.accessToken;
  if (!token) throw new Error("请先在平台设置保存局域网远程命令访问令牌");
  return { "Content-Type": "application/json", "X-PCT-Access-Token": token };
}

/** PCD 切片页的独立长任务；后端持有进程，页面切换后仍可恢复进度。 */
export async function pctGenerateRequest(method: "GET" | "POST", values?: Record<string, string>): Promise<PctGenerateJob> {
  const response = await fetch(`${API_BASE}/tools/pcd_tile/pct-generate`, {
    method, headers: await pctGenerateHeaders(),
    ...(values ? { body: JSON.stringify(values) } : {}),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.detail || `PCT 生成请求失败：HTTP ${response.status}`);
  }
  return response.json();
}

export async function cancelPctGenerate(id: string): Promise<PctGenerateJob> {
  const response = await fetch(`${API_BASE}/tools/pcd_tile/pct-generate/${encodeURIComponent(id)}/cancel`,
    { method: "POST", headers: await pctGenerateHeaders() });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.detail || `PCT 取消失败：HTTP ${response.status}`);
  }
  return response.json();
}

export async function fetchRosDataSourceConfig(): Promise<RosDataSourceConfig> {
  const response = await fetch(`${API_BASE}/ros/data-source`, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) {
    throw new Error("Failed to load ROS data source config");
  }
  return response.json();
}

export async function saveRosDataSourceConfig(
  payload: RosDataSourceConfig,
): Promise<RosDataSourceConfig> {
  const response = await fetch(`${API_BASE}/ros/data-source`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error("Failed to save ROS data source config");
  }
  return response.json();
}

export async function inspectRosDataSource(
  payload: RosDataSourceConfig,
): Promise<RosInspectionResponse> {
  const response = await fetch(`${API_BASE}/ros/data-source/inspect`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    let detail = "Failed to inspect ROS data source";
    try {
      const data = await response.json();
      detail = data.detail ?? detail;
    } catch {
      // Keep fallback message.
    }
    throw new Error(detail);
  }
  return response.json();
}

export async function fetchRosTopics(
  payload: RosDataSourceConfig,
): Promise<RosTopicListResponse> {
  const response = await fetch(`${API_BASE}/ros/topics`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    let detail = "Failed to load ROS topics";
    try {
      const data = await response.json();
      detail = data.detail ?? detail;
    } catch {
      // Keep fallback message.
    }
    throw new Error(detail);
  }
  return response.json();
}

export async function fetchRosRuntimeParams(
  payload: RosDataSourceConfig,
): Promise<RosRuntimeParamsResponse> {
  const response = await fetch(`${API_BASE}/ros/runtime-params`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    let detail = "Failed to load ROS runtime params";
    try {
      const data = await response.json();
      detail = data.detail ?? detail;
    } catch {
      // Keep fallback message.
    }
    throw new Error(detail);
  }
  return response.json();
}

export async function browsePath(
  payload: BrowseDialogPayload,
): Promise<string> {
  const response = await fetch(`${API_BASE}/dialogs/browse`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error("Failed to open browse dialog");
  }
  const data = await response.json();
  return data.path ?? "";
}

export async function openLocalPath(path: string): Promise<void> {
  const response = await fetch(`${API_BASE}/dialogs/open-path`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ path }),
  });
  if (!response.ok) {
    let detail = "Failed to open path";
    try {
      const data = await response.json();
      detail = data.detail ?? detail;
    } catch {
      // Keep fallback message.
    }
    throw new Error(detail);
  }
}

export async function fetchNavRecordingFiles(): Promise<NavRecordingFileListResponse> {
  const response = await fetch(`${API_BASE}/nav-recordings`);
  if (!response.ok) {
    throw new Error("Failed to load nav recordings");
  }
  return response.json();
}

export async function saveNavRecording(
  payload: NavRecordingSavePayload,
): Promise<NavRecordingFileListResponse> {
  const response = await fetch(`${API_BASE}/nav-recordings`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    let detail = "Failed to save nav recording";
    try {
      const data = await response.json();
      detail = data.detail ?? detail;
    } catch {
      // Keep fallback message.
    }
    throw new Error(detail);
  }
  return response.json();
}

export async function deleteNavRecording(
  path: string,
): Promise<NavRecordingFileListResponse> {
  const response = await fetch(`${API_BASE}/nav-recordings`, {
    method: "DELETE",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ path }),
  });
  if (!response.ok) {
    let detail = "Failed to delete nav recording";
    try {
      const data = await response.json();
      detail = data.detail ?? detail;
    } catch {
      // Keep fallback message.
    }
    throw new Error(detail);
  }
  return response.json();
}

export async function fetchLocalTextFile(path: string): Promise<string> {
  const query = new URLSearchParams({ path });
  const response = await fetch(`${API_BASE}/files/text?${query.toString()}`);
  if (!response.ok) {
    let detail = "Failed to read text file";
    try {
      const data = await response.json();
      detail = data.detail ?? detail;
    } catch {
      // Keep fallback message.
    }
    throw new Error(detail);
  }
  const data = await response.json();
  return data.content ?? "";
}

export interface TilePreviewResponse {
  point_count: number;
  xmin: number;
  xmax: number;
  ymin: number;
  ymax: number;
  zmin: number;
  zmax: number;
  estimated_tiles: number;
}

export async function fetchPcdTilePreview(
  path: string,
  tileSize: string,
): Promise<TilePreviewResponse> {
  const query = new URLSearchParams({
    path,
    tile_size: tileSize || "20.0",
  });
  const response = await fetch(
    `${API_BASE}/tools/pcd_tile/preview?${query.toString()}`,
  );
  if (!response.ok) {
    throw new Error("Failed to preview pcd tile");
  }
  return response.json();
}

export interface GlobalRelocalizationCandidateItem {
  place_id?: number;
  candidate_id: number;
  x: number;
  y: number;
  z: number;
  roll_deg: number;
  pitch_deg: number;
  canonical_yaw_deg?: number;
  yaw_deg: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  observability_score: number;
  hit_count: number;
  hit_ratio: number;
  visible_sector_count: number;
  descriptor_nonzero_ratio: number;
  source: string;
  locked: boolean;
  label: string;
  original_candidate_id: number;
  z_frame?: "ground" | "base_link" | string;
}

export interface GlobalRelocalizationPcdPreviewResponse {
  path: string;
  point_count: number;
  sampled_count: number;
  bounds: Record<string, number>;
  points: number[][];
}

export interface NavOfflineMapInfo {
  yaml_path: string;
  image_path: string;
  resolution: number;
  origin: number[];
  width: number;
  height: number;
  bounds: Record<string, number>;
  occupied_thresh?: number;
  free_thresh?: number;
  negate?: number;
}

export interface NavOfflinePcdPreview {
  path: string;
  input_points: number;
  sampled_count: number;
  voxel_leaf_m: number;
  input_bounds: Record<string, number>;
  sampled_bounds: Record<string, number>;
  points: number[][];
}

export interface NavOfflineOccupancyPreview {
  voxel_m: number;
  occupied_count: number;
  displayed_count?: number;
  truncated?: boolean;
  voxels: number[][];
}

export interface NavOfflineMapPreviewResponse {
  pcd: NavOfflinePcdPreview;
  occupancy: NavOfflineOccupancyPreview;
  map: NavOfflineMapInfo | null;
}

export interface NavOfflineMapRaycastResponse {
  hit: boolean;
  x?: number;
  y?: number;
  z?: number;
  normal?: number[];
  neighbor_count?: number;
  distance_m?: number;
  confidence?: number;
  message: string;
}

export interface PctMapLayer {
  points: number;
  positions: Float32Array;
  costs: Float32Array;
  layers: Uint32Array;
}

export interface PctMapPreview {
  session: string;
  frame_id: string;
  shape: [number, number, number];
  resolution: number;
  center: [number, number];
  body_height: number;
  cost_threshold: number;
  source_file: string;
  selected_layer: number | null;
  maps: Record<"ground" | "traversable" | "ceiling", { points: number; bytes: number }>;
  clouds: Record<"ground" | "traversable" | "ceiling", PctMapLayer>;
}

export interface NavPreviewJobStatus {
  id: string;
  kind: "pct" | "pcd";
  state: "running" | "canceling" | "canceled" | "done" | "failed";
  stage: string;
  percent: number;
  error: string;
}

const previewJobEndpoint = `${API_BASE}/tools/ros_nav_test/map-preview-jobs`;

/** 长时间加载通过独立任务轮询，页面可在计算途中发取消请求。 */
export async function startNavPreviewJob(kind: "pct" | "pcd", payload: Record<string, unknown>): Promise<NavPreviewJobStatus> {
  const response = await fetch(`${previewJobEndpoint}/${kind}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).detail || `启动地图加载失败：HTTP ${response.status}`);
  return response.json();
}

export async function getNavPreviewJob(id: string): Promise<NavPreviewJobStatus> {
  const response = await fetch(`${previewJobEndpoint}/${encodeURIComponent(id)}`);
  if (!response.ok) throw new Error(`查询地图加载进度失败：HTTP ${response.status}`);
  return response.json();
}

export async function cancelNavPreviewJob(id: string): Promise<void> {
  const response = await fetch(`${previewJobEndpoint}/${encodeURIComponent(id)}/cancel`, { method: "POST" });
  if (!response.ok) throw new Error(`取消地图加载失败：HTTP ${response.status}`);
}

async function readPreviewResult(response: Response, onBytes?: (received: number, total: number) => void): Promise<ArrayBuffer> {
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).detail || `获取地图预览失败：HTTP ${response.status}`);
  const total = Number(response.headers.get("content-length") || 0);
  if (!response.body) return response.arrayBuffer();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    onBytes?.(received, total);
  }
  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes.buffer;
}

export async function fetchNavPcdPreviewResult(id: string, signal: AbortSignal,
  onBytes: (received: number, total: number) => void): Promise<NavOfflineMapPreviewResponse> {
  const response = await fetch(`${previewJobEndpoint}/${encodeURIComponent(id)}/result`, { signal });
  const bytes = await readPreviewResult(response, onBytes);
  const result = JSON.parse(new TextDecoder().decode(bytes)) as NavOfflineMapPreviewResponse;
  if (signal.aborted) throw new DOMException("地图加载已取消", "AbortError");
  const activate = await fetch(`${previewJobEndpoint}/${encodeURIComponent(id)}/activate`, { method: "POST", signal });
  if (!activate.ok) throw new Error(`激活离线点云拾取缓存失败：HTTP ${activate.status}`);
  return result;
}

export async function fetchNavPctPreviewResult(id: string, signal: AbortSignal,
  onProgress: (received: number, total: number) => void): Promise<PctMapPreview> {
  const response = await fetch(`${previewJobEndpoint}/${encodeURIComponent(id)}/result`, { signal });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).detail || `获取 PCT 预览失败：HTTP ${response.status}`);
  const meta = await response.json() as Omit<PctMapPreview, "clouds">;
  const kinds = ["ground", "traversable", "ceiling"] as const;
  const total = kinds.reduce((sum, kind) => sum + meta.maps[kind].bytes, 0);
  let completed = 0;
  const pairs: [typeof kinds[number], PctMapLayer][] = [];
  for (const kind of kinds) {
    const layer = await fetch(`${previewJobEndpoint}/${encodeURIComponent(id)}/layer/${kind}`, { signal });
    const buffer = await readPreviewResult(layer, received => onProgress(completed + received, total));
    pairs.push([kind, decodePctLayer(buffer, meta.maps[kind].points)]);
    completed += buffer.byteLength;
    onProgress(completed, total);
  }
  if (signal.aborted) throw new DOMException("地图加载已取消", "AbortError");
  const activate = await fetch(`${previewJobEndpoint}/${encodeURIComponent(id)}/activate`, { method: "POST", signal });
  if (!activate.ok) throw new Error(`激活 PCT 查格会话失败：HTTP ${activate.status}`);
  return { ...meta, clouds: Object.fromEntries(pairs) as PctMapPreview["clouds"] };
}

/** 图层仅从 20 字节小端记录解码；全量地图仍留在后端。 */
function decodePctLayer(buffer: ArrayBuffer, count: number): PctMapLayer {
  if (buffer.byteLength !== count * 20) throw new Error("PCT 图层长度与元数据不符");
  const view = new DataView(buffer);
  const positions = new Float32Array(count * 3);
  const costs = new Float32Array(count);
  const layers = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    const offset = i * 20;
    const values = [0, 4, 8, 12, 16].map(delta => view.getFloat32(offset + delta, true));
    if (!values.every(Number.isFinite) || !Number.isInteger(values[4]) || values[4] < 0)
      throw new Error("PCT 图层记录无效");
    positions.set(values.slice(0, 3), i * 3);
    costs[i] = values[3];
    layers[i] = values[4];
  }
  return { points: count, positions, costs, layers };
}

export async function loadPctMapPreview(path: string, bodyHeight: number, maxPoints = 100000,
  layer: number | null = null): Promise<PctMapPreview> {
  const endpoint = `${API_BASE}/tools/ros_nav_test/pct-map`;
  const response = await fetch(endpoint, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, body_height: bodyHeight, max_points: maxPoints, layer }),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    if (response.status === 405)
      throw new Error(`POST ${endpoint} 返回 405；请确认页面代理连接的是已更新的 ROS Platform 后端，并重启旧后端进程。`);
    throw new Error(error.detail || `PCT 缓存加载失败：HTTP ${response.status}`);
  }
  const meta = await response.json() as Omit<PctMapPreview, "clouds">;
  const kinds = ["ground", "traversable", "ceiling"] as const;
  const pairs = await Promise.all(kinds.map(async kind => {
    const result = await fetch(`${API_BASE}/tools/ros_nav_test/pct-map/${meta.session}/${kind}`);
    if (!result.ok) throw new Error(`PCT ${kind} 图层获取失败：HTTP ${result.status}`);
    return [kind, decodePctLayer(await result.arrayBuffer(), meta.maps[kind].points)] as const;
  }));
  return { ...meta, clouds: Object.fromEntries(pairs) as PctMapPreview["clouds"] };
}

export async function raycastPctMap(session: string, origin: number[], direction: number[]): Promise<{
  hit: boolean; x?: number; y?: number; z?: number; body_z?: number; layer?: number; message?: string;
}> {
  const response = await fetch(`${API_BASE}/tools/ros_nav_test/pct-map/${session}/raycast`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ origin, direction }),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.detail || `PCT 射线查询失败：HTTP ${response.status}`);
  }
  return response.json();
}

/** 带 Z 时从可见样本向下查全量地面；不传 Z 保留旧的按层查格调用。 */
export async function queryPctMapCell(session: string, x: number, y: number, layer: number, z?: number): Promise<{
  hit: boolean; x?: number; y?: number; z?: number; body_z?: number; layer?: number; message?: string;
}> {
  const response = await fetch(`${API_BASE}/tools/ros_nav_test/pct-map/${session}/cell`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ x, y, layer, z }),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.detail || `PCT 格点查询失败：HTTP ${response.status}`);
  }
  return response.json();
}

export interface ImuCalibrationTopicInfo {
  id: number;
  name: string;
  type: string;
  serialization_format: string;
  message_count: number;
  start_ns: number;
  end_ns: number;
  duration_s: number;
  frequency_hz: number;
  supported: boolean;
}

export interface ImuCalibrationInspectResponse {
  path: string;
  status: string;
  message: string;
  topics: ImuCalibrationTopicInfo[];
}

export interface ImuCalibrationAllanPoint {
  tau: number;
  adev: number;
}

export interface ImuCalibrationAxisEstimate {
  noise_density: number;
  bias_instability: number;
  random_walk: number;
}

export interface ImuCalibrationAxisStats {
  mean: number;
  std: number;
  min: number;
  max: number;
}

export interface ImuCalibrationGroup {
  series: Record<"x" | "y" | "z", ImuCalibrationAllanPoint[]>;
  estimates: Record<"x" | "y" | "z", ImuCalibrationAxisEstimate>;
  stats: Record<"x" | "y" | "z", ImuCalibrationAxisStats>;
}

export interface ImuCalibrationAnalyzeResponse {
  status: string;
  message: string;
  bag_path: string;
  topic: {
    id: number;
    name: string;
    type: string;
    serialization_format: string;
    message_count: number;
    frame_id: string;
  };
  sample: {
    count: number;
    duration_s: number;
    sample_dt_s: number;
    sample_hz: number;
    stride: number;
    start_offset_s: number;
  };
  allan: {
    gyro: ImuCalibrationGroup;
    accel: ImuCalibrationGroup;
  };
  preview: {
    columns: string[];
    series: number[][];
  };
}

export async function inspectImuCalibrationBag(
  path: string,
): Promise<ImuCalibrationInspectResponse> {
  const query = new URLSearchParams({ path });
  const response = await fetch(
    `${API_BASE}/tools/imu_calibration/inspect?${query.toString()}`,
  );
  if (!response.ok) {
    let detail = "Failed to inspect IMU bag";
    try {
      const data = await response.json();
      detail = data.detail ?? detail;
    } catch {
      // Keep fallback message.
    }
    throw new Error(detail);
  }
  return response.json();
}

export async function analyzeImuCalibrationBag(
  payload: Record<string, string>,
): Promise<ImuCalibrationAnalyzeResponse> {
  const response = await fetch(`${API_BASE}/tools/imu_calibration/analyze`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    let detail = "Failed to analyze IMU bag";
    try {
      const data = await response.json();
      detail = data.detail ?? detail;
    } catch {
      // Keep fallback message.
    }
    throw new Error(detail);
  }
  return response.json();
}

export async function fetchRosNavOfflineMapPreview(
  pcdPath: string,
  mapYamlPath: string,
  mapPgmPath = "",
  voxelLeafM = "0.20",
  occupancyVoxelM = "0.30",
  maxPoints = "60000",
  maxVoxels = "60000",
): Promise<NavOfflineMapPreviewResponse> {
  const query = new URLSearchParams({
    pcd_path: pcdPath,
    map_yaml_path: mapYamlPath,
    map_pgm_path: mapPgmPath,
    voxel_leaf_m: voxelLeafM || "0.20",
    occupancy_voxel_m: occupancyVoxelM || "0.30",
    max_points: maxPoints || "60000",
    max_voxels: maxVoxels || "60000",
  });
  const response = await fetch(
    `${API_BASE}/tools/ros_nav_test/offline-map-preview?${query.toString()}`,
  );
  if (!response.ok) {
    let detail = `离线地图预览请求失败: HTTP ${response.status}`;
    try {
      const data = await response.json();
      detail = data.detail ?? detail;
    } catch {
      const text = await response.text().catch(() => "");
      if (text.trim()) {
        detail = `${detail}: ${text.trim().slice(0, 500)}`;
      }
    }
    throw new Error(detail);
  }
  return response.json();
}

export async function raycastRosNavOfflineMap(payload: {
  origin: number[];
  direction: number[];
  max_distance_m?: number;
  normal_radius_m?: number;
  ground_max_slope_deg?: number;
  clip_bounds?: Record<string, number>;
  use_visible_voxels?: boolean;
}): Promise<NavOfflineMapRaycastResponse> {
  const response = await fetch(
    `${API_BASE}/tools/ros_nav_test/offline-map-raycast`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    },
  );
  if (!response.ok) {
    let detail = "Failed to raycast offline map";
    try {
      const data = await response.json();
      detail = data.detail ?? detail;
    } catch {
      // Keep fallback message.
    }
    throw new Error(detail);
  }
  return response.json();
}

export interface GlobalRelocalizationCandidatesResponse {
  path: string;
  candidate_count: number;
  columns: string[];
  candidates: GlobalRelocalizationCandidateItem[];
}

export interface GlobalRelocalizationManualExportResponse {
  manual_path: string;
  reviewed_csv_path: string;
  manual_additions_count: number;
  manual_deletions_count: number;
  locked_count: number;
  candidate_count: number;
}

export interface GlobalRelocalizationFinalExportResponse {
  metadata_path: string;
  candidates_csv_path: string;
  reviewed_csv_path: string;
  candidates_npy_path: string;
  descriptors_npy_path: string;
  ring_keys_npy_path: string;
  sector_keys_npy_path: string;
  candidate_count: number;
  descriptor_shape: number[];
  ring_key_shape: number[];
  sector_key_shape: number[];
}

export async function fetchGlobalRelocalizationPcdPreview(
  path: string,
  maxPoints = 90000,
): Promise<GlobalRelocalizationPcdPreviewResponse> {
  const query = new URLSearchParams({
    path,
    max_points: String(maxPoints),
  });
  const response = await fetch(
    `${API_BASE}/tools/global_relocalization_candidates/pcd-preview?${query.toString()}`,
  );
  if (!response.ok) {
    let detail = "Failed to load PCD preview";
    try {
      const data = await response.json();
      detail = data.detail ?? detail;
    } catch {
      // Keep fallback message.
    }
    throw new Error(detail);
  }
  return response.json();
}

export async function fetchGlobalRelocalizationCandidates(
  path: string,
): Promise<GlobalRelocalizationCandidatesResponse> {
  const query = new URLSearchParams({ path });
  const response = await fetch(
    `${API_BASE}/tools/global_relocalization_candidates/candidates?${query.toString()}`,
  );
  if (!response.ok) {
    let detail = "Failed to load candidates";
    try {
      const data = await response.json();
      detail = data.detail ?? detail;
    } catch {
      // Keep fallback message.
    }
    throw new Error(detail);
  }
  return response.json();
}

export async function exportGlobalRelocalizationManual(
  payload: Record<string, unknown>,
): Promise<GlobalRelocalizationManualExportResponse> {
  const response = await fetch(
    `${API_BASE}/tools/global_relocalization_candidates/manual-export`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    },
  );
  if (!response.ok) {
    let detail = "Failed to export manual candidates";
    try {
      const data = await response.json();
      detail = data.detail ?? detail;
    } catch {
      // Keep fallback message.
    }
    throw new Error(detail);
  }
  return response.json();
}
