// 功能说明：解析固定坐标系的建图 Odometry/Path，不依赖 child_frame_id 或逐点 header。
import type { MappingPose } from "./model";

function requireFrame(message: any, frame: string) {
  if (message?.header?.frame_id?.replace(/^\//, "") !== frame.replace(/^\//, ""))
    throw Error("建图消息坐标系与固定坐标系不一致");
}

export function decodeMappingPose(message: any, frame: string): MappingPose {
  requireFrame(message, frame);
  const pose = message.pose?.pose, position = pose?.position, orientation = pose?.orientation;
  const stamp = Number(message.header?.stamp?.sec ?? message.header?.stamp?.secs ?? NaN) +
    Number(message.header?.stamp?.nanosec ?? message.header?.stamp?.nsecs ?? 0) * 1e-9;
  if (!position || !orientation || ![stamp, position.x, position.y, position.z,
    orientation.x, orientation.y, orientation.z, orientation.w].every(Number.isFinite))
    throw Error("建图里程计位姿或时间戳无效");
  const norm = Math.hypot(orientation.x, orientation.y, orientation.z, orientation.w);
  if (norm < .99 || norm > 1.01) throw Error("建图里程计四元数未归一化");
  return { position: [position.x, position.y, position.z], orientation: [orientation.x / norm,
    orientation.y / norm, orientation.z / norm, orientation.w / norm], stamp };
}

/** Path 每次携带整条轨迹；空数组表示清空，内层 header 缺省不影响解析。 */
export function decodeMappingPath(message: any, frame: string): Float32Array<ArrayBuffer> {
  requireFrame(message, frame);
  if (!Array.isArray(message.poses) || message.poses.length > 200000)
    throw Error("建图轨迹格式无效或超过 20 万点");
  const values: number[] = [];
  for (const item of message.poses) {
    const point = item.pose?.position;
    if (!point || ![point.x, point.y, point.z].every(Number.isFinite)) throw Error("建图轨迹坐标无效");
    values.push(point.x, point.y, point.z);
  }
  return Float32Array.from(values);
}
