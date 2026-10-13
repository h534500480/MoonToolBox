// 功能说明：验证视角工具栏按面板实际矩形避让，而不依赖固定断点。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../src/lib/toolbarPlacement.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { placeViewToolbar } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
const box = (placement, width, height) => ({ left: placement.left, top: placement.top, right: placement.left + width, bottom: placement.top + height });
const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

const longPanel = { left: 10, top: 20, right: 309, bottom: 710 };
const narrow = placeViewToolbar(474, 759, 94, 34, [longPanel]);
assert.equal(narrow.layout, "column");
assert.equal(narrow.axisVisible, true);
assert.equal(overlaps(box(narrow, 94, 130), longPanel), false);

const shortPanel = { left: 16, top: 160, right: 261, bottom: 1088 };
const pose = { left: 315, top: 1157, right: 540, bottom: 1244 };
const tall = placeViewToolbar(560, 1258, 94, 34, [shortPanel, pose]);
assert.equal(tall.axisVisible, true);
assert.equal(overlaps(box(tall, tall.layout === "row" ? 196 : 94, tall.layout === "row" ? 90 : 130), shortPanel), false);
assert.equal(overlaps(box(tall, tall.layout === "row" ? 196 : 94, tall.layout === "row" ? 90 : 130), pose), false);

const bothPanels = placeViewToolbar(319, 778, 94, 34, [
  { left: 16, top: 160, right: 261, bottom: 608 },
  { left: 12, top: 125, right: 265, bottom: 640 },
  { left: 74, top: 677, right: 299, bottom: 764 },
  { left: 0, top: 0, right: 319, bottom: 124 },
]);
assert.equal(bothPanels.axisVisible, false);
console.log("视角工具栏按面板边界避让回归通过");
