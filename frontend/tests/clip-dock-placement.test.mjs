// 功能说明：验证导航裁剪工具随任务详情位置靠边，空间不足时回到视口边缘。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = (await readFile(new URL('../src/composables/useClipDockPlacement.ts', import.meta.url), 'utf8'))
  .replace('from "vue"', `from '${import.meta.resolve('vue')}'`);
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { placeClipDock } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

assert.deepEqual(placeClipDock({ left: 0, right: 1280 }, null, null, 44, 192), {
  toolsRight: 16, widgetRight: 66, overlay: false,
});
assert.deepEqual(placeClipDock({ left: 0, right: 1280 }, { left: 954 }, { right: 300 }, 44, 192), {
  toolsRight: 338, widgetRight: 388, overlay: false,
});
assert.deepEqual(placeClipDock({ left: 0, right: 680 }, { left: 354 }, { right: 301 }, 44, 192), {
  toolsRight: 16, widgetRight: 66, overlay: true,
});
console.log('导航裁剪工具停靠测试通过。');
