// 功能说明：让导航适配器随平台 ROS 连接建立和释放，模式切换不重建执行器。
import { onBeforeUnmount, ref, watch, type Ref } from "vue";
import { createSharedRosLiveAdapter, type RosLiveAdapter } from "../lib/ros/liveAdapter";
import {
  RosNavigationTransport,
  type NavigationConnectionState,
  type NavigationProtocol,
} from "../lib/rosNavigationTransport";
import { createNavigationOwnership } from "../lib/navigationOwnership";

export function useTaskNavigation(
  enabled: Ref<boolean>,
  values: Record<string, string>,
  protocol: Ref<NavigationProtocol>,
) {
  const bodyHeight = ref<number | null>(null);
  const bodyHeightSource = ref("");
  let currentAdapter: RosLiveAdapter | null = null;
  let connectionGeneration = 0;
  let loadingParameters = false;
  /** 机高取自当前 ROS 连接的 PCT 参数；失效或切换目标后清空，不能复用旧机器的值。 */
  async function loadPctParameters() {
    const adapter = currentAdapter;
    const generation = connectionGeneration;
    if (loadingParameters || protocol.value !== "pct" || !adapter?.getConnectionSnapshot().connected) return;
    loadingParameters = true;
    try {
      const result = await adapter.callService("/pct_planner_server/get_parameters",
        "rcl_interfaces/srv/GetParameters", { names: ["body_height", "layer_tolerance_m"] }, 5000);
      if (generation !== connectionGeneration || protocol.value !== "pct") return;
      const parameter = result?.values?.[0];
      const height = parameter?.type === 3 ? Number(parameter.double_value) : NaN;
      if (!Number.isFinite(height) || height <= 0) throw new Error("body_height 参数缺失或无效");
      bodyHeight.value = height;
      bodyHeightSource.value = "已读取 PCT 参数";
    } catch (error) {
      if (generation !== connectionGeneration) return;
      bodyHeight.value = null;
      bodyHeightSource.value = `无法读取 PCT 机高：${(error as Error).message}`;
    } finally {
      loadingParameters = false;
    }
  }
  const status = ref<NavigationConnectionState>({
    connected: false,
    connectionTarget: "",
    ready: false,
    contextFresh: false,
    localizationFresh: false,
    localization: null,
    stage: "状态未知",
    scanState: "—",
    requestId: "",
    recoverableGoal: false,
    retainedPaused: false,
    message: "请连接 ROS，任务未下发。",
  });
  const transport = new RosNavigationTransport(
    (value) => {
      status.value = value;
    },
    Date.now,
    undefined,
    createNavigationOwnership(),
  );
  watch(protocol, value => {
    transport.setProtocol(value);
    bodyHeight.value = null;
    bodyHeightSource.value = "";
    void loadPctParameters();
  }, { immediate: true });
  const stop = watch(
    () => [
      enabled.value,
      values.ros_bridge_url,
      values.ros_provider,
      values.timeout_ms,
    ],
    (_, __, cleanup) => {
      connectionGeneration++;
      loadingParameters = false;
      currentAdapter = null;
      bodyHeight.value = null;
      bodyHeightSource.value = "";
      const source = `${values.ros_provider || "rosbridge"}:${values.ros_bridge_url || ""}`;
      if (
        !enabled.value ||
        !values.ros_bridge_url ||
        values.ros_provider === "mock"
      ) {
        transport.bind(null, source);
        return;
      }
      const timeoutMs = Math.max(8000, Number(values.timeout_ms) || 8000);
      let disposed = false;
      const adapter = createSharedRosLiveAdapter({
        provider: values.ros_provider || "rosbridge",
        url: values.ros_bridge_url,
        timeoutMs,
        sharedKey: `ros-nav-test:${source}:${timeoutMs}`,
        adapterName: "导航任务",
        autoReconnect: true,
        onStatusChange: (snapshot) => {
          if (!disposed) {
            if (!snapshot.connected) {
              connectionGeneration++;
              bodyHeight.value = null;
              bodyHeightSource.value = "";
            }
            transport.connectionChanged(snapshot.connected);
            if (snapshot.connected && protocol.value === "pct" && bodyHeight.value === null)
              void loadPctParameters();
          }
        },
      });
      currentAdapter = adapter;
      transport.bind(adapter, source);
      void adapter.connect().then(() => loadPctParameters()).catch(() => {
        if (!disposed) transport.connectionChanged(false);
      });
      cleanup(() => {
        disposed = true;
        connectionGeneration++;
        if (currentAdapter === adapter) currentAdapter = null;
        transport.bind(null, source);
        adapter.disconnect();
      });
    },
    { immediate: true },
  );
  onBeforeUnmount(() => {
    stop();
    transport.dispose();
  });
  return { transport, status, bodyHeight, bodyHeightSource, loadPctParameters };
}
