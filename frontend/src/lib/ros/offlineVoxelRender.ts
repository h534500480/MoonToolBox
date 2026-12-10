// 功能说明：为离线占据体素提供可撤销的暮光材质、定向软阴影和冷色补光。
import * as THREE from "three";

const SHADOW_SIZE = 2048;

/** 根据世界坐标生成稳定的石灰岩/灰绿色调；裁剪重新排列实例时颜色保持不变。 */
export function voxelSurfaceColor(x: number, y: number, z: number, size: number, color: THREE.Color) {
  const seed = Math.sin(Math.floor(x / size) * 12.9898 + Math.floor(y / size) * 78.233 + Math.floor(z / size) * 37.719) * 43758.5453;
  const variation = seed - Math.floor(seed);
  return color.setHSL(0.13 + variation * 0.055, 0.10 + variation * 0.08, 0.36 + variation * 0.14);
}

/** 基于现有体素包围盒布光，不添加推测地面；返回恢复和资源释放入口，切换模式时必须调用。 */
export function createOfflineVoxelRender(scene: THREE.Scene, renderer: THREE.WebGLRenderer, mesh: THREE.InstancedMesh) {
  const original = {
    material: mesh.material,
    background: scene.background,
    toneMapping: renderer.toneMapping,
    exposure: renderer.toneMappingExposure,
    shadowEnabled: renderer.shadowMap.enabled,
    shadowType: renderer.shadowMap.type,
    shadowAutoUpdate: renderer.shadowMap.autoUpdate,
    castShadow: mesh.castShadow,
    receiveShadow: mesh.receiveShadow,
  };
  const existingLights: { light: THREE.Light; visible: boolean }[] = [];
  // 平台灯光可能位于组内，必须遍历整棵场景树，避免两套照明叠加。
  scene.traverse((object) => {
    if (object instanceof THREE.Light) {
      existingLights.push({ light: object, visible: object.visible });
    }
  });
  existingLights.forEach(({ light }) => { light.visible = false; });
  const material = new THREE.MeshStandardMaterial({
    color: "#ffffff",
    roughness: 0.62,
    metalness: 0.12,
    // 实例颜色由 Three.js 自动启用；没有顶点颜色属性时启用它会将底色乘黑。
    vertexColors: mesh.geometry.hasAttribute("color"),
  });
  mesh.material = material;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.background = new THREE.Color("#141e20");
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // 地图静止时复用阴影贴图；仅加载、裁剪或上下文恢复时重新生成。
  renderer.shadowMap.autoUpdate = false;

  const sky = new THREE.HemisphereLight("#a0bbc2", "#333d36", 1.45);
  sky.position.set(0, 0, 1);
  const sun = new THREE.DirectionalLight("#ffdb9b", 3.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(SHADOW_SIZE, SHADOW_SIZE);
  sun.shadow.camera.up.set(0, 0, 1);
  sun.shadow.bias = -0.00015;
  sun.shadow.radius = 2;
  const fill = new THREE.DirectionalLight("#87b8c5", 0.65);
  const rig = new THREE.Group();
  rig.name = "offline-voxel-twilight-lighting";
  rig.add(sky, sun, sun.target, fill, fill.target);
  scene.add(rig);

  /** 根据裁剪后真实几何收紧阴影相机，以提高当前可见区域的阴影精度。 */
  function update() {
    renderer.shadowMap.needsUpdate = true;
    if (mesh.count === 0) return;
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
    const bounds = mesh.boundingBox!.clone().applyMatrix4(mesh.matrixWorld);
    const center = bounds.getCenter(new THREE.Vector3());
    const radius = Math.max(bounds.getSize(new THREE.Vector3()).length() * 0.5, 1);
    sun.position.copy(center).add(new THREE.Vector3(-1.1, -0.7, 0.85).normalize().multiplyScalar(radius * 3));
    sun.target.position.copy(center);
    fill.position.copy(center).add(new THREE.Vector3(radius, radius, radius));
    fill.target.position.copy(center);
    const camera = sun.shadow.camera;
    camera.left = camera.bottom = -radius * 1.05;
    camera.right = camera.top = radius * 1.05;
    camera.near = radius * 0.1;
    camera.far = radius * 5;
    camera.updateProjectionMatrix();
    sun.shadow.normalBias = Math.min(radius / SHADOW_SIZE, 0.035);
    renderer.shadowMap.needsUpdate = true;
  }

  function dispose() {
    mesh.material = original.material;
    mesh.castShadow = original.castShadow;
    mesh.receiveShadow = original.receiveShadow;
    material.dispose();
    scene.remove(rig);
    sun.shadow.dispose();
    existingLights.forEach(({ light, visible }) => { light.visible = visible; });
    scene.background = original.background;
    renderer.toneMapping = original.toneMapping;
    renderer.toneMappingExposure = original.exposure;
    renderer.shadowMap.enabled = original.shadowEnabled;
    renderer.shadowMap.type = original.shadowType;
    renderer.shadowMap.autoUpdate = original.shadowAutoUpdate;
    renderer.shadowMap.needsUpdate = true;
  }
  update();
  return { update, dispose };
}
