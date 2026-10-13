// 功能说明：由同步的世界坐标扫描和传感器原点累计三态栅格；未知区域不推断为自由区域。
import type { GridConfig, GridSnapshot, Vec3 } from "./model";
export class RayGrid {
  readonly evidence: Int16Array;
  clipped = 0;
  constructor(readonly config: GridConfig) {
    this.evidence = new Int16Array(config.size ** 2);
  }
  /** 高度带内最近回波遮挡远处射线；超量程或越界回波只清空可观测段，不标记假障碍。 */
  integrate(points: Float32Array, origin: Vec3) {
    const g = this.config,
      n = g.size,
      res = g.resolution;
    const sx = Math.floor((origin[0] - g.originX) / res),
      sy = Math.floor((origin[1] - g.originY) / res);
    if (sx < 0 || sy < 0 || sx >= n || sy >= n) {
      this.clipped++;
      return;
    }
    const hits = new Map<number, [number, number, number]>();
    for (let i = 0; i < points.length; i += 3) {
      const [x, y, z] = points.subarray(i, i + 3);
      if (z < g.minZ || z > g.maxZ) continue;
      const dx = x - origin[0],
        dy = y - origin[1],
        d = Math.hypot(dx, dy);
      if (d < res) continue;
      const angle = Math.floor(
        (Math.atan2(dy, dx) + Math.PI) / ((0.25 * Math.PI) / 180),
      );
      if (!hits.has(angle) || hits.get(angle)![2] > d)
        hits.set(angle, [x, y, d]);
    }
    const free = new Set<number>(),
      occupied = new Set<number>();
    for (const [x, y, d] of hits.values()) {
      const ratio = Math.min(1, g.maxRange / d);
      const ex = Math.floor(
          (origin[0] + (x - origin[0]) * ratio - g.originX) / res,
        ),
        ey = Math.floor(
          (origin[1] + (y - origin[1]) * ratio - g.originY) / res,
        );
      const valid = ex >= 0 && ey >= 0 && ex < n && ey < n;
      if (!valid) this.clipped++;
      let cx = sx,
        cy = sy;
      const dx = Math.abs(ex - sx),
        dy = Math.abs(ey - sy),
        ix = sx < ex ? 1 : -1,
        iy = sy < ey ? 1 : -1;
      let err = dx - dy;
      while (cx >= 0 && cy >= 0 && cx < n && cy < n) {
        if (cx === ex && cy === ey) {
          if (d <= g.maxRange && valid) occupied.add(cy * n + cx);
          else free.add(cy * n + cx);
          break;
        }
        free.add(cy * n + cx);
        const twice = 2 * err;
        if (twice > -dy) {
          err -= dy;
          cx += ix;
        }
        if (twice < dx) {
          err += dx;
          cy += iy;
        }
      }
    }
    for (const cell of free)
      if (!occupied.has(cell))
        this.evidence[cell] = Math.max(-20, this.evidence[cell] - 1);
    for (const cell of occupied)
      this.evidence[cell] = Math.min(20, this.evidence[cell] + 4);
  }
  snapshot(): GridSnapshot {
    // 第一条空闲射线仍保留未知；至少两次支持才显示为空闲，障碍优先。
    return {
      ...this.config,
      cells: Uint8Array.from(this.evidence, (v) =>
        v >= 3 ? 0 : v <= -2 ? 254 : 205,
      ),
    };
  }
}
/** PGM 行从地图顶端向下；YAML 原点仍是左下角，避免导航地图上下颠倒。 */
export function encodePgm(g: GridSnapshot): Uint8Array {
  const header = new TextEncoder().encode(`P5\n${g.size} ${g.size}\n255\n`),
    out = new Uint8Array(header.length + g.cells.length);
  out.set(header);
  for (let y = 0; y < g.size; y++)
    out.set(
      g.cells.subarray((g.size - 1 - y) * g.size, (g.size - y) * g.size),
      header.length + y * g.size,
    );
  return out;
}
