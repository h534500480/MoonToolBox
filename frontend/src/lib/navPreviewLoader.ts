// 功能说明：轮询导航地图预览任务，协调进度展示与用户取消。
import { cancelNavPreviewJob, getNavPreviewJob, startNavPreviewJob,
  type NavPreviewJobStatus } from "../api/client";

function canceledError() { return new DOMException("地图加载已取消", "AbortError"); }

/** 任务取消由后端确认后结束轮询，避免前端停止显示但后台仍在耗资源。 */
export async function runNavPreviewJob(kind: "pct" | "pcd", payload: Record<string, unknown>,
  signal: AbortSignal, onStatus: (status: NavPreviewJobStatus) => void): Promise<string> {
  if (signal.aborted) throw canceledError();
  const initial = await startNavPreviewJob(kind, payload);
  let cancelInFlight = false;
  const requestCancel = () => {
    if (cancelInFlight) return;
    cancelInFlight = true;
    void cancelNavPreviewJob(initial.id)
      .catch(error => console.warn("地图加载取消请求失败，将重试", error))
      .finally(() => { cancelInFlight = false; });
  };
  signal.addEventListener("abort", requestCancel);
  try {
    if (signal.aborted) requestCancel();
    onStatus(initial);
    for (;;) {
      await new Promise(resolve => setTimeout(resolve, 350));
      const current = await getNavPreviewJob(initial.id);
      onStatus(current);
      if (signal.aborted && current.state === "running") requestCancel();
      if (current.state === "canceled") throw canceledError();
      if (current.state === "failed") throw new Error(current.error || "地图预览加载失败");
      if (current.state === "done") {
        if (signal.aborted) throw canceledError();
        return initial.id;
      }
    }
  } finally {
    signal.removeEventListener("abort", requestCancel);
  }
}
