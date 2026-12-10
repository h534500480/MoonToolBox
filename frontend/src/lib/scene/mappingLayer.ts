// 功能说明：在现有 ROS 三维场景中绘制独立建图图层，更新时释放 GPU 资源。
import * as THREE from "three";
import type { MappingVisual } from "../mapping/model";
import { clipCloud } from "../mapping/cloud";

/** 离线点云以截尾均值为中点、分位高度为跨度着色，避免绝对 Z 或极端离群点压平渐变。 */
export function buildOfflineHeightColors(points: Float32Array, baseColor: string) {
  const count = Math.floor(points.length / 3);
  const sample: number[] = [];
  const step = Math.max(1, Math.floor(count / 4096));
  for (let index = 0; index < count; index += step) {
    const z = points[index * 3 + 2];
    if (Number.isFinite(z)) sample.push(z);
  }
  sample.sort((a, b) => a - b);
  const quantile = (ratio: number) => sample[Math.min(sample.length - 1, Math.floor((sample.length - 1) * ratio))] ?? 0;
  const lower = quantile(0.05);
  const upper = quantile(0.95);
  const trimStart = Math.floor(sample.length * 0.1);
  const trimmed = sample.slice(trimStart, Math.max(trimStart + 1, Math.floor(sample.length * 0.9)));
  const center = trimmed.reduce((sum, z) => sum + z, 0) / Math.max(1, trimmed.length);
  const span = Math.max(0.05, center - lower, upper - center);
  const middle = new THREE.Color(baseColor);
  const low = new THREE.Color("#4388af").lerp(middle, 0.25);
  const high = new THREE.Color("#e6ad68").lerp(middle, 0.25);
  const shade = new THREE.Color();
  const colors = new Float32Array(count * 3);
  for (let index = 0; index < count; index++) {
    const ratio = Math.max(-1, Math.min(1, (points[index * 3 + 2] - center) / span));
    shade.copy(middle).lerp(ratio < 0 ? low : high, Math.abs(ratio));
    shade.toArray(colors, index * 3);
  }
  return colors;
}
export function createMappingLayer(scene: THREE.Scene) {
  const root = new THREE.Group();
  root.name = "mapping-session";
  scene.add(root);
  const content = new THREE.Group();
  const repairGroup = new THREE.Group();
  const poseMarker = new THREE.Group();
  poseMarker.name = "mapping-imu-pose";
  poseMarker.add(new THREE.AxesHelper(.6));
  poseMarker.add(new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), .9, "#db7953"));
  root.add(content, repairGroup, poseMarker);
  let lastVisual: MappingVisual | null = null;
  let cloudPoints: THREE.Points[] = [];
  const repairHandles: THREE.Mesh[] = [];
  function clear(group = content) {
    group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const m = mesh.material as THREE.MeshBasicMaterial;
      if (m) {
        m.map?.dispose();
        m.dispose();
      }
    });
    group.clear();
  }
  /** 修补草稿独立更新，拖动顶点时不重复上传整张点云。 */
  function updateRepairDraft(draft: MappingVisual["repairDraft"]) {
    clear(repairGroup);
    repairHandles.length = 0;
    if (!draft) return;
    const outline = (vertices: number[][], color: string, target: "boundary" | "exclusion", region: number) => {
      if (!vertices.length) return;
      if (vertices.length >= 3) {
        const geometry = new THREE.BufferGeometry().setFromPoints(vertices.map(p => new THREE.Vector3(p[0], p[1], p[2])));
        const line = new THREE.LineLoop(geometry, new THREE.LineBasicMaterial({ color, depthTest: false, depthWrite: false }));
        line.renderOrder = 11;
        repairGroup.add(line);
      }
      vertices.forEach((point, index) => {
        const marker = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false }));
        marker.position.set(point[0], point[1], point[2]);
        marker.userData = { target, region, index };
        marker.renderOrder = 12;
        repairHandles.push(marker);
        repairGroup.add(marker);
      });
    };
    outline(draft.corners, "#00bfc4", "boundary", 0);
    draft.exclusions.forEach((region, index) => outline(region.map(p => [p[0], p[1], draft.height]), "#e45b5b", "exclusion", index));
  }
  function update(value?: MappingVisual | null) {
    poseMarker.visible = !!value?.showPose && !!value.pose;
    if (value?.pose) {
      poseMarker.position.fromArray(value.pose.position);
      poseMarker.quaternion.fromArray(value.pose.orientation);
      poseMarker.scale.setScalar(value.poseStale ? .7 : 1);
    }
    // 高频位姿只更新标记，避免每个 odom 回调重新分配整张点云的 GPU 缓冲。
    const samePct = !!value && !!lastVisual && value.pctLayers === lastVisual.pctLayers && value.pctCosts === lastVisual.pctCosts &&
      value.pctLayerIds === lastVisual.pctLayerIds && value.pctEditCategory === lastVisual.pctEditCategory &&
      value.pctCostThreshold === lastVisual.pctCostThreshold &&
      (["ground", "blocked", "traversable", "ceiling"] as const).every(kind =>
        value.pctVisibility?.[kind] === lastVisual!.pctVisibility?.[kind]);
    if (value && lastVisual && samePct && value.clipBounds === lastVisual.clipBounds && value.repairDraft === lastVisual.repairDraft && value.snapshot === lastVisual.snapshot && value.grid === lastVisual.grid && value.path === lastVisual.path &&
      ["showCloud", "showPath", "showGrid", "pointSize", "color", "offlineHeightGradient"].every(key =>
        value[key as keyof MappingVisual] === lastVisual![key as keyof MappingVisual])) return;
    if (value && lastVisual && samePct && value.repairDraft !== lastVisual.repairDraft && value.clipBounds === lastVisual.clipBounds && value.snapshot === lastVisual.snapshot && value.grid === lastVisual.grid && value.path === lastVisual.path &&
      ["showCloud", "showPath", "showGrid", "pointSize", "color", "offlineHeightGradient"].every(key =>
        value[key as keyof MappingVisual] === lastVisual![key as keyof MappingVisual])) {
      updateRepairDraft(value.repairDraft);
      lastVisual = value;
      return;
    }
    clear();
    updateRepairDraft(value?.repairDraft);
    cloudPoints = [];
    lastVisual = value || null;
    if (!value) return;
    const s = value.snapshot;
    const visiblePoints = s && !value.pctLayers
      ? (value.clipBounds ? clipCloud(s.renderPoints ?? s.points, value.clipBounds) : s.renderPoints ?? s.points) : null;
    if (value.showCloud && value.pctLayers) {
      const colors = { ground: "#b9b3a6", blocked: "#d07872", traversable: "#84b898", ceiling: "#8fa7c2" };
      for (const kind of ["ground", "blocked", "traversable", "ceiling"] as const) {
        if (!value.pctVisibility?.[kind]) continue;
        const source = value.pctLayers[kind];
        const cost = value.pctCosts?.[kind];
        const selected = new Float32Array(source.length);
        const selectedCosts = new Float32Array(source.length / 3);
        const selectedLayerIds = new Uint32Array(source.length / 3);
        let used = 0;
        for (let index = 0; index < source.length; index += 3) {
          const x = source[index], y = source[index + 1], z = source[index + 2];
          const bounds = value.clipBounds;
          if (bounds && (x < bounds.min[0] || x > bounds.max[0] || y < bounds.min[1] || y > bounds.max[1] || z < bounds.min[2] || z > bounds.max[2])) continue;
          selected[used * 3] = x;
          selected[used * 3 + 1] = y;
          selected[used * 3 + 2] = z;
          selectedCosts[used] = cost?.[index / 3] ?? 0;
          selectedLayerIds[used] = value.pctLayerIds?.[kind]?.[index / 3] ?? 0;
          used++;
        }
        const points = selected.slice(0, used * 3);
        if (!points.length) continue;
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(points, 3));
        if (kind === "ground" || kind === "blocked") {
          const base = new THREE.Color(colors[kind]);
          const hsl = base.getHSL({ h: 0, s: 0, l: 0 });
          const shades = new Float32Array(points.length);
          const shade = new THREE.Color();
          for (let index = 0; index < used; index++) {
            const threshold = value.pctCostThreshold || 20;
            const ratio = kind === "ground" ? Math.min(1, Math.max(0, selectedCosts[index] / threshold))
              : Math.min(1, Math.max(0, (selectedCosts[index] - threshold) / (threshold * 2)));
            shade.setHSL(hsl.h, hsl.s, Math.max(.16, Math.min(.86,
              hsl.l + (kind === "ground" ? .13 - ratio * .18 : -.04 - ratio * .2))));
            shade.toArray(shades, index * 3);
          }
          geometry.setAttribute("color", new THREE.BufferAttribute(shades, 3));
        }
        geometry.computeBoundingSphere();
        const object = new THREE.Points(geometry, new THREE.PointsMaterial({
          size: value.pointSize, color: kind === "ground" || kind === "blocked" ? "#ffffff" : colors[kind],
          vertexColors: kind === "ground" || kind === "blocked", sizeAttenuation: true, fog: false,
        }));
        object.name = `mapping-pct-${kind}`;
        object.userData = { pctKind: kind, layerIds: selectedLayerIds.slice(0, used) };
        cloudPoints.push(object);
        content.add(object);
      }
    } else if (value.showCloud && visiblePoints?.length) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(visiblePoints, 3));
      if (value.offlineHeightGradient)
        geometry.setAttribute("color", new THREE.BufferAttribute(buildOfflineHeightColors(visiblePoints, value.color), 3));
      geometry.computeBoundingSphere();
      const object = new THREE.Points(
          geometry,
          new THREE.PointsMaterial({
            size: value.pointSize,
            color: value.offlineHeightGradient ? "#ffffff" : value.color,
            vertexColors: !!value.offlineHeightGradient,
            sizeAttenuation: true,
            fog: false,
          }),
        );
      cloudPoints.push(object);
      content.add(object);
    }
    if (value.showCloud && s?.repairPoints?.length) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(value.clipBounds ? clipCloud(s.repairPoints, value.clipBounds) : s.repairPoints, 3));
      const points = new THREE.Points(geometry, new THREE.PointsMaterial({
        color: "#00bfc4", size: value.pointSize * 1.5, depthTest: false, depthWrite: false,
      }));
      points.renderOrder = 10;
      content.add(points);
    }
    if (value.showPath && value.path.length) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        "position",
        new THREE.BufferAttribute(value.path, 3),
      );
      content.add(
        new THREE.Line(
          geometry,
          new THREE.LineBasicMaterial({
            color: "#db7953",
            depthTest: false,
            fog: false,
          }),
        ),
      );
    }
    if (value.showGrid && value.grid) {
      const g = value.grid,
        rgba = new Uint8Array(g.cells.length * 4);
      g.cells.forEach((v, i) => {
        rgba.set(
          v === 0
            ? [65, 66, 61, 220]
            : v === 254
              ? [177, 202, 163, 150]
              : [174, 165, 151, 20],
          i * 4,
        );
      });
      const texture = new THREE.DataTexture(
        rgba,
        g.width,
        g.height,
        THREE.RGBAFormat,
      );
      texture.needsUpdate = true;
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(g.width * g.resolution, g.height * g.resolution),
        new THREE.MeshBasicMaterial({
          map: texture,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          fog: false,
        }),
      );
      mesh.position.set(
        g.originX + (g.width * g.resolution) / 2,
        g.originY + (g.height * g.resolution) / 2,
        g.z,
      );
      content.add(mesh);
    }
  }
  return {
    update,
    /** 只让可拖动的修补顶点参与拾取，不误选底层点云。 */
    pickRepairVertex(ndc: THREE.Vector2, camera: THREE.Camera) {
      if (!repairHandles.length) return null;
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(ndc, camera);
      const hit = raycaster.intersectObjects(repairHandles, false)[0];
      if (!hit) return null;
      const marker = hit.object as THREE.Mesh;
      return { target: marker.userData.target as "boundary" | "exclusion", region: marker.userData.region as number,
        index: marker.userData.index as number, x: marker.position.x, y: marker.position.y, z: marker.position.z };
    },
    updateRepairHandleScale(camera: THREE.Camera) {
      for (const marker of repairHandles) {
        const distance = camera.position.distanceTo(marker.position);
        marker.scale.setScalar(Math.max(.035, Math.min(2, distance * .012)));
      }
    },
    /** 只拾取当前实际渲染的点，裁剪隐藏点和补点预览不参与选面。 */
    pickPoint(ndc: THREE.Vector2, camera: THREE.Camera, pixelRadius: number, viewportHeight: number) {
      if (!cloudPoints.length || !lastVisual?.showCloud || viewportHeight <= 0) return null;
      const distance = Math.min(...cloudPoints.map(points => camera.position.distanceTo(points.geometry.boundingSphere?.center ?? new THREE.Vector3())));
      const fov = camera instanceof THREE.PerspectiveCamera ? camera.fov * Math.PI / 180 : 60 * Math.PI / 180;
      const threshold = Math.max(.015, distance * Math.tan(fov / 2) * 2 * pixelRadius / viewportHeight);
      const raycaster = new THREE.Raycaster();
      raycaster.params.Points.threshold = threshold;
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObjects(cloudPoints, false);
      if (!lastVisual.pctLayers) return hits[0]?.point.clone() ?? null;
      return hits.find(hit => hit.object.userData.pctKind === lastVisual?.pctEditCategory)?.point.clone() ?? null;
    },
    dispose() {
      clear(root);
      repairHandles.length = 0;
      scene.remove(root);
    },
  };
}
