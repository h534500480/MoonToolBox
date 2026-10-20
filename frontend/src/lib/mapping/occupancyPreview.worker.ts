// 功能说明：在后台线程解码并抽样建图端栅格，避免主视图同步处理超大 OccupancyGrid。
import { decodeOccupancyPreview } from "./occupancyPreview";

self.onmessage = ({ data }: MessageEvent) => {
  try {
    const grid = decodeOccupancyPreview(data.message, data.frame, data.z);
    self.postMessage({ type: "grid", epoch: data.epoch, grid });
  } catch (error) {
    self.postMessage({ type: "error", epoch: data.epoch, message: (error as Error).message });
  }
};
