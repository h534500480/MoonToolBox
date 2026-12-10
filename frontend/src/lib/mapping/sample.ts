// 功能说明：按相机邻域与点数预算抽取渲染样本，不修改可编辑的原始点数组。
export interface SampleConfig {
  budget: number;
  camera: [number, number, number];
  radius: number;
  nearShare: number;
}

/** 每个体素保留首个真实输入点；结果只供显示，不可作为编辑源数据。 */
export function displayVoxelPoints(points: Float32Array, leaf: number): Float32Array {
  if (!Number.isFinite(leaf) || leaf < .001 || leaf > 100) throw Error("显示体素尺寸须为 0.001～100 m");
  const seen = new Set<string>();
  const indices: number[] = [];
  for (let i = 0; i < points.length; i += 3) {
    const key = `${Math.floor(points[i] / leaf)},${Math.floor(points[i + 1] / leaf)},${Math.floor(points[i + 2] / leaf)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    indices.push(i);
  }
  const result = new Float32Array(indices.length * 3);
  indices.forEach((index, at) => result.set(points.subarray(index, index + 3), at * 3));
  return result;
}

/** 两个有界蓄水池分别保留近区细节和远区轮廓，输入点顺序不决定最终密度。 */
export function sampleCloud(points: Float32Array, config: SampleConfig): Float32Array {
  const budget = Math.max(1000, Math.min(300000, Math.floor(config.budget)));
  if (points.length / 3 <= budget) return points;
  const near = new Float32Array(budget * 3);
  const far = new Float32Array(budget * 3);
  let nearCount = 0, farCount = 0, nearSeen = 0, farSeen = 0;
  let seed = 0x5170;
  const random = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  const radius2 = config.radius * config.radius;
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i], y = points[i + 1], z = points[i + 2];
    const dx = x - config.camera[0], dy = y - config.camera[1], dz = z - config.camera[2];
    const isNear = config.radius > 0 && dx * dx + dy * dy + dz * dz <= radius2;
    const target = isNear ? near : far;
    const seen = isNear ? ++nearSeen : ++farSeen;
    const count = isNear ? nearCount : farCount;
    const slot = count < budget ? count : Math.floor(random() * seen);
    if (slot < budget) target.set(points.subarray(i, i + 3), slot * 3);
    if (count < budget) {
      if (isNear) nearCount++;
      else farCount++;
    }
  }
  const wantedNear = Math.round(budget * config.nearShare);
  let takeNear = Math.min(nearCount, wantedNear);
  const takeFar = Math.min(farCount, budget - takeNear);
  takeNear = Math.min(nearCount, budget - takeFar);
  const result = new Float32Array((takeNear + takeFar) * 3);
  result.set(near.subarray(0, takeNear * 3));
  result.set(far.subarray(0, takeFar * 3), takeNear * 3);
  return result;
}
