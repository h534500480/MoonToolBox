// 功能说明：在后台线程累计地图、匹配扫描位姿、生成射线栅格，并维护可撤销的点云编辑历史。
import { clipCloud, decodeCloud, filterCloud } from "./cloud";
import { RayGrid } from "./grid";
import { displayVoxelPoints, sampleCloud, type SampleConfig } from "./sample";
import {
  defaultMappingConfig,
  validateMappingConfig,
  type MappingConfig,
  type Vec3,
} from "./model";
let config: MappingConfig = structuredClone(defaultMappingConfig);
let voxels = new Map<string, Vec3>();
let grid = new RayGrid(config.grid);
let frames = 0,
  unsynced = 0,
  limited = false;
let frozen: Float32Array | null = null,
  preview: Float32Array | null = null;
let importedCloud = false;
let importedDisplayVoxel: number | null = null;
let undo: Float32Array[] = [],
  redo: Float32Array[] = [];
let poses: { time: number; origin: Vec3 }[] = [];
let pending: { time: number; points: Float32Array }[] = [];
let lastTime = -Infinity;
let display: SampleConfig = { budget: 60000, camera: [0, 0, 0], radius: 0, nearShare: .75 };
const stamp = (m: any) =>
  Number(m?.header?.stamp?.sec ?? m?.header?.stamp?.secs ?? NaN) +
  Number(m?.header?.stamp?.nanosec ?? m?.header?.stamp?.nsecs ?? 0) * 1e-9;
function current() {
  if (frozen) return frozen;
  const points = new Float32Array(voxels.size * 3);
  let offset = 0;
  for (const point of voxels.values()) { points.set(point, offset); offset += 3; }
  return points;
}
function snapshot() {
  const points = preview ?? current();
  self.postMessage({
    type: "snapshot",
    snapshot: {
      points,
      renderPoints: importedCloud ? (importedDisplayVoxel === null ? points : displayVoxelPoints(points, importedDisplayVoxel)) : sampleCloud(points, display),
      grid: config.grid.enabled ? grid.snapshot() : null,
      frames,
      unsynced,
      clipped: grid.clipped,
      limited,
      preview: preview !== null,
      undo: undo.length,
      redo: redo.length,
    },
  });
}
function sync(force = false) {
  const wait: typeof pending = [];
  for (const frame of pending) {
    const pose = poses.reduce<(typeof poses)[number] | undefined>(
      (best, p) =>
        !best ||
        Math.abs(p.time - frame.time) < Math.abs(best.time - frame.time)
          ? p
          : best,
      undefined,
    );
    if (pose && Math.abs(pose.time - frame.time) <= config.syncTolerance)
      grid.integrate(frame.points, pose.origin);
    else if (
      force ||
      (poses.length &&
        poses[poses.length - 1].time > frame.time + config.syncTolerance)
    )
      unsynced++;
    else wait.push(frame);
  }
  pending = wait;
  while (pending.length > 8) {
    pending.shift();
    unsynced++;
  }
}
/** 消息入口使用显式任务类型，任何失败回传上下文，不产生虚假完成状态。 */
self.onmessage = (event: MessageEvent) => {
  const m = event.data;
  try {
    if (m.type === "reset") {
      validateMappingConfig(m.config);
      config = m.config;
      voxels = new Map();
      grid = new RayGrid(config.grid);
      frames = unsynced = 0;
      limited = false;
      importedCloud = false;
      importedDisplayVoxel = null;
      frozen = preview = null;
      undo = [];
      redo = [];
      poses = [];
      pending = [];
      lastTime = -Infinity;
    } else if (m.type === "display") {
      const value = m.display as SampleConfig;
      if (!Number.isInteger(value.budget) || value.budget < 1000 || value.budget > 300000 ||
          !Array.isArray(value.camera) || value.camera.length !== 3 || !value.camera.every(Number.isFinite) ||
          !Number.isFinite(value.radius) || value.radius < 0 || value.radius > 100000 ||
          !Number.isFinite(value.nearShare) || value.nearShare < 0 || value.nearShare > 1)
        throw Error("显示预算或视角参数无效");
      display = value;
    } else if (m.type === "offlineDisplay") {
      if (!importedCloud) throw Error("尚未导入浏览器点云");
      if (m.voxel !== null && (!Number.isFinite(m.voxel) || m.voxel < .001 || m.voxel > 100))
        throw Error("显示体素尺寸须为 0.001～100 m");
      importedDisplayVoxel = m.voxel;
    } else if (m.type === "odom") {
      if (
        m.message.header?.frame_id?.replace(/^\//, "") !==
        config.frame.replace(/^\//, "")
      )
        throw Error("里程计坐标系与建图坐标系不一致");
      const p = m.message.pose?.pose,
        t = stamp(m.message),
        q = p?.orientation,
        pos = p?.position;
      if (
        !p ||
        ![t, pos.x, pos.y, pos.z, q.x, q.y, q.z, q.w].every(Number.isFinite)
      )
        throw Error("里程计位姿或时间戳无效");
      const norm = Math.hypot(q.x, q.y, q.z, q.w);
      if (norm < 0.99 || norm > 1.01) throw Error("里程计四元数未归一化");
      const [x, y, z] = config.sensorOffset,
        u = q.x / norm,
        v = q.y / norm,
        w = q.z / norm,
        s = q.w / norm;
      const tx = 2 * (v * z - w * y),
        ty = 2 * (w * x - u * z),
        tz = 2 * (u * y - v * x);
      const origin: Vec3 = [
        pos.x + x + s * tx + v * tz - w * ty,
        pos.y + y + s * ty + w * tx - u * tz,
        pos.z + z + s * tz + u * ty - v * tx,
      ];
      poses.push({ time: t, origin });
      if (poses.length > 300) poses.shift();
      sync();
    } else if (m.type === "cloud") {
      if (frozen) throw Error("编辑快照已冻结，请创建新任务后接收新数据");
      if (
        m.message.header?.frame_id?.replace(/^\//, "") !==
        config.frame.replace(/^\//, "")
      )
        throw Error("点云必须已经转换到所配置的固定坐标系");
      const t = stamp(m.message);
      if (!Number.isFinite(t)) throw Error("点云缺少有效时间戳");
      if (t < lastTime) throw Error("点云时间倒退，请新建任务后再回放");
      if (t === lastTime) return;
      lastTime = t;
      const points = decodeCloud(m.message);
      frames++;
      if (config.cloudMode === "map") voxels.clear();
      for (let i = 0; i < points.length; i += 3) {
        const p = Array.from(points.subarray(i, i + 3)) as Vec3,
          key = p.map((v) => Math.floor(v / config.leaf)).join(",");
        if (voxels.has(key)) continue;
        if (voxels.size >= config.maxPoints) {
          limited = true;
          continue;
        }
        voxels.set(key, p);
      }
      if (config.grid.enabled && config.cloudMode === "scan") {
        pending.push({ time: t, points });
        sync();
      }
    } else if (m.type === "freeze") {
      sync(true);
      frozen = current();
    } else if (m.type === "import") {
      if (
        m.points.length % 3 ||
        !m.points.every(Number.isFinite)
      )
        throw Error("导入 XYZ 点云无效");
      frozen = m.points;
      importedCloud = true;
      if (m.displayVoxel != null && (!Number.isFinite(m.displayVoxel) || m.displayVoxel < .001 || m.displayVoxel > 100))
        throw Error("显示体素尺寸须为 0.001～100 m");
      importedDisplayVoxel = m.displayVoxel ?? null;
      preview = null;
      undo = [];
      redo = [];
      voxels.clear();
      grid = new RayGrid(config.grid);
      frames = unsynced = 0;
      limited = false;
    } else if (m.type === "preview") {
      if (!frozen) throw Error("先结束接收，冻结点云后再编辑");
      preview = null;
      if (m.spec.selection) {
        const visible = filterCloud(clipCloud(frozen, m.spec.selection), m.spec);
        const hidden = clipCloud(frozen, m.spec.selection, false);
        preview = new Float32Array(hidden.length + visible.length);
        preview.set(hidden);
        preview.set(visible, hidden.length);
      } else preview = filterCloud(frozen, m.spec);
    } else if (m.type === "apply") {
      if (!preview || !frozen) throw Error("请先预览");
      undo.push(frozen);
      if (undo.length > 8) undo.shift();
      frozen = preview;
      preview = null;
      redo = [];
    } else if (m.type === "discard") preview = null;
    else if (m.type === "undo") {
      if (undo.length && frozen) {
        redo.push(frozen);
        frozen = undo.pop()!;
        preview = null;
      }
    } else if (m.type === "redo") {
      if (redo.length && frozen) {
        undo.push(frozen);
        frozen = redo.pop()!;
        preview = null;
      }
    } else if (m.type !== "snapshot") throw Error(`未知建图操作 ${m.type}`);
    if (!["cloud", "odom"].includes(m.type)) snapshot();
  } catch (error) {
    if (m.type === "preview") snapshot();
    self.postMessage({
      type: "error",
      message: `${m.type}: ${(error as Error).message}`,
    });
  } finally {
    if (m.type === "cloud") self.postMessage({ type: "cloudReady" });
  }
};
