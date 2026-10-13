// 功能说明：验证离线导航栅格配对导入、三态分类与导出行序不变。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../src/lib/mapping/rasterMap.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const raster = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const header = new TextEncoder().encode('P5\n# comment\n3 2\n255\n');
const pixels = Uint8Array.from([32, 0, 205, 254, 255, 10]);
const pgm = new Uint8Array(header.length + pixels.length);
pgm.set(header);
pgm.set(pixels, header.length);
const decoded = raster.decodePgm(pgm);
assert.deepEqual([decoded.width, decoded.height], [3, 2]);
assert.deepEqual(decoded.pixels, pixels, '二进制首像素为空格时不能误跳过');
const ascii = raster.decodePgm(new TextEncoder().encode('P2\n2 2\n15\n# cells\n0 15\n8 4\n'));
assert.deepEqual(ascii.pixels, Uint8Array.from([0, 255, 136, 68]));

const yaml = 'image: "room.pgm"\nresolution: 0.05\norigin: [-1, 2, 0]\nnegate: 0\noccupied_thresh: 0.65\nfree_thresh: 0.196\n';
const metadata = raster.decodeMapYaml(yaml, 'room.pgm');
assert.equal(raster.decodeMapYaml(yaml.replace('origin: [-1, 2, 0]', 'origin: [-1, 2, 0.2]'), 'room.pgm').origin[2], 0.2);
assert.equal(raster.classifyPixel(0, metadata), 'occupied');
assert.equal(raster.classifyPixel(254, metadata), 'free');
assert.equal(raster.classifyPixel(205, metadata), 'unknown');
for (const kind of ['occupied', 'free', 'unknown']) {
  assert.equal(raster.classifyPixel(raster.valueForClass(kind, metadata), metadata), kind);
}
const doc = { ...decoded, metadata };
assert.deepEqual(raster.decodePgm(raster.encodeRasterPgm(doc)).pixels, pixels);
assert.equal(raster.decodeMapYaml(raster.encodeRasterYaml(doc, 'room.pgm'), 'room.pgm').resolution, 0.05);
assert.throws(() => raster.decodeMapYaml(yaml, 'other.pgm'), /不一致/);
assert.throws(() => raster.decodeMapYaml(yaml + 'mode: scale\n', 'room.pgm'), /trinary/);
assert.throws(() => raster.decodePgm(new Uint8Array([...header, 1])), /数量不匹配/);

const inverted = raster.decodeMapYaml(yaml.replace('negate: 0', 'negate: 1'), 'room.pgm');
for (const kind of ['occupied', 'free', 'unknown']) {
  assert.equal(raster.classifyPixel(raster.valueForClass(kind, inverted), inverted), kind);
}
console.log('离线栅格导入、阈值、反色和 PGM/YAML 导出通过');
