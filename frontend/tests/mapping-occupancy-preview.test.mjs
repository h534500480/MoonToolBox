// 功能说明：验证建图端完整栅格的坐标、清屏、编码和显示抽样接入。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/mapping/occupancyPreview.ts", import.meta.url), "utf8");
const javascript = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022,
} }).outputText;
const { decodeOccupancyPreview, decodeMappingGridStatus } = await import(
  "data:text/javascript;base64," + Buffer.from(javascript).toString("base64")
);
const message = (data, width = 3, height = 2) => ({
  header: { frame_id: "map" },
  info: { width, height, resolution: .1,
    origin: { position: { x: -21.5, y: 7.25 }, orientation: { x: 0, y: 0, z: 0, w: 1 } } },
  data,
});
const grid = decodeOccupancyPreview(message([100, 0, -1, 0, 100, -1]), "map", .13);
assert.deepEqual([grid.width, grid.height, grid.resolution, grid.originX, grid.originY, grid.z],
  [3, 2, .1, -21.5, 7.25, .13]);
assert.deepEqual(Array.from(grid.cells), [0, 254, 205, 254, 0, 205]);
assert.deepEqual(Array.from(decodeOccupancyPreview(
  message(Buffer.from([100, 0, 255, 0, 100, 255]).toString("base64")), "map")?.cells || []),
  Array.from(grid.cells));
assert.deepEqual(Array.from(decodeOccupancyPreview(
  message(Int8Array.from([100, 0, -1, 0, 100, -1])), "map")?.cells || []),
  Array.from(grid.cells));
assert.equal(decodeOccupancyPreview(message([], 0, 0), "map"), null);
assert.throws(() => decodeOccupancyPreview(message([0]), "map"), /长度不匹配/);
assert.throws(() => decodeOccupancyPreview(message([], 0, 0), "world"), /坐标系/);
assert.throws(() => decodeOccupancyPreview({ ...message([0, 0, 0, 0, 0, 0]),
  info: { ...message([]).info, origin: { position: { x: 0, y: 0 },
    orientation: { x: 0, y: 0, z: .2, w: .98 } } } }, "map"), /方向无效/);
const longMap = new Array(2050).fill(-1);
longMap[0] = 0;
longMap[1] = 100;
const reduced = decodeOccupancyPreview(message(longMap, 2050, 1), "map");
assert.equal(reduced.sampled, true);
assert.equal(reduced.width, 1025);
assert.equal(reduced.resolution, .2);
assert.equal(reduced.cells[0], 0, "显示抽样中障碍优先于同块空闲格");
const status = decodeMappingGridStatus({ data: JSON.stringify({
  state: "mapping", session_id: "run-1", frame_id: "map", map_version: 3,
  accepted_scans: 18, reset_count: 1, scans_since_reset: 4,
  unmatched_messages: 0, width: 3, height: 2, min_z: .15, error: "",
}) });
assert.equal(status.session_id, "run-1");
assert.throws(() => decodeMappingGridStatus({ data: "{}" }), /必要字段/);
console.log("mapping occupancy preview tests passed");
