// 功能说明：在现有 ROS 三维场景中绘制独立建图图层，更新时释放 GPU 资源。
import * as THREE from "three";
import type { MappingVisual } from "../mapping/model";
export function createMappingLayer(scene: THREE.Scene) {
  const root = new THREE.Group();
  root.name = "mapping-session";
  scene.add(root);
  const content = new THREE.Group();
  const poseMarker = new THREE.Group();
  poseMarker.name = "mapping-imu-pose";
  poseMarker.add(new THREE.AxesHelper(.6));
  poseMarker.add(new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), .9, "#db7953"));
  root.add(content, poseMarker);
  let lastVisual: MappingVisual | null = null;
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
  function update(value?: MappingVisual | null) {
    poseMarker.visible = !!value?.showPose && !!value.pose;
    if (value?.pose) {
      poseMarker.position.fromArray(value.pose.position);
      poseMarker.quaternion.fromArray(value.pose.orientation);
      poseMarker.scale.setScalar(value.poseStale ? .7 : 1);
    }
    // 高频位姿只更新标记，避免每个 odom 回调重新分配整张点云的 GPU 缓冲。
    if (value && lastVisual && value.snapshot === lastVisual.snapshot && value.path === lastVisual.path &&
      ["showCloud", "showPath", "showGrid", "pointSize", "color"].every(key =>
        value[key as keyof MappingVisual] === lastVisual![key as keyof MappingVisual])) return;
    clear();
    lastVisual = value || null;
    if (!value) return;
    const s = value.snapshot;
    const visiblePoints = s?.renderPoints ?? s?.points;
    if (value.showCloud && visiblePoints?.length) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(visiblePoints, 3));
      content.add(
        new THREE.Points(
          geometry,
          new THREE.PointsMaterial({
            size: value.pointSize,
            color: value.color,
            sizeAttenuation: true,
            fog: false,
          }),
        ),
      );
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
    if (value.showGrid && s?.grid) {
      const g = s.grid,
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
        g.size,
        g.size,
        THREE.RGBAFormat,
      );
      texture.needsUpdate = true;
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(g.size * g.resolution, g.size * g.resolution),
        new THREE.MeshBasicMaterial({
          map: texture,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          fog: false,
        }),
      );
      mesh.position.set(
        g.originX + (g.size * g.resolution) / 2,
        g.originY + (g.size * g.resolution) / 2,
        g.minZ - 0.02,
      );
      content.add(mesh);
    }
  }
  return {
    update,
    dispose() {
      clear(root);
      scene.remove(root);
    },
  };
}
