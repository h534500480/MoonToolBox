// 功能说明：建图输入、渲染快照与导航栅格的共享协议；长度单位为米，坐标采用 ROS Z 向上。
export type Vec3 = [number, number, number];
export interface GridConfig {
  resolution: number;
  size: number;
  originX: number;
  originY: number;
  minZ: number;
  maxZ: number;
  maxRange: number;
  enabled: boolean;
}
export interface MappingConfig {
  cloudTopic: string;
  pathTopic: string;
  odomTopic: string;
  frame: string;
  cloudMode: "scan" | "map";
  gridSource: "topic" | "local";
  gridTopic: string;
  gridStatusTopic: string;
  gridFrame: string;
  leaf: number;
  maxPoints: number;
  syncTolerance: number;
  sensorOffset: Vec3;
  grid: GridConfig;
}
export const defaultMappingConfig: MappingConfig = {
  cloudTopic: "/superlio/mapping/cloud_world",
  pathTopic: "/superlio/mapping/path",
  odomTopic: "/superlio/mapping/odom",
  frame: "world",
  cloudMode: "scan",
  gridSource: "topic",
  gridTopic: "/superlio/mapping/occupancy_grid",
  gridStatusTopic: "/superlio/mapping/grid_status",
  gridFrame: "map",
  leaf: 0.15,
  maxPoints: 300000,
  syncTolerance: 0.03,
  sensorOffset: [-0.011, -0.02329, 0.04412],
  grid: {
    enabled: true,
    resolution: 0.1,
    size: 800,
    originX: -40,
    originY: -40,
    minZ: 0.15,
    maxZ: 1.8,
    maxRange: 30,
  },
};
/** 配置快照去除 Vue 代理，以便安全持久化并跨 Worker 传递。 */
export function cloneMappingConfig(config: MappingConfig): MappingConfig {
  return JSON.parse(JSON.stringify(config)) as MappingConfig;
}
/** 只迁移完整旧项目预设，保留用户自定义话题和所有处理参数。 */
export function migrateMappingConfig(config: MappingConfig): MappingConfig {
  const oldPreset = config.cloudTopic === "/superlio/raw_cloud_world" &&
    config.pathTopic === "/superlio/raw_path" && config.odomTopic === "/superlio/raw_odom" &&
    config.frame === "world" && config.cloudMode === "scan";
  const migrated = oldPreset ? { ...config, cloudTopic: defaultMappingConfig.cloudTopic,
    pathTopic: defaultMappingConfig.pathTopic, odomTopic: defaultMappingConfig.odomTopic } : config;
  const independent = migrated.cloudTopic === defaultMappingConfig.cloudTopic;
  return {
    ...defaultMappingConfig,
    ...migrated,
    gridSource: migrated.gridSource || (independent ? "topic" : "local"),
    gridTopic: migrated.gridTopic || defaultMappingConfig.gridTopic,
    gridStatusTopic: migrated.gridStatusTopic || defaultMappingConfig.gridStatusTopic,
    gridFrame: migrated.gridFrame || defaultMappingConfig.gridFrame,
    grid: { ...defaultMappingConfig.grid, ...migrated.grid },
  };
}
export interface MappingPose {
  position: Vec3;
  orientation: [number, number, number, number];
  stamp: number;
}
export interface GridSnapshot extends GridConfig {
  cells: Uint8Array;
}
/** 主视图使用的有限栅格预览；topic 快照可以是非正方形且只做显示抽样。 */
export interface GridImage {
  width: number;
  height: number;
  resolution: number;
  originX: number;
  originY: number;
  z: number;
  cells: Uint8Array;
  sampled: boolean;
}
export interface MappingGridStatus {
  state: string;
  session_id: string;
  frame_id: string;
  map_version: number;
  accepted_scans: number;
  reset_count: number;
  scans_since_reset: number;
  unmatched_messages: number;
  error: string;
  width: number;
  height: number;
  min_z: number;
}
export interface MappingSnapshot {
  points: Float32Array;
  renderPoints?: Float32Array;
  repairPoints?: Float32Array;
  bounds?: [number, number, number, number, number, number];
  grid: GridSnapshot | null;
  frames: number;
  unsynced: number;
  clipped: number;
  limited: boolean;
  preview: boolean;
  undo: number;
  redo: number;
}
export interface RepairDraft { corners: number[][]; exclusions: number[][][]; height: number; method: "fit" | "quad" }
export interface MappingVisual {
  pctLayers?: Record<"ground" | "blocked" | "traversable" | "ceiling", Float32Array> | null;
  pctCosts?: Record<"ground" | "blocked" | "traversable" | "ceiling", Float32Array> | null;
  pctLayerIds?: Record<"ground" | "blocked" | "traversable" | "ceiling", Uint32Array> | null;
  pctVisibility?: Record<"ground" | "blocked" | "traversable" | "ceiling", boolean>;
  pctEditCategory?: "ground" | "blocked" | "traversable" | "ceiling";
  pctCostThreshold?: number;
  offlineHeightGradient?: boolean;
  repairDraft?: RepairDraft | null;
  clipBounds?: MappingClipBounds | null;
  snapshot: MappingSnapshot | null;
  grid: GridImage | null;
  path: Float32Array;
  showCloud: boolean;
  showPath: boolean;
  pose?: MappingPose | null;
  poseStale?: boolean;
  showPose?: boolean;
  showGrid: boolean;
  pointSize: number;
  color: string;
}
export interface SurfaceRepairSpec {
  kind: "surfaceRepair";
  method: "fit" | "quad";
  boundary: number[][];
  corners: number[][];
  reference?: { samples: number[][] };
  exclusions: number[][][];
  spacing: number;
  tolerance: number;
  referenceRadius: number;
}
export interface MappingClipBounds { min: Vec3; max: Vec3 }
export type FilterSpec = (
  | SurfaceRepairSpec
  | { kind: "voxel"; leaf: number }
  | { kind: "radius"; radius: number; neighbors: number }
  | { kind: "sor"; neighbors: number; sigma: number }
  | { kind: "box"; min: Vec3; max: Vec3; inside: boolean }
  | { kind: "screenPolygon"; polygon: number[][]; matrix: number[]; inside: boolean }
  | {
      kind: "polygon";
      polygon: number[][];
      axes: [number, number];
      inside: boolean;
    }) & { selection?: MappingClipBounds };
/** 开始前校验资源上限，拒绝非有限数和会造成无限射线循环的配置。 */
export function validateMappingConfig(c: MappingConfig) {
  const num = (n: number, lo: number, hi: number, label: string) => {
    if (!Number.isFinite(n) || n < lo || n > hi)
      throw Error(`${label}须在 ${lo}～${hi} 之间`);
  };
  for (const t of [c.cloudTopic, c.pathTopic, c.odomTopic,
    ...(c.gridSource === "topic" ? [c.gridTopic, c.gridStatusTopic] : [])])
    if (!/^\/[A-Za-z0-9_/]+$/.test(t))
      throw Error("话题名必须以 / 开头，仅包含字母、数字、下划线和 /");
  if (!c.frame.trim()) throw Error("请填写固定坐标系");
  if (!["scan", "map"].includes(c.cloudMode)) throw Error("点云语义无效");
  if (!["topic", "local"].includes(c.gridSource)) throw Error("栅格来源无效");
  if (c.gridSource === "topic" && !c.gridFrame.trim()) throw Error("栅格坐标系不能为空");
  num(c.leaf, 0.02, 5, "累计体素");
  num(c.maxPoints, 1000, 1000000, "最大点数");
  num(c.syncTolerance, 0, 0.1, "时间匹配容差");
  if (c.sensorOffset.length !== 3 || !c.sensorOffset.every(Number.isFinite))
    throw Error("传感器偏移无效");
  const g = c.grid;
  num(g.resolution, 0.02, 2, "栅格分辨率");
  num(g.size, 64, 1600, "栅格边长");
  if (!Number.isInteger(g.size)) throw Error("栅格边长须为整数");
  for (const n of [g.originX, g.originY, g.minZ, g.maxZ])
    num(n, -100000, 100000, "栅格坐标");
  if (g.minZ >= g.maxZ) throw Error("障碍高度下限必须小于上限");
  num(g.maxRange, 0.1, 100, "射线最大距离");
}
