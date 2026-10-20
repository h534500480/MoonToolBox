// 功能说明：在现有 ROS 三维场景中绘制独立建图图层，更新时释放 GPU 资源。
import * as THREE from "three";
import type { MappingVisual } from "../mapping/model";
import { clipCloud } from "../mapping/cloud";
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
  let cloudPoints: THREE.Points | null = null;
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
    if (value && lastVisual && value.clipBounds === lastVisual.clipBounds && value.repairDraft === lastVisual.repairDraft && value.snapshot === lastVisual.snapshot && value.grid === lastVisual.grid && value.path === lastVisual.path &&
      ["showCloud", "showPath", "showGrid", "pointSize", "color"].every(key =>
        value[key as keyof MappingVisual] === lastVisual![key as keyof MappingVisual])) return;
    if (value && lastVisual && value.repairDraft !== lastVisual.repairDraft && value.clipBounds === lastVisual.clipBounds && value.snapshot === lastVisual.snapshot && value.grid === lastVisual.grid && value.path === lastVisual.path &&
      ["showCloud", "showPath", "showGrid", "pointSize", "color"].every(key =>
        value[key as keyof MappingVisual] === lastVisual![key as keyof MappingVisual])) {
      updateRepairDraft(value.repairDraft);
      lastVisual = value;
      return;
    }
    clear();
    updateRepairDraft(value?.repairDraft);
    cloudPoints = null;
    lastVisual = value || null;
    if (!value) return;
    const s = value.snapshot;
    const visiblePoints = s ? (value.clipBounds ? clipCloud(s.renderPoints ?? s.points, value.clipBounds) : s.renderPoints ?? s.points) : null;
    if (value.showCloud && visiblePoints?.length) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(visiblePoints, 3));
      geometry.computeBoundingSphere();
      cloudPoints = new THREE.Points(
          geometry,
          new THREE.PointsMaterial({
            size: value.pointSize,
            color: value.color,
            sizeAttenuation: true,
            fog: false,
          }),
        );
      content.add(cloudPoints);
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
      if (!cloudPoints || !lastVisual?.showCloud || viewportHeight <= 0) return null;
      const distance = camera.position.distanceTo(cloudPoints.geometry.boundingSphere?.center ?? new THREE.Vector3());
      const fov = camera instanceof THREE.PerspectiveCamera ? camera.fov * Math.PI / 180 : 60 * Math.PI / 180;
      const threshold = Math.max(.015, distance * Math.tan(fov / 2) * 2 * pixelRadius / viewportHeight);
      const raycaster = new THREE.Raycaster();
      raycaster.params.Points.threshold = threshold;
      raycaster.setFromCamera(ndc, camera);
      return raycaster.intersectObject(cloudPoints, false)[0]?.point.clone() ?? null;
    },
    dispose() {
      clear(root);
      repairHandles.length = 0;
      scene.remove(root);
    },
  };
}
