// 功能说明：解析与导出离线 Nav2 三态 PGM/YAML，编辑坐标保持图像原始行序。
export interface RasterMetadata {
  resolution: number;
  origin: [number, number, number];
  negate: 0 | 1;
  freeThresh: number;
  occupiedThresh: number;
}

export interface RasterDocument {
  width: number;
  height: number;
  pixels: Uint8Array;
  metadata: RasterMetadata;
}
export interface RasterVisualState {
  document: RasterDocument | null;
  revision: number;
  pixelRevision: number;
  editing: boolean;
  dirty?: [number, number, number, number];
}

const MAX_CELLS = 16_000_000;
const MAX_SIDE = 8192;

function readToken(bytes: Uint8Array, state: { offset: number }): string {
  while (state.offset < bytes.length) {
    const byte = bytes[state.offset];
    if (byte === 35) {
      while (state.offset < bytes.length && bytes[state.offset] !== 10) state.offset++;
    } else if (byte <= 32) state.offset++;
    else break;
  }
  const start = state.offset;
  while (state.offset < bytes.length && bytes[state.offset] > 32 && bytes[state.offset] !== 35) state.offset++;
  return new TextDecoder('ascii').decode(bytes.subarray(start, state.offset));
}

/** 只接受单通道 P2/P5；P5 头部后恰好跳过一个分隔符，避免吞掉以空格开头的像素。 */
export function decodePgm(bytes: Uint8Array): { width: number; height: number; pixels: Uint8Array } {
  const state = { offset: 0 };
  const magic = readToken(bytes, state);
  if (magic !== 'P5' && magic !== 'P2') throw Error('只支持灰度 PGM（P5 或 P2）');
  const width = Number(readToken(bytes, state));
  const height = Number(readToken(bytes, state));
  const maxValue = Number(readToken(bytes, state));
  if (![width, height, maxValue].every(Number.isInteger) || width < 1 || height < 1 ||
      width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_CELLS || maxValue < 1 || maxValue > 255)
    throw Error('PGM 尺寸或灰度范围无效；上限为 1600 万格、单边 8192 格、8 位灰度');
  const length = width * height;
  let pixels: Uint8Array;
  if (magic === 'P5') {
    const delimiter = bytes[state.offset++];
    if (delimiter === 13 && bytes[state.offset] === 10) state.offset++;
    else if (delimiter === undefined || delimiter > 32) throw Error('PGM 二进制头部缺少分隔符');
    if (bytes.length - state.offset !== length) throw Error(`PGM 像素数量不匹配：期望 ${length} 字节`);
    pixels = bytes.slice(state.offset);
  } else {
    pixels = new Uint8Array(length);
    for (let i = 0; i < length; i++) {
      const token = readToken(bytes, state);
      const value = Number(token);
      if (!token || !Number.isInteger(value) || value < 0 || value > maxValue) throw Error(`PGM 第 ${i + 1} 个像素无效`);
      pixels[i] = value;
    }
    if (readToken(bytes, state)) throw Error('PGM 含有多余像素');
  }
  if (maxValue !== 255) pixels = Uint8Array.from(pixels, value => Math.round(value * 255 / maxValue));
  return { width, height, pixels };
}

function yamlScalar(yaml: string, key: string): string {
  const line = yaml.split(/\r?\n/).find(value => new RegExp(`^\\s*${key}\\s*:`).test(value));
  if (!line) throw Error(`YAML 缺少 ${key}`);
  return line.slice(line.indexOf(':') + 1).trim().replace(/\s+#.*$/, '');
}

function optionalYamlScalar(yaml: string, key: string, fallback: string): string {
  return new RegExp(`^\\s*${key}\\s*:`, 'm').test(yaml) ? yamlScalar(yaml, key) : fallback;
}

/** 仅解析导航地图必需的标量，不执行通用 YAML 标签或外部引用。 */
export function decodeMapYaml(yaml: string, pgmName: string): RasterMetadata {
  const rawImage = yamlScalar(yaml, 'image');
  const image = rawImage.replace(/^['"]|['"]$/g, '').replaceAll('\\', '/').split('/').at(-1);
  if (image !== pgmName) throw Error(`YAML image 指向 ${image || '空文件'}，与所选 PGM 不一致`);
  const mode = optionalYamlScalar(yaml, 'mode', 'trinary').replace(/^['"]|['"]$/g, '');
  if (mode !== 'trinary') throw Error('当前仅支持 mode: trinary；scale/raw 地图不能安全地按三态编辑');
  const resolution = Number(yamlScalar(yaml, 'resolution'));
  const originMatch = yamlScalar(yaml, 'origin').match(/^\[([^\]]+)\]$/);
  const origin = originMatch?.[1].split(',').map(Number) ?? [];
  const negate = Number(yamlScalar(yaml, 'negate'));
  const freeThresh = Number(yamlScalar(yaml, 'free_thresh'));
  const occupiedThresh = Number(yamlScalar(yaml, 'occupied_thresh'));
  if (!Number.isFinite(resolution) || resolution <= 0 || origin.length !== 3 ||
      !origin.every(Number.isFinite) || (negate !== 0 && negate !== 1) ||
      !Number.isFinite(freeThresh) || !Number.isFinite(occupiedThresh) ||
      freeThresh < 0 || occupiedThresh > 1 || freeThresh >= occupiedThresh)
    throw Error('YAML 分辨率、原点、negate 或占据阈值无效');
  return { resolution, origin: origin as [number, number, number], negate: negate as 0 | 1, freeThresh, occupiedThresh };
}

export type RasterClass = 'free' | 'occupied' | 'unknown';
export function classifyPixel(value: number, meta: RasterMetadata): RasterClass {
  const darkness = (meta.negate ? value : 255 - value) / 255;
  if (darkness >= meta.occupiedThresh) return 'occupied';
  if (darkness <= meta.freeThresh) return 'free';
  return 'unknown';
}

export function valueForClass(kind: RasterClass, meta: RasterMetadata): number {
  const darkness = kind === 'occupied' ? 1 : kind === 'free' ? 0 : (meta.freeThresh + meta.occupiedThresh) / 2;
  return Math.round((meta.negate ? darkness : 1 - darkness) * 255);
}

export function encodeRasterPgm(doc: RasterDocument): Uint8Array {
  const header = new TextEncoder().encode(`P5\n${doc.width} ${doc.height}\n255\n`);
  const result = new Uint8Array(header.length + doc.pixels.length);
  result.set(header);
  result.set(doc.pixels, header.length);
  return result;
}

export function encodeRasterYaml(doc: RasterDocument, pgmName: string): string {
  const m = doc.metadata;
  return `image: ${JSON.stringify(pgmName)}\nmode: trinary\nresolution: ${m.resolution}\norigin: [${m.origin.join(', ')}]\nnegate: ${m.negate}\noccupied_thresh: ${m.occupiedThresh}\nfree_thresh: ${m.freeThresh}\n`;
}
