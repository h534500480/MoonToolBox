// 功能说明：统一定位与导航的实时接入配置，保留建图和 SSH 使用的原 rosbridge 地址。
export function navigationRosSource(values: Record<string, string>) {
  const provider = values.ros_provider?.trim().toLowerCase() || "rosbridge";
  const url = (provider === "gateway" ? values.ros_gateway_url : values.ros_bridge_url)?.trim() || "";
  const timeout = Number(values.timeout_ms);
  const timeoutMs = Number.isFinite(timeout) ? Math.max(8000, Math.round(timeout)) : 8000;
  return { provider, url, timeoutMs, sharedKey: `ros-nav-test:${provider}:${url}:${timeoutMs}` };
}
