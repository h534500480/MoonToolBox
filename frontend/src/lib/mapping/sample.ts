// 功能说明：按相机邻域与点数预算抽取渲染样本，不修改可编辑的原始点数组。
export interface SampleConfig {
  budget: number;
  camera: [number, number, number];
  radius: number;
  nearShare: number;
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
