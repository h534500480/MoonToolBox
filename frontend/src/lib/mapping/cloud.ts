// 功能说明：解码 PointCloud2，执行可复现的 XYZ 点云滤波和选择，所有计算可在 Worker 中运行。
import type { FilterSpec } from "./model";

/** 支持行填充、大小端和 float32/float64；不接受截断消息，不把缺失字段当零。 */
export function decodeCloud(message: any): Float32Array {
  const { width, height, point_step: step, row_step: row } = message;
  if (
    ![width, height, step, row].every(Number.isSafeInteger) ||
    width < 1 ||
    height < 1 ||
    step < 12 ||
    row < width * step ||
    width * height > 2000000
  )
    throw Error("PointCloud2 尺寸无效或单帧超过 200 万点");
  const fields = ["x", "y", "z"].map((name) =>
    message.fields?.find((f: any) => f.name === name),
  );
  if (
    fields.some(
      (f) =>
        !f ||
        ![7, 8].includes(f.datatype) ||
        !Number.isInteger(f.offset) ||
        f.offset < 0 ||
        f.offset + (f.datatype === 8 ? 8 : 4) > step,
    )
  )
    throw Error("点云需要有效的 float32/float64 XYZ 字段");
  const raw = message.data;
  const bytes =
    typeof raw === "string"
      ? Uint8Array.from(atob(raw), (c) => c.charCodeAt(0))
      : raw instanceof ArrayBuffer
        ? new Uint8Array(raw)
        : ArrayBuffer.isView(raw)
          ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
          : Uint8Array.from(raw || []);
  if (bytes.length < row * (height - 1) + width * step)
    throw Error("PointCloud2 数据截断");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(width * height * 3);
  let n = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const p = fields.map((f) =>
        f.datatype === 8
          ? view.getFloat64(
              y * row + x * step + f.offset,
              !message.is_bigendian,
            )
          : view.getFloat32(
              y * row + x * step + f.offset,
              !message.is_bigendian,
            ),
      );
      if (p.every((v) => Number.isFinite(v) && Math.abs(v) < 1e7)) {
        out.set(p, n);
        n += 3;
      }
    }
  return out.slice(0, n);
}
export function insidePolygon(x: number, y: number, polygon: number[][]) {
  let yes = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i],
      b = polygon[j];
    if (
      a[1] > y !== b[1] > y &&
      x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]
    )
      yes = !yes;
  }
  return yes;
}
interface Node {
  id: number;
  axis: number;
  left?: Node;
  right?: Node;
}
/** 平衡 KD 树只在滤波时建立；邻居查询排除自身，避免密集云退化成全点对比较。 */
function tree(
  points: Float32Array,
  ids: number[],
  depth = 0,
): Node | undefined {
  if (!ids.length) return undefined;
  const axis = depth % 3;
  ids.sort((a, b) => points[a * 3 + axis] - points[b * 3 + axis]);
  const mid = ids.length >> 1;
  return {
    id: ids[mid],
    axis,
    left: tree(points, ids.slice(0, mid), depth + 1),
    right: tree(points, ids.slice(mid + 1), depth + 1),
  };
}
function neighbors(
  points: Float32Array,
  root: Node | undefined,
  id: number,
  k: number,
  radius2 = Infinity,
) {
  const best: number[] = [];
  function visit(node?: Node) {
    if (!node) return;
    const diff = points[id * 3 + node.axis] - points[node.id * 3 + node.axis];
    const distance = [0, 1, 2].reduce(
      (s, a) => s + (points[id * 3 + a] - points[node.id * 3 + a]) ** 2,
      0,
    );
    if (node.id !== id && distance <= radius2) {
      if (best.length < k || distance < best[best.length - 1]) {
        best.push(distance);
        best.sort((a, b) => a - b);
        if (best.length > k) best.pop();
      }
    }
    visit(diff <= 0 ? node.left : node.right);
    if (
      diff * diff <=
      Math.min(radius2, best.length === k ? best[best.length - 1] : Infinity)
    )
      visit(diff <= 0 ? node.right : node.left);
  }
  visit(root);
  return best;
}
/** 处理范围只取当前可见点；隐藏点不参与邻域统计，也不进入处理结果。 */
export function clipCloud(points: Float32Array, bounds: import("./model").MappingClipBounds, inside = true): Float32Array {
  if (bounds.min.length !== 3 || bounds.max.length !== 3 ||
      bounds.min.some((value, axis) => !Number.isFinite(value) || !Number.isFinite(bounds.max[axis]) || value > bounds.max[axis]))
    throw Error("可见点云裁剪范围无效");
  const visible: number[] = [];
  for (let i = 0; i < points.length; i += 3) {
    if (bounds.min.every((min, axis) => points[i + axis] >= min && points[i + axis] <= bounds.max[axis]) === inside)
      visible.push(points[i], points[i + 1], points[i + 2]);
  }
  return Float32Array.from(visible);
}
export function filterCloud(
  points: Float32Array,
  spec: FilterSpec,
): Float32Array {
  const finite = (v: number, min: number, max: number) =>
    Number.isFinite(v) && v >= min && v <= max;
  const keep: number[] = [];
  if (spec.kind === "surfaceRepair") throw Error("地表修补需要后端完整点云，不能处理显示抽样");
  if (spec.kind === "voxel") {
    if (!finite(spec.leaf, 0.001, 100)) throw Error("体素尺寸无效");
    const cells = new Map<string, number[]>();
    for (let i = 0; i < points.length; i += 3) {
      const p = Array.from(points.subarray(i, i + 3)),
        key = p.map((v) => Math.floor(v / spec.leaf)).join(",");
      const cell = cells.get(key) || [0, 0, 0, 0];
      for (let a = 0; a < 3; a++) cell[a] += p[a];
      cell[3]++;
      cells.set(key, cell);
    }
    for (const c of cells.values())
      keep.push(c[0] / c[3], c[1] / c[3], c[2] / c[3]);
    return Float32Array.from(keep);
  }
  if (spec.kind === "radius" || spec.kind === "sor") {
    if (!Number.isInteger(spec.neighbors) || !finite(spec.neighbors, 1, 100))
      throw Error("邻居数须为 1～100 的整数");
    if (spec.kind === "radius" && !finite(spec.radius, 0.001, 100))
      throw Error("半径无效");
    if (spec.kind === "sor" && !finite(spec.sigma, 0.01, 10))
      throw Error("标准差倍数无效");
    if (points.length / 3 <= spec.neighbors) throw Error("点数必须大于邻居数");
    const root = tree(
      points,
      Array.from({ length: points.length / 3 }, (_, i) => i),
    );
    const values = Array.from({ length: points.length / 3 }, (_, i) => {
      const ns = neighbors(
        points,
        root,
        i,
        spec.neighbors,
        spec.kind === "radius" ? spec.radius ** 2 : Infinity,
      );
      return spec.kind === "radius"
        ? ns.length
        : ns.reduce((s, d) => s + Math.sqrt(d), 0) / ns.length;
    });
    const mean = values.reduce((s, n) => s + n, 0) / values.length;
    const threshold =
      spec.kind === "sor"
        ? mean +
          spec.sigma *
            Math.sqrt(
              values.reduce((s, n) => s + (n - mean) ** 2, 0) / values.length,
            )
        : 0;
    values.forEach((v, i) => {
      if (spec.kind === "radius" ? v >= spec.neighbors : v <= threshold)
        keep.push(...points.subarray(i * 3, i * 3 + 3));
    });
    return Float32Array.from(keep);
  }
  if (
    spec.kind === "box" &&
    !spec.min.every(
      (n, a) =>
        Number.isFinite(n) && Number.isFinite(spec.max[a]) && n <= spec.max[a],
    )
  )
    throw Error("裁剪范围无效");
  if (
    spec.kind === "polygon" &&
    (spec.polygon.length < 3 ||
      spec.polygon.some((p) => p.length !== 2 || !p.every(Number.isFinite)))
  )
    throw Error("请至少选择三个多边形顶点");
  if (spec.kind === "screenPolygon") {
    if (spec.matrix.length !== 16 || !spec.matrix.every(Number.isFinite) ||
      spec.polygon.length < 3 || spec.polygon.some((p) => p.length !== 2 ||
        !p.every((v) => Number.isFinite(v) && v >= -1 && v <= 1)) ||
      Math.abs(spec.polygon.reduce((sum, p, i) => {
        const next = spec.polygon[(i + 1) % spec.polygon.length];
        return sum + p[0] * next[1] - next[0] * p[1];
      }, 0)) < 1e-6)
      throw Error("视角裁剪参数无效");
    const m = spec.matrix;
    for (let i = 0; i < points.length; i += 3) {
      const x = points[i], y = points[i + 1], z = points[i + 2];
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      const px = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w;
      const py = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
      const pz = (m[2] * x + m[6] * y + m[10] * z + m[14]) / w;
      const inside = w > 0 && pz >= -1 && pz <= 1 && insidePolygon(px, py, spec.polygon);
      if (inside === spec.inside) keep.push(x, y, z);
    }
    return Float32Array.from(keep);
  }
  for (let i = 0; i < points.length; i += 3) {
    const inside =
      spec.kind === "box"
        ? spec.min.every(
            (v, a) => points[i + a] >= v && points[i + a] <= spec.max[a],
          )
        : insidePolygon(
            points[i + spec.axes[0]],
            points[i + spec.axes[1]],
            spec.polygon,
          );
    if (inside === spec.inside) keep.push(...points.subarray(i, i + 3));
  }
  return Float32Array.from(keep);
}
