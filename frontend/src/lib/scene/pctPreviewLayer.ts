// 功能说明：将 PCT 抽样层析图构造成可切换显示模式、可视裁剪的独立三维图层。
import * as THREE from "three";
import type { PctMapPreview } from "../../api/client";

export type PctLayerKind = "ground" | "traversable" | "ceiling";
export type PctLayerVisibility = Record<PctLayerKind | "blocked", boolean>;
export type PctDisplayMode = "voxel" | "pointcloud" | "render";
export interface PctVisualSettings {
  pointSize: number;
  groundColor: string;
  blockedColor: string;
  traversableColor: string;
  ceilingColor: string;
}
export interface PctClipBounds {
  xmin: number; xmax: number; ymin: number; ymax: number; zmin: number; zmax: number;
}

const KINDS: PctLayerKind[] = ["ground", "traversable", "ceiling"];
export const DEFAULT_PCT_VISUAL_SETTINGS: PctVisualSettings = {
  pointSize: 0.07,
  groundColor: "#b9b3a6",
  blockedColor: "#d07872",
  traversableColor: "#84b898",
  ceilingColor: "#8fa7c2",
};
const DEFAULT_VOXEL_BUDGET = 100000;

function inside(bounds: PctClipBounds, x: number, y: number, z: number) {
  return x >= bounds.xmin && x <= bounds.xmax && y >= bounds.ymin && y <= bounds.ymax &&
    z >= bounds.zmin && z <= bounds.zmax;
}

/** 裁剪只作用于抽样显示数据；打点从可见样本选层，精确高度仍查后端原始缓存。 */
export function createPctPreviewLayer(preview: PctMapPreview, voxelBudget = DEFAULT_VOXEL_BUDGET) {
  const group = new THREE.Group();
  group.name = "pct-tomogram-preview";
  const pointObjects = new Map<PctLayerKind, THREE.Points>();
  const colors = new Map<PctLayerKind, Float32Array>();
  const visible: PctLayerVisibility = { ground: true, blocked: true, traversable: true, ceiling: false };
  const bounds: PctClipBounds = {
    xmin: Infinity, xmax: -Infinity, ymin: Infinity, ymax: -Infinity, zmin: Infinity, zmax: -Infinity,
  };
  let totalPoints = 0;
  let visualSettings = { ...DEFAULT_PCT_VISUAL_SETTINGS,
    pointSize: Math.max(0.035, Math.min(0.12, preview.resolution * 0.7)) };
  for (const kind of KINDS) {
    const cloud = preview.clouds[kind];
    totalPoints += cloud.points;
    const palette = new Float32Array(cloud.points * 3);
    for (let index = 0; index < cloud.points; index++) {
      const offset = index * 3;
      const x = cloud.positions[offset], y = cloud.positions[offset + 1], z = cloud.positions[offset + 2];
      bounds.xmin = Math.min(bounds.xmin, x); bounds.xmax = Math.max(bounds.xmax, x);
      bounds.ymin = Math.min(bounds.ymin, y); bounds.ymax = Math.max(bounds.ymax, y);
      bounds.zmin = Math.min(bounds.zmin, z); bounds.zmax = Math.max(bounds.zmax, z);
    }
    colors.set(kind, palette);
    const points = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({
      size: visualSettings.pointSize,
      vertexColors: true, sizeAttenuation: true, transparent: true, opacity: 0.85,
    }));
    points.name = `pct-${kind}`;
    pointObjects.set(kind, points);
    group.add(points);
  }
  if (!totalPoints) throw new Error("PCT 层析缓存没有可显示的抽样点");
  for (const axis of ["x", "y", "z"] as const) {
    const minKey = `${axis}min` as keyof PctClipBounds;
    const maxKey = `${axis}max` as keyof PctClipBounds;
    if (bounds[maxKey] - bounds[minKey] < 0.05) {
      bounds[minKey] -= 0.025;
      bounds[maxKey] += 0.025;
    }
  }
  const originalBounds = { ...bounds };
  const voxelStep = Math.max(1, Math.ceil(totalPoints / voxelBudget));
  const voxelSource: { kind: PctLayerKind; offset: number }[] = [];
  let sequence = 0;
  for (const kind of KINDS) {
    const count = preview.clouds[kind].points;
    for (let index = 0; index < count; index++, sequence++)
      if (sequence % voxelStep === 0) voxelSource.push({ kind, offset: index * 3 });
  }
  const basicMaterial = new THREE.MeshBasicMaterial({ color: "#ffffff" });
  const renderMaterial = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.62, metalness: 0.12 });
  const voxel: THREE.InstancedMesh<THREE.BoxGeometry, THREE.Material> =
    new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), basicMaterial, voxelSource.length);
  voxel.name = "pct-sampled-occupancy";
  voxel.frustumCulled = false;
  voxel.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(voxel);
  const ambient = new THREE.HemisphereLight("#e5eeea", "#72716a", 1.25);
  const sun = new THREE.DirectionalLight("#ffe1ae", 1.8);
  sun.position.set(-1, -1, 2);
  group.add(ambient, sun);
  let clipBounds = { ...originalBounds };
  let mode: PctDisplayMode = "pointcloud";
  let pendingFrame = 0;
  let disposed = false;

  /** 地表样本按后端代价阈值拆成两个显示类别，拾取与渲染共用同一判据。 */
  function sampleVisible(kind: PctLayerKind, index: number) {
    if (kind !== "ground") return visible[kind];
    const blocked = preview.clouds.ground.costs[index] > preview.cost_threshold;
    return visible[blocked ? "blocked" : "ground"];
  }

  /** 颜色仅更新抽样显示缓冲；阈值分类不变，类别内用代价调节设定颜色的明度。 */
  function updatePalettes(refresh = true) {
    const materialColors = {
      ground: new THREE.Color(visualSettings.groundColor),
      blocked: new THREE.Color(visualSettings.blockedColor),
      traversable: new THREE.Color(visualSettings.traversableColor),
      ceiling: new THREE.Color(visualSettings.ceilingColor),
    };
    const groundHsl = materialColors.ground.getHSL({ h: 0, s: 0, l: 0 });
    const blockedHsl = materialColors.blocked.getHSL({ h: 0, s: 0, l: 0 });
    for (const kind of KINDS) {
      const cloud = preview.clouds[kind];
      const palette = colors.get(kind)!;
      const base = materialColors[kind];
      const shaded = new THREE.Color();
      for (let index = 0; index < cloud.points; index++) {
        const offset = index * 3;
        let color = base;
        if (kind === "ground") {
          const cost = Math.max(0, cloud.costs[index]);
          const blocked = cost > preview.cost_threshold;
          const hsl = blocked ? blockedHsl : groundHsl;
          // 后端以 1e6 表示不可通行；封顶只影响预览明度，不能让异常值吞没普通代价差异。
          const ratio = blocked
            ? Math.min(1, (cost - preview.cost_threshold) / Math.max(1, preview.cost_threshold * 2))
            : Math.min(1, cost / preview.cost_threshold);
          shaded.setHSL(hsl.h, hsl.s, Math.max(0.16, Math.min(0.86,
            hsl.l + (blocked ? -0.04 - ratio * 0.2 : 0.13 - ratio * 0.18))));
          color = shaded;
        }
        palette[offset] = color.r;
        palette[offset + 1] = color.g;
        palette[offset + 2] = color.b;
      }
    }
    if (refresh) scheduleUpdate();
  }

  /** 单次轴拖动只安排一次几何刷新，避免高密度抽样点在每个指针事件中重建。 */
  function scheduleUpdate() {
    if (!pendingFrame && !disposed) pendingFrame = requestAnimationFrame(() => {
      pendingFrame = 0;
      applyClip();
    });
  }

  function applyClip() {
    if (disposed) return;
    for (const kind of KINDS) {
      const cloud = preview.clouds[kind];
      const sourceColors = colors.get(kind)!;
      const positions: number[] = [], clippedColors: number[] = [];
      for (let offset = 0; offset < cloud.positions.length; offset += 3) {
        const x = cloud.positions[offset], y = cloud.positions[offset + 1], z = cloud.positions[offset + 2];
        if (!inside(clipBounds, x, y, z) || !sampleVisible(kind, offset / 3)) continue;
        positions.push(x, y, z);
        clippedColors.push(sourceColors[offset], sourceColors[offset + 1], sourceColors[offset + 2]);
      }
      const object = pointObjects.get(kind)!;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute("color", new THREE.Float32BufferAttribute(clippedColors, 3));
      object.geometry.dispose();
      object.geometry = geometry;
    }
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3(), scale = new THREE.Vector3(
      preview.resolution * 0.9, preview.resolution * 0.9, preview.resolution * 0.9,
    );
    const rotation = new THREE.Quaternion();
    const color = new THREE.Color();
    let count = 0;
    for (const sample of voxelSource) {
      if (!sampleVisible(sample.kind, sample.offset / 3)) continue;
      const cloud = preview.clouds[sample.kind];
      const offset = sample.offset;
      const x = cloud.positions[offset], y = cloud.positions[offset + 1], z = cloud.positions[offset + 2];
      if (!inside(clipBounds, x, y, z)) continue;
      position.set(x, y, z);
      matrix.compose(position, rotation, scale);
      voxel.setMatrixAt(count, matrix);
      const palette = colors.get(sample.kind)!;
      color.setRGB(palette[offset], palette[offset + 1], palette[offset + 2]);
      voxel.setColorAt(count, color);
      count++;
    }
    voxel.count = count;
    voxel.instanceMatrix.needsUpdate = true;
    if (voxel.instanceColor) voxel.instanceColor.needsUpdate = true;
  }

  function updateVisibility() {
    for (const kind of KINDS) pointObjects.get(kind)!.visible = mode === "pointcloud" &&
      (kind === "ground" ? visible.ground || visible.blocked : visible[kind]);
    voxel.visible = mode !== "pointcloud";
    ambient.visible = sun.visible = mode === "render";
    voxel.material = mode === "render" ? renderMaterial : basicMaterial;
  }

  /** 按屏幕像素拾取实际显示的样本；先比距离，再比深度，避免远处图层抢占近处点击。 */
  function pickVisible(camera: THREE.Camera, pointer: THREE.Vector2, width: number, height: number,
    radiusPx = 10): { x: number; y: number; z: number; layer: number; kind: PctLayerKind } | null {
    if (!group.visible || width <= 0 || height <= 0) return null;
    if (pendingFrame) {
      cancelAnimationFrame(pendingFrame);
      pendingFrame = 0;
      applyClip();
    }
    camera.updateMatrixWorld();
    const projection = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;
    let best: { x: number; y: number; z: number; layer: number; kind: PctLayerKind } | null = null;
    let bestDistance = radiusPx * radiusPx;
    let bestDepth = Infinity;
    const inspect = (kind: PctLayerKind, offset: number) => {
      if (!sampleVisible(kind, offset / 3)) return;
      const cloud = preview.clouds[kind];
      const x = cloud.positions[offset], y = cloud.positions[offset + 1], z = cloud.positions[offset + 2];
      if (!inside(clipBounds, x, y, z)) return;
      const w = projection[3] * x + projection[7] * y + projection[11] * z + projection[15];
      if (w <= 0) return;
      const nx = (projection[0] * x + projection[4] * y + projection[8] * z + projection[12]) / w;
      const ny = (projection[1] * x + projection[5] * y + projection[9] * z + projection[13]) / w;
      const depth = (projection[2] * x + projection[6] * y + projection[10] * z + projection[14]) / w;
      if (depth < -1 || depth > 1) return;
      const dx = (nx - pointer.x) * width * 0.5;
      const dy = (ny - pointer.y) * height * 0.5;
      const distance = dx * dx + dy * dy;
      if (distance > bestDistance || (distance === bestDistance && depth >= bestDepth)) return;
      bestDistance = distance;
      bestDepth = depth;
      best = { x, y, z, layer: cloud.layers[offset / 3], kind };
    };
    if (mode === "pointcloud") {
      for (const kind of KINDS)
        for (let offset = 0; offset < preview.clouds[kind].positions.length; offset += 3) inspect(kind, offset);
    } else {
      for (const sample of voxelSource) inspect(sample.kind, sample.offset);
    }
    return best;
  }

  updatePalettes(false);
  applyClip();
  updateVisibility();
  return {
    group,
    originalBounds,
    pickVisible,
    setClipBounds(value: PctClipBounds) { clipBounds = { ...value }; scheduleUpdate(); },
    setVisible(value: PctLayerVisibility) {
      Object.assign(visible, value);
      updateVisibility();
      scheduleUpdate();
    },
    setMode(value: PctDisplayMode) { mode = value; updateVisibility(); },
    setVisualSettings(value: PctVisualSettings) {
      if (!Number.isFinite(value.pointSize) || value.pointSize < 0.005 || value.pointSize > 1) return;
      if (![value.groundColor, value.blockedColor, value.traversableColor, value.ceilingColor]
        .every(color => /^#[0-9a-fA-F]{6}$/.test(color))) return;
      const colorsChanged = KINDS.some(kind => visualSettings[`${kind}Color`] !== value[`${kind}Color`])
        || visualSettings.blockedColor !== value.blockedColor;
      visualSettings = { ...value };
      for (const object of pointObjects.values())
        (object.material as THREE.PointsMaterial).size = value.pointSize;
      if (colorsChanged) updatePalettes();
    },
    dispose() {
      disposed = true;
      if (pendingFrame) cancelAnimationFrame(pendingFrame);
      group.remove(voxel, ambient, sun);
      for (const object of pointObjects.values()) {
        object.geometry.dispose();
        (object.material as THREE.Material).dispose();
      }
      voxel.geometry.dispose();
      basicMaterial.dispose();
      renderMaterial.dispose();
      group.clear();
    },
  };
}
