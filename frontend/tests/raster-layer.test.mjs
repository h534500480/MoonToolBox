// 功能说明：隔离验证三维栅格分块更新，不让纯按钮状态触发整图重绘。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import * as THREE from 'three';

const compile = source => `data:text/javascript;base64,${Buffer.from(ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText).toString('base64')}`;
const modelUrl = compile(await readFile(new URL('../src/lib/mapping/rasterMap.ts', import.meta.url), 'utf8'));
const threeUrl = import.meta.resolve('three');
const layerSource = (await readFile(new URL('../src/lib/scene/rasterLayer.ts', import.meta.url), 'utf8'))
  .replace("from 'three'", `from '${threeUrl}'`)
  .replace("from '../mapping/rasterMap'", `from '${modelUrl}'`);
const { createRasterLayer } = await import(compile(layerSource));
let drawCount = 0;
globalThis.document = {
  createElement: name => {
    assert.equal(name, 'canvas');
    return {
      width: 0, height: 0,
      getContext: () => ({
        createImageData: (width, height) => ({ data: new Uint8ClampedArray(width * height * 4) }),
        putImageData: () => { drawCount++; },
      }),
    };
  },
};
const scene = new THREE.Scene();
const layer = createRasterLayer(scene);
const doc = {
  width: 1025, height: 513,
  pixels: new Uint8Array(1025 * 513).fill(205),
  metadata: { resolution: 0.1, origin: [1, 2, 0.2], negate: 0, freeThresh: 0.196, occupiedThresh: 0.65 },
};
layer.update({ document: doc, revision: 1, pixelRevision: 0, editing: false });
assert.equal(drawCount, 6, '初次加载应创建六个纹理块');
layer.update({ document: doc, revision: 2, pixelRevision: 0, editing: true });
assert.equal(drawCount, 6, '切换画笔模式不得重绘地图');
doc.pixels[2 * doc.width + 3] = 0;
layer.update({ document: doc, revision: 3, pixelRevision: 1, editing: true, dirty: [3, 2, 3, 2] });
assert.equal(drawCount, 7, '单格涂绘只更新命中的纹理块');
layer.update({ document: doc, revision: 4, pixelRevision: 1, editing: true });
assert.equal(drawCount, 7, '结束笔画只更新历史按钮，不重绘纹理');
layer.update({ document: doc, revision: 5, pixelRevision: 2, editing: true });
assert.equal(drawCount, 13, '撤销重做可刷新所有受影响格');
layer.dispose();
assert.equal(scene.children.length, 0);
console.log('栅格分块与界面状态隔离通过');
