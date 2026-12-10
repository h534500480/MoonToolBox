// 功能说明：大 PCD 由本机后端保管，离线编辑返回完整点云，实时预览仍可按预算抽样。
import type { FilterSpec } from "./model";

export type OfflineDisplayQuery = { full: true } | { displayVoxel: number } | {
  budget: number;
  camera: [number, number, number];
  radius: number;
  nearShare: number;
  matrix?: number[];
};
export interface OfflineSample {
  sessionId: string;
  points: Float32Array;
  totalPoints: number;
  repairPoints?: Float32Array;
  repair?: { added: number; support: number; inlier_ratio: number; rmse: number };
  bounds: [number, number, number, number, number, number];
  preview: boolean;
  undo: number;
  redo: number;
  visibleCount?: number;
  overBudget?: boolean;
}

const endpoint = "/api/mapping/offline";

/** 服务只返回视图数据；原始文件与编辑历史由同一会话保留在后端。 */
async function readSample(response: Response): Promise<OfflineSample> {
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Error(body.detail || `离线点云服务返回 ${response.status}`);
  }
  const sessionId = response.headers.get("X-Mapping-Session");
  const raw = response.headers.get("X-Mapping-Meta");
  if (!sessionId || !raw) throw Error("离线点云服务缺少会话元数据");
  const meta = JSON.parse(raw);
  let buffer: ArrayBuffer;
  try { buffer = await response.arrayBuffer(); }
  catch (error) { throw Error(`完整点云接收失败，请检查浏览器内存或连接：${(error as Error).message}`); }
  if (buffer.byteLength % 12) throw Error("预览点云长度无效");
  return {
    sessionId, points: new Float32Array(buffer, 0, buffer.byteLength / 4 - (meta.added_preview_count || 0) * 3),
    repairPoints: new Float32Array(buffer, buffer.byteLength - (meta.added_preview_count || 0) * 12),
    repair: meta.repair, totalPoints: meta.point_count,
    bounds: meta.bounds, preview: !!meta.preview, undo: meta.undo || 0, redo: meta.redo || 0,
    visibleCount: meta.visible_count, overBudget: !!meta.over_budget,
  };
}

export async function importOfflinePcd(file: File, signal: AbortSignal, display: OfflineDisplayQuery) {
  const response = await fetch(`${endpoint}/import`, {
    method: "POST", headers: { "Content-Type": "application/octet-stream", "X-Mapping-View": JSON.stringify(display) }, body: file, signal,
  });
  try { return await readSample(response); }
  catch (error) {
    const sessionId = response.headers.get("X-Mapping-Session");
    if (sessionId) await removeOfflinePcd(sessionId).catch(cleanupError =>
      console.error(`完整点云接收失败后清理会话 ${sessionId} 失败`, cleanupError));
    throw error;
  }
}
export async function startLiveArchive(url: string, topic: string, frame: string, cloudMode: "scan" | "map"): Promise<string> {
  const response = await fetch(`${endpoint}/live`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url, topic, frame, cloudMode }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Error(body.detail || `实时归档连接失败：${response.status}`);
  }
  return (await response.json()).sessionId;
}
export async function liveArchiveStatus(id: string): Promise<{ points: number; frames: number; running: boolean; error: string }> {
  const response = await fetch(`${endpoint}/${id}/live`);
  if (!response.ok) throw Error(`实时归档状态查询失败：${response.status}`);
  return response.json();
}
export async function stopLiveArchive(id: string, display: OfflineDisplayQuery) {
  const response = await fetch(`${endpoint}/${id}/live/stop`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(display),
  });
  const status = JSON.parse(response.headers.get("X-Mapping-Live") || "{}");
  return { sample: await readSample(response), status: status as { points?: number; frames?: number; error?: string } };
}
export async function sampleOfflinePcd(id: string, display: OfflineDisplayQuery) {
  return readSample(await fetch(`${endpoint}/${id}/sample`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(display),
  }));
}
export async function previewOfflinePcd(id: string, spec: FilterSpec, display: OfflineDisplayQuery) {
  return readSample(await fetch(`${endpoint}/${id}/preview`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ spec, display }),
  }));
}
export async function editOfflinePcd(id: string, action: "apply" | "discard" | "undo" | "redo", display: OfflineDisplayQuery) {
  return readSample(await fetch(`${endpoint}/${id}/edit`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, display }),
  }));
}
export async function removeOfflinePcd(id: string) {
  const response = await fetch(`${endpoint}/${id}`, { method: "DELETE" });
  if (!response.ok) throw Error(`离线点云会话清理失败：${response.status}`);
}
export function offlinePcdDownloadUrl(id: string, name: string) {
  return `${endpoint}/${id}/download?name=${encodeURIComponent(name)}`;
}
