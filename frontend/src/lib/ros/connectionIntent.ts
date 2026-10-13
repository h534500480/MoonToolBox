// 功能说明：仅在当前标签页保存 ROS 接入意图，刷新/模块返回自动接入，不恢复控制任务。
const key = "ros-platform.ros-connection-intent.v1";

export function readRosConnectionIntent(): boolean {
  try {
    return sessionStorage.getItem(key) === "true";
  } catch {
    return false;
  }
}

export function saveRosConnectionIntent(enabled: boolean): void {
  try {
    sessionStorage.setItem(key, String(enabled));
  } catch (error) {
    console.warn("当前标签页无法保存 ROS 接入意图", error);
  }
}
