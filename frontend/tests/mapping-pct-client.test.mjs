// 功能说明：验证 PCT 显示协议保留类别、代价和楼层索引，显示采样不混合处理目标。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../src/lib/mapping/pctClient.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { sampleMappingPct } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => new Response(Float32Array.from([1, 2, 3, 5, 0, 4, 5, 6, 35, 2]), {
  headers: {
    'X-PCT-Edit-Session': 'test-session',
    'X-PCT-Edit-Meta': JSON.stringify({ shape: [3, 4, 4], counts: { ground: 1, blocked: 1, traversable: 0, ceiling: 0 },
      totals: { ground: 100, blocked: 200, traversable: 0, ceiling: 0 }, preview: true,
      preview_conflicts: 2, undo: 0, redo: 0 }),
  },
});
try {
  const sample = await sampleMappingPct('test-session', { displayVoxel: .2 }, '');
  assert.deepEqual([...sample.layers.blocked], [4, 5, 6]);
  assert.equal(sample.costs.blocked[0], 35);
  assert.equal(sample.layerIds.blocked[0], 2);
  assert.equal(sample.totals.blocked, 200, '完整类别点数不能被显示抽样覆盖');
  assert.equal(sample.previewConflicts, 2, '冲突点数量应传回工作台提示');
} finally { globalThis.fetch = originalFetch; }
console.log('PCT 分类显示协议测试通过。');
