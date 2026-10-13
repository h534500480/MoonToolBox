// 功能说明：验证实时建图渲染抽样不改变原始点，且显示预算与近区比例生效。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/mapping/sample.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { sampleCloud } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
const points = new Float32Array(5000 * 3);
for (let i = 0; i < 5000; i++) {
  points[i * 3] = i < 2000 ? i / 10000 : 100 + i / 10000;
}
const original = points.slice();
const sample = sampleCloud(points, { budget: 1000, camera: [0, 0, 0], radius: 1, nearShare: .75 });
assert.equal(sample.length, 3000);
assert.deepEqual(points, original);
const near = Array.from({ length: 1000 }, (_, i) => sample[i * 3]).filter(x => x < 1);
assert.equal(near.length, 750);
assert.deepEqual(sampleCloud(points, { budget: 1000, camera: [0, 0, 0], radius: 1, nearShare: .75 }), sample);
assert.equal(sampleCloud(points, { budget: 10000, camera: [0, 0, 0], radius: 1, nearShare: .75 }), points);
console.log("实时点云显示抽样与原始数据隔离回归通过");
