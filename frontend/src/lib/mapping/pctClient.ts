// 功能说明：传输建图 PCT 全量编辑会话，按类别解码仅用于显示的点云样本。
import type { FilterSpec } from "./model";
import type { OfflineDisplayQuery } from "./offlineClient";

export type PctCategory = "ground" | "blocked" | "traversable" | "ceiling";
export const PCT_CATEGORIES: PctCategory[] = ["ground", "blocked", "traversable", "ceiling"];
export interface PctEditSample {
  sessionId: string;
  layers: Record<PctCategory, Float32Array>;
  costs: Record<PctCategory, Float32Array>;
  layerIds: Record<PctCategory, Uint32Array>;
  counts: Record<PctCategory, number>;
  totals: Record<PctCategory, number>;
  layerCount: number;
  costThreshold: number;
  preview: boolean;
  previewConflicts: number;
  undo: number;
  redo: number;
}
const endpoint = "/api/mapping/pct";

/** 二进制点按类别依次排列，每点 XYZ+代价+层号；前端仅复制显示数据，编辑仍引用后端全量栅格。 */
async function readPct(response: Response): Promise<PctEditSample> {
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Error(body.detail || `PCT 编辑服务返回 ${response.status}`);
  }
  const sessionId = response.headers.get("X-PCT-Edit-Session");
  const meta = JSON.parse(response.headers.get("X-PCT-Edit-Meta") || "null");
  if (!sessionId || !meta?.counts || !Array.isArray(meta.shape)) throw Error("PCT 编辑响应缺少元数据");
  const buffer = await response.arrayBuffer();
  const total = PCT_CATEGORIES.reduce((sum, category) => sum + Number(meta.counts[category] || 0), 0);
  if (buffer.byteLength !== total * 20) throw Error("PCT 编辑响应的类别点数与数据长度不符");
  const source = new Float32Array(buffer);
  const layers = {} as Record<PctCategory, Float32Array>;
  const costs = {} as Record<PctCategory, Float32Array>;
  const layerIds = {} as Record<PctCategory, Uint32Array>;
  let cursor = 0;
  for (const category of PCT_CATEGORIES) {
    const count = Number(meta.counts[category]);
    const positions = new Float32Array(count * 3);
    const categoryCosts = new Float32Array(count);
    const categoryLayerIds = new Uint32Array(count);
    for (let index = 0; index < count; index++) {
      const input = (cursor + index) * 5;
      positions.set(source.subarray(input, input + 3), index * 3);
      categoryCosts[index] = source[input + 3];
      categoryLayerIds[index] = source[input + 4];
    }
    layers[category] = positions;
    costs[category] = categoryCosts;
    layerIds[category] = categoryLayerIds;
    cursor += count;
  }
  return { sessionId, layers, costs, layerIds, counts: meta.counts, totals: meta.totals,
    layerCount: Number(meta.shape[0]), costThreshold: Number(meta.cost_threshold || 20),
    preview: !!meta.preview, previewConflicts: Number(meta.preview_conflicts || 0),
    undo: meta.undo || 0, redo: meta.redo || 0 };
}

function headers(token: string, extra: Record<string, string> = {}) {
  return { ...extra, ...(token ? { "X-PCT-Access-Token": token } : {}) };
}

export async function importMappingPct(file: File, display: OfflineDisplayQuery, token: string,
  threshold: number, bodyHeight: number, signal: AbortSignal) {
  const response = await fetch(`${endpoint}/import`, { method: "POST", body: file, signal,
    headers: headers(token, { "X-Mapping-View": JSON.stringify(display),
      "X-PCT-Cost-Threshold": String(threshold), "X-PCT-Body-Height": String(bodyHeight) }) });
  try { return await readPct(response); }
  catch (error) {
    const id = response.headers.get("X-PCT-Edit-Session");
    if (id) await removeMappingPct(id, token).catch(cleanup => console.error("PCT 接收失败后清理会话失败", cleanup));
    throw error;
  }
}

async function post(id: string, action: string, payload: object, token: string) {
  return readPct(await fetch(`${endpoint}/${id}/${action}`, { method: "POST",
    headers: headers(token, { "Content-Type": "application/json" }), body: JSON.stringify(payload) }));
}
export const sampleMappingPct = (id: string, display: OfflineDisplayQuery, token: string) => post(id, "sample", display, token);
export const previewMappingPct = (id: string, category: PctCategory, spec: FilterSpec,
  display: OfflineDisplayQuery, token: string) => post(id, "preview", { category, spec, display }, token);
export const editMappingPct = (id: string, action: "apply" | "discard" | "undo" | "redo",
  display: OfflineDisplayQuery, token: string) => post(id, "edit", { action, display }, token);
export async function removeMappingPct(id: string, token: string) {
  const response = await fetch(`${endpoint}/${id}`, { method: "DELETE", headers: headers(token) });
  if (!response.ok) throw Error(`PCT 会话清理失败：${response.status}`);
}
export function mappingPctDownloadUrl(id: string, name: string) {
  return `${endpoint}/${id}/download?name=${encodeURIComponent(name)}`;
}
