// 功能说明：将 ROS OccupancyGrid 完整快照转换为主视图有限预算的三态栅格预览。
import type { GridImage, MappingGridStatus } from "./model";

export const MAX_GRID_PREVIEW_CELLS = 1_000_000;
const MAX_INPUT_CELLS = 30_000_000;

function occupancyBytes(data: unknown): Uint8Array {
  if (typeof data === "string") {
    const binary = atob(data);
    return Uint8Array.from(binary, char => char.charCodeAt(0));
  }
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (Array.isArray(data)) return Uint8Array.from(data);
  throw Error("栅格 data 不是数组或 base64 字节串");
}

/** 输入必须是与预期坐标系一致的完整快照；降采样仅供显示，不可导出为原分辨率地图。 */
export function decodeOccupancyPreview(message: any, expectedFrame: string, z = 0): GridImage | null {
  if (message?.header?.frame_id?.replace(/^\//, "") !== expectedFrame.replace(/^\//, ""))
    throw Error(`栅格坐标系不匹配：期望 ${expectedFrame}，收到 ${message?.header?.frame_id || "空"}`);
  const info = message.info;
  const width = Number(info?.width), height = Number(info?.height);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 0 || height < 0 ||
      width * height > MAX_INPUT_CELLS)
    throw Error("栅格尺寸无效或超出浏览器接入上限");
  if (width === 0 || height === 0) {
    if (width !== 0 || height !== 0) throw Error("栅格清屏消息尺寸不一致");
    return null;
  }
  const resolution = Number(info?.resolution);
  const originX = Number(info?.origin?.position?.x), originY = Number(info?.origin?.position?.y);
  const q = info?.origin?.orientation;
  if (![resolution, originX, originY].every(Number.isFinite) || resolution <= 0 ||
      !q || ![q.x, q.y, q.z].every(v => Math.abs(Number(v)) < 1e-6) ||
      Math.abs(Number(q.w) - 1) > 1e-6)
    throw Error("栅格分辨率、原点或方向无效；当前预览只支持未旋转 XY 栅格");
  const bytes = occupancyBytes(message.data);
  if (bytes.length !== width * height) throw Error(`栅格数据长度不匹配：${bytes.length} / ${width * height}`);
  const stride = Math.max(1, Math.ceil(Math.sqrt(bytes.length / MAX_GRID_PREVIEW_CELLS)),
    Math.ceil(width / 2048), Math.ceil(height / 2048));
  const displayWidth = Math.ceil(width / stride), displayHeight = Math.ceil(height / stride);
  const cells = new Uint8Array(displayWidth * displayHeight).fill(205);
  for (let y = 0; y < height; y++) {
    const targetRow = Math.floor(y / stride) * displayWidth;
    const sourceRow = y * width;
    for (let x = 0; x < width; x++) {
      const value = bytes[sourceRow + x];
      const index = targetRow + Math.floor(x / stride);
      if (value !== 255 && value >= 65 && value <= 100) cells[index] = 0;
      else if (value <= 19 && cells[index] !== 0) cells[index] = 254;
    }
  }
  return { width: displayWidth, height: displayHeight, resolution: resolution * stride,
    originX, originY, z, cells, sampled: stride > 1 };
}

/** 状态 JSON 来自建图端而非地图消息，校验后才用于会话切换和诊断展示。 */
export function decodeMappingGridStatus(message: any): MappingGridStatus {
  const value = JSON.parse(message?.data ?? "null");
  if (!value || typeof value !== "object" || typeof value.session_id !== "string" ||
      !value.session_id || typeof value.state !== "string" || typeof value.frame_id !== "string" ||
      ![value.map_version, value.accepted_scans, value.reset_count, value.scans_since_reset,
        value.unmatched_messages, value.width, value.height, value.min_z].every(Number.isFinite))
    throw Error("建图栅格状态 JSON 缺少必要字段");
  return value as MappingGridStatus;
}
