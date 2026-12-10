// 功能说明：验证离线点云的相对高度渐变不受负高度基线和单个高点干扰。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = (await readFile(new URL('../src/lib/scene/mappingLayer.ts', import.meta.url), 'utf8'))
  .replace('from "three"', `from '${import.meta.resolve('three')}'`)
  .replace('import { clipCloud } from "../mapping/cloud";', 'const clipCloud = points => points;');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { buildOfflineHeightColors } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const points = Float32Array.from([-1,0,-6, 0,0,-5.5, 1,0,-5, 2,0,-4.5, 3,0,-4, 4,0,100]);
const colors = buildOfflineHeightColors(points, '#587f78');
assert.notDeepEqual([...colors.slice(0, 3)], [...colors.slice(12, 15)], '整体负高度仍应有渐变');
assert.notDeepEqual([...colors.slice(3, 6)], [...colors.slice(9, 12)], '孤立高点不能压平正常高度差异');
assert.ok(colors.every(Number.isFinite), '输出颜色应可直接用于 GPU 顶点缓冲');
console.log('离线点云高度渐变测试通过。');
