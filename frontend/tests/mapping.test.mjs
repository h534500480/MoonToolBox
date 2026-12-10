// 功能说明：验证点云解码、滤波、同步射线、PGM 行序与编辑历史，避免用界面状态冒充建图结果。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";
import vm from "node:vm";
import { reactive } from "vue";
const options = {
  module: ts.ModuleKind.ESNext,
  target: ts.ScriptTarget.ES2022,
};
const urls = {};
for (const name of ["model", "cloud", "grid", "export", "sample"]) {
  const source = await readFile(
    new URL(`../src/lib/mapping/${name}.ts`, import.meta.url),
    "utf8",
  );
  const js = ts.transpileModule(source, {
    compilerOptions: options,
  }).outputText;
  urls[name] =
    "data:text/javascript;base64," + Buffer.from(js).toString("base64");
}
const { defaultMappingConfig, validateMappingConfig, cloneMappingConfig, migrateMappingConfig } = await import(
  urls.model
);
const { clipCloud, decodeCloud, filterCloud } = await import(urls.cloud);
const { RayGrid, encodePgm } = await import(urls.grid);
const { encodePcd, encodeMapYaml } = await import(urls.export);
const { displayVoxelPoints, sampleCloud } = await import(urls.sample);
const pcd = encodePcd(Float32Array.from([1.25, -2, 3]));
assert.match(
  new TextDecoder().decode(pcd.slice(0, -12)),
  /POINTS 1\nDATA binary\n$/,
);
assert.equal(new DataView(pcd.buffer).getFloat32(pcd.length - 12, true), 1.25);
assert.match(
  encodeMapYaml("test", defaultMappingConfig.grid),
  /image: "test.pgm"/,
);
assert.match(
  encodeMapYaml("test", defaultMappingConfig.grid),
  /origin: \[-40, -40, 0.0\]/,
);
const config = structuredClone(defaultMappingConfig);
const reactiveConfig = reactive(structuredClone(config));
assert.throws(() => structuredClone(reactiveConfig));
assert.deepEqual(cloneMappingConfig(reactiveConfig), config);
const legacyMappingConfig = { ...config, gridSource: undefined, gridTopic: undefined,
  gridStatusTopic: undefined, gridFrame: undefined };
assert.equal(migrateMappingConfig(legacyMappingConfig).gridSource, "topic");
assert.equal(migrateMappingConfig({ ...legacyMappingConfig, cloudTopic: "/other/cloud_world" }).gridSource, "local");
const squareMatrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const visibleBounds = { min: [0, -1, -1], max: [1, 1, 1] };
const clipped = clipCloud(Float32Array.from([0, 0, 0, 2, 0, 0, 1, 0, 0]), visibleBounds);
assert.deepEqual(Array.from(clipped), [0, 0, 0, 1, 0, 0]);
assert.deepEqual(Array.from(filterCloud(clipped, { kind: "voxel", leaf: .5 })), [0, 0, 0, 1, 0, 0]);
assert.throws(() => clipCloud(clipped, { min: [2, 0, 0], max: [1, 1, 1] }));
const screenPolygon = { kind: "screenPolygon", polygon: [[-.6, 0], [0, .6], [.6, 0], [0, -.6]], matrix: squareMatrix, inside: true };
assert.deepEqual(Array.from(filterCloud(Float32Array.from([0, 0, 0, .5, .5, 0, 0, 0, 2]), screenPolygon)), [0, 0, 0]);
assert.deepEqual(Array.from(filterCloud(Float32Array.from([0, 0, 0, .5, .5, 0]), { ...screenPolygon, inside: false })), [.5, .5, 0]);
assert.throws(() => filterCloud(Float32Array.from([0, 0, 0]), { ...screenPolygon, polygon: [[0, 0], [1, 1], [2, 2]] }));
validateMappingConfig(config);
assert.throws(() => validateMappingConfig({ ...config, leaf: 0 }));
assert.throws(() =>
  validateMappingConfig({
    ...config,
    grid: { ...config.grid, resolution: NaN },
  }),
);
function message(points, time = 1, frame = "world", big = false) {
  const b = new Uint8Array(points.length * 4),
    v = new DataView(b.buffer);
  points.forEach((x, i) => v.setFloat32(i * 4, x, !big));
  return {
    header: { frame_id: frame, stamp: { sec: time, nanosec: 0 } },
    width: points.length / 3,
    height: 1,
    point_step: 12,
    row_step: b.length,
    is_bigendian: big,
    fields: ["x", "y", "z"].map((name, i) => ({
      name,
      offset: i * 4,
      datatype: 7,
    })),
    data: Buffer.from(b).toString("base64"),
  };
}
assert.deepEqual(
  Array.from(decodeCloud(message([1, 2, 3, 4, 5, 6]))),
  [1, 2, 3, 4, 5, 6],
);
assert.deepEqual(
  Array.from(decodeCloud(message([1, 2, 3], 1, "world", true))),
  [1, 2, 3],
);
assert.throws(() => decodeCloud({ ...message([1, 2, 3]), data: [] }));
const padded = message([1, 2, 3, 0, 0, 0, 4, 5, 6, 0, 0, 0]);
padded.width = 1;
padded.height = 2;
padded.row_step = 24;
assert.deepEqual(Array.from(decodeCloud(padded)), [1, 2, 3, 4, 5, 6]);
const points = Float32Array.from([0, 0, 0, 0.1, 0, 0, 0.2, 0, 0, 50, 50, 50]);
assert.deepEqual(Array.from(displayVoxelPoints(Float32Array.from([.01, 0, 0, .02, 0, 0, 1, 0, 0]), .1)), [.01, 0, 0, 1, 0, 0].map(Math.fround));
assert.equal(
  filterCloud(points, { kind: "radius", radius: 0.3, neighbors: 2 }).length,
  9,
);
assert.equal(
  filterCloud(points, { kind: "sor", neighbors: 2, sigma: 1 }).length,
  9,
);
assert.equal(filterCloud(points, { kind: "voxel", leaf: 1 }).length, 6);
assert.equal(
  filterCloud(points, {
    kind: "box",
    min: [-1, -1, -1],
    max: [1, 1, 1],
    inside: false,
  }).length,
  3,
);
assert.equal(
  filterCloud(points, {
    kind: "polygon",
    polygon: [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ],
    axes: [0, 1],
    inside: true,
  }).length,
  9,
);
assert.throws(() =>
  filterCloud(points, { kind: "radius", radius: 0, neighbors: 2 }),
);
const gc = {
  enabled: true,
  resolution: 1,
  size: 10,
  originX: 0,
  originY: 0,
  minZ: 0,
  maxZ: 2,
  maxRange: 9,
};
const grid = new RayGrid(gc),
  ray = Float32Array.from([5.5, 1.5, 1, 8.5, 1.5, 1]);
grid.integrate(ray, [1.5, 1.5, 1]);
grid.integrate(ray, [1.5, 1.5, 1]);
const cells = grid.snapshot().cells;
assert.equal(cells[12], 254);
assert.equal(cells[15], 0);
assert.equal(cells[17], 205, "近墙后方保持未知");
assert.equal(cells[99], 205);
const pgm = encodePgm({
  ...gc,
  size: 2,
  cells: Uint8Array.from([0, 205, 254, 205]),
});
assert.deepEqual(Array.from(pgm.slice(-4)), [254, 205, 0, 205]);
const source = await readFile(
  new URL("../src/lib/mapping/mapping.worker.ts", import.meta.url),
  "utf8",
);
let workerJs = ts.transpileModule(source, {
  compilerOptions: options,
}).outputText;
workerJs = workerJs.replace(/^import .* from .*;$/gm, "");
const outputs = [];
const context = vm.createContext({
  decodeCloud,
  filterCloud,
  RayGrid,
  defaultMappingConfig,
  validateMappingConfig,
  sampleCloud,
  displayVoxelPoints,
  structuredClone,
  Float32Array,
  Uint8Array,
  console,
  self: { postMessage: (m) => outputs.push(structuredClone(m)) },
});
vm.runInContext(workerJs, context);
function send(type, extra = {}) {
  context.self.onmessage({ data: { type, ...extra } });
}
function latest() {
  return outputs.filter((m) => m.type === "snapshot").at(-1).snapshot;
}
send("reset", { config });
send("import", { points: Float32Array.from([.01, 0, 0, .02, 0, 0, 1, 0, 0]), displayVoxel: .1 });
assert.equal(latest().points.length, 9, "浏览器编辑源点保持全量");
assert.equal(latest().renderPoints.length, 6, "显示降采样只影响渲染数组");
send("offlineDisplay", { voxel: null });
assert.equal(latest().renderPoints.length, 9, "关闭显示降采样恢复全部原始点");
send("reset", { config });
send("cloud", { message: message([1, 1, 1], 1, "wrong") });
assert.match(outputs.at(-2).message, /坐标系/);
send("odom", {
  message: {
    header: { frame_id: "world", stamp: { sec: 1 } },
    pose: {
      pose: {
        position: { x: 0, y: 0, z: 0 },
        orientation: { x: 0, y: 0, z: 0, w: 1 },
      },
    },
  },
});
send("cloud", { message: message([1, 1, 1, 2, 2, 1]) });
send("snapshot");
assert.equal(latest().frames, 1);
send("cloud", { message: message([1, 1, 1], 0) });
assert.match(outputs.at(-2).message, /时间倒退/);
send("freeze");
send("preview", {
  spec: { kind: "box", min: [0, 0, 0], max: [1.5, 1.5, 2], inside: true },
});
assert.equal(latest().points.length, 3);
send("preview", { spec: { kind: "voxel", leaf: -1 } });
assert.equal(latest().preview, false, "失败预览不保留旧选区结果");
assert.equal(latest().points.length, 6);
send("preview", {
  spec: { kind: "box", min: [0, 0, 0], max: [1.5, 1.5, 2], inside: true },
});
send("apply");
assert.equal(latest().undo, 1);
send("undo");
assert.equal(latest().points.length, 6);
send("redo");
assert.equal(latest().points.length, 3);
send("reset", { config });
send("cloud", { message: message([1, 1, 1]) });
send("freeze");
assert.equal(latest().unsynced, 1);
assert(latest().grid.cells.every((v) => v === 205));
send("reset", { config: { ...config, cloudMode: "map" } });
send("cloud", { message: message([1, 1, 1]) });
send("cloud", { message: message([2, 2, 2], 2) });
send("freeze");
assert.equal(latest().points.length, 3);
assert(latest().grid.cells.every((v) => v === 205));
console.log(
  "mapping: 解码、滤波、遮挡、未知区、PGM 行序、时间/坐标校验及撤销重做通过",
);
