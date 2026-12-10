// 功能说明：验证 PCT 抽样图层的模式、可见性和可视裁剪互不破坏原始点数据。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import * as THREE from 'three';

const source = (await readFile(new URL('../src/lib/scene/pctPreviewLayer.ts', import.meta.url), 'utf8'))
  .replace('from "three"', `from '${import.meta.resolve('three')}'`);
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { createPctPreviewLayer, DEFAULT_PCT_VISUAL_SETTINGS } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const frames = [];
globalThis.requestAnimationFrame = callback => { frames.push(callback); return frames.length; };
globalThis.cancelAnimationFrame = () => {};
const cloud = (xs, z, cost = 5) => ({
  points: xs.length,
  positions: Float32Array.from(xs.flatMap(x => [x, 0, z])),
  costs: Float32Array.from(xs.map(() => cost)),
  layers: Uint32Array.from(xs.map(() => 0)),
});
const preview = {
  resolution: 0.1, cost_threshold: 20,
  clouds: { ground: cloud([0, 1], 0), traversable: cloud([0, 1], 0.5), ceiling: cloud([0, 1], 2) },
};
const layer = createPctPreviewLayer(preview);
const voxel = layer.group.getObjectByName('pct-sampled-occupancy');
assert.ok(voxel instanceof THREE.InstancedMesh);
assert.equal(voxel.visible, false);
assert.equal(voxel.count, 4, '顶面默认隐藏，不进入占据预览');
layer.setMode('voxel');
assert.equal(voxel.visible, true);
layer.setClipBounds({ xmin: 0.5, xmax: 1.1, ymin: -1, ymax: 1, zmin: -1, zmax: 3 });
frames.shift()();
assert.equal(voxel.count, 2);
assert.equal(preview.clouds.ground.points, 2, '裁剪不改写输入缓存');
layer.setVisible({ ground: false, traversable: true, ceiling: false });
frames.shift()();
assert.equal(voxel.count, 1);
const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
camera.position.set(0, 0, 5);
camera.lookAt(0, 0, 0);
camera.updateProjectionMatrix();
camera.updateMatrixWorld();
const pointerAt = (x, z) => {
  const projected = new THREE.Vector3(x, 0, z).project(camera);
  return new THREE.Vector2(projected.x, projected.y);
};
assert.equal(layer.pickVisible(camera, pointerAt(0, 0), 600, 600), null, '裁剪掉的点不能打点');
assert.equal(layer.pickVisible(camera, pointerAt(1, 0.5), 600, 600)?.kind, 'traversable',
  '占据模式只拾取当前可见类别');
layer.setMode('render');
assert.ok(voxel.material instanceof THREE.MeshStandardMaterial);
layer.setVisualSettings({ ...DEFAULT_PCT_VISUAL_SETTINGS, pointSize: 0.25,
  groundColor: '#112233', blockedColor: '#ff0000', traversableColor: '#00ff00', ceilingColor: '#0000ff' });
frames.shift()();
const traversablePoints = layer.group.getObjectByName('pct-traversable');
assert.equal(traversablePoints.material.size, 0.25, '点大小修改应直接作用于点云材质');
assert.ok(Math.abs(traversablePoints.geometry.getAttribute('color').array[1] - 1) < 1e-5,
  '修改可通行颜色后应更新当前裁剪点的颜色');
const voxelColor = new THREE.Color();
voxel.getColorAt(0, voxelColor);
assert.ok(voxelColor.g > 0.9, '颜色修改也应同步到当前占据网格');
layer.dispose();
const limitedVoxels = createPctPreviewLayer(preview, 2);
assert.ok(limitedVoxels.group.getObjectByName('pct-sampled-occupancy').count <= 2,
  '占据网格预算只减少预览 voxel，不影响原始抽样点');
assert.equal(preview.clouds.ground.points, 2);
limitedVoxels.dispose();
const layered = createPctPreviewLayer({
  ...preview,
  clouds: {
    ground: { ...cloud([0], 0), layers: Uint32Array.of(3) },
    traversable: { ...cloud([0], 1), layers: Uint32Array.of(3) },
    ceiling: cloud([], 0),
  },
});
assert.deepEqual(layered.pickVisible(camera, pointerAt(0, 1), 600, 600),
  { x: 0, y: 0, z: 1, layer: 3, kind: 'traversable' }, '拾取结果携带可见样本的真实层索引');
layered.setVisible({ ground: true, traversable: false, ceiling: false });
assert.equal(layered.pickVisible(camera, pointerAt(0, 0), 600, 600)?.kind, 'ground');
layered.setClipBounds({ xmin: 2, xmax: 3, ymin: -1, ymax: 1, zmin: -1, zmax: 2 });
assert.equal(layered.pickVisible(camera, pointerAt(0, 0), 600, 600), null,
  '尚未到下一绘制帧时也不能命中刚被裁剪的点');
layered.dispose();
const blocked = createPctPreviewLayer({ ...preview, clouds: {
  ground: cloud([0], 0, 30), traversable: cloud([], 0), ceiling: cloud([], 0),
} });
blocked.setVisualSettings({ ...DEFAULT_PCT_VISUAL_SETTINGS, blockedColor: '#ff0000' });
frames.splice(0).forEach(frame => frame());
const blockedColor = blocked.group.getObjectByName('pct-ground').geometry.getAttribute('color').array;
assert.ok(blockedColor[0] > blockedColor[1] * 3,
  '高代价地表应保持可配置的阻塞颜色色相');
blocked.dispose();
const graded = createPctPreviewLayer({ ...preview, clouds: {
  ground: { points: 4, positions: Float32Array.from([0,0,0, 1,0,0, 2,0,0, 3,0,0]),
    costs: Float32Array.from([0, 15, 25, 55]), layers: Uint32Array.from([0,0,0,0]) },
  traversable: cloud([], 0), ceiling: cloud([], 0),
} });
const gradedColors = graded.group.getObjectByName('pct-ground').geometry.getAttribute('color').array;
assert.ok(gradedColors[0] > gradedColors[3], '普通地表代价升高时颜色应加深');
assert.ok(gradedColors[6] > gradedColors[9], '高代价区内也应继续加深');
graded.dispose();
const categories = createPctPreviewLayer({ ...preview, clouds: {
  ground: { points: 2, positions: Float32Array.from([0, 0, 0, 1, 0, 0]),
    costs: Float32Array.from([5, 30]), layers: Uint32Array.from([0, 0]) },
  traversable: cloud([], 0), ceiling: cloud([], 0),
} });
categories.setVisible({ ground: true, blocked: false, traversable: false, ceiling: false });
frames.shift()();
assert.equal(categories.group.getObjectByName('pct-ground').geometry.getAttribute('position').count, 1);
assert.equal(categories.pickVisible(camera, pointerAt(1, 0), 600, 600), null,
  '隐藏高代价区后不能再从该点打点');
categories.setVisible({ ground: false, blocked: true, traversable: false, ceiling: false });
frames.shift()();
assert.equal(categories.pickVisible(camera, pointerAt(0, 0), 600, 600), null,
  '隐藏普通地表后不能再从该点打点');
assert.equal(categories.pickVisible(camera, pointerAt(1, 0), 600, 600)?.kind, 'ground');
categories.setMode('voxel');
assert.equal(categories.group.getObjectByName('pct-sampled-occupancy').count, 1,
  '占据网格遵守相同的分类多选开关');
categories.dispose();
console.log('PCT 预览显示模式与裁剪测试通过。');
