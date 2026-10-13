// 功能说明：验证独立建图话题迁移、缺省子帧、整条轨迹替换及独立位姿图层。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import * as THREE from "three";
const compile = source => "data:text/javascript;base64," + Buffer.from(ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText).toString("base64");
const { defaultMappingConfig, migrateMappingConfig } = await import(compile(await readFile(new URL("../src/lib/mapping/model.ts", import.meta.url), "utf8")));
const { decodeMappingPose, decodeMappingPath } = await import(compile(await readFile(new URL("../src/lib/mapping/messages.ts", import.meta.url), "utf8")));
assert.equal(defaultMappingConfig.cloudTopic, "/superlio/mapping/cloud_world");
const legacy = { ...defaultMappingConfig, cloudTopic: "/superlio/raw_cloud_world", pathTopic: "/superlio/raw_path", odomTopic: "/superlio/raw_odom", leaf: .25 };
assert.equal(migrateMappingConfig(legacy).cloudTopic, defaultMappingConfig.cloudTopic);
assert.equal(migrateMappingConfig(legacy).leaf, .25);
assert.equal(migrateMappingConfig({ ...legacy, cloudTopic: "/custom" }).cloudTopic, "/custom");
const pose = decodeMappingPose({ header: { frame_id: "world", stamp: { sec: 1 } }, pose: { pose: {
  position: { x: 1, y: 2, z: 3 }, orientation: { x: 0, y: 0, z: 0, w: 1 },
} } }, "world");
assert.deepEqual(pose.position, [1, 2, 3]);
const path = { header: { frame_id: "world" }, poses: [1, 2].map(x => ({ pose: { position: { x, y: 0, z: 0 } } })) };
assert.deepEqual([...decodeMappingPath(path, "world")], [1, 0, 0, 2, 0, 0]);
assert.equal(decodeMappingPath(path, "world").length, 6);
assert.equal(decodeMappingPath({ ...path, poses: [] }, "world").length, 0);
assert.throws(() => decodeMappingPath(path, "map"));
const layerCode = (await readFile(new URL("../src/lib/scene/mappingLayer.ts", import.meta.url), "utf8"))
  .replace('from "three"', `from '${import.meta.resolve("three")}'`);
const { createMappingLayer } = await import(compile(layerCode));
const scene = new THREE.Scene(), layer = createMappingLayer(scene);
const visual = { snapshot: { points: Float32Array.from([1, 2, 3]) }, path: new Float32Array(), pose,
  showCloud: true, showPath: true, showPose: true, showGrid: false, pointSize: .06, color: "#587f78" };
layer.update(visual);
const geometry = scene.children[0].children[0].children[0].geometry;
assert.deepEqual(scene.getObjectByName("mapping-imu-pose").position.toArray(), [1, 2, 3]);
layer.update({ ...visual, pose: { ...pose, position: [4, 5, 6] } });
assert.equal(scene.children[0].children[0].children[0].geometry, geometry);
assert.deepEqual(scene.getObjectByName("mapping-imu-pose").position.toArray(), [4, 5, 6]);
layer.dispose();
assert.equal(scene.children.length, 0);
console.log("独立建图话题、位姿、轨迹与 GPU 缓冲复用回归通过");
