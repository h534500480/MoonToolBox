// 功能说明：编码导航地图配套文件与 XYZ 点云，保持 ROS 坐标及二进制字节序一致。
import type { GridSnapshot } from "./model";

/** 导出明确的小端 float32 XYZ，避免依赖宿主机字节序；不伪造强度或颜色字段。 */
export function encodePcd(points: Float32Array): Uint8Array {
  const count = points.length / 3;
  const header = new TextEncoder().encode(
    `# .PCD v0.7\nVERSION 0.7\nFIELDS x y z\nSIZE 4 4 4\nTYPE F F F\nCOUNT 1 1 1\nWIDTH ${count}\nHEIGHT 1\nVIEWPOINT 0 0 0 1 0 0 0\nPOINTS ${count}\nDATA binary\n`,
  );
  const bytes = new Uint8Array(header.length + points.length * 4);
  bytes.set(header);
  const view = new DataView(bytes.buffer);
  points.forEach((value, i) =>
    view.setFloat32(header.length + i * 4, value, true),
  );
  return bytes;
}

/** PGM 与 YAML 以同名文件成对使用；引用名加引号避免 YAML 隐式类型。 */
export function encodeMapYaml(name: string, grid: GridSnapshot): string {
  return `image: ${JSON.stringify(name + ".pgm")}\nmode: trinary\nresolution: ${grid.resolution}\norigin: [${grid.originX}, ${grid.originY}, 0.0]\nnegate: 0\noccupied_thresh: 0.65\nfree_thresh: 0.196\n`;
}
